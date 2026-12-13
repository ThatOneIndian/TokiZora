//! Calendar files opened from Finder ("Open With", double-click, dropped on the Dock icon).
//!
//! They wait here until the page collects them, because macOS can deliver one before the page has
//! loaded. The page asks before anything is added.

use std::io::Read;
use std::path::Path;
use std::sync::Mutex;

use serde::Serialize;
use tauri::State;

/// Same limit as `MAX_ICS_BYTES` in `apps/web/src/utils/icsImport.ts`, which explains it to the user.
const MAX_BYTES: u64 = 25 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OpenedFile {
    pub name: String,
    pub size: u64,
    /// `None` when the file is too large or could not be read.
    pub text: Option<String>,
}

#[derive(Default)]
pub struct OpenedFiles(Mutex<Vec<OpenedFile>>);

impl OpenedFiles {
    /// Keeps a calendar file for the page. Anything that is not an `.ics` file is ignored.
    pub fn add(&self, path: &Path) -> bool {
        let is_ics = path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("ics"));
        let (true, Some(name)) = (is_ics, path.file_name()) else {
            return false;
        };
        let size = std::fs::metadata(path).map_or(0, |m| m.len());
        let file = OpenedFile { name: name.to_string_lossy().into_owned(), size, text: read(path) };
        self.0.lock().is_ok_and(|mut waiting| {
            waiting.push(file);
            true
        })
    }

    fn take(&self) -> Vec<OpenedFile> {
        self.0.lock().map(|mut waiting| std::mem::take(&mut *waiting)).unwrap_or_default()
    }
}

fn read(path: &Path) -> Option<String> {
    let mut bytes = Vec::new();
    std::fs::File::open(path).ok()?.take(MAX_BYTES + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= MAX_BYTES).then(|| String::from_utf8_lossy(&bytes).into_owned())
}

/// Hands over the files opened since the last call.
#[tauri::command]
pub fn tokizora_take_opened_files(files: State<'_, OpenedFiles>) -> Vec<OpenedFile> {
    files.take()
}

#[cfg(test)]
mod tests {
    use super::OpenedFiles;

    #[test]
    fn calendar_files_wait_until_collected_and_others_are_ignored() {
        let folder = std::env::temp_dir().join(format!("tokizora-open-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        for name in ["Trip.ICS", "notes.txt"] {
            std::fs::write(folder.join(name), "BEGIN:VCALENDAR").unwrap();
        }
        let files = OpenedFiles::default();
        assert!(files.add(&folder.join("Trip.ICS")));
        assert!(!files.add(&folder.join("notes.txt")));
        assert!(files.add(&folder.join("gone.ics")));
        let opened = files.take();
        assert_eq!(opened.len(), 2);
        assert_eq!((opened[0].name.as_str(), opened[0].text.as_deref()), ("Trip.ICS", Some("BEGIN:VCALENDAR")));
        assert_eq!((opened[1].name.as_str(), opened[1].text.as_deref()), ("gone.ics", None));
        assert!(files.take().is_empty());
        std::fs::remove_dir_all(&folder).unwrap();
    }
}

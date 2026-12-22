//! Signing in with a provider (Google) through the browser.
//!
//! The page asks for the browser to be opened; the browser answers with a link of the app's own
//! scheme (`Info.plist`), which carries a one-time code only this app can use (PKCE).

use tauri::Url;

use crate::error::IpcError;

/// The page can't have anything else opened.
const PROVIDER_PAGE: &str = "https://slcmgxjqikichsekvylu.supabase.co/auth/v1/authorize";
pub const SCHEME: &str = "com.hoshizora.tokizora.app";
/// Carries the link.
#[cfg(target_os = "macos")]
pub const SIGN_IN_EVENT: &str = "tokizora://sign-in";

fn provider_page(url: &str) -> Option<Url> {
    let page = Url::parse(url).ok()?;
    (format!("{}{}", page.origin().ascii_serialization(), page.path()) == PROVIDER_PAGE).then_some(page)
}

pub fn is_answer(url: &Url) -> bool {
    url.scheme() == SCHEME && url.host_str() == Some("auth-callback")
}

#[tauri::command(async)]
pub fn tokizora_open_sign_in(url: String) -> Result<(), IpcError> {
    let page = provider_page(&url).ok_or_else(|| IpcError::invalid_argument("not a sign-in page"))?;
    let opener = if cfg!(target_os = "macos") { "/usr/bin/open" } else { "xdg-open" };
    match std::process::Command::new(opener).arg(page.as_str()).status() {
        Ok(status) if status.success() => Ok(()),
        _ => Err(IpcError::storage("the browser could not be opened")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_providers_page_is_opened() {
        assert!(provider_page("https://slcmgxjqikichsekvylu.supabase.co/auth/v1/authorize?provider=google").is_some());
        for other in [
            "https://slcmgxjqikichsekvylu.supabase.co.evil.example/auth/v1/authorize",
            "https://a@evil.example/auth/v1/authorize",
            "https://slcmgxjqikichsekvylu.supabase.co/auth/v1/authorize/../../../x",
            "file:///Applications/Calculator.app",
            "-a Calculator",
        ] {
            assert!(provider_page(other).is_none(), "{other}");
        }
    }

    #[test]
    fn only_the_apps_own_link_is_an_answer() {
        assert!(is_answer(&Url::parse("com.hoshizora.tokizora.app://auth-callback?code=1").unwrap()));
        assert!(!is_answer(&Url::parse("com.hoshizora.tokizora.app://other?code=1").unwrap()));
        assert!(!is_answer(&Url::parse("file:///tmp/auth-callback").unwrap()));
    }
}

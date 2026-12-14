//! What the Mac says about weeks and the clock. A web view does not see the 24-hour switch in System
//! Settings, so the host asks macOS itself; elsewhere it takes what the page sends. Never stored: it
//! is set when the app starts, refreshed by the alerts tick and by the page, and kept when the
//! engine is replaced.

use tokizora_core::{CoreError, DeviceLocale, EngineRequest, TokizoraEngine, WeekStart};

/// `1` Sunday, `2` Monday, `7` Saturday, as `NSCalendar.firstWeekday`; anything else counts as Monday.
pub fn week_start_from_first_weekday(first: isize) -> WeekStart {
    match first {
        1 => WeekStart::Sunday,
        7 => WeekStart::Saturday,
        _ => WeekStart::Monday,
    }
}

/// A date format for the hour alone (`h a`, `HH`, `ah時`): AM/PM shows as the pattern letter `a`.
pub fn hour12_from_format(format: &str) -> bool {
    let mut quoted = false;
    for c in format.chars() {
        match c {
            '\'' => quoted = !quoted,
            'a' if !quoted => return true,
            _ => {}
        }
    }
    false
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_foundation::NSString;

    /// The format macOS uses for "just the hour" in the user's language and 24-hour setting.
    pub fn hour_format() -> Option<String> {
        let template = NSString::from_str("j");
        // SAFETY: both are plain getters, `+[NSDateFormatter dateFormatFromTemplate:options:locale:]` takes
        // an NSString, an NSUInteger and an NSLocale and returns an NSString (or nil).
        unsafe {
            let locale: Option<Retained<AnyObject>> = msg_send![class!(NSLocale), autoupdatingCurrentLocale];
            let format: Option<Retained<NSString>> = msg_send![
                class!(NSDateFormatter),
                dateFormatFromTemplate: &*template,
                options: 0usize,
                locale: locale.as_deref()
            ];
            format.map(|f| f.to_string())
        }
    }

    pub fn first_weekday() -> Option<isize> {
        // SAFETY: `-[NSCalendar firstWeekday]` returns an NSUInteger.
        unsafe {
            let calendar: Option<Retained<AnyObject>> = msg_send![class!(NSCalendar), autoupdatingCurrentCalendar];
            let first: usize = msg_send![&*calendar?, firstWeekday];
            isize::try_from(first).ok()
        }
    }
}

/// The Mac's own answer; `None` anywhere else (or when macOS gave none).
#[cfg(target_os = "macos")]
pub fn system() -> Option<DeviceLocale> {
    Some(DeviceLocale {
        hour12: hour12_from_format(&mac::hour_format()?),
        week_start: week_start_from_first_weekday(mac::first_weekday()?),
    })
}

#[cfg(not(target_os = "macos"))]
pub fn system() -> Option<DeviceLocale> {
    None
}

/// Where this Mac is, so that "days after it is done" counts from its today.
pub fn time_zone() -> Option<String> {
    jiff::tz::TimeZone::system().iana_name().map(str::to_string)
}

/// Tells an engine what the device says; every engine the host makes gets it, none stores it.
pub fn give(engine: &mut TokizoraEngine, locale: DeviceLocale, time_zone: Option<String>) -> Result<(), CoreError> {
    engine.dispatch(EngineRequest::SetDeviceLocale { locale, time_zone }, 0).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_weekday_maps_to_three_starts() {
        assert_eq!(week_start_from_first_weekday(1), WeekStart::Sunday);
        assert_eq!(week_start_from_first_weekday(2), WeekStart::Monday);
        assert_eq!(week_start_from_first_weekday(7), WeekStart::Saturday);
        // Friday is not offered: it counts as Monday.
        assert_eq!(week_start_from_first_weekday(6), WeekStart::Monday);
        assert_eq!(week_start_from_first_weekday(0), WeekStart::Monday);
    }

    #[test]
    fn only_an_unquoted_a_means_am_pm() {
        for twelve in ["h a", "a h", "ah時", "h 'o''clock' a"] {
            assert!(hour12_from_format(twelve), "{twelve}");
        }
        for twenty_four in ["HH", "H", "HH'h'", "HH 'a' uhr"] {
            assert!(!hour12_from_format(twenty_four), "{twenty_four}");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_answers_something_sensible() {
        // Whatever this Mac is set to, both questions have an answer.
        assert!(system().is_some());
    }
}

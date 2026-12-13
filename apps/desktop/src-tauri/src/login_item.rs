//! Opening Tokizora at login. macOS keeps the list (System Settings > General > Login Items), so the
//! answer is always read from there and never stored here.

use crate::error::IpcError;

#[cfg(target_os = "macos")]
mod mac {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2::{class, msg_send};
    use objc2_foundation::NSError;

    #[link(name = "ServiceManagement", kind = "framework")]
    extern "C" {}

    const ENABLED: isize = 1;
    const REQUIRES_APPROVAL: isize = 2;

    /// `None` before macOS 13, which has no such service.
    fn service() -> Option<Retained<AnyObject>> {
        let class = AnyClass::get(c"SMAppService")?;
        // SAFETY: `+[SMAppService mainAppService]` takes no arguments and returns an object.
        unsafe { msg_send![class, mainAppService] }
    }

    pub fn is_on() -> Option<bool> {
        // SAFETY: `-[SMAppService status]` returns an NSInteger enum.
        let status: isize = unsafe { msg_send![&*service()?, status] };
        Some(status == ENABLED)
    }

    pub fn set(on: bool) -> Result<(), String> {
        let service = service().ok_or("needs macOS 13")?;
        // SAFETY: both methods take an `NSError **` and return BOOL, which `_` maps to a Result.
        let done: Result<(), Retained<NSError>> = unsafe {
            if on {
                msg_send![&*service, registerAndReturnError: _]
            } else {
                msg_send![&*service, unregisterAndReturnError: _]
            }
        };
        // SAFETY: as in `is_on`.
        let status: isize = unsafe { msg_send![&*service, status] };
        if on && status == REQUIRES_APPROVAL {
            // Turned off by the user in System Settings: only they can turn it back on, there.
            // SAFETY: a class method without arguments or result.
            let () = unsafe { msg_send![class!(SMAppService), openSystemSettingsLoginItems] };
            return Err("needs approval in System Settings".into());
        }
        done.map_err(|e| e.localizedDescription().to_string())
    }

    /// Whether macOS started this process as a login item. Only meaningful while launching.
    pub fn launched_at_login() -> bool {
        const PROP_DATA: u32 = u32::from_be_bytes(*b"prdt");
        const LOGIN_ITEM: u32 = u32::from_be_bytes(*b"lgit");
        // SAFETY: plain getters; each may return nil, which the Options cover.
        unsafe {
            let manager: Option<Retained<AnyObject>> = msg_send![class!(NSAppleEventManager), sharedAppleEventManager];
            let Some(manager) = manager else { return false };
            let event: Option<Retained<AnyObject>> = msg_send![&*manager, currentAppleEvent];
            let Some(event) = event else { return false };
            let reason: Option<Retained<AnyObject>> = msg_send![&*event, paramDescriptorForKeyword: PROP_DATA];
            reason.is_some_and(|reason| {
                let code: u32 = msg_send![&*reason, enumCodeValue];
                code == LOGIN_ITEM
            })
        }
    }
}

/// `None` where the choice is not offered.
pub fn is_on() -> Option<bool> {
    #[cfg(target_os = "macos")]
    return mac::is_on();
    #[cfg(not(target_os = "macos"))]
    None
}

pub fn set(on: bool) -> Result<(), IpcError> {
    #[cfg(target_os = "macos")]
    return mac::set(on).map_err(|e| IpcError::new("loginItemFailed", e));
    #[cfg(not(target_os = "macos"))]
    Err(IpcError::new("loginItemFailed", format!("opening at login ({on}) is not available here")))
}

pub fn launched_at_login() -> bool {
    #[cfg(target_os = "macos")]
    return mac::launched_at_login();
    #[cfg(not(target_os = "macos"))]
    false
}

#[cfg(test)]
mod tests {
    #[test]
    fn asking_is_safe_outside_a_bundle() {
        assert_ne!(super::is_on(), Some(true));
        assert!(!super::launched_at_login());
    }
}

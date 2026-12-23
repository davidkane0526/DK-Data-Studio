// Windows WebView focus notification state can disagree with real OS
// foreground. Hosting authority is the exact process-owned visible root
// selected by the OS; popup owners, sibling handles and caller data never
// qualify. This read-only module does not focus, raise or move a window.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Foreground(usize);
impl Foreground {
    fn verify(
        handle: usize,
        root: usize,
        process: u32,
        own_process: u32,
        live: bool,
        visible: bool,
        minimized: bool,
    ) -> Option<Self> {
        (handle != 0
            && handle == root
            && own_process != 0
            && process == own_process
            && live
            && visible
            && !minimized)
            .then_some(Self(handle))
    }

    pub fn is_exact(self, handle: usize) -> bool {
        self.0 == handle
    }

    pub fn unique<T>(self, windows: impl IntoIterator<Item = (usize, T)>) -> Option<T> {
        let mut exact = windows
            .into_iter()
            .filter_map(|(handle, window)| self.is_exact(handle).then_some(window));
        let one = exact.next()?;
        exact.next().is_none().then_some(one)
    }
}

#[cfg(windows)]
pub(super) fn foreground() -> Option<Foreground> {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetAncestor, GetForegroundWindow, GetWindowThreadProcessId, IsIconic, IsWindow,
        IsWindowVisible, GA_ROOT,
    };
    // GA_ROOT rather than GA_ROOTOWNER: a native modal (even if same PID)
    // is not authorization to observe the owned/toplevel application window.
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_invalid() {
            return None;
        }
        let mut pid = 0;
        if GetWindowThreadProcessId(hwnd, Some(&mut pid)) == 0 {
            return None;
        }
        let proof = Foreground::verify(
            hwnd.0 as usize,
            GetAncestor(hwnd, GA_ROOT).0 as usize,
            pid,
            std::process::id(),
            IsWindow(Some(hwnd)).as_bool(),
            IsWindowVisible(hwnd).as_bool(),
            IsIconic(hwnd).as_bool(),
        )?;
        (GetForegroundWindow() == hwnd).then_some(proof)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_live_visible_owned_root_only() {
        let foreground = Foreground::verify(1, 1, 51, 51, true, true, false).unwrap();
        assert!(foreground.is_exact(1));
        assert!(!foreground.is_exact(2));
        for (h, r, pid, own, live, visible, minimized) in [
            (0, 0, 51, 51, true, true, false),
            (1, 2, 51, 51, true, true, false),
            (1, 1, 51, 52, true, true, false),
            (1, 1, 0, 0, true, true, false),
            (1, 1, 51, 51, false, true, false),
            (1, 1, 51, 51, true, false, false),
            (1, 1, 51, 51, true, true, true),
        ] {
            assert_eq!(
                Foreground::verify(h, r, pid, own, live, visible, minimized),
                None
            );
        }
    }

    #[test]
    fn only_one_exact_registered_window_never_sibling_or_modal_owner() {
        let foreground = Foreground::verify(6, 6, 51, 51, true, true, false).unwrap();
        assert_eq!(
            foreground.unique([(5, "main"), (6, "bundled-ready"), (7, "sibling")]),
            Some("bundled-ready")
        );
        assert_eq!(foreground.unique([(5, "main"), (7, "sibling")]), None);
        assert_eq!(
            foreground.unique([(5, "main"), (6, "first"), (6, "duplicate")]),
            None
        );
        // Foreground is genuinely process-owned, but this HWND is a modal
        // not represented by the application WebviewWindow registry.
        let modal = Foreground::verify(12, 12, 51, 51, true, true, false).unwrap();
        assert_eq!(modal.unique([(5, "main"), (6, "bundled-ready")]), None);
    }
}

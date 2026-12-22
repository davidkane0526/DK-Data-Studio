// Fit the main startup HWND once, while still hidden. Rectangles here are
// signed physical desktop pixels (not WebView CSS pixels or logical DIPs).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

fn fit(work: Rect, dpi: u32, chrome: (i32, i32)) -> Option<Rect> {
    if dpi == 0 || dpi > 960 {
        return None;
    }
    let scale = |dip: i64| (dip * i64::from(dpi) + 48) / 96;
    let axis = |a: i32, b: i32, default_dip, chrome: i32| {
        let available = i64::from(b) - i64::from(a);
        if available <= 0 {
            return None;
        }
        let desired = scale(default_dip) + i64::from(chrome.max(0));
        // Leave 8 logical px at either edge of an axis only when it overflows.
        // Even a work area smaller than the configured minimum must fit.
        let length = if desired <= available {
            desired
        } else {
            (available - scale(16)).max(1)
        };
        let start = i64::from(a) + (available - length) / 2;
        Some((
            i32::try_from(start).ok()?,
            i32::try_from(start + length).ok()?,
        ))
    };
    let (left, right) = axis(work.left, work.right, 1680, chrome.0)?;
    let (top, bottom) = axis(work.top, work.bottom, 1040, chrome.1)?;
    Some(Rect {
        left,
        top,
        right,
        bottom,
    })
}

#[cfg(windows)]
mod native {
    use super::{fit, Rect};
    use std::cell::Cell;
    use windows::Win32::{
        Foundation::{HWND, RECT},
        Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        },
        UI::{
            HiDpi::GetDpiForWindow,
            WindowsAndMessaging::{
                GetClientRect, GetWindowRect, IsWindowVisible, SetWindowPos, SWP_NOACTIVATE,
                SWP_NOSENDCHANGING, SWP_NOZORDER,
            },
        },
    };
    thread_local! {
        static FITTED: Cell<HWND> = const { Cell::new(HWND(std::ptr::null_mut())) };
    }
    fn snapshot(hwnd: HWND) -> Option<(Rect, Rect, RECT, u32)> {
        let mut current = RECT::default();
        let mut client = RECT::default();
        let monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if monitor.is_invalid()
            || !unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool()
            || unsafe { GetWindowRect(hwnd, &mut current) }.is_err()
            || unsafe { GetClientRect(hwnd, &mut client) }.is_err()
        {
            return None;
        }
        let rect = |r: RECT| Rect {
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
        };
        Some((rect(current), rect(info.rcWork), client, unsafe {
            GetDpiForWindow(hwnd)
        }))
    }
    pub(super) fn apply(hwnd: HWND) {
        // This comparison fixture explicitly fixes a normalized viewport.
        #[cfg(feature = "top-ci")]
        if std::env::var("DKDS_TOP_QA_PHASE").as_deref() == Ok("shell-parity") {
            return;
        }
        if hwnd.is_invalid() || FITTED.get() == hwnd || unsafe { IsWindowVisible(hwnd) }.as_bool() {
            return;
        }
        let Some((current, work, client, dpi)) = snapshot(hwnd) else {
            return;
        };
        let chrome = (
            current
                .right
                .saturating_sub(current.left)
                .saturating_sub(client.right),
            current
                .bottom
                .saturating_sub(current.top)
                .saturating_sub(client.bottom),
        );
        let Some(rect) = fit(work, dpi, chrome) else {
            return;
        };
        // Skip WM_WINDOWPOSCHANGING for this one programmatic startup size:
        // the regular minimum tracking size governs interactive resizes, but
        // may be larger than this monitor's work area. Preserve activation,
        // Z-order, decoration, zoom, and subsequent OS restore behavior.
        FITTED.set(hwnd);
        if rect != current
            && unsafe {
                SetWindowPos(
                    hwnd,
                    None,
                    rect.left,
                    rect.top,
                    rect.right - rect.left,
                    rect.bottom - rect.top,
                    SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOSENDCHANGING,
                )
            }
            .is_err()
        {
            FITTED.set(HWND::default());
        }
    }

    // Hosted acceptance only. Samples operating-system RECT and work area
    // both before the first ShowWindow and again after renderer handoff.
    pub(super) fn probe(hwnd: HWND, phase: &str) {
        #[cfg(feature = "top-ci")]
        if std::env::var_os("DKDS_GEOMETRY_PROBE").is_some() {
            let Some((r, w, _, dpi)) = snapshot(hwnd) else {
                return;
            };
            crate::startup_trace::mark_geometry(
                phase,
                dpi,
                [
                    r.left, r.top, r.right, r.bottom, w.left, w.top, w.right, w.bottom,
                ],
            );
        }
        let _ = (hwnd, phase);
    }
}
#[cfg(windows)]
pub fn fit_hidden_main(hwnd: windows::Win32::Foundation::HWND) {
    native::apply(hwnd);
}
#[cfg(windows)]
pub fn probe_main(hwnd: windows::Win32::Foundation::HWND, phase: &str) {
    native::probe(hwnd, phase);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_logical_client_on_large_monitor_at_100_125_150() {
        let area = Rect {
            left: 0,
            top: 0,
            right: 4000,
            bottom: 2160,
        };
        for (dpi, size) in [(96, (1680, 1040)), (120, (2100, 1300)), (144, (2520, 1560))] {
            let result = fit(area, dpi, (16, 39)).unwrap();
            assert_eq!(
                (result.right - result.left, result.bottom - result.top),
                (size.0 + 16, size.1 + 39)
            );
            assert_eq!(result.left, (4000 - size.0 - 16) / 2);
        }
    }
    #[test]
    fn taskbar_top_and_negative_secondary_origin_at_125() {
        let area = Rect {
            left: -1920,
            top: -200,
            right: 0,
            bottom: 839,
        };
        let result = fit(area, 120, (16, 39)).unwrap();
        assert_eq!(
            result,
            Rect {
                left: -1910,
                top: -190,
                right: -10,
                bottom: 829
            }
        );
    }
    #[test]
    fn user_monitor_workarea_at_110_dpi() {
        let area = Rect {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1026,
        };
        assert_eq!(
            fit(area, 110, (0, 0)).unwrap(),
            Rect {
                left: 9,
                top: 9,
                right: 1911,
                bottom: 1017
            }
        );
    }
    #[test]
    fn short_screen_below_interactive_minimum_fits_both_axes() {
        let area = Rect {
            left: 1920,
            top: 48,
            right: 2720,
            bottom: 608,
        };
        assert_eq!(
            fit(area, 144, (0, 0)).unwrap(),
            Rect {
                left: 1932,
                top: 60,
                right: 2708,
                bottom: 596
            }
        );
    }
    #[test]
    fn only_axis_that_needs_room_gets_margin() {
        let area = Rect {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1020,
        };
        assert_eq!(
            fit(area, 96, (0, 0)).unwrap(),
            Rect {
                left: 120,
                top: 8,
                right: 1800,
                bottom: 1012
            }
        );
    }
    #[test]
    fn rejects_invalid_data_and_fits_tiny_workarea() {
        let tiny = Rect {
            left: 100,
            top: -100,
            right: 101,
            bottom: -99,
        };
        assert_eq!(fit(tiny, 96, (10, 60)), Some(tiny));
        assert_eq!(fit(tiny, 0, (0, 0)), None);
        assert_eq!(fit(Rect { right: 90, ..tiny }, 96, (0, 0)), None);
    }
}

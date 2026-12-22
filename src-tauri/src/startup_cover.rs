// Windows-only startup feedback while Wry initializes WebView2.
// The owner remains hidden: only this click-through layered popup is shown.
use std::{
    cell::{Cell, RefCell},
    time::Instant,
};
use windows::{
    core::{w, BOOL},
    Win32::{
        Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM},
        Graphics::Gdi::{InvalidateRect, UpdateWindow},
        System::Threading::GetCurrentThreadId,
        UI::{
            Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, EnumThreadWindows, GetLayeredWindowAttributes,
                GetWindowLongPtrW, GetWindowRect, GetWindowTextW, IsWindowVisible, KillTimer,
                SetLayeredWindowAttributes, SetTimer, ShowWindow, GWL_EXSTYLE, HTTRANSPARENT,
                LAYERED_WINDOW_ATTRIBUTES_FLAGS, LWA_ALPHA, LWA_COLORKEY, SW_SHOWNOACTIVATE,
                WM_ERASEBKGND, WM_NCDESTROY, WM_NCHITTEST, WM_PAINT, WM_TIMER, WS_EX_LAYERED,
                WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP,
            },
        },
    },
};

const WAIT_MS: u32 = 500;
const PAINT_SUBCLASS: usize = 0x444b_4454;
const FRAME_TIMER: usize = 0x444b;
const FRAME_MS: u32 = 42;
struct CoverText {
    window_title: Vec<u16>,
    product: String,
}
thread_local! {
    static TEXT: RefCell<Option<CoverText>> = const { RefCell::new(None) };
    static TIMER: Cell<usize> = const { Cell::new(0) };
    static COVER: Cell<HWND> = const { Cell::new(HWND(std::ptr::null_mut())) };
    static PAINTED: Cell<bool> = const { Cell::new(false) };
    static ANIMATION: Cell<Option<Instant>> = const { Cell::new(None) };
}

pub fn arm(window_title: &str, product_name: &str) {
    // Invoked only on the same UI thread that owns the main window.
    let title: Vec<_> = window_title.encode_utf16().collect();
    if title.is_empty() || title.len() >= 192 || title.contains(&0) {
        return;
    }
    TEXT.with(|text| {
        text.replace(Some(CoverText {
            window_title: title,
            product: product_name
                .chars()
                .filter(|c| !c.is_control())
                .take(80)
                .collect(),
        }))
    });
    let timer = unsafe { SetTimer(None, 0, WAIT_MS, Some(on_timer)) };
    TIMER.set(timer);
}

pub fn cancel_timer() {
    let timer = TIMER.replace(0);
    if timer != 0 {
        unsafe {
            let _ = KillTimer(None, timer);
        }
    }
}

#[cfg(test)]
fn is_visible() -> bool {
    !COVER.get().is_invalid()
}

pub fn handoff() {
    cancel_timer();
    let cover = COVER.replace(HWND::default());
    unsafe {
        if !cover.is_invalid() {
            let _ = KillTimer(Some(cover), FRAME_TIMER);
            let _ = DestroyWindow(cover);
            crate::startup_trace::mark("native-cover-cleared");
        }
    }
}

unsafe extern "system" fn match_main(hwnd: HWND, data: LPARAM) -> BOOL {
    let mut title = [0u16; 192];
    let count = unsafe { GetWindowTextW(hwnd, &mut title) };
    let matches = count > 0
        && TEXT.with(|text| {
            text.borrow().as_ref().is_some_and(|configured| {
                configured.window_title.as_slice() == &title[..count as usize]
            })
        });
    if !matches {
        return BOOL(1);
    }
    // State is stack-owned by the synchronous EnumThreadWindows call.
    unsafe {
        *(data.0 as *mut HWND) = hwnd;
    }
    BOOL(0)
}

unsafe extern "system" fn paint_cover(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    _: usize,
) -> LRESULT {
    match message {
        WM_ERASEBKGND => return LRESULT(1),
        WM_NCHITTEST => return LRESULT(HTTRANSPARENT as isize),
        WM_TIMER if wparam.0 == FRAME_TIMER => {
            crate::startup_visual::invalidate_animation(hwnd);
            return LRESULT(0);
        }
        WM_PAINT => {
            let elapsed = ANIMATION
                .get()
                .map(|start| start.elapsed().as_secs_f64())
                .unwrap_or(0.);
            let painted = TEXT.with(|text| {
                text.borrow()
                    .as_ref()
                    .is_some_and(|v| crate::startup_visual::paint(hwnd, &v.product, elapsed))
            });
            if painted {
                PAINTED.set(true);
                return LRESULT(0);
            }
        }
        WM_NCDESTROY => {
            if hwnd == COVER.get() {
                COVER.set(HWND::default());
            }
            ANIMATION.set(None);
            unsafe {
                let _ = KillTimer(Some(hwnd), FRAME_TIMER);
                let _ = RemoveWindowSubclass(hwnd, Some(paint_cover), id);
            }
        }
        _ => {}
    }
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}

unsafe extern "system" fn on_timer(_: HWND, _: u32, id: usize, _: u32) {
    if id == 0 || id != TIMER.get() {
        return;
    }
    let mut hwnd = HWND::default();
    unsafe {
        let _ = EnumThreadWindows(
            GetCurrentThreadId(),
            Some(match_main),
            LPARAM(&mut hwnd as *mut HWND as isize),
        );
    }
    if hwnd.is_invalid() {
        return;
    }
    cancel_timer();
    if unsafe { IsWindowVisible(hwnd) }.as_bool() {
        return;
    }
    crate::initial_geometry::fit_hidden_main(hwnd);
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut rect) }.is_err()
        || rect.right <= rect.left
        || rect.bottom <= rect.top
    {
        return;
    }
    let Some(popup) = create_popup(hwnd, rect) else {
        return;
    };
    COVER.set(popup);
    ANIMATION.set(Some(Instant::now()));
    unsafe {
        if SetTimer(Some(popup), FRAME_TIMER, FRAME_MS, None) == 0 {
            // Paint one static frame using the same path; watchdog still recovers.
            crate::startup_trace::mark("native-cover-frame-timer-unavailable");
        }
    }
    crate::initial_geometry::probe_main(hwnd, "before-cover");
    if !show_painted_popup(popup) {
        handoff();
        return;
    }
    if transparent_style(popup) && !unsafe { IsWindowVisible(hwnd) }.as_bool() {
        crate::startup_trace::mark("native-cover-transparent-owner-hidden");
    }
    crate::startup_trace::mark("native-cover-shown");
}

fn create_popup(owner: HWND, rect: RECT) -> Option<HWND> {
    let Ok(popup) = (unsafe {
        CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            w!("STATIC"),
            w!(""),
            WS_POPUP,
            rect.left,
            rect.top,
            rect.right - rect.left,
            rect.bottom - rect.top,
            Some(owner),
            None,
            None,
            None,
        )
    }) else {
        return None;
    };
    if unsafe {
        SetLayeredWindowAttributes(
            popup,
            crate::startup_visual::TRANSPARENT_KEY,
            0,
            LWA_ALPHA | LWA_COLORKEY,
        )
    }
    .is_err()
        || !unsafe { SetWindowSubclass(popup, Some(paint_cover), PAINT_SUBCLASS, 0) }.as_bool()
    {
        unsafe {
            let _ = DestroyWindow(popup);
        }
        return None;
    }
    Some(popup)
}

fn show_painted_popup(popup: HWND) -> bool {
    PAINTED.set(false);
    unsafe {
        // The layered popup starts at alpha=0. Only expose it after its first
        // real WM_PAINT populated the color-keyed surface.
        let _ = ShowWindow(popup, SW_SHOWNOACTIVATE);
        let _ = InvalidateRect(Some(popup), None, false);
        let _ = UpdateWindow(popup);
        IsWindowVisible(popup).as_bool()
            && PAINTED.get()
            && SetLayeredWindowAttributes(
                popup,
                crate::startup_visual::TRANSPARENT_KEY,
                255,
                LWA_COLORKEY,
            )
            .is_ok()
    }
}
fn transparent_style(popup: HWND) -> bool {
    let mut key = COLORREF::default();
    let mut flags = LAYERED_WINDOW_ATTRIBUTES_FLAGS::default();
    let ex_style = unsafe { GetWindowLongPtrW(popup, GWL_EXSTYLE) } as u32;
    let required = (WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW).0;
    ex_style & required == required
        && unsafe { GetLayeredWindowAttributes(popup, Some(&mut key), None, Some(&mut flags)) }
            .is_ok()
        && key == crate::startup_visual::TRANSPARENT_KEY
        && flags == LWA_COLORKEY
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actual_windows_popup_is_layered_click_through_and_does_not_show_owner() {
        let owner = unsafe {
            CreateWindowExW(
                WS_EX_TOOLWINDOW,
                w!("STATIC"),
                w!(""),
                WS_POPUP,
                0,
                0,
                200,
                140,
                None,
                None,
                None,
                None,
            )
            .unwrap()
        };
        let popup = create_popup(
            owner,
            RECT {
                left: 0,
                top: 0,
                right: 200,
                bottom: 140,
            },
        )
        .unwrap();
        COVER.set(popup);
        TEXT.with(|text| {
            text.replace(Some(CoverText {
                window_title: Vec::new(),
                product: "DK Test Studio".to_owned(),
            }))
        });
        assert!(show_painted_popup(popup));
        assert!(transparent_style(popup));
        unsafe {
            assert!(IsWindowVisible(popup).as_bool());
            assert!(!IsWindowVisible(owner).as_bool());
            assert_eq!(
                windows::Win32::UI::WindowsAndMessaging::SendMessageW(
                    popup,
                    WM_NCHITTEST,
                    None,
                    None
                )
                .0,
                HTTRANSPARENT as isize
            );
        }
        handoff();
        assert!(!is_visible());
        unsafe {
            assert!(!windows::Win32::UI::WindowsAndMessaging::IsWindow(Some(popup)).as_bool());
            let _ = DestroyWindow(owner);
        }
    }
}

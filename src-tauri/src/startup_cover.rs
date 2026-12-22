// Windows-only startup feedback while Wry initializes WebView2.
// The owner remains hidden: only this click-through layered popup is shown.
use std::{
    cell::{Cell, RefCell},
    time::Instant,
};
use windows::{
    core::{w, BOOL},
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
        System::Threading::GetCurrentThreadId,
        UI::{
            Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, EnumThreadWindows, GetWindowLongPtrW,
                GetWindowRect, GetWindowTextW, IsWindowVisible, KillTimer, SetTimer, ShowWindow,
                GWL_EXSTYLE, HTTRANSPARENT, SW_SHOWNOACTIVATE, WM_ERASEBKGND, WM_NCDESTROY,
                WM_NCHITTEST, WM_TIMER, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
                WS_EX_TRANSPARENT, WS_POPUP,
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
    static MISSED_MAIN: Cell<bool> = const { Cell::new(false) };
    static TIMER_FIRED: Cell<bool> = const { Cell::new(false) };
    static BOUNDS: Cell<RECT> = const { Cell::new(RECT{left:0,top:0,right:0,bottom:0}) };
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
    crate::startup_trace::mark(if timer == 0 {
        "native-cover-arm-failed"
    } else {
        "native-cover-armed"
    });
}

pub fn cancel_timer() {
    let timer = TIMER.replace(0);
    if timer != 0 {
        if !TIMER_FIRED.get() {
            crate::startup_trace::mark("native-cover-not-needed");
        }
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
            let elapsed = ANIMATION
                .get()
                .map(|start| start.elapsed().as_secs_f64())
                .unwrap_or(0.);
            let rect = BOUNDS.get();
            let painted = TEXT.with(|text| {
                text.borrow().as_ref().is_some_and(|v| {
                    crate::startup_visual::composite(hwnd, rect, &v.product, elapsed)
                })
            });
            if !painted {
                unsafe {
                    let _ = KillTimer(Some(hwnd), FRAME_TIMER);
                }
                crate::startup_trace::mark("native-cover-animation-static");
            }
            return LRESULT(0);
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
    if !TIMER_FIRED.replace(true) {
        crate::startup_trace::mark("native-cover-timer-fired");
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
        if !MISSED_MAIN.replace(true) {
            crate::startup_trace::mark("native-cover-main-not-matched");
        }
        return;
    }
    crate::startup_trace::mark("native-cover-main-matched");
    cancel_timer();
    if unsafe { IsWindowVisible(hwnd) }.as_bool() {
        crate::startup_trace::mark("native-cover-main-already-visible");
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
    let rect = compact(rect);
    // The no-activate tool popup is independent of the hidden HWND: ownership
    // does not influence its visibility. It is still exclusively UI-thread /
    // startup-lifetime managed and cannot appear on the taskbar or receive input.
    let Some(popup) = create_popup(rect) else {
        crate::startup_trace::mark("native-cover-create-failed");
        return;
    };
    COVER.set(popup);
    BOUNDS.set(rect);
    ANIMATION.set(Some(Instant::now()));
    let painted = TEXT.with(|text| {
        text.borrow()
            .as_ref()
            .is_some_and(|v| crate::startup_visual::composite(popup, rect, &v.product, 0.))
    });
    if !painted {
        crate::startup_trace::mark("native-cover-composite-failed");
        handoff();
        return;
    }
    crate::startup_trace::mark("native-cover-layer-composed");
    crate::initial_geometry::probe_main(hwnd, "before-cover");
    unsafe {
        let _ = ShowWindow(popup, SW_SHOWNOACTIVATE);
    }
    if !unsafe { IsWindowVisible(popup) }.as_bool() {
        crate::startup_trace::mark("native-cover-visibility-failed");
        handoff();
        return;
    }
    if transparent_style(popup) && !unsafe { IsWindowVisible(hwnd) }.as_bool() {
        crate::startup_trace::mark("native-cover-transparent-owner-hidden");
    }
    crate::startup_trace::mark("native-cover-shown");
    if unsafe { SetTimer(Some(popup), FRAME_TIMER, FRAME_MS, None) } == 0 {
        crate::startup_trace::mark("native-cover-frame-timer-unavailable");
    }
}
fn compact(rect: RECT) -> RECT {
    let (w, h) = (rect.right - rect.left, rect.bottom - rect.top);
    let (cw, ch) = (w.min(1152), h.min(768));
    let left = rect.left + (w - cw) / 2;
    let top = rect.top + (h - ch) / 2;
    RECT {
        left,
        top,
        right: left + cw,
        bottom: top + ch,
    }
}

fn create_popup(rect: RECT) -> Option<HWND> {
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
            None,
            None,
            None,
            None,
        )
    }) else {
        return None;
    };
    if !unsafe { SetWindowSubclass(popup, Some(paint_cover), PAINT_SUBCLASS, 0) }.as_bool() {
        unsafe {
            let _ = DestroyWindow(popup);
        }
        return None;
    }
    Some(popup)
}

fn transparent_style(popup: HWND) -> bool {
    let ex_style = unsafe { GetWindowLongPtrW(popup, GWL_EXSTYLE) } as u32;
    let required = (WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW).0;
    ex_style & required == required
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
        let rect = RECT {
            left: 0,
            top: 0,
            right: 200,
            bottom: 140,
        };
        let popup = create_popup(rect).unwrap();
        COVER.set(popup);
        assert!(crate::startup_visual::composite(
            popup,
            rect,
            "DK Test Studio",
            0.
        ));
        unsafe {
            let _ = ShowWindow(popup, SW_SHOWNOACTIVATE);
        }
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

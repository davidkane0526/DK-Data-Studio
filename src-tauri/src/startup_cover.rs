// Windows-only, same-window feedback while Wry initializes WebView2.
// Wry pumps the current thread during the COM wait, so this thread timer can
// paint a native child in the existing hidden frame without a second window.
use std::{
    cell::{Cell, RefCell},
    time::Instant,
};
use windows::{
    core::{w, BOOL, PCWSTR},
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
        Graphics::Gdi::{GetStockObject, UpdateWindow, DEFAULT_GUI_FONT},
        System::{
            SystemServices::{SS_CENTER, SS_CENTERIMAGE},
            Threading::GetCurrentThreadId,
        },
        UI::{
            Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, EnumThreadWindows, GetClientRect, GetWindowTextW,
                IsWindowVisible, KillTimer, SendMessageW, SetTimer, SetWindowPos, ShowWindow,
                SWP_NOACTIVATE, SWP_NOZORDER, SW_SHOWNOACTIVATE, WINDOW_EX_STYLE, WINDOW_STYLE,
                WM_ERASEBKGND, WM_NCDESTROY, WM_PAINT, WM_SETFONT, WM_SIZE, WM_TIMER, WS_CHILD,
                WS_VISIBLE,
            },
        },
    },
};

const WAIT_MS: u32 = 500;
const SUBCLASS: usize = 0x444b_4453;
const PAINT_SUBCLASS: usize = 0x444b_4454;
const FRAME_TIMER: usize = 0x444b;
const FRAME_MS: u32 = 42;
struct CoverText {
    window_title: Vec<u16>,
    caption: Vec<u16>,
    product: String,
}
thread_local! {
    static TEXT: RefCell<Option<CoverText>> = const { RefCell::new(None) };
    static TIMER: Cell<usize> = const { Cell::new(0) };
    static OWNER: Cell<HWND> = const { Cell::new(HWND(std::ptr::null_mut())) };
    static COVER: Cell<HWND> = const { Cell::new(HWND(std::ptr::null_mut())) };
    static ANIMATION: Cell<Option<Instant>> = const { Cell::new(None) };
}

pub fn arm(window_title: &str, product_name: &str) {
    // Invoked only on the same UI thread that owns the main window.
    let title: Vec<_> = window_title.encode_utf16().collect();
    if title.is_empty() || title.len() >= 192 || title.contains(&0) {
        return;
    }
    let caption = format!("{product_name}  |  正在启动…")
        .encode_utf16()
        .filter(|unit| *unit != 0)
        .take(191)
        .chain(std::iter::once(0))
        .collect();
    TEXT.with(|text| {
        text.replace(Some(CoverText {
            window_title: title,
            caption,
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

pub fn is_visible() -> bool {
    !COVER.get().is_invalid()
}

pub fn handoff() {
    cancel_timer();
    let owner = OWNER.replace(HWND::default());
    let cover = COVER.replace(HWND::default());
    unsafe {
        if !owner.is_invalid() {
            let _ = RemoveWindowSubclass(owner, Some(resize_cover), SUBCLASS);
        }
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

unsafe extern "system" fn resize_cover(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    _: usize,
) -> LRESULT {
    if message == WM_SIZE && hwnd == OWNER.get() {
        let child = COVER.get();
        let mut rect = RECT::default();
        if !child.is_invalid() && unsafe { GetClientRect(hwnd, &mut rect) }.is_ok() {
            unsafe {
                let _ = SetWindowPos(
                    child,
                    None,
                    0,
                    0,
                    rect.right,
                    rect.bottom,
                    SWP_NOACTIVATE | SWP_NOZORDER,
                );
            }
        }
    } else if message == WM_NCDESTROY {
        if hwnd == OWNER.get() {
            OWNER.set(HWND::default());
            COVER.set(HWND::default());
        }
        unsafe {
            let _ = RemoveWindowSubclass(hwnd, Some(resize_cover), id);
        }
    }
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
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
                return LRESULT(0);
            }
        }
        WM_NCDESTROY => {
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
    if unsafe { GetClientRect(hwnd, &mut rect) }.is_err() || rect.right <= 0 || rect.bottom <= 0 {
        return;
    }
    let Some(caption) = TEXT.with(|text| text.borrow().as_ref().map(|v| v.caption.clone())) else {
        return;
    };
    let child = unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("STATIC"),
            PCWSTR(caption.as_ptr()),
            WS_CHILD | WS_VISIBLE | WINDOW_STYLE(SS_CENTER.0 | SS_CENTERIMAGE.0),
            0,
            0,
            rect.right,
            rect.bottom,
            Some(hwnd),
            None,
            None,
            None,
        )
    };
    let Ok(child) = child else {
        return;
    };
    if !unsafe { SetWindowSubclass(hwnd, Some(resize_cover), SUBCLASS, 0) }.as_bool() {
        unsafe {
            let _ = DestroyWindow(child);
        }
        return;
    }
    OWNER.set(hwnd);
    COVER.set(child);
    // Retain STATIC as a fallback if custom painting cannot be installed.
    if unsafe { SetWindowSubclass(child, Some(paint_cover), PAINT_SUBCLASS, 0) }.as_bool() {
        ANIMATION.set(Some(Instant::now()));
        unsafe {
            let _ = SetTimer(Some(child), FRAME_TIMER, FRAME_MS, None);
        }
    }
    unsafe {
        let font = GetStockObject(DEFAULT_GUI_FONT);
        let _ = SendMessageW(
            child,
            WM_SETFONT,
            Some(WPARAM(font.0 as usize)),
            Some(LPARAM(1)),
        );
        crate::initial_geometry::probe_main(hwnd, "before-cover");
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let _ = UpdateWindow(child);
    }
    crate::startup_trace::mark("native-cover-shown");
}

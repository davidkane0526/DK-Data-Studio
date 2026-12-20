// Windows-only, same-window feedback while Wry initializes WebView2.
// Wry pumps the current thread during the COM wait, so this thread timer can
// paint a native child in the existing hidden frame without a second window.
use std::cell::Cell;
use windows::{
    core::{w, BOOL},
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
                WM_NCDESTROY, WM_SETFONT, WM_SIZE, WS_CHILD, WS_VISIBLE,
            },
        },
    },
};

const WAIT_MS: u32 = 500;
const SUBCLASS: usize = 0x444b_4453;
const TITLE: &str = "DK Data Studio (Tauri preview)";
thread_local! {
    static TIMER: Cell<usize> = const { Cell::new(0) };
    static OWNER: Cell<HWND> = const { Cell::new(HWND(std::ptr::null_mut())) };
    static COVER: Cell<HWND> = const { Cell::new(HWND(std::ptr::null_mut())) };
}

pub fn arm() {
    // Invoked only on the same UI thread that owns the main window.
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
            let _ = DestroyWindow(cover);
            crate::startup_trace::mark("native-cover-cleared");
        }
    }
}

unsafe extern "system" fn match_main(hwnd: HWND, data: LPARAM) -> BOOL {
    let mut title = [0u16; 64];
    let count = unsafe { GetWindowTextW(hwnd, &mut title) };
    if count <= 0
        || title[..count as usize]
            .iter()
            .copied()
            .ne(TITLE.encode_utf16())
    {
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
    let mut rect = RECT::default();
    if unsafe { GetClientRect(hwnd, &mut rect) }.is_err() || rect.right <= 0 || rect.bottom <= 0 {
        return;
    }
    let child = unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("STATIC"),
            w!("DK Data Studio  |  正在启动…"),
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
    unsafe {
        let font = GetStockObject(DEFAULT_GUI_FONT);
        let _ = SendMessageW(
            child,
            WM_SETFONT,
            Some(WPARAM(font.0 as usize)),
            Some(LPARAM(1)),
        );
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let _ = UpdateWindow(child);
    }
    crate::startup_trace::mark("native-cover-shown");
}

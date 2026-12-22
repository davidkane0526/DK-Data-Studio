// Native drawing only. The startup cover must never delay the real workspace,
// load a font or artwork from the network, or imply a
// measured loading percentage. All GDI objects are restored before release.
use std::f64::consts::TAU;
use windows::{
    core::w,
    Win32::{
        Foundation::{COLORREF, HWND, POINT, RECT, SIZE},
        Graphics::Gdi::{
            CreateCompatibleDC, CreateDIBSection, CreateFontW, CreatePen, CreateSolidBrush,
            DeleteDC, DeleteObject, DrawTextW, Ellipse, FillRect, GdiFlush, Polyline, SelectObject,
            SetBkMode, SetTextColor, AC_SRC_ALPHA, AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER,
            BI_RGB, BLENDFUNCTION, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DEFAULT_PITCH,
            DIB_RGB_COLORS, DT_CENTER, DT_NOPREFIX, DT_SINGLELINE, DT_VCENTER, HDC,
            NONANTIALIASED_QUALITY, OUT_DEFAULT_PRECIS, PS_SOLID, TRANSPARENT,
        },
        UI::WindowsAndMessaging::{UpdateLayeredWindow, ULW_ALPHA},
    },
};

const fn rgb(r: u8, g: u8, b: u8) -> COLORREF {
    COLORREF(r as u32 | ((g as u32) << 8) | ((b as u32) << 16))
}
// Reserved exclusively for the popup color key. No foreground ink uses it.
pub(crate) const TRANSPARENT_KEY: COLORREF = rgb(255, 0, 255);
const RING: COLORREF = rgb(37, 64, 83);
const ACCENT: COLORREF = rgb(88, 218, 226);
const SECONDARY: COLORREF = rgb(143, 169, 182);
const WHITE: COLORREF = rgb(231, 241, 248);

#[derive(Clone, Copy)]
struct Layout {
    x: i32,
    y: i32,
    scale: f64,
}
impl Layout {
    fn new(w: i32, h: i32) -> Self {
        let scale = (f64::from(w) / 1100.)
            .min(f64::from(h) / 680.)
            .clamp(0.45, 1.5);
        Self {
            x: w / 2,
            y: h / 2 - (54. * scale).round() as i32,
            scale,
        }
    }
    fn n(self, v: f64) -> i32 {
        (v * self.scale).round() as i32
    }
    fn point(self, x: f64, y: f64) -> POINT {
        POINT {
            x: self.x + self.n(x),
            y: self.y + self.n(y),
        }
    }
    fn box_at(self, x: f64, y: f64, w: f64, h: f64) -> RECT {
        let p = self.point(x, y);
        RECT {
            left: p.x,
            top: p.y,
            right: p.x + self.n(w),
            bottom: p.y + self.n(h),
        }
    }
}
fn sweep_phase(elapsed: f64) -> f64 {
    elapsed.rem_euclid(2.8) / 2.8 * TAU
}
fn circle_points(l: Layout, r: f64, start: f64, span: f64, steps: usize) -> Vec<POINT> {
    (0..=steps)
        .map(|i| {
            let a = start + span * i as f64 / steps as f64;
            l.point(r * a.cos(), r * a.sin())
        })
        .collect()
}
unsafe fn fill(dc: HDC, r: &RECT, c: COLORREF) {
    let b = CreateSolidBrush(c);
    if !b.is_invalid() {
        let _ = FillRect(dc, r, b);
        let _ = DeleteObject(b.into());
    }
}
unsafe fn stroke(dc: HDC, points: &[POINT], color: COLORREF, width: i32) {
    let pen = CreatePen(PS_SOLID, width.max(1), color);
    if pen.is_invalid() {
        return;
    }
    let previous = SelectObject(dc, pen.into());
    if previous.is_invalid() {
        let _ = DeleteObject(pen.into());
        return;
    }
    let _ = Polyline(dc, points);
    let _ = SelectObject(dc, previous);
    let _ = DeleteObject(pen.into());
}
unsafe fn disk(dc: HDC, l: Layout, x: f64, y: f64, r: f64, color: COLORREF) {
    let b = CreateSolidBrush(color);
    let pen = CreatePen(PS_SOLID, 1, color);
    if b.is_invalid() || pen.is_invalid() {
        if !b.is_invalid() {
            let _ = DeleteObject(b.into());
        }
        if !pen.is_invalid() {
            let _ = DeleteObject(pen.into());
        }
        return;
    }
    let old_brush = SelectObject(dc, b.into());
    let old_pen = SelectObject(dc, pen.into());
    let rect = l.box_at(x - r, y - r, 2. * r, 2. * r);
    let _ = Ellipse(dc, rect.left, rect.top, rect.right, rect.bottom);
    let _ = SelectObject(dc, old_pen);
    let _ = SelectObject(dc, old_brush);
    let _ = DeleteObject(pen.into());
    let _ = DeleteObject(b.into());
}
unsafe fn label(
    dc: HDC,
    l: Layout,
    mut text: Vec<u16>,
    rect: RECT,
    size: f64,
    weight: i32,
    color: COLORREF,
) {
    let font = CreateFontW(
        -l.n(size).max(8),
        0,
        0,
        0,
        weight,
        0,
        0,
        0,
        DEFAULT_CHARSET,
        OUT_DEFAULT_PRECIS,
        CLIP_DEFAULT_PRECIS,
        NONANTIALIASED_QUALITY,
        DEFAULT_PITCH.0 as u32,
        w!("Segoe UI"),
    );
    let old = if font.is_invalid() {
        None
    } else {
        Some(SelectObject(dc, font.into()))
    };
    let _ = SetBkMode(dc, TRANSPARENT);
    let _ = SetTextColor(dc, color);
    // A one-pixel dark keyline keeps the title readable on bright desktops.
    // Non-antialiased GDI text avoids magenta blended fringes at key edges.
    let mut shadow = RECT {
        left: rect.left + 1,
        top: rect.top + 1,
        right: rect.right + 1,
        bottom: rect.bottom + 1,
    };
    let _ = SetTextColor(dc, rgb(14, 26, 38));
    let _ = DrawTextW(
        dc,
        &mut text,
        &mut shadow,
        DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
    );
    let _ = SetTextColor(dc, color);
    let mut rect = rect;
    let _ = DrawTextW(
        dc,
        &mut text,
        &mut rect,
        DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
    );
    if let Some(old) = old {
        let _ = SelectObject(dc, old);
        let _ = DeleteObject(font.into());
    }
}
unsafe fn draw(dc: HDC, w: i32, h: i32, product: &str, elapsed: f64) {
    fill(
        dc,
        &RECT {
            left: 0,
            top: 0,
            right: w,
            bottom: h,
        },
        TRANSPARENT_KEY,
    );
    let l = Layout::new(w, h);
    for r in [48., 69., 88.] {
        stroke(dc, &circle_points(l, r, 0., TAU, 96), RING, 1);
    }
    for i in 0..24 {
        let a = TAU * i as f64 / 24.;
        let r = if i % 6 == 0 { 99. } else { 94. };
        stroke(
            dc,
            &[
                l.point(91. * a.cos(), 91. * a.sin()),
                l.point(r * a.cos(), r * a.sin()),
            ],
            RING,
            1,
        );
    }
    let a = sweep_phase(elapsed);
    // A short fading orbit: no flashing, fake percentage, or extra delay.
    for (r, start, span, color, width) in [
        (88., a - 1.6, 1.1, rgb(35, 102, 123), 2),
        (88., a - 0.5, 0.5, ACCENT, 2),
        (69., -a - 0.35, 0.35, rgb(83, 141, 190), 1),
    ] {
        stroke(
            dc,
            &circle_points(l, r, start, span, 24),
            color,
            l.n(width as f64),
        );
    }
    disk(dc, l, 88. * a.cos(), 88. * a.sin(), 3.5, ACCENT);
    // Central mark uses a restrained waveform rather than a stock spinner.
    let waveform = [
        (-32., 0.),
        (-19., 0.),
        (-10., -15.),
        (1., 18.),
        (12., -8.),
        (20., 0.),
        (32., 0.),
    ];
    let points: Vec<_> = waveform.iter().map(|&(x, y)| l.point(x, y)).collect();
    stroke(dc, &points, ACCENT, l.n(3.));
    label(
        dc,
        l,
        product.encode_utf16().collect(),
        l.box_at(-305., 120., 610., 51.),
        32.,
        600,
        WHITE,
    );
    label(
        dc,
        l,
        "正在初始化科学工作区".encode_utf16().collect(),
        l.box_at(-240., 181., 480., 32.),
        16.,
        400,
        SECONDARY,
    );
    let scan = elapsed.rem_euclid(1.9) / 1.9; // an activity indicator, never progress.
    let baseline = l.box_at(-95., 235., 190., 2.);
    fill(dc, &baseline, RING);
    let light = l.box_at(-95. + 148. * scan, 235., 42., 2.);
    fill(dc, &light, ACCENT);
}
fn to_alpha(pixels: &mut [u8]) {
    for pixel in pixels.chunks_exact_mut(4) {
        if pixel[..3] == [255, 0, 255] {
            pixel.fill(0);
        } else {
            pixel[3] = 255;
        }
    }
}

// Supply an already rendered premultiplied BGRA surface directly to DWM.
// This does not depend on WM_PAINT being dispatched for a hidden/alpha=0 HWND.
pub(crate) fn composite(hwnd: HWND, rect: RECT, product: &str, elapsed: f64) -> bool {
    let (w, h) = (rect.right - rect.left, rect.bottom - rect.top);
    if w <= 0 || h <= 0 || i64::from(w) * i64::from(h) > 2_000_000 {
        return false;
    }
    unsafe {
        let dc = CreateCompatibleDC(None);
        if dc.is_invalid() {
            crate::startup_trace::mark("native-cover-dib-dc-failed");
            return false;
        }
        let mut info = BITMAPINFO::default();
        info.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        let Ok(bitmap) = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0)
        else {
            let _ = DeleteDC(dc);
            crate::startup_trace::mark("native-cover-dib-allocation-failed");
            return false;
        };
        let old = SelectObject(dc, bitmap.into());
        let ready = !bits.is_null() && !old.is_invalid();
        if !ready {
            crate::startup_trace::mark("native-cover-dib-target-failed");
        }
        let ok = ready && {
            // Seed transparent pixels even if GDI's background brush/fill fails.
            // No uninitialized black surface may be made visible.
            for pixel in std::slice::from_raw_parts_mut(bits.cast::<u8>(), (w * h * 4) as usize)
                .chunks_exact_mut(4)
            {
                pixel.copy_from_slice(&[255, 0, 255, 0]);
            }
            draw(dc, w, h, product, elapsed);
            let flushed = GdiFlush().as_bool();
            let pixels = std::slice::from_raw_parts_mut(bits.cast::<u8>(), (w * h * 4) as usize);
            to_alpha(pixels);
            let valid = flushed && pixels.chunks_exact(4).any(|p| p[3] == 0)
                && pixels.chunks_exact(4).any(|p| p[3] == 255);
            let dst = POINT {
                x: rect.left,
                y: rect.top,
            };
            let size = SIZE { cx: w, cy: h };
            let src = POINT::default();
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            valid && UpdateLayeredWindow(
                hwnd,
                None,
                Some(&dst),
                Some(&size),
                Some(dc),
                Some(&src),
                COLORREF(0),
                Some(&blend),
                ULW_ALPHA,
            )
            .is_ok()
        };
        if !old.is_invalid() {
            let _ = SelectObject(dc, old);
        }
        if ready && !ok {
            crate::startup_trace::mark("native-cover-layer-update-failed");
        }
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(dc);
        ok
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn frame(seconds: f64) -> Vec<u8> {
        use windows::Win32::Graphics::Gdi::{
            CreateDIBSection, GdiFlush, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        };
        let (w, h) = (1200i32, 760i32);
        unsafe {
            let dc = CreateCompatibleDC(None);
            assert!(!dc.is_invalid());
            let mut info = BITMAPINFO::default();
            info.bmiHeader = BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            };
            let mut pixels = std::ptr::null_mut();
            let image =
                CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut pixels, None, 0).unwrap();
            assert!(!pixels.is_null());
            let previous = SelectObject(dc, image.into());
            assert!(!previous.is_invalid());
            draw(dc, w, h, "DK Test Studio", seconds);
            let _ = GdiFlush();
            let data =
                std::slice::from_raw_parts(pixels.cast::<u8>(), (w * h * 4) as usize).to_vec();
            let _ = SelectObject(dc, previous);
            let _ = DeleteObject(image.into());
            let _ = DeleteDC(dc);
            data
        }
    }
    fn write_bmp(path: &std::path::Path, data: &[u8]) {
        let mut out = Vec::with_capacity(54 + data.len());
        out.extend_from_slice(b"BM");
        out.extend_from_slice(&((54 + data.len()) as u32).to_le_bytes());
        out.extend_from_slice(&[0; 4]);
        out.extend_from_slice(&54u32.to_le_bytes());
        out.extend_from_slice(&40u32.to_le_bytes());
        out.extend_from_slice(&1200i32.to_le_bytes());
        out.extend_from_slice(&(-760i32).to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&32u16.to_le_bytes());
        out.extend_from_slice(&[0; 4]);
        out.extend_from_slice(&(data.len() as u32).to_le_bytes());
        out.extend_from_slice(&[0; 16]);
        out.extend_from_slice(data);
        std::fs::write(path, out).unwrap();
    }
    #[test]
    fn renders_distinct_native_frames() {
        let a = frame(0.2);
        let b = frame(1.1);
        let changed = a
            .chunks_exact(4)
            .zip(b.chunks_exact(4))
            .filter(|(x, y)| x[..3] != y[..3])
            .count();
        assert!(
            changed > 50 && changed < 20_000,
            "animation should only change bounded indicators: {changed}"
        );
        assert!(
            a.chunks_exact(4).any(|p| p[..3] == [226, 218, 88]),
            "cyan waveform is painted"
        );
        if std::env::var_os("DKDS_STARTUP_VISUAL_CAPTURE").as_deref()
            == Some(std::ffi::OsStr::new("1"))
        {
            assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
            assert_eq!(
                std::env::var("RUNNER_ENVIRONMENT").as_deref(),
                Ok("github-hosted")
            );
            let root = std::path::PathBuf::from(
                std::env::var_os("RUNNER_TEMP").expect("isolated runner temp"),
            );
            write_bmp(&root.join("dkds-startup-frame-a.bmp"), &a);
            write_bmp(&root.join("dkds-startup-frame-b.bmp"), &b);
        }
    }
    #[test]
    fn frame_corners_and_majority_of_pixels_are_transparent_key() {
        let data = frame(0.4);
        let key = [255_u8, 0, 255];
        for px in [0, 1199, 1200 * 759, 1200 * 760 - 1] {
            assert_eq!(&data[px * 4..px * 4 + 3], &key);
        }
        assert!(
            data.chunks_exact(4)
                .filter(|pixel| pixel[..3] == key)
                .count()
                > 1200 * 760 * 97 / 100
        );
    }
    #[test]
    fn composite_alpha_is_premultiplied_and_preserves_ink() {
        let mut pixels = frame(0.4);
        to_alpha(&mut pixels);
        assert_eq!(&pixels[..4], &[0, 0, 0, 0]);
        assert!(pixels.chunks_exact(4).any(|p| p == [226, 218, 88, 255]));
        assert!(pixels
            .chunks_exact(4)
            .all(|p| p[3] == 255 || p == [0, 0, 0, 0]));
    }
    #[test]
    fn geometry_stays_centered_and_sweep_wraps_without_a_hold() {
        for (w, h) in [(640, 480), (1200, 760), (2560, 1440), (3840, 2160)] {
            let l = Layout::new(w, h);
            assert_eq!(l.x, w / 2);
            let title = l.box_at(-305., 120., 610., 51.);
            assert!(title.left >= 0 && title.right <= w && title.bottom <= h);
            assert!(circle_points(l, 88., 0., TAU, 24)
                .iter()
                .all(|p| p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h));
        }
        assert!((sweep_phase(2.8) - sweep_phase(0.)).abs() < 1e-9);
    }
}

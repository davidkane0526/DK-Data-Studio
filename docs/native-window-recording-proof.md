# Native Windows window-recording proof (not enabled in shipping hosts)

This experimental fixture implements a direct camera-free video pipeline: an internally created same-process synthetic HWND is targeted by WinRT GraphicsCaptureItem interop, D3D11 free-threaded frame pool (two surfaces), bounded SDR NV12 readback and native Media Foundation H264 MP4 writer. It does not enumerate displays/window handles, accept arbitrary handles or output paths, include secondary windows/audio, or expose a Tauri command. COM, capture, encoder and file ownership remain native. The proof-only Cargo feature is off by default, and the module is compiled only for Windows tests. No public runtime candidate claims a new fps/resolution.

The first proof keeps the actual size fixed and rejects changed dimensions. It uses a CPU color conversion seam after native readback and an ordinary MF sink writer; GPU NV12 conversion/hardware MFT selection are future optimizations, not claimed. The source clock uses WGC QPC-relative timestamps; rate is an upper admission rate rather than a guaranteed measured FPS. A pending sample gets its duration from the next actual accepted one, then the final sample uses the requested period. Frame and pixel allocations are bounded; we do not duplicate frames to report fake throughput.

The opt-in hosted test paints two disposable synthetic native windows, captures only the selected dark/light window, rejects unexpected central/quarter luma, decodes the MP4 through MF and verifies no audio and increasing timestamps, and asserts an already saved file is unchanged by a collision. The test never records a real user window or desktop. Unsupported WGC, encoder or hosted graphics session fails explicitly, without falling back to screen capture. Existing CapturePreview/MediaRecorder remains the supported runtime path.

Future product integration must authenticate the exact native main document and native local user start action, never accept a renderer HWND, retain existing folder grant and atomic no-clobber publication, provide cooperative pause/stop/navigation/minimize/close/update lease, fixed-size letterbox resize and a verified native live status. Advertise 15/30/60 only after actual representative throughput measurement, preserve explicit fallback.

References (pinned windows-rs version 0.62.2 from the existing Cargo.lock):
- Microsoft CreateForWindow: https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow
- Microsoft Graphics Capture → video: https://learn.microsoft.com/en-us/windows/uwp/audio-video-camera/screen-capture-video
- Microsoft WGC Win32 example: https://github.com/microsoft/Windows.UI.Composition-Win32-Samples/tree/master/cpp/ScreenCaptureforHWND
- Official generated Rust WGC API: https://microsoft.github.io/windows-docs-rs/doc/windows/Graphics/Capture/struct.Direct3D11CaptureFramePool.html
- Official MF sink writer: https://microsoft.github.io/windows-docs-rs/doc/windows/Win32/Media/MediaFoundation/fn.MFCreateSinkWriterFromURL.html

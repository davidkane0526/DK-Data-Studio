// Tauri 2.13.1 omits the "index.html" path for WebviewUrl::App and its
// packaged protocol resolves "/" to index.html. This Windows fixture does
// not opt into HTTPS or use a development server. Trust only its exact
// synthetic Tauri origin, with no query, fragment, credentials or route.
pub fn is_expected_local_page(url: &str) -> bool {
    matches!(url, "http://tauri.localhost/" | "http://tauri.localhost/index.html")
}

#[cfg(test)]
mod tests {
    use super::is_expected_local_page;

    #[test]
    fn recognizes_only_the_compiled_windows_control_document() {
        assert!(is_expected_local_page("http://tauri.localhost/"));
        assert!(is_expected_local_page("http://tauri.localhost/index.html"));
        for unexpected in [
            "about:blank",
            "data:text/html,ready",
            "https://tauri.localhost/",
            "http://tauri.localhost:8000/",
            "http://sub.tauri.localhost/",
            "http://tauri.localhost.example.org/",
            "http://tauri.localhost@evil.example.org/",
            "http://tauri.localhost/other.html",
            "http://tauri.localhost/index.html?anything",
            "http://tauri.localhost/#arbitrary",
        ] {
            assert!(!is_expected_local_page(unexpected), "{unexpected}");
        }
    }
}

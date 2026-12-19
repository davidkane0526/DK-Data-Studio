fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "project_open", "project_save", "project_close_response", "export_save", "clipboard_write_text", "data_pick_files", "data_read_open",
                "data_read_chunk", "data_read_close", "data_release_pick",
            ]),
        ),
    )
    .expect("validate DKDS Tauri project permissions");
}

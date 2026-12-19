fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&["project_open", "project_save"]),
        ),
    )
    .expect("validate DKDS Tauri project permissions");
}

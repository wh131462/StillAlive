use napi::bindgen_prelude::*;
use napi_derive::napi;
use std::fs;
use std::path::Path;

/// Decode an encrypted audio container into the requested output file.
/// Returns the metadata JSON expected by the shared TypeScript import flow.
#[napi(js_name = "unlock")]
pub fn unlock_music(input_path: String, output_path: String) -> Result<String> {
    let path = Path::new(&input_path);
    let extension = path.extension().and_then(|value| value.to_str()).unwrap_or_default();
    let filename = path.file_name().and_then(|value| value.to_str());
    let input = fs::read(&input_path).map_err(|error| Error::from_reason(error.to_string()))?;
    let mut unlocked = stillalive_music_unlocker_core::unlock(&input, extension, filename).map_err(Error::from_reason)?;

    if let Some(existing) = unlocked.metadata.cover_path.take() {
        let _ = fs::remove_file(existing);
    }
    if let Some(cover) = &unlocked.cover {
        if let Some(cover_extension) = stillalive_music_unlocker_core::internal::sniff::image_extension(cover) {
            let cover_path = format!("{output_path}.cover{cover_extension}");
            fs::write(&cover_path, cover).map_err(|error| Error::from_reason(error.to_string()))?;
            unlocked.metadata.cover_path = Some(cover_path);
        }
    }
    fs::write(&output_path, &unlocked.bytes).map_err(|error| Error::from_reason(error.to_string()))?;
    serde_json::to_string(&unlocked.metadata).map_err(|error| Error::from_reason(error.to_string()))
}

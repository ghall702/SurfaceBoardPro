// Automatic updates from this project's GitHub releases (same approach as NativeWrite):
// check releases/latest, and only when the teacher says so, download this machine's setup .exe,
// verify it against the SHA-256 digest GitHub publishes for the asset, run it passively (it
// replaces the app and relaunches it) and exit. Only api.github.com / github.com are contacted;
// nothing about the user, the key or the board is sent.
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const LATEST_RELEASE_API: &str = "https://api.github.com/repos/ghall702/SurfaceBoardPro/releases/latest";
pub const RELEASES_PAGE: &str = "https://github.com/ghall702/SurfaceBoardPro/releases";

#[derive(Debug, Clone, PartialEq)]
pub struct Asset { pub name: String, pub url: String, pub sha256: Option<String> }

#[derive(Debug, Clone)]
pub struct Release { #[allow(dead_code)] pub tag: String, pub version: (u64, u64, u64), pub page: String, pub notes: String, pub assets: Vec<Asset> }

#[derive(Serialize)]
pub struct UpdateInfo {
    pub current: String,
    pub latest: Option<String>,
    pub available: bool,
    /// The installed app can update itself; false for the portable .exe (it gets the release page instead).
    pub installable: bool,
    pub page: String,
    pub notes: String,
}

/// "v1.0.42" / "1.0.42-beta" → (1, 0, 42).
pub fn parse_version(tag: &str) -> Option<(u64, u64, u64)> {
    let t = tag.trim().trim_start_matches(['v', 'V']);
    let t = t.split(['-', '+']).next()?;
    let mut it = t.split('.').map(|p| p.parse::<u64>());
    let major = it.next()?.ok()?;
    let minor = it.next().unwrap_or(Ok(0)).ok()?;
    let patch = it.next().unwrap_or(Ok(0)).ok()?;
    Some((major, minor, patch))
}

pub fn parse_release(v: &Value) -> Option<Release> {
    if v.get("draft").and_then(Value::as_bool) == Some(true) || v.get("prerelease").and_then(Value::as_bool) == Some(true) { return None; }
    let tag = v.get("tag_name")?.as_str()?.to_string();
    let version = parse_version(&tag)?;
    let assets = v.get("assets").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| {
        let digest = x.get("digest").and_then(Value::as_str).unwrap_or("");
        let sha = digest.strip_prefix("sha256:").filter(|h| h.len() == 64).map(|h| h.to_ascii_lowercase());
        Some(Asset { name: x.get("name")?.as_str()?.to_string(), url: x.get("browser_download_url")?.as_str()?.to_string(), sha256: sha })
    }).collect()).unwrap_or_default();
    Some(Release {
        tag, version,
        page: v.get("html_url").and_then(Value::as_str).unwrap_or(RELEASES_PAGE).to_string(),
        notes: v.get("body").and_then(Value::as_str).unwrap_or("").to_string(),
        assets,
    })
}

/// The setup .exe for this architecture, only if GitHub published a digest we can check it against.
pub fn installer_for<'a>(r: &'a Release, arch: &str) -> Option<&'a Asset> {
    let suffix = if arch == "aarch64" { "-arm64-setup.exe" } else { "-x64-setup.exe" };
    r.assets.iter().find(|a| a.name.to_ascii_lowercase().ends_with(suffix) && a.sha256.is_some())
}

pub fn sha256_hex(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

/// Installed by the setup .exe (it puts uninstall.exe next to the app); a portable copy has none.
pub fn is_installed() -> bool {
    std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("uninstall.exe").exists())).unwrap_or(false)
}

pub async fn fetch_latest(client: &reqwest::Client) -> Result<Release, String> {
    let v: Value = client.get(LATEST_RELEASE_API).header("Accept", "application/vnd.github+json").timeout(Duration::from_secs(15))
        .send().await.map_err(|e| e.to_string())?
        .error_for_status().map_err(|e| e.to_string())?
        .json().await.map_err(|e| e.to_string())?;
    parse_release(&v).ok_or_else(|| "No usable release on GitHub yet.".into())
}

pub fn info(current: &str, r: Option<&Release>) -> UpdateInfo {
    let cur = parse_version(current).unwrap_or((0, 0, 0));
    let available = r.map(|r| r.version > cur).unwrap_or(false);
    UpdateInfo {
        current: current.to_string(),
        latest: r.map(|r| format!("{}.{}.{}", r.version.0, r.version.1, r.version.2)),
        available,
        installable: available && is_installed() && r.and_then(|r| installer_for(r, std::env::consts::ARCH)).is_some(),
        page: r.map(|r| r.page.clone()).unwrap_or_else(|| RELEASES_PAGE.to_string()),
        notes: r.map(|r| r.notes.chars().take(600).collect()).unwrap_or_default(),
    }
}

/// Downloads and verifies the installer; returns its path. Refuses anything that doesn't match the published digest.
pub async fn download(client: &reqwest::Client, r: &Release, dir: &Path) -> Result<PathBuf, String> {
    let asset = installer_for(r, std::env::consts::ARCH).ok_or("This release has no installer for this computer.")?;
    let bytes = client.get(&asset.url).timeout(Duration::from_secs(600)).send().await.map_err(|e| e.to_string())?
        .error_for_status().map_err(|e| e.to_string())?.bytes().await.map_err(|e| e.to_string())?;
    if Some(sha256_hex(&bytes)) != asset.sha256 {
        return Err("The download didn't match GitHub's published checksum, so it wasn't installed.".into());
    }
    let dir = dir.join("updates");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name: String = asset.name.chars().filter(|c| c.is_ascii_alphanumeric() || "._-".contains(*c)).collect();
    let file = dir.join(name);
    std::fs::write(&file, &bytes).map_err(|e| e.to_string())?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample() -> Value {
        json!({ "tag_name": "v1.0.42", "html_url": "https://github.com/ghall702/SurfaceBoardPro/releases/tag/v1.0.42", "body": "notes",
            "draft": false, "prerelease": false, "assets": [
                { "name": "WhiteboardPro-1.0.42-x64-setup.exe", "browser_download_url": "https://x/a", "digest": format!("sha256:{}", "A".repeat(64)) },
                { "name": "WhiteboardPro-1.0.42-arm64-setup.exe", "browser_download_url": "https://x/b", "digest": null },
                { "name": "WhiteboardPro-1.0.42-x64-portable.exe", "browser_download_url": "https://x/c", "digest": format!("sha256:{}", "b".repeat(64)) }
            ] })
    }

    #[test]
    fn versions() {
        assert_eq!(parse_version("v1.0.42"), Some((1, 0, 42)));
        assert_eq!(parse_version("1.2"), Some((1, 2, 0)));
        assert_eq!(parse_version("v2.0.1-beta"), Some((2, 0, 1)));
        assert_eq!(parse_version("latest"), None);
        assert!(parse_version("1.0.10") > parse_version("1.0.9"));
    }

    #[test]
    fn picks_verified_installer_for_arch() {
        let r = parse_release(&sample()).unwrap();
        assert_eq!(r.version, (1, 0, 42));
        let a = installer_for(&r, "x86_64").unwrap();
        assert_eq!(a.url, "https://x/a");
        assert_eq!(a.sha256.as_deref(), Some("a".repeat(64).as_str()));
        assert!(installer_for(&r, "aarch64").is_none(), "no digest -> not installable");
    }

    #[test]
    fn skips_drafts_and_prereleases() {
        let mut v = sample(); v["draft"] = json!(true);
        assert!(parse_release(&v).is_none());
        let mut v = sample(); v["prerelease"] = json!(true);
        assert!(parse_release(&v).is_none());
    }

    #[test]
    fn availability() {
        let r = parse_release(&sample()).unwrap();
        assert!(info("1.0.41", Some(&r)).available);
        assert!(!info("1.0.42", Some(&r)).available);
        assert!(!info("1.1.0", Some(&r)).available);
        assert!(!info("1.0.0", None).available);
    }

    #[test]
    fn hash() {
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}

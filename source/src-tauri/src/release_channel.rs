//! Release-channel evidence from Epic identifiers and catalog descriptors.
//! A zero patch, Live label or +Release branch alone do not establish stability.
use egs_api::api::types::epic_asset::EpicAsset;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::Read,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_CACHE_BYTES: u64 = 1024 * 1024;
const MAX_RECORDS: usize = 1024;
const MAX_AGE: u64 = 24 * 60 * 60;
const UNKNOWN_MAX_AGE: u64 = 15 * 60;
const EVIDENCE_VERSION: u32 = 3;
// Keep the first final build available even with an empty cache. It anchors
// both later Windows repacks and hotfixes on the 5.9 release branch.
const FINAL_590: &str = "5.9.0-61469031";

// Public app/build projection of the 38 Windows Live catalog entries observed
// on 2026-11-21. No account identifiers, installation paths or credentials.
#[cfg(test)]
pub(crate) const OBSERVED_WINDOWS_LIVE_BUILDS: [(&str, &str); 38] = [
    ("UE_4.0", "4.0.2-2034640+++depot+UE4-Releases+4.0-Windows"),
    ("UE_4.1", "4.1.2-2109544+++depot+UE4-Releases+4.1-Windows"),
    ("UE_4.2", "4.2.1-2101290+++depot+UE4-Releases+4.2-Windows"),
    (
        "UE_4.3",
        "4.3.1-2226335+++depot+UE4-Releases+4.3-2023.1-Windows",
    ),
    (
        "UE_4.4",
        "4.4.3-2296771+++depot+UE4-Releases+4.4-2023.1-Windows",
    ),
    (
        "UE_4.5",
        "4.5.1-2336687+++depot+UE4-Releases+4.5-2023.1-Windows",
    ),
    (
        "UE_4.6",
        "4.6.1-2386410+++depot+UE4-Releases+4.6-2023.1-Windows",
    ),
    (
        "UE_4.7",
        "4.7.6-2513093+++depot+UE4-Releases+4.7-2023.1-Windows",
    ),
    (
        "UE_4.8",
        "4.8.3-2634408+++depot+UE4-Releases+4.8-2023.1-Windows",
    ),
    (
        "UE_4.9",
        "4.9.2-2707645+++depot+UE4-Releases+4.9-2023.1-Windows",
    ),
    (
        "UE_4.10",
        "4.10.4-2872498+++depot+UE4-Releases+4.10-2023.1-Windows",
    ),
    (
        "UE_4.11",
        "4.11.2-2946394+++UE4+Release-4.11-2023.1-Windows",
    ),
    (
        "UE_4.12",
        "4.12.5-3039270+++UE4+Release-4.12-2023.1-Windows",
    ),
    (
        "UE_4.13",
        "4.13.2-3172292+++UE4+Release-4.13-2023.1-Windows",
    ),
    (
        "UE_4.14",
        "4.14.3-3249277+++UE4+Release-4.14-2023.1-Windows",
    ),
    (
        "UE_4.15",
        "4.15.3-3450819+++UE4+Release-4.15-2023.1-Windows",
    ),
    (
        "UE_4.16",
        "4.16.3-3561208+++UE4+Release-4.16-2023.1-Windows",
    ),
    (
        "UE_4.17",
        "4.17.2-3658906+++UE4+Release-4.17-2023.1-Windows",
    ),
    (
        "UE_4.18",
        "4.18.3-3832480+++UE4+Release-4.18-2023.1-Windows",
    ),
    (
        "UE_4.19",
        "4.19.2-4033788+++UE4+Release-4.19-2023.1-Windows",
    ),
    (
        "UE_4.20",
        "4.20.3-4369336+++UE4+Release-4.20-2023.1-Windows",
    ),
    (
        "UE_4.21",
        "4.21.2-4753647+++UE4+Release-4.21-2023.1-Windows",
    ),
    (
        "UE_4.22",
        "4.22.3-7053642+++UE4+Release-4.22-2023.1-Windows",
    ),
    (
        "UE_4.23",
        "4.23.1-9631420+++UE4+Release-4.23-2023.1-Windows",
    ),
    (
        "UE_4.24",
        "4.24.3-11590370+++UE4+Release-4.24-2023.1a-Windows",
    ),
    (
        "UE_4.25",
        "4.25.4-14469661+++UE4+Release-4.25-2023.1a-Windows",
    ),
    (
        "UE_4.26",
        "4.26.2-15973114+++UE4+Release-4.26-2023.1a-Windows",
    ),
    (
        "UE_4.27",
        "4.27.2-18319896+++UE4+Release-4.27-2023.1a-Windows",
    ),
    ("UE_5.0", "5.0.3-20979098+++UE5+Release-5.0-2023.1a-Windows"),
    ("UE_5.1", "5.1.1-23901901+++UE5+Release-5.1-2023.1a-Windows"),
    ("UE_5.2", "5.2.1-26001984+++UE5+Release-5.2a-Windows"),
    ("UE_5.3", "5.3.2-29314046+++UE5+Release-5.3a-Windows"),
    ("UE_5.4", "5.4.4-35576357+++UE5+Release-5.4a-Windows"),
    ("UE_5.5", "5.5.4-40574608+++UE5+Release-5.5-Windows"),
    ("UE_5.6", "5.6.1-44394996+++UE5+Release-5.6-Windows"),
    ("UE_5.7", "5.7.4-51494982+++UE5+Release-5.7-Windows"),
    ("UE_5.8", "5.8.4-58902052+++UE5+Release-5.8-Windows"),
    ("UE_5.9", "5.9.0-60738873+++UE5+Release-5.9-Windows"),
];

/// Some official Launcher builds omit all channel markers, including Preview 2.
/// Match a published version AND changelist, never an entire numbered branch:
/// a later 5.9 final build must not inherit an earlier preview's channel.
fn published_build(app: &str, build: &str) -> Option<&'static str> {
    let key = build.split('+').next()?;
    let (version, changelist) = build_parts(key)?;
    match (app, version, changelist) {
        // Epic publishes the Launcher changelist in each release description.
        // Keep these three offline so pre-0.9.23 catalogs can be repaired on read.
        // https://github.com/UnrealEngine/UnrealEngine/releases/tag/5.9.0-release
        ("UE_5.9", "5.9.0", 60_351_404 | 60_738_873) => Some("preview"),
        ("UE_5.9", _, _) if key == FINAL_590 => Some("stable"),
        // Epic's released hotfix plus the exact public crash-report build:
        // https://forums.unrealengine.com/t/5-7-4-hotfix-released/2705041
        // https://issues.unrealengine.com/issue/UE-282900
        ("UE_5.7", "5.7.4", 51_494_982) => Some("stable"),
        // Epic's released 5.8.4 hotfix; exact Windows Launcher Build.version:
        // https://forums.unrealengine.com/t/ue-5-8-4-launcher-install-c-build-fails-with-ruleserror-fabtoolset-after-fab-plugin-0-0-22-is-installed/2846815
        // https://forums.unrealengine.com/t/5-8-4-hotfix-released/2842775
        ("UE_5.8", "5.8.4", 58_902_052) => Some("stable"),
        _ => None,
    }
}

/// Epic identifies a positive third version component as a HotFix, rather than
/// an initial/preview release. Bound this fallback to already released branches
/// and the matching Windows Live Launcher identity; neither an arbitrary numeric
/// version nor a +Release branch by itself is positive release evidence.
/// https://dev.epicgames.com/documentation/en-us/unreal-engine/install-unreal-engine#applyhotfixupdates
/// https://www.unrealengine.com/blog/unreal-engine-4-27-released
/// https://www.unrealengine.com/news/unreal-engine-5-8-is-now-available
fn historical_windows_hotfix(app: &str, build: &str, label: &str) -> bool {
    // Epic's Windows asset endpoint takes label=Live and can return the
    // platform-qualified labelName "Live-Windows". The offline catalog omits it.
    if !matches!(label, "" | "Live" | "Live-Windows") {
        return false;
    }
    let Some((version, rest)) = build.split_once('-') else {
        return false;
    };
    let Ok(version) = semver::Version::parse(version) else {
        return false;
    };
    if version.patch == 0
        || !version.pre.is_empty()
        || !version.build.is_empty()
        || !matches!((version.major, version.minor), (4, 0..=27) | (5, 0..=8))
        || app != format!("UE_{}.{}", version.major, version.minor)
    {
        return false;
    }
    let Some((changelist, branch)) = rest.split_once("+++") else {
        return false;
    };
    if changelist.is_empty()
        || !changelist.bytes().all(|c| c.is_ascii_digit())
        || !changelist.parse::<u64>().is_ok_and(|cl| cl > 0)
    {
        return false;
    }
    let Some(branch) = branch.strip_suffix("-Windows") else {
        return false;
    };
    // These optional suffixes are Epic's redistributed historical Launcher builds.
    let branch = branch
        .strip_suffix("-2023.1a")
        .or_else(|| branch.strip_suffix("-2023.1"))
        .unwrap_or(branch);
    let release = format!(
        "UE{}+Release-{}.{}",
        version.major, version.major, version.minor
    );
    branch == release
        || branch == format!("{release}a")
        || (version.major == 4 && branch == format!("depot+UE4-Releases+4.{}", version.minor))
}

fn identifier_channel(app: &str, build: &str, label: &str) -> Option<&'static str> {
    if [app, build, label].into_iter().any(preview) {
        Some("preview")
    } else {
        published_build(app, build)
    }
}

// The public repository starts with UE 5.9. The version and Release branch are
// shared by previews and final builds. Match the Launcher changelist as well.
fn launcher_key(asset: &EpicAsset) -> Option<&str> {
    if asset.namespace != "ue" || asset.label_name.is_empty() {
        return None;
    }
    windows_key(&asset.app_name, &asset.build_version, &asset.label_name)
}

fn windows_key<'a>(app: &str, build: &'a str, label: &str) -> Option<&'a str> {
    // The saved Windows catalogue omits the label.
    if !matches!(label, "" | "Live" | "Live-Windows") {
        return None;
    }
    let (key, branch) = build.split_once("+++")?;
    let (number, _) = build_parts(key)?;
    let version = semver::Version::parse(number).ok()?;
    let line = format!("{}.{}", version.major, version.minor);
    if (version.major, version.minor) < (5, 9)
        || !version.pre.is_empty()
        || !version.build.is_empty()
        || app != format!("UE_{line}")
        || branch != format!("UE{}+Release-{line}-Windows", version.major)
    {
        return None;
    }
    Some(key)
}

fn build_parts(key: &str) -> Option<(&str, u64)> {
    let (version, cl) = key.split_once('-')?;
    let number = cl.parse::<u64>().ok()?;
    (number > 0 && cl.bytes().all(|c| c.is_ascii_digit())).then_some((version, number))
}

// Only call this for a validated Windows Launcher key and a published final.
// A later changelist can be a repack or a hotfix on the same release line.
// A higher patch never establishes the status of a lower one.
fn later_build(key: &str, final_key: &str) -> bool {
    let (Some((version, cl)), Some((released, first))) =
        (build_parts(key), build_parts(final_key))
    else {
        return false;
    };
    if cl <= first {
        return false;
    }
    let (Ok(candidate), Ok(baseline)) = (
        semver::Version::parse(version),
        semver::Version::parse(released),
    ) else {
        return false;
    };
    baseline.pre.is_empty()
        && baseline.build.is_empty()
        && candidate.major == baseline.major
        && candidate.minor == baseline.minor
        && candidate.patch >= baseline.patch
}

fn release_entry(release: &Value) -> Option<(String, &'static str)> {
    if release["draft"].as_bool()? {
        return None;
    }
    let (version, suffix) = release["tag_name"].as_str()?.split_once('-')?;
    let parsed = semver::Version::parse(version).ok()?;
    if !parsed.pre.is_empty() || !parsed.build.is_empty() {
        return None;
    }
    let (channel, description) = match (release["prerelease"].as_bool()?, suffix) {
        (false, "release") => ("stable", version.to_owned()),
        (true, suffix) => {
            let number = suffix.strip_prefix("preview-")?.parse::<u32>().ok()?;
            if number == 0 {
                return None;
            }
            ("preview", format!("{version} Preview {number}"))
        }
        _ => return None,
    };
    // Only the release's own build statement counts. Later lines may discuss
    // older builds or list fixes with unrelated changelist numbers.
    let line = release["body"]
        .as_str()?
        .trim_start()
        .lines()
        .next()?
        .trim_end();
    let prefix = format!("Unreal Engine source code for version {description} (changelist ");
    let cl = line
        .strip_prefix(&prefix)?
        .trim_end_matches('.')
        .strip_suffix(')')?;
    if !cl.bytes().all(|byte| byte.is_ascii_digit()) || cl.parse::<u64>().ok()? == 0 {
        return None;
    }
    Some((format!("{version}-{cl}"), channel))
}

fn published_channels(bytes: &[u8]) -> Option<BTreeMap<String, String>> {
    let releases: Vec<Value> = serde_json::from_slice(bytes).ok()?;
    let mut builds = BTreeMap::new();
    for (key, channel) in releases.iter().take(100).filter_map(release_entry) {
        let entry = builds.entry(key).or_insert_with(|| channel.to_owned());
        if channel == "preview" {
            *entry = "preview".into();
        }
    }
    Some(builds)
}

/// Historical HotFix evidence survives an unavailable catalog request, but stays
/// provisional until metadata is fetched. In particular it must not suppress a
/// cached or fresh explicit Preview marker from Epic.
pub(crate) fn initial_channel(asset: &EpicAsset, cached: Option<&str>) -> (&'static str, bool) {
    let identifier = identifier_channel(&asset.app_name, &asset.build_version, &asset.label_name);
    if identifier == Some("preview") || cached == Some("preview") {
        return ("preview", false);
    }
    if let Some(channel) = identifier {
        return (channel, false);
    }
    if cached == Some("stable") {
        return ("stable", false);
    }
    let provisional = classify(
        &asset.app_name,
        &asset.build_version,
        &asset.label_name,
        None,
    );
    (provisional, cached.is_none())
}

fn words(value: &str) -> Vec<String> {
    value
        .split(|c: char| !c.is_ascii_alphabetic())
        .filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase)
        .collect()
}
fn preview(value: &str) -> bool {
    let words = words(value);
    words.iter().any(|w| {
        matches!(
            w.as_str(),
            "preview"
                | "prerelease"
                | "alpha"
                | "beta"
                | "rc"
                | "earlyaccess"
                | "ea"
                | "nightly"
                | "experimental"
        )
    }) || words.windows(2).any(|pair| {
        matches!(
            (pair[0].as_str(), pair[1].as_str()),
            ("early", "access") | ("pre", "release") | ("release", "candidate")
        )
    })
}
fn stable_descriptor(value: &str) -> bool {
    words(value)
        .iter()
        .any(|w| matches!(w.as_str(), "stable" | "production" | "final"))
}
fn semantic_key(value: &str) -> String {
    value
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

/// Unknown evidence remains unknown; callers can display it without asserting a
/// verified production release. Preview evidence always wins over a stable marker.
pub(crate) fn classify(
    app: &str,
    build: &str,
    label: &str,
    metadata: Option<&Value>,
) -> &'static str {
    let published = identifier_channel(app, build, label);
    if published == Some("preview") {
        return "preview";
    }
    let fallback = published.or_else(|| {
        (historical_windows_hotfix(app, build, label)
            || windows_key(app, build, label).is_some_and(|key| later_build(key, FINAL_590)))
            .then_some("stable")
    });
    let Some(metadata) = metadata else {
        return fallback.unwrap_or("unknown");
    };
    let mut descriptors = Vec::new();
    if let Some(title) = metadata["title"].as_str() {
        descriptors.push(title);
    }
    for release in metadata["releaseInfo"].as_array().into_iter().flatten() {
        if release["appId"].as_str() == Some(app) {
            if let Some(title) = release["versionTitle"].as_str() {
                descriptors.push(title);
            }
        }
    }
    let mut explicit_stable = false;
    if let Some(attributes) = metadata["customAttributes"].as_object() {
        // Interpret only attributes whose names explicitly describe a release
        // channel. Unknown catalog attributes and descriptive text are ignored.
        for (key, attribute) in attributes {
            let key = semantic_key(key);
            let value = attribute.get("value").unwrap_or(attribute);
            if matches!(key.as_str(), "ispreview" | "isprerelease") {
                let boolean = value.as_bool().or_else(|| {
                    value
                        .as_str()
                        .and_then(|v| match v.to_ascii_lowercase().as_str() {
                            "true" | "1" => Some(true),
                            "false" | "0" => Some(false),
                            _ => None,
                        })
                });
                if boolean == Some(true) {
                    return "preview";
                }
                explicit_stable |= boolean == Some(false);
            } else if matches!(key.as_str(), "releasechannel" | "buildchannel") {
                if let Some(value) = value.as_str() {
                    if preview(value) {
                        return "preview";
                    }
                    explicit_stable |=
                        stable_descriptor(value) || value.eq_ignore_ascii_case("release");
                }
            }
        }
    }
    if descriptors.iter().any(|value| preview(value)) {
        return "preview";
    }
    if explicit_stable
        || descriptors.iter().any(|value| stable_descriptor(value))
        || fallback == Some("stable")
    {
        return "stable";
    }
    "unknown"
}

pub(crate) fn fingerprint(asset: &EpicAsset) -> String {
    let identity = serde_json::json!([
        asset.namespace,
        asset.catalog_item_id,
        asset.app_name,
        asset.build_version,
        asset.label_name
    ]);
    format!("{:x}", Sha256::digest(identity.to_string().as_bytes()))
}

#[derive(Default, Serialize, Deserialize)]
pub(crate) struct Cache {
    records: BTreeMap<String, Record>,
    #[serde(default)]
    published: BTreeMap<String, String>,
}
#[derive(Serialize, Deserialize)]
struct Record {
    channel: String,
    checked_at: u64,
    #[serde(default)]
    evidence_version: u32,
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
impl Cache {
    pub(crate) fn read(path: &Path) -> Self {
        let read = || -> Option<Self> {
            crate::vault::no_links(path).ok()?;
            let file = fs::File::open(path).ok()?;
            if file.metadata().ok()?.len() > MAX_CACHE_BYTES {
                return None;
            }
            let mut bytes = Vec::new();
            file.take(MAX_CACHE_BYTES + 1)
                .read_to_end(&mut bytes)
                .ok()?;
            if bytes.len() as u64 > MAX_CACHE_BYTES {
                return None;
            }
            let cache: Self = serde_json::from_slice(&bytes).ok()?;
            if cache.records.len() > MAX_RECORDS
                || cache.published.len() > MAX_RECORDS
                || cache.records.iter().any(|(key, record)| {
                    key.len() != 64
                        || !key.bytes().all(|b| b.is_ascii_hexdigit())
                        || !matches!(record.channel.as_str(), "stable" | "preview" | "unknown")
                })
            {
                return None;
            }
            Some(cache)
        };
        read().unwrap_or_default()
    }
    fn published_channel(&self, key: &str) -> Option<&'static str> {
        match self.published.get(key).map(String::as_str) {
            Some("preview") => Some("preview"),
            Some("stable") => Some("stable"),
            _ => self.published.iter().any(|(first, channel)| {
                channel == "stable" && later_build(key, first)
            }).then_some("stable"),
        }
    }

    pub(crate) fn offline_channel(&self, app: &str, build: &str) -> &'static str {
        let native = classify(app, build, "", None);
        if native == "preview" {
            return native;
        }
        windows_key(app, build, "")
            .and_then(|key| self.published_channel(key))
            .unwrap_or(native)
    }

    pub(crate) fn get(&self, asset: &EpicAsset) -> Option<&str> {
        let published = launcher_key(asset).and_then(|key| self.published_channel(key));
        if published == Some("preview") {
            return published;
        }
        self.records
            .get(&fingerprint(asset))
            .filter(|r| {
                let current = now();
                let age_limit = if r.channel == "unknown" {
                    UNKNOWN_MAX_AGE
                } else {
                    MAX_AGE
                };
                r.evidence_version == EVIDENCE_VERSION
                    && r.checked_at <= current
                    && current - r.checked_at < age_limit
            })
            .map(|r| match r.channel.as_str() {
                "unknown" => published.unwrap_or("unknown"),
                channel => channel,
            })
    }
    pub(crate) fn published_preview(&self, build: &str) -> bool {
        let key = build.split('+').next().unwrap_or_default();
        self.published
            .get(key)
            .is_some_and(|channel| channel == "preview")
    }

    pub(crate) async fn resolve_unknown(
        &mut self,
        assets: &[&EpicAsset],
        channels: &mut BTreeMap<String, String>,
    ) -> bool {
        let candidates: Vec<_> = assets
            .iter()
            .filter_map(|asset| {
                let key = launcher_key(asset)?;
                let channel = channels.get(&fingerprint(asset))?;
                (channel == "unknown").then_some((*asset, key))
            })
            .collect();
        if candidates.is_empty() {
            return false;
        }
        if candidates
            .iter()
            .any(|(_, key)| !self.published.contains_key(*key))
        {
            // One public request for the whole catalog. No Epic credentials,
            // installed paths or account identifiers are sent to GitHub.
            let request = crate::app_updates::github_releases("UnrealEngine/UnrealEngine");
            if let Ok(Ok(bytes)) =
                tokio::time::timeout(std::time::Duration::from_secs(5), request).await
            {
                if let Some(entries) = published_channels(&bytes) {
                    if self.published.len() + entries.len() > MAX_RECORDS {
                        self.published.clear();
                    }
                    self.published.extend(entries);
                }
            }
        }
        for (asset, key) in candidates {
            let channel = self.published_channel(key).unwrap_or("unknown");
            channels.insert(fingerprint(asset), channel.to_owned());
            self.insert(asset, channel);
        }
        true
    }
    pub(crate) fn insert(&mut self, asset: &EpicAsset, channel: &str) {
        if !matches!(channel, "stable" | "preview" | "unknown") {
            return;
        }
        self.records.insert(
            fingerprint(asset),
            Record {
                channel: channel.into(),
                checked_at: now(),
                evidence_version: EVIDENCE_VERSION,
            },
        );
        while self.records.len() > MAX_RECORDS {
            let Some(key) = self
                .records
                .iter()
                .min_by_key(|(_, record)| record.checked_at)
                .map(|(key, _)| key.clone())
            else {
                break;
            };
            self.records.remove(&key);
        }
    }
    pub(crate) fn save(&self, path: &Path) {
        if crate::vault::no_links(path).is_err() {
            return;
        }
        let Ok(bytes) = serde_json::to_vec(self) else {
            return;
        };
        if bytes.len() as u64 <= MAX_CACHE_BYTES {
            let _ = crate::storage::atomic(path, &bytes);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_590_repack_recovers_from_unknown_without_overriding_preview() {
        let build = "5.9.0-61742225+++UE5+Release-5.9-Windows";
        let asset = EpicAsset {
            namespace: "ue".into(),
            app_name: "UE_5.9".into(),
            build_version: build.into(),
            label_name: "Live-Windows".into(),
            ..Default::default()
        };
        for label in ["", "Live", "Live-Windows"] {
            assert_eq!(classify("UE_5.9", build, label, None), "stable");
        }
        assert_eq!(initial_channel(&asset, None), ("stable", true));
        assert_eq!(initial_channel(&asset, Some("unknown")), ("stable", false));
        assert_eq!(initial_channel(&asset, Some("preview")), ("preview", false));
        let info = serde_json::json!({"title":"Unreal Engine 5.9"});
        assert_eq!(classify("UE_5.9", build, "Live", Some(&info)), "stable");
        let preview = serde_json::json!({"customAttributes":{"isPreview":{"value":"true"}}});
        assert_eq!(classify("UE_5.9", build, "Live", Some(&preview)), "preview");
        for label in ["Dev", "Live-Mac", "Live-Windows-Dev"] {
            assert_eq!(classify("UE_5.9", build, label, None), "unknown");
        }
        for invalid in [
            "5.9.0-61469030+++UE5+Release-5.9-Windows",
            "5.9.0-61742225+++UE5+Release-5.9-Mac",
            "5.9.0-61742225+++UE5+Release-5.10-Windows",
            "5.9.0-61742225+++UE5+Main-Windows",
            "5.9.0-61742225",
            "5.9.1-61469031+++UE5+Release-5.9-Windows",
        ] {
            assert_eq!(classify("UE_5.9", invalid, "Live", None), "unknown", "{invalid}");
        }
        assert_eq!(classify("UE_5.8", build, "Live", None), "unknown");
        let mut cache = Cache::default();
        cache.insert(&asset, "unknown");
        cache.published.insert(FINAL_590.into(), "stable".into());
        assert_eq!(initial_channel(&asset, cache.get(&asset)).0, "stable");
        cache.insert(&asset, "stable");
        cache.published.insert("5.9.0-61742225".into(), "preview".into());
        assert_eq!(initial_channel(&asset, cache.get(&asset)).0, "preview");
        assert_eq!(cache.offline_channel("UE_5.9", build), "preview");
    }

    #[test]
    fn windows_59_hotfix_is_provisional_even_with_an_old_unknown_record() {
        let mut asset = EpicAsset {
            namespace: "ue".into(),
            app_name: "UE_5.9".into(),
            build_version: "5.9.1-61742225+++UE5+Release-5.9-Windows".into(),
            label_name: "Live-Windows".into(),
            ..Default::default()
        };
        let app = "UE_5.9";
        for label in ["", "Live", "Live-Windows"] {
            assert_eq!(classify(app, &asset.build_version, label, None), "stable");
        }
        let mut cache = Cache::default();
        assert_eq!(initial_channel(&asset, cache.get(&asset)), ("stable", true));
        cache.insert(&asset, "unknown");
        assert_eq!(initial_channel(&asset, cache.get(&asset)), ("stable", false));
        assert_eq!(cache.offline_channel(app, &asset.build_version), "stable");
        let info = serde_json::json!({"title":"Unreal Engine 5.9.1 Preview"});
        assert_eq!(classify(app, &asset.build_version, "Live", Some(&info)), "preview");
        cache.insert(&asset, "preview");
        assert_eq!(initial_channel(&asset, cache.get(&asset)), ("preview", false));
        for label in ["Dev", "Live-Mac", "Live-Windows-Dev"] {
            assert_eq!(classify(app, &asset.build_version, label, None), "unknown");
        }
        for invalid in [
            "5.9.1-0+++UE5+Release-5.9-Windows",
            "5.9.1-61742225+++UE5+Release-5.8-Windows",
            "5.9.1-61742225+++UE5+Release-5.9-Mac",
            "5.9.1-61742225+++UE5+Release-5.9-2023.1-Windows",
            "5.9.1-61742225+++UE5+Main-Windows",
            "5.9.1-61742225",
        ] {
            assert_eq!(classify(app, invalid, "Live", None), "unknown", "{invalid}");
        }
        asset.build_version = "5.9.12-70000000+++UE5+Release-5.9-Windows".into();
        assert_eq!(initial_channel(&asset, cache.get(&asset)), ("stable", true));
        cache.published.insert("5.9.12-70000000".into(), "preview".into());
        assert_eq!(initial_channel(&asset, cache.get(&asset)), ("preview", false));
        assert_eq!(cache.offline_channel(app, &asset.build_version), "preview");
    }

    #[test]
    fn future_repack_cannot_use_a_newer_patch_and_preserves_known_previews() {
        let mut cache = Cache::default();
        let asset = EpicAsset {
            namespace: "ue".into(),
            app_name: "UE_5.10".into(),
            build_version: "5.10.0-80000000+++UE5+Release-5.10-Windows".into(),
            label_name: "Live".into(),
            ..Default::default()
        };
        let offline = |cache: &Cache| cache.offline_channel(&asset.app_name, &asset.build_version);
        cache.published.insert("5.10.0-70000000".into(), "preview".into());
        cache.published.insert("5.10.1-75000000".into(), "stable".into());
        assert_eq!(offline(&cache), "unknown");
        cache.insert(&asset, "unknown");
        cache.published.insert("5.10.0-79000000".into(), "stable".into());
        assert_eq!(offline(&cache), "stable");
        assert_eq!(initial_channel(&asset, cache.get(&asset)).0, "stable");
        cache.insert(&asset, "preview");
        assert_eq!(initial_channel(&asset, cache.get(&asset)).0, "preview");
        assert_eq!(cache.offline_channel("UE_5.10", "5.10.0-70000000+++UE5+Release-5.10-Windows"), "preview");
        assert!(!later_build("5.10.0-9999999", "5.10.0-10000000"));
    }

    #[test]
    fn future_hotfix_uses_a_cached_final_only_on_its_own_release_line() {
        let asset = EpicAsset {
            namespace: "ue".into(),
            app_name: "UE_5.10".into(),
            build_version: "5.10.1-80000000+++UE5+Release-5.10-Windows".into(),
            label_name: "Live".into(),
            ..Default::default()
        };
        let offline = |cache: &Cache| cache.offline_channel(&asset.app_name, &asset.build_version);
        let mut cache = Cache::default();
        cache.insert(&asset, "unknown");
        cache.published.insert("5.10.0-70000000".into(), "preview".into());
        cache.published.insert("5.11.0-75000000".into(), "stable".into());
        assert_eq!(offline(&cache), "unknown");
        assert_eq!(initial_channel(&asset, cache.get(&asset)), ("unknown", false));
        let feed = serde_json::json!([{
            "draft":false, "prerelease":false, "tag_name":"5.10.0-release",
            "body":"Unreal Engine source code for version 5.10.0 (changelist 79000000)."
        }]);
        cache.published.extend(published_channels(&serde_json::to_vec(&feed).unwrap()).unwrap());
        assert_eq!(offline(&cache), "stable");
        assert_eq!(initial_channel(&asset, cache.get(&asset)), ("stable", false));
        assert_eq!(cache.offline_channel("UE_5.10", "5.10.1-78999999+++UE5+Release-5.10-Windows"), "unknown");
        assert_eq!(cache.offline_channel("UE_6.10", "6.10.1-80000000+++UE6+Release-6.10-Windows"), "unknown");
        cache.published.insert("5.10.1-80000000".into(), "preview".into());
        assert_eq!(initial_channel(&asset, cache.get(&asset)), ("preview", false));
        assert_eq!(offline(&cache), "preview");
    }

    #[tokio::test]
    async fn public_releases_match_a_future_line_by_version_and_changelist() {
        let feed = serde_json::json!([
            {"draft":false, "prerelease":true, "tag_name":"5.10.0-preview-2",
             "body":"Unreal Engine source code for version 5.10.0 Preview 2 (changelist 71000001).\r\nMore information"},
            {"draft":false, "prerelease":false, "tag_name":"5.10.0-release",
             "body":"Unreal Engine source code for version 5.10.0 (changelist 72000002).\nMore information"},
            {"draft":false, "prerelease":false, "tag_name":"5.10.1-release",
             "body":"Unreal Engine source code for version 5.10.1 (changelist 73000003)."}
        ]);
        let mut cache = Cache::default();
        cache.published = published_channels(&serde_json::to_vec(&feed).unwrap()).unwrap();
        let assets =
            ["5.10.0-71000001", "5.10.0-72000002", "5.10.1-73000003"].map(|key| EpicAsset {
                namespace: "ue".into(),
                app_name: "UE_5.10".into(),
                build_version: format!("{key}+++UE5+Release-5.10-Windows"),
                label_name: "Live-Windows".into(),
                ..Default::default()
            });
        let mut channels = assets
            .iter()
            .map(|a| (fingerprint(a), "unknown".to_owned()))
            .collect();
        let refs = assets.iter().collect::<Vec<_>>();
        assert!(cache.resolve_unknown(&refs, &mut channels).await);
        for (asset, channel) in assets.iter().zip(["preview", "stable", "stable"]) {
            assert_eq!(channels[&fingerprint(asset)], channel);
            assert_eq!(cache.get(asset), Some(channel));
            assert_eq!(
                cache.published_preview(&asset.build_version),
                channel == "preview"
            );
        }
        channels.insert(fingerprint(&assets[1]), "preview".into());
        assert!(!cache.resolve_unknown(&refs, &mut channels).await);
        assert_eq!(channels[&fingerprint(&assets[1])], "preview");
        let mut other = assets[1].clone();
        other.label_name = "Dev".into();
        assert_eq!(launcher_key(&other), None);
        other.label_name = "Live".into();
        other.app_name = "UE_5.11".into();
        assert_eq!(launcher_key(&other), None);
        other.app_name = "UE_5.10".into();
        other.build_version = "5.10.0-72000002+++UE5+Release-5.11-Windows".into();
        assert_eq!(launcher_key(&other), None);
    }

    #[test]
    fn ignore_unpublished_mismatched_and_ambiguous_release_descriptions() {
        let mut item = serde_json::json!({"draft":true,"prerelease":false,"tag_name":"5.10.0-release",
            "body":"Unreal Engine source code for version 5.10.0 (changelist 72000002)."});
        assert!(release_entry(&item).is_none());
        item["draft"] = false.into();
        item["prerelease"] = true.into();
        assert!(release_entry(&item).is_none());
        item["prerelease"] = false.into();
        for body in [
            "Unreal Engine source code for version 5.10.1 (changelist 72000002).",
            "Unreal Engine source code for version 5.10.0 Preview 1 (changelist 72000002).",
            "Unreal Engine source code for version 5.10.0 (changelist 0).",
            "A fix in changelist 72000002.",
        ] {
            item["body"] = body.into();
            assert!(release_entry(&item).is_none());
        }
    }

    #[tokio::test]
    #[ignore = "live public Epic GitHub release feed"]
    async fn live_epic_releases_identify_both_previews_and_final() {
        let bytes = crate::app_updates::github_releases("UnrealEngine/UnrealEngine")
            .await
            .unwrap();
        let builds = published_channels(&bytes).unwrap();
        assert_eq!(builds["5.9.0-60351404"], "preview");
        assert_eq!(builds["5.9.0-60738873"], "preview");
        assert_eq!(builds["5.9.0-61469031"], "stable");
    }
    #[test]
    fn observed_windows_live_catalog_keeps_all_37_hotfixes_and_one_preview() {
        let mut counts = BTreeMap::new();
        for (app, build) in OBSERVED_WINDOWS_LIVE_BUILDS {
            let expected = if app == "UE_5.9" { "preview" } else { "stable" };
            assert_eq!(
                classify(app, build, "Live", None),
                expected,
                "{app}: {build}"
            );
            assert_eq!(
                classify(app, build, "", None),
                expected,
                "offline {app}: {build}"
            );
            *counts.entry(expected).or_insert(0) += 1;
        }
        assert_eq!(counts, BTreeMap::from([("preview", 1), ("stable", 37)]));
    }
    #[test]
    fn windows_live_asset_response_keeps_offline_channels_after_refresh() {
        let metadata = serde_json::json!({"title": "Unreal Engine"});
        for (app, build) in OBSERVED_WINDOWS_LIVE_BUILDS {
            let asset = EpicAsset {
                app_name: app.into(),
                build_version: build.into(),
                label_name: "Live-Windows".into(),
                ..Default::default()
            };
            let expected = if app == "UE_5.9" { "preview" } else { "stable" };
            for cached in [None, Some("unknown")] {
                assert_eq!(
                    initial_channel(&asset, cached).0,
                    expected,
                    "{app}: {cached:?}"
                );
            }
            assert_eq!(
                classify(app, build, &asset.label_name, Some(&metadata)),
                expected,
                "{app} after metadata refresh"
            );
        }
    }
    #[test]
    fn historical_hotfix_fallback_requires_the_entire_bounded_launcher_identity() {
        for (app, build, label) in [
            ("UE_5.6", "5.6.0-44394996+++UE5+Release-5.6-Windows", "Live"),
            ("UE_5.6", "5.6.1-0+++UE5+Release-5.6-Windows", "Live"),
            ("UE_5.6", "5.6.1-x+++UE5+Release-5.6-Windows", "Live"),
            (
                "UE_5.6",
                "5.6.1-18446744073709551616+++UE5+Release-5.6-Windows",
                "Live",
            ),
            ("UE_5.6", "5.6.1-44394996+++UE5+Release-5.5-Windows", "Live"),
            ("UE_5.6", "5.6.1-44394996+++UE4+Release-5.6-Windows", "Live"),
            ("UE_5.5", "5.6.1-44394996+++UE5+Release-5.6-Windows", "Live"),
            ("UE_5.6", "5.6.1-44394996+++UE5+Release-5.6-Mac", "Live"),
            ("UE_5.6", "5.6.1-44394996+++UE5+Release-5.6-Windows", "Dev"),
            (
                "UE_5.6",
                "5.6.1-44394996+++UE5+Release-5.6-Windows",
                "Live-Mac",
            ),
            (
                "UE_5.6",
                "5.6.1-44394996+++UE5+Release-5.6-Windows",
                "Live-Windows-Dev",
            ),
            (
                "UE_5.6",
                "5.6.1-44394996+++UE5+Release-5.6-custom-Windows",
                "Live",
            ),
            (
                "UE_5.6",
                "5.6.1-44394996+++UE5+Release-5.6-2024.2-Windows",
                "Live",
            ),
            (
                "UE_5.6",
                "5.6.1-44394996+++UE5+Release-5.6b-Windows",
                "Live",
            ),
            ("UE_5.6", "5.6.1-44394996+++UE5+Release-5.6", "Live"),
            ("UE_5.6", "5.6.1-44394996", "Live"),
            ("UE_5.9", "5.9.1-70000000+++UE5+Release-5.9a-Windows", "Live"),
            (
                "UE_5.10",
                "5.10.1-70000000+++UE5+Release-5.10-Windows",
                "Live",
            ),
            ("UE_6.0", "6.0.1-70000000+++UE6+Release-6.0-Windows", "Live"),
            (
                "UE_4.28",
                "4.28.1-70000000+++UE4+Release-4.28-Windows",
                "Live",
            ),
        ] {
            assert_eq!(
                classify(app, build, label, None),
                "unknown",
                "{app}: {build} ({label})"
            );
        }
    }
    #[test]
    fn provisional_hotfix_still_fetches_metadata_and_preview_evidence_always_wins() {
        let asset = EpicAsset {
            app_name: "UE_5.6".into(),
            build_version: "5.6.1-44394996+++UE5+Release-5.6-Windows".into(),
            label_name: "Live-Windows".into(),
            ..Default::default()
        };
        assert_eq!(initial_channel(&asset, None), ("stable", true));
        assert_eq!(initial_channel(&asset, Some("unknown")), ("stable", false));
        assert_eq!(initial_channel(&asset, Some("preview")), ("preview", false));
        // If the request fails, the provisional stable result remains usable;
        // successful positive Preview metadata overrides it before cache save.
        let metadata = serde_json::json!({"customAttributes":{"IsPreview":{"value":"true"}}});
        assert_eq!(
            classify(
                &asset.app_name,
                &asset.build_version,
                &asset.label_name,
                Some(&metadata)
            ),
            "preview"
        );
        assert_eq!(
            classify(&asset.app_name, &asset.build_version, "Preview", None),
            "preview"
        );
        assert_eq!(
            classify(
                &asset.app_name,
                "5.6.1-preview-44394996+++UE5+Release-5.6-Windows",
                "Live",
                None
            ),
            "preview"
        );
    }
    #[test]
    fn confirmed_release_covers_later_windows_repacks_and_hotfixes_on_its_line() {
        for (app, build, expected) in [
            (
                "UE_5.9",
                "5.9.0-60351404+++UE5+Release-5.9-Windows",
                "preview",
            ),
            (
                "UE_5.9",
                "5.9.0-61469031+++UE5+Release-5.9-Windows",
                "stable",
            ),
            (
                "UE_5.9",
                "5.9.0-61469032+++UE5+Release-5.9-Windows",
                "stable",
            ),
            (
                "UE_5.9",
                "5.9.1-70000000+++UE5+Release-5.9-Windows",
                "stable",
            ),
            (
                "UE_5.9",
                "5.9.0-60738873+++UE5+Release-5.9-Windows",
                "preview",
            ),
            (
                "UE_5.8",
                "5.8.4-58902052+++UE5+Release-5.8-Windows",
                "stable",
            ),
            (
                "UE_5.7",
                "5.7.4-51494982+++UE5+Release-5.7-Windows",
                "stable",
            ),
            (
                "UE_5.9",
                "5.9.0-60738874+++UE5+Release-5.9-Windows",
                "unknown",
            ),
            (
                "UE_5.9",
                "5.9.1-60738873+++UE5+Release-5.9-Windows",
                "unknown",
            ),
            (
                "UE_5.8",
                "5.9.0-60738873+++UE5+Release-5.9-Windows",
                "unknown",
            ),
            (
                "UE_5.8",
                "5.8.0-58902053+++UE5+Release-5.8-Windows",
                "unknown",
            ),
        ] {
            assert_eq!(
                classify(app, build, "Live", None),
                expected,
                "{app}: {build}"
            );
        }
        let stable = serde_json::json!({"customAttributes":{"ReleaseChannel":{"value":"Stable"}}});
        assert_eq!(
            classify(
                "UE_5.9",
                "5.9.0-60738873+++UE5+Release-5.9",
                "Live",
                Some(&stable)
            ),
            "preview"
        );
        let preview = serde_json::json!({"title":"Unreal Engine Preview"});
        assert_eq!(
            classify(
                "UE_5.8",
                "5.8.4-58902052+++UE5+Release-5.8",
                "Live",
                Some(&preview)
            ),
            "preview"
        );
    }
    #[test]
    fn explicit_identifiers_detect_preview_and_early_access() {
        for (app, build, label) in [
            ("UE_5.9", "5.9.0-preview2-123", "Live"),
            ("UE_5.0EA", "5.0.0-123", "Live"),
            ("UE_5.9", "5.9.0-123", "Preview"),
            ("UE_5.9_Preview1", "5.9.0-123", "Live"),
        ] {
            assert_eq!(classify(app, build, label, None), "preview");
        }
        assert_eq!(
            classify("UE_5.9", "5.9.0-123+++UE5+Release-5.9", "Live", None),
            "unknown"
        );
    }
    #[test]
    fn catalog_descriptors_resolve_numeric_preview_without_description_false_positives() {
        let metadata = serde_json::json!({"title":"Unreal Engine 5.9 Preview", "description":"Production ready soon"});
        assert_eq!(
            classify("UE_5.9", "5.9.0-123", "Live", Some(&metadata)),
            "preview"
        );
        let metadata = serde_json::json!({"title":"Unreal Engine", "description":"Earlier preview builds introduced this feature", "releaseInfo":[{"appId":"UE_5.8", "versionTitle":"5.8 Preview"}]});
        assert_eq!(
            classify("UE_5.9", "5.9.0-123", "Live", Some(&metadata)),
            "unknown"
        );
        let metadata = serde_json::json!({"releaseInfo":[{"appId":"UE_5.9", "versionTitle":"5.9 Early Access"}]});
        assert_eq!(
            classify("UE_5.9", "5.9.0-123", "Live", Some(&metadata)),
            "preview"
        );
    }
    #[test]
    fn explicit_channel_attributes_and_stable_markers_preserve_preview_precedence() {
        for metadata in [
            serde_json::json!({"customAttributes":{"IsPrerelease":{"value":"true"}}}),
            serde_json::json!({"customAttributes":{"ReleaseChannel":{"value":"Preview"}}}),
        ] {
            assert_eq!(
                classify("UE_5.9", "5.9.0-123", "Live", Some(&metadata)),
                "preview"
            );
        }
        let metadata = serde_json::json!({"customAttributes":{"IsPreview":{"value":"false"}}});
        assert_eq!(
            classify("UE_5.8", "5.8.0-123", "Live", Some(&metadata)),
            "stable"
        );
        let metadata = serde_json::json!({"title":"Unreal Engine Preview", "customAttributes":{"BuildChannel":{"value":"Stable"}}});
        assert_eq!(
            classify("UE_5.9", "5.9.0-123", "Live", Some(&metadata)),
            "preview"
        );
        let metadata = serde_json::json!({"title":"Unreal Engine production release"});
        assert_eq!(
            classify("UE_5.8", "5.8.0-123", "Live", Some(&metadata)),
            "stable"
        );
    }
    #[test]
    fn cache_fingerprint_changes_with_build_and_label() {
        let mut asset = EpicAsset {
            app_name: "UE_5.9".into(),
            build_version: "5.9.0-1".into(),
            label_name: "Live".into(),
            namespace: "ue".into(),
            catalog_item_id: "fixture".into(),
            ..Default::default()
        };
        let mut cache = Cache::default();
        cache.insert(&asset, "preview");
        assert_eq!(cache.get(&asset), Some("preview"));
        asset.build_version = "5.9.0-2".into();
        assert_eq!(cache.get(&asset), None);
        asset.build_version = "5.9.0-1".into();
        asset.label_name = "Other".into();
        assert_eq!(cache.get(&asset), None);
    }
    #[test]
    fn stale_channel_records_and_future_timestamps_are_not_reused() {
        let asset = EpicAsset {
            app_name: "UE_5.9".into(),
            build_version: "5.9.0-1".into(),
            ..Default::default()
        };
        let key = fingerprint(&asset);
        let mut cache: Cache = serde_json::from_value(
            serde_json::json!({"records":{(key.clone()):{"channel":"stable","checked_at":now()}}}),
        )
        .unwrap();
        assert_eq!(cache.get(&asset), None);
        cache.insert(&asset, "preview");
        assert_eq!(cache.get(&asset), Some("preview"));
        cache.records.get_mut(&key).unwrap().evidence_version = EVIDENCE_VERSION - 1;
        assert_eq!(cache.get(&asset), None);
        cache.records.get_mut(&key).unwrap().evidence_version = EVIDENCE_VERSION;
        cache.records.get_mut(&key).unwrap().checked_at = now() + MAX_AGE;
        assert_eq!(cache.get(&asset), None);
        cache.records.get_mut(&key).unwrap().checked_at = now() - MAX_AGE;
        assert_eq!(cache.get(&asset), None);
        cache.insert(&asset, "unknown");
        cache.records.get_mut(&key).unwrap().checked_at = now() - UNKNOWN_MAX_AGE;
        assert_eq!(cache.get(&asset), None);
    }
    #[test]
    fn complete_asset_keys_keep_same_branch_preview_and_final_separate() {
        let preview = EpicAsset {
            app_name: "UE_5.9".into(),
            build_version: "5.9.0-60738873+++UE5+Release-5.9-Windows".into(),
            namespace: "ue".into(),
            catalog_item_id: "fixture".into(),
            label_name: "Live".into(),
            ..Default::default()
        };
        let final_build = EpicAsset {
            build_version: "5.9.0-70000000+++UE5+Release-5.9-Windows".into(),
            ..preview.clone()
        };
        let channels = BTreeMap::from([
            (fingerprint(&preview), "preview"),
            (fingerprint(&final_build), "stable"),
        ]);
        assert_eq!(channels.len(), 2);
        assert_eq!(channels[&fingerprint(&preview)], "preview");
        assert_eq!(channels[&fingerprint(&final_build)], "stable");
    }
}

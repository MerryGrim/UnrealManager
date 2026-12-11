//! Entitlement-scoped legacy UE Marketplace catalog. The Launcher asset list,
//! not public catalog search, is the authority for owned products and app IDs.
use crate::epic::{AssetVersion, LibraryItem, LIBRARY_INFO_VERSION};
use egs_api::{
    api::{
        error::EpicAPIError,
        types::{asset_info::AssetInfo, epic_asset::EpicAsset},
    },
    EpicGames,
};
use std::{
    collections::{BTreeMap, BTreeSet},
    time::Duration,
};

const MAX_OWNED_ASSETS: usize = 50_000;
const MAX_PRODUCT_RELEASES: usize = 2048;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(45);
const CATALOG_BATCH: usize = 40;
const MAX_METADATA_RESPONSE: usize = 16 * 1024 * 1024;
const CATALOG_ENDPOINT: &str = "https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/namespace/ue/bulk/items";

pub(crate) struct LegacyCatalog {
    pub items: Vec<LibraryItem>,
    /// Unique eligible Launcher catalog identities before the Fab overlap check.
    #[cfg(test)]
    pub owned_items: usize,
    #[cfg(test)]
    pub skipped_existing: usize,
    pub unresolved_items: usize,
    pub complete: bool,
}

#[derive(Clone)]
struct OwnedProduct {
    namespace: String,
    id: String,
    apps: BTreeSet<String>,
}

fn identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 256
        && !matches!(value, "." | "..")
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
}

fn engine_app(app: &str) -> bool {
    // Official editor packages use UE_<branch>, including previews / EA. Do not
    // turn an engine installation entitlement into a Marketplace library tile.
    app.starts_with("UE_") || matches!(app, "UE4" | "UE5" | "UnrealEngineLauncher")
}

fn eligible(asset: &EpicAsset) -> bool {
    asset.namespace == "ue"
        && matches!(asset.label_name.as_str(), "Live" | "Live-Windows")
        && identifier(&asset.catalog_item_id)
        && identifier(&asset.app_name)
        && !engine_app(&asset.app_name)
}

fn select_owned(
    assets: &[EpicAsset],
    existing: &[LibraryItem],
) -> Result<(Vec<OwnedProduct>, usize, usize), String> {
    if assets.len() > MAX_OWNED_ASSETS {
        return Err("Слишком большой список пакетов Epic".into());
    }
    let existing_ids: BTreeSet<_> = existing
        .iter()
        .map(|item| item.id.as_str())
        .collect();
    let mut fab_artifacts = BTreeMap::new();
    for item in existing {
        for version in &item.versions {
            let owner = Some(item.id.as_str());
            fab_artifacts.entry(version.artifact_id.as_str())
                .and_modify(|previous| { if *previous != owner { *previous = None; } })
                .or_insert(owner);
        }
    }
    let mut groups: BTreeMap<(String, String), BTreeSet<String>> = BTreeMap::new();
    for asset in assets.iter().filter(|asset| eligible(asset)) {
        groups
            .entry((asset.namespace.clone(), asset.catalog_item_id.clone()))
            .or_default()
            .insert(asset.app_name.clone());
    }
    let owned_items = groups.len();
    let mut skipped_existing = 0;
    let mut pending = Vec::new();
    for ((namespace, id), apps) in groups {
        // The same migrated product can have a new Fab catalog ID. A single
        // Fab card covering every owned launcher artifact already represents it.
        let owner = |app: &String| fab_artifacts.get(app.as_str()).copied().flatten();
        let first = apps.first().and_then(owner);
        let covered_by_fab = first.is_some() && apps.iter().all(|app| owner(app) == first);
        if existing_ids.contains(id.as_str()) || covered_by_fab {
            skipped_existing += 1;
            continue;
        }
        pending.push(OwnedProduct {
            namespace,
            id,
            apps,
        });
    }
    Ok((pending, owned_items, skipped_existing))
}

fn engine_version(value: &str) -> Option<String> {
    let value = value.strip_prefix("UE_")?;
    if value.len() > 16 {
        return None;
    }
    let (major, minor) = value.split_once('.')?;
    if major.is_empty()
        || minor.is_empty()
        || !major
            .bytes()
            .chain(minor.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let major = major.parse::<u32>().ok()?;
    let minor = minor.parse::<u32>().ok()?;
    if major < 4 || major > 99 || minor > 999 {
        return None;
    }
    let canonical = format!("{major}.{minor}");
    (canonical == value).then_some(canonical)
}

fn clean_text(value: &str, limit: usize) -> bool {
    !value.trim().is_empty() && value.len() <= limit && !value.chars().any(|c| c == '\0')
}

fn declared_kind(info: &AssetInfo) -> &'static str {
    // This is only a catalog hint. Do not infer a project from its title or the
    // broad Blueprints category; the verified download manifest remains final.
    let distribution = info
        .custom_attributes
        .as_ref()
        .and_then(|attributes| {
            attributes
                .iter()
                .find(|(name, _)| name.eq_ignore_ascii_case("DistributionMethod"))
        })
        .map(|(_, value)| value.value.as_str());
    if let Some(distribution) = distribution.filter(|value| value.len() <= 64) {
        let compact = distribution
            .trim()
            .to_ascii_lowercase()
            .chars()
            .filter(|c| !matches!(c, '_' | '-' | ' '))
            .collect::<String>();
        return match compact.as_str() {
            "completeproject" | "project" => "Project",
            "engineplugin" | "codeplugin" | "plugin" => "Plugin",
            _ => "Asset",
        };
    }
    if info.categories.as_ref().is_some_and(|categories| {
        categories
            .iter()
            .any(|category| category.path.eq_ignore_ascii_case("assets/codeplugins"))
    }) {
        "Plugin"
    } else {
        "Asset"
    }
}

fn map_product(owned: &OwnedProduct, info: &AssetInfo) -> Option<LibraryItem> {
    if info.id != owned.id || info.namespace != owned.namespace {
        return None;
    }
    let title = info
        .title
        .as_deref()
        .filter(|title| clean_text(title, 1024))?
        .trim()
        .to_owned();
    let releases = info.release_info.as_deref()?;
    if releases.len() > MAX_PRODUCT_RELEASES {
        return None;
    }
    let mut versions: BTreeMap<String, (BTreeSet<String>, BTreeSet<String>)> = BTreeMap::new();
    for release in releases {
        let Some(app) = release
            .app_id
            .as_deref()
            .filter(|app| owned.apps.contains(*app))
        else {
            continue;
        };
        let mut platforms = release
            .platform
            .as_deref()
            .unwrap_or_default()
            .iter()
            .filter(|platform| clean_text(platform, 64))
            .cloned()
            .collect::<BTreeSet<_>>();
        if platforms.is_empty() {
            // The owned snapshot came from the Windows endpoint. Missing catalog
            // platform metadata does not invalidate that direct positive proof.
            platforms.insert("Windows".into());
        }
        if !platforms
            .iter()
            .any(|platform| platform.eq_ignore_ascii_case("Windows"))
        {
            continue;
        }
        let engines = release
            .compatible_apps
            .as_deref()
            .unwrap_or_default()
            .iter()
            .filter_map(|value| engine_version(value))
            .collect::<BTreeSet<_>>();
        if engines.is_empty() {
            continue;
        }
        let entry = versions.entry(app.to_owned()).or_default();
        entry.0.extend(engines);
        entry.1.extend(platforms);
    }
    if versions.is_empty() {
        return None;
    }
    let mut all_engines = BTreeSet::new();
    let versions = versions
        .into_iter()
        .map(|(artifact_id, (engines, platforms))| {
            all_engines.extend(engines.iter().cloned());
            AssetVersion {
                artifact_id,
                engines: engines.into_iter().collect(),
                platforms: platforms.into_iter().collect(),
            }
        })
        .collect();
    let kind = declared_kind(info);
    let images = info
        .key_images
        .as_deref()
        .unwrap_or_default()
        .iter()
        .filter(|image| crate::fab_cache::image_allowed(&image.url))
        .map(|image| image.url.to_string())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .take(40)
        .collect::<Vec<_>>();
    let cover = info
        .key_images
        .as_deref()
        .unwrap_or_default()
        .iter()
        .filter(|image| crate::fab_cache::image_allowed(&image.url))
        .find(|image| image.type_field.to_ascii_lowercase().contains("thumbnail"))
        .map(|image| image.url.to_string())
        .or_else(|| images.first().cloned());
    Some(LibraryItem {
        id: owned.id.clone(),
        namespace: owned.namespace.clone(),
        title,
        kind: kind.into(),
        catalog_kind: kind.into(),
        engine_versions: all_engines.into_iter().collect(),
        versions,
        categories: info
            .categories
            .as_deref()
            .unwrap_or_default()
            .iter()
            .filter(|category| clean_text(&category.path, 256))
            .map(|category| category.path.clone())
            .take(128)
            .collect(),
        source: "UE Marketplace".into(),
        legacy_vault: true,
        cover,
        images,
        description: info
            .long_description
            .as_deref()
            .or(info.description.as_deref())
            .filter(|text| text.len() <= 2 * 1024 * 1024)
            .unwrap_or("")
            .to_owned(),
        listing_url: String::new(),
        info_version: LIBRARY_INFO_VERSION,
    })
}

fn api_error(error: EpicAPIError, fallback: &str) -> String {
    if matches!(error,EpicAPIError::HttpError {status,..} if status==reqwest::StatusCode::UNAUTHORIZED)
    {
        crate::epic::AUTH_REQUIRED.into()
    } else {
        fallback.into()
    }
}

async fn catalog_batch(
    client: &reqwest::Client,
    token: &str,
    endpoint: &str,
    products: &[OwnedProduct],
) -> Result<serde_json::Map<String, serde_json::Value>, String> {
    let mut query = products
        .iter()
        .map(|product| ("id", product.id.as_str()))
        .collect::<Vec<_>>();
    query.extend([
        ("includeDLCDetails", "false"),
        ("includeMainGameDetails", "false"),
        ("country", "us"),
        ("locale", "lc"),
    ]);
    let mut response = client
        .get(endpoint)
        .bearer_auth(token)
        .query(&query)
        .send()
        .await
        .map_err(|_| "Не удалось связаться с каталогом старого Marketplace")?;
    let status = response.status();
    if !status.is_success() {
        return Err(match status.as_u16() {
            401 => crate::epic::AUTH_REQUIRED.into(),
            403 => "Epic отказал в доступе к старой библиотеке Marketplace".into(),
            429 => "Epic ограничил частоту запросов старой библиотеки Marketplace. Повторите позже"
                .into(),
            _ => format!(
                "Каталог старого Marketplace вернул ошибку HTTP {}",
                status.as_u16()
            ),
        });
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_METADATA_RESPONSE as u64)
    {
        return Err("Слишком большой ответ каталога старого Marketplace".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Ответ каталога старого Marketplace прерван")?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_METADATA_RESPONSE {
            return Err("Слишком большой ответ каталога старого Marketplace".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let value: serde_json::Value = serde_json::from_slice(&bytes)
        .map_err(|_| "Не удалось прочитать каталог старого Marketplace")?;
    match value {
        serde_json::Value::Object(map) => Ok(map),
        _ => Err("Некорректный ответ каталога старого Marketplace".into()),
    }
}

/// The caller supplies its already validated account session. No login, token
/// refresh, public ownership guess, or persistent state change happens here.
/// `existing` must be the fresh Fab result. Catalog IDs and launcher artifacts
/// identify migrated products without guessing from their titles.
pub(crate) async fn fetch(
    api: &mut EpicGames,
    client: &reqwest::Client,
    token: &str,
    existing: &[LibraryItem],
    mut progress: impl FnMut(usize, usize),
) -> Result<LegacyCatalog, String> {
    if token.is_empty() {
        return Err(crate::epic::AUTH_REQUIRED.into());
    }
    let assets = tokio::time::timeout(
        REQUEST_TIMEOUT,
        api.try_list_assets(Some("Windows".into()), Some("Live".into())),
    )
    .await
    .map_err(|_| "Epic не ответил при получении старой библиотеки Marketplace")?
    .map_err(|error| api_error(error, "Не удалось получить старую библиотеку Marketplace"))?;
    let (pending, _owned_items, _skipped_existing) = select_owned(&assets, existing)?;
    let total = pending.len();
    progress(0, total);
    let mut result = LegacyCatalog {
        items: Vec::new(),
        #[cfg(test)]
        owned_items: _owned_items,
        #[cfg(test)]
        skipped_existing: _skipped_existing,
        unresolved_items: 0,
        complete: true,
    };
    // Epic's namespace bulk GET accepts repeated id parameters. The SDK's
    // cross-namespace POST returns HTTP 415 on this service; never fan that error
    // out into one request per product. Only owned identities enter these batches.
    let mut done = 0;
    for batch in pending.chunks(CATALOG_BATCH) {
        let mut metadata = tokio::time::timeout(
            REQUEST_TIMEOUT,
            catalog_batch(client, token, CATALOG_ENDPOINT, batch),
        )
        .await
        .map_err(|_| "Каталог Epic не ответил при получении старой библиотеки Marketplace")??;
        for owned in batch {
            let info = metadata
                .remove(&owned.id)
                .and_then(|value| serde_json::from_value::<AssetInfo>(value).ok());
            if let Some(item) = info.as_ref().and_then(|info| map_product(owned, info)) {
                result.items.push(item);
            } else {
                result.unresolved_items += 1;
            }
            done += 1;
            progress(done, total);
        }
    }
    result.complete = result.unresolved_items == 0;
    result.items.sort_by(|a, b| {
        a.title
            .to_lowercase()
            .cmp(&b.title.to_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use egs_api::api::types::asset_info::{Category, CustomAttribute, ReleaseInfo};

    fn asset(id: &str, app: &str) -> EpicAsset {
        EpicAsset {
            namespace: "ue".into(),
            catalog_item_id: id.into(),
            app_name: app.into(),
            label_name: "Live-Windows".into(),
            ..Default::default()
        }
    }
    fn release(app: &str, engines: &[&str]) -> ReleaseInfo {
        ReleaseInfo {
            app_id: Some(app.into()),
            compatible_apps: Some(engines.iter().map(|v| v.to_string()).collect()),
            platform: Some(vec!["Windows".into(), "Mac".into()]),
            ..Default::default()
        }
    }
    fn info(id: &str, releases: Vec<ReleaseInfo>) -> AssetInfo {
        AssetInfo {
            id: id.into(),
            namespace: "ue".into(),
            title: Some("Maze Creator".into()),
            release_info: Some(releases),
            ..Default::default()
        }
    }
    fn owned(id: &str, apps: &[&str]) -> OwnedProduct {
        OwnedProduct {
            namespace: "ue".into(),
            id: id.into(),
            apps: apps.iter().map(|app| app.to_string()).collect(),
        }
    }

    #[test]
    fn maze_creator_retains_sunset_product_and_exact_owned_artifact_compatibility() {
        let id = "5b2026b7d4ea480fa1b449a85bcec2e2";
        let owned = owned(id, &["MazeCreator", "MazeCreator413"]);
        let mut metadata = info(
            id,
            vec![
                release("MazeCreator", &["UE_4.10", "UE_4.11", "UE_4.12"]),
                release(
                    "MazeCreator413",
                    &[
                        "UE_4.13", "UE_4.14", "UE_4.15", "UE_4.16", "UE_4.17", "UE_4.18",
                        "UE_4.19", "UE_4.20", "UE_4.21", "UE_4.22", "UE_4.23", "UE_4.24",
                        "UE_4.25", "UE_4.26",
                    ],
                ),
            ],
        );
        metadata.status = Some("SUNSET".into());
        metadata.categories = Some(vec![Category {
            path: "assets/blueprints".into(),
        }]);
        let item = map_product(&owned, &metadata).unwrap();
        assert_eq!(item.id, id);
        assert!(item.legacy_vault);
        assert_eq!(item.kind, "Asset");
        assert_eq!(item.versions.len(), 2);
        assert_eq!(item.versions[0].artifact_id, "MazeCreator");
        assert_eq!(item.versions[0].engines, vec!["4.10", "4.11", "4.12"]);
        assert_eq!(item.versions[1].artifact_id, "MazeCreator413");
        assert!(item.versions[1].engines.contains(&"4.26".into()));
        let json = serde_json::to_value(item).unwrap();
        assert_eq!(json["engineVersions"].as_array().unwrap().len(), 17);
        assert_eq!(json["source"], "UE Marketplace");
    }
    #[test]
    fn owned_selection_excludes_games_engines_and_exact_fab_overlap_without_title_dedup() {
        let mut game = asset("game", "MazeGame");
        game.namespace = "other-game".into();
        let mut wrong_label = asset("test", "MazeBeta");
        wrong_label.label_name = "Stage".into();
        let first = map_product(
            &owned("first", &["First"]),
            &info("first", vec![release("First", &["UE_5.8"])]),
        )
        .unwrap();
        let assets = vec![
            asset("first", "First"),
            asset("second", "Second"),
            asset("second", "SecondOld"),
            asset("engine", "UE_5.9"),
            asset("preview", "UE_5.9_Preview2"),
            game,
            wrong_label,
        ];
        let (pending, total, skipped) = select_owned(&assets, &[first]).unwrap();
        assert_eq!((total, skipped), (2, 1));
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].id, "second");
        assert_eq!(pending[0].apps.len(), 2);
        // Same title, different catalog identity remains a different owned item.
        assert!(map_product(
            &pending[0],
            &info("second", vec![release("Second", &["UE_5.8"])])
        )
        .is_some());
    }
    #[test]
    fn migrated_products_use_the_fab_card_only_if_it_covers_every_launcher_artifact() {
        let mut fab = map_product(
            &owned("fab-id", &["Migrated", "Shared"]),
            &info("fab-id", vec![release("Migrated", &["UE_5.8"]), release("Shared", &["UE_4.26"])]),
        ).unwrap();
        fab.namespace = "fab-namespace".into();
        let assets = [asset("old-id", "Migrated"), asset("old-id", "Shared"), asset("split-id", "Shared"), asset("split-id", "OldOnly")];
        let (pending, total, skipped) = select_owned(&assets, &[fab]).unwrap();
        assert_eq!((total, skipped), (2, 1));
        assert_eq!(pending[0].id, "split-id");
    }
    #[test]
    fn catalog_and_release_identities_cannot_add_unowned_artifacts_or_invent_versions() {
        let owned = owned("owned", &["Owned"]);
        assert!(map_product(&owned, &info("other", vec![release("Owned", &["UE_5.8"])])).is_none());
        let mut metadata = info(
            "owned",
            vec![
                release("Owned", &["UE_4.27", "UE_5.8"]),
                release("Unowned", &["UE_5.9"]),
            ],
        );
        let item = map_product(&owned, &metadata).unwrap();
        assert_eq!(item.versions.len(), 1);
        assert!(!item.versions[0].engines.contains(&"5.9".into()));
        metadata.namespace = "other".into();
        assert!(map_product(&owned, &metadata).is_none());
        for malformed in [
            "5.8",
            "UE_5",
            "UE_5.8.1",
            "UE_05.8",
            "UE_5.x",
            "UE_5.8-preview",
            "UE_3.0",
        ] {
            assert!(engine_version(malformed).is_none(), "{malformed}");
        }
        let mut release = release("Owned", &[]);
        release.version_title = Some("5.8".into());
        assert!(map_product(&owned, &info("owned", vec![release])).is_none());
    }
    #[test]
    fn explicit_platform_and_type_evidence_is_preserved_without_name_heuristics() {
        let owned = owned("owned", &["Owned"]);
        let mut metadata = info("owned", vec![release("Owned", &["UE_5.8"])]);
        metadata.title = Some("Complete Project Plugin collection".into());
        assert_eq!(map_product(&owned, &metadata).unwrap().kind, "Asset");
        metadata.categories = Some(vec![Category {
            path: "assets/codeplugins".into(),
        }]);
        assert_eq!(map_product(&owned, &metadata).unwrap().kind, "Plugin");
        metadata.custom_attributes = Some(std::collections::HashMap::from([(
            "DistributionMethod".into(),
            CustomAttribute {
                type_field: "STRING".into(),
                value: "COMPLETE_PROJECT".into(),
            },
        )]));
        assert_eq!(map_product(&owned, &metadata).unwrap().kind, "Project");
        metadata.release_info.as_mut().unwrap()[0].platform = Some(vec!["Mac".into()]);
        assert!(map_product(&owned, &metadata).is_none());
    }
    fn server(status: u16, body: Vec<u8>) -> (String, std::thread::JoinHandle<String>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/catalog", listener.local_addr().unwrap());
        let thread = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = Vec::new();
            let mut buffer = [0; 1024];
            loop {
                let count = stream.read(&mut buffer).unwrap();
                request.extend_from_slice(&buffer[..count]);
                if count == 0 || request.windows(4).any(|part| part == b"\r\n\r\n") {
                    break;
                }
            }
            let header=format!("HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len());
            stream.write_all(header.as_bytes()).unwrap();
            stream.write_all(&body).unwrap();
            String::from_utf8(request)
                .unwrap()
                .lines()
                .next()
                .unwrap()
                .to_owned()
        });
        (endpoint, thread)
    }
    #[tokio::test]
    async fn verified_catalog_get_batches_repeated_ids_and_uses_exact_product_keys() {
        let metadata = serde_json::json!({"first":info("first",vec![release("First",&["UE_4.27"])]),"second":info("second",vec![release("Second",&["UE_5.8"])]),"foreign":info("foreign",vec![release("Foreign",&["UE_5.8"])])});
        let (endpoint, thread) = server(200, serde_json::to_vec(&metadata).unwrap());
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let products = vec![owned("first", &["First"]), owned("second", &["Second"])];
        let result = catalog_batch(&client, "synthetic-token", &endpoint, &products)
            .await
            .unwrap();
        let request = thread.join().unwrap();
        assert!(request.starts_with("GET /catalog?id=first&id=second&"));
        assert!(request.contains("includeDLCDetails=false&includeMainGameDetails=false"));
        assert!(request.contains("country=us&locale=lc"));
        let mapped = products
            .iter()
            .filter_map(|product| {
                result
                    .get(&product.id)
                    .and_then(|value| serde_json::from_value::<AssetInfo>(value.clone()).ok())
                    .and_then(|metadata| map_product(product, &metadata))
            })
            .collect::<Vec<_>>();
        assert_eq!(mapped.len(), 2);
        assert!(mapped.iter().all(|item| item.id != "foreign"));
    }
    #[tokio::test]
    async fn metadata_failure_keeps_auth_status_and_never_exposes_response_body() {
        let (endpoint, thread) = server(401, br#"{"error":"synthetic-private-response"}"#.to_vec());
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let error = catalog_batch(
            &client,
            "synthetic-token",
            &endpoint,
            &[owned("owned", &["Owned"])],
        )
        .await
        .err()
        .unwrap();
        thread.join().unwrap();
        assert_eq!(error, crate::epic::AUTH_REQUIRED);
        assert!(!error.contains("synthetic-private-response"));
    }
}

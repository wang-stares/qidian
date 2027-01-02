//! 应用更新：并发读取清单、后台静默下载并暂存，在用户不使用启点时自动静默安装。
//! 用户正在使用窗口时绝不主动退出或重启，安装只发生在隐藏到托盘、最小化或退出时。
use futures_util::stream::FuturesUnordered;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

/// 检查更新时单个端点的超时时间；GitHub 直连不可用时尽快切到镜像。
const CHECK_TIMEOUT: Duration = Duration::from_secs(6);
/// 下载安装包的超时时间；安装包约数 MB，慢速网络下需要更宽松。
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(180);
/// 连接超时：避免失效镜像长时间挂住，逐个快速回退。
const CONNECT_TIMEOUT: Duration = Duration::from_secs(6);
/// 更新清单端点：并发请求，取版本号最高的有效清单，避免单个镜像缓存旧版本。
const CHECK_ENDPOINTS: &[&str] = &[
    "https://cdn.jsdelivr.net/gh/wang-stares/qidian@latest/update/latest.json",
    "https://fastly.jsdelivr.net/gh/wang-stares/qidian@latest/update/latest.json",
    "https://gcore.jsdelivr.net/gh/wang-stares/qidian@latest/update/latest.json",
    "https://gh-proxy.com/https://raw.githubusercontent.com/wang-stares/qidian/main/update/latest.json",
    "https://ghproxy.net/https://raw.githubusercontent.com/wang-stares/qidian/main/update/latest.json",
    "https://gh.ddlc.top/https://raw.githubusercontent.com/wang-stares/qidian/main/update/latest.json",
    "https://ghproxy.imciel.com/https://raw.githubusercontent.com/wang-stares/qidian/main/update/latest.json",
    "https://raw.githubusercontent.com/wang-stares/qidian/main/update/latest.json",
    "https://github.com/wang-stares/qidian/releases/latest/download/latest.json",
];
/// GitHub Release 下载加速镜像；仅替换下载地址，安装包仍会经过签名校验。
const DOWNLOAD_MIRRORS: &[&str] = &[
    "https://gh-proxy.com/",
    "https://ghproxy.net/",
    "https://gh.ddlc.top/",
    "https://ghfast.top/",
    "https://github.moeyy.xyz/",
    "https://gh.llkk.cc/",
    "https://ghproxy.imciel.com/",
    "https://ghproxy.cn/",
    "https://ghproxy.cc/",
    "https://hub.gitmirror.com/",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub current_version: String,
    pub notes: String,
    pub date: String,
}

/// 已在后台下载并通过签名校验的更新包；等待合适的静默安装时机。
struct StagedUpdate {
    info: UpdateInfo,
    raw_json: serde_json::Value,
    bytes: Vec<u8>,
}

/// 只保留一份暂存更新；`clear_staged_update` 或成功安装后释放内存。
static STAGED_UPDATE: Mutex<Option<StagedUpdate>> = Mutex::new(None);

const PARTIAL_BIN: &str = "update-partial.bin";
const PARTIAL_META: &str = "update-partial.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PartialMeta {
    version: String,
    #[serde(default)]
    total_bytes: Option<u64>,
    #[serde(default)]
    saved_at: u64,
}

fn partial_paths(app: &AppHandle) -> Option<(PathBuf, PathBuf)> {
    let dir = app.path().app_local_data_dir().ok()?.join("update-cache");
    Some((dir.join(PARTIAL_BIN), dir.join(PARTIAL_META)))
}

fn clear_partial_paths(bin: &Path, meta: &Path) {
    let _ = std::fs::remove_file(bin);
    let _ = std::fs::remove_file(meta);
}

fn load_partial_at(bin: &Path, meta: &Path, version: &str) -> (Vec<u8>, Option<u64>) {
    let parsed = std::fs::read_to_string(meta)
        .ok()
        .and_then(|text| serde_json::from_str::<PartialMeta>(&text).ok())
        .filter(|item| item.version == version);
    let Some(info) = parsed else {
        clear_partial_paths(bin, meta);
        return (Vec::new(), None);
    };
    let bytes = std::fs::read(bin).unwrap_or_default();
    if bytes.is_empty() {
        clear_partial_paths(bin, meta);
        return (Vec::new(), None);
    }
    (bytes, info.total_bytes)
}

fn save_partial_at(
    bin: &Path,
    meta: &Path,
    version: &str,
    bytes: &[u8],
    total: Option<u64>,
) {
    if bytes.is_empty() {
        clear_partial_paths(bin, meta);
        return;
    }
    if let Some(parent) = bin.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let tmp = bin.with_extension("bin.tmp");
    if std::fs::write(&tmp, bytes).is_err() {
        return;
    }
    if bin.exists() {
        let _ = std::fs::remove_file(bin);
    }
    if std::fs::rename(&tmp, bin).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return;
    }
    let saved_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0);
    let info = PartialMeta {
        version: version.to_string(),
        total_bytes: total,
        saved_at,
    };
    if let Ok(data) = serde_json::to_vec_pretty(&info) {
        if std::fs::write(meta, data).is_err() {
            let _ = std::fs::remove_file(bin);
        }
    }
}

fn load_partial_download(app: &AppHandle, version: &str) -> (Vec<u8>, Option<u64>) {
    match partial_paths(app) {
        Some((bin, meta)) => load_partial_at(&bin, &meta, version),
        None => (Vec::new(), None),
    }
}

fn save_partial_download(app: &AppHandle, version: &str, bytes: &[u8], total: Option<u64>) {
    if let Some((bin, meta)) = partial_paths(app) {
        save_partial_at(&bin, &meta, version, bytes, total);
    }
}

fn clear_partial_download(app: &AppHandle) {
    if let Some((bin, meta)) = partial_paths(app) {
        clear_partial_paths(&bin, &meta);
    }
}

fn build_updater(app: &AppHandle, timeout: Duration) -> Result<Updater, String> {
    app.updater_builder()
        .timeout(timeout)
        .configure_client(|builder| builder.connect_timeout(CONNECT_TIMEOUT))
        .build()
        .map_err(|error| format!("更新组件不可用：{error}"))
}

/// 构建带安装参数的 updater：
/// - `silent` 传入 `/S`，安装器完全静默，不弹进度窗口；
/// - `hidden` 传入 `/HIDDEN`，安装完成后由安装器以 `--autostart` 静默重启回托盘；
/// - `restart=false` 时不传 `/R`，安装后不重启（用于退出启点时静默安装，下次启动生效）。
fn build_installer_updater(
    app: &AppHandle,
    silent: bool,
    hidden: bool,
    restart: bool,
) -> Result<Updater, String> {
    let mut builder = app
        .updater_builder()
        .timeout(DOWNLOAD_TIMEOUT)
        .configure_client(|builder| builder.connect_timeout(CONNECT_TIMEOUT))
        .restart_after_install(restart);
    if silent {
        // GetOptions 需要选项后带值才能稳定解析，额外传一个占位值；
        // NSIS 原生的 /S 静默开关与脚本里的 $SilentMode 会一起识别。
        builder = builder.installer_arg("/S").installer_arg("1");
    }
    if hidden {
        builder = builder.installer_arg("/HIDDEN").installer_arg("1");
    }
    builder
        .build()
        .map_err(|error| format!("更新组件不可用：{error}"))
}

fn check_error(error: impl std::fmt::Display) -> String {
    format!(
        "检查更新失败：{error}。请检查网络连接或系统代理设置；若 GitHub 访问受限，可稍后重试。"
    )
}

fn download_error(error: impl std::fmt::Display) -> String {
    format!("下载或安装更新失败：{error}（已尝试 GitHub 直连与镜像）")
}

fn manifest_version(raw: &serde_json::Value) -> (u64, u64, u64) {
    let text = raw.get("version").and_then(|value| value.as_str()).unwrap_or("");
    let core = text.split(['-', '+']).next().unwrap_or("");
    let mut parts = core.split('.').map(|part| part.parse::<u64>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

fn build_http_client() -> Result<reqwest::Client, String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .user_agent("QiDian Updater")
        .timeout(CHECK_TIMEOUT)
        .connect_timeout(CONNECT_TIMEOUT)
        .build()
        .map_err(|error| check_error(error))
}

async fn fetch_manifest(client: &reqwest::Client, url: &str) -> Result<serde_json::Value, String> {
    let response = client
        .get(url)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    response
        .json::<serde_json::Value>()
        .await
        .map_err(|error| error.to_string())
}

/// 并发读取所有更新清单端点，按版本号从高到低返回有效清单。
async fn fetch_manifests() -> Result<Vec<serde_json::Value>, String> {
    let client = build_http_client()?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let tasks = CHECK_ENDPOINTS.iter().map(|url| {
        let client = client.clone();
        let separator = if url.contains('?') { '&' } else { '?' };
        let target = format!("{url}{separator}t={stamp}");
        async move { fetch_manifest(&client, &target).await }
    });
    let results = futures_util::future::join_all(tasks).await;
    let mut manifests: Vec<serde_json::Value> = results
        .into_iter()
        .filter_map(Result::ok)
        .filter(|raw| raw.get("version").and_then(|value| value.as_str()).is_some())
        .collect();
    if manifests.is_empty() {
        return Err("所有更新源均无法连接".to_string());
    }
    manifests.sort_by(|left, right| manifest_version(right).cmp(&manifest_version(left)));
    Ok(manifests)
}

/// 从已获取的清单里挑出比当前版本更新的发布；没有则返回 `None`。
fn resolve_update(app: &AppHandle, manifests: &[serde_json::Value]) -> Result<Option<Update>, String> {
    let updater = build_updater(app, CHECK_TIMEOUT)?;
    let mut parsed_any = false;
    let mut last_error: Option<String> = None;
    for raw in manifests {
        match updater.restore_update(raw.clone()) {
            Ok(Some(update)) => return Ok(Some(update)),
            Ok(None) => parsed_any = true,
            Err(error) => last_error = Some(error.to_string()),
        }
    }
    if !parsed_any {
        if let Some(error) = last_error {
            return Err(check_error(error));
        }
    }
    Ok(None)
}

/// 把更新清单里的 GitHub 下载地址替换为指定地址，保留签名与版本信息。
fn with_download_url(raw: &serde_json::Value, url: &str) -> Option<serde_json::Value> {
    let mut next = raw.clone();
    let platforms = next.get_mut("platforms")?.as_object_mut()?;
    let mut changed = false;
    for platform in platforms.values_mut() {
        let Some(object) = platform.as_object_mut() else {
            continue;
        };
        let Some(existing) = object.get("url").and_then(|value| value.as_str()) else {
            continue;
        };
        if existing.starts_with("https://github.com/") {
            object.insert("url".to_string(), serde_json::Value::String(url.to_string()));
            changed = true;
        }
    }
    changed.then_some(next)
}

/// 进度事件统一使用「累计已下载字节」而不是单块字节：
/// tauri-plugin-updater 的回调参数是本次 chunk 的长度，必须由后端累加后再上报，
/// 否则前端按 chunkLength / contentLength 算出的百分比会停留在 1% 左右来回跳。
/// 同时附带下载速度、预计剩余秒数与当前胜出的下载源域名，便于慢网时判断状态。
fn progress_payload(
    downloaded_bytes: u64,
    content_length: Option<u64>,
    speed_bytes_per_sec: u64,
    eta_seconds: Option<u64>,
    source: Option<&str>,
) -> serde_json::Value {
    serde_json::json!({
        "downloadedBytes": downloaded_bytes,
        "contentLength": content_length.unwrap_or(0),
        "speedBytesPerSec": speed_bytes_per_sec,
        "etaSeconds": eta_seconds,
        "source": source,
    })
}

fn emit_progress(
    app: &AppHandle,
    downloaded_bytes: u64,
    content_length: Option<u64>,
    speed_bytes_per_sec: u64,
    eta_seconds: Option<u64>,
    source: Option<&str>,
) {
    let _ = app.emit(
        "updater://progress",
        progress_payload(
            downloaded_bytes,
            content_length,
            speed_bytes_per_sec,
            eta_seconds,
            source,
        ),
    );
}

fn emit_progress_reset(app: &AppHandle) {
    let _ = app.emit(
        "updater://progress",
        progress_payload(0, Some(0), 0, None, None),
    );
}

/// 从完整 URL 提取用于界面展示的来源域名。
fn url_host(url: &str) -> String {
    let without_scheme = url.split_once("://").map(|(_, rest)| rest).unwrap_or(url);
    let authority = without_scheme
        .split(['/', '?', '#'])
        .next()
        .unwrap_or(without_scheme);
    let host = authority
        .rsplit_once('@')
        .map(|(_, host)| host)
        .unwrap_or(authority);
    let host = host
        .rsplit_once(':')
        .filter(|(_, port)| port.chars().all(|ch| ch.is_ascii_digit()))
        .map(|(host, _)| host)
        .unwrap_or(host);
    host.trim().to_lowercase()
}

/// 解析 `Content-Range: bytes 100-199/1000`，返回分段起点与文件总大小。
/// 总大小可能是 `*`，此时总大小返回 `None`。
fn parse_content_range(value: &str) -> Option<(u64, Option<u64>)> {
    let value = value.trim();
    let rest = value
        .strip_prefix("bytes ")
        .or_else(|| value.strip_prefix("BYTES "))
        .or_else(|| {
            let lower = value.to_ascii_lowercase();
            lower
                .starts_with("bytes ")
                .then(|| value.split_once(' ').map(|(_, rest)| rest))
                .flatten()
        })?;
    let (range, total) = rest.split_once('/')?;
    let (start, _end) = range.split_once('-')?;
    let start = start.trim().parse::<u64>().ok()?;
    let total = match total.trim() {
        "*" => None,
        text => Some(text.parse::<u64>().ok()?),
    };
    Some((start, total))
}

/// 下载源竞速阶段先读取的字节数：所有候选源并发连接，谁先稳定返回这一小段
/// 数据就选谁继续下载，避免在缓慢的 GitHub 直连或失效镜像上干等。
const RACE_BYTES: usize = 64 * 1024;
/// 单个下载源连续多久没有新数据就判定为卡死；用于更快切换到其它源。
const STREAM_READ_TIMEOUT: Duration = Duration::from_secs(15);

/// 竞速阶段从某个候选源读到的响应头与开头字节；保留响应对象以便胜出后继续流式读取。
/// `base_offset` 为响应体第一字节在完整安装包中的偏移：支持 Range 续传时为已下载长度，
/// 若服务端忽略了 Range 并返回完整 200 响应，则重置为 0。
struct RaceWinner {
    index: usize,
    url: String,
    response: reqwest::Response,
    buffer: Vec<u8>,
    base_offset: u64,
    content_length: Option<u64>,
    finished: bool,
}

fn build_download_client() -> Result<reqwest::Client, String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .user_agent("QiDian Updater")
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(STREAM_READ_TIMEOUT)
        .build()
        .map_err(|error| download_error(error))
}

async fn race_fetch(
    client: reqwest::Client,
    index: usize,
    url: String,
    start_offset: u64,
) -> Result<RaceWinner, (usize, String)> {
    let mut range_header = start_offset > 0;
    let (mut response, base_offset, content_length) = loop {
        let mut request = client
            .get(&url)
            .header(reqwest::header::ACCEPT, "application/octet-stream")
            .timeout(DOWNLOAD_TIMEOUT);
        if range_header {
            request = request.header(
                reqwest::header::RANGE,
                format!("bytes={start_offset}-"),
            );
        }
        let response = request
            .send()
            .await
            .map_err(|error| (index, format!("{url}：{error}")))?;
        let status = response.status();
        if range_header && status == reqwest::StatusCode::PARTIAL_CONTENT {
            let header = response
                .headers()
                .get(reqwest::header::CONTENT_RANGE)
                .and_then(|value| value.to_str().ok())
                .unwrap_or_default();
            if let Some((range_start, total)) = parse_content_range(header) {
                if range_start == start_offset {
                    let content_length = total.or_else(|| {
                        response
                            .content_length()
                            .map(|length| start_offset.saturating_add(length))
                    });
                    break (response, start_offset, content_length);
                }
            }
            // 返回了起点不一致的分段，降级为完整请求重新校验。
            range_header = false;
            continue;
        }
        if status == reqwest::StatusCode::OK {
            let content_length = response.content_length();
            break (response, 0, content_length);
        }
        if range_header
            && (status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE || status.is_client_error())
        {
            // 有些代理不支持 Range，退回完整下载，避免续传反而失败。
            range_header = false;
            continue;
        }
        if !status.is_success() {
            return Err((index, format!("{url}：HTTP {status}")));
        }
        let content_length = response.content_length();
        break (response, 0, content_length);
    };
    let remaining = response.content_length();
    let target = remaining
        .map(|length| (length as usize).min(RACE_BYTES))
        .unwrap_or(RACE_BYTES)
        .max(1);
    let mut buffer = Vec::with_capacity(target.min(RACE_BYTES));
    let mut finished = false;
    while buffer.len() < target {
        match response.chunk().await {
            Ok(Some(chunk)) => buffer.extend_from_slice(&chunk),
            Ok(None) => {
                finished = true;
                break;
            }
            Err(error) => return Err((index, format!("{url}：{error}"))),
        }
    }
    if remaining == Some(buffer.len() as u64) {
        finished = true;
    }
    Ok(RaceWinner {
        index,
        url,
        response,
        buffer,
        base_offset,
        content_length,
        finished,
    })
}

/// 所有候选下载源并发启动，第一个返回开头数据的源胜出；其余连接立即丢弃取消。
/// `start_offset > 0` 时请求各源从该字节起续传。
async fn race_download(
    client: &reqwest::Client,
    urls: &[String],
    start_offset: u64,
) -> Result<RaceWinner, String> {
    let mut tasks = FuturesUnordered::new();
    for (index, url) in urls.iter().enumerate() {
        let client = client.clone();
        let url = url.clone();
        tasks.push(async move { race_fetch(client, index, url, start_offset).await });
    }
    let mut last_error: Option<String> = None;
    while let Some(result) = tasks.next().await {
        match result {
            Ok(winner) => return Ok(winner),
            Err((_, error)) => last_error = Some(error),
        }
    }
    Err(last_error.unwrap_or_else(|| "所有下载源均不可用".to_string()))
}

/// 继续读取胜出源的剩余响应体，并按累计字节、下载速度与剩余时间上报进度。
/// 出错时返回已读取到的部分字节，供下一轮换源时通过 Range 续传。
async fn finish_race_download(
    app: &AppHandle,
    mut winner: RaceWinner,
    prefix: &[u8],
) -> Result<Vec<u8>, (Vec<u8>, String)> {
    let source = url_host(&winner.url);
    let source_label = format!("来源 {}", source);
    let total = winner.content_length;
    let base_offset = if winner.base_offset > 0 {
        if winner.base_offset as usize != prefix.len() {
            return Err((
                prefix.to_vec(),
                format!("{source_label}：续传起点与前序分片长度不一致"),
            ));
        }
        winner.base_offset
    } else {
        0
    };
    let mut buffer = if base_offset > 0 {
        let mut combined = Vec::with_capacity(prefix.len() + winner.buffer.len());
        combined.extend_from_slice(prefix);
        combined.extend_from_slice(&winner.buffer);
        combined
    } else {
        winner.buffer
    };
    let mut downloaded = buffer.len() as u64;
    let mut last_emitted = downloaded;
    let mut last_emit_at = Instant::now();
    let mut speed_window_start = Instant::now();
    let mut speed_window_bytes = 0u64;
    let mut speed_bps = 0u64;
    emit_progress(app, downloaded, total, 0, None, Some(&source));
    if winner.finished {
        return Ok(buffer);
    }
    loop {
        match winner.response.chunk().await {
            Ok(Some(chunk)) => {
                let chunk_len = chunk.len() as u64;
                buffer.extend_from_slice(&chunk);
                downloaded = downloaded.saturating_add(chunk_len);
                speed_window_bytes = speed_window_bytes.saturating_add(chunk_len);
                let window_elapsed = speed_window_start.elapsed();
                if window_elapsed >= Duration::from_millis(250) {
                    let instant = speed_window_bytes as f64 / window_elapsed.as_secs_f64();
                    speed_bps = if speed_bps > 0 {
                        (speed_bps as f64 * 0.55 + instant * 0.45) as u64
                    } else {
                        instant as u64
                    };
                    speed_window_start = Instant::now();
                    speed_window_bytes = 0;
                }
                let step = (total.unwrap_or(0) / 100).max(64 * 1024);
                let now = Instant::now();
                if total.map(|value| downloaded >= value).unwrap_or(false)
                    || downloaded.saturating_sub(last_emitted) >= step
                    || now.duration_since(last_emit_at) >= Duration::from_millis(120)
                {
                    last_emitted = downloaded;
                    last_emit_at = now;
                    let eta = total.and_then(|length| {
                        (length > downloaded && speed_bps > 0).then(|| {
                            (length - downloaded + speed_bps - 1) / speed_bps
                        })
                    });
                    emit_progress(
                        app,
                        downloaded,
                        total,
                        speed_bps,
                        eta,
                        Some(&source),
                    );
                }
            }
            Ok(None) => break,
            Err(error) => {
                return Err((buffer, format!("{source_label}：{error}")));
            }
        }
    }
    Ok(buffer)
}

/// 并发竞速选择最快下载源，下载并校验更新包；失败时剔除该源后重新竞速。
async fn download_with_mirrors(app: &AppHandle, update: Update) -> Result<StagedUpdate, String> {
    let info = UpdateInfo {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        notes: update.body.clone().unwrap_or_default(),
        date: update
            .date
            .map(|date| date.to_string())
            .unwrap_or_default(),
    };
    let raw_base = update.raw_json.clone();
    let downloader = build_updater(app, DOWNLOAD_TIMEOUT)?;
    let primary = update.download_url.to_string();
    let mut urls = vec![primary.clone()];
    for prefix in DOWNLOAD_MIRRORS {
        urls.push(format!("{prefix}{primary}"));
    }

    let mut last_error: Option<String> = None;
    let mut candidates: Vec<(String, Update)> = Vec::new();
    for url in urls {
        let Some(raw) = with_download_url(&raw_base, &url) else {
            last_error = Some("更新清单缺少可替换的下载地址".to_string());
            continue;
        };
        match downloader.restore_update(raw) {
            Ok(Some(candidate)) => candidates.push((url, candidate)),
            Ok(None) => continue,
            Err(error) => last_error = Some(error.to_string()),
        }
    }
    if candidates.is_empty() {
        return Err(download_error(
            last_error.unwrap_or_else(|| "所有下载地址均不可用".to_string()),
        ));
    }

    let client = build_download_client()?;
    let (resume, partial_total) = load_partial_download(app, &info.version);
    let mut resume_bytes: Vec<u8> = resume;
    if resume_bytes.is_empty() {
        emit_progress_reset(app);
    } else {
        emit_progress(
            app,
            resume_bytes.len() as u64,
            partial_total,
            0,
            None,
            None,
        );
    }
    let mut excluded: Vec<usize> = Vec::new();
    while excluded.len() < candidates.len() {
        let active: Vec<usize> = (0..candidates.len())
            .filter(|index| !excluded.contains(index))
            .collect();
        let active_urls: Vec<String> = active
            .iter()
            .map(|&index| candidates[index].0.clone())
            .collect();
        let winner = match race_download(&client, &active_urls, resume_bytes.len() as u64).await {
            Ok(winner) => winner,
            Err(error) => {
                if !resume_bytes.is_empty() {
                    // 续传请求失败时退回从零开始，再给剩余源一次机会。
                    resume_bytes.clear();
                    clear_partial_download(app);
                    emit_progress_reset(app);
                    continue;
                }
                last_error = Some(error);
                break;
            }
        };
        let target_index = active[winner.index];
        let url = candidates[target_index].0.clone();
        match finish_race_download(app, winner, &resume_bytes).await {
            Ok(bytes) => {
                if let Err(error) = candidates[target_index].1.verify(&bytes) {
                    last_error = Some(format!("{url}：校验失败 {error}"));
                    excluded.push(target_index);
                    resume_bytes.clear();
                    clear_partial_download(app);
                    emit_progress_reset(app);
                    continue;
                }
                clear_partial_download(app);
                // 下载完成后补发 100%，即使服务端未提供 Content-Length 也能收尾。
                let host = url_host(&url);
                emit_progress(
                    app,
                    bytes.len() as u64,
                    Some(bytes.len() as u64),
                    0,
                    None,
                    Some(&host),
                );
                return Ok(StagedUpdate {
                    info,
                    raw_json: raw_base,
                    bytes,
                });
            }
            Err((partial, error)) => {
                last_error = Some(format!("{url}：{error}"));
                excluded.push(target_index);
                // 断流时保留已经下载的部分，下一轮剩余源通过 Range 从断点续传，
                // 同时落盘，应用重启或稍后自动重试时仍可继续。
                if partial.len() > resume_bytes.len() {
                    resume_bytes = partial;
                }
                save_partial_download(app, &info.version, &resume_bytes, None);
            }
        }
    }

    if resume_bytes.is_empty() {
        clear_partial_download(app);
    } else {
        save_partial_download(app, &info.version, &resume_bytes, None);
    }
    Err(download_error(
        last_error.unwrap_or_else(|| "所有下载地址均不可用".to_string()),
    ))
}

/// 检查更新；已是最新版本时返回 `None`。
#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let manifests = fetch_manifests().await.map_err(check_error)?;
    let update = resolve_update(&app, &manifests)?;
    Ok(update.map(|update| UpdateInfo {
        version: update.version,
        current_version: update.current_version,
        notes: update.body.unwrap_or_default(),
        date: update
            .date
            .map(|date| date.to_string())
            .unwrap_or_default(),
    }))
}

/// 后台静默下载并校验更新包（不安装、不重启）。重复调用同一版本直接复用暂存包。
#[tauri::command]
pub async fn download_update(app: AppHandle, version: Option<String>) -> Result<UpdateInfo, String> {
    if let Ok(cache) = STAGED_UPDATE.lock() {
        if let Some(staged) = cache.as_ref() {
            let same = version
                .as_deref()
                .map(|expected| expected == staged.info.version)
                .unwrap_or(true);
            if same {
                return Ok(staged.info.clone());
            }
        }
    }
    // 目标版本变化时先清掉旧包，避免占用内存或被误安装。
    if let Ok(mut cache) = STAGED_UPDATE.lock() {
        *cache = None;
    }

    let manifests = fetch_manifests().await.map_err(check_error)?;
    let update = resolve_update(&app, &manifests)?
        .ok_or_else(|| "当前已是最新版本".to_string())?;
    let staged = download_with_mirrors(&app, update).await?;
    let info = staged.info.clone();
    if let Ok(mut cache) = STAGED_UPDATE.lock() {
        *cache = Some(staged);
    }
    Ok(info)
}

/// 用已暂存的更新包静默安装；默认保留重启行为，由调用方按场景控制。
fn install_staged_now(
    app: &AppHandle,
    staged: &StagedUpdate,
    hidden: bool,
    restart: bool,
) -> Result<(), String> {
    let silent = hidden || !restart;
    let updater = build_installer_updater(app, silent, hidden, restart)?;
    let candidate = updater
        .restore_update(staged.raw_json.clone())
        .map_err(|error| format!("更新清单无效：{error}"))?
        .ok_or_else(|| "当前已是最新版本".to_string())?;
    if candidate.version != staged.info.version {
        return Err("已下载的更新版本与目标版本不一致".to_string());
    }
    candidate
        .install(&staged.bytes)
        .map_err(|error| download_error(error))?;
    #[cfg(not(windows))]
    if restart {
        app.restart();
    }
    Ok(())
}

fn take_install_staged(app: &AppHandle, hidden: bool, restart: bool) -> Result<(), String> {
    let staged = {
        let Ok(mut cache) = STAGED_UPDATE.lock() else {
            return Err("更新状态不可用".to_string());
        };
        cache.take()
    };
    let Some(staged) = staged else {
        return Err("没有已下载的更新包".to_string());
    };
    match install_staged_now(app, &staged, hidden, restart) {
        Ok(()) => Ok(()),
        Err(error) => {
            // 安装未能启动时放回暂存包，允许稍后重试或退出时继续尝试。
            if let Ok(mut cache) = STAGED_UPDATE.lock() {
                if cache.is_none() {
                    *cache = Some(staged);
                }
            }
            Err(error)
        }
    }
}

pub fn has_staged_update() -> bool {
    STAGED_UPDATE
        .lock()
        .map(|cache| cache.is_some())
        .unwrap_or(false)
}

/// 在后端事件（隐藏到托盘 / 退出）中同步尝试安装已暂存的更新。
/// 成功启动安装程序后 Windows 上插件会立即结束当前进程；失败时保留暂存包并返回 false。
pub fn install_staged_if_ready(app: &AppHandle, hidden: bool, restart: bool) -> bool {
    if !has_staged_update() {
        return false;
    }
    match take_install_staged(app, hidden, restart) {
        Ok(()) => true,
        Err(error) => {
            eprintln!("[启点] 自动安装更新失败: {error}");
            false
        }
    }
}

/// 丢弃暂存的更新包（例如用户关闭自动更新或下载完成后要求取消时）。
#[tauri::command]
pub fn clear_staged_update(app: AppHandle) {
    if let Ok(mut cache) = STAGED_UPDATE.lock() {
        *cache = None;
    }
    clear_partial_download(&app);
}

/// 下载并安装更新；通过 `updater://progress` 上报下载进度。
/// 已暂存的更新直接安装；`hidden=true` 时以静默方式安装并以隐藏方式重启，
/// `restart=false` 时安装后不重启（用于退出启点时静默安装）。
#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    hidden: Option<bool>,
    restart: Option<bool>,
) -> Result<(), String> {
    let hidden = hidden.unwrap_or(false);
    let restart = restart.unwrap_or(true);
    if has_staged_update() {
        return take_install_staged(&app, hidden, restart);
    }
    if hidden {
        return Err("没有已下载的更新包".to_string());
    }

    let manifests = fetch_manifests().await.map_err(check_error)?;
    let update = resolve_update(&app, &manifests)?
        .ok_or_else(|| "当前已是最新版本".to_string())?;
    let staged = download_with_mirrors(&app, update).await?;
    if let Ok(mut cache) = STAGED_UPDATE.lock() {
        *cache = Some(staged);
    }
    // install 失败时 take_install_staged 会把更新包放回，便于界面重试。
    take_install_staged(&app, hidden, restart)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_source_host_from_mirror_urls() {
        assert_eq!(
            url_host("https://gh-proxy.com/https://github.com/wang-stares/qidian/releases/download/v1/a.exe"),
            "gh-proxy.com"
        );
        assert_eq!(
            url_host("https://github.com/wang-stares/qidian/releases/download/v1/a.exe"),
            "github.com"
        );
        assert_eq!(url_host("http://user@example.com:8080/a"), "example.com");
    }

    #[test]
    fn parses_content_range_for_resume() {
        assert_eq!(
            parse_content_range("bytes 1024-2047/8192"),
            Some((1024, Some(8192)))
        );
        assert_eq!(parse_content_range("bytes 0-10/*"), Some((0, None)));
        assert_eq!(parse_content_range("bytes 100-"), None);
        assert_eq!(parse_content_range("items 0-1/2"), None);
    }

    #[test]
    fn partial_download_persists_and_checks_version() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or_default();
        let dir = std::env::temp_dir().join(format!(
            "qidian-update-partial-{}-{nanos}",
            std::process::id()
        ));
        let bin = dir.join(PARTIAL_BIN);
        let meta = dir.join(PARTIAL_META);
        save_partial_at(&bin, &meta, "4.15.0", b"partial-bytes", Some(100));
        let (bytes, total) = load_partial_at(&bin, &meta, "4.15.0");
        assert_eq!(bytes, b"partial-bytes");
        assert_eq!(total, Some(100));
        // 版本变化时旧分片会被清掉，不能用于新安装包。
        let (bytes, total) = load_partial_at(&bin, &meta, "4.16.0");
        assert!(bytes.is_empty());
        assert_eq!(total, None);
        assert!(!bin.exists());
        assert!(!meta.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

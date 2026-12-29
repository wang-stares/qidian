//! 应用更新：每次启动由前端触发一次自动检查；下载与安装仍需用户手动确认。
use serde::Serialize;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

/// 检查更新时单个端点的超时时间；GitHub 直连不可用时尽快切到镜像。
const CHECK_TIMEOUT: Duration = Duration::from_secs(6);
/// 下载安装包的超时时间；安装包约数 MB，慢速网络下需要更宽松。
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(180);
/// 连接超时：避免失效镜像长时间挂住，逐个快速回退。
const CONNECT_TIMEOUT: Duration = Duration::from_secs(6);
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

fn build_updater(app: &AppHandle, timeout: Duration) -> Result<Updater, String> {
    app.updater_builder()
        .timeout(timeout)
        .configure_client(|builder| builder.connect_timeout(CONNECT_TIMEOUT))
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

/// 检查更新；已是最新版本时返回 `None`。
#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let updater = build_updater(&app, CHECK_TIMEOUT)?;
    let update = updater.check().await.map_err(check_error)?;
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

/// 下载并静默安装更新；通过 `updater://progress` 上报下载进度。
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let checker = build_updater(&app, CHECK_TIMEOUT)?;
    let update = checker
        .check()
        .await
        .map_err(check_error)?
        .ok_or_else(|| "当前已是最新版本".to_string())?;

    let downloader = build_updater(&app, DOWNLOAD_TIMEOUT)?;
    let primary = update.download_url.to_string();
    let mut candidates = vec![primary.clone()];
    for prefix in DOWNLOAD_MIRRORS {
        candidates.push(format!("{prefix}{primary}"));
    }

    let mut last_error: Option<String> = None;
    for url in candidates {
        let Some(raw) = with_download_url(&update.raw_json, &url) else {
            last_error = Some("更新清单缺少可替换的下载地址".to_string());
            continue;
        };
        let candidate: Update = match downloader.restore_update(raw) {
            Ok(Some(candidate)) => candidate,
            Ok(None) => continue,
            Err(error) => {
                last_error = Some(error.to_string());
                continue;
            }
        };

        let progress_app = app.clone();
        let result = candidate
            .download_and_install(
                move |chunk_length, content_length| {
                    let _ = progress_app.emit(
                        "updater://progress",
                        serde_json::json!({
                            "chunkLength": chunk_length,
                            "contentLength": content_length,
                        }),
                    );
                },
                || {},
            )
            .await;

        match result {
            Ok(()) => {
                // Windows 上插件启动安装程序后会先结束当前进程，正常路径下这里不会返回。
                app.restart();
            }
            Err(error) => {
                last_error = Some(error.to_string());
                // 下一次重试前清空进度，避免界面停在失败的进度上。
                let _ = app.emit(
                    "updater://progress",
                    serde_json::json!({ "chunkLength": 0, "contentLength": 0 }),
                );
            }
        }
    }

    Err(download_error(
        last_error.unwrap_or_else(|| "所有下载地址均不可用".to_string()),
    ))
}

mod autostart;
mod cleanup;
mod diagnostics;
mod force_delete;
mod frame;
mod hotkeys;
mod icons;
mod launch;
mod lnk;
mod memory;
mod memory_algo;
mod models;
mod modules;
mod network;
mod optimize;
mod performance;
mod powershell;
mod processes;
mod scanner;
mod startup;
mod store;
mod updater;

use models::{
    AppEntry, AppSource, Bootstrap, LaunchTarget, ProcessItem, ProcessTarget, ScanCache,
    ScanOptions, ScanResult, ScannedApp, Settings, StartupScan, TerminateReport,
};
use cleanup::{CleanupDeleteReport, CleanupScan};
use performance::{
    CleanResult, PerfModuleStatus, PerfSystemInfo, PowerInfo, TempScan,
};
use memory::{MemoryCandidatePlan, MemoryStatus};
use modules::ModuleStatus;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::http::{header, HeaderValue, Response, StatusCode};
use tauri::{Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

static HOTKEY_OK: AtomicBool = AtomicBool::new(false);
static TRAY_OK: AtomicBool = AtomicBool::new(false);
static QUITTING: AtomicBool = AtomicBool::new(false);
static CUSTOM_MONITOR: AtomicBool = AtomicBool::new(false);
static MEMORY_WAKE: Mutex<Option<std::sync::mpsc::Sender<()>>> = Mutex::new(None);
static MEMORY_ACTIVE: AtomicBool = AtomicBool::new(false);
static MEMORY_WATCHER: AtomicBool = AtomicBool::new(false);
/// 内存监视线程的停止事件句柄（仅 Windows），用于让阻塞中的等待立即返回。
#[cfg(windows)]
static MEMORY_STOP_EVENT: std::sync::atomic::AtomicIsize =
    std::sync::atomic::AtomicIsize::new(0);
/// 内存监视线程句柄，卸载时 join 确保线程真正退出。
#[cfg(windows)]
static MEMORY_WATCHER_THREAD: Mutex<Option<std::thread::JoinHandle<()>>> = Mutex::new(None);
/// 显示/隐藏快捷键的规范化字符串（`Shortcut::to_string`）。
static HOTKEY_TOGGLE: Mutex<Option<String>> = Mutex::new(None);
/// 应用快捷键：规范化字符串 → 应用 id。
static HOTKEY_APPS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

struct AppState {
    paths: store::Paths,
    /// 共享只读设置快照：后台线程 / 托盘 / 热键读取时只克隆 Arc，不再深拷贝壁纸与分类数据。
    settings: Mutex<Arc<Settings>>,
    apps: Mutex<HashMap<String, ScannedApp>>,
    cache_at: Mutex<Option<u64>>,
    /// 本次启动自动升级的插件名称；前端第一次读取后清空并提示一次。
    auto_updated_modules: Mutex<Vec<String>>,
}

/// 窗口四角是否由 DWM 裁切（Windows 11 build 22000+）。
/// 前端据此决定 CSS 圆角档位：Win10 不裁圆角时回落到 8px。
#[tauri::command]
fn window_round_corners() -> bool {
    frame::dwm_round_supported()
}

#[tauri::command]
fn bootstrap(state: State<'_, AppState>) -> Result<Bootstrap, String> {
    let settings = state
        .settings
        .lock()
        .map_err(|_| "设置状态不可用".to_string())?
        .as_ref()
        .clone();
    let mut apps: Vec<AppEntry> = state
        .apps
        .lock()
        .map_err(|_| "应用索引不可用".to_string())?
        .values()
        .map(|item| item.entry.clone())
        .collect();
    sort_apps(&mut apps);
    let scanned_at = *state
        .cache_at
        .lock()
        .map_err(|_| "扫描状态不可用".to_string())?;
    Ok(Bootstrap {
        settings,
        apps,
        scanned_at,
    })
}

#[tauri::command]
async fn prune_missing_apps(app: tauri::AppHandle) -> Result<Vec<AppEntry>, String> {
    let handle = app.clone();
    let (entries, hotkeys_changed) = tauri::async_runtime::spawn_blocking(move || {
        let state = handle.state::<AppState>();
        let mut apps = state
            .apps
            .lock()
            .map_err(|_| "应用索引不可用".to_string())?;
        let before = apps.len();
        let mut removed = Vec::new();
        apps.retain(|id, item| {
            let alive = launch::target_exists(&item.target);
            if !alive {
                removed.push(id.clone());
            }
            alive
        });
        // 应用已不存在时同步清掉它的图标缓存，避免缓存目录越积越大。
        // 文件名统一按 icons::icon_key 归一化，否则 `custom:` 这类 id 会留下垃圾文件。
        for id in &removed {
            let key = icons::icon_key(id);
            let _ = std::fs::remove_file(state.paths.icons.join(format!("{key}.png")));
            let _ = std::fs::remove_file(state.paths.icons.join(format!("{key}.miss")));
        }
        let mut hotkeys_changed = false;
        if !removed.is_empty() {
            if let Ok(mut guard) = state.settings.lock() {
                let settings = Arc::make_mut(&mut guard);
                let before_hotkeys = settings.app_hotkeys.len();
                settings.app_hotkeys.retain(|id, _| !removed.contains(id));
                if settings.app_hotkeys.len() != before_hotkeys {
                    let snapshot = settings.clone();
                    drop(guard);
                    let _ = store::save_settings(&state.paths, &snapshot);
                    hotkeys_changed = true;
                }
            }
        }
        if apps.len() != before {
            let scanned = apps.values().cloned().collect::<Vec<_>>();
            let scanned_at = *state
                .cache_at
                .lock()
                .map_err(|_| "扫描状态不可用".to_string())?;
            if let Some(scanned_at) = scanned_at {
                let _ = store::save_cache(
                    &state.paths,
                    &ScanCache {
                        schema: scanner::CACHE_SCHEMA,
                        scanned_at,
                        apps: scanned,
                    },
                );
            }
        }
        let mut entries: Vec<AppEntry> = apps.values().map(|item| item.entry.clone()).collect();
        sort_apps(&mut entries);
        Ok::<(Vec<AppEntry>, bool), String>((entries, hotkeys_changed))
    })
    .await
    .map_err(|_| "校验应用列表失败".to_string())??;

    if hotkeys_changed {
        apply_hotkeys(&app, &settings_snapshot(&app));
        refresh_tray_menu(&app);
    }
    Ok(entries)
}

#[tauri::command]
async fn scan_apps(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    force: bool,
) -> Result<ScanResult, String> {
    let paths = state.paths.clone();
    let (options, auto_refresh_hours) = {
        let settings = state
            .settings
            .lock()
            .map_err(|_| "设置状态不可用".to_string())?;
        (
            ScanOptions {
                scan_uwp: settings.scan_uwp,
                include_system_apps: settings.include_system_apps,
                scan_install_dirs: settings.scan_install_dirs,
            },
            settings.auto_refresh_hours,
        )
    };

    let cached_at = *state
        .cache_at
        .lock()
        .map_err(|_| "扫描状态不可用".to_string())?;

    if !force {
        if let Some(timestamp) = cached_at {
            let fresh = if auto_refresh_hours == 0 {
                true
            } else {
                store::now_millis().saturating_sub(timestamp)
                    < u64::from(auto_refresh_hours) * 3_600_000
            };
            if fresh {
                let mut apps: Vec<AppEntry> = state
                    .apps
                    .lock()
                    .map_err(|_| "应用索引不可用".to_string())?
                    .values()
                    .map(|item| item.entry.clone())
                    .collect();
                if !apps.is_empty() {
                    sort_apps(&mut apps);
                    return Ok(ScanResult {
                        apps,
                        scanned_at: timestamp,
                        cached: true,
                        duration_ms: 0,
                    });
                }
            }
        }
    }

    let app_handle = app.clone();
    let outcome =
        tauri::async_runtime::spawn_blocking(move || scanner::scan(&paths, &options, &app_handle))
            .await
            .map_err(|error| error.to_string())??;

    let index: HashMap<String, ScannedApp> = outcome
        .apps
        .into_iter()
        .map(|item| (item.entry.id.clone(), item))
        .collect();
    let mut index = index;
    merge_custom_apps(&mut index, &state.paths);
    let mut apps: Vec<AppEntry> = index.values().map(|item| item.entry.clone()).collect();
    sort_apps(&mut apps);

    *state
        .apps
        .lock()
        .map_err(|_| "应用索引不可用".to_string())? = index;
    *state
        .cache_at
        .lock()
        .map_err(|_| "扫描状态不可用".to_string())? = Some(outcome.scanned_at);

    // 扫描后应用索引变化：重新绑定应用快捷键，并刷新托盘里的快捷启动菜单。
    apply_hotkeys(&app, &settings_snapshot(&app));
    refresh_tray_menu(&app);

    Ok(ScanResult {
        apps,
        scanned_at: outcome.scanned_at,
        cached: false,
        duration_ms: outcome.duration_ms,
    })
}

#[tauri::command]
async fn load_icons(
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    let paths = state.paths.clone();
    let targets: Vec<(String, LaunchTarget)> = {
        let apps = state
            .apps
            .lock()
            .map_err(|_| "应用索引不可用".to_string())?;
        ids.into_iter()
            .take(120)
            .filter_map(|id| apps.get(&id).map(|item| (id.clone(), item.target.clone())))
            .collect()
    };
    tauri::async_runtime::spawn_blocking(move || icons::load_icons(&paths, targets))
        .await
        .map_err(|error| error.to_string())
}

/// 启动后空闲时预热全部图标到磁盘缓存，滚动时直接读盘，不再现场提取。
/// 一次只处理一批，前端按窗口可见性决定是否继续，避免在后台常驻时白跑。
#[tauri::command]
async fn warm_icons(state: State<'_, AppState>) -> Result<icons::WarmOutcome, String> {
    let paths = state.paths.clone();
    let targets: Vec<(String, LaunchTarget)> = {
        let apps = state
            .apps
            .lock()
            .map_err(|_| "应用索引不可用".to_string())?;
        // 全部应用都交给后端过滤已有缓存/失败标记后分批预热；不再只取 HashMap
        // 迭代到的前 400 个，避免应用很多时后面的图标永远轮不到预热。
        apps.iter()
            .map(|(id, item)| (id.clone(), item.target.clone()))
            .collect()
    };
    tauri::async_runtime::spawn_blocking(move || icons::warm_icons(&paths, targets))
        .await
        .map_err(|error| error.to_string())
}

/// 协议图 404 后由前端调用：忽略 `.miss` 标记强制重新提取，结果直接写回缓存。
/// 重试次数与退避由前端控制，后端不做退避；单次最多处理 60 个 id，
/// 避免一次调用把提取线程池占满。
#[tauri::command]
async fn retry_icons(
    // AppHandle 由 Tauri 注入，保留参数以便后续按需通知前端。
    _app: tauri::AppHandle,
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<(), String> {
    let paths = state.paths.clone();
    let targets: Vec<(String, LaunchTarget)> = {
        let apps = state
            .apps
            .lock()
            .map_err(|_| "应用索引不可用".to_string())?;
        let mut seen = HashSet::new();
        let mut targets = Vec::new();
        for id in ids.into_iter().take(60) {
            if !seen.insert(id.clone()) {
                continue;
            }
            if let Some(item) = apps.get(&id) {
                targets.push((id, item.target.clone()));
            }
        }
        targets
    };
    tauri::async_runtime::spawn_blocking(move || icons::retry_icons(&paths, targets))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn launch_app(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let target = {
        let apps = state
            .apps
            .lock()
            .map_err(|_| "应用索引不可用".to_string())?;
        apps.get(&id)
            .map(|item| item.target.clone())
            .ok_or_else(|| "应用不存在或索引已刷新".to_string())?
    };
    launch::launch(&target)?;
    record_usage(&state, &id);
    Ok(())
}

#[tauri::command]
fn launch_app_as_admin(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let target = {
        let apps = state
            .apps
            .lock()
            .map_err(|_| "应用索引不可用".to_string())?;
        apps.get(&id)
            .map(|item| item.target.clone())
            .ok_or_else(|| "应用不存在或索引已刷新".to_string())?
    };
    launch::launch_as_admin(&target)?;
    record_usage(&state, &id);
    Ok(())
}

/// 拖入窗口添加应用：只接受 .exe / .lnk / .url，重复路径返回已有条目。
#[tauri::command]
fn add_custom_app(
    state: State<'_, AppState>,
    path: String,
) -> Result<Option<AppEntry>, String> {
    let trimmed = path.trim().trim_matches('"');
    let source = std::path::Path::new(trimmed);
    if !source.is_file() {
        return Ok(None);
    }
    let ext = source
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "exe" | "lnk" | "url") {
        return Ok(None);
    }
    let name = source
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("未命名程序")
        .to_string();
    let id = custom_app_id(trimmed);
    if let Ok(apps) = state.apps.lock() {
        if let Some(existing) = apps.get(&id) {
            return Ok(Some(existing.entry.clone()));
        }
    }
    let parent = source
        .parent()
        .and_then(|value| value.to_str())
        .map(|value| value.to_string());
    let target = if ext == "exe" {
        LaunchTarget::Executable {
            path: trimmed.to_string(),
            args: None,
            workdir: parent.clone(),
        }
    } else {
        // .lnk / .url 交给 Shell 解析，启动参数在快捷方式内部，不需要拆开。
        LaunchTarget::Shortcut {
            path: trimmed.to_string(),
        }
    };
    let entry = AppEntry {
        id: id.clone(),
        name,
        category: "other".to_string(),
        publisher: None,
        version: None,
        source: AppSource::Custom,
        install_location: parent,
        shortcut_path: Some(trimmed.to_string()),
        launchable: true,
    };
    let item = ScannedApp {
        entry: entry.clone(),
        target,
    };

    let mut stored = store::load_custom_apps(&state.paths);
    stored.retain(|app| app.entry.id != id);
    stored.push(item.clone());
    store::save_custom_apps(&state.paths, &stored)?;

    if let Ok(mut apps) = state.apps.lock() {
        apps.insert(id, item);
    }
    Ok(Some(entry))
}

/// 路径转稳定 id：FNV-1a，只用于去重，不做安全用途。
fn custom_app_id(path: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in path.to_ascii_lowercase().as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("custom:{hash:016x}")
}

/// 把用户添加的应用合并进索引；扫描结果里已有的同 id 条目不重复覆盖。
fn merge_custom_apps(apps: &mut HashMap<String, ScannedApp>, paths: &store::Paths) {
    for item in store::load_custom_apps(paths) {
        apps.entry(item.entry.id.clone()).or_insert(item);
    }
}

/// 记录一次启动，供启动台「常用优先」排序使用。
/// 启动成功才计数；写盘失败不影响启动本身。
fn record_usage(state: &State<'_, AppState>, id: &str) {
    let snapshot = {
        let Ok(mut guard) = state.settings.lock() else {
            return;
        };
        let settings = Arc::make_mut(&mut guard);
        *settings.usage.entry(id.to_string()).or_insert(0) += 1;
        settings.clone()
    };
    let _ = store::save_settings(&state.paths, &snapshot);
}

#[tauri::command]
fn reveal_app(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let target = {
        let apps = state
            .apps
            .lock()
            .map_err(|_| "应用索引不可用".to_string())?;
        apps.get(&id)
            .map(|item| item.target.clone())
            .ok_or_else(|| "应用不存在或索引已刷新".to_string())?
    };
    launch::reveal(&target)
}

/// 把设置写入磁盘并同步到运行时状态：热键、托盘、键盘钩子与内存策略都会一起更新。
/// `merge_usage` 用于普通保存时保留后台线程累加的启动次数；从备份恢复时按备份原样覆盖。
fn apply_settings_update(
    mut settings: Settings,
    state: &AppState,
    app: &tauri::AppHandle,
    merge_usage: bool,
    check_local_wallpapers: bool,
) -> Result<Settings, String> {
    store::sanitize_settings(&mut settings);
    if check_local_wallpapers {
        store::sanitize_imported_settings(&state.paths, &mut settings);
    }
    if merge_usage {
        // 前端持有的设置副本可能早于最近几次启动，合并时按 id 取较大计数，避免把启动次数写回旧值。
        let live_usage = state
            .settings
            .lock()
            .map(|item| item.usage.clone())
            .unwrap_or_default();
        for (id, count) in live_usage {
            let entry = settings.usage.entry(id).or_insert(0);
            if count > *entry {
                *entry = count;
            }
        }
    }
    store::save_settings(&state.paths, &settings)?;
    let previous = state
        .settings
        .lock()
        .map(|item| Arc::clone(&item))
        .unwrap_or_else(|_| Arc::new(Settings::default()));
    *state
        .settings
        .lock()
        .map_err(|_| "设置状态不可用".to_string())? = Arc::new(settings.clone());
    if previous.hotkey_toggle != settings.hotkey_toggle
        || previous.app_hotkeys != settings.app_hotkeys
    {
        apply_hotkeys(app, &settings);
    }
    if previous.double_ctrl_enabled != settings.double_ctrl_enabled {
        // 只有启动插件已安装时才真正启动钩子，避免未安装也常驻低级键盘钩子。
        if settings.double_ctrl_enabled && modules::is_installed(&state.paths.base, "boot") {
            hotkeys::install(app)?;
        } else {
            hotkeys::uninstall();
        }
    }
    if modules::is_installed(&state.paths.base, "boot") {
        hotkeys::update_guard(
            app,
            settings.hotkey_pause_fullscreen,
            &settings.hotkey_pause_apps,
        );
    }
    let tray_changed = previous.hotkey_toggle != settings.hotkey_toggle
        || previous.tray_quick_apps != settings.tray_quick_apps
        || previous.tray_quick_app_ids != settings.tray_quick_app_ids
        || previous.pinned != settings.pinned
        || previous.recent != settings.recent;
    if tray_changed {
        refresh_tray_menu(app);
    }
    if MEMORY_ACTIVE.load(Ordering::SeqCst) {
        memory::apply_policy(app, &settings, "设置变更");
        memory::maybe_scheduled_trim(app, &settings);
        ensure_memory_monitor(app);
        wake_memory_monitor();
    }
    Ok(settings)
}

#[tauri::command]
fn save_settings(
    settings: Settings,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    apply_settings_update(settings, &state, &app, true, false)?;
    Ok(())
}

/// 把设置导出为桌面上的 JSON 备份（不包含壁纸图片文件）。
#[tauri::command]
fn export_settings_backup(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<String, String> {
    let settings = state
        .settings
        .lock()
        .map(|item| Arc::clone(&item))
        .map_err(|_| "设置状态不可用".to_string())?;
    diagnostics::write_settings_backup(&app, &settings)
}

/// 从备份恢复设置，返回服务端脱敏 / 校验后的最终设置。
#[tauri::command]
fn import_settings_backup(
    settings: Settings,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<Settings, String> {
    apply_settings_update(settings, &state, &app, false, true)
}

#[tauri::command]
fn reset_settings(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<Settings, String> {
    let settings = Settings::default();
    store::save_settings(&state.paths, &settings)?;
    *state
        .settings
        .lock()
        .map_err(|_| "设置状态不可用".to_string())? = Arc::new(settings.clone());
    apply_hotkeys(&app, &settings);
    // 默认关闭双击 Ctrl，恢复默认时同步卸载钩子。
    hotkeys::uninstall();
    if modules::is_installed(&state.paths.base, "boot") {
        hotkeys::update_guard(
            &app,
            settings.hotkey_pause_fullscreen,
            &settings.hotkey_pause_apps,
        );
    }
    refresh_tray_menu(&app);
    if MEMORY_ACTIVE.load(Ordering::SeqCst) {
        memory::apply_policy(&app, &settings, "恢复默认");
        memory::maybe_scheduled_trim(&app, &settings);
        ensure_memory_monitor(&app);
        wake_memory_monitor();
    }
    Ok(settings)
}

#[tauri::command]
fn clear_cache(state: State<'_, AppState>) -> Result<(), String> {
    store::clear_cache(&state.paths)?;
    *state
        .cache_at
        .lock()
        .map_err(|_| "扫描状态不可用".to_string())? = None;
    Ok(())
}

#[tauri::command]
fn open_data_dir(state: State<'_, AppState>) -> Result<(), String> {
    launch::open_folder(&state.paths.base)
}

#[tauri::command]
fn open_export_folder(app: tauri::AppHandle, file_path: String) -> Result<(), String> {
    diagnostics::open_export_folder(&app, &file_path)
}

#[tauri::command]
fn save_wallpaper(state: State<'_, AppState>, id: String, data: String) -> Result<u64, String> {
    store::save_wallpaper(&state.paths, &id, &data)
}

#[tauri::command]
fn read_wallpaper(state: State<'_, AppState>, id: String) -> Result<String, String> {
    store::read_wallpaper(&state.paths, &id)
}

#[tauri::command]
fn delete_wallpaper(state: State<'_, AppState>, id: String) -> Result<(), String> {
    store::delete_wallpaper(&state.paths, &id)
}

#[cfg(windows)]
fn set_memory_level(window: &tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows_core::Interface;

    window
        .with_webview(move |webview| {
            let controller = webview.controller();
            let core = match unsafe { controller.CoreWebView2() } {
                Ok(core) => core,
                Err(_) => return,
            };
            let core = match core.cast::<ICoreWebView2_19>() {
                Ok(core) => core,
                Err(_) => return,
            };
            let level = if enabled {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            };
            let _ = unsafe { core.SetMemoryUsageTargetLevel(level) };
        })
        .map_err(|error| error.to_string())
}

#[cfg(not(windows))]
fn set_memory_level(_window: &tauri::WebviewWindow, _enabled: bool) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
fn set_memory_saver(window: tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    // 这是应用级的 WebView2 内存档位调整：隐藏或最小化时降到 LOW，
    // 与内存管理插件是否安装无关，保证常驻托盘时自身占用更低。
    set_memory_level(&window, enabled)
}

/// 窗口隐藏时挂起 WebView2，进一步释放渲染进程占用；显示前必须恢复。
#[cfg(windows)]
pub(crate) fn set_webview_suspended(
    window: &tauri::WebviewWindow,
    suspended: bool,
) -> Result<(), String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_3;
    use windows_core::Interface;

    window
        .with_webview(move |webview| {
            let controller = webview.controller();
            let core = match unsafe { controller.CoreWebView2() } {
                Ok(core) => core,
                Err(_) => return,
            };
            let core = match core.cast::<ICoreWebView2_3>() {
                Ok(core) => core,
                Err(_) => return,
            };
            if suspended {
                let _ = unsafe { core.TrySuspend(None) };
            } else {
                let _ = unsafe { core.Resume() };
            }
        })
        .map_err(|error| error.to_string())
}

#[cfg(not(windows))]
pub(crate) fn set_webview_suspended(
    _window: &tauri::WebviewWindow,
    _suspended: bool,
) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
async fn list_startup(
    state: State<'_, AppState>,
    force: Option<bool>,
) -> Result<StartupScan, String> {
    require_module(&state, "background")?;
    let base = state.paths.base.clone();
    let force = force.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        if force {
            startup::invalidate_probe_cache();
        }
        startup::list_startup(&base)
    })
    .await
    .map_err(|_| "启动项读取失败".to_string())
}

#[tauri::command]
async fn set_startup_enabled(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<StartupScan, String> {
    require_module(&state, "background")?;
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || startup::set_startup_enabled(&base, &id, enabled))
        .await
        .map_err(|_| "修改启动项失败".to_string())?
}

#[tauri::command]
async fn list_processes(state: State<'_, AppState>) -> Result<Vec<ProcessItem>, String> {
    // 进程列表同时被「后台管理」和「内存管理」使用，任一安装即可。
    require_any_module(&state, &["background", "memory"])?;
    tauri::async_runtime::spawn_blocking(processes::list_processes)
        .await
        .map_err(|_| "进程列表读取失败".to_string())?
}

#[tauri::command]
fn terminate_processes(
    state: State<'_, AppState>,
    targets: Vec<ProcessTarget>,
) -> Result<TerminateReport, String> {
    require_module(&state, "background")?;
    Ok(processes::terminate_processes(targets))
}

#[tauri::command]
fn performance_module_status(state: State<'_, AppState>) -> PerfModuleStatus {
    performance::status(&state.paths.base)
}

#[tauri::command]
fn performance_module_install(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<PerfModuleStatus, String> {
    performance::install(&app, &state.paths.base)
}

#[tauri::command]
fn performance_module_uninstall(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<PerfModuleStatus, String> {
    performance::uninstall(&app, &state.paths.base)
}

#[tauri::command]
fn list_modules(state: State<'_, AppState>) -> Vec<ModuleStatus> {
    modules::list(&state.paths.base)
}

/// 取出并清空本次启动随应用自动升级的插件列表，供前端提示一次。
#[tauri::command]
fn take_auto_updated_modules(state: State<'_, AppState>) -> Vec<String> {
    state
        .auto_updated_modules
        .lock()
        .map(|mut list| std::mem::take(&mut *list))
        .unwrap_or_default()
}

#[tauri::command]
fn install_module(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<ModuleStatus>, String> {
    modules::install(&app, &state.paths.base, &id)
}

#[tauri::command]
fn uninstall_module(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<ModuleStatus>, String> {
    require_module(&state, &id)?;
    modules::uninstall(&app, &state.paths.base, &id)
}

/// 用内置最新清单更新已安装插件；保留 installedAt，记录 updatedAt 并重跑安装钩子。
#[tauri::command]
fn update_module(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<ModuleStatus>, String> {
    modules::update(&app, &state.paths.base, &id)
}

#[tauri::command]
async fn cleanup_scan(state: State<'_, AppState>) -> Result<CleanupScan, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || cleanup::scan(&base))
        .await
        .map_err(|_| "应用清理扫描失败".to_string())?
}

/// 3.0.0 下线本地 AI 助手后，清掉旧版本下载的模型、运行时与插件记录，返回释放的字节数。
#[tauri::command]
async fn cleanup_legacy_ai(state: State<'_, AppState>) -> Result<u64, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut freed = 0;
        for path in [base.join("ai"), base.join("modules").join("ai")] {
            if path.exists() {
                freed += store::dir_size(&path);
                let _ = std::fs::remove_dir_all(&path);
            }
        }
        freed
    })
    .await
    .map_err(|_| "清理旧版 AI 组件失败".to_string())
}

#[tauri::command]
async fn cleanup_delete(
    state: State<'_, AppState>,
    paths: Vec<String>,
    recycle: bool,
) -> Result<CleanupDeleteReport, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || cleanup::delete(&base, paths, recycle))
        .await
        .map_err(|_| "删除残留文件夹失败".to_string())?
}

#[tauri::command]
fn cleanup_open(state: State<'_, AppState>, path: String) -> Result<(), String> {
    cleanup::open(&state.paths.base, &path)
}

/// 查询哪些进程正占用给定路径（Restart Manager），供删除失败时提示用户先关闭。
#[tauri::command]
fn check_path_locks(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<cleanup::LockedProcess>, String> {
    require_module(&state, "cleanup")?;
    let paths: Vec<std::path::PathBuf> = paths.into_iter().map(std::path::PathBuf::from).collect();
    Ok(cleanup::file_locks(&paths))
}

/// 把启动台索引里的便携版 / 未登记可执行程序转换为应用管理列表条目，
/// 同时返回规范化后的 exe 与目录用于与注册表条目去重。
fn cleanup_extra_app(
    item: &ScannedApp,
) -> Option<(cleanup::CleanupApp, String, String)> {
    if item.entry.source == AppSource::Uwp {
        return None;
    }
    let LaunchTarget::Executable { path, .. } = &item.target else {
        return None;
    };
    let exe = normalize_app_path(path);
    if exe.is_empty() || is_system_app_path(&exe) {
        return None;
    }
    let raw_dir = item
        .entry
        .install_location
        .as_deref()
        .map(|value| value.trim().trim_matches('"').to_string())
        .filter(|value| !value.is_empty())
        .or_else(|| {
            std::path::Path::new(path)
                .parent()
                .map(|parent| parent.to_string_lossy().to_string())
        })?;
    let normalized_dir = normalize_app_path(&raw_dir);
    if normalized_dir.is_empty() || is_system_app_path(&format!("{normalized_dir}\\")) {
        return None;
    }
    let install_missing = !std::path::Path::new(&raw_dir).is_dir();
    let app = cleanup::CleanupApp {
        id: item.entry.id.clone(),
        name: item.entry.name.clone(),
        publisher: item.entry.publisher.clone(),
        version: item.entry.version.clone(),
        install_location: Some(raw_dir),
        size_bytes: 0,
        scope: String::new(),
        icon_path: Some(path.clone()),
        quiet: false,
        uninstallable: false,
        install_date: None,
        install_missing,
        running_processes: 0,
    };
    Some((app, exe, normalized_dir))
}

#[tauri::command]
async fn cleanup_apps(
    state: State<'_, AppState>,
) -> Result<Vec<cleanup::CleanupApp>, String> {
    let base = state.paths.base.clone();
    let mut apps = tauri::async_runtime::spawn_blocking(move || cleanup::apps(&base))
        .await
        .map_err(|_| "读取已安装应用失败".to_string())??;

    let mut known_exes = HashSet::new();
    let mut known_dirs: Vec<String> = Vec::new();
    for app in &apps {
        if let Some(exe) = &app.icon_path {
            known_exes.insert(normalize_app_path(exe));
        }
        if let Some(dir) = &app.install_location {
            known_dirs.push(normalize_app_path(dir));
        }
    }

    let scanned = state
        .apps
        .lock()
        .map(|apps| apps.values().cloned().collect::<Vec<_>>())
        .unwrap_or_default();
    let mut seen_dirs = HashSet::new();
    let mut added = 0usize;
    for item in scanned {
        let Some((app, exe, dir)) = cleanup_extra_app(&item) else {
            continue;
        };
        if known_exes.contains(&exe) {
            continue;
        }
        if known_dirs
            .iter()
            .any(|known| exe == *known || exe.starts_with(&format!("{known}\\")))
        {
            continue;
        }
        if !seen_dirs.insert(dir) {
            continue;
        }
        if added >= 60 {
            break;
        }
        added += 1;
        apps.push(app);
    }
    cleanup::annotate_running(&mut apps);
    apps.sort_by(|a, b| {
        b.uninstallable
            .cmp(&a.uninstallable)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(apps)
}

fn normalize_app_path(path: &str) -> String {
    path.trim()
        .trim_matches('"')
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

fn is_system_app_path(path: &str) -> bool {
    if path.contains(r"\microsoft\windowsapps\") {
        return true;
    }
    let mut roots = vec![
        r"\windows\system32\".to_string(),
        r"\windows\syswow64\".to_string(),
    ];
    if let Ok(windir) = std::env::var("SystemRoot") {
        let windir = normalize_app_path(&windir);
        roots.push(format!("{windir}\\system32\\"));
        roots.push(format!("{windir}\\syswow64\\"));
    }
    roots.iter().any(|root| path.contains(root.as_str()))
}

#[tauri::command]
async fn cleanup_uninstall(
    state: State<'_, AppState>,
    id: String,
    remove_leftovers: bool,
    remove_data: Option<bool>,
) -> Result<cleanup::UninstallReport, String> {
    let base = state.paths.base.clone();
    let remove_data = remove_data.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        cleanup::uninstall(&base, &id, remove_leftovers, remove_data)
    })
    .await
    .map_err(|_| "卸载应用失败".to_string())?
}

#[tauri::command]
async fn cleanup_app_icon(
    state: State<'_, AppState>,
    path: String,
) -> Result<Option<String>, String> {
    require_module(&state, "cleanup")?;
    let executable = path.trim().trim_matches('"').to_string();
    if executable.is_empty() {
        return Ok(None);
    }
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || icons::load_executable_icon(&paths, &executable))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn cleanup_app_detail(
    state: State<'_, AppState>,
    id: String,
) -> Result<cleanup::AppDetail, String> {
    let base = state.paths.base.clone();
    let task_id = id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || cleanup::app_detail(&base, &task_id))
        .await
        .map_err(|_| "读取应用详情失败".to_string())?;
    match result {
        Ok(detail) => Ok(detail),
        Err(error) => {
            // 便携版 / 未登记应用不在卸载注册表里，从启动台索引补充详情。
            let fallback = state
                .apps
                .lock()
                .ok()
                .and_then(|apps| apps.get(&id).cloned())
                .and_then(|item| cleanup_extra_app(&item).map(|(app, _, _)| app));
            if let Some(app) = fallback {
                tauri::async_runtime::spawn_blocking(move || cleanup::detail_for_app(&app))
                    .await
                    .map_err(|_| "读取应用详情失败".to_string())?
            } else {
                Err(error)
            }
        }
    }
}

#[tauri::command]
async fn cleanup_measure_apps(
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<Vec<cleanup::AppMeasure>, String> {
    let base = state.paths.base.clone();
    let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
    let extra: Vec<cleanup::CleanupApp> = state
        .apps
        .lock()
        .map(|apps| {
            apps.values()
                .filter(|item| ids.is_empty() || wanted.contains(item.entry.id.as_str()))
                .filter_map(|item| cleanup_extra_app(item).map(|(app, _, _)| app))
                .collect()
        })
        .unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || cleanup::measure_apps(&base, ids, extra))
        .await
        .map_err(|_| "统计应用占用失败".to_string())?
}

#[tauri::command]
async fn cleanup_set_ignored(
    state: State<'_, AppState>,
    path: String,
    ignored: bool,
) -> Result<Vec<String>, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || cleanup::set_ignored(&base, &path, ignored))
        .await
        .map_err(|_| "更新忽略名单失败".to_string())?
}

#[tauri::command]
async fn cleanup_scan_registry(
    state: State<'_, AppState>,
) -> Result<Vec<cleanup::RegistryOrphan>, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || cleanup::scan_registry(&base))
        .await
        .map_err(|_| "扫描注册表残留失败".to_string())?
}

#[tauri::command]
async fn cleanup_delete_registry(
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<cleanup::RegistryDeleteReport, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || cleanup::delete_registry(&base, ids))
        .await
        .map_err(|_| "删除注册表残留失败".to_string())?
}

#[tauri::command]
async fn cleanup_history(
    state: State<'_, AppState>,
) -> Result<Vec<cleanup::UninstallRecord>, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || cleanup::history(&base))
        .await
        .map_err(|_| "读取卸载记录失败".to_string())?
}

#[tauri::command]
async fn cleanup_clear_history(state: State<'_, AppState>) -> Result<(), String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || cleanup::clear_history(&base))
        .await
        .map_err(|_| "清空卸载记录失败".to_string())?
}

#[tauri::command]
async fn cleanup_export_apps(
    state: State<'_, AppState>,
    measures: Option<HashMap<String, cleanup::ExportMeasure>>,
) -> Result<String, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || cleanup::export_apps(&base, measures))
        .await
        .map_err(|_| "导出应用列表失败".to_string())?
}

#[tauri::command]
async fn performance_system_info(state: State<'_, AppState>) -> Result<PerfSystemInfo, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || performance::system_info(&base))
        .await
        .map_err(|_| "系统体检失败".to_string())?
}

#[tauri::command]
async fn performance_scan_temp(state: State<'_, AppState>, days: u32) -> Result<TempScan, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || performance::scan_temp(&base, days))
        .await
        .map_err(|_| "临时文件扫描失败".to_string())?
}

#[tauri::command]
async fn performance_clean_temp(
    state: State<'_, AppState>,
    categories: Vec<String>,
    days: u32,
) -> Result<CleanResult, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || performance::clean_temp(&base, categories, days))
        .await
        .map_err(|_| "临时文件清理失败".to_string())?
}

#[tauri::command]
async fn performance_disk_usage(
    state: State<'_, AppState>,
    drive: Option<String>,
    force: Option<bool>,
    path: Option<String>,
) -> Result<performance::DiskUsageScan, String> {
    let base = state.paths.base.clone();
    let force = force.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        performance::disk_usage(&base, drive, force, path)
    })
    .await
    .map_err(|_| "磁盘空间分析失败".to_string())?
}

#[tauri::command]
fn performance_disk_reveal(state: State<'_, AppState>, path: String) -> Result<(), String> {
    performance::reveal_disk_path(&state.paths.base, &path)
}

#[tauri::command]
async fn optimize_hibernate_status(
    state: State<'_, AppState>,
) -> Result<performance::HibernateInfo, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || performance::hibernate_status(&base))
        .await
        .map_err(|_| "读取休眠状态失败".to_string())?
}

#[tauri::command]
async fn optimize_set_hibernate(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<performance::HibernateResult, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || performance::set_hibernate(&base, enabled))
        .await
        .map_err(|_| "修改休眠设置失败".to_string())?
}

#[tauri::command]
async fn performance_set_power(
    state: State<'_, AppState>,
    guid: String,
) -> Result<PowerInfo, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || performance::set_power(&base, &guid))
        .await
        .map_err(|_| "切换电源计划失败".to_string())?
}

#[tauri::command]
async fn performance_flush_dns(state: State<'_, AppState>) -> Result<String, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || performance::flush_dns(&base))
        .await
        .map_err(|_| "刷新 DNS 失败".to_string())?
}

/// 优化插件的当前电源计划查询，独立于体检数据。
#[tauri::command]
async fn optimize_power_status(state: State<'_, AppState>) -> Result<performance::PowerInfo, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || performance::power_status(&base))
        .await
        .map_err(|_| "读取电源计划失败".to_string())?
}

#[tauri::command]
fn optimize_list(state: State<'_, AppState>) -> Result<Vec<optimize::OptimizeItem>, String> {
    optimize::list(&state.paths.base)
}

#[tauri::command]
async fn optimize_apply(
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<optimize::OptimizeOutcome, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || optimize::apply(&base, ids))
        .await
        .map_err(|_| "应用优化项失败".to_string())?
}

#[tauri::command]
async fn optimize_restore(
    state: State<'_, AppState>,
    ids: Vec<String>,
    all: bool,
) -> Result<optimize::OptimizeOutcome, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || optimize::restore(&base, ids, all))
        .await
        .map_err(|_| "还原优化项失败".to_string())?
}

/// 当前进程是否为管理员令牌：决定系统级清理（Windows 临时目录、更新缓存等）
/// 是否需要先做提权。主程序默认以管理员运行，普通权限会返回 false。
#[tauri::command]
fn elevated_status() -> bool {
    optimize::is_elevated()
}

/// 读取当前各接口的 DNS 配置与是否已切换公共 DNS 的备份信息。
#[tauri::command]
async fn optimize_dns_status(
    state: State<'_, AppState>,
) -> Result<network::DnsStatus, String> {
    require_module(&state, "optimize")?;
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || network::dns_status(&base))
        .await
        .map_err(|_| "读取 DNS 状态失败".to_string())?
}

/// 一键切换公共 DNS（阿里/腾讯/Google/Cloudflare），切换前自动备份原配置。
#[tauri::command]
async fn optimize_dns_set(
    state: State<'_, AppState>,
    preset: String,
) -> Result<optimize::OptimizeOutcome, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || optimize::dns_set(&base, &preset))
        .await
        .map_err(|_| "切换 DNS 失败".to_string())?
}

/// 还原为切换公共 DNS 前的原始配置，并清除备份。
#[tauri::command]
async fn optimize_dns_restore(
    state: State<'_, AppState>,
) -> Result<optimize::OptimizeOutcome, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || optimize::dns_restore(&base))
        .await
        .map_err(|_| "还原 DNS 失败".to_string())?
}

/// 网络连通性诊断：公网可达性 + 域名解析测试，只读不会修改任何配置。
#[tauri::command]
async fn optimize_network_diag(
    state: State<'_, AppState>,
) -> Result<network::DiagReport, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if crate::modules::is_installed(&base, "optimize") {
            network::diagnose()
        } else {
            Err("系统优化模块尚未安装".to_string())
        }
    })
    .await
    .map_err(|_| "网络诊断失败".to_string())?
}

/// 公共 DNS 解析测速：并发向四家公共 DNS 查询常见域名并计时，只读不改配置。
#[tauri::command]
async fn optimize_dns_benchmark(
    state: State<'_, AppState>,
) -> Result<network::DnsBenchmarkReport, String> {
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if crate::modules::is_installed(&base, "optimize") {
            network::benchmark()
        } else {
            Err("系统优化模块尚未安装".to_string())
        }
    })
    .await
    .map_err(|_| "DNS 解析测速失败".to_string())?
}

#[tauri::command]
fn autostart_status(state: State<'_, AppState>) -> Result<bool, String> {
    require_module(&state, "boot")?;
    Ok(autostart::is_enabled())
}

#[tauri::command]
fn set_autostart(state: State<'_, AppState>, enabled: bool) -> Result<bool, String> {
    require_module(&state, "boot")?;
    autostart::set_enabled(enabled)
}

#[tauri::command]
fn hotkey_status(state: State<'_, AppState>) -> Result<Vec<hotkeys::HotkeyStatus>, String> {
    require_module(&state, "boot")?;
    Ok(hotkeys::status())
}

/// 当前是否因全屏或指定应用在前台而暂停了全局快捷键。
#[tauri::command]
fn hotkey_pause_state(state: State<'_, AppState>) -> Result<hotkeys::HotkeyPauseState, String> {
    require_module(&state, "boot")?;
    Ok(hotkeys::pause_state())
}

/// 当前有可见窗口的应用列表，供「避让的应用」选择。
#[tauri::command]
fn hotkey_window_apps(state: State<'_, AppState>) -> Result<Vec<hotkeys::WindowApp>, String> {
    require_module(&state, "boot")?;
    Ok(hotkeys::window_apps())
}

/// 把显示/隐藏与应用快捷键恢复为默认值，并立即重新注册。
#[tauri::command]
fn hotkey_restore_defaults(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    require_module(&state, "boot")?;
    let snapshot = {
        let mut guard = state
            .settings
            .lock()
            .map_err(|_| "设置状态不可用".to_string())?;
        let settings = Arc::make_mut(&mut guard);
        settings.hotkey_toggle = models::DEFAULT_HOTKEY_TOGGLE.to_string();
        settings.app_hotkeys.clear();
        settings.clone()
    };
    store::save_settings(&state.paths, &snapshot)?;
    apply_hotkeys(&app, &snapshot);
    refresh_tray_menu(&app);
    Ok(())
}

/// 开/关「双击 Ctrl 唤出窗口」钩子，并把开关写回设置。
#[tauri::command]
fn set_double_ctrl(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<(), String> {
    require_module(&state, "boot")?;
    if enabled {
        hotkeys::install(&app)?;
    } else {
        hotkeys::uninstall();
    }
    let snapshot = {
        let mut guard = state
            .settings
            .lock()
            .map_err(|_| "设置状态不可用".to_string())?;
        let settings = Arc::make_mut(&mut guard);
        settings.double_ctrl_enabled = enabled;
        settings.clone()
    };
    store::save_settings(&state.paths, &snapshot)?;
    Ok(())
}

#[tauri::command]
fn started_hidden() -> bool {
    std::env::args().any(|arg| arg == "--autostart") && TRAY_OK.load(Ordering::SeqCst)
}

#[tauri::command]
fn tray_status() -> bool {
    TRAY_OK.load(Ordering::SeqCst)
}

/// 应用退出 / 隐藏到托盘时，若已开启自动更新且已有后台下载好的更新包，
/// 则在不妨碍当前使用的位置静默安装：隐藏到托盘时静默重启回托盘，
/// 真正退出时只静默安装不重启，下次启动直接是新版本。
fn auto_install_staged_update(app: &tauri::AppHandle, hidden: bool, restart: bool) {
    if !settings_snapshot(app).auto_download_updates {
        return;
    }
    updater::install_staged_if_ready(app, hidden, restart);
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    QUITTING.store(true, Ordering::SeqCst);
    // 退出前先尝试静默安装后台已下载的更新（不弹出界面、不强制重启）。
    auto_install_staged_update(&app, false, false);
    app.exit(0);
}

#[tauri::command]
fn memory_status(state: State<'_, AppState>) -> Result<MemoryStatus, String> {
    require_module(&state, "memory")?;
    let settings = state
        .settings
        .lock()
        .map(|settings| settings.clone())
        .unwrap_or_default();
    Ok(memory::status(&settings))
}

#[tauri::command]
fn memory_apply(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<MemoryStatus, String> {
    require_module(&state, "memory")?;
    Ok(apply_memory_policy(&app, "手动检查"))
}

#[tauri::command]
async fn memory_trim(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<MemoryStatus, String> {
    require_module(&state, "memory")?;
    let settings = state
        .settings
        .lock()
        .map(|settings| settings.clone())
        .unwrap_or_default();
    // 释放全部应用时枚举进程会有一定耗时，放到阻塞线程，避免卡住界面。
    let status = tauri::async_runtime::spawn_blocking(move || memory::trim_now(&app, &settings))
        .await
        .map_err(|error| error.to_string())?;
    Ok(status)
}

#[tauri::command]
async fn memory_trim_app(
    state: State<'_, AppState>,
    name: String,
    pids: Vec<u32>,
) -> Result<MemoryStatus, String> {
    require_module(&state, "memory")?;
    let settings = state
        .settings
        .lock()
        .map(|settings| settings.clone())
        .unwrap_or_default();
    let label = if name.trim().is_empty() {
        "应用".to_string()
    } else {
        name
    };
    // 逐个进程释放工作集，放到阻塞线程避免影响界面。
    tauri::async_runtime::spawn_blocking(move || memory::trim_app(&settings, &label, &pids))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn memory_trim_selected(
    state: State<'_, AppState>,
    keys: Vec<String>,
) -> Result<MemoryStatus, String> {
    require_module(&state, "memory")?;
    let settings = state
        .settings
        .lock()
        .map(|settings| settings.clone())
        .unwrap_or_default();
    let mut keys = keys;
    keys.truncate(64);
    tauri::async_runtime::spawn_blocking(move || memory::trim_selected(&settings, &keys))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn memory_candidates(
    state: State<'_, AppState>,
) -> Result<MemoryCandidatePlan, String> {
    require_module(&state, "memory")?;
    let settings = state
        .settings
        .lock()
        .map(|settings| settings.clone())
        .unwrap_or_default();
    // 进程枚举与评分可能读取数百个进程，放到阻塞线程避免卡住界面。
    tauri::async_runtime::spawn_blocking(move || memory::candidate_plan(&settings))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn memory_purge_system(state: State<'_, AppState>) -> Result<u64, String> {
    require_module(&state, "optimize")?;
    let base = state.paths.base.clone();
    tauri::async_runtime::spawn_blocking(move || memory::purge_system(&base))
        .await
        .map_err(|error| error.to_string())?
}

fn require_module(state: &AppState, id: &str) -> Result<(), String> {
    if modules::is_installed(&state.paths.base, id) {
        Ok(())
    } else {
        Err("插件未安装".to_string())
    }
}

/// 共享命令由多个插件复用（如进程列表同时服务「后台管理」与「内存管理」），
/// 任意一个已安装即可执行。
fn require_any_module(state: &AppState, ids: &[&str]) -> Result<(), String> {
    if ids
        .iter()
        .any(|id| modules::is_installed(&state.paths.base, id))
    {
        Ok(())
    } else {
        Err("插件未安装".to_string())
    }
}

/// 自定义模式才启动定时线程；自动模式完全依赖系统低内存通知。
/// 线程阻塞在 recv_timeout 上，设置变化时被唤醒，不做短周期轮询。
fn ensure_memory_monitor(app: &tauri::AppHandle) {
    if !MEMORY_ACTIVE.load(Ordering::SeqCst) {
        return;
    }
    if settings_snapshot(app).memory_mode != "custom" {
        return;
    }
    if CUSTOM_MONITOR.swap(true, Ordering::SeqCst) {
        return;
    }
    let (sender, receiver) = std::sync::mpsc::channel::<()>();
    if let Ok(mut slot) = MEMORY_WAKE.lock() {
        *slot = Some(sender);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        use std::sync::mpsc::RecvTimeoutError;

        loop {
            if !MEMORY_ACTIVE.load(Ordering::SeqCst) {
                break;
            }
            let settings = settings_snapshot(&app);
            if settings.memory_mode != "custom" {
                break;
            }
            let mut interval =
                Duration::from_secs(u64::from(memory::effective_interval(&settings)));
            // 开启定时释放时按不超过 30 秒的节奏唤醒，确保到点后及时执行。
            if settings.memory_scheduled_trim_min > 0 {
                interval = interval.min(Duration::from_secs(30));
            }
            match receiver.recv_timeout(interval) {
                Ok(()) => continue,
                Err(RecvTimeoutError::Timeout) => {
                    let settings = settings_snapshot(&app);
                    if settings.memory_mode == "custom" {
                        memory::apply_policy(&app, &settings, "定时检查");
                        memory::maybe_idle_trim(&app, &settings);
                        memory::maybe_scheduled_trim(&app, &settings);
                    }
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
        CUSTOM_MONITOR.store(false, Ordering::SeqCst);
        if let Ok(mut slot) = MEMORY_WAKE.lock() {
            *slot = None;
        }
    });
}

fn wake_memory_monitor() {
    if let Ok(slot) = MEMORY_WAKE.lock() {
        if let Some(sender) = slot.as_ref() {
            let _ = sender.send(());
        }
    }
}

#[cfg(windows)]
fn spawn_memory_watcher(app: tauri::AppHandle) {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::Memory::{
        CreateMemoryResourceNotification, HighMemoryResourceNotification,
        LowMemoryResourceNotification,
    };
    use windows::Win32::System::Threading::{CreateEventW, WaitForMultipleObjects};

    if MEMORY_WATCHER.swap(true, Ordering::SeqCst) {
        return;
    }
    // 手动复位的停止事件：卸载时 SetEvent，让阻塞中的 WaitForMultipleObjects 立即返回。
    let Ok(stop) = (unsafe { CreateEventW(None, true, false, None) }) else {
        MEMORY_WATCHER.store(false, Ordering::SeqCst);
        return;
    };
    MEMORY_STOP_EVENT.store(stop.0 as isize, Ordering::SeqCst);
    // HANDLE 不是 Send，线程内用整数句柄重建。
    let stop_raw = stop.0 as isize;
    let thread = std::thread::spawn(move || {
        let stop = HANDLE(stop_raw as *mut std::ffi::c_void);
        let low = unsafe { CreateMemoryResourceNotification(LowMemoryResourceNotification) };
        let high = unsafe { CreateMemoryResourceNotification(HighMemoryResourceNotification) };
        let (Ok(low), Ok(high)) = (low, high) else {
            let _ = unsafe { CloseHandle(stop) };
            MEMORY_STOP_EVENT.store(0, Ordering::SeqCst);
            MEMORY_WATCHER.store(false, Ordering::SeqCst);
            return;
        };
        let handles = [low, high, stop];
        let mut last: Option<bool> = None;
        loop {
            if !MEMORY_ACTIVE.load(Ordering::SeqCst) {
                break;
            }
            // 自动模式采用「系统通知 + 自适应巡检」：低 / 高内存通知仍然立即响应，
            // 同时按压力与趋势决定巡检间隔（紧张 15 秒、充裕 120–300 秒），
            // 避免 Windows 低内存通知触发偏晚时错过自定义阈值或预测窗口。
            // 开启空闲 / 定时释放时巡检间隔不超过 30 秒，保证到点后及时执行。
            let watch_settings = settings_snapshot(&app);
            let periodic = watch_settings.memory_idle_trim
                || watch_settings.memory_scheduled_trim_min > 0;
            let wait_ms = if watch_settings.memory_mode == "auto" {
                let adaptive_ms = memory::effective_interval(&watch_settings).saturating_mul(1000);
                let base = if periodic {
                    adaptive_ms.min(30_000)
                } else {
                    adaptive_ms
                };
                base.clamp(5_000, 300_000)
            } else if periodic {
                30_000
            } else {
                300_000
            };
            let result = unsafe { WaitForMultipleObjects(&handles, false, wait_ms) };
            let index = result.0;
            // 停止事件被触发：立即退出，不再空转。
            if index == 2 {
                break;
            }
            if index > 2 {
                // 超时也做一次策略巡检与空闲 / 定时检查，不依赖内存通知。
                let settings = settings_snapshot(&app);
                if MEMORY_ACTIVE.load(Ordering::SeqCst) && settings.memory_mode == "auto" {
                    memory::apply_policy(&app, &settings, "自动巡检");
                    if settings.memory_idle_trim {
                        memory::maybe_idle_trim(&app, &settings);
                    }
                    if settings.memory_scheduled_trim_min > 0 {
                        memory::maybe_scheduled_trim(&app, &settings);
                    }
                }
                continue;
            }
            let is_low = index == 0;
            if last == Some(is_low) {
                std::thread::sleep(Duration::from_secs(10));
                continue;
            }
            last = Some(is_low);
            let app = app.clone();
            let reason = if is_low { "系统低内存" } else { "系统内存恢复" };
            let task_app = app.clone();
            let _ = app.run_on_main_thread(move || {
                let settings = settings_snapshot(&task_app);
                if MEMORY_ACTIVE.load(Ordering::SeqCst) && settings.memory_mode == "auto" {
                    memory::apply_policy(&task_app, &settings, reason);
                }
            });
        }
        let _ = unsafe { CloseHandle(low) };
        let _ = unsafe { CloseHandle(high) };
        let _ = unsafe { CloseHandle(stop) };
        MEMORY_STOP_EVENT.store(0, Ordering::SeqCst);
        MEMORY_WATCHER.store(false, Ordering::SeqCst);
    });
    if let Ok(mut slot) = MEMORY_WATCHER_THREAD.lock() {
        *slot = Some(thread);
    }
}

#[cfg(windows)]
fn stop_memory_watcher() {
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::Threading::SetEvent;

    let event = MEMORY_STOP_EVENT.swap(0, Ordering::SeqCst);
    if event != 0 {
        let _ = unsafe { SetEvent(HANDLE(event as *mut std::ffi::c_void)) };
    }
    let thread = MEMORY_WATCHER_THREAD
        .lock()
        .ok()
        .and_then(|mut slot| slot.take());
    if let Some(thread) = thread {
        let _ = thread.join();
    }
    MEMORY_WATCHER.store(false, Ordering::SeqCst);
}

#[cfg(not(windows))]
fn spawn_memory_watcher(_app: tauri::AppHandle) {}

#[cfg(not(windows))]
fn stop_memory_watcher() {}

fn show_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = set_memory_level(&window, false);
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    if MEMORY_ACTIVE.load(Ordering::SeqCst) {
        let settings = settings_snapshot(app);
        memory::on_shown(app, &settings);
    }
    let _ = app.emit("memory-restore", ());
}

fn hide_main(app: &tauri::AppHandle) {
    let settings = settings_snapshot(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
        let _ = set_memory_level(&window, true);
    }
    if MEMORY_ACTIVE.load(Ordering::SeqCst) {
        memory::on_hidden(app, &settings);
    }
    // 窗口隐藏后释放后端进程 / 资源采样与启动项快照缓存，常驻托盘时占用更低。
    processes::clear_caches();
    startup::clear_runtime_caches();
    // 用户已把启点收进托盘 / 最小化，此时静默安装更新并隐藏重启不会打断使用。
    auto_install_staged_update(app, true, true);
}

fn settings_snapshot(app: &tauri::AppHandle) -> Arc<Settings> {
    app.try_state::<AppState>()
        .and_then(|state| {
            state
                .settings
                .lock()
                .ok()
                .map(|settings| Arc::clone(&settings))
        })
        .unwrap_or_default()
}

fn apply_memory_policy(app: &tauri::AppHandle, reason: &str) -> MemoryStatus {
    let settings = settings_snapshot(app);
    if !MEMORY_ACTIVE.load(Ordering::SeqCst) {
        return memory::status(&settings);
    }
    memory::apply_policy(app, &settings, reason)
}

fn module_base(app: &tauri::AppHandle) -> std::path::PathBuf {
    app.try_state::<AppState>()
        .map(|state| state.paths.base.clone())
        .unwrap_or_default()
}

/// 全局快捷键必须带 Ctrl / Alt / Win，或使用 F1–F24；
/// 拒绝 Shift+字母这类会拦截日常输入的组合。
fn shortcut_is_safe(accelerator: &str, shortcut: &Shortcut) -> bool {
    let strong = shortcut.mods.contains(Modifiers::CONTROL)
        || shortcut.mods.contains(Modifiers::ALT)
        || shortcut.mods.contains(Modifiers::SUPER);
    if strong {
        return true;
    }
    let key = accelerator.rsplit('+').next().unwrap_or("").trim();
    let upper = key.to_uppercase();
    upper.len() <= 3
        && upper.starts_with('F')
        && upper[1..].chars().all(|ch| ch.is_ascii_digit())
        && !upper[1..].is_empty()
}

/// 注册单个快捷键；失败时尽量区分「被其他程序占用」与原始错误。
fn register_hotkey<R: tauri::Runtime>(
    shortcuts: &tauri_plugin_global_shortcut::GlobalShortcut<R>,
    shortcut: Shortcut,
) -> Result<(), String> {
    #[cfg(windows)]
    if hotkeys::hotkey_occupied(&shortcut) {
        return Err("已被其他程序占用".to_string());
    }
    match shortcuts.register(shortcut) {
        Ok(()) => Ok(()),
        Err(error) => {
            let message = error.to_string();
            // 插件把 Win32 的 1409 包装成 AlreadyRegistered，这里兜底识别。
            if message.to_ascii_lowercase().contains("already registered") {
                Err("已被其他程序占用".to_string())
            } else {
                Err(message)
            }
        }
    }
}

/// 重新注册显示快捷键与所有应用快捷键。先全部注销，避免设置变更后残留旧组合。
/// 每次注册的结果都会记录到 hotkeys 模块，供前端展示。
fn apply_hotkeys(
    app: &tauri::AppHandle,
    settings: &Settings,
) -> Vec<hotkeys::HotkeyStatus> {
    let shortcuts = app.global_shortcut();
    if hotkeys::is_paused() {
        // 避让期间不注册任何全局快捷键；退出全屏或指定应用后由监视线程重新调用本函数恢复。
        let _ = shortcuts.unregister_all();
        return hotkeys::status();
    }
    let _ = shortcuts.unregister_all();
    let mut statuses: Vec<hotkeys::HotkeyStatus> = Vec::new();

    if !modules::is_installed(&module_base(app), "boot") {
        HOTKEY_OK.store(false, Ordering::SeqCst);
        if let Ok(mut slot) = HOTKEY_TOGGLE.lock() {
            *slot = None;
        }
        if let Ok(mut map) = HOTKEY_APPS.lock() {
            *map = None;
        }
        statuses.push(hotkeys::HotkeyStatus {
            id: "toggle".to_string(),
            accelerator: settings.hotkey_toggle.clone(),
            ok: false,
            reason: Some("启动插件未安装".to_string()),
        });
        let mut bindings = settings.app_hotkeys.iter().collect::<Vec<_>>();
        bindings.sort_by(|a, b| a.0.cmp(b.0));
        for (app_id, accelerator) in bindings {
            statuses.push(hotkeys::HotkeyStatus {
                id: format!("app:{app_id}"),
                accelerator: accelerator.clone(),
                ok: false,
                reason: Some("启动插件未安装".to_string()),
            });
        }
        hotkeys::set_status(statuses.clone());
        return statuses;
    }

    let mut registered_toggle: Option<String> = None;
    let mut toggle_status = hotkeys::HotkeyStatus {
        id: "toggle".to_string(),
        accelerator: settings.hotkey_toggle.clone(),
        ok: false,
        reason: None,
    };
    match settings.hotkey_toggle.parse::<Shortcut>() {
        Ok(shortcut) if !shortcut_is_safe(&settings.hotkey_toggle, &shortcut) => {
            toggle_status.reason = Some("需要 Ctrl / Alt / Win，或使用 F1–F24".to_string());
        }
        Ok(shortcut) => match register_hotkey(&shortcuts, shortcut) {
            Ok(()) => {
                toggle_status.ok = true;
                registered_toggle = Some(shortcut.to_string());
            }
            Err(reason) => toggle_status.reason = Some(reason),
        },
        Err(error) => {
            toggle_status.reason = Some(format!("无法识别快捷键: {error}"));
        }
    }
    let toggle_ok = toggle_status.ok;
    statuses.push(toggle_status);

    let app_ids: HashSet<String> = app
        .try_state::<AppState>()
        .and_then(|state| {
            state
                .apps
                .lock()
                .ok()
                .map(|apps| apps.keys().cloned().collect())
        })
        .unwrap_or_default();
    let mut bindings = settings
        .app_hotkeys
        .iter()
        .collect::<Vec<(&String, &String)>>();
    bindings.sort_by(|a, b| a.0.cmp(b.0));

    let mut registered: HashMap<String, String> = HashMap::new();
    for (app_id, accelerator) in bindings {
        let mut status = hotkeys::HotkeyStatus {
            id: format!("app:{app_id}"),
            accelerator: accelerator.clone(),
            ok: false,
            reason: None,
        };
        if !app_ids.contains(app_id) {
            status.reason = Some("应用已不在列表中".to_string());
            statuses.push(status);
            continue;
        }
        let parsed = match accelerator.parse::<Shortcut>() {
            Ok(shortcut) => shortcut,
            Err(error) => {
                status.reason = Some(format!("无法识别快捷键: {error}"));
                statuses.push(status);
                continue;
            }
        };
        if !shortcut_is_safe(accelerator, &parsed) {
            status.reason = Some("需要 Ctrl / Alt / Win，或使用 F1–F24".to_string());
            statuses.push(status);
            continue;
        }
        let key = parsed.to_string();
        if registered.contains_key(&key) || registered_toggle.as_deref() == Some(key.as_str()) {
            status.reason = Some("与已有快捷键重复".to_string());
            statuses.push(status);
            continue;
        }
        match register_hotkey(&shortcuts, parsed) {
            Ok(()) => {
                registered.insert(key, app_id.clone());
                status.ok = true;
            }
            Err(reason) => status.reason = Some(reason),
        }
        statuses.push(status);
    }

    HOTKEY_OK.store(toggle_ok, Ordering::SeqCst);
    if let Ok(mut slot) = HOTKEY_TOGGLE.lock() {
        *slot = registered_toggle;
    }
    if let Ok(mut map) = HOTKEY_APPS.lock() {
        *map = Some(registered);
    }
    hotkeys::set_status(statuses.clone());
    statuses
}

/// 供快捷键避让监视线程在退出全屏 / 指定应用后恢复注册。
pub(crate) fn reapply_hotkeys(app: &tauri::AppHandle) {
    apply_hotkeys(app, &settings_snapshot(app));
}

fn launch_by_id(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| "应用索引不可用".to_string())?;
    let target = {
        let apps = state
            .apps
            .lock()
            .map_err(|_| "应用索引不可用".to_string())?;
        apps.get(id)
            .map(|item| item.target.clone())
            .ok_or_else(|| "应用不存在或索引已刷新".to_string())?
    };
    launch::launch(&target)
}

fn launch_and_notify(app: &tauri::AppHandle, id: &str, source: &str) {
    match launch_by_id(app, id) {
        Ok(()) => {
            let _ = app.emit(
                "app-launched",
                serde_json::json!({ "id": id, "source": source }),
            );
        }
        Err(error) => {
            let _ = app.emit("hotkey-error", error);
        }
    }
}

fn tray_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    use tauri::menu::IsMenuItem;

    let settings = settings_snapshot(app);
    let mut items: Vec<Box<dyn IsMenuItem<tauri::Wry>>> = Vec::new();
    items.push(Box::new(MenuItem::with_id(
        app,
        "tray-show",
        "显示启点",
        true,
        None::<&str>,
    )?));

    if settings.tray_quick_apps {
        let mut ids = settings.tray_quick_app_ids.clone();
        if ids.is_empty() {
            ids = settings.pinned.clone();
        }
        if ids.is_empty() {
            ids = settings.recent.iter().take(6).map(|item| item.id.clone()).collect();
        }
        ids.truncate(6);
        // 只查菜单里真正要显示的 6 个应用名，不再每次保存设置都克隆全部应用名称。
        let names: HashMap<String, String> = app
            .try_state::<AppState>()
            .and_then(|state| {
                state.apps.lock().ok().map(|apps| {
                    ids.iter()
                        .filter_map(|id| {
                            apps.get(id)
                                .map(|item| (id.clone(), item.entry.name.clone()))
                        })
                        .collect()
                })
            })
            .unwrap_or_default();
        ids.retain(|id| names.contains_key(id));
        if !ids.is_empty() {
            items.push(Box::new(PredefinedMenuItem::separator(app)?));
            for id in ids {
                let name = names.get(&id).cloned().unwrap_or_default();
                let label = if name.chars().count() > 24 {
                    format!("启动 {}…", name.chars().take(24).collect::<String>())
                } else {
                    format!("启动 {name}")
                };
                items.push(Box::new(MenuItem::with_id(
                    app,
                    format!("tray-app:{id}"),
                    label,
                    true,
                    None::<&str>,
                )?));
            }
        }
    }

    items.push(Box::new(PredefinedMenuItem::separator(app)?));
    items.push(Box::new(MenuItem::with_id(
        app,
        "tray-hide",
        "隐藏窗口",
        true,
        None::<&str>,
    )?));
    items.push(Box::new(MenuItem::with_id(
        app,
        "tray-quit",
        "退出启点",
        true,
        None::<&str>,
    )?));
    let refs: Vec<&dyn IsMenuItem<tauri::Wry>> = items.iter().map(|item| item.as_ref()).collect();
    Menu::with_items(app, &refs)
}

fn refresh_tray_menu(app: &tauri::AppHandle) {
    let Some(tray) = app.tray_by_id("qidian-tray") else {
        return;
    };
    if let Ok(menu) = tray_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
    let settings = settings_snapshot(app);
    let _ = tray.set_tooltip(Some(format!("启点 · {}", settings.hotkey_toggle)));
}

/// 插件安装后的运行时启停。安装状态文件由 modules 写入，这里只负责真正生效的副作用。
fn module_install_hook(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
    match id {
        "memory" => {
            MEMORY_ACTIVE.store(true, Ordering::SeqCst);
            memory::init(&module_base(app));
            apply_memory_policy(app, "插件安装");
            ensure_memory_monitor(app);
            spawn_memory_watcher(app.clone());
            Ok(())
        }
        "boot" => {
            if !TRAY_OK.load(Ordering::SeqCst) {
                TRAY_OK.store(setup_tray(app).is_ok(), Ordering::SeqCst);
            }
            let snapshot = settings_snapshot(app);
            apply_hotkeys(app, &snapshot);
            hotkeys::update_guard(
                app,
                snapshot.hotkey_pause_fullscreen,
                &snapshot.hotkey_pause_apps,
            );
            refresh_tray_menu(app);
            autostart::repair_command();
            Ok(())
        }
        "background" | "performance" | "optimize" | "cleanup" => Ok(()),
        _ => Err("未知插件".to_string()),
    }
}

/// 停掉「双击 Ctrl」低级键盘钩子并把设置复位为关闭；不经过命令层，供卸载钩子复用。
fn stop_double_ctrl(app: &tauri::AppHandle) {
    hotkeys::uninstall();
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let snapshot = {
        let Ok(mut guard) = state.settings.lock() else {
            return;
        };
        let settings = Arc::make_mut(&mut guard);
        if !settings.double_ctrl_enabled {
            return;
        }
        settings.double_ctrl_enabled = false;
        settings.clone()
    };
    let _ = store::save_settings(&state.paths, &snapshot);
}

fn module_uninstall_hook(app: &tauri::AppHandle, id: &str) {
    match id {
        "memory" => {
            MEMORY_ACTIVE.store(false, Ordering::SeqCst);
            wake_memory_monitor();
            // 唤醒并 join 内存监视线程，确保卸载后线程真正退出，重新安装时可再次启动。
            stop_memory_watcher();
            if let Some(window) = app.get_webview_window("main") {
                let _ = set_memory_level(&window, false);
                let _ = set_webview_suspended(&window, false);
            }
        }
        "boot" => {
            show_main(app);
            let _ = app.remove_tray_by_id("qidian-tray");
            TRAY_OK.store(false, Ordering::SeqCst);
            let _ = app.global_shortcut().unregister_all();
            HOTKEY_OK.store(false, Ordering::SeqCst);
            if let Ok(mut slot) = HOTKEY_TOGGLE.lock() {
                *slot = None;
            }
            if let Ok(mut map) = HOTKEY_APPS.lock() {
                *map = None;
            }
            hotkeys::set_status(Vec::new());
            let _ = autostart::set_enabled(false);
            // 卸载启动插件时停掉双击 Ctrl 钩子与快捷键避让监视线程，并把开关落盘为关闭，避免幽灵钩子。
            stop_double_ctrl(app);
            hotkeys::stop_guard();
        }
        _ => {}
    }
}

pub(crate) fn toggle_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(false);
        let focused = window.is_focused().unwrap_or(false);
        if visible && focused {
            hide_main(app);
        } else {
            show_main(app);
        }
    }
}

fn setup_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let settings = settings_snapshot(app);
    let menu = tray_menu(app)?;

    let mut builder = TrayIconBuilder::with_id("qidian-tray")
        .menu(&menu)
        .tooltip(format!("启点 · {}", settings.hotkey_toggle))
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let id = event.id.as_ref();
            if let Some(app_id) = id.strip_prefix("tray-app:") {
                launch_and_notify(app, app_id, "tray");
                return;
            }
            match id {
                "tray-show" => show_main(app),
                "tray-hide" => hide_main(app),
                "tray-quit" => {
                    QUITTING.store(true, Ordering::SeqCst);
                    auto_install_staged_update(app, false, false);
                    app.exit(0);
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

fn sort_apps(apps: &mut [AppEntry]) {
    apps.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
}

/// 图标协议路径里的 id 可能被前端按 URL 规则编码过（`custom:xxx` → `custom%3Axxx`）。
/// 这里只做最小解码：`%XX` 还原成字节，其余原样保留；非法编码返回 None 交给 404。
fn decode_uri_component(raw: &str) -> Option<String> {
    if !raw.contains('%') {
        return Some(raw.to_string());
    }
    let bytes = raw.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = bytes.get(index + 1..index + 3)?;
            let hex = std::str::from_utf8(hex).ok()?;
            decoded.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(decoded).ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 提权子进程只执行注册表写入后退出，不初始化窗口与托盘。
    if let Some(code) = optimize::run_cli() {
        std::process::exit(code);
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        // 更新插件只提供手动检查能力，不注册任何启动检查或后台任务。
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state != ShortcutState::Pressed {
                        return;
                    }
                    let key = shortcut.to_string();
                    let is_toggle = HOTKEY_TOGGLE
                        .lock()
                        .ok()
                        .and_then(|slot| slot.clone())
                        .as_deref()
                        == Some(key.as_str());
                    if is_toggle {
                        toggle_main(app);
                        return;
                    }
                    let app_id = HOTKEY_APPS
                        .lock()
                        .ok()
                        .and_then(|map| {
                            map.as_ref().and_then(|map| map.get(&key).cloned())
                        });
                    if let Some(id) = app_id {
                        launch_and_notify(app, &id, "hotkey");
                    }
                })
                .build(),
        )
        // 图标协议：前端按 appId 直接取 PNG，避免每次渲染都经 IPC 传 base64。
        // Windows/WebView2 的地址是 http://qidian-icon.localhost/<id>.png，
        // 其他平台是 qidian-icon://localhost/<id>.png，两者 uri 的 path 都是 /<id>.png。
        .register_uri_scheme_protocol("qidian-icon", |ctx, request| {
            let path = request.uri().path();
            let file = path.rsplit('/').next().unwrap_or("");
            // 前端可能对 id 做过 encodeURIComponent，先还原再查索引与缓存。
            let id = decode_uri_component(file.strip_suffix(".png").unwrap_or(""))
                .unwrap_or_default();
            // 只服务当前应用索引里的 id；只读已有缓存，不在这里提取图标，
            // 未预热的应用由前端 onerror 退回 loadIcons / retry_icons 流程。
            let state = ctx.app_handle().try_state::<AppState>();
            let mut etag: Option<String> = None;
            let mut not_modified = false;
            let bytes = if let Some(state) = state {
                let known = !id.is_empty()
                    && state
                        .apps
                        .lock()
                        .map(|apps| apps.contains_key(&id))
                        .unwrap_or(false);
                if known {
                    etag = icons::cached_icon_etag(&state.paths, &id);
                    let requested = request
                        .headers()
                        .get(header::IF_NONE_MATCH)
                        .and_then(|value| value.to_str().ok());
                    let matched = matches!(
                        (etag.as_deref(), requested),
                        (Some(current), Some(requested)) if requested.trim() == current
                    );
                    if matched {
                        not_modified = true;
                        None
                    } else {
                        icons::cached_icon(&state.paths, &id)
                    }
                } else {
                    None
                }
            } else {
                None
            };
            let (status, body) = if not_modified {
                (StatusCode::NOT_MODIFIED, Vec::new())
            } else if let Some(bytes) = bytes {
                (StatusCode::OK, bytes)
            } else {
                (StatusCode::NOT_FOUND, Vec::new())
            };
            let mut response = Response::new(body);
            *response.status_mut() = status;
            if status == StatusCode::OK {
                response
                    .headers_mut()
                    .insert(header::CONTENT_TYPE, HeaderValue::from_static("image/png"));
            }
            if let Some(etag) = etag {
                if let Ok(value) = HeaderValue::from_str(&etag) {
                    response.headers_mut().insert(header::ETAG, value);
                }
            }
            // 图标缓存更新后 ETag 会变化；WebView 带 If-None-Match 复用时命中 304。
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
            response
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if QUITTING.load(Ordering::SeqCst) {
                    return;
                }
                let app = window.app_handle();
                if TRAY_OK.load(Ordering::SeqCst) && settings_snapshot(app).close_to_tray {
                    api.prevent_close();
                    hide_main(app);
                } else {
                    // 直接关闭窗口即退出：已下载的更新静默安装，不重启，下次启动生效。
                    QUITTING.store(true, Ordering::SeqCst);
                    auto_install_staged_update(app, false, false);
                }
            }
            // 最大化 / 还原后重新同步圆角，最大化时必须是直角。
            if matches!(event, WindowEvent::Resized(_)) {
                if let Some(webview) = window.app_handle().get_webview_window(window.label()) {
                    let maximized = webview.is_maximized().unwrap_or(false);
                    frame::sync_round_corners(&webview, maximized);
                }
            }
        })
        .setup(|app| {
            let paths = store::Paths::resolve(app.handle()).map_err(std::io::Error::other)?;
            // 崩溃日志只落到本地数据目录，不联网、不常驻线程。
            diagnostics::install_panic_hook(&paths.base);
            let settings = store::load_settings(&paths);
            if !paths.settings.exists() {
                let _ = store::save_settings(&paths, &settings);
            }
            // 先拿缓存立刻显示窗口，失效条目的校验交给异步 prune，避免启动时逐项检查文件。
            // 缓存结构升级后忽略旧缓存，让前端自动重扫一次，应用合并规则立即生效。
            let cache = store::load_cache(&paths).ok().flatten();
            let (mut apps, cache_at) = match cache {
                Some(cache) if cache.schema == scanner::CACHE_SCHEMA => {
                    let mut map = HashMap::new();
                    for item in cache.apps {
                        map.insert(item.entry.id.clone(), item);
                    }
                    (map, Some(cache.scanned_at))
                }
                _ => (HashMap::new(), None),
            };

            let base = paths.base.clone();
            // 用户拖入添加的应用不在扫描缓存里，启动时补进索引。
            merge_custom_apps(&mut apps, &paths);
            app.manage(AppState {
                paths,
                settings: Mutex::new(Arc::new(settings)),
                apps: Mutex::new(apps),
                cache_at: Mutex::new(cache_at),
                auto_updated_modules: Mutex::new(Vec::new()),
            });

            // 应用升级后，已安装的旧版本插件在启动时自动更新清单与安装记录；
            // 常驻模块的运行时初始化由下方统一完成，这里不重复触发安装钩子。
            let auto_updated = modules::auto_update(&base);
            if !auto_updated.is_empty() {
                if let Ok(mut slot) = app.state::<AppState>().auto_updated_modules.lock() {
                    *slot = auto_updated;
                }
            }

            // 显式设置窗口图标：避免系统图标缓存或旧实例导致任务栏继续显示旧版图标。
            if let Some(window) = app.get_webview_window("main") {
                if let Ok(icon) =
                    tauri::image::Image::from_bytes(include_bytes!("../icons/icon.png"))
                {
                    let _ = window.set_icon(icon);
                }
                // 透明 + Mica 的窗口由系统按矩形绘制材质，四角会露底，交给 DWM 裁圆。
                frame::sync_round_corners(&window, false);
            }

            // 除“启动应用”外的能力都以插件形式存在，只有安装后才初始化对应的常驻逻辑。
            if modules::is_installed(&base, "boot") {
                TRAY_OK.store(setup_tray(app.handle()).is_ok(), Ordering::SeqCst);
                let snapshot = settings_snapshot(app.handle());
                apply_hotkeys(app.handle(), &snapshot);
                hotkeys::update_guard(
                    app.handle(),
                    snapshot.hotkey_pause_fullscreen,
                    &snapshot.hotkey_pause_apps,
                );
                autostart::repair_command();
            } else if autostart::is_enabled() {
                // 旧版本写入的自启动项在插件未安装时不再保留，避免无声启动。
                let _ = autostart::set_enabled(false);
            }
            if modules::is_installed(&base, "memory") {
                MEMORY_ACTIVE.store(true, Ordering::SeqCst);
                memory::init(&base);
                apply_memory_policy(app.handle(), "启动检查");
                ensure_memory_monitor(app.handle());
                spawn_memory_watcher(app.handle().clone());
            }

            // 双击 Ctrl 钩子只在「启动插件已安装」且设置开启时恢复；失败只记日志，不阻塞启动。
            if modules::is_installed(&base, "boot")
                && settings_snapshot(app.handle()).double_ctrl_enabled
            {
                if let Err(error) = hotkeys::install(app.handle()) {
                    eprintln!("双击 Ctrl 钩子启动失败: {error}");
                }
            }

            if std::env::args().any(|arg| arg == "--autostart")
                && TRAY_OK.load(Ordering::SeqCst)
            {
                if let Some(window) = app.get_webview_window("main") {
                    let memory_active = MEMORY_ACTIVE.load(Ordering::SeqCst);
                    if memory_active {
                        let _ = set_memory_level(&window, true);
                    }
                    let _ = window.hide();
                    if memory_active {
                        let _ = set_webview_suspended(&window, true);
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            window_round_corners,
            bootstrap,
            prune_missing_apps,
            scan_apps,
            load_icons,
            warm_icons,
            retry_icons,
            launch_app,
            launch_app_as_admin,
            add_custom_app,
            lnk::scan_broken_shortcuts,
            lnk::relocate_shortcut,
            lnk::delete_shortcuts,
            lnk::create_shortcut,
            reveal_app,
            save_settings,
            export_settings_backup,
            import_settings_backup,
            reset_settings,
            clear_cache,
            open_data_dir,
            open_export_folder,
            save_wallpaper,
            read_wallpaper,
            delete_wallpaper,
            list_startup,
            set_startup_enabled,
            list_processes,
            terminate_processes,
            list_modules,
            take_auto_updated_modules,
            install_module,
            uninstall_module,
            update_module,
            cleanup_legacy_ai,
            cleanup_scan,
            cleanup_delete,
            check_path_locks,
            cleanup_open,
            cleanup_apps,
            cleanup_uninstall,
            cleanup_app_icon,
            cleanup_app_detail,
            cleanup_measure_apps,
            cleanup_set_ignored,
            cleanup_scan_registry,
            cleanup_delete_registry,
            cleanup_history,
            cleanup_clear_history,
            cleanup_export_apps,
            performance_module_status,
            performance_module_install,
            performance_module_uninstall,
            performance_system_info,
            performance_scan_temp,
            performance_clean_temp,
            performance_disk_usage,
            performance_disk_reveal,
            optimize_hibernate_status,
            optimize_set_hibernate,
            performance_set_power,
            performance_flush_dns,
            optimize_list,
            optimize_apply,
            optimize_restore,
            optimize::optimize_presets,
            optimize::optimize_sessions,
            optimize::undo_session,
            optimize::create_restore_point,
            optimize::enable_restore_protection,
            optimize_power_status,
            optimize_dns_status,
            optimize_dns_set,
            optimize_dns_restore,
            optimize_network_diag,
            optimize_dns_benchmark,
            elevated_status,
            autostart_status,
            set_autostart,
            hotkey_status,
            hotkey_pause_state,
            hotkey_window_apps,
            hotkey_restore_defaults,
            set_double_ctrl,
            started_hidden,
            tray_status,
            memory_status,
            memory_apply,
            memory_trim,
            memory_trim_app,
            memory_trim_selected,
            memory_candidates,
            memory_purge_system,
            quit_app,
            set_memory_saver,
            updater::check_update,
            updater::download_update,
            updater::install_update,
            updater::clear_staged_update,
            diagnostics::export_diagnostics
        ])
        .build(tauri::generate_context!())
        .expect("error while building QiDian")
        .run(|_app, event| {
            // 退出前确保卸载低级键盘钩子，不留僵尸线程。
            if let tauri::RunEvent::Exit = event {
                hotkeys::uninstall();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::decode_uri_component;

    #[test]
    fn decodes_percent_encoded_custom_ids() {
        // 前端 `encodeURIComponent("custom:abc")` 的结果必须能还原成索引里的 id。
        assert_eq!(
            decode_uri_component("custom%3Aabc").as_deref(),
            Some("custom:abc")
        );
        assert_eq!(
            decode_uri_component("custom%3Aabc").unwrap(),
            "custom:abc"
        );
        // 未编码的 id 原样返回。
        assert_eq!(decode_uri_component("a1b2c3").as_deref(), Some("a1b2c3"));
        assert_eq!(decode_uri_component("").as_deref(), Some(""));
    }

    #[test]
    fn rejects_broken_percent_encoding() {
        assert!(decode_uri_component("custom%3").is_none());
        assert!(decode_uri_component("custom%zz").is_none());
        assert!(decode_uri_component("custom%FF").is_none());
    }
}


use crate::store::now_millis;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
#[cfg(windows)]
use std::sync::Mutex;
#[cfg(windows)]
use std::time::Instant;

const MODULE_ID: &str = "performance";
const MODULE_VERSION: &str = "1.9.0";
/// 垃圾清理规则包：编译期嵌入二进制，运行时不需要任何外部文件。
const CLEANUP_RULES: &str = include_str!("../resources/rules/cleanup-rules.json");
const CLEANUP_RULES_SCHEMA_VERSION: u32 = 1;
const HARDWARE_CACHE_TTL: u64 = 7 * 86_400_000;
const POWER_SAVER: &str = "a1841308-3541-4fab-bc81-f71556f20b4a";
const POWER_BALANCED: &str = "381b4222-f694-41f0-9685-ff5bb260df2e";
const POWER_HIGH: &str = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";
/// 卓越性能（Ultimate Performance）模板 GUID：系统隐藏方案，需先复制启用。
/// 参考 Winhance 的 Power Management：一键启用隐藏的卓越性能计划。
const POWER_ULTIMATE: &str = "e9a42b02-d5df-448d-aa00-03f14749eb61";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerfModuleStatus {
    pub installed: bool,
    pub installed_version: Option<String>,
    pub available_version: String,
    pub installed_at: Option<u64>,
    pub size_bytes: u64,
    pub path: Option<String>,
    pub update_available: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryInfo {
    pub total_bytes: u64,
    pub free_bytes: u64,
    pub used_bytes: u64,
    /// 提交内存（物理内存 + 页面文件）已使用与总量。
    pub commit_used_bytes: u64,
    pub commit_total_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskInfo {
    pub drive: String,
    pub total_bytes: u64,
    pub free_bytes: u64,
    pub used_bytes: u64,
    pub system: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CpuInfo {
    pub name: String,
    pub logical: u32,
    pub usage_percent: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhysicalDiskInfo {
    pub name: String,
    pub media_type: String,
    pub health: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScorePoint {
    pub at: u64,
    pub score: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanRecord {
    pub at: u64,
    pub freed_bytes: u64,
    pub files: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerInfo {
    pub guid: String,
    pub name: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OsInfo {
    pub caption: String,
    pub version: String,
    pub build: String,
    pub uptime_seconds: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerfIssue {
    pub id: String,
    pub title: String,
    pub detail: String,
    pub severity: String,
    /// 这一项扣掉的分数；0 表示只是提示、不影响得分。
    pub points: u32,
}

/// 评分构成：每个维度的得分与满分，方便看清分数从哪里来。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScorePart {
    pub id: String,
    pub label: String,
    pub points: u32,
    pub max_points: u32,
    pub detail: String,
}

/// 体检项：逐项列出正常 / 注意 / 异常与建议动作。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerfCheck {
    pub id: String,
    pub label: String,
    /// ok / info / warn / bad
    pub status: String,
    pub value: String,
    pub detail: String,
    /// 建议动作：background / temp / optimize / 空
    pub action: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatteryInfo {
    pub present: bool,
    pub ac_online: bool,
    pub percent: Option<u32>,
    pub charging: bool,
    pub time_remaining_min: Option<u32>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct PerfStats {
    #[serde(default)]
    freed_bytes: u64,
    #[serde(default)]
    clean_count: u64,
    #[serde(default)]
    last_clean_at: Option<u64>,
    #[serde(default)]
    history: Vec<ScorePoint>,
    #[serde(default)]
    recent_cleans: Vec<CleanRecord>,
    #[serde(default)]
    hardware_at: u64,
    #[serde(default)]
    physical_disks: Vec<PhysicalDiskInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerfSystemInfo {
    pub memory: MemoryInfo,
    pub cpu: CpuInfo,
    pub disk: DiskInfo,
    pub disks: Vec<DiskInfo>,
    pub physical_disks: Vec<PhysicalDiskInfo>,
    pub hogs: Vec<crate::processes::ResourceHog>,
    pub power: PowerInfo,
    pub os: OsInfo,
    pub startup_total: u32,
    pub startup_enabled: u32,
    pub score: u32,
    pub score_label: String,
    pub issues: Vec<PerfIssue>,
    pub score_parts: Vec<ScorePart>,
    pub checks: Vec<PerfCheck>,
    pub battery: Option<BatteryInfo>,
    pub history: Vec<ScorePoint>,
    pub cleanup_total_bytes: u64,
    pub cleanup_count: u64,
    pub last_clean_at: Option<u64>,
    pub recent_cleans: Vec<CleanRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TempCategory {
    pub id: String,
    pub name: String,
    pub path: String,
    pub bytes: u64,
    pub files: u64,
    pub accessible: bool,
    pub errors: u64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TempScan {
    pub categories: Vec<TempCategory>,
    pub total_bytes: u64,
    pub total_files: u64,
    pub days: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanCategory {
    pub id: String,
    pub name: String,
    /// 本次立即释放的字节数（不含仅安排重启后删除的文件）。
    pub freed_bytes: u64,
    pub files: u64,
    pub failed: u64,
    /// 已安排下次重启后删除的对象数。
    pub pending_reboot: u64,
    /// 仅安排重启后删除、尚未真正释放的字节数。
    #[serde(default)]
    pub pending_bytes: u64,
    /// 清理后复扫该分类仍剩余的匹配文件字节数与文件数。
    #[serde(default)]
    pub remaining_bytes: u64,
    #[serde(default)]
    pub remaining_files: u64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanResult {
    /// 立即释放的字节数；被占用、已安排重启后删除的部分单独计入 pendingBytes。
    pub freed_bytes: u64,
    pub files: u64,
    pub failed: u64,
    pub pending_reboot: u64,
    #[serde(default)]
    pub pending_bytes: u64,
    #[serde(default)]
    pub remaining_bytes: u64,
    #[serde(default)]
    pub remaining_files: u64,
    /// 清理前后系统盘实际可用空间，用于核对立即释放的真实效果。
    #[serde(default)]
    pub disk_free_before: u64,
    #[serde(default)]
    pub disk_free_after: u64,
    pub categories: Vec<CleanCategory>,
}

/* ── disk usage analysis ─────────────────────────────────────── */

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskUsageEntry {
    pub path: String,
    pub name: String,
    pub bytes: u64,
    pub files: u64,
    /// 根目录下的单个文件（如 pagefile.sys / hiberfil.sys）为 true。
    pub is_file: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskUsageFile {
    pub path: String,
    pub name: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskUsageScan {
    pub drive: String,
    /// 当前查看的目录路径（顶层为盘符根目录，钻取后为子目录）。
    pub current_path: String,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub entries: Vec<DiskUsageEntry>,
    /// 扫描过程中发现的最大文件（按字节从大到小，最多 12 个）。
    pub large_files: Vec<DiskUsageFile>,
}

const DISK_USAGE_CACHE_TTL: Duration = Duration::from_secs(10 * 60);
const LARGE_FILE_LIMIT: usize = 12;
#[cfg(windows)]
static DISK_USAGE_CACHE: Mutex<Option<(Instant, DiskUsageScan)>> = Mutex::new(None);

/// 维护最大文件候选列表（降序、固定上限），每遇到一个更大的文件才插入。
fn track_large_file(top: &mut Vec<DiskUsageFile>, path: &Path, bytes: u64) {
    if bytes == 0 {
        return;
    }
    if top.len() >= LARGE_FILE_LIMIT {
        let Some((min_index, min)) = top
            .iter()
            .enumerate()
            .min_by_key(|(_, item)| item.bytes)
        else {
            return;
        };
        if bytes <= min.bytes {
            return;
        }
        top.remove(min_index);
    }
    let entry = DiskUsageFile {
        path: path.to_string_lossy().to_string(),
        name: path
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_default(),
        bytes,
    };
    let position = top.partition_point(|item| item.bytes >= bytes);
    top.insert(position, entry);
}

/// 递归统计单个目录占用，跳过重解析点（junction/symlink）避免死循环。
fn dir_usage(path: &Path, depth: u32, top: &mut Vec<DiskUsageFile>) -> (u64, u64) {
    let mut bytes = 0u64;
    let mut files = 0u64;
    let entries = match fs::read_dir(path) {
        Ok(entries) => entries,
        Err(_) => return (0, 0),
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let metadata = match fs::symlink_metadata(&path) {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        if metadata.file_type().is_dir() {
            if !is_reparse_point(&metadata) {
                let (sub_bytes, sub_files) = dir_usage(&path, depth + 1, top);
                bytes += sub_bytes;
                files += sub_files;
            }
        } else if metadata.file_type().is_file() {
            let length = metadata.len();
            bytes += length;
            files += 1;
            track_large_file(top, &path, length);
        }
    }
    (bytes, files)
}

/// 扫描系统盘根目录第一层或指定子目录，找出占用最大的目录与大文件。
/// `force=true` 时跳过 10 分钟缓存；传入 `subpath` 时扫描该子目录供逐层钻取。
pub fn disk_usage(
    base: &Path,
    drive: Option<String>,
    force: bool,
    subpath: Option<String>,
) -> Result<DiskUsageScan, String> {
    require_opt_installed(base)?;
    #[cfg(windows)]
    {
        let requested_subpath = subpath
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        if requested_subpath.is_none() && !force {
            if let Ok(cache) = DISK_USAGE_CACHE.lock() {
                if let Some((at, scan)) = cache.as_ref() {
                    if at.elapsed() < DISK_USAGE_CACHE_TTL {
                        return Ok(scan.clone());
                    }
                }
            }
        }
        // 默认系统盘；也可以传入其它盘符。
        let root = match drive {
            Some(text) => {
                let text = text.trim();
                if text.is_empty() {
                    return Err("请指定磁盘盘符".to_string());
                }
                let mut p = text.to_string();
                if !p.ends_with('\\') {
                    p.push('\\');
                }
                p
            }
            None => {
                // 从 Windows 目录环境变量推断系统盘符。
                let windir = std::env::var_os("WINDIR")
                    .or_else(|| std::env::var_os("SystemRoot"))
                    .map(|value| value.to_string_lossy().to_string())
                    .unwrap_or_else(|| "C:\\Windows".to_string());
                let root = windir.split('\\').next().unwrap_or("C");
                format!("{root}\\")
            }
        };
        let drive_root = root.clone();
        let root_path = match requested_subpath {
            Some(path) => {
                let candidate = PathBuf::from(path);
                if !candidate.is_absolute() {
                    return Err("只支持查看绝对路径目录".to_string());
                }
                if !candidate.is_dir() {
                    return Err("目录不存在或不是文件夹".to_string());
                }
                let key = candidate.to_string_lossy().replace('/', "\\").to_ascii_lowercase();
                let root_key = drive_root.to_ascii_lowercase();
                if !key.starts_with(&root_key) {
                    return Err("只能查看当前磁盘内的目录".to_string());
                }
                candidate
            }
            None => PathBuf::from(&drive_root),
        };
        let current_path = root_path.to_string_lossy().to_string();
        let mut entries = Vec::new();
        let mut large_files = Vec::new();
        if let Ok(read) = fs::read_dir(&root_path) {
            for entry in read.flatten() {
                let path = entry.path();
                let metadata = match fs::symlink_metadata(&path) {
                    Ok(metadata) => metadata,
                    Err(_) => continue,
                };
                if metadata.file_type().is_file() {
                    let length = metadata.len();
                    let name = path
                        .file_name()
                        .map(|name| name.to_string_lossy().to_string())
                        .unwrap_or_default();
                    track_large_file(&mut large_files, &path, length);
                    entries.push(DiskUsageEntry {
                        path: path.to_string_lossy().to_string(),
                        name,
                        bytes: length,
                        files: 1,
                        is_file: true,
                    });
                    continue;
                }
                if !metadata.file_type().is_dir() || is_reparse_point(&metadata) {
                    continue;
                }
                let (bytes, files) = dir_usage(&path, 0, &mut large_files);
                entries.push(DiskUsageEntry {
                    path: path.to_string_lossy().to_string(),
                    name: path
                        .file_name()
                        .map(|name| name.to_string_lossy().to_string())
                        .unwrap_or_default(),
                    bytes,
                    files,
                    is_file: false,
                });
            }
        }
        entries.sort_by(|a, b| b.bytes.cmp(&a.bytes));
        // 用 Windows API 读磁盘容量
        use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let mut free_avail = 0u64;
        let mut total_size = 0u64;
        let mut total_free = 0u64;
        let wide: Vec<u16> = root.encode_utf16().collect();
        unsafe {
            GetDiskFreeSpaceExW(
                windows::core::PCWSTR(wide.as_ptr()),
                Some(&mut free_avail),
                Some(&mut total_size),
                Some(&mut total_free),
            )
        }
        .ok();
        let total_bytes = total_size;
        let free_bytes = free_avail;
        let scan = DiskUsageScan {
            drive: drive_root.trim_end_matches('\\').to_string(),
            current_path,
            total_bytes,
            used_bytes: total_bytes.saturating_sub(free_bytes),
            entries,
            large_files,
        };
        if requested_subpath.is_none() {
            if let Ok(mut cache) = DISK_USAGE_CACHE.lock() {
                *cache = Some((Instant::now(), scan.clone()));
            }
        }
        Ok(scan)
    }
    #[cfg(not(windows))]
    {
        let _ = (base, drive, force, subpath);
        Err("磁盘空间分析目前只支持 Windows".to_string())
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HibernateInfo {
    pub enabled: bool,
    pub hiberfil_bytes: u64,
    pub disk_free_bytes: u64,
    pub elevated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HibernateResult {
    pub info: HibernateInfo,
    pub freed_bytes: u64,
    pub message: String,
}

#[cfg(windows)]
fn hiberfil_path() -> PathBuf {
    let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string());
    PathBuf::from(format!("{}\\hiberfil.sys", drive.trim_end_matches('\\')))
}

#[cfg(windows)]
fn hibernate_enabled_registry() -> Option<bool> {
    use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ};
    use winreg::RegKey;
    let key = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey_with_flags(r"SYSTEM\CurrentControlSet\Control\Power", KEY_READ)
        .ok()?;
    key.get_value::<u32, _>("HibernateEnabled")
        .ok()
        .map(|value| value != 0)
}

#[cfg(windows)]
fn system_drive_free_bytes() -> u64 {
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string());
    let root = HSTRING::from(format!("{}\\", drive.trim_end_matches('\\')));
    let mut free = 0u64;
    let mut total = 0u64;
    let _ = unsafe { GetDiskFreeSpaceExW(&root, Some(&mut free), Some(&mut total), None) };
    free
}

#[cfg(windows)]
fn hibernate_info_current() -> HibernateInfo {
    let hiberfil_bytes = fs::metadata(hiberfil_path())
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    let enabled = hibernate_enabled_registry().unwrap_or(hiberfil_bytes > 0);
    HibernateInfo {
        enabled,
        hiberfil_bytes,
        disk_free_bytes: system_drive_free_bytes(),
        elevated: crate::optimize::is_elevated(),
    }
}

/// 读取当前休眠状态、hiberfil.sys 占用与系统盘可用空间。
pub fn hibernate_status(base: &Path) -> Result<HibernateInfo, String> {
    require_opt_installed(base)?;
    #[cfg(windows)]
    {
        Ok(hibernate_info_current())
    }
    #[cfg(not(windows))]
    {
        Err("休眠管理目前只支持 Windows".to_string())
    }
}

/// 开启或关闭休眠并回读校验；关闭成功时返回 hiberfil.sys 释放的空间。
pub fn set_hibernate(base: &Path, enabled: bool) -> Result<HibernateResult, String> {
    require_opt_installed(base)?;
    #[cfg(windows)]
    {
        let before = hibernate_info_current();
        if before.enabled == enabled {
            return Ok(HibernateResult {
                info: before,
                freed_bytes: 0,
                message: if enabled {
                    "休眠已经开启".to_string()
                } else {
                    "休眠已经关闭，无需重复操作".to_string()
                },
            });
        }
        if !before.elevated {
            return Err(
                "开启或关闭休眠需要管理员权限，请以管理员身份重新打开启点后重试".to_string(),
            );
        }
        let argument = if enabled { "on" } else { "off" };
        let (ok, _output) = run_hidden("powercfg", &["/hibernate", argument])?;
        if !ok {
            return Err(
                "修改休眠设置失败（powercfg 返回错误）；请确认系统支持休眠并已以管理员身份运行"
                    .to_string(),
            );
        }
        let mut after = hibernate_info_current();
        for _ in 0..12 {
            if after.enabled == enabled && (enabled || after.hiberfil_bytes == 0) {
                break;
            }
            std::thread::sleep(Duration::from_millis(150));
            after = hibernate_info_current();
        }
        if after.enabled != enabled {
            return Err(format!(
                "休眠设置回读校验不一致：当前仍为{}，请稍后重试或重启系统",
                if after.enabled { "开启" } else { "关闭" }
            ));
        }
        let freed_bytes = if enabled {
            0
        } else {
            before
                .hiberfil_bytes
                .saturating_sub(after.hiberfil_bytes)
                .max(
                    before
                        .disk_free_bytes
                        .saturating_sub(after.disk_free_bytes),
                )
        };
        let message = if enabled {
            "已开启休眠（powercfg /hibernate on）；需要时系统会重新创建 hiberfil.sys".to_string()
        } else if freed_bytes > 0 {
            format!(
                "已关闭休眠并删除 hiberfil.sys，释放约 {}；快速启动与混合睡眠也已关闭",
                human_bytes(freed_bytes)
            )
        } else if after.hiberfil_bytes > 0 {
            format!(
                "已关闭休眠，但 hiberfil.sys 仍占用 {}，可能被系统占用；重启后再检查",
                human_bytes(after.hiberfil_bytes)
            )
        } else {
            "已关闭休眠；快速启动与混合睡眠也已关闭".to_string()
        };
        Ok(HibernateResult {
            info: after,
            freed_bytes,
            message,
        })
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Err("休眠管理目前只支持 Windows".to_string())
    }
}

/// 在资源管理器中定位磁盘分析得到的目录或文件（只读操作）。
pub fn reveal_disk_path(base: &Path, path: &str) -> Result<(), String> {
    require_opt_installed(base)?;
    let path = path.trim();
    if path.is_empty() {
        return Err("路径为空".to_string());
    }
    let candidate = PathBuf::from(path);
    if !candidate.is_absolute() {
        return Err("只支持打开绝对路径".to_string());
    }
    if !candidate.exists() {
        return Err("路径已不存在，请重新分析".to_string());
    }
    crate::launch::reveal_path(&candidate)
}

pub fn module_dir(base: &Path) -> PathBuf {
    base.join("modules").join(MODULE_ID)
}

pub fn status(base: &Path) -> PerfModuleStatus {
    let module = crate::modules::get(base, MODULE_ID);
    let installed = module.as_ref().map(|module| module.installed).unwrap_or(false);
    PerfModuleStatus {
        installed,
        installed_version: module
            .as_ref()
            .filter(|module| module.installed)
            .map(|module| module.version.clone()),
        available_version: module
            .as_ref()
            .map(|module| module.version.clone())
            .unwrap_or_else(|| MODULE_VERSION.to_string()),
        installed_at: module.as_ref().and_then(|module| module.installed_at),
        size_bytes: module.as_ref().map(|module| module.size_bytes).unwrap_or(0),
        path: installed.then(|| module_dir(base).to_string_lossy().to_string()),
        update_available: false,
    }
}

pub fn install(app: &tauri::AppHandle, base: &Path) -> Result<PerfModuleStatus, String> {
    crate::modules::install(app, base, MODULE_ID)?;
    Ok(status(base))
}

pub fn uninstall(app: &tauri::AppHandle, base: &Path) -> Result<PerfModuleStatus, String> {
    crate::modules::uninstall(app, base, MODULE_ID)?;
    Ok(status(base))
}

fn require_module(base: &Path, id: &str, hint: &str) -> Result<(), String> {
    if crate::modules::is_installed(base, id) {
        Ok(())
    } else {
        Err(format!("{hint}尚未安装"))
    }
}

/// 体检类命令（系统信息/评分）依赖「系统体检」插件。
fn require_installed(base: &Path) -> Result<(), String> {
    require_module(base, MODULE_ID, "系统体检模块")
}

/// 优化类命令（临时文件清理/电源/DNS）依赖「系统优化」插件。
fn require_opt_installed(base: &Path) -> Result<(), String> {
    require_module(base, "optimize", "系统优化模块")
}

/* ── system snapshot ──────────────────────────────────────────── */

pub fn system_info(base: &Path) -> Result<PerfSystemInfo, String> {
    require_installed(base)?;

    #[cfg(windows)]
    {
        system_info_windows(base)
    }
    #[cfg(not(windows))]
    {
        let _ = base;
        Err("系统体检目前只支持 Windows".to_string())
    }
}

fn stats_file(base: &Path) -> PathBuf {
    base.join("perf-stats.json")
}

fn load_stats(base: &Path) -> PerfStats {
    fs::read_to_string(stats_file(base))
        .ok()
        .and_then(|text| serde_json::from_str::<PerfStats>(&text).ok())
        .unwrap_or_default()
}

fn save_stats(base: &Path, stats: &PerfStats) {
    if let Ok(data) = serde_json::to_vec_pretty(stats) {
        let _ = fs::write(stats_file(base), data);
    }
}

fn record_clean(base: &Path, freed: u64, files: u64) {
    if freed == 0 && files == 0 {
        return;
    }
    let mut stats = load_stats(base);
    stats.freed_bytes = stats.freed_bytes.saturating_add(freed);
    stats.clean_count = stats.clean_count.saturating_add(1);
    let now = now_millis();
    stats.last_clean_at = Some(now);
    stats.recent_cleans.insert(
        0,
        CleanRecord {
            at: now,
            freed_bytes: freed,
            files,
        },
    );
    stats.recent_cleans.truncate(10);
    save_stats(base, &stats);
}

/// 每天保留一个评分点，最多 30 天；只有新增或分数变化时才需要写盘。
fn update_history(stats: &mut PerfStats, score: u32) -> bool {
    let now = now_millis();
    let day = now / 86_400_000;
    let mut dirty = false;
    match stats.history.last_mut() {
        Some(last) if last.at / 86_400_000 == day => {
            if last.score != score {
                last.score = score;
                last.at = now;
                dirty = true;
            }
        }
        _ => {
            stats.history.push(ScorePoint { at: now, score });
            dirty = true;
        }
    }
    if stats.history.len() > 30 {
        let extra = stats.history.len() - 30;
        stats.history.drain(0..extra);
        dirty = true;
    }
    dirty
}

/// 物理磁盘型号与健康不常变化，缓存 7 天，避免每次打开性能页都启动 PowerShell。
fn hardware_cache_due(stats: &PerfStats) -> bool {
    let now = now_millis();
    stats.hardware_at == 0 || now.saturating_sub(stats.hardware_at) >= HARDWARE_CACHE_TTL
}

/// 把并行探测到的磁盘信息写入统计；读取失败（精简系统、虚拟机）时次日重试。
fn apply_hardware_probe(stats: &mut PerfStats, disks: Vec<PhysicalDiskInfo>) {
    let ttl = if disks.is_empty() {
        86_400_000
    } else {
        HARDWARE_CACHE_TTL
    };
    stats.physical_disks = disks;
    stats.hardware_at =
        now_millis().saturating_sub(HARDWARE_CACHE_TTL.saturating_sub(ttl));
}

#[cfg(windows)]
fn probe_physical_disks() -> Vec<PhysicalDiskInfo> {
    let script = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; \
        $ProgressPreference='SilentlyContinue'; \
        @(Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object { \
            [pscustomobject]@{ name=$_.FriendlyName; mediaType=[string]$_.MediaType; \
                health=[string]$_.HealthStatus; size=[uint64]$_.Size } \
        }) | ConvertTo-Json -Compress";
    let Some(stdout) = crate::powershell::run_encoded(script) else {
        return Vec::new();
    };
    let value: serde_json::Value =
        serde_json::from_slice(&stdout).unwrap_or(serde_json::Value::Null);
    let objects = match &value {
        serde_json::Value::Array(items) => items.clone(),
        serde_json::Value::Object(_) => vec![value.clone()],
        _ => Vec::new(),
    };
    objects
        .iter()
        .filter_map(|object| {
            let name = object.get("name")?.as_str()?.trim();
            if name.is_empty() {
                return None;
            }
            Some(PhysicalDiskInfo {
                name: name.to_string(),
                media_type: object
                    .get("mediaType")
                    .and_then(|value| value.as_str())
                    .unwrap_or_default()
                    .to_string(),
                health: object
                    .get("health")
                    .and_then(|value| value.as_str())
                    .unwrap_or_default()
                    .to_string(),
                size_bytes: object
                    .get("size")
                    .and_then(|value| value.as_u64())
                    .unwrap_or(0),
            })
        })
        .collect()
}

#[cfg(not(windows))]
fn probe_physical_disks() -> Vec<PhysicalDiskInfo> {
    Vec::new()
}

fn human_bytes(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut value = bytes as f64;
    let mut unit = 0usize;
    while value >= 1024.0 && unit < UNITS.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    if unit == 0 {
        format!("{bytes} B")
    } else {
        format!("{value:.1} {}", UNITS[unit])
    }
}

struct HealthFacts {
    memory_percent: u32,
    memory_used: u64,
    memory_total: u64,
    memory_free: u64,
    commit_percent: u32,
    commit_used: u64,
    commit_total: u64,
    disk_percent: u32,
    system_drive: String,
    disk_free: u64,
    disk_total: u64,
    other_disks: Vec<(String, u32)>,
    physical_disks: Vec<PhysicalDiskInfo>,
    cpu_percent: u32,
    cpu_logical: u32,
    cpu_name: String,
    startup_total: u32,
    startup_enabled: u32,
    power_name: String,
    power_error: bool,
    power_saver: bool,
    uptime_seconds: u64,
    pending_reboot: bool,
    os_caption: String,
    os_version: String,
    os_build: String,
    battery: Option<BatteryInfo>,
}

/// 分段线性评分：`points` 按 x 升序给出「取值 → 得分」锚点，区间内线性插值，
/// 超出两端取端点。相比阶梯式阈值，占用率每变化一点都会平滑反映到得分上，
/// 不会在 79% 与 80% 之间突然跳一档；同时保留关键阈值处的既有分值。
fn piecewise_score(value: u32, points: &[(u32, u32)]) -> u32 {
    if points.is_empty() {
        return 0;
    }
    if points.len() == 1 || value <= points[0].0 {
        return points[0].1;
    }
    let last = points[points.len() - 1];
    if value >= last.0 {
        return last.1;
    }
    for pair in points.windows(2) {
        let (x0, y0) = pair[0];
        let (x1, y1) = pair[1];
        if value >= x0 && value <= x1 {
            if x1 == x0 {
                return y1;
            }
            let t = (value - x0) as f64 / (x1 - x0) as f64;
            let result = y0 as f64 + (y1 as f64 - y0 as f64) * t;
            return result.round().clamp(0.0, 100.0) as u32;
        }
    }
    last.1
}

fn health_report(
    facts: &HealthFacts,
) -> (u32, String, Vec<PerfIssue>, Vec<ScorePart>, Vec<PerfCheck>) {
    let mut issues: Vec<PerfIssue> = Vec::new();
    let mut parts: Vec<ScorePart> = Vec::new();
    let mut checks: Vec<PerfCheck> = Vec::new();

    // 内存：30 分（70% / 80% / 90% 处保持原阈值分值，区间内平滑过渡）
    let memory_points = piecewise_score(
        facts.memory_percent,
        &[(0, 30), (55, 30), (70, 26), (80, 18), (90, 8), (100, 0)],
    );
    parts.push(ScorePart {
        id: "memory".to_string(),
        label: "内存".to_string(),
        points: memory_points,
        max_points: 30,
        detail: format!("已用 {}%", facts.memory_percent),
    });
    if facts.memory_percent >= 90 {
        issues.push(PerfIssue {
            id: "memory".to_string(),
            title: "内存接近用满".to_string(),
            detail: format!(
                "已用 {}%，结束暂时不用的应用能立刻缓解。",
                facts.memory_percent
            ),
            severity: "high".to_string(),
            points: 30 - memory_points,
        });
    } else if facts.memory_percent >= 80 {
        issues.push(PerfIssue {
            id: "memory".to_string(),
            title: "内存压力偏高".to_string(),
            detail: format!(
                "已用 {}%，可以关掉不用的后台应用。",
                facts.memory_percent
            ),
            severity: "medium".to_string(),
            points: 30 - memory_points,
        });
    }
    let memory_status = if facts.memory_percent >= 90 {
        "bad"
    } else if facts.memory_percent >= 80 {
        "warn"
    } else {
        "ok"
    };
    checks.push(PerfCheck {
        id: "memory".to_string(),
        label: "内存使用".to_string(),
        status: memory_status.to_string(),
        value: format!("{}%", facts.memory_percent),
        detail: format!(
            "已用 {} / {}，可用 {}",
            human_bytes(facts.memory_used),
            human_bytes(facts.memory_total),
            human_bytes(facts.memory_free)
        ),
        action: "background".to_string(),
    });

    // 提交内存：反映页面文件压力，不重复扣分，只做提示。
    let commit_status = if facts.commit_percent >= 95 {
        "bad"
    } else if facts.commit_percent >= 85 {
        "warn"
    } else {
        "ok"
    };
    checks.push(PerfCheck {
        id: "commit".to_string(),
        label: "提交内存".to_string(),
        status: commit_status.to_string(),
        value: format!("{}%", facts.commit_percent),
        detail: format!(
            "已提交 {} / {}（物理内存 + 页面文件）",
            human_bytes(facts.commit_used),
            human_bytes(facts.commit_total)
        ),
        action: "background".to_string(),
    });
    if facts.commit_percent >= 90 {
        issues.push(PerfIssue {
            id: "commit".to_string(),
            title: "提交内存紧张".to_string(),
            detail: format!(
                "提交内存已用 {}%，可能触发页面文件频繁读写，建议关闭部分应用。",
                facts.commit_percent
            ),
            severity: if facts.commit_percent >= 96 {
                "high".to_string()
            } else {
                "medium".to_string()
            },
            points: 0,
        });
    }

    // CPU：20 分（60% / 75% / 90% 处保持原阈值分值，区间内平滑过渡）
    let cpu_points = piecewise_score(
        facts.cpu_percent,
        &[(0, 20), (45, 20), (60, 17), (75, 12), (90, 4), (100, 0)],
    );
    parts.push(ScorePart {
        id: "cpu".to_string(),
        label: "CPU".to_string(),
        points: cpu_points,
        max_points: 20,
        detail: format!("占用 {}%", facts.cpu_percent),
    });
    if facts.cpu_percent >= 90 {
        issues.push(PerfIssue {
            id: "cpu".to_string(),
            title: "CPU 占用很高".to_string(),
            detail: format!(
                "整机 CPU 已用 {}%，可在后台查看占用最高的进程。",
                facts.cpu_percent
            ),
            severity: "high".to_string(),
            points: 20 - cpu_points,
        });
    } else if facts.cpu_percent >= 75 {
        issues.push(PerfIssue {
            id: "cpu".to_string(),
            title: "CPU 占用偏高".to_string(),
            detail: format!(
                "整机 CPU 已用 {}%，短时占用可忽略，持续偏高建议排查后台应用。",
                facts.cpu_percent
            ),
            severity: "medium".to_string(),
            points: 20 - cpu_points,
        });
    }
    let cpu_status = if facts.cpu_percent >= 90 {
        "bad"
    } else if facts.cpu_percent >= 75 {
        "warn"
    } else {
        "ok"
    };
    checks.push(PerfCheck {
        id: "cpu".to_string(),
        label: "CPU 占用".to_string(),
        status: cpu_status.to_string(),
        value: format!("{}%", facts.cpu_percent),
        detail: format!("{} 线程 · {}", facts.cpu_logical, facts.cpu_name),
        action: "background".to_string(),
    });

    // 系统盘：25 分（75% / 85% / 92% 处保持原阈值分值，区间内平滑过渡）
    let disk_points = piecewise_score(
        facts.disk_percent,
        &[(0, 25), (65, 25), (75, 21), (85, 15), (92, 8), (100, 0)],
    );
    parts.push(ScorePart {
        id: "disk".to_string(),
        label: "系统盘".to_string(),
        points: disk_points,
        max_points: 25,
        detail: format!("{} 已用 {}%", facts.system_drive, facts.disk_percent),
    });
    if facts.disk_percent >= 92 {
        issues.push(PerfIssue {
            id: "disk".to_string(),
            title: "系统盘快满了".to_string(),
            detail: format!(
                "已用 {}%，清理临时文件和回收站可以释放空间。",
                facts.disk_percent
            ),
            severity: "high".to_string(),
            points: 25 - disk_points,
        });
    } else if facts.disk_percent >= 85 {
        issues.push(PerfIssue {
            id: "disk".to_string(),
            title: "系统盘空间偏紧".to_string(),
            detail: format!(
                "已用 {}%，建议做一次临时文件清理。",
                facts.disk_percent
            ),
            severity: "medium".to_string(),
            points: 25 - disk_points,
        });
    }
    let disk_status = if facts.disk_percent >= 92 {
        "bad"
    } else if facts.disk_percent >= 85 {
        "warn"
    } else {
        "ok"
    };
    checks.push(PerfCheck {
        id: "disk".to_string(),
        label: "系统盘空间".to_string(),
        status: disk_status.to_string(),
        value: format!("{}%", facts.disk_percent),
        detail: format!(
            "{} 可用 {} / {}",
            facts.system_drive,
            human_bytes(facts.disk_free),
            human_bytes(facts.disk_total)
        ),
        action: "temp".to_string(),
    });

    // 其他磁盘：不参与评分，但空间告急时给出提醒。
    if !facts.other_disks.is_empty() {
        let worst = facts
            .other_disks
            .iter()
            .max_by_key(|(_, percent)| *percent)
            .cloned();
        let status = if let Some((_, percent)) = &worst {
            if *percent >= 92 {
                "bad"
            } else if *percent >= 85 {
                "warn"
            } else {
                "ok"
            }
        } else {
            "ok"
        };
        let value = match &worst {
            Some((drive, percent)) if *percent >= 75 => format!("{drive} {percent}%"),
            _ => "空间充足".to_string(),
        };
        let detail = facts
            .other_disks
            .iter()
            .map(|(drive, percent)| format!("{drive} 已用 {percent}%"))
            .collect::<Vec<_>>()
            .join(" · ");
        if let Some((drive, percent)) = &worst {
            if *percent >= 92 {
                issues.push(PerfIssue {
                    id: "other_disk".to_string(),
                    title: "其他磁盘空间紧张".to_string(),
                    detail: format!("{drive} 已用 {percent}%，建议清理或转移大文件。"),
                    severity: "medium".to_string(),
                    points: 0,
                });
            }
        }
        checks.push(PerfCheck {
            id: "other_disks".to_string(),
            label: "其他磁盘".to_string(),
            status: status.to_string(),
            value,
            detail,
            action: "temp".to_string(),
        });
    }

    // 物理磁盘健康：10 分
    let (disk_health_points, disk_health_status, disk_health_value, disk_health_detail) =
        if facts.physical_disks.is_empty() {
            (
                8,
                "info",
                "未读取".to_string(),
                "系统未提供物理磁盘健康接口；分区占用检查仍正常。".to_string(),
            )
        } else {
            let unhealthy: Vec<&PhysicalDiskInfo> = facts
                .physical_disks
                .iter()
                .filter(|disk| disk.health.to_lowercase().contains("unhealthy"))
                .collect();
            let warning: Vec<&PhysicalDiskInfo> = facts
                .physical_disks
                .iter()
                .filter(|disk| disk.health.to_lowercase().contains("warning"))
                .collect();
            let unknown_count = facts
                .physical_disks
                .iter()
                .filter(|disk| {
                    let health = disk.health.trim().to_lowercase();
                    health.is_empty() || health == "unknown"
                })
                .count();
            let names = |list: &[&PhysicalDiskInfo]| {
                list.iter()
                    .map(|disk| disk.name.clone())
                    .collect::<Vec<_>>()
                    .join("、")
            };
            if !unhealthy.is_empty() {
                (
                    0,
                    "bad",
                    "异常".to_string(),
                    format!(
                        "{} 报告不健康，建议尽快备份重要数据并检查硬盘。",
                        names(&unhealthy)
                    ),
                )
            } else if !warning.is_empty() {
                (
                    5,
                    "warn",
                    "警告".to_string(),
                    format!(
                        "{} 报告警告状态，建议关注温度与寿命。",
                        names(&warning)
                    ),
                )
            } else if unknown_count == facts.physical_disks.len() {
                (
                    8,
                    "info",
                    "未知".to_string(),
                    "无法读取健康状态，但磁盘仍可正常使用。".to_string(),
                )
            } else {
                let all = facts
                    .physical_disks
                    .iter()
                    .map(|disk| disk.name.clone())
                    .collect::<Vec<_>>()
                    .join("、");
                (
                    10,
                    "ok",
                    format!("{} 块正常", facts.physical_disks.len()),
                    all,
                )
            }
        };
    parts.push(ScorePart {
        id: "disk_health".to_string(),
        label: "磁盘健康".to_string(),
        points: disk_health_points,
        max_points: 10,
        detail: disk_health_value.clone(),
    });
    if disk_health_points < 8 {
        issues.push(PerfIssue {
            id: "disk_health".to_string(),
            title: if disk_health_points == 0 {
                "物理磁盘健康异常".to_string()
            } else {
                "物理磁盘健康警告".to_string()
            },
            detail: disk_health_detail.clone(),
            severity: if disk_health_points == 0 {
                "high".to_string()
            } else {
                "medium".to_string()
            },
            points: 10 - disk_health_points,
        });
    }
    checks.push(PerfCheck {
        id: "disk_health".to_string(),
        label: "物理磁盘健康".to_string(),
        status: disk_health_status.to_string(),
        value: disk_health_value,
        detail: disk_health_detail,
        action: "".to_string(),
    });

    // 启动项：15 分（6 / 10 项处保持原阈值分值，并保留「启用超半数」折减）
    let startup_points = if facts.startup_total == 0 {
        15
    } else {
        let base = piecewise_score(
            facts.startup_enabled,
            &[(0, 15), (1, 15), (6, 9), (10, 3), (15, 0), (25, 0)],
        );
        if facts.startup_enabled * 2 > facts.startup_total {
            base.min(12)
        } else {
            base
        }
    };
    parts.push(ScorePart {
        id: "startup".to_string(),
        label: "启动项".to_string(),
        points: startup_points,
        max_points: 15,
        detail: format!("{} / {} 启用", facts.startup_enabled, facts.startup_total),
    });
    if facts.startup_enabled >= 10 {
        issues.push(PerfIssue {
            id: "startup".to_string(),
            title: "开机自启动偏多".to_string(),
            detail: format!(
                "{} / {} 项随登录启动，会拖慢开机。",
                facts.startup_enabled, facts.startup_total
            ),
            severity: "medium".to_string(),
            points: 15 - startup_points,
        });
    } else if facts.startup_total > 0 && facts.startup_enabled >= 6 {
        issues.push(PerfIssue {
            id: "startup".to_string(),
            title: "启动项偏多".to_string(),
            detail: format!(
                "{} / {} 项随登录启动，可按需关闭。",
                facts.startup_enabled, facts.startup_total
            ),
            severity: "medium".to_string(),
            points: 15 - startup_points,
        });
    } else if facts.startup_total > 0 && facts.startup_enabled * 2 > facts.startup_total {
        issues.push(PerfIssue {
            id: "startup".to_string(),
            title: "多数启动项已开启".to_string(),
            detail: format!(
                "{} / {} 项启用，可按需关闭。",
                facts.startup_enabled, facts.startup_total
            ),
            severity: "low".to_string(),
            points: 15 - startup_points,
        });
    }
    let startup_status = if facts.startup_enabled >= 10 {
        "bad"
    } else if facts.startup_enabled >= 6 {
        "warn"
    } else {
        "ok"
    };
    checks.push(PerfCheck {
        id: "startup".to_string(),
        label: "开机启动项".to_string(),
        status: startup_status.to_string(),
        value: format!("{} / {} 启用", facts.startup_enabled, facts.startup_total),
        detail: if facts.startup_total == 0 {
            "未检测到随登录启动的应用".to_string()
        } else {
            "登录 Windows 时自动启动的应用数量".to_string()
        },
        action: "background".to_string(),
    });

    // 电源计划：只做提示，不扣分。
    if facts.power_error {
        checks.push(PerfCheck {
            id: "power".to_string(),
            label: "电源计划".to_string(),
            status: "info".to_string(),
            value: "读取受限".to_string(),
            detail: "未能读取当前电源计划，可在系统优化中查看。".to_string(),
            action: "optimize".to_string(),
        });
    } else {
        checks.push(PerfCheck {
            id: "power".to_string(),
            label: "电源计划".to_string(),
            status: if facts.power_saver { "info" } else { "ok" }.to_string(),
            value: facts.power_name.clone(),
            detail: if facts.power_saver {
                "当前为省电计划，可能限制性能；需要性能时可在系统优化中切换。".to_string()
            } else {
                "均衡 / 高性能计划适合日常使用。".to_string()
            },
            action: "optimize".to_string(),
        });
        if facts.power_saver {
            issues.push(PerfIssue {
                id: "power".to_string(),
                title: "当前为省电电源计划".to_string(),
                detail: "省电计划会降低性能，需要性能时可在系统优化中切换。".to_string(),
                severity: "low".to_string(),
                points: 0,
            });
        }
    }

    // 运行时长：只做提示，不扣分。
    let days = facts.uptime_seconds / 86_400;
    let hours = (facts.uptime_seconds % 86_400) / 3600;
    let uptime_value = if days >= 1 {
        format!("{days} 天 {hours} 小时")
    } else {
        format!("{hours} 小时")
    };
    let uptime_status = if days >= 14 {
        "warn"
    } else if days >= 7 {
        "info"
    } else {
        "ok"
    };
    checks.push(PerfCheck {
        id: "uptime".to_string(),
        label: "系统运行时长".to_string(),
        status: uptime_status.to_string(),
        value: uptime_value,
        detail: if days >= 7 {
            "已连续运行较久，重启一次可释放内核与驱动缓存。".to_string()
        } else {
            "近期重启过，系统缓存处于较新状态。".to_string()
        },
        action: "".to_string(),
    });
    if days >= 14 {
        issues.push(PerfIssue {
            id: "uptime".to_string(),
            title: format!("系统已连续运行 {days} 天"),
            detail: "重启一次可以清理内核与驱动缓存，建议保存工作后重启。".to_string(),
            severity: "low".to_string(),
            points: 0,
        });
    }

    // 待重启生效：挂起的系统更新与文件替换只提示，不扣分。
    checks.push(PerfCheck {
        id: "pending_reboot".to_string(),
        label: "待重启生效".to_string(),
        status: if facts.pending_reboot { "warn" } else { "ok" }.to_string(),
        value: if facts.pending_reboot { "有挂起更新" } else { "无" }.to_string(),
        detail: if facts.pending_reboot {
            "检测到系统更新或文件替换需要重启后完成，建议方便时保存工作并重启。".to_string()
        } else {
            "没有等待重启的更新或文件重命名操作。".to_string()
        },
        action: "".to_string(),
    });
    if facts.pending_reboot {
        issues.push(PerfIssue {
            id: "pending_reboot".to_string(),
            title: "有待重启生效的系统更新".to_string(),
            detail: "挂起的更新与文件替换通常在重启后完成，重启一次也能释放内核缓存。".to_string(),
            severity: "low".to_string(),
            points: 0,
        });
    }

    // 系统版本：只做提示，不扣分。
    let build_number = facts.os_build.parse::<u32>().unwrap_or(0);
    let os_label = format!("{} {}", facts.os_caption, facts.os_version)
        .trim()
        .to_string();
    let windows10 = facts.os_caption.to_lowercase().contains("windows 10");
    let os_status = if windows10 || (build_number > 0 && build_number < 19045) {
        "warn"
    } else if facts.os_caption.to_lowercase().contains("windows 11") {
        "ok"
    } else {
        "info"
    };
    checks.push(PerfCheck {
        id: "os".to_string(),
        label: "系统版本".to_string(),
        status: os_status.to_string(),
        value: os_label.clone(),
        detail: if windows10 {
            "Windows 10 已停止支持，建议升级到 Windows 11 以获得安全更新。".to_string()
        } else if build_number > 0 {
            format!("构建 {build_number}，可继续接收系统更新。")
        } else {
            "未能读取系统构建号。".to_string()
        },
        action: "".to_string(),
    });
    if windows10 {
        issues.push(PerfIssue {
            id: "os".to_string(),
            title: "Windows 10 已停止支持".to_string(),
            detail: "建议升级到 Windows 11 以获得安全更新与性能改进。".to_string(),
            severity: "low".to_string(),
            points: 0,
        });
    }

    // 电池：仅笔记本存在电池时显示。
    if let Some(battery) = &facts.battery {
        if battery.present {
            let percent = battery.percent.unwrap_or(0);
            let status = if battery.ac_online {
                "ok"
            } else if percent <= 20 && !battery.charging {
                "bad"
            } else if percent <= 40 && !battery.charging {
                "warn"
            } else {
                "ok"
            };
            let detail = if battery.ac_online {
                "已接通电源".to_string()
            } else if battery.charging {
                "正在充电".to_string()
            } else {
                match battery.time_remaining_min {
                    Some(minutes) => format!("使用电池供电，预计还可使用 {minutes} 分钟"),
                    None => "使用电池供电".to_string(),
                }
            };
            if status == "bad" {
                issues.push(PerfIssue {
                    id: "battery".to_string(),
                    title: "电量偏低".to_string(),
                    detail: format!("当前电量 {percent}%，请尽快接通电源避免工作丢失。"),
                    severity: "medium".to_string(),
                    points: 0,
                });
            }
            checks.push(PerfCheck {
                id: "battery".to_string(),
                label: "电池状态".to_string(),
                status: status.to_string(),
                value: format!("{percent}%"),
                detail,
                action: "".to_string(),
            });
        }
    }

    if issues.is_empty() {
        issues.push(PerfIssue {
            id: "ok".to_string(),
            title: "状态良好".to_string(),
            detail: "内存、CPU、磁盘和启动项都没有明显压力。".to_string(),
            severity: "ok".to_string(),
            points: 0,
        });
    }

    let total: u32 = parts.iter().map(|part| part.points).sum();
    let score = total.min(100);
    let label = if score >= 90 {
        "运行良好"
    } else if score >= 80 {
        "状态不错"
    } else if score >= 65 {
        "可以优化"
    } else {
        "建议清理"
    };
    (score, label.to_string(), issues, parts, checks)
}

/// 是否存在等待重启完成的系统更新 / 文件替换；只读注册表，不启动额外进程。
#[cfg(windows)]
fn pending_reboot() -> bool {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;

    let servicing = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending")
        .is_ok();
    let auto_update = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired")
        .is_ok();
    let pending_rename = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SYSTEM\CurrentControlSet\Control\Session Manager")
        .and_then(|key| key.get_value::<Vec<String>, _>("PendingFileRenameOperations"))
        .map(|values| !values.is_empty())
        .unwrap_or(false);
    servicing || auto_update || pending_rename
}

#[cfg(not(windows))]
fn pending_reboot() -> bool {
    false
}

#[cfg(windows)]
fn battery_info() -> Option<BatteryInfo> {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

    let mut status = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut status) }.ok()?;
    // BatteryFlag：128 = 没有电池，255 = 未知。
    if status.BatteryFlag == 128 || status.BatteryFlag == 255 {
        return Some(BatteryInfo {
            present: false,
            ac_online: status.ACLineStatus == 1,
            percent: None,
            charging: false,
            time_remaining_min: None,
        });
    }
    let percent = if status.BatteryLifePercent <= 100 {
        Some(status.BatteryLifePercent as u32)
    } else {
        None
    };
    let charging = status.BatteryFlag & 8 != 0;
    let time_remaining_min = if status.BatteryLifeTime != u32::MAX && status.BatteryLifeTime > 0 {
        Some(status.BatteryLifeTime / 60)
    } else {
        None
    };
    Some(BatteryInfo {
        present: true,
        ac_online: status.ACLineStatus == 1,
        percent,
        charging,
        time_remaining_min,
    })
}

#[cfg(not(windows))]
fn battery_info() -> Option<BatteryInfo> {
    None
}

#[cfg(windows)]
fn system_info_windows(base: &Path) -> Result<PerfSystemInfo, String> {
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    use windows::Win32::System::SystemInformation::{
        GetTickCount64, GlobalMemoryStatusEx, MEMORYSTATUSEX,
    };

    let mut memory = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe { GlobalMemoryStatusEx(&mut memory) }
        .map_err(|error| format!("无法读取内存状态：{error}"))?;

    let stats_snapshot = load_stats(base);
    let hw_due = hardware_cache_due(&stats_snapshot);
    // CPU 采样（约 300ms）、电源计划、启动项、电池与磁盘型号探测（首次会启动 PowerShell）
    // 互相独立，并行执行，打开体检页的等待时间取决于最慢的一项而不是累加。
    let (sample, power_result, app_startups, hardware_disks, battery, reboot_pending) =
        std::thread::scope(|scope| {
            let cpu = scope.spawn(|| crate::processes::sample_resources(6));
            let power = scope.spawn(power_info);
            let startups = scope.spawn(crate::startup::list_app_startup);
            let hardware =
                scope.spawn(move || if hw_due { Some(probe_physical_disks()) } else { None });
            let battery = scope.spawn(battery_info);
            let reboot = scope.spawn(pending_reboot);
            (
                cpu.join().unwrap_or_else(|_| crate::processes::ResourceSample {
                    cpu_percent: 0,
                    items: Vec::new(),
                }),
                power.join().ok(),
                startups.join().unwrap_or_default(),
                hardware.join().ok().flatten(),
                battery.join().ok().flatten(),
                reboot.join().unwrap_or(false),
            )
        });
    let logical = std::thread::available_parallelism()
        .map(|value| value.get() as u32)
        .unwrap_or(1);
    let cpu = CpuInfo {
        name: cpu_name_windows(),
        logical,
        usage_percent: sample.cpu_percent,
    };

    let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string());
    let mut disks = fixed_disks(&drive);
    if disks.is_empty() {
        let root = HSTRING::from(format!("{drive}\\"));
        let mut free = 0u64;
        let mut total = 0u64;
        let _ = unsafe { GetDiskFreeSpaceExW(&root, Some(&mut free), Some(&mut total), None) };
        disks.push(DiskInfo {
            drive: drive.clone(),
            total_bytes: total,
            free_bytes: free,
            used_bytes: total.saturating_sub(free),
            system: true,
        });
    }
    let system_disk = disks
        .iter()
        .find(|disk| disk.system)
        .cloned()
        .unwrap_or_else(|| disks[0].clone());

    let (caption, version, build) = windows_version();
    let power = match power_result {
        Some(Ok(info)) => info,
        Some(Err(error)) => PowerInfo {
            guid: String::new(),
            name: "无法读取电源计划".to_string(),
            error: Some(error),
        },
        None => PowerInfo {
            guid: String::new(),
            name: "无法读取电源计划".to_string(),
            error: Some("读取线程异常".to_string()),
        },
    };
    let startup_total = app_startups.len() as u32;
    let startup_enabled = app_startups.iter().filter(|item| item.enabled).count() as u32;
    let memory_used = memory.ullTotalPhys.saturating_sub(memory.ullAvailPhys);
    let memory_percent = percent_of(memory_used, memory.ullTotalPhys);
    let commit_total = memory.ullTotalPageFile;
    let commit_used = memory
        .ullTotalPageFile
        .saturating_sub(memory.ullAvailPageFile);
    let commit_percent = percent_of(commit_used, commit_total);
    let disk_percent = percent_of(system_disk.used_bytes, system_disk.total_bytes);
    let uptime_seconds = unsafe { GetTickCount64() } / 1000;

    let mut stats = stats_snapshot;
    let mut dirty = false;
    if let Some(disks) = hardware_disks {
        apply_hardware_probe(&mut stats, disks);
        dirty = true;
    }

    let other_disks = disks
        .iter()
        .filter(|disk| !disk.system)
        .map(|disk| {
            (
                disk.drive.clone(),
                percent_of(disk.used_bytes, disk.total_bytes),
            )
        })
        .collect::<Vec<_>>();
    let power_error = power.error.is_some();
    let power_saver = !power_error
        && (power.guid.eq_ignore_ascii_case(POWER_SAVER)
            || power.name.contains("省电")
            || power.name.contains("节能"));
    let facts = HealthFacts {
        memory_percent,
        memory_used,
        memory_total: memory.ullTotalPhys,
        memory_free: memory.ullAvailPhys,
        commit_percent,
        commit_used,
        commit_total,
        disk_percent,
        system_drive: system_disk.drive.clone(),
        disk_free: system_disk.free_bytes,
        disk_total: system_disk.total_bytes,
        other_disks,
        physical_disks: stats.physical_disks.clone(),
        cpu_percent: cpu.usage_percent,
        cpu_logical: cpu.logical,
        cpu_name: cpu.name.clone(),
        startup_total,
        startup_enabled,
        power_name: power.name.clone(),
        power_error,
        power_saver,
        uptime_seconds,
        pending_reboot: reboot_pending,
        os_caption: caption.clone(),
        os_version: version.clone(),
        os_build: build.clone(),
        battery: battery.clone(),
    };
    let (score, score_label, issues, score_parts, checks) = health_report(&facts);
    if update_history(&mut stats, score) {
        dirty = true;
    }
    if dirty {
        save_stats(base, &stats);
    }

    Ok(PerfSystemInfo {
        memory: MemoryInfo {
            total_bytes: memory.ullTotalPhys,
            free_bytes: memory.ullAvailPhys,
            used_bytes: memory_used,
            commit_used_bytes: commit_used,
            commit_total_bytes: commit_total,
        },
        cpu,
        disk: system_disk,
        disks,
        physical_disks: stats.physical_disks.clone(),
        hogs: sample.items,
        power,
        os: OsInfo {
            caption,
            version,
            build,
            uptime_seconds,
        },
        startup_total,
        startup_enabled,
        score,
        score_label,
        issues,
        score_parts,
        checks,
        battery,
        history: stats.history.clone(),
        cleanup_total_bytes: stats.freed_bytes,
        cleanup_count: stats.clean_count,
        last_clean_at: stats.last_clean_at,
        recent_cleans: stats.recent_cleans.clone(),
    })
}

#[cfg(windows)]
fn cpu_name_windows() -> String {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;

    RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0")
        .and_then(|key| key.get_value::<String, _>("ProcessorNameString"))
        .map(|value| value.trim().to_string())
        .unwrap_or_else(|_| "未知处理器".to_string())
}

#[cfg(windows)]
fn fixed_disks(system_drive: &str) -> Vec<DiskInfo> {
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDriveStringsW,
    };

    // DRIVE_FIXED 常量属于另一个 Win32 feature；固定磁盘的返回值就是 3。
    const DRIVE_FIXED: u32 = 3;

    let mut buffer = vec![0u16; 512];
    let length = unsafe { GetLogicalDriveStringsW(Some(&mut buffer)) } as usize;
    let mut disks = Vec::new();
    if length > 0 && length < buffer.len() {
        let mut offset = 0;
        while offset < length {
            let Some(relative_end) = buffer[offset..length].iter().position(|unit| *unit == 0)
            else {
                break;
            };
            let end = offset + relative_end;
            if end == offset {
                break;
            }
            let root = String::from_utf16_lossy(&buffer[offset..end]);
            offset = end + 1;
            let root = HSTRING::from(root);
            if unsafe { GetDriveTypeW(&root) } != DRIVE_FIXED {
                continue;
            }
            let mut free = 0u64;
            let mut total = 0u64;
            if unsafe { GetDiskFreeSpaceExW(&root, Some(&mut free), Some(&mut total), None) }
                .is_err()
            {
                continue;
            }
            if total == 0 {
                continue;
            }
            let label = root.to_string().trim_end_matches('\\').to_string();
            disks.push(DiskInfo {
                drive: label.clone(),
                total_bytes: total,
                free_bytes: free,
                used_bytes: total.saturating_sub(free),
                system: label.eq_ignore_ascii_case(system_drive),
            });
        }
    }
    disks.sort_by(|a, b| b.system.cmp(&a.system).then_with(|| a.drive.cmp(&b.drive)));
    disks
}

fn percent_of(used: u64, total: u64) -> u32 {
    if total == 0 {
        return 0;
    }
    ((u128::from(used) * 100 / u128::from(total)) as u32).min(100)
}

#[cfg(windows)]
fn windows_version() -> (String, String, String) {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;

    let key = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
        .ok();
    let product: String = key
        .as_ref()
        .and_then(|key| key.get_value("ProductName").ok())
        .unwrap_or_else(|| "Windows".to_string());
    let version: String = key
        .as_ref()
        .and_then(|key| key.get_value("DisplayVersion").ok())
        .unwrap_or_default();
    let build: String = key
        .as_ref()
        .and_then(|key| key.get_value("CurrentBuildNumber").ok())
        .unwrap_or_default();
    let caption = if build
        .parse::<u32>()
        .map(|number| number >= 22000)
        .unwrap_or(false)
    {
        product.replace("Windows 10", "Windows 11")
    } else {
        product
    };
    (caption, version, build)
}

/* ── temp cleanup ─────────────────────────────────────────────── */

#[derive(Debug, Clone, Copy)]
struct ScanStats {
    bytes: u64,
    files: u64,
    errors: u64,
}

#[derive(Debug, Clone)]
struct CleanStats {
    freed_bytes: u64,
    /// 已安排下次重启后删除、尚未真正释放的字节数。
    pending_bytes: u64,
    files: u64,
    failed: u64,
    /// 已安排下次重启后删除的对象数。
    pending: u64,
    first_error: Option<String>,
}

impl Default for CleanStats {
    fn default() -> Self {
        Self {
            freed_bytes: 0,
            pending_bytes: 0,
            files: 0,
            failed: 0,
            pending: 0,
            first_error: None,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CleanupRule {
    id: String,
    name: String,
    #[serde(default)]
    paths: Vec<String>,
    #[serde(default)]
    prefixes: Vec<String>,
    #[serde(default)]
    suffixes: Vec<String>,
    #[serde(default)]
    special: Option<String>,
    #[serde(default)]
    ignore_age: bool,
}

struct TempTarget {
    id: String,
    name: String,
    /// 一个清理项可能对应多个目录（如浏览器多个 profile 的缓存）。
    paths: Vec<PathBuf>,
    /// 只清理文件名匹配这些前缀的缓存文件，避免误删目录里的其它数据。
    prefixes: Option<Vec<String>>,
    /// 只清理文件名以这些后缀结尾的文件（如 ".log"）。
    suffixes: Option<Vec<String>>,
    /// 回收站等特殊项走单独的实现，不走文件遍历。
    special: Option<String>,
    /// 缓存/转储类不看修改时间：这些内容删掉会自动重建，
    /// 按保留期过滤反而会把刚用过的缓存全留下，导致「清了还是很多垃圾」。
    ignore_age: bool,
}

/// 逐条解析规则：单条字段写错只跳过该条，不影响其它清理项。
fn parse_cleanup_rules(text: &str) -> Vec<CleanupRule> {
    let Ok(root) = serde_json::from_str::<serde_json::Value>(text) else {
        return Vec::new();
    };
    if root.get("schemaVersion").and_then(|value| value.as_u64())
        != Some(u64::from(CLEANUP_RULES_SCHEMA_VERSION))
    {
        return Vec::new();
    }
    let Some(items) = root.get("targets").and_then(|value| value.as_array()) else {
        return Vec::new();
    };
    let mut rules: Vec<CleanupRule> = Vec::new();
    for item in items {
        let Ok(rule) = serde_json::from_value::<CleanupRule>(item.clone()) else {
            continue;
        };
        if rule.id.trim().is_empty() || rule.name.trim().is_empty() {
            continue;
        }
        // 未知 special 会让清理走错分支，宁可跳过这一条。
        if let Some(special) = rule.special.as_deref() {
            if special != "tree" && special != "recycleBin" {
                continue;
            }
        }
        if rules.iter().any(|existing| existing.id == rule.id) {
            continue;
        }
        rules.push(rule);
    }
    rules
}

/// 展开 %VAR% 形式的环境变量；WINDIR 缺失时回退到 SystemRoot。
/// 任一变量不存在就返回 None：旧实现此时会得到空路径列表，不能退化成字面量路径。
fn expand_env_vars(value: &str) -> Option<String> {
    let mut result = String::new();
    let mut rest = value;
    while let Some(start) = rest.find('%') {
        result.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let Some(end) = after.find('%') else {
            result.push_str(&rest[start..]);
            return Some(result);
        };
        let name = &after[..end];
        let found = std::env::var(name).ok().or_else(|| {
            if name.eq_ignore_ascii_case("WINDIR") {
                std::env::var("SystemRoot").ok()
            } else {
                None
            }
        });
        result.push_str(&found?);
        rest = &after[end + 1..];
    }
    result.push_str(rest);
    Some(result)
}

/// 展开 `{a,b,c}` 形式的固定候选（浏览器 profile 与缓存子目录）。
fn expand_braces(text: &str) -> Vec<String> {
    let Some(open) = text.find('{') else {
        return vec![text.to_string()];
    };
    let Some(close) = text[open + 1..].find('}').map(|offset| open + 1 + offset) else {
        return vec![text.to_string()];
    };
    let prefix = &text[..open];
    let suffix = &text[close + 1..];
    let mut expanded = Vec::new();
    for option in text[open + 1..close].split(',') {
        expanded.extend(expand_braces(&format!("{prefix}{option}{suffix}")));
    }
    expanded
}

/// 大小写不敏感的通配符匹配，支持目录名里的 `*`（如 Firefox 随机 profile、MSTeams_*）。
fn wildcard_match(pattern: &str, name: &str) -> bool {
    let pattern: Vec<char> = pattern.to_lowercase().chars().collect();
    let name: Vec<char> = name.to_lowercase().chars().collect();
    let (mut p, mut n) = (0usize, 0usize);
    let mut star: Option<usize> = None;
    let mut mark = 0usize;
    while n < name.len() {
        if p < pattern.len() && pattern[p] == name[n] {
            p += 1;
            n += 1;
        } else if p < pattern.len() && pattern[p] == '*' {
            star = Some(p);
            p += 1;
            mark = n;
        } else if let Some(star_index) = star {
            p = star_index + 1;
            mark += 1;
            n = mark;
        } else {
            return false;
        }
    }
    while p < pattern.len() && pattern[p] == '*' {
        p += 1;
    }
    p == pattern.len()
}

/// 展开路径里的 `*` 目录段（Firefox 随机 profile、Teams 商店包目录等）。
fn expand_wildcards(path: &Path) -> Vec<PathBuf> {
    use std::path::Component;

    if !path.as_os_str().to_string_lossy().contains('*') {
        return vec![path.to_path_buf()];
    }
    let mut bases = vec![PathBuf::new()];
    for component in path.components() {
        if let Component::Normal(name) = component {
            let pattern = name.to_string_lossy();
            if pattern.contains('*') {
                let mut next = Vec::new();
                for base in &bases {
                    let dir = if base.as_os_str().is_empty() {
                        Path::new(".")
                    } else {
                        base.as_path()
                    };
                    if let Ok(entries) = fs::read_dir(dir) {
                        for entry in entries.flatten() {
                            let candidate = entry.path();
                            if candidate.is_dir()
                                && wildcard_match(
                                    &pattern,
                                    &entry.file_name().to_string_lossy(),
                                )
                            {
                                next.push(candidate);
                            }
                        }
                    }
                }
                bases = next;
                continue;
            }
        }
        for base in &mut bases {
            base.push(component.as_os_str());
        }
    }
    bases
}

/// 消掉 `..` 与 `.`，让 Windows.old 的显示路径与旧实现一致。
fn collapse_path(path: &Path) -> PathBuf {
    use std::path::Component;

    let mut result = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir => {
                result.pop();
            }
            Component::CurDir => {}
            other => result.push(other.as_os_str()),
        }
    }
    result
}

fn compile_path(template: &str) -> Vec<PathBuf> {
    let Some(expanded) = expand_env_vars(template) else {
        return Vec::new();
    };
    let mut paths = Vec::new();
    for candidate in expand_braces(&expanded) {
        for path in expand_wildcards(Path::new(&candidate)) {
            paths.push(collapse_path(&path));
        }
    }
    paths
}

fn optional_list(values: Vec<String>) -> Option<Vec<String>> {
    if values.is_empty() {
        None
    } else {
        Some(values)
    }
}

fn rule_targets(rules: Vec<CleanupRule>) -> Vec<TempTarget> {
    let mut targets = Vec::with_capacity(rules.len());
    for rule in rules {
        let mut paths = Vec::new();
        let mut seen = HashSet::new();
        for template in &rule.paths {
            for path in compile_path(template) {
                let key = path.to_string_lossy().to_lowercase();
                if seen.insert(key) {
                    paths.push(path);
                }
            }
        }
        targets.push(TempTarget {
            id: rule.id,
            name: rule.name,
            paths,
            prefixes: optional_list(rule.prefixes),
            suffixes: optional_list(rule.suffixes),
            special: rule.special,
            ignore_age: rule.ignore_age,
        });
    }
    targets.sort_by(|a, b| a.id.cmp(&b.id));
    targets
}

fn temp_targets() -> Vec<TempTarget> {
    rule_targets(parse_cleanup_rules(CLEANUP_RULES))
}

/// 回收站按整个用户统计，不按文件修改时间过滤。
#[cfg(windows)]
fn recycle_bin_stats() -> Result<(u64, u64), String> {
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::{SHQueryRecycleBinW, SHQUERYRBINFO};

    let mut info = SHQUERYRBINFO {
        cbSize: std::mem::size_of::<SHQUERYRBINFO>() as u32,
        ..Default::default()
    };
    unsafe { SHQueryRecycleBinW(PCWSTR::null(), &mut info) }
        .map_err(|error| format!("无法读取回收站：{error}"))?;
    Ok((
        info.i64Size.max(0) as u64,
        info.i64NumItems.max(0) as u64,
    ))
}

#[cfg(not(windows))]
fn recycle_bin_stats() -> Result<(u64, u64), String> {
    Err("回收站清理只支持 Windows".to_string())
}

#[cfg(windows)]
fn empty_recycle_bin() -> Result<(u64, u64), String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Shell::{
        SHEmptyRecycleBinW, SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND,
    };

    let before = recycle_bin_stats().unwrap_or((0, 0));
    unsafe {
        SHEmptyRecycleBinW(
            HWND::default(),
            PCWSTR::null(),
            SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND,
        )
    }
    .map_err(|error| format!("无法清空回收站：{error}"))?;
    Ok(before)
}

#[cfg(not(windows))]
fn empty_recycle_bin() -> Result<(u64, u64), String> {
    Err("回收站清理只支持 Windows".to_string())
}

fn cutoff_for(days: u32) -> SystemTime {
    let days = days.clamp(1, 90);
    SystemTime::now()
        .checked_sub(Duration::from_secs(u64::from(days) * 86_400))
        .unwrap_or(SystemTime::UNIX_EPOCH)
}

pub fn scan_temp(base: &Path, days: u32) -> Result<TempScan, String> {
    require_opt_installed(base)?;
    let days = days.clamp(1, 90);
    let cutoff = cutoff_for(days);
    let mut categories = Vec::new();
    let mut total_bytes = 0u64;
    let mut total_files = 0u64;

    for target in temp_targets() {
        let (path, accessible, stats, error) = if target.special.as_deref() == Some("recycleBin") {
            match recycle_bin_stats() {
                Ok((bytes, items)) => (
                    "回收站 · 所有磁盘".to_string(),
                    true,
                    ScanStats {
                        bytes,
                        files: items,
                        errors: 0,
                    },
                    None,
                ),
                Err(error) => (
                    "回收站 · 所有磁盘".to_string(),
                    false,
                    ScanStats {
                        bytes: 0,
                        files: 0,
                        errors: 1,
                    },
                    Some(error),
                ),
            }
        } else {
            let mut stats = ScanStats {
                bytes: 0,
                files: 0,
                errors: 0,
            };
            let mut existing = 0usize;
            let mut first_path: Option<String> = None;
            let mut first_error: Option<String> = None;
            for dir in &target.paths {
                if !dir.exists() {
                    continue;
                }
                existing += 1;
                if first_path.is_none() {
                    first_path = Some(dir.to_string_lossy().to_string());
                }
                match scan_root(
                    dir,
                    cutoff,
                    target.prefixes.as_deref(),
                    target.suffixes.as_deref(),
                    target.ignore_age,
                ) {
                    Ok(part) => {
                        stats.bytes += part.bytes;
                        stats.files += part.files;
                        stats.errors += part.errors;
                    }
                    Err(error) => {
                        stats.errors += 1;
                        if first_error.is_none() {
                            first_error = Some(error);
                        }
                    }
                }
            }
            let label = match (&first_path, existing) {
                (Some(first), count) if count > 1 => format!("{first} 等 {count} 处"),
                (Some(first), _) => first.clone(),
                (None, _) => target
                    .paths
                    .first()
                    .map(|dir| dir.to_string_lossy().to_string())
                    .unwrap_or_default(),
            };
            if existing == 0 {
                (label, false, stats, Some("目录不存在".to_string()))
            } else {
                (label, true, stats, first_error)
            }
        };
        total_bytes += stats.bytes;
        total_files += stats.files;
        categories.push(TempCategory {
            id: target.id,
            name: target.name,
            path,
            bytes: stats.bytes,
            files: stats.files,
            accessible,
            errors: stats.errors,
            error,
        });
    }

    Ok(TempScan {
        categories,
        total_bytes,
        total_files,
        days,
    })
}

pub fn clean_temp(base: &Path, categories: Vec<String>, days: u32) -> Result<CleanResult, String> {
    require_opt_installed(base)?;
    let days = days.clamp(1, 90);
    let cutoff = cutoff_for(days);
    let targets = temp_targets();
    let mut wanted: Vec<String> = categories
        .into_iter()
        .filter(|id| targets.iter().any(|target| &target.id == id))
        .collect();
    wanted.sort();
    wanted.dedup();
    if wanted.is_empty() {
        return Err("未选择任何清理项目".to_string());
    }

    let disk_free_before = {
        #[cfg(windows)]
        {
            system_drive_free_bytes()
        }
        #[cfg(not(windows))]
        {
            0
        }
    };
    let mut result = CleanResult {
        freed_bytes: 0,
        files: 0,
        failed: 0,
        pending_reboot: 0,
        pending_bytes: 0,
        remaining_bytes: 0,
        remaining_files: 0,
        disk_free_before,
        disk_free_after: 0,
        categories: Vec::new(),
    };
    for target in &targets {
        if !wanted.iter().any(|id| id == &target.id) {
            continue;
        }
        let special = target.special.as_deref();
        let (
            freed_bytes,
            pending_bytes,
            files,
            failed,
            pending_reboot,
            remaining_bytes,
            remaining_files,
            error,
        ) = if special == Some("recycleBin") {
            match empty_recycle_bin() {
                Ok((bytes, items)) => {
                    let (remaining_bytes, remaining_files) = recycle_bin_stats().unwrap_or((0, 0));
                    (bytes, 0, items, 0, 0, remaining_bytes, remaining_files, None)
                }
                Err(error) => (0, 0, 0, 1, 0, 0, 0, Some(error)),
            }
        } else if special == Some("tree") {
            // 整棵目录删除（如 Windows.old）：逐个文件走 takeown 太慢，
            // 交给强删引擎一次性处理，删不掉的部分自动安排重启后删除。
            let mut freed = 0u64;
            let mut pending_bytes = 0u64;
            let mut count = 0u64;
            let mut pending = 0u64;
            let mut failed = 0u64;
            let mut remaining_bytes = 0u64;
            let mut remaining_files = 0u64;
            let mut existing = 0usize;
            let mut first_error: Option<String> = None;
            for dir in &target.paths {
                if !dir.exists() {
                    continue;
                }
                existing += 1;
                let report = crate::force_delete::delete_tree_forced(dir);
                freed += report.freed_bytes;
                pending_bytes += report.pending_bytes;
                count += report.files;
                pending += report.pending;
                failed += report.errors.len() as u64;
                if first_error.is_none() {
                    first_error = report.errors.first().cloned();
                }
                if dir.exists() {
                    match scan_root(dir, cutoff, None, None, true) {
                        Ok(part) => {
                            remaining_bytes += part.bytes;
                            remaining_files += part.files;
                        }
                        Err(error) => {
                            if first_error.is_none() {
                                first_error = Some(format!("复扫失败：{error}"));
                            }
                        }
                    }
                }
            }
            if existing == 0 {
                (
                    0,
                    0,
                    0,
                    0,
                    0,
                    0,
                    0,
                    Some(format!(
                        "目录不存在：{}",
                        target
                            .paths
                            .first()
                            .map(|dir| dir.to_string_lossy().to_string())
                            .unwrap_or_default()
                    )),
                )
            } else {
                (
                    freed,
                    pending_bytes,
                    count,
                    failed,
                    pending,
                    remaining_bytes,
                    remaining_files,
                    first_error,
                )
            }
        } else {
            let mut freed = 0u64;
            let mut pending_bytes = 0u64;
            let mut count = 0u64;
            let mut failures = 0u64;
            let mut pending = 0u64;
            let mut remaining_bytes = 0u64;
            let mut remaining_files = 0u64;
            let mut existing = 0usize;
            let mut first_error: Option<String> = None;
            for dir in &target.paths {
                if !dir.exists() {
                    continue;
                }
                existing += 1;
                match clean_root(
                    dir,
                    cutoff,
                    target.prefixes.as_deref(),
                    target.suffixes.as_deref(),
                    target.ignore_age,
                ) {
                    Ok(stats) => {
                        freed += stats.freed_bytes;
                        pending_bytes += stats.pending_bytes;
                        count += stats.files;
                        failures += stats.failed;
                        pending += stats.pending;
                        if first_error.is_none() {
                            first_error = stats.first_error;
                        }
                    }
                    Err(error) => {
                        failures += 1;
                        if first_error.is_none() {
                            first_error = Some(error);
                        }
                    }
                }
                // 立即复扫：只有真正留在磁盘上的匹配内容才计入剩余，
                // 已安排重启后删除的文件仍存在，也会如实统计为剩余。
                match scan_root(
                    dir,
                    cutoff,
                    target.prefixes.as_deref(),
                    target.suffixes.as_deref(),
                    target.ignore_age,
                ) {
                    Ok(part) => {
                        remaining_bytes += part.bytes;
                        remaining_files += part.files;
                    }
                    Err(error) => {
                        if first_error.is_none() {
                            first_error = Some(format!("复扫失败：{error}"));
                        }
                    }
                }
            }
            if existing == 0 {
                (
                    0,
                    0,
                    0,
                    0,
                    0,
                    0,
                    0,
                    Some(format!(
                        "目录不存在：{}",
                        target
                            .paths
                            .first()
                            .map(|dir| dir.to_string_lossy().to_string())
                            .unwrap_or_default()
                    )),
                )
            } else {
                (
                    freed,
                    pending_bytes,
                    count,
                    failures,
                    pending,
                    remaining_bytes,
                    remaining_files,
                    first_error,
                )
            }
        };
        result.freed_bytes += freed_bytes;
        result.pending_bytes += pending_bytes;
        result.files += files;
        result.failed += failed;
        result.pending_reboot += pending_reboot;
        result.remaining_bytes += remaining_bytes;
        result.remaining_files += remaining_files;
        result.categories.push(CleanCategory {
            id: target.id.clone(),
            name: target.name.clone(),
            freed_bytes,
            files,
            failed,
            pending_reboot,
            pending_bytes,
            remaining_bytes,
            remaining_files,
            error,
        });
    }
    result.disk_free_after = {
        #[cfg(windows)]
        {
            system_drive_free_bytes()
        }
        #[cfg(not(windows))]
        {
            0
        }
    };
    record_clean(base, result.freed_bytes, result.files);
    Ok(result)
}

fn matches_filter(path: &Path, prefixes: Option<&[String]>, suffixes: Option<&[String]>) -> bool {
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if let Some(prefixes) = prefixes {
        if !prefixes.iter().any(|prefix| name.starts_with(prefix.as_str())) {
            return false;
        }
    }
    if let Some(suffixes) = suffixes {
        if !suffixes.iter().any(|suffix| name.ends_with(suffix.as_str())) {
            return false;
        }
    }
    true
}

fn scan_root(
    root: &Path,
    cutoff: SystemTime,
    prefixes: Option<&[String]>,
    suffixes: Option<&[String]>,
    ignore_age: bool,
) -> Result<ScanStats, String> {
    let mut stack = vec![root.to_path_buf()];
    let mut stats = ScanStats {
        bytes: 0,
        files: 0,
        errors: 0,
    };
    while let Some(dir) = stack.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(_) => {
                stats.errors += 1;
                continue;
            }
        };
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(_) => {
                    stats.errors += 1;
                    continue;
                }
            };
            let path = entry.path();
            let metadata = match fs::symlink_metadata(&path) {
                Ok(metadata) => metadata,
                Err(_) => {
                    stats.errors += 1;
                    continue;
                }
            };
            if metadata.file_type().is_dir() {
                if !is_reparse_point(&metadata) {
                    stack.push(path);
                }
                continue;
            }
            if !metadata.file_type().is_file() {
                continue;
            }
            if !matches_filter(&path, prefixes, suffixes) {
                continue;
            }
            if ignore_age {
                stats.bytes += metadata.len();
                stats.files += 1;
                continue;
            }
            match metadata.modified() {
                Ok(modified) if modified < cutoff => {
                    stats.bytes += metadata.len();
                    stats.files += 1;
                }
                Ok(_) => {}
                Err(_) => stats.errors += 1,
            }
        }
    }
    Ok(stats)
}

fn clean_root(
    root: &Path,
    cutoff: SystemTime,
    prefixes: Option<&[String]>,
    suffixes: Option<&[String]>,
    ignore_age: bool,
) -> Result<CleanStats, String> {
    let mut stack = vec![root.to_path_buf()];
    let mut visited: Vec<PathBuf> = Vec::new();
    let mut stats = CleanStats::default();
    while let Some(dir) = stack.pop() {
        visited.push(dir.clone());
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(error) => {
                stats.failed += 1;
                if stats.first_error.is_none() {
                    stats.first_error = Some(format!(
                        "{}：无法读取目录：{error}",
                        dir.to_string_lossy()
                    ));
                }
                continue;
            }
        };
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(_) => {
                    stats.failed += 1;
                    continue;
                }
            };
            let path = entry.path();
            let metadata = match fs::symlink_metadata(&path) {
                Ok(metadata) => metadata,
                Err(error) => {
                    stats.failed += 1;
                    if stats.first_error.is_none() {
                        stats.first_error = Some(format!(
                            "{}：{error}",
                            path.to_string_lossy()
                        ));
                    }
                    continue;
                }
            };
            if metadata.file_type().is_dir() {
                if !is_reparse_point(&metadata) {
                    stack.push(path);
                }
                continue;
            }
            if !metadata.file_type().is_file() {
                continue;
            }
            if !matches_filter(&path, prefixes, suffixes) {
                continue;
            }
            if !ignore_age {
                let old_enough = metadata
                    .modified()
                    .map(|modified| modified < cutoff)
                    .unwrap_or(false);
                if !old_enough {
                    continue;
                }
            }
            // 强删：先普通删除，被占用或权限不足时取所有权重试，仍占用则安排重启删除。
            match crate::force_delete::remove_file_forced(&path) {
                Ok(Some(_)) => {
                    stats.freed_bytes += metadata.len();
                    stats.files += 1;
                }
                Ok(None) => {
                    stats.pending_bytes += metadata.len();
                    stats.files += 1;
                    stats.pending += 1;
                }
                Err(error) => {
                    stats.failed += 1;
                    if stats.first_error.is_none() {
                        stats.first_error = Some(error.message());
                    }
                }
            }
        }
    }
    // 自底向上移除已经清空的子目录，让临时目录本身保持干净；根目录保留。
    for dir in visited.iter().rev() {
        if dir == root {
            continue;
        }
        let empty = fs::read_dir(dir)
            .map(|mut entries| entries.next().is_none())
            .unwrap_or(false);
        if !empty {
            continue;
        }
        match crate::force_delete::remove_empty_dir_forced(dir) {
            Ok(Some(_)) => {}
            Ok(None) => stats.pending += 1,
            Err(error) => {
                stats.failed += 1;
                if stats.first_error.is_none() {
                    stats.first_error = Some(error.message());
                }
            }
        }
    }
    Ok(stats)
}

fn is_reparse_point(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

/* ── power plan & DNS ─────────────────────────────────────────── */

pub fn set_power(base: &Path, guid: &str) -> Result<PowerInfo, String> {
    require_opt_installed(base)?;
    let guid = guid.trim().to_lowercase();
    let standard = [POWER_SAVER, POWER_BALANCED, POWER_HIGH];
    let ultimate = guid == POWER_ULTIMATE;
    if !ultimate && !standard.contains(&guid.as_str()) {
        return Err("不支持的电源计划".to_string());
    }

    #[cfg(windows)]
    {
        let target = if ultimate { ensure_ultimate()? } else { guid.clone() };
        let (ok, output) = run_hidden("powercfg", &["/setactive", target.as_str()])?;
        if !ok {
            return Err(if output.trim().is_empty() {
                "切换电源计划失败，可能需要管理员权限".to_string()
            } else {
                output.trim().to_string()
            });
        }
        invalidate_power_cache();
        power_info()
    }
    #[cfg(not(windows))]
    {
        Err("电源计划切换目前只支持 Windows".to_string())
    }
}

/// 确保「卓越性能」计划已存在，返回其真实 GUID。
/// 模板方案默认隐藏，需用 powercfg /duplicatescheme 复制出一个可见方案；
/// 若本机已有（名称含“卓越性能/Ultimate”）则直接复用，避免反复复制堆积。
#[cfg(windows)]
fn ensure_ultimate() -> Result<String, String> {
    let (ok, list) = run_hidden("powercfg", &["/list"])?;
    if ok {
        for line in list.lines() {
            let lower = line.to_lowercase();
            if lower.contains("卓越性能") || lower.contains("ultimate performance") {
                if let Some(guid) = extract_guid(line) {
                    return Ok(guid);
                }
            }
        }
    }
    let (ok, output) = run_hidden("powercfg", &["/duplicatescheme", POWER_ULTIMATE])?;
    if !ok {
        return Err("创建卓越性能计划失败，可能需要管理员权限".to_string());
    }
    extract_guid(&output)
        .ok_or_else(|| "无法解析新建的卓越性能计划 GUID".to_string())
}

pub fn flush_dns(base: &Path) -> Result<String, String> {
    require_opt_installed(base)?;

    #[cfg(windows)]
    {
        let (ok, output) = run_hidden("ipconfig", &["/flushdns"])?;
        if ok {
            Ok("DNS 缓存已刷新".to_string())
        } else if output.trim().is_empty() {
            Err("刷新 DNS 失败，可能需要管理员权限".to_string())
        } else {
            Err(output.trim().to_string())
        }
    }
    #[cfg(not(windows))]
    {
        Err("DNS 刷新目前只支持 Windows".to_string())
    }
}

/// 优化插件专用的当前电源计划查询，不依赖「系统体检」插件的体检数据。
pub fn power_status(base: &Path) -> Result<PowerInfo, String> {
    require_opt_installed(base)?;
    #[cfg(windows)]
    {
        power_info()
    }
    #[cfg(not(windows))]
    {
        let _ = base;
        Err("电源计划读取目前只支持 Windows".to_string())
    }
}

/// powercfg /getactivescheme 是子进程调用，每次体检都跑开销不小；
/// 电源计划不常变，30 秒内复用结果，切换后主动失效。
#[cfg(windows)]
const POWER_CACHE_TTL: Duration = Duration::from_secs(30);

#[cfg(windows)]
static POWER_CACHE: Mutex<Option<(Instant, PowerInfo)>> = Mutex::new(None);

#[cfg(windows)]
fn power_info() -> Result<PowerInfo, String> {
    if let Ok(cache) = POWER_CACHE.lock() {
        if let Some((at, info)) = cache.as_ref() {
            if at.elapsed() < POWER_CACHE_TTL {
                return Ok(info.clone());
            }
        }
    }
    let (ok, output) = run_hidden("powercfg", &["/getactivescheme"])?;
    if !ok {
        return Err("无法读取当前电源计划".to_string());
    }
    let guid = extract_guid(&output)
        .ok_or_else(|| "无法解析当前电源计划".to_string())?
        .to_lowercase();
    let name = parse_power_name(&output, &guid)
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| power_name(&guid));
    let info = PowerInfo {
        name,
        guid,
        error: None,
    };
    if let Ok(mut cache) = POWER_CACHE.lock() {
        *cache = Some((Instant::now(), info.clone()));
    }
    Ok(info)
}

#[cfg(windows)]
fn invalidate_power_cache() {
    if let Ok(mut cache) = POWER_CACHE.lock() {
        *cache = None;
    }
}

#[cfg(windows)]
fn extract_guid(text: &str) -> Option<String> {
    text.split_whitespace().find_map(|token| {
        let candidate = token.trim_matches(|c: char| !c.is_ascii_hexdigit() && c != '-');
        let hyphens = candidate.chars().filter(|c| *c == '-').count();
        if candidate.len() == 36
            && hyphens == 4
            && candidate
                .chars()
                .all(|c| c.is_ascii_hexdigit() || c == '-')
        {
            Some(candidate.to_string())
        } else {
            None
        }
    })
}

fn power_name(guid: &str) -> String {
    match guid {
        POWER_SAVER => "省电".to_string(),
        POWER_BALANCED => "均衡".to_string(),
        POWER_HIGH => "高性能".to_string(),
        POWER_ULTIMATE => "卓越性能".to_string(),
        _ => "自定义电源计划".to_string(),
    }
}

/// 从 powercfg /getactivescheme 输出解析方案名称（本地化，如“(均衡)”“(卓越性能)”）。
fn parse_power_name(text: &str, guid: &str) -> Option<String> {
    text.lines().find_map(|line| {
        if !line.contains(guid) {
            return None;
        }
        let start = line.find('(')?;
        let rest = &line[start + 1..];
        let end = rest.find(')')?;
        let name = rest[..end].trim();
        if name.is_empty() { None } else { Some(name.to_string()) }
    })
}

#[cfg(windows)]
fn run_hidden(program: &str, args: &[&str]) -> Result<(bool, String), String> {
    use std::os::windows::process::CommandExt;

    let output = std::process::Command::new(program)
        .args(args)
        .creation_flags(0x0800_0000)
        .output()
        .map_err(|error| format!("无法运行系统命令：{error}"))?;
    Ok((
        output.status.success(),
        String::from_utf8_lossy(&output.stdout).to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 清理规则包的 36 个分类与展示名称。
    const EXPECTED: [(&str, &str); 36] = [
        ("userTemp", "用户临时文件"),
        ("windowsTemp", "Windows 临时文件"),
        ("updateCache", "Windows 更新下载缓存"),
        ("logs", "系统日志文件"),
        ("prefetch", "预读取缓存"),
        ("d3dCache", "DirectX 着色器缓存"),
        ("dxCache", "DXCache 缓存"),
        ("glCache", "OpenGL 着色器缓存"),
        ("inetCache", "IE/兼容性网络缓存"),
        ("transferCache", "更新 P2P 传递缓存"),
        ("wer", "Windows 错误报告（用户）"),
        ("werSystem", "Windows 错误报告（系统）"),
        ("crashDumps", "应用崩溃转储"),
        ("minidump", "蓝屏小转储"),
        ("liveKernel", "内核实时转储"),
        ("eventLogs", "系统事件日志"),
        ("thumbnailCache", "缩略图与图标缓存"),
        ("systemTemp32", "系统临时目录（32 位）"),
        ("chromeCache", "Chrome 浏览器缓存"),
        ("edgeCache", "Edge 浏览器缓存"),
        ("braveCache", "Brave 浏览器缓存"),
        ("firefoxCache", "Firefox 浏览器缓存"),
        ("teamsCache", "Teams 应用缓存"),
        ("discordCache", "Discord 应用缓存"),
        ("slackCache", "Slack 应用缓存"),
        ("windowsOld", "旧系统目录 Windows.old"),
        ("recycleBin", "回收站"),
        ("nvidiaCache", "NVIDIA 着色器缓存"),
        ("amdCache", "AMD 着色器缓存"),
        ("intelCache", "Intel 着色器缓存"),
        ("vscodeCache", "VS Code 缓存"),
        ("cursorCache", "Cursor 缓存"),
        ("webviewCache", "WebView2 缓存"),
        ("steamCache", "Steam 缓存"),
        ("wechatCache", "微信缓存"),
        ("windowsSetupLogs", "Windows 安装日志"),
    ];

    #[test]
    fn rule_package_parses_36_targets() {
        let rules = parse_cleanup_rules(CLEANUP_RULES);
        assert_eq!(rules.len(), 36);
        // 分类数量与名称逐项核对，防止规则包漂移。
        for (id, name) in EXPECTED {
            let rule = rules
                .iter()
                .find(|rule| rule.id == id)
                .unwrap_or_else(|| panic!("缺少清理项 {id}"));
            assert_eq!(rule.name, name, "清理项 {id} 的展示名称不一致");
        }
        // 编译后的目标数量同样必须是 36，即使某些应用未安装也不能少分类。
        assert_eq!(rule_targets(rules).len(), 36);
    }

    #[test]
    fn bad_rule_is_skipped_without_failing_scan() {
        let text = r#"{
            "schemaVersion": 1,
            "targets": [
                {"id": "good", "name": "好", "paths": ["%TEMP%"], "ignoreAge": true},
                {"id": "", "name": "空 id", "paths": []},
                {"id": "wrongType", "name": "类型错", "paths": ["%TEMP%"], "ignoreAge": "yes"},
                {"id": "unknownSpecial", "name": "未知分支", "paths": [], "special": "deleteAll"},
                {"id": "good", "name": "重复", "paths": []},
                {"id": "good2", "name": "好 2", "paths": ["%TEMP%"], "ignoreAge": false}
            ]
        }"#;
        let ids: Vec<String> = parse_cleanup_rules(text)
            .into_iter()
            .map(|rule| rule.id)
            .collect();
        assert_eq!(ids, vec!["good".to_string(), "good2".to_string()]);
    }

    #[test]
    fn schema_version_mismatch_is_rejected() {
        let text = r#"{"schemaVersion": 99, "targets": [{"id": "a", "name": "A", "paths": []}]}"#;
        assert!(parse_cleanup_rules(text).is_empty());
    }

    /// 浏览器规则用固定候选展开，路径数量必须与旧的 profile × 缓存目录一致。
    #[test]
    fn chromium_rule_expands_to_fifteen_paths() {
        let paths = compile_path(r"C:\Test\{Default,Profile 1,Profile 2,Profile 3,Guest Profile}\{Cache,Code Cache,GPUCache}");
        assert_eq!(paths.len(), 15);
    }

    #[test]
    fn wildcard_segments_match_directory_names() {
        assert!(wildcard_match("*", "Default"));
        assert!(wildcard_match("MSTeams_*", "MSTeams_8wekyb3d8bbwe"));
        assert!(wildcard_match("Profile *", "Profile 12"));
        assert!(!wildcard_match("MSTeams_*", "MicrosoftTeams"));
        assert!(wildcard_match("a*b*c", "a123b45c"));
        assert!(!wildcard_match("a*b*c", "a123c45b"));
    }

    /// 环境变量缺失时与旧实现一样得到空路径，而不是保留 %VAR% 字面量。
    #[test]
    fn missing_env_var_yields_no_paths() {
        assert_eq!(expand_env_vars("%CLEANUP_RULES_TEST_UNSET%\\x"), None);
        assert!(compile_path("%CLEANUP_RULES_TEST_UNSET%\\x").is_empty());
    }
    #[test]
    fn piecewise_score_interpolates_and_clamps() {
        let points = &[(0, 30), (50, 30), (100, 0)];
        assert_eq!(piecewise_score(0, points), 30);
        assert_eq!(piecewise_score(25, points), 30);
        assert_eq!(piecewise_score(50, points), 30);
        assert_eq!(piecewise_score(75, points), 15);
        assert_eq!(piecewise_score(100, points), 0);
        assert_eq!(piecewise_score(150, points), 0);
    }

    #[test]
    fn health_score_is_smooth_and_keeps_threshold_points() {
        let base = HealthFacts {
            memory_percent: 50,
            memory_used: 8 * 1024 * 1024 * 1024,
            memory_total: 16 * 1024 * 1024 * 1024,
            memory_free: 8 * 1024 * 1024 * 1024,
            commit_percent: 40,
            commit_used: 4 * 1024 * 1024 * 1024,
            commit_total: 16 * 1024 * 1024 * 1024,
            disk_percent: 40,
            system_drive: "C:".to_string(),
            disk_free: 300 * 1024 * 1024 * 1024,
            disk_total: 500 * 1024 * 1024 * 1024,
            other_disks: Vec::new(),
            physical_disks: Vec::new(),
            cpu_percent: 20,
            cpu_logical: 8,
            cpu_name: "Test CPU".to_string(),
            startup_total: 4,
            startup_enabled: 2,
            power_name: "均衡".to_string(),
            power_error: false,
            power_saver: false,
            uptime_seconds: 3600,
            pending_reboot: false,
            os_caption: "Windows 11 Pro".to_string(),
            os_version: "24H2".to_string(),
            os_build: "26100".to_string(),
            battery: None,
        };
        let memory_points = |percent: u32| {
            let facts = HealthFacts {
                memory_percent: percent,
                memory_used: base.memory_used,
                memory_total: base.memory_total,
                memory_free: base.memory_free,
                commit_percent: base.commit_percent,
                commit_used: base.commit_used,
                commit_total: base.commit_total,
                disk_percent: base.disk_percent,
                system_drive: base.system_drive.clone(),
                disk_free: base.disk_free,
                disk_total: base.disk_total,
                other_disks: Vec::new(),
                physical_disks: Vec::new(),
                cpu_percent: base.cpu_percent,
                cpu_logical: base.cpu_logical,
                cpu_name: base.cpu_name.clone(),
                startup_total: base.startup_total,
                startup_enabled: base.startup_enabled,
                power_name: base.power_name.clone(),
                power_error: base.power_error,
                power_saver: base.power_saver,
                uptime_seconds: base.uptime_seconds,
                pending_reboot: base.pending_reboot,
                os_caption: base.os_caption.clone(),
                os_version: base.os_version.clone(),
                os_build: base.os_build.clone(),
                battery: None,
            };
            let (_, _, _, parts, _) = health_report(&facts);
            parts.iter().find(|part| part.id == "memory").unwrap().points
        };
        assert_eq!(memory_points(50), 30);
        assert_eq!(memory_points(70), 26);
        assert_eq!(memory_points(80), 18);
        assert_eq!(memory_points(90), 8);
        assert!(memory_points(85) > memory_points(90));
        assert!(memory_points(75) < memory_points(70));
    }

    #[test]
    fn large_file_tracker_keeps_sorted_top_entries() {
        let mut top = Vec::new();
        for (index, bytes) in [(1u64, 100u64), (2, 500), (3, 300)] {
            let path = format!("C:\\file-{index}.bin");
            track_large_file(&mut top, std::path::Path::new(&path), bytes);
        }
        assert_eq!(
            top.iter().map(|item| item.bytes).collect::<Vec<_>>(),
            vec![500, 300, 100]
        );
        for index in 0..20u64 {
            let path = format!("C:\\large-{index}.bin");
            track_large_file(&mut top, std::path::Path::new(&path), 1000 + index);
        }
        assert_eq!(top.len(), LARGE_FILE_LIMIT);
        assert!(top.windows(2).all(|pair| pair[0].bytes >= pair[1].bytes));
        assert_eq!(top.first().map(|item| item.bytes), Some(1019));
        assert_eq!(top.last().map(|item| item.bytes), Some(1008));
    }

}

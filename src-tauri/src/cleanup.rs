use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
#[cfg(windows)]
use std::process::{Command, Stdio};
#[cfg(windows)]
use std::time::{Duration, Instant};

const MODULE_ID: &str = "cleanup";
const MAX_CANDIDATES: usize = 240;
const STATS_THREADS: usize = 6;
const UNINSTALL_TIMEOUT_SECS: u64 = 600;
const IGNORE_FILE: &str = "cleanup-ignored.json";
const HISTORY_FILE: &str = "cleanup-history.json";
const HISTORY_LIMIT: usize = 40;
const MAX_DATA_DIRS: usize = 12;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupCandidate {
    pub id: String,
    pub name: String,
    pub path: String,
    pub root: String,
    pub kind: String,
    pub size_bytes: u64,
    pub files: u64,
    pub last_modified: u64,
    /// 是否仍被已安装应用、快捷方式或运行中进程引用。
    pub referenced: bool,
    /// 是否被用户标记为忽略（不再算作疑似残留）。
    #[serde(default)]
    pub ignored: bool,
}

/// 正占用某个路径的进程，供删除失败时提示用户先关闭它。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockedProcess {
    pub pid: u32,
    /// 可执行文件名；取不到时为空串。
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupScan {
    pub candidates: Vec<CleanupCandidate>,
    pub references: u64,
    pub roots: Vec<String>,
    pub scanned_dirs: u64,
    /// 未被引用且未被忽略的疑似残留数量。
    pub suspects: u64,
    /// 被用户标记为忽略的文件夹数量。
    #[serde(default)]
    pub ignored_count: u64,
    /// 当前列出文件夹的合计大小。
    pub total_bytes: u64,
    pub advanced_ok: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupDeleteReport {
    pub freed_bytes: u64,
    pub files: u64,
    pub deleted: Vec<String>,
    /// true 表示移入回收站；false 表示永久删除。
    pub recycled: bool,
    /// 已安排下次重启后删除的路径。
    pub pending_reboot: Vec<String>,
    pub errors: Vec<String>,
    /// 删除失败时仍占着目标的进程；无失败或取不到时为空。
    #[serde(default)]
    pub locked: Vec<LockedProcess>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupApp {
    pub id: String,
    pub name: String,
    pub publisher: Option<String>,
    pub version: Option<String>,
    pub install_location: Option<String>,
    pub size_bytes: u64,
    pub scope: String,
    pub icon_path: Option<String>,
    pub quiet: bool,
    /// 是否能调用应用自带卸载程序；便携版/未登记应用为 false。
    pub uninstallable: bool,
    /// 注册表 InstallDate 的原始值（通常为 YYYYMMDD）。
    #[serde(default)]
    pub install_date: Option<String>,
    /// 已登记的安装目录是否存在；用于标记目录缺失的失效应用。
    #[serde(default)]
    pub install_missing: bool,
    /// 当前正在运行的、位于安装目录或可执行文件路径下的进程数量。
    #[serde(default)]
    pub running_processes: u32,
}

/// 已安装应用安装目录与关联数据目录的实测占用。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppMeasure {
    pub id: String,
    pub size_bytes: u64,
    pub files: u64,
    /// 关联数据目录实测占用（LocalAppData / Roaming / ProgramData）。
    #[serde(default)]
    pub data_bytes: u64,
    #[serde(default)]
    pub data_files: u64,
}

/// 前端导出 CSV 时传入的实测占用（list 里已有结果的复用，避免导出时重新遍历目录）。
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportMeasure {
    #[serde(default)]
    pub size_bytes: u64,
    #[serde(default)]
    pub files: u64,
    #[serde(default)]
    pub data_bytes: u64,
    #[serde(default)]
    pub data_files: u64,
}

/// 应用关联的数据目录（LocalAppData / Roaming / ProgramData 下的同名目录）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppDataDir {
    pub path: String,
    pub size_bytes: u64,
    pub files: u64,
}

/// 应用详情：安装目录实测统计、关联数据目录与卸载登记信息。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppDetail {
    pub id: String,
    pub name: String,
    pub publisher: Option<String>,
    pub version: Option<String>,
    pub scope: String,
    pub install_location: Option<String>,
    pub install_date: Option<String>,
    pub folder_size: u64,
    pub folder_files: u64,
    pub folder_modified: u64,
    pub data_dirs: Vec<AppDataDir>,
    pub registry_key: String,
    pub uninstall_command: Option<String>,
    pub quiet_command: Option<String>,
    pub uninstallable: bool,
}

/// 注册表中已失效的卸载登记（卸载程序与安装目录均不存在）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryOrphan {
    pub id: String,
    pub name: String,
    pub publisher: Option<String>,
    pub version: Option<String>,
    pub key_path: String,
    pub scope: String,
    pub install_location: Option<String>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryDeleteReport {
    pub removed: Vec<String>,
    pub errors: Vec<String>,
}

/// 一次卸载操作的历史记录。
#[derive(Debug, Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UninstallRecord {
    pub at: u64,
    pub app_name: String,
    pub freed_bytes: u64,
    pub files: u64,
    pub removed_dirs: u64,
    #[serde(default)]
    pub removed_shortcuts: u64,
    pub registry_removed: bool,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub ok: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UninstallReport {
    pub app_name: String,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub removed_dirs: Vec<String>,
    /// 同时清理的关联数据目录（LocalAppData / Roaming / ProgramData）。
    #[serde(default)]
    pub removed_data_dirs: Vec<String>,
    pub freed_bytes: u64,
    pub files: u64,
    pub registry_removed: bool,
    pub recycled: bool,
    /// 删除失败时占用安装目录的进程，供界面提示用户先关掉它们。
    #[serde(default)]
    pub locked: Vec<LockedProcess>,
    /// 卸载并清理后复检仍存在的安装目录 / 关联数据目录。
    #[serde(default)]
    pub remaining_dirs: Vec<String>,
    #[serde(default)]
    pub remaining_data_dirs: Vec<String>,
    /// 复检仍残留的目录合计大小与文件数。
    #[serde(default)]
    pub leftover_bytes: u64,
    #[serde(default)]
    pub leftover_files: u64,
    /// 卸载登记项是否仍存在（已自动清理失效登记，通常为 false）。
    #[serde(default)]
    pub registry_entry_remaining: bool,
    /// 卸载后已自动清理的失效快捷方式路径。
    #[serde(default)]
    pub removed_shortcuts: Vec<String>,
    /// 仍指向已卸载应用且未能自动清理的失效快捷方式路径。
    #[serde(default)]
    pub remaining_shortcuts: Vec<String>,
    pub errors: Vec<String>,
}

fn require_installed(base: &Path) -> Result<(), String> {
    if crate::modules::is_installed(base, MODULE_ID) {
        Ok(())
    } else {
        Err("应用管理插件尚未安装".to_string())
    }
}

pub fn scan(base: &Path) -> Result<CleanupScan, String> {
    require_installed(base)?;
    #[cfg(windows)]
    {
        let ignored = load_ignored(base);
        scan_windows(&ignored)
    }
    #[cfg(not(windows))]
    {
        Err("应用清理目前只支持 Windows".to_string())
    }
}

pub fn delete(
    base: &Path,
    paths: Vec<String>,
    recycle: bool,
) -> Result<CleanupDeleteReport, String> {
    require_installed(base)?;
    #[cfg(windows)]
    {
        delete_windows(base, paths, recycle)
    }
    #[cfg(not(windows))]
    {
        let _ = (paths, recycle);
        Err("应用清理目前只支持 Windows".to_string())
    }
}

/// 标记或取消标记某个目录为「忽略」，忽略的目录不计入疑似残留。
pub fn set_ignored(base: &Path, path: &str, ignored: bool) -> Result<Vec<String>, String> {
    require_installed(base)?;
    let target = PathBuf::from(path);
    validate_scope(&target)?;
    let key = normalize_path(&target);
    let mut list = load_ignored(base);
    if ignored {
        if !list.iter().any(|item| *item == key) {
            list.push(key);
        }
    } else {
        list.retain(|item| *item != key);
    }
    save_ignored(base, &list)?;
    Ok(list)
}

pub fn measure_apps(
    base: &Path,
    ids: Vec<String>,
    extra: Vec<CleanupApp>,
) -> Result<Vec<AppMeasure>, String> {
    require_installed(base)?;
    #[cfg(windows)]
    {
        measure_windows(&ids, &extra)
    }
    #[cfg(not(windows))]
    {
        let _ = (ids, extra);
        Err("应用占用统计目前只支持 Windows".to_string())
    }
}

/// 便携版 / 未登记应用的详情：没有注册表登记，直接按安装目录与关联数据目录统计。
pub fn detail_for_app(app: &CleanupApp) -> Result<AppDetail, String> {
    #[cfg(windows)]
    {
        Ok(detail_from_app(app))
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("应用详情目前只支持 Windows".to_string())
    }
}

pub fn app_detail(base: &Path, id: &str) -> Result<AppDetail, String> {
    require_installed(base)?;
    #[cfg(windows)]
    {
        detail_windows(id)
    }
    #[cfg(not(windows))]
    {
        let _ = id;
        Err("应用详情目前只支持 Windows".to_string())
    }
}

pub fn scan_registry(base: &Path) -> Result<Vec<RegistryOrphan>, String> {
    require_installed(base)?;
    #[cfg(windows)]
    {
        registry_orphans()
    }
    #[cfg(not(windows))]
    {
        Err("注册表残留扫描目前只支持 Windows".to_string())
    }
}

pub fn delete_registry(base: &Path, ids: Vec<String>) -> Result<RegistryDeleteReport, String> {
    require_installed(base)?;
    #[cfg(windows)]
    {
        delete_registry_orphans(ids)
    }
    #[cfg(not(windows))]
    {
        let _ = ids;
        Err("注册表残留清理目前只支持 Windows".to_string())
    }
}

pub fn history(base: &Path) -> Result<Vec<UninstallRecord>, String> {
    require_installed(base)?;
    Ok(load_history(base))
}

pub fn clear_history(base: &Path) -> Result<(), String> {
    require_installed(base)?;
    let path = base.join(HISTORY_FILE);
    if path.exists() {
        fs::remove_file(&path).map_err(|error| format!("清空卸载记录失败：{error}"))?;
    }
    Ok(())
}

pub fn export_apps(
    base: &Path,
    measures: Option<HashMap<String, ExportMeasure>>,
) -> Result<String, String> {
    require_installed(base)?;
    #[cfg(windows)]
    {
        export_windows(base, measures)
    }
    #[cfg(not(windows))]
    {
        let _ = (base, measures);
        Err("导出应用列表目前只支持 Windows".to_string())
    }
}

pub fn open(base: &Path, path: &str) -> Result<(), String> {
    require_installed(base)?;
    let candidate = PathBuf::from(path);
    // 打开目录是只读操作：允许打开便携版 / 自定义应用在其它位置的目录；
    // 删除仍严格走 validate_scope 的安装 / 数据目录范围校验。
    if candidate.is_dir() {
        return crate::launch::open_folder(&candidate);
    }
    validate_scope(&candidate)?;
    crate::launch::open_folder(&candidate)
}

pub fn apps(base: &Path) -> Result<Vec<CleanupApp>, String> {
    require_installed(base)?;
    #[cfg(windows)]
    {
        let mut apps = list_windows();
        annotate_running(&mut apps);
        Ok(apps)
    }
    #[cfg(not(windows))]
    {
        Err("应用卸载目前只支持 Windows".to_string())
    }
}

pub fn uninstall(
    base: &Path,
    id: &str,
    remove_leftovers: bool,
    remove_data: bool,
) -> Result<UninstallReport, String> {
    require_installed(base)?;
    #[cfg(windows)]
    {
        let report = uninstall_windows(id, remove_leftovers, remove_data)?;
        record_uninstall(base, &report);
        Ok(report)
    }
    #[cfg(not(windows))]
    {
        let _ = (id, remove_leftovers, remove_data);
        Err("应用卸载目前只支持 Windows".to_string())
    }
}

fn load_ignored(base: &Path) -> Vec<String> {
    let path = base.join(IGNORE_FILE);
    let Ok(text) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let mut list: Vec<String> = serde_json::from_str(&text).unwrap_or_default();
    list.retain(|item| !item.trim().is_empty());
    list.sort();
    list.dedup();
    list
}

fn save_ignored(base: &Path, list: &[String]) -> Result<(), String> {
    write_json_file(&base.join(IGNORE_FILE), list)
}

fn load_history(base: &Path) -> Vec<UninstallRecord> {
    let path = base.join(HISTORY_FILE);
    let Ok(text) = fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str(&text).unwrap_or_default()
}

fn record_uninstall(base: &Path, report: &UninstallReport) {
    let success = report
        .exit_code
        .map(|code| matches!(code, 0 | 1641 | 3010))
        .unwrap_or(false);
    let record = UninstallRecord {
        at: crate::store::now_millis(),
        app_name: report.app_name.clone(),
        freed_bytes: report.freed_bytes,
        files: report.files,
        removed_dirs: (report.removed_dirs.len() + report.removed_data_dirs.len()) as u64,
        removed_shortcuts: report.removed_shortcuts.len() as u64,
        registry_removed: report.registry_removed,
        exit_code: report.exit_code,
        timed_out: report.timed_out,
        ok: success,
    };
    let mut list = load_history(base);
    list.insert(0, record);
    list.truncate(HISTORY_LIMIT);
    let _ = write_json_file(&base.join(HISTORY_FILE), &list);
}

fn write_json_file<T: Serialize + ?Sized>(path: &Path, value: &T) -> Result<(), String> {
    let data = serde_json::to_vec_pretty(value).map_err(|error| error.to_string())?;
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("qidian-cleanup.json");
    let tmp = path.with_file_name(format!("{file_name}.tmp"));
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    fs::write(&tmp, data).map_err(|error| format!("无法写入临时文件：{error}"))?;
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp, path).map_err(|error| format!("无法写入文件：{error}"))
}

fn protected_names() -> &'static [&'static str] {
    &[
        "$recycle.bin",
        "application data",
        "comms",
        "common files",
        "connecteddevicesplatform",
        "crashdumps",
        "d3dscache",
        "fontcache",
        "history",
        "iconcache",
        "internet explorer",
        "microsoft",
        "microsoft corporation",
        "microsoft.net",
        "modifiablewindowsapps",
        "msbuild",
        "package cache",
        "packages",
        "publishercache",
        "reference assemblies",
        "system volume information",
        "temp",
        "uninstall information",
        "uso-private",
        "uso-shared",
        "windows",
        "windows defender",
        "windows mail",
        "windows media player",
        "windows nt",
        "windows photo viewer",
        "windows portable devices",
        "windows security",
        "windows sidebar",
        "windowsapps",
        "windowspowershell",
        "windows system",
    ]
}

fn install_roots() -> Vec<(String, PathBuf)> {
    let mut roots = Vec::new();
    let mut seen = HashSet::new();
    let candidates = [
        ("Program Files", std::env::var_os("ProgramFiles").map(PathBuf::from)),
        (
            "Program Files (x86)",
            std::env::var_os("ProgramFiles(x86)").map(PathBuf::from),
        ),
        ("ProgramData", std::env::var_os("ProgramData").map(PathBuf::from)),
        (
            "LocalAppData\\Programs",
            std::env::var_os("LOCALAPPDATA").map(|path| PathBuf::from(path).join("Programs")),
        ),
    ];
    for (label, path) in candidates {
        let Some(path) = path else { continue };
        if !path.is_dir() {
            continue;
        }
        let key = normalize_path(&path);
        if seen.insert(key) {
            roots.push((label.to_string(), path));
        }
    }
    roots
}

fn normalize_path(path: &Path) -> String {
    path.to_string_lossy()
        .trim_end_matches(['\\', '/'])
        .to_lowercase()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RootKind {
    Install,
    Data,
}

struct ScanRoot {
    label: String,
    path: PathBuf,
    kind: RootKind,
    /// 安装根目录允许扫描到厂商目录下一级，应用数据只扫描一级。
    depth: u8,
}

fn scan_roots() -> Vec<ScanRoot> {
    let mut roots: Vec<ScanRoot> = install_roots()
        .into_iter()
        .map(|(label, path)| ScanRoot {
            label,
            path,
            kind: RootKind::Install,
            depth: 2,
        })
        .collect();
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let path = PathBuf::from(local);
        if path.is_dir() {
            roots.push(ScanRoot {
                label: "LocalAppData".to_string(),
                path,
                kind: RootKind::Data,
                depth: 1,
            });
        }
    }
    if let Some(roaming) = std::env::var_os("APPDATA") {
        let path = PathBuf::from(roaming);
        if path.is_dir() {
            roots.push(ScanRoot {
                label: "AppData\\Roaming".to_string(),
                path,
                kind: RootKind::Data,
                depth: 1,
            });
        }
    }
    roots
}

/// 只允许打开或删除扫描范围内的文件夹：安装根目录一至两级，应用数据仅一级。
fn validate_scope(path: &Path) -> Result<(), String> {
    if path.as_os_str().is_empty() {
        return Err("路径为空".to_string());
    }
    let roots = scan_roots();
    if roots
        .iter()
        .any(|root| normalize_path(&root.path) == normalize_path(path))
    {
        return Err("不能操作扫描根目录".to_string());
    }
    for root in &roots {
        let Ok(relative) = path.strip_prefix(&root.path) else {
            continue;
        };
        let depth = relative.components().count();
        let allowed = match root.kind {
            RootKind::Install => depth == 1 || depth == 2,
            RootKind::Data => depth == 1,
        };
        if !allowed {
            return Err("目录层级超出允许范围".to_string());
        }
        for component in relative.components() {
            let name = component.as_os_str().to_string_lossy();
            if is_protected_name(&name) {
                return Err(format!("受保护的目录：{name}"));
            }
        }
        return Ok(());
    }
    Err("不在允许清理的安装或应用数据目录中".to_string())
}

#[cfg(windows)]
fn is_reparse(metadata: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    metadata.file_attributes() & 0x400 != 0
}

#[cfg(not(windows))]
fn is_reparse(_metadata: &fs::Metadata) -> bool {
    false
}

fn is_protected_name(name: &str) -> bool {
    let lower = name.trim().to_lowercase();
    lower.is_empty()
        || lower.starts_with('.')
        || lower.starts_with('$')
        || protected_names().contains(&lower.as_str())
}

fn name_tokens(name: &str) -> Vec<String> {
    name.to_lowercase()
        .split(|ch: char| !ch.is_alphanumeric())
        .filter(|token| token.len() >= 4)
        .map(str::to_string)
        .collect()
}

struct References {
    paths: Vec<String>,
    tokens: HashSet<String>,
    /// 应用名 / 发布者的紧凑形式（去符号转小写），用于保护 QQ 这类 2 字符短名目录。
    compact_names: HashSet<String>,
}

impl References {
    fn count(&self) -> u64 {
        self.paths.len() as u64
    }

    fn matches_path(&self, candidate: &Path) -> bool {
        let candidate = normalize_path(candidate);
        if candidate.is_empty() {
            return true;
        }
        let prefix = format!("{candidate}\\");
        self.paths
            .iter()
            .any(|reference| *reference == candidate || reference.starts_with(&prefix))
    }

    fn matches_name(&self, name: &str) -> bool {
        let tokens = name_tokens(name);
        if tokens.iter().any(|token| self.tokens.contains(token)) {
            return true;
        }
        let compact = compact_alnum(name);
        compact.chars().count() >= 2 && self.compact_names.contains(&compact)
    }
}

#[cfg(windows)]
struct FolderSeed {
    path: PathBuf,
    name: String,
    root: String,
    kind: &'static str,
    last_modified: u64,
    referenced: bool,
}

#[cfg(windows)]
fn scan_windows(ignored: &[String]) -> Result<CleanupScan, String> {
    let roots = scan_roots();
    if roots.is_empty() {
        return Err("没有找到可扫描的安装或应用数据目录".to_string());
    }
    let root_paths = roots
        .iter()
        .map(|root| root.path.to_string_lossy().to_string())
        .collect::<Vec<_>>();
    let Some(references) = collect_references(None) else {
        return Ok(CleanupScan {
            candidates: Vec::new(),
            references: 0,
            roots: root_paths,
            scanned_dirs: 0,
            suspects: 0,
            ignored_count: 0,
            total_bytes: 0,
            advanced_ok: false,
        });
    };

    let mut seeds = Vec::new();
    let mut scanned_dirs = 0u64;
    for root in &roots {
        for (path, name, metadata) in child_dirs(&root.path) {
            scanned_dirs += 1;
            if root.kind == RootKind::Data && name.eq_ignore_ascii_case("programs") {
                continue;
            }
            // 安装目录里常见的「厂商 / 产品」两层结构：
            // 厂商目录本身没有 exe 时，展开到产品级，避免整包只显示成厂商文件夹。
            if root.kind == RootKind::Install && root.depth > 1 && is_vendor_container(&path) {
                for (child_path, child_name, child_metadata) in child_dirs(&path) {
                    scanned_dirs += 1;
                    seeds.push(make_seed(
                        root,
                        child_path,
                        child_name,
                        &child_metadata,
                        &references,
                    ));
                }
                continue;
            }
            seeds.push(make_seed(root, path, name, &metadata, &references));
        }
    }

    let paths: Vec<PathBuf> = seeds.iter().map(|seed| seed.path.clone()).collect();
    let stats = stats_parallel(&paths);
    let mut candidates = Vec::with_capacity(seeds.len());
    for (seed, (size_bytes, files)) in seeds.into_iter().zip(stats) {
        let key = normalize_path(&seed.path);
        let ignored_flag = ignored.iter().any(|item| *item == key);
        candidates.push(CleanupCandidate {
            id: stable_id(&seed.path),
            name: seed.name,
            path: seed.path.to_string_lossy().to_string(),
            root: seed.root,
            kind: seed.kind.to_string(),
            size_bytes,
            files,
            last_modified: seed.last_modified,
            referenced: seed.referenced,
            ignored: ignored_flag,
        });
    }

    candidates.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    candidates.truncate(MAX_CANDIDATES);
    let total_bytes = candidates.iter().map(|item| item.size_bytes).sum();
    let suspects = candidates
        .iter()
        .filter(|item| !item.referenced && !item.ignored)
        .count() as u64;
    let ignored_count = candidates.iter().filter(|item| item.ignored).count() as u64;

    Ok(CleanupScan {
        candidates,
        references: references.count(),
        roots: root_paths,
        scanned_dirs,
        suspects,
        ignored_count,
        total_bytes,
        advanced_ok: true,
    })
}

#[cfg(windows)]
fn child_dirs(dir: &Path) -> Vec<(PathBuf, String, fs::Metadata)> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let metadata = fs::symlink_metadata(&path).ok()?;
            if !metadata.file_type().is_dir()
                || metadata.file_type().is_symlink()
                || is_reparse(&metadata)
            {
                return None;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if is_protected_name(&name) {
                return None;
            }
            Some((path, name, metadata))
        })
        .collect()
}

#[cfg(windows)]
fn is_vendor_container(path: &Path) -> bool {
    let Ok(entries) = fs::read_dir(path) else {
        return false;
    };
    let mut has_child_dir = false;
    for entry in entries.flatten() {
        let child = entry.path();
        if child.is_dir() {
            has_child_dir = true;
            continue;
        }
        let extension = child
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default();
        if extension.eq_ignore_ascii_case("exe") {
            return false;
        }
    }
    has_child_dir
}

#[cfg(windows)]
fn make_seed(
    root: &ScanRoot,
    path: PathBuf,
    name: String,
    metadata: &fs::Metadata,
    references: &References,
) -> FolderSeed {
    let last_modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0);
    let referenced = references.matches_path(&path) || references.matches_name(&name);
    FolderSeed {
        path,
        name,
        root: root.label.clone(),
        kind: match root.kind {
            RootKind::Install => "install",
            RootKind::Data => "data",
        },
        last_modified,
        referenced,
    }
}

#[cfg(windows)]
fn stats_parallel(paths: &[PathBuf]) -> Vec<(u64, u64)> {
    if paths.is_empty() {
        return Vec::new();
    }
    let workers = paths.len().min(STATS_THREADS).max(1);
    let chunk_size = paths.len().div_ceil(workers);
    std::thread::scope(|scope| {
        let mut handles = Vec::with_capacity(workers);
        for chunk in paths.chunks(chunk_size) {
            handles.push(scope.spawn(move || {
                chunk.iter().map(|path| dir_stats(path)).collect::<Vec<_>>()
            }));
        }
        let mut stats = Vec::with_capacity(paths.len());
        for handle in handles {
            if let Ok(part) = handle.join() {
                stats.extend(part);
            }
        }
        stats
    })
}

/// 用 Windows Restart Manager 找出正占用这些路径的进程。
/// 只登记绝对路径；任何一步失败都退化为空列表，检测本身不影响删除。
#[cfg(windows)]
pub(crate) fn file_locks(paths: &[PathBuf]) -> Vec<LockedProcess> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{ERROR_MORE_DATA, ERROR_SUCCESS};
    use windows::Win32::System::RestartManager::{
        RmEndSession, RmGetList, RmRegisterResources, RmStartSession, RM_PROCESS_INFO,
        CCH_RM_MAX_APP_NAME, CCH_RM_SESSION_KEY,
    };

    /// 单次登记的资源数量上限，避免一次传入过多路径拖慢检测。
    const REGISTER_BATCH: usize = 64;

    let wide: Vec<Vec<u16>> = paths
        .iter()
        .filter(|path| path.is_absolute())
        .map(|path| {
            path.as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect()
        })
        .collect();
    if wide.is_empty() {
        return Vec::new();
    }

    unsafe {
        let mut session = 0u32;
        // 会话密钥是定长缓冲区，必须提供 CCH_RM_SESSION_KEY + 1 个 u16。
        let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
        if RmStartSession(&mut session, 0, PWSTR(key.as_mut_ptr())) != ERROR_SUCCESS {
            return Vec::new();
        }

        let pointers: Vec<PCWSTR> = wide.iter().map(|path| PCWSTR(path.as_ptr())).collect();
        let mut registered = true;
        for chunk in pointers.chunks(REGISTER_BATCH) {
            if RmRegisterResources(session, Some(chunk), None, None) != ERROR_SUCCESS {
                registered = false;
                break;
            }
        }

        let mut infos: Vec<RM_PROCESS_INFO> = Vec::new();
        let mut returned = 0u32;
        if registered {
            let mut needed = 0u32;
            let mut reasons = 0u32;
            let mut status = RmGetList(session, &mut needed, &mut returned, None, &mut reasons);
            // 两次调用之间进程数可能变化，ERROR_MORE_DATA 时按最新所需长度重试。
            for _ in 0..4 {
                if status != ERROR_MORE_DATA {
                    break;
                }
                returned = needed;
                infos = vec![RM_PROCESS_INFO::default(); returned as usize];
                status = RmGetList(
                    session,
                    &mut needed,
                    &mut returned,
                    Some(infos.as_mut_ptr()),
                    &mut reasons,
                );
            }
            if status != ERROR_SUCCESS {
                infos.clear();
            } else {
                let count = (returned as usize).min(infos.len());
                infos.truncate(count);
            }
        }
        let _ = RmEndSession(session);

        collect_locks(
            infos
                .iter()
                .map(|info| {
                    let pid = info.Process.dwProcessId;
                    let mut name = process_name(pid);
                    if name.is_empty() {
                        // strAppName 是定长数组，必须按 CCH_RM_MAX_APP_NAME 截断。
                        name = wide_text(&info.strAppName, CCH_RM_MAX_APP_NAME as usize);
                    }
                    (pid, name)
                })
                .collect(),
        )
    }
}

#[cfg(not(windows))]
pub(crate) fn file_locks(_paths: &[PathBuf]) -> Vec<LockedProcess> {
    Vec::new()
}

/// 同一进程可能被多个路径重复登记，按 pid 去重并丢弃无效 pid。
#[cfg(any(windows, test))]
fn collect_locks(items: Vec<(u32, String)>) -> Vec<LockedProcess> {
    let mut seen = HashSet::new();
    items
        .into_iter()
        .filter(|(pid, _)| *pid != 0 && seen.insert(*pid))
        .map(|(pid, name)| LockedProcess { pid, name })
        .collect()
}

/// 定长宽字符数组中取以 NUL 结尾的文本，最多读 max 个字符。
#[cfg(windows)]
fn wide_text(buffer: &[u16], max: usize) -> String {
    let end = buffer
        .iter()
        .take(max)
        .position(|ch| *ch == 0)
        .unwrap_or(max.min(buffer.len()));
    String::from_utf16_lossy(&buffer[..end])
}

/// 取进程可执行文件名；权限不足或进程已退出时返回空串，不报错。
#[cfg(windows)]
fn process_name(pid: u32) -> String {
    use std::os::windows::ffi::OsStringExt;
    use windows::core::PWSTR;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };

    let Ok(handle) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }) else {
        return String::new();
    };
    let mut buffer = vec![0u16; 1024];
    let mut size = buffer.len() as u32;
    let result = unsafe {
        QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut size)
    };
    let _ = unsafe { CloseHandle(handle) };
    if result.is_err() || size == 0 {
        return String::new();
    }
    let path = std::ffi::OsString::from_wide(&buffer[..size as usize]);
    PathBuf::from(path)
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default()
}

#[cfg(windows)]
fn delete_windows(
    base: &Path,
    paths: Vec<String>,
    recycle: bool,
) -> Result<CleanupDeleteReport, String> {
    if paths.is_empty() {
        return Err("没有选择要删除的文件夹".to_string());
    }
    let Some(references) = collect_references(None) else {
        return Err("无法确认文件夹是否仍被应用引用，已取消删除".to_string());
    };

    let mut report = CleanupDeleteReport {
        freed_bytes: 0,
        files: 0,
        deleted: Vec::new(),
        recycled: false,
        pending_reboot: Vec::new(),
        errors: Vec::new(),
        locked: Vec::new(),
    };
    let mut seen = HashSet::new();
    let mut requested: Vec<PathBuf> = Vec::new();
    for raw in paths {
        if !seen.insert(raw.clone()) {
            continue;
        }
        let path = PathBuf::from(&raw);
        requested.push(path.clone());
        if let Err(reason) = validate_scope(&path) {
            report.errors.push(format!("{raw}：{reason}"));
            continue;
        }
        let metadata = match fs::symlink_metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) => {
                report.errors.push(format!("{raw}：{error}"));
                continue;
            }
        };
        if !metadata.file_type().is_dir()
            || metadata.file_type().is_symlink()
            || is_reparse(&metadata)
        {
            report.errors.push(format!("{raw}：不是普通文件夹"));
            continue;
        }
        let name = path
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_default();
        if is_protected_name(&name) || references.matches_path(&path) || references.matches_name(&name) {
            report.errors.push(format!("{raw}：仍被已安装应用、快捷方式或进程引用"));
            continue;
        }
        let (size_bytes, files) = dir_stats(&path);
        if recycle {
            match recycle_path(&path) {
                Ok(()) => {
                    report.recycled = true;
                    report.freed_bytes += size_bytes;
                    report.files += files;
                    report.deleted.push(raw);
                }
                Err(error) => report.errors.push(format!("{raw}：{error}")),
            }
            continue;
        }
        // 强删：能删的立刻删；被占用的安排重启删除；失败的原因如实收集。
        let result = crate::force_delete::delete_tree_forced(&path);
        report.freed_bytes += result.freed_bytes;
        report.files += result.files;
        if result.errors.is_empty() {
            if result.pending > 0 {
                report.pending_reboot.push(raw);
            } else {
                report.deleted.push(raw);
            }
        } else {
            report.errors.extend(
                result
                    .errors
                    .iter()
                    .map(|reason| format!("{raw}：{reason}")),
            );
            if result.pending > 0 {
                report.pending_reboot.push(raw);
            }
        }
    }
    if !report.deleted.is_empty() {
        // 已删除的目录从忽略名单移除，避免名单无限增长。
        let removed: HashSet<String> = report
            .deleted
            .iter()
            .map(|raw| normalize_path(Path::new(raw)))
            .collect();
        let list = load_ignored(base);
        let next: Vec<String> = list
            .iter()
            .filter(|item| !removed.contains(*item))
            .cloned()
            .collect();
        if next.len() != list.len() {
            let _ = save_ignored(base, &next);
        }
    }
    // 删除失败时顺带定位占用者，前端一次调用即可提示用户关掉哪个进程。
    if !report.errors.is_empty() {
        let remaining: Vec<PathBuf> = requested.into_iter().filter(|path| path.exists()).collect();
        report.locked = file_locks(&remaining);
    }
    if report.deleted.is_empty() && !report.errors.is_empty() {
        let mut message = report.errors.join("；");
        if !report.locked.is_empty() {
            let names = report
                .locked
                .iter()
                .map(|item| {
                    if item.name.is_empty() {
                        format!("PID {}", item.pid)
                    } else {
                        format!("{}（PID {}）", item.name, item.pid)
                    }
                })
                .collect::<Vec<_>>()
                .join("、");
            message.push_str("；占用进程：");
            message.push_str(&names);
        }
        return Err(message);
    }
    Ok(report)
}

#[cfg(windows)]
fn recycle_path(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{BOOL, HWND};
    use windows::Win32::UI::Shell::{
        SHFileOperationW, SHFILEOPSTRUCTW, FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION,
        FOF_NOERRORUI, FOF_SILENT,
    };

    let mut from: Vec<u16> = path.as_os_str().encode_wide().collect();
    from.push(0);
    from.push(0);
    let mut operation = SHFILEOPSTRUCTW {
        hwnd: HWND(std::ptr::null_mut()),
        wFunc: FO_DELETE,
        pFrom: PCWSTR(from.as_ptr()),
        pTo: PCWSTR::null(),
        fFlags: (FOF_ALLOWUNDO.0 | FOF_NOCONFIRMATION.0 | FOF_NOERRORUI.0 | FOF_SILENT.0) as u16,
        fAnyOperationsAborted: BOOL(0),
        hNameMappings: std::ptr::null_mut(),
        lpszProgressTitle: PCWSTR::null(),
    };
    let code = unsafe { SHFileOperationW(&mut operation) };
    if operation.fAnyOperationsAborted.as_bool() {
        return Err("移入回收站被中止".to_string());
    }
    if code != 0 {
        return Err(format!("移入回收站失败（代码 {code}）"));
    }
    Ok(())
}

fn dir_stats(root: &Path) -> (u64, u64) {
    let mut size = 0u64;
    let mut files = 0u64;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let metadata = match fs::symlink_metadata(&path) {
                Ok(metadata) => metadata,
                Err(_) => continue,
            };
            if metadata.file_type().is_symlink() || is_reparse(&metadata) {
                continue;
            }
            if metadata.is_dir() {
                stack.push(path);
            } else if metadata.is_file() {
                size = size.saturating_add(metadata.len());
                files += 1;
            }
        }
    }
    (size, files)
}

#[cfg(windows)]
fn collect_references(exclude: Option<&str>) -> Option<References> {
    let mut paths: HashSet<String> = HashSet::new();
    let mut tokens: HashSet<String> = HashSet::new();
    let mut compact_names: HashSet<String> = HashSet::new();

    for entry in registry_entries() {
        if exclude == Some(entry.id.as_str()) {
            continue;
        }
        tokens.extend(name_tokens(&entry.name));
        let compact = compact_alnum(&entry.name);
        if compact.chars().count() >= 2 {
            compact_names.insert(compact);
        }
        if let Some(publisher) = &entry.publisher {
            tokens.extend(name_tokens(publisher));
            let compact = compact_alnum(publisher);
            if compact.chars().count() >= 2 {
                compact_names.insert(compact);
            }
        }
        for value in [
            entry.install_location.as_deref(),
            entry.display_icon.as_deref(),
            entry.uninstall.as_deref(),
            entry.quiet_uninstall.as_deref(),
        ]
        .into_iter()
        .flatten()
        {
            if let Some(path) = extract_path(value) {
                paths.insert(normalize_path(&path));
            }
        }
    }

    let (shortcut_targets, process_paths, both_ok) = probe_running_paths()?;
    if !both_ok {
        return None;
    }
    for value in shortcut_targets.into_iter().chain(process_paths) {
        if let Some(path) = extract_path(&value) {
            paths.insert(normalize_path(&path));
        }
    }
    // 卸载后遗留的失效快捷方式不应继续保护目录，只保留仍存在的目标。
    paths.retain(|path| Path::new(path).exists());

    Some(References {
        paths: paths.into_iter().collect(),
        tokens,
        compact_names,
    })
}

#[cfg(windows)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Hive {
    Current,
    Machine,
}

#[cfg(windows)]
impl Hive {
    fn root(self) -> winreg::HKEY {
        match self {
            Hive::Current => winreg::enums::HKEY_CURRENT_USER,
            Hive::Machine => winreg::enums::HKEY_LOCAL_MACHINE,
        }
    }

    fn label(self) -> &'static str {
        match self {
            Hive::Current => "当前用户",
            Hive::Machine => "所有用户",
        }
    }

    fn path(self) -> &'static str {
        match self {
            Hive::Current => "HKEY_CURRENT_USER",
            Hive::Machine => "HKEY_LOCAL_MACHINE",
        }
    }
}

#[cfg(windows)]
#[derive(Clone)]
struct UninstallEntry {
    id: String,
    hive: Hive,
    flags: u32,
    key_name: String,
    name: String,
    publisher: Option<String>,
    version: Option<String>,
    install_location: Option<String>,
    display_icon: Option<String>,
    uninstall: Option<String>,
    quiet_uninstall: Option<String>,
    estimated_kb: Option<u32>,
    install_date: Option<String>,
}

#[cfg(windows)]
const UNINSTALL_PATH: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall";

/// 卸载登记短缓存：打开已安装应用列表、展开详情、实测占用与扫描注册表残留
/// 会连续读取同一份注册表；3 秒内复用，删除卸载项或清理残留后立即失效。
#[cfg(windows)]
const REGISTRY_CACHE_TTL: Duration = Duration::from_secs(3);

#[cfg(windows)]
static REGISTRY_CACHE: std::sync::Mutex<Option<(Instant, Vec<UninstallEntry>)>> =
    std::sync::Mutex::new(None);

#[cfg(windows)]
fn invalidate_registry_cache() {
    if let Ok(mut cache) = REGISTRY_CACHE.lock() {
        *cache = None;
    }
}

/// 合并 64/32 位视图，读一次注册表供列表、引用保护与卸载共用（3 秒内复用）。
#[cfg(windows)]
fn registry_entries() -> Vec<UninstallEntry> {
    if let Ok(cache) = REGISTRY_CACHE.lock() {
        if let Some((at, entries)) = cache.as_ref() {
            if at.elapsed() < REGISTRY_CACHE_TTL {
                return entries.clone();
            }
        }
    }
    let entries = registry_entries_uncached();
    if let Ok(mut cache) = REGISTRY_CACHE.lock() {
        *cache = Some((Instant::now(), entries.clone()));
    }
    entries
}

#[cfg(windows)]
fn registry_entries_uncached() -> Vec<UninstallEntry> {
    use winreg::enums::{KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY};
    use winreg::RegKey;

    let sources = [
        (Hive::Current, KEY_READ | KEY_WOW64_64KEY),
        (Hive::Current, KEY_READ | KEY_WOW64_32KEY),
        (Hive::Machine, KEY_READ | KEY_WOW64_64KEY),
        (Hive::Machine, KEY_READ | KEY_WOW64_32KEY),
    ];
    let mut entries = Vec::new();
    let mut seen = HashSet::new();
    for (hive, flags) in sources {
        let Ok(root) = RegKey::predef(hive.root()).open_subkey_with_flags(UNINSTALL_PATH, flags)
        else {
            continue;
        };
        for key_name in root.enum_keys().flatten() {
            let Ok(key) = root.open_subkey_with_flags(&key_name, flags) else {
                continue;
            };
            let name = key
                .get_value::<String, _>("DisplayName")
                .ok()
                .map(|value| value.trim().to_string())
                .unwrap_or_default();
            if name.is_empty() || is_update_name(&name) || is_hidden_entry(&key) {
                continue;
            }
            let uninstall = read_string(&key, "UninstallString");
            if uninstall.is_none()
                && key
                    .get_value::<String, _>("InstallLocation")
                    .map(|value| value.trim().is_empty())
                    .unwrap_or(true)
                && key.get_value::<String, _>("DisplayIcon").is_err()
            {
                continue;
            }
            let id = stable_app_id(&key_name);
            if !seen.insert(id.clone()) {
                continue;
            }
            entries.push(UninstallEntry {
                id,
                hive,
                flags,
                key_name,
                name,
                publisher: read_string(&key, "Publisher"),
                version: read_string(&key, "DisplayVersion"),
                install_location: read_string(&key, "InstallLocation"),
                display_icon: read_string(&key, "DisplayIcon"),
                uninstall,
                quiet_uninstall: read_string(&key, "QuietUninstallString"),
                estimated_kb: key.get_value::<u32, _>("EstimatedSize").ok(),
                install_date: read_string(&key, "InstallDate"),
            });
        }
    }
    entries
}

#[cfg(windows)]
fn read_string(key: &winreg::RegKey, name: &str) -> Option<String> {
    key.get_value::<String, _>(name)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

#[cfg(windows)]
fn is_hidden_entry(key: &winreg::RegKey) -> bool {
    if key
        .get_value::<u32, _>("SystemComponent")
        .map(|value| value == 1)
        .unwrap_or(false)
    {
        return true;
    }
    if key
        .get_value::<u32, _>("NoRemove")
        .map(|value| value == 1)
        .unwrap_or(false)
    {
        return true;
    }
    if key
        .get_value::<String, _>("ParentKeyName")
        .map(|value| !value.trim().is_empty())
        .unwrap_or(false)
    {
        return true;
    }
    key.get_value::<String, _>("ReleaseType")
        .map(|value| {
            let lower = value.to_lowercase();
            lower.contains("update") || lower.contains("hotfix")
        })
        .unwrap_or(false)
}

#[cfg(windows)]
fn is_update_name(name: &str) -> bool {
    let lower = name.trim().to_lowercase();
    if lower.starts_with("update for")
        || lower.starts_with("hotfix for")
        || lower.starts_with("security update for")
    {
        return true;
    }
    match lower.strip_prefix("kb") {
        Some(rest) if !rest.is_empty() => rest
            .chars()
            .all(|ch| ch.is_ascii_digit() || ch == ' ' || ch == '(' || ch == ')'),
        _ => false,
    }
}

#[cfg(windows)]
fn stable_app_id(key_name: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in key_name.to_lowercase().bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("cleanup-app-{hash:016x}")
}

#[cfg(windows)]
fn app_from_entry(entry: &UninstallEntry) -> CleanupApp {
    let install_location = entry
        .install_location
        .as_deref()
        .and_then(clean_dir)
        .map(|path| path.to_string_lossy().to_string())
        .or_else(|| {
            entry
                .display_icon
                .as_deref()
                .and_then(extract_path)
                .and_then(|exe| exe.parent().map(|parent| parent.to_string_lossy().to_string()))
        });
    let install_missing = install_location
        .as_deref()
        .map(|path| !Path::new(path).is_dir())
        .unwrap_or(false);
    CleanupApp {
        id: entry.id.clone(),
        name: entry.name.clone(),
        publisher: entry.publisher.clone(),
        version: entry.version.clone(),
        install_location,
        size_bytes: entry.estimated_kb.map(|kb| u64::from(kb) * 1024).unwrap_or(0),
        scope: entry.hive.label().to_string(),
        icon_path: entry
            .display_icon
            .as_deref()
            .and_then(extract_path)
            .map(|path| path.to_string_lossy().to_string()),
        quiet: entry.quiet_uninstall.is_some(),
        uninstallable: true,
        install_date: entry.install_date.clone(),
        install_missing,
        running_processes: 0,
    }
}

#[cfg(windows)]
fn list_windows() -> Vec<CleanupApp> {
    let mut apps: Vec<CleanupApp> = registry_entries()
        .iter()
        .filter(|entry| entry.uninstall.is_some())
        .map(app_from_entry)
        .collect();
    apps.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    apps
}

/// 为应用列表补充运行中进程数：匹配图标可执行文件精确路径，或位于安装目录下的进程。
/// 安装根目录本身（如 Program Files）不会被当作匹配前缀，避免把所有程序都算成运行中。
pub fn annotate_running(apps: &mut [CleanupApp]) {
    #[cfg(windows)]
    {
        let process_paths: Vec<String> = crate::processes::list_processes()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|item| item.path)
            .map(|path| normalize_path(Path::new(&path)))
            .collect();
        let root_keys: Vec<String> = install_roots()
            .into_iter()
            .map(|(_, root)| normalize_path(&root))
            .collect();
        for app in apps {
            app.running_processes = count_running_processes(app, &process_paths, &root_keys);
        }
    }
    #[cfg(not(windows))]
    {
        for app in apps {
            app.running_processes = 0;
        }
    }
}

#[cfg(any(windows, test))]
fn count_running_processes(
    app: &CleanupApp,
    process_paths: &[String],
    install_root_keys: &[String],
) -> u32 {
    let exe = app
        .icon_path
        .as_deref()
        .map(|path| normalize_path(Path::new(path)))
        .filter(|path| path.ends_with(".exe"));
    let dir = app
        .install_location
        .as_deref()
        .map(|path| normalize_path(Path::new(path)))
        .filter(|path| !path.is_empty() && path != "/");
    let safe_prefix = dir
        .filter(|dir| {
            let dir = dir.as_str();
            dir.len() > 3
                && !install_root_keys
                    .iter()
                    .any(|root| root == dir || root.starts_with(&format!("{dir}\\")))
        })
        .map(|dir| format!("{dir}\\"));
    if exe.is_none() && safe_prefix.is_none() {
        return 0;
    }
    process_paths
        .iter()
        .filter(|path| {
            exe.as_deref().map(|exe| path.as_str() == exe).unwrap_or(false)
                || safe_prefix
                    .as_deref()
                    .map(|prefix| path.starts_with(prefix))
                    .unwrap_or(false)
        })
        .count() as u32
}

/// 常见目录 / 通用词不参与数据目录匹配，避免把公共目录算到某个应用头上。
#[cfg(any(windows, test))]
const DATA_HINT_STOPWORDS: &[&str] = &[
    "program", "programs", "data", "app", "apps", "common", "commonfiles", "bin",
    "x64", "x86", "system", "system32", "windows", "microsoft", "client", "desktop",
    "application", "applicationdata",
];

/// 数据目录匹配的最低得分；低权重的发布者子串命中会被过滤，避免误关联公共目录。
#[cfg(any(windows, test))]
const MIN_DATA_MATCH_SCORE: u32 = 20;

/// 一条数据目录匹配线索：`text` 为紧凑字母数字形式，`weight` 表示线索可信度。
/// 应用名 / 可执行文件名权重最高，安装路径父目录次之，发布者权重最低（同一厂商共享）。
#[cfg(any(windows, test))]
#[derive(Debug, Clone, PartialEq, Eq)]
struct DataHint {
    text: String,
    weight: u32,
}

fn compact_alnum(value: &str) -> String {
    value
        .chars()
        .filter(|ch| ch.is_alphanumeric())
        .flat_map(|ch| ch.to_lowercase())
        .collect()
}

#[cfg(any(windows, test))]
fn push_data_hint(hints: &mut Vec<DataHint>, value: &str, weight: u32) {
    let compact = compact_alnum(value);
    if compact.chars().count() < 2 || DATA_HINT_STOPWORDS.contains(&compact.as_str()) {
        return;
    }
    if let Some(existing) = hints.iter_mut().find(|hint| hint.text == compact) {
        existing.weight = existing.weight.max(weight);
    } else {
        hints.push(DataHint {
            text: compact,
            weight,
        });
    }
}

/// 生成带权重的数据目录匹配线索：
/// - 应用名紧凑形式权重最高（微信 / QQ / Chrome）；
/// - 名称分词（>=4 字节）次之；
/// - 图标、卸载命令与安装目录中的可执行文件名 / 父目录名再次之；
/// - 发布者与发布者分词权重最低，只在没有更具体线索时兜底。
#[cfg(any(windows, test))]
fn data_dir_hints(name: &str, publisher: Option<&str>, paths: &[String]) -> Vec<DataHint> {
    let mut hints: Vec<DataHint> = Vec::new();
    push_data_hint(&mut hints, name, 100);
    for token in name_tokens(name) {
        push_data_hint(&mut hints, &token, 78);
    }
    if let Some(publisher) = publisher {
        push_data_hint(&mut hints, publisher, 52);
        for token in name_tokens(publisher) {
            push_data_hint(&mut hints, &token, 34);
        }
    }
    for raw in paths {
        let trimmed = raw.trim().trim_matches('"');
        if trimmed.is_empty() {
            continue;
        }
        let path = Path::new(trimmed);
        if let Some(stem) = path.file_stem().and_then(|value| value.to_str()) {
            push_data_hint(&mut hints, stem, 96);
        }
        if let Some(parent) = path
            .parent()
            .and_then(|value| value.file_name())
            .and_then(|value| value.to_str())
        {
            push_data_hint(&mut hints, parent, 84);
        }
        if let Some(last) = path.file_name().and_then(|value| value.to_str()) {
            push_data_hint(&mut hints, last, 46);
        }
    }
    hints.sort_by(|left, right| {
        right
            .weight
            .cmp(&left.weight)
            .then_with(|| left.text.cmp(&right.text))
    });
    hints
}

/// 单个目录名与线索的匹配得分（0 表示不匹配）：
/// 精确 > 目录以线索开头 > 线索以较长目录名开头 > 包含。
/// 两个字符以内的线索只接受精确匹配，避免 qq 命中 QQPinyin / QQMusic 这类误关联；
/// 最终得分再乘以线索权重做排序。
#[cfg(any(windows, test))]
fn data_dir_match_score(dir_compact: &str, hint: &DataHint) -> u32 {
    if dir_compact.is_empty() || hint.text.is_empty() {
        return 0;
    }
    let hint_chars = hint.text.chars().count();
    let base = if dir_compact == hint.text {
        100
    } else if hint_chars <= 2 {
        0
    } else if dir_compact.starts_with(&hint.text) {
        82
    } else if hint.text.starts_with(dir_compact)
        && dir_compact.chars().count() >= 4
    {
        64
    } else if dir_compact.contains(&hint.text) {
        55
    } else {
        0
    };
    if base == 0 {
        0
    } else {
        (base * hint.weight + 50) / 100
    }
}

/// 三个应用数据根目录的一级子目录（附带紧凑目录名），一次构建供批量匹配复用。
#[cfg(windows)]
fn data_root_dirs() -> Vec<Vec<(PathBuf, String)>> {
    let mut roots: Vec<Vec<(PathBuf, String)>> = Vec::new();
    for variable in ["LOCALAPPDATA", "APPDATA", "ProgramData"] {
        let Some(root) = std::env::var_os(variable).map(PathBuf::from) else {
            continue;
        };
        if !root.is_dir() {
            continue;
        }
        let dirs = child_dirs(&root)
            .into_iter()
            .filter(|(_, name, _)| !name.eq_ignore_ascii_case("programs"))
            .map(|(path, name, _)| (path, compact_alnum(&name)))
            .collect::<Vec<_>>();
        roots.push(dirs);
    }
    roots
}

/// 在已构建的根目录缓存中匹配应用数据目录，按匹配得分从高到低返回。
#[cfg(any(windows, test))]
fn match_data_dirs_in_roots(
    roots: &[Vec<(PathBuf, String)>],
    hints: &[DataHint],
) -> Vec<PathBuf> {
    if hints.is_empty() {
        return Vec::new();
    }
    let mut scored: Vec<(PathBuf, u32)> = Vec::new();
    for root in roots {
        for (path, compact) in root {
            if compact.is_empty() {
                continue;
            }
            let score = hints
                .iter()
                .map(|hint| data_dir_match_score(compact, hint))
                .max()
                .unwrap_or(0);
            if score < MIN_DATA_MATCH_SCORE {
                continue;
            }
            if let Some(existing) = scored.iter_mut().find(|(existing, _)| existing == path) {
                existing.1 = existing.1.max(score);
            } else {
                scored.push((path.clone(), score));
            }
        }
    }
    scored.sort_by(|left, right| {
        right
            .1
            .cmp(&left.1)
            .then_with(|| left.0.cmp(&right.0))
    });
    scored
        .into_iter()
        .take(MAX_DATA_DIRS)
        .map(|(path, _)| path)
        .collect()
}

#[cfg(windows)]
fn matching_data_dirs_for(
    name: &str,
    publisher: Option<&str>,
    paths: &[String],
) -> Vec<AppDataDir> {
    let hints = data_dir_hints(name, publisher, paths);
    if hints.is_empty() {
        return Vec::new();
    }
    let roots = data_root_dirs();
    let found = match_data_dirs_in_roots(&roots, &hints);
    if found.is_empty() {
        return Vec::new();
    }
    let stats = stats_parallel(&found);
    let mut dirs: Vec<AppDataDir> = found
        .into_iter()
        .zip(stats)
        .map(|(path, (size_bytes, files))| AppDataDir {
            path: path.to_string_lossy().to_string(),
            size_bytes,
            files,
        })
        .collect();
    dirs.sort_by(|left, right| right.size_bytes.cmp(&left.size_bytes));
    dirs
}

#[cfg(windows)]
fn hint_paths_from_entry(entry: &UninstallEntry, app: &CleanupApp) -> Vec<String> {
    let mut paths = Vec::new();
    for value in [
        entry.display_icon.as_deref(),
        entry.uninstall.as_deref(),
        entry.quiet_uninstall.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        if let Some(path) = extract_path(value) {
            paths.push(path.to_string_lossy().to_string());
        }
    }
    if let Some(location) = app.install_location.as_deref() {
        paths.push(location.to_string());
    }
    paths
}

/// 遥测 / 目录统计共用的详情构建：并行统计安装目录与关联数据目录。
#[cfg(windows)]
fn build_app_detail(
    app: &CleanupApp,
    scope: &str,
    hints: Vec<String>,
    registry_key: String,
    uninstall_command: Option<String>,
    quiet_command: Option<String>,
    uninstallable: bool,
) -> AppDetail {
    let install_location = app.install_location.clone();
    let folder = install_location.as_deref().map(PathBuf::from);
    let ((folder_size, folder_files, folder_modified), data_dirs) = std::thread::scope(|scope_| {
        let folder_task = scope_.spawn(|| match folder.as_deref() {
            Some(path) if path.is_dir() => {
                let (size, files) = dir_stats(path);
                let modified = fs::symlink_metadata(path)
                    .ok()
                    .and_then(|meta| meta.modified().ok())
                    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|duration| duration.as_millis() as u64)
                    .unwrap_or(0);
                (size, files, modified)
            }
            _ => (0, 0, 0),
        });
        let data_task =
            scope_.spawn(|| matching_data_dirs_for(&app.name, app.publisher.as_deref(), &hints));
        (
            folder_task.join().unwrap_or((0, 0, 0)),
            data_task.join().unwrap_or_default(),
        )
    });
    AppDetail {
        id: app.id.clone(),
        name: app.name.clone(),
        publisher: app.publisher.clone(),
        version: app.version.clone(),
        scope: scope.to_string(),
        install_location,
        install_date: app.install_date.clone(),
        folder_size,
        folder_files,
        folder_modified,
        data_dirs,
        registry_key,
        uninstall_command,
        quiet_command,
        uninstallable,
    }
}

#[cfg(windows)]
fn detail_from_app(app: &CleanupApp) -> AppDetail {
    let mut hints = Vec::new();
    if let Some(icon) = app.icon_path.as_deref() {
        hints.push(icon.to_string());
    }
    if let Some(location) = app.install_location.as_deref() {
        hints.push(location.to_string());
    }
    let scope = if app.scope.trim().is_empty() {
        "便携版 / 未登记"
    } else {
        app.scope.as_str()
    };
    build_app_detail(app, scope, hints, String::new(), None, None, app.uninstallable)
}

#[cfg(windows)]
fn measure_windows(ids: &[String], extra: &[CleanupApp]) -> Result<Vec<AppMeasure>, String> {
    let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
    let mut apps = list_windows();
    for app in extra {
        if !ids.is_empty() && !wanted.contains(app.id.as_str()) {
            continue;
        }
        if !apps.iter().any(|existing| existing.id == app.id) {
            apps.push(app.clone());
        }
    }
    let selected: Vec<CleanupApp> = apps
        .into_iter()
        .filter(|app| ids.is_empty() || wanted.contains(app.id.as_str()))
        .collect();
    if selected.is_empty() {
        return Ok(Vec::new());
    }

    // 关联数据目录：先一次性列出三个根目录，再为每个应用匹配一次，最后统一并行统计。
    let data_roots = data_root_dirs();
    let mut per_app_data: Vec<Vec<PathBuf>> = Vec::with_capacity(selected.len());
    let mut unique_data: Vec<PathBuf> = Vec::new();
    for app in &selected {
        let mut paths = Vec::new();
        if let Some(icon) = app.icon_path.as_deref() {
            paths.push(icon.to_string());
        }
        if let Some(location) = app.install_location.as_deref() {
            paths.push(location.to_string());
        }
        let hints = data_dir_hints(&app.name, app.publisher.as_deref(), &paths);
        let matched = match_data_dirs_in_roots(&data_roots, &hints);
        for path in &matched {
            if !unique_data.iter().any(|existing| existing == path) {
                unique_data.push(path.clone());
            }
        }
        per_app_data.push(matched);
    }
    let data_stats = stats_parallel(&unique_data);
    let data_map: HashMap<PathBuf, (u64, u64)> =
        unique_data.into_iter().zip(data_stats).collect();

    let mut results: Vec<AppMeasure> = selected
        .iter()
        .map(|app| AppMeasure {
            id: app.id.clone(),
            size_bytes: 0,
            files: 0,
            data_bytes: 0,
            data_files: 0,
        })
        .collect();
    let mut install_targets: Vec<(usize, PathBuf)> = Vec::new();
    for (index, app) in selected.iter().enumerate() {
        if let Some(location) = app.install_location.as_deref() {
            let path = PathBuf::from(location);
            if path.is_dir() {
                install_targets.push((index, path));
            }
        }
        let mut data_bytes = 0u64;
        let mut data_files = 0u64;
        for path in &per_app_data[index] {
            if let Some((bytes, files)) = data_map.get(path) {
                data_bytes = data_bytes.saturating_add(*bytes);
                data_files = data_files.saturating_add(*files);
            }
        }
        results[index].data_bytes = data_bytes;
        results[index].data_files = data_files;
    }
    let install_paths: Vec<PathBuf> = install_targets.iter().map(|(_, path)| path.clone()).collect();
    let install_stats = stats_parallel(&install_paths);
    for ((index, _), (size_bytes, files)) in install_targets.into_iter().zip(install_stats) {
        results[index].size_bytes = size_bytes;
        results[index].files = files;
    }
    Ok(results)
}

#[cfg(windows)]
fn detail_windows(id: &str) -> Result<AppDetail, String> {
    let entry = registry_entries()
        .into_iter()
        .find(|entry| entry.id == id)
        .ok_or_else(|| "应用不存在或已经被卸载".to_string())?;
    let app = app_from_entry(&entry);
    let hints = hint_paths_from_entry(&entry, &app);
    let registry_key = format!(
        "{}\\{}\\{}",
        entry.hive.path(),
        UNINSTALL_PATH,
        entry.key_name
    );
    Ok(build_app_detail(
        &app,
        entry.hive.label(),
        hints,
        registry_key,
        entry.uninstall.clone(),
        entry.quiet_uninstall.clone(),
        entry.uninstall.is_some(),
    ))
}


/// 卸载命令是否仍指向存在的程序；msiexec / rundll32 视为系统自带可用程序。
#[cfg(windows)]
fn command_alive(raw: &str) -> bool {
    let text = expand_env(raw.trim());
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for ch in text.chars() {
        match ch {
            '"' => quoted = !quoted,
            ' ' | '\t' if !quoted => {
                if !current.is_empty() {
                    parts.push(std::mem::take(&mut current));
                }
            }
            _ => current.push(ch),
        }
    }
    if !current.is_empty() {
        parts.push(current);
    }
    let Some(program) = parts.first() else {
        return false;
    };
    let name = Path::new(program)
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_lowercase();
    if matches!(name.as_str(), "msiexec.exe" | "rundll32.exe") {
        return true;
    }
    let path = PathBuf::from(program.trim_matches('"'));
    path.is_absolute() && path.is_file()
}

/// 根据登记项是否存在与对应文件是否存活，生成更具体的失效原因。
#[cfg(any(windows, test))]
fn orphan_reason_text(
    has_uninstall: bool,
    uninstall_alive: bool,
    has_location: bool,
    location_alive: bool,
    has_icon: bool,
    icon_alive: bool,
) -> Option<String> {
    if uninstall_alive || location_alive || icon_alive {
        return None;
    }
    let mut missing = Vec::new();
    if has_uninstall {
        missing.push("卸载程序");
    }
    if has_location {
        missing.push("安装目录");
    }
    if has_icon {
        missing.push("图标路径");
    }
    match missing.len() {
        0 => Some("没有可用的卸载登记信息".to_string()),
        1 => Some(format!("{}不存在", missing[0])),
        _ => Some(format!("{}均已不存在", missing.join("、"))),
    }
}

/// 判定一条卸载登记是否已经失效：卸载程序与安装目录（含图标路径）均不存在。
#[cfg(windows)]
fn orphan_reason(entry: &UninstallEntry) -> Option<String> {
    let has_uninstall = entry
        .uninstall
        .as_deref()
        .map(|value| !value.trim().is_empty())
        .unwrap_or(false);
    let uninstall_alive = entry
        .uninstall
        .as_deref()
        .map(command_alive)
        .unwrap_or(false);
    let has_location = entry
        .install_location
        .as_deref()
        .map(|value| !value.trim().is_empty())
        .unwrap_or(false);
    let location_alive = entry
        .install_location
        .as_deref()
        .and_then(clean_dir)
        .map(|path| path.exists())
        .unwrap_or(false);
    let has_icon = entry
        .display_icon
        .as_deref()
        .map(|value| !value.trim().is_empty())
        .unwrap_or(false);
    let icon_alive = entry
        .display_icon
        .as_deref()
        .and_then(extract_path)
        .map(|path| path.exists())
        .unwrap_or(false);
    orphan_reason_text(
        has_uninstall,
        uninstall_alive,
        has_location,
        location_alive,
        has_icon,
        icon_alive,
    )
}

#[cfg(windows)]
fn registry_orphans() -> Result<Vec<RegistryOrphan>, String> {
    let mut list: Vec<RegistryOrphan> = registry_entries()
        .into_iter()
        .filter_map(|entry| {
            let reason = orphan_reason(&entry)?;
            Some(RegistryOrphan {
                id: entry.id.clone(),
                name: entry.name.clone(),
                publisher: entry.publisher.clone(),
                version: entry.version.clone(),
                key_path: format!(
                    "{}\\{}\\{}",
                    entry.hive.path(),
                    UNINSTALL_PATH,
                    entry.key_name
                ),
                scope: entry.hive.label().to_string(),
                install_location: entry.install_location.clone(),
                reason,
            })
        })
        .collect();
    list.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(list)
}

#[cfg(windows)]
fn delete_registry_orphans(ids: Vec<String>) -> Result<RegistryDeleteReport, String> {
    if ids.is_empty() {
        return Err("没有选择要删除的注册表残留".to_string());
    }
    let entries = registry_entries();
    let mut report = RegistryDeleteReport {
        removed: Vec::new(),
        errors: Vec::new(),
    };
    let mut seen = HashSet::new();
    for id in ids {
        if !seen.insert(id.clone()) {
            continue;
        }
        let Some(entry) = entries.iter().find(|entry| entry.id == id) else {
            report.errors.push("注册表项不存在或已被清理".to_string());
            continue;
        };
        if orphan_reason(entry).is_none() {
            report
                .errors
                .push(format!("{}：重新检查后不再判定为残留，已跳过", entry.name));
            continue;
        }
        if delete_entry_key(entry) {
            report.removed.push(entry.name.clone());
        } else {
            report.errors.push(format!(
                "{}：无法删除注册表项（可能需要管理员权限）",
                entry.name
            ));
        }
    }
    invalidate_registry_cache();
    Ok(report)
}

#[cfg(windows)]
fn export_windows(
    base: &Path,
    measures: Option<HashMap<String, ExportMeasure>>,
) -> Result<String, String> {
    let mut apps = list_windows();
    annotate_running(&mut apps);
    let mut lines = Vec::with_capacity(apps.len() + 1);
    lines.push(
        "名称,发布者,版本,安装目录,占用字节,文件数,数据占用字节,数据文件数,总占用字节,范围,安装日期,可卸载,静默卸载,目录缺失,运行中进程"
            .to_string(),
    );
    for app in apps {
        let measure = measures.as_ref().and_then(|map| map.get(&app.id));
        let install_bytes = measure.map(|item| item.size_bytes).unwrap_or(app.size_bytes);
        let files = measure.map(|item| item.files).unwrap_or(0);
        let data_bytes = measure.map(|item| item.data_bytes).unwrap_or(0);
        let data_files = measure.map(|item| item.data_files).unwrap_or(0);
        let total_bytes = install_bytes.saturating_add(data_bytes);
        let fields = [
            app.name.clone(),
            app.publisher.unwrap_or_default(),
            app.version.unwrap_or_default(),
            app.install_location.unwrap_or_default(),
            install_bytes.to_string(),
            files.to_string(),
            data_bytes.to_string(),
            data_files.to_string(),
            total_bytes.to_string(),
            app.scope,
            app.install_date.unwrap_or_default(),
            if app.uninstallable { "是" } else { "否" }.to_string(),
            if app.quiet { "是" } else { "否" }.to_string(),
            if app.install_missing { "是" } else { "否" }.to_string(),
            app.running_processes.to_string(),
        ];
        lines.push(fields.iter().map(|field| csv_field(field)).collect::<Vec<_>>().join(","));
    }
    let content = format!("\u{feff}{}\r\n", lines.join("\r\n"));
    let desktop = std::env::var_os("USERPROFILE")
        .map(|path| PathBuf::from(path).join("Desktop"))
        .filter(|path| path.is_dir());
    let dir = desktop.unwrap_or_else(|| base.to_path_buf());
    let path = dir.join(format!("qidian-apps-{}.csv", crate::store::now_millis()));
    fs::write(&path, content).map_err(|error| format!("写入应用列表失败：{error}"))?;
    Ok(path.to_string_lossy().to_string())
}

#[cfg(windows)]
fn csv_field(value: &str) -> String {
    if value.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_string()
    }
}

#[cfg(windows)]
fn uninstall_windows(
    id: &str,
    remove_leftovers: bool,
    remove_data: bool,
) -> Result<UninstallReport, String> {
    let entry = registry_entries()
        .into_iter()
        .find(|entry| entry.id == id)
        .ok_or_else(|| "应用不存在或已经被卸载".to_string())?;
    // 关联数据目录始终预先匹配：即使用户这次没有勾选清理，也会在卸载后复检并报告残留。
    let data_targets: Vec<PathBuf> = {
        let app = app_from_entry(&entry);
        let paths = hint_paths_from_entry(&entry, &app);
        let hints = data_dir_hints(&app.name, app.publisher.as_deref(), &paths);
        match_data_dirs_in_roots(&data_root_dirs(), &hints)
    };
    let raw = entry
        .uninstall
        .clone()
        .ok_or_else(|| "该应用没有可用的卸载命令".to_string())?;
    let command = if remove_leftovers {
        entry.quiet_uninstall.clone().unwrap_or(raw)
    } else {
        raw
    };
    let (program, args) = build_command(&command, remove_leftovers)?;
    validate_program(&program)?;

    use std::os::windows::process::CommandExt;
    let mut process = Command::new(&program);
    process
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(0x0800_0000);
    let mut child = process
        .spawn()
        .map_err(|error| format!("无法启动卸载程序：{error}"))?;
    let deadline = Instant::now() + Duration::from_secs(UNINSTALL_TIMEOUT_SECS);
    let mut timed_out = false;
    let exit_code = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.code(),
            Ok(None) => {
                if Instant::now() >= deadline {
                    timed_out = true;
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            Err(_) => break None,
        }
    };

    let mut report = UninstallReport {
        app_name: entry.name.clone(),
        exit_code,
        timed_out,
        removed_dirs: Vec::new(),
        removed_data_dirs: Vec::new(),
        freed_bytes: 0,
        files: 0,
        registry_removed: false,
        recycled: false,
        locked: Vec::new(),
        remaining_dirs: Vec::new(),
        remaining_data_dirs: Vec::new(),
        leftover_bytes: 0,
        leftover_files: 0,
        registry_entry_remaining: false,
        removed_shortcuts: Vec::new(),
        remaining_shortcuts: Vec::new(),
        errors: Vec::new(),
    };
    let success = exit_code
        .map(|code| matches!(code, 0 | 1641 | 3010))
        .unwrap_or(false);
    if !success {
        report.errors.push(if timed_out {
            format!(
                "卸载程序超过 {} 分钟未结束，已终止；未删除任何文件夹",
                UNINSTALL_TIMEOUT_SECS / 60
            )
        } else {
            match exit_code {
                Some(code) => format!("卸载程序退出码 {code}，未删除任何文件夹"),
                None => "卸载程序未能正常结束，未删除任何文件夹".to_string(),
            }
        });
        return Ok(report);
    }
    // 等待卸载程序释放文件句柄，再核对引用并删除安装目录 / 关联数据目录。
    std::thread::sleep(Duration::from_millis(1200));
    let references = if remove_leftovers || remove_data {
        match collect_references(Some(&entry.id)) {
            Some(value) => Some(value),
            None => {
                report
                    .errors
                    .push("无法核对开始菜单与运行中进程引用，已跳过文件夹删除".to_string());
                None
            }
        }
    } else {
        None
    };
    if let Some(references) = references.as_ref() {
        if remove_leftovers {
            for raw_dir in leftover_dirs(&entry) {
                let path = Path::new(&raw_dir);
                // 卸载程序已经删掉目录时不必再报错。
                if !path.exists() {
                    continue;
                }
                match removable_dir(path, &entry, references) {
                    Ok(()) => {
                        let result = crate::force_delete::delete_tree_forced(path);
                        report.freed_bytes += result.freed_bytes;
                        report.files += result.files;
                        if result.errors.is_empty() {
                            report.removed_dirs.push(raw_dir);
                        } else {
                            report.errors.extend(
                                result
                                    .errors
                                    .iter()
                                    .map(|reason| format!("{raw_dir}：{reason}")),
                            );
                            if result.pending > 0 {
                                report.removed_dirs.push(format!("{raw_dir}（重启后删除）"));
                            }
                        }
                    }
                    Err(reason) => report.errors.push(format!("{raw_dir}：{reason}")),
                }
            }
        }
        if remove_data {
            for path in &data_targets {
                if !path.exists() {
                    continue;
                }
                let raw_dir = path.to_string_lossy().to_string();
                match removable_data_dir(path, references) {
                    Ok(()) => {
                        let result = crate::force_delete::delete_tree_forced(path);
                        report.freed_bytes += result.freed_bytes;
                        report.files += result.files;
                        if result.errors.is_empty() {
                            report.removed_data_dirs.push(raw_dir);
                        } else {
                            report.errors.extend(
                                result
                                    .errors
                                    .iter()
                                    .map(|reason| format!("{raw_dir}：{reason}")),
                            );
                            if result.pending > 0 {
                                report
                                    .removed_data_dirs
                                    .push(format!("{raw_dir}（重启后删除）"));
                            }
                        }
                    }
                    Err(reason) => report.errors.push(format!("{raw_dir}：{reason}")),
                }
            }
        }
    }

    // 卸载成功后自动清理卸载程序遗留的注册表登记；只有仍无法删除时才报告残留。
    let had_registry_entry = uninstall_entry_exists(&entry);
    if had_registry_entry {
        let _ = delete_entry_key(&entry);
        invalidate_registry_cache();
    }
    report.registry_entry_remaining = uninstall_entry_exists(&entry);
    report.registry_removed = !report.registry_entry_remaining;
    if report.registry_entry_remaining {
        report
            .errors
            .push("卸载后注册表登记项仍存在，可能需要管理员权限".to_string());
    }

    // 无论如何都立即复检：列出真正还留在磁盘上的安装目录、数据目录与失效快捷方式。
    let mut remaining_paths: Vec<PathBuf> = Vec::new();
    let mut seen_remaining = HashSet::new();
    for raw in leftover_dirs(&entry) {
        let path = PathBuf::from(&raw);
        if path.exists() {
            let key = normalize_path(&path);
            if seen_remaining.insert(key) {
                report.remaining_dirs.push(raw);
                remaining_paths.push(path);
            }
        }
    }
    for path in &data_targets {
        if path.exists() {
            let raw = path.to_string_lossy().to_string();
            let key = normalize_path(path);
            if seen_remaining.insert(key) {
                report.remaining_data_dirs.push(raw);
                remaining_paths.push(path.clone());
            }
        }
    }
    for path in &remaining_paths {
        let (bytes, files) = dir_stats(path);
        report.leftover_bytes = report.leftover_bytes.saturating_add(bytes);
        report.leftover_files = report.leftover_files.saturating_add(files);
    }
    let (removed_shortcuts, remaining_shortcuts, shortcut_errors) =
        cleanup_leftover_shortcuts(&entry, &report.remaining_dirs);
    report.removed_shortcuts = removed_shortcuts;
    report.remaining_shortcuts = remaining_shortcuts;
    report.errors.extend(shortcut_errors);

    // 卸载后仍有目录删不掉时，顺带定位占用进程，界面可直接提示用户结束。
    if !report.errors.is_empty() {
        let existing: Vec<PathBuf> = remaining_paths
            .into_iter()
            .filter(|path| path.exists())
            .collect();
        report.locked = file_locks(&existing);
    }
    Ok(report)
}

#[cfg(windows)]
fn build_command(raw: &str, silent: bool) -> Result<(PathBuf, Vec<String>), String> {
    let (program, mut args) = split_command_line(raw)?;
    if silent {
        let name = program
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_lowercase();
        if name == "msiexec.exe" {
            for arg in &mut args {
                if arg
                    .get(..2)
                    .map(|prefix| prefix.eq_ignore_ascii_case("/i"))
                    .unwrap_or(false)
                {
                    arg.replace_range(..2, "/X");
                }
            }
            if !args
                .iter()
                .any(|arg| arg.eq_ignore_ascii_case("/qn") || arg.eq_ignore_ascii_case("/quiet"))
            {
                args.push("/qn".to_string());
            }
            if !args.iter().any(|arg| arg.eq_ignore_ascii_case("/norestart")) {
                args.push("/norestart".to_string());
            }
        } else if name.starts_with("unins") && name.ends_with(".exe") {
            if !args
                .iter()
                .any(|arg| arg.eq_ignore_ascii_case("/VERYSILENT"))
            {
                args.push("/VERYSILENT".to_string());
                args.push("/SUPPRESSMSGBOXES".to_string());
                args.push("/NORESTART".to_string());
            }
        }
    }
    Ok((program, args))
}

#[cfg(windows)]
fn split_command_line(raw: &str) -> Result<(PathBuf, Vec<String>), String> {
    let text = expand_env(raw.trim());
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for ch in text.chars() {
        match ch {
            '"' => quoted = !quoted,
            ' ' | '\t' if !quoted => {
                if !current.is_empty() {
                    parts.push(std::mem::take(&mut current));
                }
            }
            _ => current.push(ch),
        }
    }
    if !current.is_empty() {
        parts.push(current);
    }
    let program = parts
        .first()
        .map(|value| PathBuf::from(value.trim_matches('"')))
        .ok_or_else(|| "卸载命令为空".to_string())?;
    if !program.is_absolute() {
        return Err("卸载命令不是绝对路径，已拒绝执行".to_string());
    }
    Ok((program, parts.iter().skip(1).cloned().collect()))
}

#[cfg(windows)]
fn validate_program(program: &Path) -> Result<(), String> {
    if !program.is_file() {
        return Err(format!("卸载程序不存在：{}", program.display()));
    }
    let name = program
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_lowercase();
    if matches!(
        name.as_str(),
        "cmd.exe" | "powershell.exe" | "pwsh.exe" | "wscript.exe" | "cscript.exe" | "mshta.exe"
    ) {
        return Err("出于安全考虑，不执行脚本解释器形式的卸载命令".to_string());
    }
    if name != "msiexec.exe" && name != "rundll32.exe" {
        if let Some(system_root) = std::env::var_os("SystemRoot") {
            let system32 = normalize_path(&PathBuf::from(system_root).join("System32"));
            if normalize_path(program).starts_with(&format!("{system32}\\")) {
                return Err("不执行系统目录中的卸载程序".to_string());
            }
        }
    }
    Ok(())
}

#[cfg(windows)]
fn leftover_dirs(entry: &UninstallEntry) -> Vec<String> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(path) = entry.install_location.as_deref().and_then(clean_dir) {
        dirs.push(path);
    }
    if let Some(parent) = entry
        .display_icon
        .as_deref()
        .and_then(extract_path)
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
    {
        dirs.push(parent);
    }
    dirs.sort_by_key(|path| path.components().count());
    let mut unique: Vec<PathBuf> = Vec::new();
    for dir in dirs {
        if unique.iter().any(|parent| dir.starts_with(parent)) {
            continue;
        }
        unique.push(dir);
    }
    unique
        .into_iter()
        .map(|path| path.to_string_lossy().to_string())
        .collect()
}

#[cfg(windows)]
fn removable_dir(path: &Path, entry: &UninstallEntry, references: &References) -> Result<(), String> {
    let Some((_, root)) = install_roots()
        .into_iter()
        .find(|(_, root)| path.starts_with(root))
    else {
        return Err("不在允许清理的安装目录中".to_string());
    };
    if normalize_path(path) == normalize_path(&root) {
        return Err("不能删除安装根目录".to_string());
    }
    let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if !metadata.file_type().is_dir()
        || metadata.file_type().is_symlink()
        || is_reparse(&metadata)
    {
        return Err("不是普通文件夹".to_string());
    }
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_default();
    if is_protected_name(&name) {
        return Err("受保护的目录名".to_string());
    }
    let relative: Vec<_> = path
        .strip_prefix(&root)
        .map(|relative| relative.components().collect())
        .unwrap_or_default();
    if relative.is_empty() || relative.len() > 2 {
        return Err("目录层级过深，需要手动清理".to_string());
    }
    if relative.len() == 2 {
        let vendor = relative[0].as_os_str().to_string_lossy().to_lowercase();
        let mut tokens = name_tokens(&entry.name);
        if let Some(publisher) = &entry.publisher {
            tokens.extend(name_tokens(publisher));
        }
        if !tokens.iter().any(|token| vendor.contains(token.as_str())) {
            return Err("上级目录不属于该应用，避免误删".to_string());
        }
    }
    if references.matches_path(path) || references.matches_name(&name) {
        return Err("仍被其它应用、快捷方式或进程引用".to_string());
    }
    Ok(())
}

/// 删除关联数据目录前的安全校验：必须在允许扫描的应用数据目录范围内，
/// 是普通目录，未被其它应用、快捷方式或运行中进程引用，且不是受保护目录。
#[cfg(windows)]
fn removable_data_dir(path: &Path, references: &References) -> Result<(), String> {
    validate_scope(path)?;
    let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if !metadata.file_type().is_dir()
        || metadata.file_type().is_symlink()
        || is_reparse(&metadata)
    {
        return Err("不是普通文件夹".to_string());
    }
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_default();
    if is_protected_name(&name) {
        return Err("受保护的目录名".to_string());
    }
    if references.matches_path(path) || references.matches_name(&name) {
        return Err("仍被其它应用、快捷方式或进程引用".to_string());
    }
    Ok(())
}

#[cfg(windows)]
fn uninstall_entry_exists(entry: &UninstallEntry) -> bool {
    use winreg::enums::KEY_READ;
    use winreg::RegKey;

    RegKey::predef(entry.hive.root())
        .open_subkey_with_flags(UNINSTALL_PATH, entry.flags | KEY_READ)
        .and_then(|root| root.open_subkey_with_flags(&entry.key_name, entry.flags | KEY_READ))
        .is_ok()
}

/// 找出卸载后仍指向该应用安装目录 / 可执行文件或同名的失效快捷方式。
#[cfg(windows)]
fn leftover_shortcuts_for(entry: &UninstallEntry, remaining_dirs: &[String]) -> Vec<String> {
    let Ok(shortcuts) = crate::lnk::scan_broken_shortcuts() else {
        return Vec::new();
    };
    let app_name = entry.name.trim().to_lowercase();
    let mut path_prefixes: Vec<String> = remaining_dirs
        .iter()
        .map(|path| normalize_path(Path::new(path)))
        .filter(|path| !path.is_empty())
        .collect();
    if let Some(location) = entry.install_location.as_deref().and_then(clean_dir) {
        let key = normalize_path(&location);
        if !key.is_empty() && !path_prefixes.contains(&key) {
            path_prefixes.push(key);
        }
    }
    if let Some(exe) = entry.display_icon.as_deref().and_then(extract_path) {
        if let Some(parent) = exe.parent() {
            let key = normalize_path(parent);
            if !key.is_empty() && !path_prefixes.contains(&key) {
                path_prefixes.push(key);
            }
        }
    }
    shortcuts
        .into_iter()
        .filter(|item| {
            let item_name = item.name.trim().to_lowercase();
            let name_matches = !app_name.is_empty()
                && (item_name == app_name || item_name.starts_with(&format!("{app_name} ")));
            let target_matches = item
                .target
                .as_deref()
                .map(|target| {
                    let target = normalize_path(Path::new(target));
                    path_prefixes
                        .iter()
                        .any(|prefix| target == *prefix || target.starts_with(&format!("{prefix}\\")))
                })
                .unwrap_or(false);
            name_matches || target_matches
        })
        .map(|item| item.path)
        .collect()
}

/// 自动清理复检匹配到的失效快捷方式；只删除桌面 / 开始菜单扫描结果中的 .lnk / .url 文件。
/// 返回（已清理、仍残留、错误原因）。删除失败的文件保留给用户手动处理。
#[cfg(windows)]
fn cleanup_leftover_shortcuts(
    entry: &UninstallEntry,
    remaining_dirs: &[String],
) -> (Vec<String>, Vec<String>, Vec<String>) {
    let mut removed = Vec::new();
    let mut remaining = Vec::new();
    let mut errors = Vec::new();
    for raw in leftover_shortcuts_for(entry, remaining_dirs) {
        let path = PathBuf::from(&raw);
        let extension = path
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if !matches!(extension.as_str(), "lnk" | "url") {
            remaining.push(raw);
            continue;
        }
        let metadata = match fs::symlink_metadata(&path) {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        if !metadata.file_type().is_file() {
            continue;
        }
        match fs::remove_file(&path) {
            Ok(()) => removed.push(raw),
            Err(error) => {
                errors.push(format!("{raw}：删除失效快捷方式失败：{error}"));
                remaining.push(raw);
            }
        }
    }
    (removed, remaining, errors)
}

#[cfg(windows)]
fn delete_entry_key(entry: &UninstallEntry) -> bool {
    use winreg::enums::KEY_WRITE;
    use winreg::RegKey;

    // RegDeleteTree 需要父键带 DELETE 访问权限。
    const DELETE_ACCESS: u32 = 0x0001_0000;
    let Ok(root) = RegKey::predef(entry.hive.root())
        .open_subkey_with_flags(UNINSTALL_PATH, entry.flags | KEY_WRITE | DELETE_ACCESS)
    else {
        return false;
    };
    match root.delete_subkey_all(&entry.key_name) {
        Ok(()) => true,
        // 卸载程序通常已经删掉了这项，找不到也视为清理完成。
        Err(error) => error.kind() == std::io::ErrorKind::NotFound,
    }
}

#[cfg(windows)]
fn clean_dir(value: &str) -> Option<PathBuf> {
    let expanded = expand_env(value.trim());
    let text = expanded.trim().trim_matches('"').trim();
    if text.is_empty() {
        return None;
    }
    let path = PathBuf::from(text);
    path.is_absolute().then_some(path)
}

#[cfg(windows)]
fn collect_lnk_files(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
    if depth > 6 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(metadata) = fs::symlink_metadata(&path) else {
            continue;
        };
        if metadata.file_type().is_symlink() {
            continue;
        }
        if metadata.is_dir() {
            collect_lnk_files(&path, depth + 1, out);
            continue;
        }
        if path
            .extension()
            .and_then(|value| value.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("lnk"))
            .unwrap_or(false)
        {
            out.push(path);
        }
    }
}

/// 收集仍被开始菜单快捷方式与运行中进程引用的路径。
/// 直接在进程内用 Win32 进程枚举 + Shell IShellLink 解析，不再启动 PowerShell，
/// 残留扫描更快，也少一个约 30MB 的临时 PowerShell 进程。
#[cfg(windows)]
fn probe_running_paths() -> Option<(Vec<String>, Vec<String>, bool)> {
    // 扫描依赖最新进程快照，先清掉可能已过期几秒的缓存。
    crate::processes::clear_caches();
    let processes = crate::processes::list_processes().ok()?;
    let process_paths: Vec<String> = processes.into_iter().filter_map(|item| item.path).collect();

    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(appdata) = std::env::var("APPDATA") {
        roots.push(
            PathBuf::from(appdata).join(r"Microsoft\Windows\Start Menu\Programs"),
        );
    }
    if let Ok(program_data) = std::env::var("ProgramData") {
        roots.push(
            PathBuf::from(program_data).join(r"Microsoft\Windows\Start Menu\Programs"),
        );
    }
    let mut files = Vec::new();
    for root in &roots {
        collect_lnk_files(root, 0, &mut files);
    }
    let mut shortcuts = Vec::new();
    if !files.is_empty() {
        use windows::Win32::System::Com::{
            CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED,
        };
        let initialized =
            unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok();
        for path in files {
            if let Ok(target) = crate::lnk::resolve_lnk_target(&path) {
                if !target.trim().is_empty() {
                    shortcuts.push(target);
                }
            }
        }
        if initialized {
            unsafe { CoUninitialize() };
        }
    }
    Some((shortcuts, process_paths, true))
}

fn extract_path(value: &str) -> Option<PathBuf> {
    let expanded = expand_env(value.trim());
    let text = expanded.trim();
    if text.is_empty() {
        return None;
    }
    let candidate = if let Some(rest) = text.strip_prefix('"') {
        rest.split('"').next().unwrap_or("").to_string()
    } else if let Some(index) = text.to_lowercase().find(".exe") {
        text[..index + 4].to_string()
    } else {
        text.split(" /").next()?.trim().to_string()
    };
    let candidate = candidate.trim().trim_matches('"');
    if candidate.is_empty() {
        return None;
    }
    let path = PathBuf::from(candidate.trim_end_matches(",0"));
    if path.is_absolute() {
        Some(path)
    } else {
        None
    }
}

fn expand_env(value: &str) -> String {
    let mut result = String::new();
    let mut rest = value;
    while let Some(start) = rest.find('%') {
        result.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let Some(end) = after.find('%') else {
            result.push_str(&rest[start..]);
            return result;
        };
        let name = &after[..end];
        match std::env::var(name) {
            Ok(value) => result.push_str(&value),
            Err(_) => {
                result.push('%');
                result.push_str(name);
                result.push('%');
            }
        }
        rest = &after[end + 1..];
    }
    result.push_str(rest);
    result
}

fn stable_id(path: &Path) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in normalize_path(path).bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("cleanup-{hash:016x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Restart Manager 只在 Windows 上可用，无法在 Linux 跑真实会话；
    /// 这里直接构造重复的 RmGetList 结果，覆盖「同一进程被多个路径重复登记时按 pid 去重」。
    #[test]
    fn locked_processes_dedup_by_pid() {
        let items = vec![
            (4242u32, "app.exe".to_string()),
            (4242u32, "app.exe".to_string()),
            (88u32, "update.exe".to_string()),
            (0u32, String::new()),
        ];
        let locks = collect_locks(items);
        assert_eq!(locks.len(), 2);
        assert_eq!(
            locks,
            vec![
                LockedProcess {
                    pid: 4242,
                    name: "app.exe".to_string(),
                },
                LockedProcess {
                    pid: 88,
                    name: "update.exe".to_string(),
                },
            ]
        );
    }

    #[test]
    fn data_dir_matching_ranks_exact_matches_and_avoids_short_prefix_noise() {
        let paths = vec!["C:/Program Files/Tencent/QQ/QQ.exe".to_string()];
        let hints = data_dir_hints("QQ", Some("Tencent"), &paths);
        let roots = vec![vec![
            (PathBuf::from("C:/Demo/QQPinyin"), "qqpinyin".to_string()),
            (PathBuf::from("C:/Demo/QQMusic"), "qqmusic".to_string()),
            (PathBuf::from("C:/Demo/Tencent"), "tencent".to_string()),
            (PathBuf::from("C:/Demo/QQ"), "qq".to_string()),
        ]];
        let matched = match_data_dirs_in_roots(&roots, &hints);
        assert_eq!(matched[0], PathBuf::from("C:/Demo/QQ"));
        assert!(matched.contains(&PathBuf::from("C:/Demo/Tencent")));
        assert!(!matched.contains(&PathBuf::from("C:/Demo/QQPinyin")));
        assert!(!matched.contains(&PathBuf::from("C:/Demo/QQMusic")));
    }

    #[test]
    fn data_dir_matching_uses_executable_hint_for_long_app_names() {
        let paths = vec!["C:/Program Files/Tencent/QQMusic/QQMusic.exe".to_string()];
        let hints = data_dir_hints("QQ音乐", Some("腾讯"), &paths);
        let roots = vec![vec![
            (PathBuf::from("C:/Demo/QQ"), "qq".to_string()),
            (PathBuf::from("C:/Demo/QQMusic"), "qqmusic".to_string()),
        ]];
        let matched = match_data_dirs_in_roots(&roots, &hints);
        assert_eq!(matched, vec![PathBuf::from("C:/Demo/QQMusic")]);
    }
    #[test]
    fn references_match_short_names_by_compact_form_without_overmatching() {
        let references = References {
            paths: Vec::new(),
            tokens: ["google".to_string(), "chrome".to_string()].into_iter().collect(),
            compact_names: ["qq".to_string(), "googlechrome".to_string()].into_iter().collect(),
        };
        assert!(references.matches_name("QQ"));
        assert!(references.matches_name("Google"));
        assert!(!references.matches_name("QQPinyin"));
        assert!(references.matches_name("Chrome Cache"));
        assert!(!references.matches_name("Firefox"));
    }

    #[test]
    fn running_process_matches_exe_or_install_prefix_safely() {
        let app = CleanupApp {
            id: "test".to_string(),
            name: "Test".to_string(),
            publisher: None,
            version: None,
            install_location: Some("C:\\Program Files\\Demo App".to_string()),
            size_bytes: 0,
            scope: String::new(),
            icon_path: Some("C:\\Program Files\\Demo App\\demo.exe".to_string()),
            quiet: false,
            uninstallable: true,
            install_date: None,
            install_missing: false,
            running_processes: 0,
        };
        let paths = vec![
            "c:\\program files\\demo app\\demo.exe".to_string(),
            "c:\\program files\\demo app\\helper.exe".to_string(),
            "c:\\program files\\demo app 2\\demo.exe".to_string(),
            "c:\\program files\\other\\demo.exe".to_string(),
        ];
        let roots = vec!["c:\\program files".to_string()];
        assert_eq!(count_running_processes(&app, &paths, &roots), 2);

        // 安装目录误填成盘符根或 Program Files 时，不能把全部进程算进来。
        let mut broad = app.clone();
        broad.install_location = Some("C:\\Program Files".to_string());
        broad.icon_path = None;
        assert_eq!(count_running_processes(&broad, &paths, &roots), 0);
    }

    #[test]
    fn orphan_reason_reports_specific_missing_parts() {
        assert_eq!(
            orphan_reason_text(true, false, true, false, true, false),
            Some("卸载程序、安装目录与图标路径均已不存在".to_string())
        );
        assert_eq!(
            orphan_reason_text(true, false, false, false, false, false),
            Some("卸载程序不存在".to_string())
        );
        // 只要卸载程序 / 目录 / 图标有一个还存活，就不能判定为残留。
        assert_eq!(orphan_reason_text(true, true, true, false, true, false), None);
        assert_eq!(orphan_reason_text(true, false, true, true, true, false), None);
        assert_eq!(orphan_reason_text(true, false, true, false, true, true), None);
    }

}

use crate::models::{StartupItem, StartupScan};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const APPROVAL_RUN: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const APPROVAL_RUN32: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run32";
const APPROVAL_FOLDER: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder";
const PROBE_CACHE_TTL: Duration = Duration::from_secs(60);
const SERVICE_BACKUP_FILE: &str = "startup-services.json";

/// 通过启点禁用的服务原始信息，用于在列表中继续显示并精确恢复启动类型。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServiceBackup {
    name: String,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    delayed: bool,
    #[serde(default)]
    at: u64,
}

fn service_backup_path(base: &std::path::Path) -> std::path::PathBuf {
    base.join(SERVICE_BACKUP_FILE)
}

fn load_service_backups(base: &std::path::Path) -> Vec<ServiceBackup> {
    std::fs::read_to_string(service_backup_path(base))
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<ServiceBackup>>(&text).ok())
        .unwrap_or_default()
}

fn save_service_backups(
    base: &std::path::Path,
    backups: &[ServiceBackup],
) -> Result<(), String> {
    std::fs::create_dir_all(base).map_err(|error| format!("无法创建数据目录：{error}"))?;
    let data = serde_json::to_vec_pretty(backups).map_err(|error| error.to_string())?;
    let path = service_backup_path(base);
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, data).map_err(|error| format!("无法保存服务备份：{error}"))?;
    if path.exists() {
        let _ = std::fs::remove_file(&path);
    }
    std::fs::rename(&tmp, &path).map_err(|error| format!("无法写入服务备份：{error}"))
}

/// 计划任务与自动服务通过 PowerShell 读取，结果短时间缓存，避免每次刷新和切换开关都重新跑一遍。
static PROBE_CACHE: Mutex<Option<(Instant, AdvancedProbe)>> = Mutex::new(None);

/// 应用启动项（注册表 Run + 启动文件夹）每次体检刷新都会全量扫描，
/// 15 秒内复用；后台管理页自身的扫描不走此缓存。
const APP_STARTUP_CACHE_TTL: Duration = Duration::from_secs(30);
static APP_STARTUP_CACHE: Mutex<Option<(Instant, Vec<StartupItem>)>> = Mutex::new(None);

#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct AdvancedProbe {
    #[serde(default)]
    tasks: Vec<ProbeTask>,
    #[serde(default)]
    services: Vec<ProbeService>,
    #[serde(default = "default_true")]
    tasks_ok: bool,
    #[serde(default = "default_true")]
    services_ok: bool,
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TasksProbe {
    #[serde(default)]
    tasks: Vec<ProbeTask>,
    #[serde(default = "default_true")]
    tasks_ok: bool,
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServicesProbe {
    #[serde(default)]
    services: Vec<ProbeService>,
    #[serde(default = "default_true")]
    services_ok: bool,
}

#[derive(Debug, Clone, serde::Deserialize)]
struct ProbeTask {
    #[serde(default)]
    name: String,
    #[serde(default)]
    path: String,
    #[serde(default = "default_true")]
    enabled: bool,
    #[serde(default)]
    execute: String,
    #[serde(default)]
    arguments: String,
}

#[derive(Debug, Clone, serde::Deserialize)]
struct ProbeService {
    /// 显示名称。
    #[serde(default)]
    name: String,
    /// 服务内部名称（sc.exe / 注册表键名）。
    #[serde(default, rename = "serviceName")]
    service_name: String,
    #[serde(default, rename = "startMode")]
    start_mode: String,
    #[serde(default)]
    command: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    state: String,
}

fn default_true() -> bool {
    true
}

/// 手动刷新时绕过 20 秒探针缓存，立即重读计划任务与自动服务。
pub fn invalidate_probe_cache() {
    if let Ok(mut cache) = PROBE_CACHE.lock() {
        *cache = None;
    }
}

/// 窗口隐藏到托盘时释放缓存的启动项快照，避免几百条命令/发布者字符串常驻内存。
pub(crate) fn clear_runtime_caches() {
    invalidate_probe_cache();
    invalidate_app_startup_cache();
}

pub fn list_startup(base: &std::path::Path) -> StartupScan {
    #[cfg(windows)]
    {
        let (entries, advanced_ok) = collect(true, Some(base));
        StartupScan {
            items: entries.into_iter().map(|entry| entry.item).collect(),
            advanced_ok,
        }
    }
    #[cfg(not(windows))]
    {
        let _ = base;
        StartupScan {
            items: Vec::new(),
            advanced_ok: false,
        }
    }
}

/// 只读注册表与启动文件夹，供性能评分使用，避免为了计数去启动 PowerShell。
pub fn list_app_startup() -> Vec<StartupItem> {
    #[cfg(windows)]
    {
        if let Ok(mut cache) = APP_STARTUP_CACHE.lock() {
            if let Some((at, items)) = cache.as_ref() {
                if at.elapsed() < APP_STARTUP_CACHE_TTL {
                    return items.clone();
                }
            }
            let items: Vec<StartupItem> = collect(false, None)
                .0
                .into_iter()
                .map(|entry| entry.item)
                .collect();
            *cache = Some((Instant::now(), items.clone()));
            return items;
        }
        collect(false, None)
            .0
            .into_iter()
            .map(|entry| entry.item)
            .collect()
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

fn invalidate_app_startup_cache() {
    if let Ok(mut cache) = APP_STARTUP_CACHE.lock() {
        *cache = None;
    }
}

pub fn set_startup_enabled(
    base: &std::path::Path,
    id: &str,
    enabled: bool,
) -> Result<StartupScan, String> {
    #[cfg(windows)]
    {
        let result = set_enabled_windows(base, id, enabled);
        if result.is_ok() {
            invalidate_app_startup_cache();
        }
        result
    }
    #[cfg(not(windows))]
    {
        let _ = (base, id, enabled);
        Err("启点目前只支持 Windows".to_string())
    }
}

#[cfg(windows)]
struct StartupInternal {
    item: StartupItem,
    key_name: String,
    approval: &'static str,
    /// 计划任务条目对应的任务路径与名称；其它来源为空。
    task_path: String,
    task_name: String,
    /// 服务启动项对应的 Windows 服务内部名称。
    service_name: String,
}

/// 启动项用途分类：按发布者、名称、路径与描述综合判断，不只看名称。
#[derive(Clone, Copy, PartialEq, Eq)]
enum StartupCategory {
    Security,
    Input,
    Driver,
    Chat,
    Sync,
    Gaming,
    Updater,
    Remote,
    Media,
    Office,
    Dev,
    System,
    Other,
}

impl StartupCategory {
    fn id(self) -> &'static str {
        match self {
            StartupCategory::Security => "security",
            StartupCategory::Input => "input",
            StartupCategory::Driver => "driver",
            StartupCategory::Chat => "chat",
            StartupCategory::Sync => "sync",
            StartupCategory::Gaming => "gaming",
            StartupCategory::Updater => "updater",
            StartupCategory::Remote => "remote",
            StartupCategory::Media => "media",
            StartupCategory::Office => "office",
            StartupCategory::Dev => "dev",
            StartupCategory::System => "system",
            StartupCategory::Other => "other",
        }
    }

    fn label(self) -> &'static str {
        match self {
            StartupCategory::Security => "安全防护",
            StartupCategory::Input => "输入法",
            StartupCategory::Driver => "驱动与硬件",
            StartupCategory::Chat => "社交通讯",
            StartupCategory::Sync => "云同步",
            StartupCategory::Gaming => "游戏平台",
            StartupCategory::Updater => "更新器",
            StartupCategory::Remote => "远程控制",
            StartupCategory::Media => "影音娱乐",
            StartupCategory::Office => "办公文档",
            StartupCategory::Dev => "开发工具",
            StartupCategory::System => "系统组件",
            StartupCategory::Other => "其他",
        }
    }
}

const SECURITY_WORDS: &[&str] = &[
    "huorong", "火绒", "defender", "msmpeng", "security", "安全", "杀毒",
    "antivirus", "firewall", "防火墙", "kaspersky", "avast", "avira", "eset",
    "bitdefender", "norton", "mcafee", "360tray", "360safe", "zhudongfangyu",
    "kingsoft", "金山",
];
const INPUT_WORDS: &[&str] = &[
    "输入法", "ime", "sogou", "搜狗", "pinyin", "wubi", "五笔", "rime", "fcitx",
    "textinputhost", "ctfmon", "qqpinyin", "baidupinyin",
];
const DRIVER_WORDS: &[&str] = &[
    "driver", "驱动", "nvidia", "amd", "amdgpu", "realtek", "intel", "synapse",
    "razer", "logitech", "罗技", "audio", "声卡", "bluetooth", "蓝牙", "wifi",
    "wireless", "ethernet", "nahimic", "dolby", "rivetuner", "armoury", "asus",
    "msi", "gigabyte", "aorus", "icue", "corsair", "steelseries", "wacom",
    "synaptics", "elan", "touchpad", "触摸板", "rtkaudioservice", "rtkngui",
];
const UPDATER_WORDS: &[&str] = &[
    "update", "更新", "updater", "installer", "install", "升级", "autoupdate",
    "jusched", "googleupdate", "adobearm", "armsvc", "adobegc", "genuine",
    "softwareupdate", "upgrade", "patch",
];
const REMOTE_WORDS: &[&str] = &[
    "todesk", "sunlogin", "向日葵", "teamviewer", "anydesk", "remote", "远程",
    "vnc", "parsec", "rustdesk", "splashtop",
];
const SYNC_WORDS: &[&str] = &[
    "onedrive", "dropbox", "googledrive", "icloud", "baidunetdisk", "百度网盘",
    "坚果云", "nutstore", "nextcloud", "syncthing", "sync", "同步", "阿里云盘",
    "quark", "夸克", "weiyun", "微云", "pcloud", "mega",
];
const GAMING_WORDS: &[&str] = &[
    "steam", "epicgames", "epic", "origin", "eadesktop", "ea", "gog", "wegame",
    "riot", "battle.net", "blizzard", "ubisoft", "uplay", "game", "游戏", "雷电",
    "leidian", "mumu", "gameloop", "xbox", "overwolf",
];
const CHAT_WORDS: &[&str] = &[
    "wechat", "微信", "weixin", "qq", "tim", "telegram", "discord", "slack",
    "teams", "feishu", "飞书", "lark", "dingtalk", "钉钉", "skype", "whatsapp",
];
const MEDIA_WORDS: &[&str] = &[
    "spotify", "music", "音乐", "cloudmusic", "网易云", "qqmusic", "itunes",
    "foobar", "potplayer", "vlc", "iqiyi", "爱奇艺", "腾讯视频", "bilibili",
    "哔哩哔哩", "youtube", "netflix", "obs", "quicktime", "thunder", "迅雷",
];
const OFFICE_WORDS: &[&str] = &[
    "wps", "office", "word", "excel", "powerpoint", "acrobat", "notion",
    "evernote", "印象笔记", "onenote", "outlook", "foxmail", "thunderbird",
];
const DEV_WORDS: &[&str] = &[
    "code", "vscode", "cursor", "visual studio", "idea", "pycharm", "webstorm",
    "goland", "clion", "jetbrains", "git", "docker", "postman", "sublime",
    "eclipse", "android studio", "adb", "node", "python", "java",
];
const SYSTEM_WORDS: &[&str] = &[
    "microsoft", "windows", "system32", "syswow64", "svchost", "winlogon",
    "explorer", "taskhost", "runtimebroker", "securityhealth",
    "startmenuexperiencehost", "searchhost", "shellexperiencehost",
];

/// ASCII 关键词按单词边界匹配，避免 "mi" 命中 Microsoft、"auto" 命中 AutoHotkey 之类的误伤；
/// 中文关键词直接包含匹配。
fn contains_word(text: &str, keyword: &str) -> bool {
    if !keyword.is_ascii() {
        return text.contains(keyword);
    }
    let bytes = text.as_bytes();
    let mut from = 0usize;
    while let Some(pos) = text[from..].find(keyword) {
        let start = from + pos;
        let end = start + keyword.len();
        let before_ok = start == 0 || !bytes[start - 1].is_ascii_alphanumeric();
        let after_ok = end >= bytes.len() || !bytes[end].is_ascii_alphanumeric();
        if before_ok && after_ok {
            return true;
        }
        from = end;
    }
    false
}

/// 单个字段的关键词匹配分：关键词越长越具体，完整等于字段时再加倍。
fn startup_keyword_score(field: &str, keyword: &str) -> u32 {
    if !contains_word(field, keyword) {
        return 0;
    }
    let specificity = 10 + keyword.chars().count() as u32;
    specificity * if field == keyword { 2 } else { 1 }
}

/// 更新器关键词是明确的用途信号：即使产品名同时命中办公/通讯等类别，
/// 名称里带 Update / Updater / Installer 的启动项也应归为更新器。
fn startup_keyword_boost(keyword: &str) -> u32 {
    match keyword {
        "update" | "updater" | "autoupdate" | "installer" | "upgrade" | "更新" | "升级"
        | "更新器" => 2,
        _ => 1,
    }
}

/// 按名称 / 路径 / 发布者 / 描述加权计算某个用途分类的得分。
fn startup_category_score(words: &[&str], fields: &[(&str, u32)]) -> u32 {
    let mut total = 0u32;
    for word in words {
        let boost = startup_keyword_boost(word);
        for (field, weight) in fields {
            total = total.saturating_add(
                startup_keyword_score(field, word)
                    .saturating_mul(*weight)
                    .saturating_mul(boost),
            );
        }
    }
    total
}

struct StartupAssessment {
    impact: String,
    recommendation: String,
    category: &'static str,
    reason: String,
}

/// 按来源、名称、路径、发布者与描述综合评估影响度、建议与用途分类。
fn assess_startup(
    name: &str,
    source: &str,
    path: Option<&str>,
    publisher: Option<&str>,
    description: Option<&str>,
) -> StartupAssessment {
    let name_lower = name.trim().to_lowercase();
    let path_lower = path.unwrap_or("").trim().to_lowercase();
    let publisher_lower = publisher.unwrap_or("").trim().to_lowercase();
    let description_lower = description.unwrap_or("").trim().to_lowercase();
    let fields = [
        (name_lower.as_str(), 24u32),
        (path_lower.as_str(), 8u32),
        (publisher_lower.as_str(), 6u32),
        (description_lower.as_str(), 4u32),
    ];
    let categories: [(StartupCategory, &[&str]); 12] = [
        (StartupCategory::Security, SECURITY_WORDS),
        (StartupCategory::Input, INPUT_WORDS),
        (StartupCategory::Driver, DRIVER_WORDS),
        (StartupCategory::Updater, UPDATER_WORDS),
        (StartupCategory::Remote, REMOTE_WORDS),
        (StartupCategory::Sync, SYNC_WORDS),
        (StartupCategory::Gaming, GAMING_WORDS),
        (StartupCategory::Chat, CHAT_WORDS),
        (StartupCategory::Media, MEDIA_WORDS),
        (StartupCategory::Office, OFFICE_WORDS),
        (StartupCategory::Dev, DEV_WORDS),
        (StartupCategory::System, SYSTEM_WORDS),
    ];
    let mut category = StartupCategory::Other;
    let mut best_score = 0u32;
    for (rank, (candidate, words)) in categories.iter().enumerate() {
        let raw = startup_category_score(words, &fields);
        if raw == 0 {
            continue;
        }
        // 保留规则表原有的保守优先级：靠前的类别在得分接近时优先，
        // 但名称中更长、更具体的命中可以超越它。
        let priority_bonus = ((categories.len() - rank) as u32) * 6;
        let score = raw.saturating_add(priority_bonus);
        if score > best_score {
            best_score = score;
            category = *candidate;
        }
    }

    let impact = match source {
        "service" => "high",
        "scheduledTask" => "medium",
        "registry" => "medium",
        _ => "low",
    };
    let (recommendation, reason) = match source {
        "runOnce" => (
            "optional",
            "一次性启动项，下次登录执行一次后会自动移除。".to_string(),
        ),
        "policy" => (
            "optional",
            "由组策略或管理软件写入，通常需要管理员调整。".to_string(),
        ),
        _ => match category {
            StartupCategory::Security | StartupCategory::Input | StartupCategory::Driver => (
                "keep",
                format!(
                    "属于{}，禁用可能影响系统安全、输入或硬件功能，建议保留。",
                    category.label()
                ),
            ),
            StartupCategory::System => (
                "keep",
                "Windows 系统组件，由系统管理，不建议改动。".to_string(),
            ),
            StartupCategory::Updater => (
                "disable",
                "更新器不需要随登录常驻，关闭后仍可在应用内或手动检查更新。".to_string(),
            ),
            StartupCategory::Gaming => (
                "disable",
                "游戏平台启动器不随登录启动也能正常使用，需要玩游戏时手动打开即可。".to_string(),
            ),
            StartupCategory::Remote => (
                "disable",
                "远程控制工具只在被连接时需要运行，关闭自启动可减少后台常驻。".to_string(),
            ),
            StartupCategory::Sync => (
                "optional",
                "云同步可以在需要时手动打开，关闭自启动可减少登录时的后台占用。".to_string(),
            ),
            _ => (
                "optional",
                "没有必须随登录启动的必要，关闭可减少后台占用；需要时仍可手动打开。".to_string(),
            ),
        },
    };
    StartupAssessment {
        impact: impact.to_string(),
        recommendation: recommendation.to_string(),
        category: category.id(),
        reason,
    }
}

/// 展开命令里的 %VAR% 环境变量；无法识别的变量原样保留。
fn expand_env(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find('%') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        if let Some(end) = after.find('%') {
            let name = &after[..end];
            if !name.is_empty() {
                if let Ok(value) = std::env::var(name) {
                    out.push_str(&value);
                    rest = &after[end + 1..];
                    continue;
                }
            }
            out.push('%');
            rest = after;
        } else {
            out.push_str(&rest[start..]);
            rest = "";
        }
    }
    out.push_str(rest);
    out
}

/// 从命令行中截取可执行文件路径：支持带引号、带参数与常见脚本扩展名。
fn extract_executable(command: &str) -> String {
    let lower = command.to_ascii_lowercase();
    for ext in [".exe", ".com", ".bat", ".cmd", ".ps1", ".vbs"] {
        if let Some(pos) = lower.find(ext) {
            return command[..pos + ext.len()].to_string();
        }
    }
    command.split_whitespace().next().unwrap_or("").to_string()
}

/// 解析启动命令对应的可执行文件路径与发布者；快捷方式会读取其目标。
#[cfg(windows)]
fn resolve_command(command: &str) -> (Option<String>, Option<String>) {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return (None, None);
    }
    let expanded = expand_env(trimmed);
    let raw = if let Some(rest) = expanded.strip_prefix('"') {
        rest.split('"').next().unwrap_or("").to_string()
    } else {
        extract_executable(&expanded)
    };
    let candidate = raw.trim().trim_matches('"').to_string();
    if candidate.is_empty() {
        return (None, None);
    }
    let path = std::path::Path::new(&candidate);
    let resolved = if candidate.to_ascii_lowercase().ends_with(".lnk") && path.is_file() {
        crate::lnk::resolve_lnk_target(path).unwrap_or_else(|_| candidate.clone())
    } else if path.is_file() {
        candidate.clone()
    } else {
        return (None, None);
    };
    let publisher = crate::processes::file_meta_cached(&resolved).0;
    (Some(resolved), publisher)
}

#[cfg(not(windows))]
fn resolve_command(_command: &str) -> (Option<String>, Option<String>) {
    (None, None)
}

#[cfg(windows)]
fn collect(
    include_advanced: bool,
    base: Option<&std::path::Path>,
) -> (Vec<StartupInternal>, bool) {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY};

    let mut entries = Vec::new();
    let mut seen = std::collections::HashSet::new();

    // Run / RunOnce / 组策略 Run，覆盖当前用户与所有用户、64 位与 32 位视图。
    let run_keys: [(&str, &str, u32, &str, &str); 10] = [
        (
            "user",
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            KEY_READ | KEY_WOW64_64KEY,
            "Run",
            "registry",
        ),
        (
            "user",
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            KEY_READ | KEY_WOW64_32KEY,
            "Run32",
            "registry",
        ),
        (
            "machine",
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            KEY_READ | KEY_WOW64_64KEY,
            "Run",
            "registry",
        ),
        (
            "machine",
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            KEY_READ | KEY_WOW64_32KEY,
            "Run32",
            "registry",
        ),
        (
            "user",
            r"Software\Microsoft\Windows\CurrentVersion\RunOnce",
            KEY_READ | KEY_WOW64_64KEY,
            "RunOnce",
            "runOnce",
        ),
        (
            "user",
            r"Software\Microsoft\Windows\CurrentVersion\RunOnce",
            KEY_READ | KEY_WOW64_32KEY,
            "RunOnce32",
            "runOnce",
        ),
        (
            "machine",
            r"Software\Microsoft\Windows\CurrentVersion\RunOnce",
            KEY_READ | KEY_WOW64_64KEY,
            "RunOnce",
            "runOnce",
        ),
        (
            "machine",
            r"Software\Microsoft\Windows\CurrentVersion\RunOnce",
            KEY_READ | KEY_WOW64_32KEY,
            "RunOnce32",
            "runOnce",
        ),
        (
            "user",
            r"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer\Run",
            KEY_READ,
            "PolicyRun",
            "policy",
        ),
        (
            "machine",
            r"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer\Run",
            KEY_READ | KEY_WOW64_64KEY,
            "PolicyRun",
            "policy",
        ),
    ];

    for (scope, path, flags, approval, source) in run_keys {
        let root = if scope == "user" {
            HKEY_CURRENT_USER
        } else {
            HKEY_LOCAL_MACHINE
        };
        let key = match winreg::RegKey::predef(root).open_subkey_with_flags(path, flags) {
            Ok(key) => key,
            Err(_) => continue,
        };
        let names = match key.enum_values().collect::<Result<Vec<_>, _>>() {
            Ok(values) => values,
            Err(_) => continue,
        };
        for (name, _) in names {
            let command = match key.get_value::<String, _>(&name) {
                Ok(value) if !value.trim().is_empty() => value,
                _ => continue,
            };
            let dedupe = format!("{scope}|{approval}|{name}");
            if !seen.insert(dedupe) {
                continue;
            }
            // 常规 Run 项（当前用户与所有用户）都可以在启点内切换；RunOnce / 组策略项只读展示。
            let editable = source == "registry" && approval.starts_with("Run");
            let enabled = if editable {
                approval_state(scope, approval, &name)
            } else {
                true
            };
            let (path, publisher) = resolve_command(&command);
            let assessment = assess_startup(&name, source, path.as_deref(), publisher.as_deref(), None);
            entries.push(StartupInternal {
                item: StartupItem {
                    id: stable_id(approval, scope, &name),
                    name: name.clone(),
                    command,
                    source: source.to_string(),
                    scope: scope.to_string(),
                    enabled,
                    editable,
                    impact: assessment.impact,
                    recommendation: assessment.recommendation,
                    publisher,
                    path,
                    category: assessment.category.to_string(),
                    reason: assessment.reason,
                    running: None,
                },
                key_name: name.clone(),
                approval,
                task_path: String::new(),
                task_name: String::new(),
                service_name: String::new(),
            });
        }
    }

    for (scope, path) in startup_folders() {
        let dir = match std::fs::read_dir(&path) {
            Ok(dir) => dir,
            Err(_) => continue,
        };
        for entry in dir.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let extension = path
                .extension()
                .and_then(|value| value.to_str())
                .unwrap_or_default()
                .to_lowercase();
            if !matches!(
                extension.as_str(),
                "lnk" | "url" | "exe" | "bat" | "cmd" | "ps1" | "vbs"
            ) {
                continue;
            }
            let file_name = match path.file_name().and_then(|value| value.to_str()) {
                Some(name) if !name.eq_ignore_ascii_case("desktop.ini") => name.to_string(),
                _ => continue,
            };
            let display = path
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or(&file_name)
                .to_string();
            let dedupe = format!("{scope}|folder|{file_name}");
            if !seen.insert(dedupe) {
                continue;
            }
            let enabled = approval_state(scope, "StartupFolder", &file_name);
            let command = path.to_string_lossy().to_string();
            let (resolved, publisher) = if extension == "lnk" {
                let target = crate::lnk::resolve_lnk_target(&path).ok();
                let publisher = target
                    .as_deref()
                    .and_then(|target| crate::processes::file_meta_cached(target).0);
                (target, publisher)
            } else {
                (Some(command.clone()), None)
            };
            let assessment = assess_startup(
                &display,
                "startupFolder",
                resolved.as_deref(),
                publisher.as_deref(),
                None,
            );
            entries.push(StartupInternal {
                item: StartupItem {
                    id: stable_id("StartupFolder", scope, &file_name),
                    name: display.clone(),
                    command,
                    source: "startupFolder".to_string(),
                    scope: scope.to_string(),
                    enabled,
                    editable: true,
                    impact: assessment.impact,
                    recommendation: assessment.recommendation,
                    publisher,
                    path: resolved,
                    category: assessment.category.to_string(),
                    reason: assessment.reason,
                    running: None,
                },
                key_name: file_name.clone(),
                approval: "StartupFolder",
                task_path: String::new(),
                task_name: String::new(),
                service_name: String::new(),
            });
        }
    }

    let mut advanced_ok = true;
    if include_advanced {
        match probe_advanced() {
            Some(probe) => {
                advanced_ok = probe.tasks_ok && probe.services_ok;
                for task in probe.tasks {
                    let name = task.name.trim();
                    if name.is_empty() {
                        continue;
                    }
                    let path = task.path.trim();
                    let label = format!("{path}{name}");
                    let execute = task.execute.trim();
                    let arguments = task.arguments.trim();
                    let command = if execute.is_empty() {
                        format!("计划任务：{label}")
                    } else if arguments.is_empty() {
                        execute.to_string()
                    } else {
                        format!("{execute} {arguments}")
                    };
                    let (resolved, publisher) = if execute.is_empty() {
                        (None, None)
                    } else {
                        resolve_command(execute)
                    };
                    let assessment = assess_startup(
                        name,
                        "scheduledTask",
                        resolved.as_deref(),
                        publisher.as_deref(),
                        None,
                    );
                    entries.push(StartupInternal {
                        item: StartupItem {
                            id: stable_id("scheduledTask", "machine", &label),
                            name: name.to_string(),
                            command,
                            source: "scheduledTask".to_string(),
                            scope: "machine".to_string(),
                            enabled: task.enabled,
                            editable: true,
                            impact: assessment.impact,
                            recommendation: assessment.recommendation,
                            publisher,
                            path: resolved,
                            category: assessment.category.to_string(),
                            reason: assessment.reason,
                            running: None,
                        },
                        key_name: String::new(),
                        approval: "ScheduledTask",
                        task_path: task.path.clone(),
                        task_name: task.name.clone(),
                        service_name: String::new(),
                    });
                }
                let service_backups = base.map(load_service_backups).unwrap_or_default();
                for service in probe.services {
                    let service_name = service.service_name.trim();
                    let display_name = service.name.trim();
                    let name = if display_name.is_empty() {
                        service_name
                    } else {
                        display_name
                    };
                    if service_name.is_empty() || service.command.trim().is_empty() {
                        continue;
                    }
                    let is_auto = service.start_mode.trim().eq_ignore_ascii_case("Auto");
                    let backed_up = service_backups
                        .iter()
                        .any(|item| item.name.eq_ignore_ascii_case(service_name));
                    if !is_auto && !backed_up {
                        continue;
                    }
                    let command = service.command.trim().to_string();
                    let (resolved, publisher) = resolve_command(&command);
                    let description = service.description.trim();
                    let assessment = assess_startup(
                        name,
                        "service",
                        resolved.as_deref(),
                        publisher.as_deref(),
                        (!description.is_empty()).then_some(description),
                    );
                    let running = service.state.trim().eq_ignore_ascii_case("running");
                    entries.push(StartupInternal {
                        item: StartupItem {
                            id: stable_id("service", "machine", service_name),
                            name: name.to_string(),
                            command,
                            source: "service".to_string(),
                            scope: "machine".to_string(),
                            enabled: is_auto,
                            editable: true,
                            impact: assessment.impact,
                            recommendation: assessment.recommendation,
                            publisher,
                            path: resolved,
                            category: assessment.category.to_string(),
                            reason: assessment.reason,
                            running: Some(running),
                        },
                        key_name: String::new(),
                        approval: "Service",
                        task_path: String::new(),
                        task_name: String::new(),
                        service_name: service_name.to_string(),
                    });
                }
            }
            None => advanced_ok = false,
        }
    }

    entries.sort_by(|a, b| {
        a.item
            .editable
            .cmp(&b.item.editable)
            .reverse()
            .then(a.item.enabled.cmp(&b.item.enabled).reverse())
            .then(a.item.scope.cmp(&b.item.scope))
            .then(a.item.name.to_lowercase().cmp(&b.item.name.to_lowercase()))
    });
    (entries, advanced_ok)
}

#[cfg(windows)]
fn probe_advanced() -> Option<AdvancedProbe> {
    if let Ok(cache) = PROBE_CACHE.lock() {
        if let Some((at, probe)) = cache.as_ref() {
            if at.elapsed() < PROBE_CACHE_TTL {
                return Some(probe.clone());
            }
        }
    }

    // 计划任务与自动服务互不依赖：分两个 PowerShell 并行查询，
    // 首次打开后台页的等待时间由「相加」变成「取最大值」。
    const TASK_SCRIPT: &str = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; \
        $ProgressPreference='SilentlyContinue'; \
        $tasksOk=$true; $tasks=@(); \
        try { $tasks = @(Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { \
            $_.TaskPath -notlike '\\Microsoft\\Windows\\*' -and \
            ($_.Triggers | Where-Object { $_.CimClass.CimClassName -match 'LogonTrigger|BootTrigger' }) \
        } | ForEach-Object { $action = $_.Actions | Select-Object -First 1; \
            [pscustomobject]@{ name=$_.TaskName; path=$_.TaskPath; \
            enabled=($_.State -ne 'Disabled'); execute=[string]$action.Execute; \
            arguments=[string]$action.Arguments } }) } catch { $tasksOk=$false }; \
        [pscustomobject]@{ tasks=$tasks; tasksOk=$tasksOk } | ConvertTo-Json -Depth 4 -Compress";
    const SERVICE_SCRIPT: &str = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; \
        $ProgressPreference='SilentlyContinue'; \
        $servicesOk=$true; $services=@(); \
        try { $services = @(Get-CimInstance Win32_Service -ErrorAction SilentlyContinue \
            -Filter \"StartMode='Auto' OR StartMode='Disabled'\" | Where-Object { $_.PathName -and \
            $_.PathName -notmatch '(?i)\\\\(Windows\\\\)?(System32|SysWOW64)\\\\' } | \
            ForEach-Object { [pscustomobject]@{ name=$_.DisplayName; serviceName=$_.Name; \
            startMode=[string]$_.StartMode; command=$_.PathName; \
            description=[string]$_.Description; state=[string]$_.State } }) \
        } catch { $servicesOk=$false }; \
        [pscustomobject]@{ services=$services; servicesOk=$servicesOk } | ConvertTo-Json -Depth 4 -Compress";

    let (tasks_stdout, services_stdout) = std::thread::scope(|scope| {
        let tasks = scope.spawn(|| crate::powershell::run_encoded(TASK_SCRIPT));
        let services = scope.spawn(|| crate::powershell::run_encoded(SERVICE_SCRIPT));
        (
            tasks.join().ok().flatten(),
            services.join().ok().flatten(),
        )
    });
    let tasks = tasks_stdout.and_then(|bytes| serde_json::from_slice::<TasksProbe>(&bytes).ok());
    let services =
        services_stdout.and_then(|bytes| serde_json::from_slice::<ServicesProbe>(&bytes).ok());
    if tasks.is_none() && services.is_none() {
        return None;
    }
    let probe = AdvancedProbe {
        tasks: tasks.as_ref().map(|part| part.tasks.clone()).unwrap_or_default(),
        services: services
            .as_ref()
            .map(|part| part.services.clone())
            .unwrap_or_default(),
        tasks_ok: tasks.as_ref().map(|part| part.tasks_ok).unwrap_or(false),
        services_ok: services
            .as_ref()
            .map(|part| part.services_ok)
            .unwrap_or(false),
    };
    if let Ok(mut cache) = PROBE_CACHE.lock() {
        *cache = Some((Instant::now(), probe.clone()));
    }
    Some(probe)
}

#[cfg(windows)]
fn startup_folders() -> Vec<(&'static str, std::path::PathBuf)> {
    let mut folders = Vec::new();
    if let Ok(appdata) = std::env::var("APPDATA") {
        folders.push((
            "user",
            std::path::PathBuf::from(appdata)
                .join(r"Microsoft\Windows\Start Menu\Programs\Startup"),
        ));
    }
    if let Ok(program_data) = std::env::var("ProgramData") {
        folders.push((
            "machine",
            std::path::PathBuf::from(program_data)
                .join(r"Microsoft\Windows\Start Menu\Programs\Startup"),
        ));
    }
    folders
        .into_iter()
        .filter(|(_, path)| path.is_dir())
        .collect()
}

#[cfg(windows)]
fn approval_state(scope: &str, approval: &str, key_name: &str) -> bool {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY};

    let subkey = approval_subkey(approval);
    let (root, flags) = if scope == "user" {
        (HKEY_CURRENT_USER, KEY_READ)
    } else {
        (HKEY_LOCAL_MACHINE, KEY_READ | KEY_WOW64_64KEY)
    };
    let key = match winreg::RegKey::predef(root).open_subkey_with_flags(subkey, flags) {
        Ok(key) => key,
        Err(_) => return true,
    };
    match key.get_raw_value(key_name) {
        Ok(value) => value
            .bytes
            .first()
            .map(|first| first & 1 == 0)
            .unwrap_or(true),
        Err(_) => true,
    }
}

#[cfg(windows)]
fn approval_subkey(approval: &str) -> &'static str {
    match approval {
        "Run" => APPROVAL_RUN,
        "Run32" => APPROVAL_RUN32,
        _ => APPROVAL_FOLDER,
    }
}

/// PowerShell 单引号字符串转义：字面量中的单引号翻倍。
#[cfg_attr(not(windows), allow(dead_code))]
fn ps_single_quoted(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

#[cfg(windows)]
fn verify_startup_state(
    entries: &[StartupInternal],
    id: &str,
    enabled: bool,
) -> Result<(), String> {
    match entries.iter().find(|entry| entry.item.id == id) {
        Some(entry) if entry.item.enabled == enabled => Ok(()),
        Some(entry) => Err(format!(
            "回读校验不一致：「{}」当前仍为{}，请检查权限或安全软件是否拦截",
            entry.item.name,
            if entry.item.enabled { "启用" } else { "禁用" }
        )),
        None => Err("修改后回读未找到该启动项，可能已被其它程序移除，请刷新列表".to_string()),
    }
}

#[cfg(windows)]
fn toggle_scheduled_task(path: &str, name: &str, enabled: bool) -> Result<(), String> {
    let path = ps_single_quoted(path);
    let name = ps_single_quoted(name);
    let action = if enabled {
        "Enable-ScheduledTask"
    } else {
        "Disable-ScheduledTask"
    };
    let check = if enabled {
        "if ([string]$after.State -eq 'Disabled') { throw '启用后任务仍处于禁用状态' }"
    } else {
        "if ([string]$after.State -ne 'Disabled') { throw ('禁用后任务状态仍为 ' + [string]$after.State) }"
    };
    let script = format!(
        "$ErrorActionPreference='Stop'; \
        [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; \
        try {{ {action} -TaskPath {path} -TaskName {name} -ErrorAction Stop | Out-Null; \
        $after = Get-ScheduledTask -TaskPath {path} -TaskName {name} -ErrorAction Stop; \
        {check}; Write-Output 'QIDIAN_TASK_OK' }} catch {{ \
        Write-Output ('QIDIAN_TASK_ERR:' + $_.Exception.Message) }}"
    );
    let Some(bytes) = crate::powershell::run_encoded_with_timeout(&script, 30) else {
        return Err("无法启动 PowerShell 修改计划任务".to_string());
    };
    let text = String::from_utf8_lossy(&bytes);
    if text.contains("QIDIAN_TASK_OK") {
        return Ok(());
    }
    if let Some(reason) = text.split("QIDIAN_TASK_ERR:").nth(1) {
        let reason = reason.lines().next().unwrap_or("").trim();
        if !reason.is_empty() {
            return Err(format!("修改计划任务失败：{reason}"));
        }
    }
    Err("修改计划任务超时（30 秒）或未返回结果，请确认管理员权限后重试".to_string())
}

#[cfg(windows)]
fn service_config_start(name: &str) -> Option<(u32, bool)> {
    use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ};
    use winreg::RegKey;
    let key = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey_with_flags(
            format!(r"SYSTEM\CurrentControlSet\Services\{name}"),
            KEY_READ,
        )
        .ok()?;
    let start = key.get_value::<u32, _>("Start").ok()?;
    let delayed = key
        .get_value::<u32, _>("DelayedAutostart")
        .map(|value| value != 0)
        .unwrap_or(false);
    Some((start, delayed))
}

#[cfg(windows)]
fn run_sc_config(name: &str, start_value: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let output = std::process::Command::new("sc.exe")
        .args(["config", name, "start=", start_value])
        .creation_flags(0x0800_0000)
        .output()
        .map_err(|error| format!("无法运行 sc.exe：{error}"))?;
    if output.status.success() {
        Ok(())
    } else {
        Err("修改服务启动类型失败（sc.exe 返回错误），可能需要管理员权限或服务受到系统保护"
            .to_string())
    }
}

#[cfg(windows)]
fn set_service_enabled(
    base: &std::path::Path,
    name: &str,
    display_name: &str,
    enabled: bool,
) -> Result<(), String> {
    if !crate::optimize::is_elevated() {
        return Err(
            "修改服务启动项需要管理员权限；请以管理员身份重新打开启点，或在服务管理器中修改"
                .to_string(),
        );
    }
    let mut backups = load_service_backups(base);
    if enabled {
        let Some(index) = backups.iter().position(|item| item.name.eq_ignore_ascii_case(name))
        else {
            return Err(
                "找不到该服务的禁用记录，只能恢复通过启点禁用的服务；请到服务管理器中修改"
                    .to_string(),
            );
        };
        let backup = backups[index].clone();
        let start_value = if backup.delayed { "delayed-auto" } else { "auto" };
        run_sc_config(name, start_value)?;
        let (start, delayed) = service_config_start(name)
            .ok_or_else(|| "无法读取服务配置，恢复结果未确认".to_string())?;
        if start != 2 || (backup.delayed && !delayed) {
            return Err(format!(
                "服务恢复后回读校验不一致：Start={start}，延迟启动={}（期望 {}）",
                if delayed { "是" } else { "否" },
                if backup.delayed { "是" } else { "否" }
            ));
        }
        backups.remove(index);
        save_service_backups(base, &backups)?;
        Ok(())
    } else {
        let (start, delayed) = service_config_start(name)
            .ok_or_else(|| "无法读取服务启动配置，未做修改".to_string())?;
        if start != 2 {
            return Err(format!(
                "服务当前启动类型不是自动（注册表 Start={start}），未做修改"
            ));
        }
        let backup = ServiceBackup {
            name: name.to_string(),
            display_name: display_name.to_string(),
            delayed,
            at: crate::store::now_millis(),
        };
        backups.retain(|item| !item.name.eq_ignore_ascii_case(name));
        backups.push(backup);
        save_service_backups(base, &backups)?;
        if let Err(error) = run_sc_config(name, "disabled") {
            if service_config_start(name).map(|(value, _)| value != 4).unwrap_or(true) {
                backups.retain(|item| !item.name.eq_ignore_ascii_case(name));
                let _ = save_service_backups(base, &backups);
            }
            return Err(error);
        }
        let mut after = service_config_start(name);
        if after.map(|(value, _)| value != 4).unwrap_or(true) {
            std::thread::sleep(std::time::Duration::from_millis(200));
            after = service_config_start(name);
        }
        match after {
            Some((value, _)) if value == 4 => Ok(()),
            Some((value, _)) => Err(format!(
                "服务禁用后回读校验不一致：注册表 Start={value}（期望 4），已保留恢复记录"
            )),
            None => Err("服务禁用后无法回读配置，已保留恢复记录".to_string()),
        }
    }
}

#[cfg(windows)]
fn set_enabled_windows(
    base: &std::path::Path,
    id: &str,
    enabled: bool,
) -> Result<StartupScan, String> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, REG_BINARY};
    use winreg::{RegKey, RegValue};

    let (entries, _) = collect(true, Some(base));
    let entry = entries
        .into_iter()
        .find(|entry| entry.item.id == id)
        .ok_or_else(|| "启动项已不存在，请刷新后重试".to_string())?;

    if entry.item.source == "scheduledTask" {
        if !crate::optimize::is_elevated() {
            return Err(
                "修改计划任务需要管理员权限；请以管理员身份重新打开启点，或在任务计划程序中修改"
                    .to_string(),
            );
        }
        if entry.task_name.trim().is_empty() {
            return Err("无法定位计划任务名称，请刷新后重试".to_string());
        }
        toggle_scheduled_task(&entry.task_path, &entry.task_name, enabled)?;
        invalidate_probe_cache();
        let (entries, advanced_ok) = collect(true, Some(base));
        verify_startup_state(&entries, id, enabled)?;
        return Ok(StartupScan {
            items: entries.into_iter().map(|entry| entry.item).collect(),
            advanced_ok,
        });
    }

    if entry.item.source == "service" {
        if entry.service_name.trim().is_empty() {
            return Err("无法定位服务内部名称，请刷新后重试".to_string());
        }
        set_service_enabled(base, &entry.service_name, &entry.item.name, enabled)?;
        invalidate_probe_cache();
        let (entries, advanced_ok) = collect(true, Some(base));
        verify_startup_state(&entries, id, enabled)?;
        return Ok(StartupScan {
            items: entries.into_iter().map(|entry| entry.item).collect(),
            advanced_ok,
        });
    }

    if !entry.item.editable {
        return Err("这是只读启动项（一次性或组策略项），请在 Windows 中修改".to_string());
    }
    let is_user = entry.item.scope == "user";
    if !is_user && !crate::optimize::is_elevated() {
        return Err(
            "修改所有用户共用的启动项需要管理员权限；请以管理员身份重新打开启点，或在任务管理器中修改"
                .to_string(),
        );
    }

    let subkey = approval_subkey(entry.approval);
    let root = if is_user {
        HKEY_CURRENT_USER
    } else {
        HKEY_LOCAL_MACHINE
    };
    let (key, _) = RegKey::predef(root)
        .create_subkey(subkey)
        .map_err(|error| format!("无法写入启动项状态：{error}"))?;
    if enabled {
        let _ = key.delete_value(&entry.key_name);
    } else {
        let bytes = vec![3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        key.set_raw_value(
            &entry.key_name,
            &RegValue {
                bytes,
                vtype: REG_BINARY,
            },
        )
        .map_err(|error| format!("无法禁用启动项：{error}"))?;
    }

    let (entries, advanced_ok) = collect(true, Some(base));
    verify_startup_state(&entries, id, enabled)?;
    Ok(StartupScan {
        items: entries.into_iter().map(|entry| entry.item).collect(),
        advanced_ok,
    })
}

fn stable_id(source: &str, scope: &str, key: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in source
        .bytes()
        .chain(std::iter::once(b'|'))
        .chain(scope.bytes())
        .chain(std::iter::once(b'|'))
        .chain(key.bytes())
    {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("startup-{hash:016x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_category_uses_weighted_fields_and_boundaries() {
        let update = assess_startup(
            "Adobe Acrobat Update",
            "registry",
            Some(r"C:\Program Files\Adobe\Acrobat\Acrobat.exe"),
            Some("Adobe"),
            Some("Adobe Acrobat"),
        );
        assert_eq!(update.category, "updater");

        let wordpress = assess_startup("WordPress", "registry", None, None, None);
        assert_ne!(wordpress.category, "office");

        let wechat = assess_startup(
            "WeChat",
            "registry",
            Some(r"C:\Program Files\Tencent\WeChat\WeChat.exe"),
            Some("Tencent"),
            Some("WeChat"),
        );
        assert_eq!(wechat.category, "chat");
        assert_eq!(wechat.recommendation, "optional");
    }

    #[test]
    fn startup_recommendations_follow_category_and_source() {
        let security = assess_startup(
            "Huorong Security",
            "service",
            Some(r"C:\Program Files\Huorong\Sysdiag\bin\wsctrl.exe"),
            Some("Huorong"),
            None,
        );
        assert_eq!(security.category, "security");
        assert_eq!(security.recommendation, "keep");
        assert_eq!(security.impact, "high");

        let gaming = assess_startup("Steam", "registry", None, Some("Valve"), None);
        assert_eq!(gaming.category, "gaming");
        assert_eq!(gaming.recommendation, "disable");

        let sync = assess_startup("OneDrive", "registry", None, Some("Microsoft"), None);
        assert_eq!(sync.category, "sync");
        assert_eq!(sync.recommendation, "optional");

        let once = assess_startup("SomeTool", "runOnce", None, None, None);
        assert_eq!(once.recommendation, "optional");
        assert!(once.reason.contains("一次性"));
    }

    #[test]
    fn powershell_literals_escape_single_quotes() {
        assert_eq!(ps_single_quoted(r"\Adobe\Acrobat Update"), r"'\Adobe\Acrobat Update'");
        assert_eq!(ps_single_quoted(r"C:\O'Brien\Task"), r"'C:\O''Brien\Task'");
    }

    #[test]
    fn service_probe_deserializes_internal_name_and_start_mode() {
        let service: ProbeService = serde_json::from_str(
            r#"{"name":"Adobe Update","serviceName":"AdobeARMservice","startMode":"Auto","command":"C:\\Program Files\\Adobe\\armsvc.exe","description":"Adobe Acrobat Update Service","state":"Running"}"#,
        )
        .unwrap();
        assert_eq!(service.name, "Adobe Update");
        assert_eq!(service.service_name, "AdobeARMservice");
        assert_eq!(service.start_mode, "Auto");
        assert_eq!(service.state, "Running");
    }

    #[test]
    fn service_backups_round_trip() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|time| time.as_nanos())
            .unwrap_or_default();
        let base = std::env::temp_dir().join(format!(
            "qidian-service-backup-{}-{nanos}",
            std::process::id()
        ));
        let backups = vec![ServiceBackup {
            name: "AdobeARMservice".to_string(),
            display_name: "Adobe Acrobat Update Service".to_string(),
            delayed: true,
            at: 123,
        }];
        save_service_backups(&base, &backups).unwrap();
        let loaded = load_service_backups(&base);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].name, "AdobeARMservice");
        assert!(loaded[0].delayed);
        assert_eq!(loaded[0].at, 123);
        let _ = std::fs::remove_dir_all(&base);
    }
}

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// 显示/隐藏主窗口的默认全局快捷键。
pub const DEFAULT_HOTKEY_TOGGLE: &str = "Ctrl+Alt+Q";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AppSource {
    StartMenu,
    Desktop,
    AppPaths,
    Registry,
    Uwp,
    /// 来自 shell:AppsFolder 的应用入口（Windows 开始菜单的权威列表，
    /// 覆盖没有开始菜单快捷方式的 MSIX / 注册应用）。
    AppsFolder,
    /// 从 Program Files 等安装目录补扫到的程序（可选来源）。
    InstallDir,
    /// 用户拖入窗口手动添加的程序。
    Custom,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppEntry {
    pub id: String,
    pub name: String,
    pub category: String,
    pub publisher: Option<String>,
    pub version: Option<String>,
    pub source: AppSource,
    pub install_location: Option<String>,
    pub shortcut_path: Option<String>,
    pub launchable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LaunchTarget {
    Executable {
        path: String,
        args: Option<String>,
        workdir: Option<String>,
    },
    Shortcut {
        path: String,
    },
    Uwp {
        aumid: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedApp {
    pub entry: AppEntry,
    pub target: LaunchTarget,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanCache {
    /// 缓存结构版本；升级扫描逻辑后递增，让旧缓存自动重建一次。
    #[serde(default)]
    pub schema: u32,
    pub scanned_at: u64,
    pub apps: Vec<ScannedApp>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub phase: String,
    pub found: usize,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub apps: Vec<AppEntry>,
    pub scanned_at: u64,
    pub cached: bool,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    pub settings: Settings,
    pub apps: Vec<AppEntry>,
    pub scanned_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub builtin: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentEntry {
    pub id: String,
    pub at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupItem {
    pub id: String,
    pub name: String,
    pub command: String,
    pub source: String,
    pub scope: String,
    pub enabled: bool,
    pub editable: bool,
    /// 对开机速度的影响程度：high / medium / low。
    pub impact: String,
    /// 建议：keep（建议保留）/ disable（建议关闭）/ optional（可选）。
    pub recommendation: String,
    /// 可执行文件的发布者（读取版本信息得到），未知时为空。
    pub publisher: Option<String>,
    /// 解析出的可执行文件路径，用于分类与说明。
    pub path: Option<String>,
    /// 用途分类：security / input / driver / chat / sync / gaming / updater / remote / media / office / dev / system / other。
    pub category: String,
    /// 给出建议的原因说明。
    pub reason: String,
    /// 自动服务当前是否在运行（仅服务有值）。
    pub running: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupScan {
    pub items: Vec<StartupItem>,
    /// 计划任务与自动服务是否读取成功；失败时前端会提示只显示注册表与启动文件夹。
    pub advanced_ok: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessItem {
    pub pid: u32,
    pub name: String,
    pub path: Option<String>,
    pub memory_bytes: u64,
    /// 最近一次采样的 CPU 占整机百分比（0–100），由资源采样器填充。
    #[serde(default)]
    pub cpu_percent: u32,
    pub company: Option<String>,
    pub description: Option<String>,
    pub protected: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessTarget {
    pub pid: u32,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminateFailure {
    pub pid: u32,
    pub name: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminateReport {
    pub terminated: u32,
    pub failed: Vec<TerminateFailure>,
}

/// 自定义主题调色板：浅色 / 深色分别设置背景、面板与文字色，并附带形状参数。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomPalette {
    pub bg_light: String,
    pub bg_dark: String,
    pub panel_light: String,
    pub panel_dark: String,
    pub text_light: String,
    pub text_dark: String,
    pub radius: u32,
    pub panel_opacity: u32,
    pub blur: u32,
    pub icon_size: u32,
}

impl Default for CustomPalette {
    fn default() -> Self {
        Self {
            bg_light: "#f2f3f5".to_string(),
            bg_dark: "#131315".to_string(),
            panel_light: "#ffffff".to_string(),
            panel_dark: "#1f1f22".to_string(),
            text_light: "#17181b".to_string(),
            text_dark: "#f2f2f4".to_string(),
            radius: 12,
            panel_opacity: 78,
            blur: 26,
            icon_size: 44,
        }
    }
}

/// 用户上传的壁纸元数据；像素文件保存在数据目录的 wallpapers 下。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WallpaperAsset {
    pub id: String,
    pub name: String,
    pub added_at: u64,
    pub bytes: u64,
}

impl Default for WallpaperAsset {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            added_at: 0,
            bytes: 0,
        }
    }
}

/// 用户保存的外观方案：主题、配色、壁纸与形状参数一次性还原。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomTheme {
    pub id: String,
    pub name: String,
    pub theme: String,
    pub preset: String,
    pub accent: String,
    pub custom_accent: String,
    pub wallpaper: String,
    pub wallpaper_image: String,
    pub wallpaper_asset: String,
    pub wallpaper_fit: String,
    pub wallpaper_x: u32,
    pub wallpaper_y: u32,
    pub wallpaper_zoom: u32,
    pub wallpaper_opacity: u32,
    pub wallpaper_blur: u32,
    pub wallpaper_dim: u32,
    pub corners: String,
    pub blur: String,
    pub color_mode: String,
    pub density: String,
    pub palette: CustomPalette,
}

impl Default for CustomTheme {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            theme: "win11".to_string(),
            preset: "default".to_string(),
            accent: "blue".to_string(),
            custom_accent: "#1b62d6".to_string(),
            wallpaper: "none".to_string(),
            wallpaper_image: String::new(),
            wallpaper_asset: String::new(),
            wallpaper_fit: "cover".to_string(),
            wallpaper_x: 50,
            wallpaper_y: 50,
            wallpaper_zoom: 100,
            wallpaper_opacity: 60,
            wallpaper_blur: 0,
            wallpaper_dim: 0,
            corners: "soft".to_string(),
            blur: "standard".to_string(),
            color_mode: "system".to_string(),
            density: "cozy".to_string(),
            palette: CustomPalette::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub schema_version: u32,
    pub theme: String,
    pub theme_preset: String,
    pub color_mode: String,
    pub accent: String,
    pub custom_accent: String,
    pub density: String,
    pub corners: String,
    pub blur: String,
    pub wallpaper: String,
    pub wallpaper_image: String,
    pub wallpaper_asset: String,
    pub wallpaper_library: Vec<WallpaperAsset>,
    pub wallpaper_fit: String,
    pub wallpaper_x: u32,
    pub wallpaper_y: u32,
    pub wallpaper_zoom: u32,
    pub wallpaper_opacity: u32,
    pub wallpaper_blur: u32,
    pub wallpaper_dim: u32,
    pub custom_palette: CustomPalette,
    pub custom_themes: Vec<CustomTheme>,
    pub low_power: bool,
    pub scan_uwp: bool,
    pub include_system_apps: bool,
    /// 补扫 Program Files 等安装目录，找出没有快捷方式 / 注册表记录的绿色软件。
    pub scan_install_dirs: bool,
    pub auto_refresh_hours: u32,
    pub memory_mode: String,
    pub memory_level: String,
    pub memory_low_percent: u32,
    pub memory_recover_percent: u32,
    pub memory_smart_thresholds: bool,
    pub memory_interval_sec: u32,
    pub memory_adaptive_interval: bool,
    pub memory_trim_working_set: bool,
    pub memory_trim_scope: String,
    /// 释放力度：gentle / balanced / deep，控制单次应用数量、冷却与目标回收量。
    pub memory_trim_depth: String,
    /// 是否启用趋势预测，在即将越过降档阈值时提前切换档位。
    pub memory_predictive: bool,
    pub memory_idle_trim: bool,
    pub memory_drop_icons: bool,
    pub memory_pause_fullscreen: bool,
    pub memory_power_aware: bool,
    /// 「全部应用」释放工作集时跳过的应用（进程名小写，不含 .exe）。
    pub memory_skip_apps: Vec<String>,
    /// 定时自动释放工作集的间隔（分钟），0 表示关闭。
    pub memory_scheduled_trim_min: u32,
    pub hotkey_toggle: String,
    pub app_hotkeys: HashMap<String, String>,
    /// 是否启用「双击 Ctrl 唤出窗口」的低级键盘钩子。
    pub double_ctrl_enabled: bool,
    /// 全屏（游戏、播放器、演示）时暂停全部全局快捷键，把按键交还给前台程序。
    #[serde(default = "default_true")]
    pub hotkey_pause_fullscreen: bool,
    /// 这些应用在前台时暂停全部全局快捷键（进程名小写，不含 .exe）。
    #[serde(default)]
    pub hotkey_pause_apps: Vec<String>,
    pub close_to_tray: bool,
    pub tray_quick_apps: bool,
    /// 托盘快捷启动中明确选择的常用应用（最多 6 个）；为空时回退到固定 / 最近使用。
    #[serde(default)]
    pub tray_quick_app_ids: Vec<String>,
    /// 检查到新版本后是否在后台下载并在不使用时自动安装。
    #[serde(default = "default_true")]
    pub auto_download_updates: bool,
    pub cleanup_recycle_bin: bool,
    pub categories: Vec<Category>,
    pub overrides: HashMap<String, String>,
    pub pinned: Vec<String>,
    pub recent: Vec<RecentEntry>,
    /// 每个应用的启动次数，用于启动台「常用优先」排序。
    #[serde(default)]
    pub usage: HashMap<String, u32>,
    pub hidden: Vec<String>,
}

fn default_true() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            schema_version: 1,
            theme: "win11".to_string(),
            theme_preset: "default".to_string(),
            color_mode: "system".to_string(),
            accent: "blue".to_string(),
            custom_accent: "#1b62d6".to_string(),
            density: "cozy".to_string(),
            corners: "soft".to_string(),
            blur: "standard".to_string(),
            wallpaper: "none".to_string(),
            wallpaper_image: String::new(),
            wallpaper_asset: String::new(),
            wallpaper_library: Vec::new(),
            wallpaper_fit: "cover".to_string(),
            wallpaper_x: 50,
            wallpaper_y: 50,
            wallpaper_zoom: 100,
            wallpaper_opacity: 60,
            wallpaper_blur: 0,
            wallpaper_dim: 0,
            custom_palette: CustomPalette::default(),
            custom_themes: Vec::new(),
            low_power: false,
            scan_uwp: true,
            include_system_apps: false,
            scan_install_dirs: false,
            auto_refresh_hours: 12,
            memory_mode: "auto".to_string(),
            memory_level: "normal".to_string(),
            memory_low_percent: 85,
            memory_recover_percent: 60,
            memory_smart_thresholds: true,
            memory_interval_sec: 60,
            memory_adaptive_interval: true,
            memory_trim_working_set: true,
            memory_trim_scope: "self".to_string(),
            memory_trim_depth: "balanced".to_string(),
            memory_predictive: true,
            memory_idle_trim: true,
            memory_drop_icons: true,
            memory_pause_fullscreen: true,
            memory_power_aware: true,
            memory_skip_apps: Vec::new(),
            memory_scheduled_trim_min: 0,
            hotkey_toggle: DEFAULT_HOTKEY_TOGGLE.to_string(),
            app_hotkeys: HashMap::new(),
            double_ctrl_enabled: false,
            hotkey_pause_fullscreen: true,
            hotkey_pause_apps: Vec::new(),
            close_to_tray: true,
            tray_quick_apps: true,
            tray_quick_app_ids: Vec::new(),
            auto_download_updates: true,
            cleanup_recycle_bin: true,
            categories: default_categories(),
            overrides: HashMap::new(),
            pinned: Vec::new(),
            recent: Vec::new(),
            usage: HashMap::new(),
            hidden: Vec::new(),
        }
    }
}

pub fn default_categories() -> Vec<Category> {
    vec![
        category("dev", "开发工具"),
        category("office", "办公协作"),
        category("design", "设计创作"),
        category("media", "影音娱乐"),
        category("game", "游戏"),
        category("social", "社交通讯"),
        category("network", "网络浏览"),
        category("security", "安全工具"),
        category("system", "系统工具"),
        category("other", "其他"),
    ]
}

fn category(id: &str, name: &str) -> Category {
    Category {
        id: id.to_string(),
        name: name.to_string(),
        builtin: true,
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ScanOptions {
    pub scan_uwp: bool,
    pub include_system_apps: bool,
    pub scan_install_dirs: bool,
}

export type ThemeId = "win11" | "miuix" | "macos" | "mono" | "custom";
export type ThemePresetId =
  | "default"
  | "ocean"
  | "forest"
  | "sunset"
  | "lavender"
  | "sakura"
  | "nebula"
  | "mint"
  | "graphite"
  | "coffee"
  | "aurora"
  | "peach";
export type ColorMode = "system" | "light" | "dark";
export type AccentId = "blue" | "violet" | "orange" | "green" | "rose" | "cyan" | "amber" | "slate";
/** 强调色可以是预设，也可以是用户自定义的十六进制颜色。 */
export type AccentChoice = AccentId | "custom";
export type WallpaperId = "none" | "aurora" | "dusk" | "sea" | "nebula" | "dots" | "grid" | "custom";
/** 自定义图片壁纸的铺放方式。 */
export type WallpaperFit = "cover" | "contain" | "tile" | "stretch";
export type CornerStyle = "soft" | "sharp" | "round";
export type BlurLevel = "off" | "standard" | "strong";
export type Density = "cozy" | "compact";
export type SortMode = "name" | "recent" | "frequent";
export type ViewMode = "grid" | "list";

export type AppSource =
  | "startMenu"
  | "desktop"
  | "appPaths"
  | "registry"
  | "uwp"
  | "appsFolder"
  | "installDir"
  | "custom";
export type MemoryMode = "auto" | "custom" | "manual";
export type MemoryLevel = "low" | "normal";
export type MemoryTrimScope = "self" | "system";
/** 释放力度：温和（少而准）/ 均衡 / 深度（多应用、更短冷却）。 */
export type MemoryTrimDepth = "gentle" | "balanced" | "deep";
export type MemoryPressureLevel = "ample" | "balanced" | "strained" | "critical";
export type MemoryTrend = "rising" | "falling" | "stable";
export type NavKey = "all" | "recent" | "pinned" | string;

export interface Category {
  id: string;
  name: string;
  builtin?: boolean;
}

export interface MockVisual {
  glyph: string;
  tone: string;
}

export interface AppEntry {
  id: string;
  name: string;
  category: string;
  publisher?: string | null;
  version?: string | null;
  source: AppSource;
  installLocation?: string | null;
  shortcutPath?: string | null;
  launchable: boolean;
  visual?: MockVisual;
}

export interface RecentEntry {
  id: string;
  at: number;
}

/** 用户保存的外观方案：一次性还原整套视觉参数。 */
export interface CustomTheme {
  id: string;
  name: string;
  theme: ThemeId;
  preset: ThemePresetId;
  accent: AccentChoice;
  customAccent: string;
  wallpaper: WallpaperId;
  wallpaperImage: string;
  wallpaperAsset: string;
  wallpaperFit: WallpaperFit;
  wallpaperX: number;
  wallpaperY: number;
  wallpaperZoom: number;
  wallpaperOpacity: number;
  wallpaperBlur: number;
  wallpaperDim: number;
  corners: CornerStyle;
  blur: BlurLevel;
  colorMode: ColorMode;
  density: Density;
  palette: CustomPalette;
}

/** 自定义主题的调色板与形状参数。 */
export interface CustomPalette {
  bgLight: string;
  bgDark: string;
  panelLight: string;
  panelDark: string;
  textLight: string;
  textDark: string;
  radius: number;
  panelOpacity: number;
  blur: number;
  iconSize: number;
}

/** 本地壁纸库中的一张图片（像素文件由后端保存在数据目录）。 */
export interface WallpaperAsset {
  id: string;
  name: string;
  addedAt: number;
  bytes: number;
}

export interface Settings {
  schemaVersion: number;
  theme: ThemeId;
  themePreset: ThemePresetId;
  colorMode: ColorMode;
  accent: AccentChoice;
  /** 自定义强调色的十六进制值，仅在 accent === "custom" 时生效。 */
  customAccent: string;
  density: Density;
  /** 圆角档位：跟随主题 / 直角 / 大圆角。 */
  corners: CornerStyle;
  /** 面板模糊档位：关闭 / 标准 / 加强。 */
  blur: BlurLevel;
  wallpaper: WallpaperId;
  /** 自定义壁纸的 data URL（兼容旧配置），仅 wallpaper === "custom" 时生效。 */
  wallpaperImage: string;
  /** 当前使用的壁纸库图片 id；为空时回落到 wallpaperImage。 */
  wallpaperAsset: string;
  wallpaperLibrary: WallpaperAsset[];
  wallpaperFit: WallpaperFit;
  wallpaperX: number;
  wallpaperY: number;
  wallpaperZoom: number;
  wallpaperOpacity: number;
  wallpaperBlur: number;
  wallpaperDim: number;
  customPalette: CustomPalette;
  customThemes: CustomTheme[];
  lowPower: boolean;
  scanUwp: boolean;
  includeSystemApps: boolean;
  scanInstallDirs: boolean;
  autoRefreshHours: number;
  memoryMode: MemoryMode;
  memoryLevel: MemoryLevel;
  memoryLowPercent: number;
  memoryRecoverPercent: number;
  memorySmartThresholds: boolean;
  memoryIntervalSec: number;
  memoryAdaptiveInterval: boolean;
  memoryTrimWorkingSet: boolean;
  memoryTrimScope: MemoryTrimScope;
  memoryTrimDepth: MemoryTrimDepth;
  memoryPredictive: boolean;
  memoryIdleTrim: boolean;
  memoryDropIcons: boolean;
  memoryPauseFullscreen: boolean;
  memoryPowerAware: boolean;
  /** 「全部应用」释放时跳过的应用（进程名小写，不含 .exe）。 */
  memorySkipApps: string[];
  /** 定时自动释放间隔（分钟），0 表示关闭。 */
  memoryScheduledTrimMin: number;
  hotkeyToggle: string;
  appHotkeys: Record<string, string>;
  /** 是否启用「双击 Ctrl 唤出窗口」；与后端 settings.doubleCtrlEnabled 同步。 */
  doubleCtrlEnabled: boolean;
  /** 全屏（游戏、播放器、演示）时暂停全局快捷键。 */
  hotkeyPauseFullscreen: boolean;
  /** 这些应用在前台时暂停全局快捷键（进程名小写，不含 .exe）。 */
  hotkeyPauseApps: string[];
  closeToTray: boolean;
  trayQuickApps: boolean;
  /** 托盘快捷启动中明确选择的常用应用（最多 6 个）；为空时回退到固定 / 最近使用。 */
  trayQuickAppIds: string[];
  /** 检查到新版本后自动下载并安装。 */
  autoDownloadUpdates: boolean;
  cleanupRecycleBin: boolean;
  categories: Category[];
  overrides: Record<string, string>;
  pinned: string[];
  recent: RecentEntry[];
  /** 每个应用的启动次数，用于「常用优先」排序。 */
  usage?: Record<string, number>;
  hidden: string[];
}

export interface Bootstrap {
  settings: Settings;
  apps: AppEntry[];
  scannedAt: number | null;
}

export interface MemoryLastAction {
  reason: string;
  detail?: string;
  at: number;
  releasedBytes: number;
  level: MemoryLevel;
}

/** 压力评分的四项原始分（0–100）与趋势加分（0–12）。 */
export interface MemoryPressureComponents {
  threshold: number;
  absolute: number;
  headroom: number;
  commit: number;
  trend: number;
}

/** 最近一次策略判断：为什么切换 / 保持，以及是否被冷却或预测影响。 */
export interface MemoryPolicyDecision {
  at: number;
  trigger: string;
  summary: string;
  targetLevel: MemoryLevel;
  changed: boolean;
  blockedByCooldown: boolean;
  cooldownRemainingSec: number;
  nextIntervalSec: number;
}

export interface MemorySeriesPoint {
  at: number;
  used: number;
  score: number;
}

export interface MemoryTrimItem {
  app: string;
  processes: number;
  beforeBytes: number;
  afterBytes: number;
  freedBytes: number;
  priority: number;
}

/** 一次工作集释放的完整报告：选了谁、跳过多少、实际释放多少。 */
export interface MemoryTrimReport {
  at: number;
  /** 释放前后系统实际可用内存。 */
  availableBeforeBytes?: number;
  availableAfterBytes?: number;
  scope: "self" | "system" | "app" | "selected";
  source: string;
  depth: MemoryTrimDepth;
  selfBytes: number;
  systemBytes: number;
  reclaimedBytes: number;
  expectedBytes: number;
  scannedApps: number;
  eligibleApps: number;
  skippedProtected: number;
  /** 自动候选因前台应用组保护而跳过的数量。 */
  skippedForeground: number;
  skippedCooldown: number;
  skippedSmall: number;
  selectedApps: number;
  trimmedApps: number;
  trimmedProcesses: number;
  failedProcesses: number;
  budgetApps: number;
  targetBytes: number;
  durationMs: number;
  limitedReason: string | null;
  items: MemoryTrimItem[];
}

/** 按优先级排序的候选应用；数字越大越值得优先释放。 */
export interface MemoryCandidate {
  key: string;
  processes: number;
  workingSetBytes: number;
  reclaimableBytes: number;
  priority: number;
  protected: boolean;
  /** 当前前台应用组：自动释放跳过，手动选择仍可释放。 */
  foreground: boolean;
  inCooldown: boolean;
  cooldownRemainingSec: number;
  selected: boolean;
  predictedYieldPercent: number;
}

export interface MemoryCandidatePlan {
  depth: MemoryTrimDepth;
  maxApps: number;
  cooldownSec: number;
  targetBytes: number;
  candidates: MemoryCandidate[];
  selectedCount: number;
  estimatedReclaimBytes: number;
}

/** 单日内存统计（近 7 天）。 */
export interface MemoryDayStat {
  date: string;
  releasedBytes: number;
  adjustCount: number;
  trimCount: number;
  peakPercent: number;
  minAvailBytes: number;
  today: boolean;
}

export interface MemoryStatus {
  mode: MemoryMode;
  level: MemoryLevel;
  monitor: "event" | "timer" | "off";
  trimWorkingSet: boolean;
  trimScope: MemoryTrimScope;
  trimDepth: MemoryTrimDepth;
  predictive: boolean;
  idleTrim: boolean;
  scheduledTrimMin: number;
  scheduledTrimNextSec: number;
  effectiveIntervalSec: number;
  fullscreenPaused: boolean;
  powerSource: "ac" | "battery" | "unknown";
  batteryPercent: number | null;
  powerAware: boolean;
  effectiveLowPercent: number;
  effectiveRecoverPercent: number;
  smartThresholds: boolean;
  emergencyLow: boolean;
  pressureScore: number;
  pressureLevel: MemoryPressureLevel;
  pressureComponents: MemoryPressureComponents;
  smoothedUsedPercent: number;
  reserveBytes: number;
  trend: MemoryTrend;
  trendSlopePerMin: number;
  trendConfidence: number;
  forecastUsedPercent: number;
  forecastHorizonSec: number;
  trendGuard: boolean;
  canRecover: boolean;
  systemTotalBytes: number;
  systemAvailBytes: number;
  systemUsedPercent: number;
  systemCommitTotalBytes: number;
  systemCommitAvailBytes: number;
  systemCommitUsedPercent: number;
  commitPressure: boolean;
  userIdleSeconds: number;
  selfWorkingSetBytes: number;
  selfPrivateBytes: number;
  series: MemorySeriesPoint[];
  decision: MemoryPolicyDecision | null;
  lastTrim: MemoryTrimReport | null;
  lastAction: MemoryLastAction | null;
  history: MemoryLastAction[];
  totalReleasedBytes: number;
  todayReleasedBytes: number;
  /** 今日内存使用率峰值、最低可用内存与调节次数。 */
  todayPeakPercent: number;
  todayMinAvailBytes: number;
  todayAdjustCount: number;
  adjustCount: number;
  week: MemoryDayStat[];
}

export interface ScanProgress {
  phase: string;
  found: number;
  percent: number;
}

export interface ScanResult {
  apps: AppEntry[];
  scannedAt: number;
  cached: boolean;
  durationMs?: number;
}

export interface LaunchResult {
  ok: boolean;
  error?: string;
}

/** 启动选项：管理员启动走独立的后端命令。 */
export interface LaunchOptions {
  admin?: boolean;
}

export interface IconMap {
  [id: string]: string;
}

/** 图标预热按批返回：processed 为本批处理数，pending 为仍待处理数。 */
export interface WarmIconsResult {
  processed: number;
  pending: number;
}

export type StartupSource =
  | "registry"
  | "runOnce"
  | "policy"
  | "startupFolder"
  | "scheduledTask"
  | "service";
export type StartupScope = "user" | "machine";

export type StartupCategory =
  | "security"
  | "input"
  | "driver"
  | "chat"
  | "sync"
  | "gaming"
  | "updater"
  | "remote"
  | "media"
  | "office"
  | "dev"
  | "system"
  | "other";

export interface StartupItem {
  id: string;
  name: string;
  command: string;
  source: StartupSource;
  scope: StartupScope;
  enabled: boolean;
  editable: boolean;
  impact: "high" | "medium" | "low";
  recommendation: "keep" | "disable" | "optional";
  /** 可执行文件的发布者（读取版本信息得到）。 */
  publisher?: string | null;
  /** 解析出的可执行文件路径。 */
  path?: string | null;
  /** 用途分类。 */
  category?: StartupCategory;
  /** 给出建议的原因说明。 */
  reason?: string;
  /** 自动服务当前是否正在运行。 */
  running?: boolean | null;
}

export interface StartupScan {
  items: StartupItem[];
  advancedOk: boolean;
}

export interface CleanupCandidate {
  id: string;
  name: string;
  path: string;
  root: string;
  kind: "install" | "data";
  sizeBytes: number;
  files: number;
  lastModified: number;
  referenced: boolean;
  /** 用户标记为忽略后不再算作疑似残留。 */
  ignored: boolean;
}

export interface CleanupScan {
  candidates: CleanupCandidate[];
  references: number;
  roots: string[];
  scannedDirs: number;
  suspects: number;
  ignoredCount: number;
  totalBytes: number;
  advancedOk: boolean;
}

export interface LockedProcess {
  pid: number;
  /** 可执行文件名；取不到时为空串。 */
  name: string;
}

export interface CleanupDeleteReport {
  freedBytes: number;
  files: number;
  deleted: string[];
  recycled: boolean;
  /** 已安排下次重启后删除的路径。 */
  pendingReboot: string[];
  errors: string[];
  /** 删除失败时仍占用目标的进程；无失败或取不到时为空数组。 */
  locked: LockedProcess[];
}

/** 检查更新返回的版本信息；null 表示已是最新版本。 */
export interface UpdateInfo {
  version: string;
  currentVersion: string;
  notes: string;
  date: string;
}

/** 更新下载进度：downloadedBytes 为累计已下载字节，contentLength 未知时为 0。 */
export interface UpdateProgress {
  downloadedBytes: number;
  contentLength: number;
  /** 当前估算下载速度（字节/秒）。 */
  speedBytesPerSec?: number;
  /** 预计剩余秒数；已接近完成或速度未知时为空。 */
  etaSeconds?: number | null;
  /** 当前提供下载的来源域名。 */
  source?: string | null;
}

export interface CleanupApp {
  id: string;
  name: string;
  publisher?: string | null;
  version?: string | null;
  installLocation?: string | null;
  sizeBytes: number;
  scope: string;
  iconPath?: string | null;
  quiet: boolean;
  uninstallable: boolean;
  /** 注册表 InstallDate 原始值（通常为 YYYYMMDD）。 */
  installDate?: string | null;
  /** 已登记的安装目录是否存在。 */
  installMissing?: boolean;
  /** 当前运行中的相关进程数量。 */
  runningProcesses?: number;
}

/** 安装目录与关联数据目录的实测占用。 */
export interface CleanupAppMeasure {
  id: string;
  sizeBytes: number;
  files: number;
  /** 关联数据目录（LocalAppData / Roaming / ProgramData）实测占用。 */
  dataBytes?: number;
  dataFiles?: number;
}

export interface CleanupDataDir {
  path: string;
  sizeBytes: number;
  files: number;
}

export interface CleanupAppDetail {
  id: string;
  name: string;
  publisher?: string | null;
  version?: string | null;
  scope: string;
  installLocation?: string | null;
  installDate?: string | null;
  folderSize: number;
  folderFiles: number;
  folderModified: number;
  dataDirs: CleanupDataDir[];
  registryKey: string;
  uninstallCommand?: string | null;
  quietCommand?: string | null;
  uninstallable: boolean;
}

export interface CleanupRegistryOrphan {
  id: string;
  name: string;
  publisher?: string | null;
  version?: string | null;
  keyPath: string;
  scope: string;
  installLocation?: string | null;
  reason: string;
}

export interface CleanupRegistryDeleteReport {
  removed: string[];
  errors: string[];
}

export interface CleanupUninstallRecord {
  at: number;
  appName: string;
  freedBytes: number;
  files: number;
  removedDirs: number;
  /** 卸载后自动清理的失效快捷方式数量；旧记录缺失按 0 处理。 */
  removedShortcuts?: number;
  registryRemoved: boolean;
  exitCode: number | null;
  timedOut: boolean;
  ok: boolean;
}

export interface UninstallReport {
  appName: string;
  exitCode: number | null;
  timedOut: boolean;
  removedDirs: string[];
  /** 同时清理的关联数据目录。 */
  removedDataDirs: string[];
  freedBytes: number;
  files: number;
  registryRemoved: boolean;
  errors: string[];
  /** 卸载后仍占用安装目录、导致删除失败的进程；无失败时为空数组。 */
  locked: LockedProcess[];
  /** 卸载并清理后复检仍存在的安装目录 / 关联数据目录。 */
  remainingDirs?: string[];
  remainingDataDirs?: string[];
  leftoverBytes?: number;
  leftoverFiles?: number;
  registryEntryRemaining?: boolean;
  /** 卸载后已自动清理的失效快捷方式路径。 */
  removedShortcuts?: string[];
  /** 仍未能自动清理的失效快捷方式路径。 */
  remainingShortcuts?: string[];
}

/** 一条全局快捷键的注册结果：id 为 "toggle" 或 "app:<应用 id>"。 */
export interface HotkeyStatusEntry {
  id: string;
  accelerator: string;
  ok: boolean;
  /** 失败原因；成功时为空。 */
  reason?: string | null;
}

export type HotkeyStatus = HotkeyStatusEntry[];

/** 快捷键避让状态：全屏或指定应用在前台时暂停全部全局快捷键。 */
export interface HotkeyPauseState {
  paused: boolean;
  /** 触发原因：fullscreen（全屏）或 app（指定应用）。 */
  reason?: string | null;
  /** 触发暂停的前台进程名（不含 .exe）。 */
  app?: string | null;
}

/** 当前有可见窗口的应用，供选择避让的应用。 */
export interface HotkeyWindowApp {
  exe: string;
  title: string;
}

/** 失效快捷方式（.lnk / .url）的扫描结果。 */
export interface BrokenShortcut {
  path: string;
  name: string;
  /** 快捷方式当前指向的目标；为空时表示没有目标。 */
  target: string | null;
  reason: string;
  kind: "lnk" | "url";
}

/** 新建快捷方式的目标位置。 */
export type ShortcutLocation = "desktop" | "startMenu" | "sameFolder";

export interface CreateShortcutSpec {
  target: string;
  args?: string;
  workdir?: string;
  icon?: string;
  name: string;
  location: ShortcutLocation;
  runAsAdmin: boolean;
}

export interface ProcessItem {
  pid: number;
  name: string;
  path?: string | null;
  memoryBytes: number;
  /** 最近一次 320ms 窗口采样的 CPU 占整机百分比（0–100）。 */
  cpuPercent?: number;
  company?: string | null;
  description?: string | null;
  protected: boolean;
}

export interface ProcessTarget {
  pid: number;
  name: string;
}

export interface TerminateFailure {
  pid: number;
  name: string;
  error: string;
}

export interface TerminateReport {
  terminated: number;
  failed: TerminateFailure[];
}

export interface CategoryMeta {
  color: string;
  glyph: string;
}

export type ModuleId =
  | "background"
  | "performance"
  | "optimize"
  | "memory"
  | "cleanup"
  | "boot";

export interface ModuleStatus {
  id: ModuleId;
  name: string;
  version: string;
  description: string;
  features: string[];
  installed: boolean;
  installedAt: number | null;
  sizeBytes: number;
  runtime: string;
  /** 已安装版本；未安装为 null。 */
  installedVersion: string | null;
  /** 已安装且已安装版本与内置最新版本不一致。 */
  updatable: boolean;
  /** install.json 缺失或损坏，需要重新安装。 */
  needsReinstall: boolean;
  /** 依赖的插件 id，可能为空。 */
  dependencies: string[];
  /** 中文权限短句，如「修改注册表」。 */
  permissions: string[];
  /** 是否常驻线程/钩子/托盘。 */
  resident: boolean;
}

export interface PerfModuleStatus {
  installed: boolean;
  installedVersion: string | null;
  availableVersion: string;
  installedAt: number | null;
  sizeBytes: number;
  path: string | null;
  updateAvailable: boolean;
}

export interface PerfMemoryInfo {
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  /** 提交内存（物理内存 + 页面文件）。 */
  commitUsedBytes: number;
  commitTotalBytes: number;
}

export interface PerfDiskInfo {
  drive: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  system: boolean;
}

export interface PerfCpuInfo {
  name: string;
  logical: number;
  usagePercent: number;
}

export interface PerfPhysicalDisk {
  name: string;
  mediaType: string;
  health: string;
  sizeBytes: number;
}

export interface PerfHog {
  pid: number;
  name: string;
  cpuPercent: number;
  memoryBytes: number;
  protected: boolean;
}

export interface PerfScorePoint {
  at: number;
  score: number;
}

export interface PerfCleanRecord {
  at: number;
  freedBytes: number;
  files: number;
}

export interface PerfPowerInfo {
  guid: string;
  name: string;
  error?: string | null;
}

export interface HibernateInfo {
  enabled: boolean;
  /** hiberfil.sys 当前占用字节数；不存在时为 0。 */
  hiberfilBytes: number;
  /** 系统盘当前可用字节数。 */
  diskFreeBytes: number;
  elevated: boolean;
}

export interface HibernateResult {
  info: HibernateInfo;
  freedBytes: number;
  message: string;
}

export interface PerfOsInfo {
  caption: string;
  version: string;
  build: string;
  uptimeSeconds: number;
}

export interface PerfIssue {
  id: "memory" | "disk" | "startup" | "ok" | string;
  title: string;
  detail: string;
  severity: "high" | "medium" | "low" | "ok" | string;
  /** 这一项扣掉的分数；0 表示只是提示。 */
  points: number;
}

/** 评分构成：每个维度的得分与满分。 */
export interface PerfScorePart {
  id: string;
  label: string;
  points: number;
  maxPoints: number;
  detail: string;
}

/** 体检项：逐项列出正常 / 注意 / 异常与建议动作。 */
export interface PerfCheck {
  id: string;
  label: string;
  status: "ok" | "info" | "warn" | "bad" | string;
  value: string;
  detail: string;
  /** 建议动作：background / temp / optimize / 空 */
  action: string;
}

export interface PerfBattery {
  present: boolean;
  acOnline: boolean;
  percent: number | null;
  charging: boolean;
  timeRemainingMin: number | null;
}

export interface PerfSystemInfo {
  memory: PerfMemoryInfo;
  cpu: PerfCpuInfo;
  disk: PerfDiskInfo;
  disks: PerfDiskInfo[];
  physicalDisks: PerfPhysicalDisk[];
  hogs: PerfHog[];
  power: PerfPowerInfo;
  os: PerfOsInfo;
  startupTotal: number;
  startupEnabled: number;
  score: number;
  scoreLabel: string;
  issues: PerfIssue[];
  scoreParts: PerfScorePart[];
  checks: PerfCheck[];
  battery?: PerfBattery | null;
  history: PerfScorePoint[];
  cleanupTotalBytes: number;
  cleanupCount: number;
  lastCleanAt: number | null;
  recentCleans: PerfCleanRecord[];
}

export interface PerfTempCategory {
  id: string;
  name: string;
  path: string;
  bytes: number;
  files: number;
  accessible: boolean;
  errors: number;
  error?: string | null;
}

export interface PerfTempScan {
  categories: PerfTempCategory[];
  totalBytes: number;
  totalFiles: number;
  days: number;
}

export interface DiskUsageEntry {
  path: string;
  name: string;
  bytes: number;
  files: number;
  /** 根目录下的单个文件（如 pagefile.sys / hiberfil.sys）为 true。 */
  isFile?: boolean;
}

export interface DiskUsageFile {
  path: string;
  name: string;
  bytes: number;
}

export interface DiskUsageScan {
  drive: string;
  /** 当前查看的目录路径；顶层为盘符根目录。 */
  currentPath?: string;
  totalBytes: number;
  usedBytes: number;
  entries: DiskUsageEntry[];
  /** 扫描大目录时发现的占用最大文件，按大小降序。 */
  largeFiles?: DiskUsageFile[];
}

export interface PerfCleanCategory {
  id: string;
  name: string;
  /** 本次立即释放的字节数。 */
  freedBytes: number;
  files: number;
  failed: number;
  /** 已安排下次重启后删除的对象数。 */
  pendingReboot: number;
  /** 仅安排重启后删除、尚未释放的字节数。 */
  pendingBytes?: number;
  /** 清理后复扫该分类仍剩余的匹配内容。 */
  remainingBytes?: number;
  remainingFiles?: number;
  error?: string | null;
}

export interface PerfCleanResult {
  freedBytes: number;
  files: number;
  failed: number;
  pendingReboot: number;
  pendingBytes?: number;
  remainingBytes?: number;
  remainingFiles?: number;
  /** 清理前后系统盘实际可用空间。 */
  diskFreeBefore?: number;
  diskFreeAfter?: number;
  categories: PerfCleanCategory[];
}

export interface OptimizeValueInfo {
  hive: string;
  path: string;
  name: string;
  target: number;
  current: number | null;
  error?: string | null;
}

export type OptimizeState = "applied" | "default" | "custom" | "unknown";

export interface OptimizeItem {
  id: string;
  group: "safe" | "advanced" | string;
  /** 类别：privacy（隐私与通知）/ performance（性能）/ services（服务）/ updates（更新与安装）。 */
  category: "privacy" | "performance" | "services" | "updates" | string;
  name: string;
  description: string;
  /** 风险等级：低 / 中 / 高。 */
  risk: "low" | "medium" | "high" | string;
  /** 一句话影响说明。 */
  impact: string;
  /** 是否需重启（或重新登录/开机）才能生效。 */
  requiresRestart: boolean;
  requiresAdmin: boolean;
  state: OptimizeState | string;
  backedUp: boolean;
  available: boolean;
  unavailableReason?: string | null;
  applies: string;
  /** 实际收益方向：performance / quiet / privacy / updates / network。 */
  benefit?: string;
  /** 实际效果评估：high / medium / low。 */
  effectiveness?: string;
  /** 是否属于智能优化推荐集合。 */
  recommended?: boolean;
  values: OptimizeValueInfo[];
}

/** 优化前后的策略状态快照。 */
export interface OptimizeEffectStats {
  applied: number;
  available: number;
  recommendedApplied: number;
  recommendedAvailable: number;
  highEffectApplied: number;
  highEffectAvailable: number;
  servicesDisabled: number;
  servicesAvailable: number;
  pendingRestart: number;
  backedUp: number;
  byBenefit: Record<string, number>;
  byBenefitAvailable: Record<string, number>;
}

export interface OptimizeSkip {
  id: string;
  reason: string;
}

/** 单项执行结果：durationMs 供结果区展示耗时排行。 */
export interface OptimizeOutcomeItem {
  id: string;
  ok: boolean;
  durationMs: number;
  reason?: string;
}

export interface OptimizeOutcome {
  changed: string[];
  skipped: OptimizeSkip[];
  message: string;
  elevated: boolean;
  cancelled: boolean;
  /** 逐项执行结果，仅 optimize_apply / undo_session 返回。 */
  items?: OptimizeOutcomeItem[];
  /** 总耗时（毫秒）。 */
  totalMs?: number;
  /** 本次批次 id，可用于撤销。 */
  sessionId?: string;
  /** 执行前后的真实状态快照。 */
  effectBefore?: OptimizeEffectStats | null;
  effectAfter?: OptimizeEffectStats | null;
}

/** 系统优化预设方案：保守 / 推荐 / 激进。 */
export interface OptimizePreset {
  id: string;
  name: string;
  description: string;
  itemIds: string[];
  riskMax: "low" | "medium" | "high" | string;
}

/** 一次优化批次记录。 */
export interface OptimizeSession {
  sessionId: string;
  at: number;
  itemCount: number;
  itemIds: string[];
  /** 是否已全部还原。 */
  restored: boolean;
}

/** 单个网络接口的 DNS 配置。 */
export interface DnsInterfaceInfo {
  index: number;
  alias: string;
  servers: string[];
}

/** 切换公共 DNS 前记录的原始配置。 */
export interface DnsBackup {
  preset?: string | null;
  at?: number;
  interfaces: DnsInterfaceInfo[];
}

export interface DnsStatus {
  interfaces: DnsInterfaceInfo[];
  backup?: DnsBackup | null;
  /** 当前所有接口实际配置与某个公共预设一致时的预设 id。 */
  activePreset?: string | null;
}

export interface DiagProbe {
  target: string;
  label: string;
  ok: boolean;
  ms?: number | null;
}

export interface DiagReport {
  probes: DiagProbe[];
}

export interface DnsBenchmarkEntry {
  id: string;
  name: string;
  primary: string;
  secondary: string;
  /** 全部测试域名均解析成功时为 true。 */
  ok: boolean;
  /** 成功查询的平均耗时毫秒数；全部失败时为空。 */
  ms?: number | null;
  success: number;
  total: number;
  error?: string | null;
}

export interface DnsBenchmarkReport {
  entries: DnsBenchmarkEntry[];
}

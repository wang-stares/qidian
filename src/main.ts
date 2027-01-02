import {
  api,
  isTauri,
  minimizeWindow,
  toggleMaximizeWindow,
  closeWindow,
  showWindow,
  hideWindow,
  watchMaximize,
  watchMinimize,
  watchMemoryRestore,
  watchMemorySqueeze,
  watchAppFocus,
  watchAppLaunch,
  setMemorySaver,
  windowActive,
  watchUpdateProgress,
  watchHotkeyPause,
  normalizeSettings,
} from "./api";
import { escapeHtml, icon } from "./icons";
import rewardQr from "./assets/reward-qrcode.png";
import { RELEASES, type Release } from "./changelog";
import {
  buildSearchIndex,
  clearPinyinCache,
  fuzzyMatchScore,
  loadPinyin,
  matchScore,
  normalizeText,
  pinyinLoaded,
  searchIndexGeneration,
  type SearchIndex,
} from "./search";
import {
  ACCENTS,
  DEFAULT_CATEGORIES,
  DEFAULT_SETTINGS,
  THEME_OPTIONS,
  THEME_PRESETS,
  WALLPAPERS,
  WALLPAPER_FITS,
  categoryColor,
  categoryGlyph,
  cloneSettings,
} from "./defaults";
import type {
  AccentChoice,
  AppEntry,
  BrokenShortcut,
  CleanupApp,
  CleanupAppDetail,
  CleanupAppMeasure,
  CleanupCandidate,
  CleanupDeleteReport,
  CleanupRegistryDeleteReport,
  CleanupRegistryOrphan,
  CleanupScan,
  CleanupUninstallRecord,
  Category,
  ColorMode,
  CornerStyle,
  BlurLevel,
  CustomPalette,
  CustomTheme,
  Density,
  DiagReport,
  DiskUsageScan,
  DnsBenchmarkReport,
  DnsStatus,
  HotkeyPauseState,
  HotkeyStatus,
  HotkeyStatusEntry,
  HibernateInfo,
  HotkeyWindowApp,
  LaunchResult,
  LockedProcess,
  MemoryCandidatePlan,
  MemoryLevel,
  MemoryMode,
  MemoryPressureLevel,
  MemoryStatus,
  MemoryTrimDepth,
  MemoryTrimScope,
  ModuleId,
  ModuleStatus,
  NavKey,
  OptimizeEffectStats,
  OptimizeItem,
  OptimizeOutcome,
  OptimizePreset,
  OptimizeSession,
  PerfCheck,
  PerfCleanResult,
  PerfDiskInfo,
  PerfHog,
  PerfModuleStatus,
  PerfPowerInfo,
  PerfSystemInfo,
  PerfTempCategory,
  PerfTempScan,
  ProcessItem,
  ProcessTarget,
  Settings,
  ShortcutLocation,
  SortMode,
  StartupCategory,
  StartupItem,
  StartupSource,
  ThemeId,
  WallpaperAsset,
  WallpaperFit,
  WallpaperId,
  UninstallReport,
  UpdateInfo,
  UpdateProgress,
  ViewMode,
} from "./types";
import {
  buildProcessGroups,
  describeProcess,
  formatMemory,
  riskLabel,
  type ProcessGroup,
} from "./processInfo";

const SETTINGS_TABS = [
  { id: "appearance", label: "外观", glyph: "palette" },
  { id: "wallpaper", label: "壁纸", glyph: "monitor" },
  { id: "categories", label: "分类", glyph: "layers" },
  { id: "apps", label: "应用", glyph: "grid" },
  { id: "boot", label: "启动", glyph: "power" },
  { id: "plugins", label: "插件", glyph: "box" },
  { id: "about", label: "关于", glyph: "info" },
] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number]["id"];

type WorkspaceTab = "overview" | "launcher" | ModuleId;

interface WorkspaceMeta {
  id: WorkspaceTab;
  label: string;
  glyph: string;
  moduleId?: ModuleId;
  title: string;
  description: string;
}

const WORKSPACE_TABS: WorkspaceMeta[] = [
  {
    id: "overview",
    label: "总览",
    glyph: "sparkle",
    title: "总览",
    description: "一屏查看应用、体检、内存、启动项与功能模块的关键状态",
  },
  {
    id: "launcher",
    label: "应用",
    glyph: "grid",
    title: "全部应用",
    description: "扫描、分类与启动本机应用",
  },
  {
    id: "background",
    label: "后台",
    glyph: "shield",
    moduleId: "background",
    title: "后台管理",
    description: "管理开机自启动与运行中的进程，结束前先看清用途",
  },
  {
    id: "performance",
    label: "体检",
    glyph: "monitor",
    moduleId: "performance",
    title: "系统体检",
    description: "健康评分、CPU 与磁盘状态、资源排行与趋势，只看不改",
  },
  {
    id: "optimize",
    label: "优化",
    glyph: "zap",
    moduleId: "optimize",
    title: "系统优化",
    description: "一键优化、临时文件清理、电源计划、DNS 与深层内存清理",
  },
  {
    id: "memory",
    label: "内存",
    glyph: "cpu",
    moduleId: "memory",
    title: "内存管理",
    description: "按本机内存与压力调节启点自身的 WebView2 档位和工作集",
  },
  {
    id: "cleanup",
    label: "应用管理",
    glyph: "trash",
    moduleId: "cleanup",
    title: "应用管理",
    description: "管理已安装应用、清理残留与修复失效项",
  },
];

type EmptyAction =
  | "scan"
  | "retry-boot"
  | "clear-search"
  | "all"
  | "settings"
  | "settings-scan"
  | "settings-categories";

interface MenuState {
  appId: string;
  x: number;
  y: number;
  mode: "main" | "move";
}

interface UiState {
  settings: Settings;
  apps: AppEntry[];
  scannedAt: number | null;
  loading: boolean;
  bootFailed: boolean;
  scanning: boolean;
  scanPhase: string;
  scanPercent: number;
  scanFound: number;
  scanError: string | null;
  query: string;
  activeNav: NavKey;
  sort: SortMode;
  view: ViewMode;
  cursorIndex: number;
  lastResults: AppEntry[];
  inspectorId: string | null;
  /** 启动台中当前选中的应用：F1 预览与命令中心共用。 */
  selectedId: string | null;
  previewOpen: boolean;
  commandOpen: boolean;
  commandIndex: number;
  commandAppId: string | null;
  /** 全局命令中心的搜索词；与启动台搜索词相互独立。 */
  commandQuery: string;
  /** 命令面板当前视图：全局命令中心、应用动作列表或「创建快捷方式」表单。 */
  commandMode: "center" | "actions" | "createShortcut";
  shortcutForm: ShortcutForm | null;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  customThemeName: string;
  /** 当前自定义壁纸的 data URL（来自壁纸库或旧配置），仅运行时使用。 */
  wallpaperData: string;
  /** 壁纸库缩略图缓存：asset id → data URL。 */
  wallpaperThumbs: Record<string, string>;
  workspace: WorkspaceTab;
  overviewLoaded: boolean;
  overviewLoading: boolean;
  overviewError: string | null;
  overviewAt: number | null;
  editingCategoryId: string | null;
  pendingCategoryDelete: string | null;
  newCategoryDraft: string;
  renameDraft: string;
  menu: MenuState | null;
  dragId: string | null;
  resetScroll: boolean;
  backgroundSection: "startup" | "processes";
  startupItems: StartupItem[];
  startupAdvancedOk: boolean;
  processes: ProcessItem[];
  startupLoading: boolean;
  processesLoading: boolean;
  startupError: string | null;
  /** 启动项排序：影响优先 / 名称 / 来源。 */
  startupSort: "impact" | "name" | "source";
  /** 启动项搜索与筛选。 */
  startupQuery: string;
  startupFilter: "all" | "suggest" | "keep" | "disabled" | "readonly";
  /** 进程搜索、筛选与排序。 */
  processQuery: string;
  processFilter: "all" | "safe" | "caution" | "system";
  processSort: "risk" | "cpu" | "memory" | "name" | "count";
  processesError: string | null;
  startupBusyId: string | null;
  expandedGroups: Set<string>;
  pendingGroupKill: string | null;
  pendingPidKill: number | null;
  killing: boolean;
  perfStatus: PerfModuleStatus | null;
  perfStatusLoading: boolean;
  perfStatusError: string | null;
  perfInstalling: boolean;
  perfUninstalling: boolean;
  perfPendingUninstall: boolean;
  perfSystem: PerfSystemInfo | null;
  perfSystemLoading: boolean;
  perfSystemError: string | null;
  /** 最近一次体检完成时间。 */
  perfSystemAt: number | null;
  /** 上一次体检快照，用于本次复检前后对比。 */
  perfPrevious: PerfSystemInfo | null;
  perfPreviousAt: number | null;
  perfTempScan: PerfTempScan | null;
  perfTempLoading: boolean;
  perfTempError: string | null;
  perfTempDays: number;
  perfTempSelected: Set<string>;
  perfTempBusy: boolean;
  perfPendingClean: "safe" | "selected" | null;
  perfLastClean: PerfCleanResult | null;
  /** 磁盘空间分析结果与忙碌态。 */
  diskUsage: DiskUsageScan | null;
  diskUsageLoading: boolean;
  diskUsageError: string | null;
  perfPowerBusy: string | null;
  /** 优化插件的当前电源计划，独立于体检数据。 */
  optPower: PerfPowerInfo | null;
  optHibernate: HibernateInfo | null;
  optHibernateLoading: boolean;
  optHibernateError: string | null;
  optHibernateBusy: boolean;
  optHibernateConfirm: boolean;
  perfDnsBusy: boolean;
  /** 优化项类别筛选：all/privacy/performance/services/updates。 */
  perfOptCategory: OptimizeCategory;
  /** 风险筛选：全部 / 低 / 中 / 高。 */
  perfOptRisk: OptimizeRiskFilter;
  /** 优化项搜索词，匹配名称、描述与影响说明。 */
  perfOptQuery: string;
  /** 当前展开影响说明的优化项 id。 */
  perfOptImpactOpen: string | null;
  /** 最近一次应用的逐项耗时结果。 */
  perfOptOutcome: OptimizeOutcome | null;
  /** 结果区「其余耗时项」是否展开。 */
  perfOptOutcomeExpanded: boolean;
  /** 预设方案与激进预设的确认流程。 */
  optPresets: OptimizePreset[] | null;
  optPresetsLoading: boolean;
  optPresetPending: { id: string; stage: "confirm" | "restoreFailed"; error: string | null } | null;
  optPresetBusy: boolean;
  /** 优化批次历史与撤销。 */
  optSessions: OptimizeSession[] | null;
  optSessionsLoading: boolean;
  optSessionsError: string | null;
  optSessionsOpen: boolean;
  optSessionBusy: string | null;
  optSessionPendingUndo: string | null;
  /** 最近一次一键优化的结果摘要（含各生效时机数量）。 */
  perfOptimizeSummary: OptimizeSummary | null;
  /** 网络优化：DNS 状态、切换忙碌态与诊断结果。 */
  optDns: DnsStatus | null;
  optDnsLoading: boolean;
  optDnsError: string | null;
  optDnsBusy: boolean;
  optDnsPreset: DnsPresetId;
  optDiag: DiagReport | null;
  optDiagBusy: boolean;
  optDnsBench: DnsBenchmarkReport | null;
  optDnsBenchBusy: boolean;
  optDnsBenchError: string | null;
  perfOptimize: OptimizeItem[];
  perfOptimizeLoading: boolean;
  perfOptimizeError: string | null;
  perfOptimizeSelected: Set<string>;
  perfOptimizeBusy: boolean;
  perfOptimizePending: "apply" | "restoreAll" | null;
  perfOptimizeTouched: boolean;
  /** 当前进程是否为管理员权限；null 表示尚未检测。 */
  elevated: boolean | null;
  /** 系统优化插件的安装忙碌态。 */
  optimizeInstalling: boolean;
  memoryStatus: MemoryStatus | null;
  memoryLoading: boolean;
  memoryError: string | null;
  memoryBusy: boolean;
  memoryTrimBusy: boolean;
  memoryPurgeBusy: boolean;
  memoryTop: ProcessGroup[] | null;
  memoryTopLoading: boolean;
  memoryTopError: string | null;
  memoryCandidates: MemoryCandidatePlan | null;
  memoryCandidatesLoading: boolean;
  memoryCandidatesError: string | null;
  /** 用户在候选计划里手动勾选、准备批量释放的应用 key。 */
  memoryCandidatePicks: Set<string>;
  /** 当前展开进程明细的应用分组 key。 */
  memoryExpandedGroup: string | null;
  /** 保护名单搜索词。 */
  memorySkipQuery: string;
  memorySqueezed: boolean;
  memorySamples: { at: number; used: number }[];
  /** 最近一次释放前后系统可用内存的重新采样对比。 */
  memoryLastAvailability: { before: number; after: number; at: number } | null;
  cleanupSection: "apps" | "junk" | "registry" | "shortcuts" | "history";
  cleanupScan: CleanupScan | null;
  cleanupLoading: boolean;
  cleanupError: string | null;
  cleanupFilter: "all" | "suspect" | "large" | "ignored";
  cleanupFolderQuery: string;
  cleanupFolderSort: "size" | "modified";
  cleanupSelected: Set<string>;
  cleanupBusy: boolean;
  cleanupPendingDelete: boolean;
  cleanupLast: CleanupDeleteReport | null;
  cleanupApps: CleanupApp[] | null;
  cleanupAppsLoading: boolean;
  cleanupAppsError: string | null;
  /** 已安装应用列表的搜索词、筛选与排序。 */
  cleanupAppQuery: string;
  cleanupAppFilter:
    | "all"
    | "uninstallable"
    | "portable"
    | "current"
    | "allUsers"
    | "missing"
    | "running";
  cleanupAppSort: "name" | "size" | "date" | "publisher";
  cleanupAppDetailId: string | null;
  cleanupAppDetail: CleanupAppDetail | null;
  cleanupAppDetailLoading: boolean;
  cleanupAppDetailError: string | null;
  cleanupAppSizes: Record<string, CleanupAppMeasure>;
  cleanupMeasureBusy: boolean;
  cleanupExportBusy: boolean;
  cleanupRegistryQuery: string;
  cleanupRegistry: CleanupRegistryOrphan[] | null;
  cleanupRegistryLoading: boolean;
  cleanupRegistryError: string | null;
  cleanupRegistrySelected: Set<string>;
  cleanupRegistryBusy: boolean;
  cleanupRegistryPending: boolean;
  cleanupRegistryLast: CleanupRegistryDeleteReport | null;
  cleanupHistory: CleanupUninstallRecord[] | null;
  cleanupHistoryLoading: boolean;
  cleanupHistoryError: string | null;
  cleanupHistoryBusy: boolean;
  /** 卸载确认面板：应用管理列表与命令中心共用同一份流程状态。 */
  uninstallFlow: UninstallFlow | null;
  modules: ModuleStatus[];
  modulesLoaded: boolean;
  modulesLoading: boolean;
  modulesError: string | null;
  moduleBusy: ModuleId | null;
  modulePendingUninstall: ModuleId | null;
  autoStart: boolean | null;
  autoStartBusy: boolean;
  hotkeyStatus: HotkeyStatus | null;
  hotkeyCapture: { kind: "toggle" } | { kind: "app"; appId: string } | null;
  /** 捕获中的组合键草稿，Enter 才写入设置。 */
  hotkeyDraft: string | null;
  hotkeyAppPick: string;
  /** 应用快捷键 / 托盘快捷应用选择器的搜索词。 */
  hotkeyAppSearch: string;
  trayQuickSearch: string;
  doubleCtrlBusy: boolean;
  /** 快捷键避让状态：全屏 / 指定应用在前台时暂停。 */
  hotkeyPause: HotkeyPauseState | null;
  hotkeyWindowApps: HotkeyWindowApp[];
  hotkeyPausePick: string;
  hotkeyPauseInput: string;
  hotkeyPauseBusy: boolean;
  /** 失效快捷方式：扫描结果、选择与忙碌态。 */
  brokenQuery: string;
  brokenShortcuts: BrokenShortcut[] | null;
  brokenScanLoading: boolean;
  brokenScanError: string | null;
  brokenSelected: Set<string>;
  brokenBusy: boolean;
  /** 重新定位弹层：输入的新目标路径。 */
  relocatePrompt: { path: string; name: string; target: string } | null;
  trayAvailable: boolean | null;
  bootLoading: boolean;
  bootError: string | null;
  quitPending: boolean;
  /** 关于页的更新检查、安装进度与诊断导出状态。 */
  updateChecking: boolean;
  updateChecked: boolean;
  updateInfo: UpdateInfo | null;
  /** 正在后台下载更新包（不阻塞当前使用）。 */
  updateDownloading: boolean;
  /** 更新包已在后台下载并校验完成，等待安全的静默安装时机。 */
  updateStaged: boolean;
  updateInstalling: boolean;
  /** 下载进度百分比；null 表示尚未收到进度事件。 */
  updateProgress: number | null;
  /** 最近一次下载进度事件里的字节数、速度、剩余时间与来源。 */
  updateDownloadedBytes: number | null;
  updateContentLength: number;
  updateSpeedBytesPerSec: number;
  updateEtaSeconds: number | null;
  updateSource: string | null;
  updateError: string | null;
  /** 最近一次检查更新的时间。 */
  updateLastCheckedAt: number | null;
  /** 自动重试计划的时间戳；为空表示当前没有等待中的重试。 */
  updateRetryAt: number | null;
  diagExporting: boolean;
  diagPath: string | null;
  /** 设置备份导出路径与待确认的导入备份。 */
  settingsBackupBusy: boolean;
  settingsBackupPath: string | null;
  settingsImportPending: {
    settings: Settings;
    fileName: string;
    appVersion: string | null;
    exportedAt: number | null;
  } | null;
  settingsImportBusy: boolean;
  settingsImportError: string | null;
  /** 「恢复默认设置」需要两次点击确认，避免误触。 */
  resetPending: boolean;
  /** 删除/完全清除失败时占用目录的进程，非空时弹确认框。 */
  lockedPrompt: LockedPrompt | null;
  lockedBusy: boolean;
}

/** 占用进程确认框：两条删除路径共用，retry 保留各自的调用参数。 */
interface LockedPrompt {
  title: string;
  description: string;
  processes: LockedProcess[];
  retry: () => Promise<void>;
}

/** 卸载流程阶段：确认 → 调起卸载程序 → 等待结束 →（可选）清理残留 → 结果。 */
type UninstallStage = "confirm" | "uninstaller" | "waiting" | "cleanup" | "done" | "failed";

interface UninstallFlow {
  app: CleanupApp;
  /** 是否在卸载后清理安装目录残留；默认不勾选。 */
  removeLeftovers: boolean;
  /** 是否在卸载后清理关联数据目录；默认不勾选。 */
  removeData: boolean;
  stage: UninstallStage;
  report: UninstallReport | null;
  /** 调用本身抛出的错误；与 report.errors（卸载/清理失败原因）区分。 */
  error: string | null;
}

/** 「创建快捷方式」表单的运行时状态。 */
interface ShortcutForm {
  appId: string;
  name: string;
  location: ShortcutLocation;
  runAsAdmin: boolean;
}

const state: UiState = {
  settings: cloneSettings(DEFAULT_SETTINGS),
  apps: [],
  scannedAt: null,
  loading: true,
  bootFailed: false,
  scanning: false,
  scanPhase: "prepare",
  scanPercent: 0,
  scanFound: 0,
  scanError: null,
  query: "",
  activeNav: "all",
  sort: "name",
  view: "grid",
  cursorIndex: 0,
  lastResults: [],
  inspectorId: null,
  selectedId: null,
  previewOpen: false,
  commandOpen: false,
  commandIndex: 0,
  commandAppId: null,
  commandQuery: "",
  commandMode: "center",
  shortcutForm: null,
  settingsOpen: false,
  settingsTab: "appearance",
  customThemeName: "",
  wallpaperData: "",
  wallpaperThumbs: {},
  workspace: "launcher",
  overviewLoaded: false,
  overviewLoading: false,
  overviewError: null,
  overviewAt: null,
  editingCategoryId: null,
  pendingCategoryDelete: null,
  newCategoryDraft: "",
  renameDraft: "",
  menu: null,
  dragId: null,
  resetScroll: false,
  backgroundSection: "startup",
  startupItems: [],
  startupAdvancedOk: true,
  processes: [],
  startupLoading: false,
  processesLoading: false,
  startupError: null,
  startupSort: "impact",
  startupQuery: "",
  startupFilter: "all",
  processQuery: "",
  processFilter: "all",
  processSort: "cpu",
  processesError: null,
  startupBusyId: null,
  expandedGroups: new Set<string>(),
  pendingGroupKill: null,
  pendingPidKill: null,
  killing: false,
  perfStatus: null,
  perfStatusLoading: false,
  perfStatusError: null,
  perfInstalling: false,
  perfUninstalling: false,
  perfPendingUninstall: false,
  perfSystem: null,
  perfSystemLoading: false,
  perfSystemError: null,
  perfSystemAt: null,
  perfPrevious: null,
  perfPreviousAt: null,
  perfTempScan: null,
  perfTempLoading: false,
  perfTempError: null,
  perfTempDays: 7,
  perfTempSelected: new Set<string>(),
  perfTempBusy: false,
  perfPendingClean: null,
  perfLastClean: null,
  diskUsage: null,
  diskUsageLoading: false,
  diskUsageError: null,
  perfPowerBusy: null,
  optPower: null,
  optHibernate: null,
  optHibernateLoading: false,
  optHibernateError: null,
  optHibernateBusy: false,
  optHibernateConfirm: false,
  perfDnsBusy: false,
  perfOptCategory: "all",
  perfOptRisk: "all",
  perfOptQuery: "",
  perfOptImpactOpen: null,
  perfOptOutcome: null,
  perfOptOutcomeExpanded: false,
  optPresets: null,
  optPresetsLoading: false,
  optPresetPending: null,
  optPresetBusy: false,
  optSessions: null,
  optSessionsLoading: false,
  optSessionsError: null,
  optSessionsOpen: false,
  optSessionBusy: null,
  optSessionPendingUndo: null,
  perfOptimizeSummary: null,
  optDns: null,
  optDnsLoading: false,
  optDnsError: null,
  optDnsBusy: false,
  optDnsPreset: "ali",
  optDiag: null,
  optDiagBusy: false,
  optDnsBench: null,
  optDnsBenchBusy: false,
  optDnsBenchError: null,
  perfOptimize: [],
  perfOptimizeLoading: false,
  perfOptimizeError: null,
  perfOptimizeSelected: new Set<string>(),
  perfOptimizeBusy: false,
  perfOptimizePending: null,
  perfOptimizeTouched: false,
  elevated: null,
  optimizeInstalling: false,
  memoryStatus: null,
  memoryLoading: false,
  memoryError: null,
  memoryBusy: false,
  memoryTrimBusy: false,
  memoryPurgeBusy: false,
  memoryTop: null,
  memoryTopLoading: false,
  memoryTopError: null,
  memoryCandidates: null,
  memoryCandidatesLoading: false,
  memoryCandidatesError: null,
  memoryCandidatePicks: new Set<string>(),
  memoryExpandedGroup: null,
  memorySkipQuery: "",
  memorySqueezed: false,
  memorySamples: [],
  memoryLastAvailability: null,
  cleanupSection: "apps",
  cleanupScan: null,
  cleanupLoading: false,
  cleanupError: null,
  cleanupFilter: "all",
  cleanupFolderQuery: "",
  cleanupFolderSort: "size",
  cleanupSelected: new Set<string>(),
  cleanupBusy: false,
  cleanupPendingDelete: false,
  cleanupLast: null,
  cleanupApps: null,
  cleanupAppsLoading: false,
  cleanupAppsError: null,
  cleanupAppQuery: "",
  cleanupAppFilter: "all",
  cleanupAppSort: "name",
  cleanupAppDetailId: null,
  cleanupAppDetail: null,
  cleanupAppDetailLoading: false,
  cleanupAppDetailError: null,
  cleanupAppSizes: {},
  cleanupMeasureBusy: false,
  cleanupExportBusy: false,
  cleanupRegistryQuery: "",
  cleanupRegistry: null,
  cleanupRegistryLoading: false,
  cleanupRegistryError: null,
  cleanupRegistrySelected: new Set<string>(),
  cleanupRegistryBusy: false,
  cleanupRegistryPending: false,
  cleanupRegistryLast: null,
  cleanupHistory: null,
  cleanupHistoryLoading: false,
  cleanupHistoryError: null,
  cleanupHistoryBusy: false,
  uninstallFlow: null,
  modules: [],
  modulesLoaded: false,
  modulesLoading: false,
  modulesError: null,
  moduleBusy: null,
  modulePendingUninstall: null,
  autoStart: null,
  autoStartBusy: false,
  hotkeyStatus: null,
  hotkeyCapture: null,
  hotkeyDraft: null,
  hotkeyAppPick: "",
  hotkeyAppSearch: "",
  trayQuickSearch: "",
  doubleCtrlBusy: false,
  hotkeyPause: null,
  hotkeyWindowApps: [],
  hotkeyPausePick: "",
  hotkeyPauseInput: "",
  hotkeyPauseBusy: false,
  brokenQuery: "",
  brokenShortcuts: null,
  brokenScanLoading: false,
  brokenScanError: null,
  brokenSelected: new Set<string>(),
  brokenBusy: false,
  relocatePrompt: null,
  trayAvailable: null,
  bootLoading: false,
  bootError: null,
  quitPending: false,
  updateChecking: false,
  updateChecked: false,
  updateInfo: null,
  updateDownloading: false,
  updateStaged: false,
  updateInstalling: false,
  updateProgress: null,
  updateDownloadedBytes: null,
  updateContentLength: 0,
  updateSpeedBytesPerSec: 0,
  updateEtaSeconds: null,
  updateSource: null,
  updateError: null,
  updateLastCheckedAt: null,
  updateRetryAt: null,
  diagExporting: false,
  diagPath: null,
  settingsBackupBusy: false,
  settingsBackupPath: null,
  settingsImportPending: null,
  settingsImportBusy: false,
  settingsImportError: null,
  resetPending: false,
  lockedPrompt: null,
  lockedBusy: false,
};

const PHASE_LABELS: Record<string, string> = {
  prepare: "准备扫描",
  shortcuts: "扫描开始菜单",
  registry: "读取卸载注册表",
  uwp: "枚举 Store 应用",
  classify: "自动归类",
  done: "扫描完成",
};

const SOURCE_LABELS: Record<AppEntry["source"], string> = {
  startMenu: "开始菜单",
  desktop: "桌面 / 任务栏",
  appPaths: "App Paths",
  registry: "注册表",
  uwp: "Microsoft Store",
  appsFolder: "开始菜单索引",
  installDir: "安装目录",
  custom: "手动添加",
};

const APP_VERSION = __APP_VERSION__;
/** 手动下载兜底地址；自动检查更新失败或网络受限时可复制到浏览器打开。 */
const RELEASE_ASSET_URL = `https://github.com/wang-stares/qidian/releases/download/v${__APP_VERSION__}/QiDian-Setup-${__APP_VERSION__}-x64.exe`;
const RELEASE_MIRROR_URL = `https://gh-proxy.com/${RELEASE_ASSET_URL}`;
/** 自定义强调色校验；自定义壁纸在设置文件中的字符上限。 */
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const WALLPAPER_MAX_CHARS = 1_200_000;
/** 自定义主题通过内联变量覆盖的主题令牌；切换回内置风格时需要全部清除。
    必须声明在 `void boot()` 之前：首次 applyAppearance 会同步读取它。 */
const CUSTOM_THEME_VARS = [
  "--app-bg",
  "--app-tint",
  "--panel",
  "--panel-strong",
  "--surface",
  "--surface-solid",
  "--surface-2",
  "--surface-3",
  "--tile-surface",
  "--tile-hover",
  "--tile-active",
  "--stroke",
  "--stroke-2",
  "--divider",
  "--text",
  "--text-2",
  "--text-3",
  "--hover",
  "--hover-strong",
  "--dialog-bg",
  "--flyout-bg",
  "--toast-bg",
  "--toast-text",
  "--window-border",
  "--shadow-tile",
  "--shadow-panel",
  "--shadow-flyout",
  "--shadow-dialog",
  "--shadow-window",
  "--skeleton-a",
  "--skeleton-b",
  "--wc-hover",
  "--wallpaper-scrim",
  "--icon-size",
  "--panel-blur",
  "--tile-radius",
  "--icon-radius",
  "--search-radius",
  "--control-radius",
  "--panel-radius",
  "--dialog-radius",
  "--settings-card-radius",
  "--quickbar-radius",
  "--rail-radius",
  "--rail-item-radius",
  "--checkbox-radius",
];
const ICON_BATCH_SIZE = 40;
/// 允许两批图标同时在途：后端每批内部已并行，滚动时后一批不必等前一批返回。
const ICON_MAX_INFLIGHT = 2;
const REFRESH_OPTIONS: { value: number; label: string }[] = [
  { value: 6, label: "6 小时" },
  { value: 12, label: "12 小时" },
  { value: 24, label: "24 小时" },
  { value: 168, label: "7 天" },
  { value: 0, label: "关闭" },
];

const MEMORY_LOW_OPTIONS = [70, 75, 80, 85, 90];
const MEMORY_RECOVER_OPTIONS = [40, 50, 60, 70];
const MEMORY_INTERVAL_OPTIONS = [15, 30, 60, 120, 300];
const MEMORY_SCHEDULED_OPTIONS = [
  { value: 0, label: "关闭" },
  { value: 30, label: "30 分钟" },
  { value: 60, label: "1 小时" },
  { value: 120, label: "2 小时" },
  { value: 240, label: "4 小时" },
];
const MEMORY_PRESETS = [
  { id: "light", label: "轻度", low: 90, recover: 70, trim: false },
  { id: "balanced", label: "均衡", low: 85, recover: 60, trim: true },
  { id: "aggressive", label: "激进", low: 75, recover: 50, trim: true },
] as const;

const collator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });
const darkMedia = window.matchMedia("(prefers-color-scheme: dark)");

const appRoot = document.getElementById("app") as HTMLElement;

/* 交互浮层统一挂在 .app 内：预览面板、命令面板与文件拖入提示都按绝对定位覆盖。 */
const previewPanel = document.createElement("aside");
previewPanel.className = "app-preview";
previewPanel.id = "app-preview";
previewPanel.hidden = true;
previewPanel.setAttribute("aria-label", "应用预览");
appRoot.appendChild(previewPanel);

const commandLayer = document.createElement("div");
commandLayer.className = "command-layer";
commandLayer.id = "command-layer";
commandLayer.hidden = true;
appRoot.appendChild(commandLayer);

const fileDropLayer = document.createElement("div");
fileDropLayer.className = "file-drop-layer";
fileDropLayer.id = "file-drop-layer";
fileDropLayer.hidden = true;
fileDropLayer.innerHTML = `<div class="file-drop-card">
  <span class="file-drop-icon">${icon("plus")}</span>
  <strong>松开以添加到启点</strong>
  <span>支持 .exe / .lnk / .url</span>
</div>`;
appRoot.appendChild(fileDropLayer);

/** 全局卸载面板与占用进程确认框：不依赖设置弹层，命令中心也能直接复用。 */
const overlayLayer = document.createElement("div");
overlayLayer.className = "overlay-layer";
overlayLayer.id = "overlay-layer";
overlayLayer.hidden = true;
appRoot.appendChild(overlayLayer);

const els = {
  app: appRoot,
  search: document.getElementById("search-input") as HTMLInputElement,
  searchWrap: document.querySelector(".search") as HTMLElement,
  searchClear: document.getElementById("btn-search-clear") as HTMLButtonElement,
  content: document.getElementById("content") as HTMLElement,
  contentBody: document.getElementById("content-body") as HTMLElement,
  skeleton: document.getElementById("skeleton") as HTMLElement,
  railPrimary: document.getElementById("rail-primary") as HTMLElement,
  railCategories: document.getElementById("rail-categories") as HTMLElement,
  surfaceTabs: document.getElementById("surface-tabs") as HTMLElement,
  headActions: document.querySelector(".head-actions") as HTMLElement,
  viewTitle: document.getElementById("view-title") as HTMLElement,
  viewSub: document.getElementById("view-sub") as HTMLElement,
  titlebarCrumb: document.getElementById("titlebar-crumb") as HTMLElement,
  quickbar: document.getElementById("quickbar") as HTMLElement,
  quickbarItems: document.getElementById("quickbar-items") as HTMLElement,
  scanFlag: document.getElementById("scan-flag") as HTMLElement,
  scanFlagText: document.getElementById("scan-flag-text") as HTMLElement,
  scanProgress: document.getElementById("scan-progress") as HTMLElement,
  scanProgressBar: document.getElementById("scan-progress-bar") as HTMLElement,
  scanProgressText: document.getElementById("scan-progress-text") as HTMLElement,
  scanBtn: document.getElementById("btn-scan") as HTMLButtonElement,
  btnSort: document.getElementById("btn-sort") as HTMLButtonElement,
  btnView: document.getElementById("btn-view") as HTMLButtonElement,
  statusCount: document.getElementById("status-count") as HTMLElement,
  statusRight: document.querySelector(".status-right") as HTMLElement,
  inspector: document.getElementById("inspector") as HTMLElement,
  modalLayer: document.getElementById("modal-layer") as HTMLElement,
  menuLayer: document.getElementById("menu-layer") as HTMLElement,
  toastStack: document.getElementById("toast-stack") as HTMLElement,
  themeQuickLabel: document.getElementById("theme-quick-label") as HTMLElement,
  btnMax: document.getElementById("btn-max") as HTMLButtonElement,
  preview: previewPanel,
  commandLayer,
  fileDropLayer,
};

const iconCache = new Map<string, string>();
const iconRequested = new Set<string>();
const iconQueue: string[] = [];
/** 图标 data URL 的常驻内存上限；超出时淘汰最久未用的（磁盘缓存还在，滚回时秒加载）。 */
const MAX_ICON_CACHE = 600;
/** 协议图标 404 的 id：避免每次重渲染都重复请求，预热推进后清空重试。 */
const protocolIconMiss = new Set<string>();
/** 每个 id 主动重试提取的次数上限，避免一张坏图标无限重试。 */
const iconRetryCount = new Map<string, number>();

type HighlightMap = {
  value: string;
  map: number[];
  compact: string;
  compactMap: number[];
};
/** 应用名归一化映射缓存：搜索结果每次按键都会重绘，同一名称无需重复做逐字符归一化。 */
const highlightMapCache = new Map<string, HighlightMap>();
const HIGHLIGHT_CACHE_LIMIT = 800;

/**
 * 协议图标加载失败时退回占位图：资源错误事件不冒泡，用捕获阶段统一处理，
 * 同时把该 id 交给原有分批 loadIcons 兜底（预热未完成的应用仍能出图标）。
 * 兜底仍失败时再显式请求后端强制重新提取（会忽略失败标记），最多两次，
 * 这样偶发的提取失败不会让图标一直停在占位图。这里不打印日志，避免刷屏。
 */
function handleProtocolIconError(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLImageElement)) return;
  const id = target.dataset.iconProtocol;
  if (!id) return;
  protocolIconMiss.add(id);
  // 协议直读的 <img> 外层就是图标容器（.app-icon / .quick-icon 等）；
  // 只有回退到 loadIcons 兜底时才把 data-icon-host 标回容器，避免给正常协议图标挂观察器。
  const host =
    target.closest<HTMLElement>("[data-icon-host]") ??
    (target.parentElement instanceof HTMLElement ? target.parentElement : null);
  if (!host) return;
  host.dataset.iconHost = id;
  host.innerHTML = placeholderIconMarkup();
  enqueueIcons([id], true);
  const attempt = iconRetryCount.get(id) ?? 0;
  if (attempt >= 2) return;
  iconRetryCount.set(id, attempt + 1);
  window.setTimeout(
    () => {
      if (iconCache.has(id) || state.memorySqueezed || backgroundSuspended) return;
      void api
        .retryIcons([id])
        .then(() => {
          if (iconCache.has(id) || state.memorySqueezed || backgroundSuspended) {
            if (iconCache.has(id)) updateIconHosts([id]);
            return;
          }
          protocolIconMiss.delete(id);
          enqueueIcons([id], true);
        })
        .catch(() => undefined);
    },
    attempt === 0 ? 800 : 2500,
  );
}

document.addEventListener("error", handleProtocolIconError, true);

/** 应用网格的分帧渲染队列：应用很多时首帧只渲染前几组，其余按帧追加，避免一次性生成几千个节点卡住首帧。 */
let pendingSections: string[] = [];
let sectionFlushTimer = 0;

/** 读取图标并刷新其 LRU 位置；Map 只在重新插入时更新顺序。 */
function cachedIcon(id: string): string | undefined {
  const url = iconCache.get(id);
  if (url === undefined) return undefined;
  iconCache.delete(id);
  iconCache.set(id, url);
  return url;
}

function cacheIcon(id: string, url: string): void {
  iconCache.delete(id);
  iconCache.set(id, url);
  if (iconCache.size <= MAX_ICON_CACHE) return;
  // Map 迭代顺序即插入顺序：删掉最旧的一批，同时放行对应的请求标记，重新滚动时可重载。
  const overflow = iconCache.size - MAX_ICON_CACHE;
  let removed = 0;
  for (const key of iconCache.keys()) {
    if (removed >= overflow) break;
    iconCache.delete(key);
    iconRequested.delete(key);
    removed += 1;
  }
}
let searchIndexCache = new WeakMap<AppEntry, { key: string; index: SearchIndex }>();
let visibleCache: { apps: AppEntry[]; hidden: string[]; list: AppEntry[] } | null = null;
let appMapCache: { apps: AppEntry[]; map: Map<string, AppEntry> } | null = null;
let sortedVisibleCache: {
  apps: AppEntry[];
  hidden: string[];
  sort: SortMode;
  recent: Settings["recent"];
  usage: Settings["usage"];
  list: AppEntry[];
} | null = null;
let categoryMapCache: { categories: Category[]; map: Map<string, Category> } | null = null;
let effectiveCategoryCache = new WeakMap<
  AppEntry,
  { overrides: Record<string, string>; categories: Category[]; id: string }
>();
let recentRankCache: { recent: Settings["recent"]; rank: Map<string, number> } | null = null;
let usageRankCache: { usage: Settings["usage"]; rank: Map<string, number> } | null = null;
let pinyinRequest: Promise<void> | null = null;
let searchWarmTimer = 0;
let searchWarmApps: AppEntry[] | null = null;
let searchWarmIndex = 0;
let resultsQuery = "";
let iconObserver: IntersectionObserver | null = null;
let observedIconHosts = new WeakSet<Element>();
let iconFlushTimer = 0;
let iconInFlight = 0;
let warmIconsTimer = 0;
/** 启动到托盘时挂起的启动后工作：首次回到前台再补做，避免后台白跑扫描与图标提取。 */
let deferredStartup = false;
let deferredWallpaper = false;
let warmPending = false;
/** 焦点触发的后台重扫：同一时间只允许一个，且不与首次/手动扫描叠加。 */
let backgroundScan: Promise<void> | null = null;
const FOCUS_RESCAN_MIN_MS = 60_000;
let renderRaf = 0;
let renderScopeAll = true;
let previousFocus: HTMLElement | null = null;
let settingsAnimated = false;
/** 当前带选中 / 光标样式的节点：只更新这两个节点，避免每次指针移动都遍历全部应用卡片。 */
let selectedDomNodes: HTMLElement[] = [];
let cursorDomNodes: HTMLElement[] = [];
type AppliedWallpaper = {
  image: string;
  fit: WallpaperFit;
  x: number;
  y: number;
  zoom: number;
};
let appliedWallpaper: AppliedWallpaper | null = null;
/** 当前激活壁纸的完整图片缓存（只保留一张，避免壁纸库全部以原始分辨率常驻内存）。 */
let wallpaperFull: { id: string; data: string } | null = null;
let wallpaperThumbsLoading = false;
/** 窗口隐藏 / 最小化：挂起渲染与预热并释放临时缓存，回到前台再恢复。 */
let backgroundSuspended = false;
let wallpaperNeedsReload = false;
let hiddenRenderPending = false;
let hiddenPanelRefreshPending = false;
let autoUpdateNoticeDone = false;
/** 从右键 / 命令中心直达设置某个分区时，渲染完成后滚动到该节点。 */
let pendingBootSection: string | null = null;

/**
 * 仅 dev 的渲染计时：把最近 20 次「搜索过滤 / 内容渲染」的毫秒数挂到
 * window.__qidianPerf（如 __qidianPerf.searchFilter / __qidianPerf.renderContent）。
 * 生产构建中 import.meta.env.DEV 被替换为 false，常量与窗口挂载会被摇掉，不留任何全局对象。
 */
const devPerf: Record<string, number[]> | null = import.meta.env.DEV ? {} : null;

function devPerfStart(kind: string): void {
  if (devPerf) performance.mark(`qidian:${kind}:start`);
}

function devPerfEnd(kind: string): void {
  if (!devPerf) return;
  const name = `qidian:${kind}`;
  performance.mark(`${name}:end`);
  performance.measure(name, `${name}:start`, `${name}:end`);
  const entries = performance.getEntriesByName(name);
  const entry = entries[entries.length - 1];
  if (entry) {
    const samples = devPerf[kind] ?? (devPerf[kind] = []);
    samples.push(Number(entry.duration.toFixed(2)));
    if (samples.length > 20) samples.shift();
  }
  performance.clearMarks(`${name}:start`);
  performance.clearMarks(`${name}:end`);
  performance.clearMeasures(name);
}

if (devPerf) {
  (window as Window & { __qidianPerf?: unknown }).__qidianPerf = devPerf;
}

/**
 * 排序模式常量必须在 boot() 之前定义：boot 会同步渲染一次界面，
 * 而渲染会读取这两个常量，定义在下方会触发 TDZ（Cannot access before initialization）。
 */
const SORT_MODES: SortMode[] = ["name", "recent", "frequent"];
const SORT_LABELS: Record<SortMode, string> = {
  name: "名称",
  recent: "最近使用",
  frequent: "常用优先",
};

document.documentElement.dataset.runtime = isTauri ? "tauri" : "web";

// Win10（build < 22000）没有 DWMWA_WINDOW_CORNER_PREFERENCE，DWM 不会裁圆角。
// 问后端要结果，让 CSS 把圆角回落到 8px，避免直角窗口里叠 12px 圆弧。
if (isTauri) {
  void import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke<boolean>("window_round_corners"))
    .then((supported) => {
      document.documentElement.dataset.osRound = String(supported);
    })
    .catch(() => {
      // 查询失败按支持处理，保持 12px 档位，不影响渲染
    });
}

if (!isTauri) {
  const badge = document.createElement("span");
  badge.className = "demo-badge";
  badge.textContent = "演示数据";
  badge.title = "浏览器预览使用演示应用；Windows 版会读取真实应用名称与图标";
  document.querySelector(".titlebar-actions")?.prepend(badge);
}

const uiPrefs = loadUiPrefs();
state.sort = uiPrefs.sort;
state.view = uiPrefs.view;

/* ── boot ─────────────────────────────────────────────────────── */

/** 应用升级后启动时后端已自动更新旧插件；这里提示一次，随后插件面板显示最新版本。 */
async function notifyAutoUpdatedModules(): Promise<void> {
  if (autoUpdateNoticeDone) return;
  autoUpdateNoticeDone = true;
  try {
    const names = await api.takeAutoUpdatedModules();
    if (names.length > 0) {
      showToast(`已随应用升级自动更新 ${names.length} 个插件：${names.join("、")}`, "success");
    }
  } catch {
    // 提示失败不影响启动与插件使用
  }
}

/** 从样式层移除当前壁纸图片，释放浏览器保存的完整图片与解码位图。 */
function clearAppliedWallpaper(): void {
  if (!appliedWallpaper) return;
  const layer = els.app.style;
  layer.removeProperty("--wallpaper-image");
  layer.removeProperty("--wallpaper-size");
  layer.removeProperty("--wallpaper-repeat");
  layer.removeProperty("--wallpaper-x");
  layer.removeProperty("--wallpaper-y");
  layer.removeProperty("--wallpaper-zoom");
  appliedWallpaper = null;
}

/** 清空临时搜索 / 图标缓存（窗口隐藏或内存回收时调用）。 */
function clearTransientCaches(): void {
  iconCache.clear();
  iconQueue.length = 0;
  iconRequested.clear();
  protocolIconMiss.clear();
  iconRetryCount.clear();
  highlightMapCache.clear();
  clearPinyinCache();
  searchIndexCache = new WeakMap();
  searchWarmApps = null;
  searchWarmIndex = 0;
  iconObserver?.disconnect();
  iconObserver = null;
  observedIconHosts = new WeakSet<Element>();
  resetSelectionDom();
}

/** 释放壁纸原图、缩略图与样式层，避免隐藏到托盘时把大图常驻内存。 */
function releaseBackgroundWallpaper(): void {
  const settings = state.settings;
  if (settings.wallpaper === "custom") {
    const hadWallpaper = Boolean(
      state.wallpaperData ||
        wallpaperFull ||
        appliedWallpaper ||
        settings.wallpaperImage,
    );
    if (hadWallpaper) {
      state.wallpaperData = "";
      wallpaperFull = null;
      clearAppliedWallpaper();
      wallpaperNeedsReload = true;
    }
  }
  if (Object.keys(state.wallpaperThumbs).length > 0) {
    state.wallpaperThumbs = {};
  }
}

function suspendForBackground(): void {
  if (backgroundSuspended) return;
  backgroundSuspended = true;
  window.clearTimeout(sectionFlushTimer);
  sectionFlushTimer = 0;
  pendingSections = [];
  window.clearTimeout(iconFlushTimer);
  iconFlushTimer = 0;
  window.clearTimeout(warmIconsTimer);
  warmIconsTimer = 0;
  window.clearTimeout(searchWarmTimer);
  searchWarmTimer = 0;
  if (renderRaf) {
    window.cancelAnimationFrame(renderRaf);
    renderRaf = 0;
  }
  if (panelRefreshRaf) {
    window.cancelAnimationFrame(panelRefreshRaf);
    panelRefreshRaf = 0;
  }
  hiddenRenderPending = true;
  clearTransientCaches();
  releaseBackgroundWallpaper();
  requestHiddenAutoInstall();
}

function resumeFromBackground(): void {
  if (!backgroundSuspended) return;
  backgroundSuspended = false;
  if (wallpaperNeedsReload && !deferredWallpaper) {
    wallpaperNeedsReload = false;
    void syncWallpaperData();
  }
  if (state.settingsOpen && state.settingsTab === "wallpaper") {
    void ensureWallpaperThumbs();
  }
  scheduleSearchWarm(900);
  scheduleWarmIcons(1500);
  if (hiddenRenderPending) {
    hiddenRenderPending = false;
    hiddenPanelRefreshPending = false;
    renderAll();
  } else if (hiddenPanelRefreshPending) {
    hiddenPanelRefreshPending = false;
    refreshActive();
  }
}

function squeezeIconMemory(): void {
  if (!moduleReady("memory") || !state.settings.memoryDropIcons || state.memorySqueezed) return;
  clearTransientCaches();
  state.memorySqueezed = true;
  renderAll();
}

function restoreIconMemory(): void {
  if (!state.memorySqueezed) return;
  state.memorySqueezed = false;
  scheduleSearchWarm(700);
  renderAll();
}

void boot();

async function boot(): Promise<void> {
  state.loading = true;
  state.bootFailed = false;
  applyAppearance();
  renderAll();
  // 更新进度只在用户点击安装后出现；这里常驻监听，安装期间重渲染设置页。
  watchUpdateProgress(handleUpdateProgress);
  let launchHidden = false;
  try {
    launchHidden = await api.startedHidden().catch(() => false);
    const data = await api.bootstrap();
    state.settings = data.settings;
    state.apps = data.apps;
    state.scannedAt = data.scannedAt;
    state.loading = false;
    applyAppearance();
    renderAll();
    // 启动到托盘（--autostart）时不加载壁纸、不预热图标、不校验应用路径；
    // 这些工作都推迟到窗口第一次真正显示时，避免在后台白跑一遍扫描。
    if (launchHidden) {
      deferredStartup = true;
      deferredWallpaper = true;
    } else {
      void syncWallpaperData();
    }
    void loadModules();
    if (!launchHidden) {
      window.setTimeout(() => void pruneMissingApps(true), 1500);
      window.setTimeout(() => void cleanupLegacyAi(), 9000);
      scheduleWarmIcons(6000);
      // 拼音字典按需加载：首屏渲染完成后空闲时再引入，避免阻塞启动与常驻内存。
      window.setTimeout(() => void ensurePinyin(), 1500);
    }
    const refreshHours = state.settings.autoRefreshHours;
    const stale =
      state.scannedAt === null ||
      (refreshHours > 0 && Date.now() - state.scannedAt > refreshHours * 3_600_000);
    if (state.apps.length === 0 || stale) {
      if (launchHidden) {
        deferredStartup = true;
      } else {
        void runScan(false, true);
      }
    }
    if (!launchHidden) await showWindow();
    if (!launchHidden) void notifyAutoUpdatedModules();
    // 每次启动自动检查一次更新；发现新版本后提示，窗口在后台时等回到前台再提示。
    window.setTimeout(() => void autoCheckForUpdates(), 3000);
    void api
      .trayStatus()
      .then((available) => syncCloseHint(available))
      .catch(() => undefined);
    if (isTauri) {
      watchMinimize((minimized) => {
        void setMemorySaver(minimized).catch(() => undefined);
        if (minimized) {
          suspendForBackground();
          squeezeIconMemory();
        } else {
          restoreIconMemory();
          resumeFromBackground();
        }
      });
      watchAppFocus(() => {
        resumeFromBackground();
        if (updatePromptPending) {
          void promptUpdateAvailable();
        }
        if (deferredStartup) void flushDeferredStartup();
        if (warmPending) {
          warmPending = false;
          scheduleWarmIcons(1200);
        }
        void pruneMissingApps();
        maybeFocusRescan();
        if (state.workspace === "memory" && !state.settingsOpen) void loadMemoryStatus();
      });
      void watchAppLaunch((id) => {
        if (!state.apps.some((item) => item.id === id)) return;
        const recent = [
          { id, at: Date.now() },
          ...state.settings.recent.filter((entry) => entry.id !== id),
        ].slice(0, 20);
        patchSettings({ recent });
      });
      void watchMemorySqueeze(squeezeIconMemory);
      void watchMemoryRestore(() => {
        restoreIconMemory();
        resumeFromBackground();
      });
      watchHotkeyPause((next) => {
        state.hotkeyPause = next;
        if (state.settingsOpen && state.settingsTab === "boot") refreshActive();
      });
      window.setTimeout(() => {
        els.search.focus({ preventScroll: true });
      }, 120);
    }
  } catch (error) {
    state.loading = false;
    state.bootFailed = true;
    state.scanError = String(error);
    renderAll();
    if (!launchHidden) await showWindow();
  }
}

/* ── appearance ───────────────────────────────────────────────── */

function resolvedMode(): "light" | "dark" {
  if (state.settings.colorMode === "system") {
    return darkMedia.matches ? "dark" : "light";
  }
  return state.settings.colorMode;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function hexToRgb(hex: string): [number, number, number] | null {
  if (!HEX_COLOR.test(hex)) return null;
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function rgbaFromHex(hex: string, alpha: number): string {
  const rgb = hexToRgb(hex) ?? [0, 0, 0];
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Math.min(1, Math.max(0, alpha))})`;
}

/** ratio 表示第一个颜色所占比例（0-1）。 */
function mixHex(a: string, b: string, ratio: number): string {
  const first = hexToRgb(a) ?? [0, 0, 0];
  const second = hexToRgb(b) ?? [255, 255, 255];
  const weight = Math.min(1, Math.max(0, ratio));
  const channels = first.map((value, index) =>
    Math.round(value * weight + second[index] * (1 - weight)),
  );
  return `rgb(${channels[0]}, ${channels[1]}, ${channels[2]})`;
}

/** 按相对亮度挑选强调色上的前景色，保证自定义色也满足对比度。 */
function accentForeground(hex: string): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return "#ffffff";
  const channel = (value: number) => {
    const raw = value / 255;
    return raw <= 0.03928 ? raw / 12.92 : ((raw + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  return luminance > 0.42 ? "#0b0b0c" : "#ffffff";
}

function applyCustomPalette(palette: CustomPalette): void {
  const dark = resolvedMode() === "dark";
  const bg = dark ? palette.bgDark : palette.bgLight;
  const panel = dark ? palette.panelDark : palette.panelLight;
  const text = dark ? palette.textDark : palette.textLight;
  const opacity = clampNumber(palette.panelOpacity, 30, 100) / 100;
  const radius = clampNumber(palette.radius, 0, 30);
  const iconSize = clampNumber(palette.iconSize, 28, 64);
  const blur = clampNumber(palette.blur, 0, 48);
  const set = (key: string, value: string) => els.app.style.setProperty(key, value);
  const radiusPx = (value: number) => `${Math.round(value)}px`;

  const appBg = rgbaFromHex(bg, 0.94);
  set("--app-bg", appBg);
  set("--app-tint", rgbaFromHex("#ffffff", dark ? 0.02 : 0.3));
  set("--panel", rgbaFromHex(panel, opacity));
  set("--panel-strong", rgbaFromHex(panel, Math.min(1, opacity + 0.14)));
  set("--surface", rgbaFromHex(panel, Math.min(1, Math.max(0.2, opacity * 0.9))));
  set("--surface-solid", panel);
  set("--surface-2", rgbaFromHex(text, dark ? 0.055 : 0.04));
  set("--surface-3", rgbaFromHex(text, dark ? 0.1 : 0.07));
  set("--tile-surface", "transparent");
  set("--tile-hover", rgbaFromHex(panel, Math.min(1, opacity + 0.08)));
  set("--tile-active", rgbaFromHex(panel, Math.min(1, opacity + 0.16)));
  set("--stroke", rgbaFromHex(text, 0.09));
  set("--stroke-2", rgbaFromHex(text, 0.17));
  set("--divider", rgbaFromHex(text, 0.075));
  set("--text", text);
  set("--text-2", mixHex(text, bg, 0.72));
  set("--text-3", mixHex(text, bg, 0.46));
  set("--hover", rgbaFromHex(text, dark ? 0.06 : 0.045));
  set("--hover-strong", rgbaFromHex(text, dark ? 0.1 : 0.08));
  const dialogBg = mixHex(panel, bg, 0.82);
  set("--dialog-bg", dialogBg);
  // <html> 的圆角外侧底色复用这两个令牌；内联变量不继承，必须显式同步一份。
  document.documentElement.style.setProperty("--app-bg", appBg);
  document.documentElement.style.setProperty("--dialog-bg", dialogBg);
  set("--flyout-bg", rgbaFromHex(panel, 0.95));
  set("--toast-bg", dark ? "rgba(244, 244, 246, 0.96)" : "rgba(22, 22, 24, 0.95)");
  set("--toast-text", dark ? "#161618" : "#f7f7f9");
  set("--window-border", rgbaFromHex("#ffffff", dark ? 0.08 : 0.55));
  set("--shadow-tile", "none");
  set(
    "--shadow-panel",
    dark
      ? "0 2px 6px rgba(0, 0, 0, 0.22), 0 18px 40px rgba(0, 0, 0, 0.24)"
      : "0 1px 2px rgba(0, 0, 0, 0.04), 0 12px 30px rgba(0, 0, 0, 0.06)",
  );
  set("--shadow-flyout", "0 18px 46px rgba(0, 0, 0, 0.22)");
  set("--shadow-dialog", "0 34px 84px rgba(0, 0, 0, 0.3)");
  set("--shadow-window", "0 32px 90px rgba(0, 0, 0, 0.36)");
  set("--skeleton-a", rgbaFromHex(text, 0.04));
  set("--skeleton-b", rgbaFromHex(text, 0.08));
  set("--wc-hover", rgbaFromHex(text, 0.06));
  set("--wallpaper-scrim", rgbaFromHex(bg, 0.55));
  set("--icon-size", `${iconSize}px`);
  set("--panel-blur", `${blur}px`);
  set("--tile-radius", radiusPx(radius));
  set("--icon-radius", radiusPx(radius * 0.8));
  set("--search-radius", radiusPx(Math.min(999, radius * 2.4)));
  set("--control-radius", radiusPx(Math.max(2, radius * 0.9)));
  set("--panel-radius", radiusPx(radius * 1.5));
  set("--dialog-radius", radiusPx(radius * 1.6));
  set("--settings-card-radius", radiusPx(radius * 1.1));
  set("--quickbar-radius", radiusPx(Math.min(999, radius * 2)));
  set("--rail-radius", radiusPx(radius * 1.4));
  set("--rail-item-radius", radiusPx(radius * 0.9));
  set("--checkbox-radius", radiusPx(Math.max(2, radius * 0.45)));
}

function applyWallpaper(settings: Settings): void {
  const image = state.wallpaperData || settings.wallpaperImage;
  const layer = els.app.style;
  if (settings.wallpaper === "custom" && image) {
    const fit = settings.wallpaperFit;
    const x = clampNumber(settings.wallpaperX, 0, 100);
    const y = clampNumber(settings.wallpaperY, 0, 100);
    const zoom = clampNumber(settings.wallpaperZoom, 100, 200);
    // 图片 data URL 可能有数 MB：外观未变化时跳过重复写入，避免每次设置保存都触发样式重算。
    if (
      appliedWallpaper &&
      appliedWallpaper.image === image &&
      appliedWallpaper.fit === fit &&
      appliedWallpaper.x === x &&
      appliedWallpaper.y === y &&
      appliedWallpaper.zoom === zoom
    ) {
      return;
    }
    layer.setProperty("--wallpaper-image", `url("${image}")`);
    const size =
      fit === "contain"
        ? "contain"
        : fit === "tile"
          ? "auto"
          : fit === "stretch"
            ? "100% 100%"
            : "cover";
    layer.setProperty("--wallpaper-size", size);
    layer.setProperty("--wallpaper-repeat", fit === "tile" ? "repeat" : "no-repeat");
    layer.setProperty("--wallpaper-x", `${x}%`);
    layer.setProperty("--wallpaper-y", `${y}%`);
    layer.setProperty("--wallpaper-zoom", String(zoom / 100));
    appliedWallpaper = { image, fit, x, y, zoom };
    return;
  }
  clearAppliedWallpaper();
}

function applyAppearance(): void {
  const settings = state.settings;
  els.app.dataset.theme = settings.theme;
  els.app.dataset.preset = THEME_PRESETS.some((preset) => preset.id === settings.themePreset)
    ? settings.themePreset
    : "default";
  els.app.dataset.mode = resolvedMode();
  els.app.dataset.accent = settings.accent;
  els.app.dataset.density = settings.density;
  els.app.dataset.corners = settings.corners;
  els.app.dataset.blur = settings.blur;
  els.app.dataset.wallpaper = settings.wallpaper;
  els.app.dataset.lowpower = String(settings.lowPower);
  // 圆角外侧的底色由 <html> 兜底，而 --app-bg / --dialog-bg 是按
  // [data-theme][data-mode] 属性选择器声明的，必须把配色属性镜像到 <html>。
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.dataset.mode = els.app.dataset.mode;
  root.dataset.accent = settings.accent;
  root.dataset.corners = settings.corners;
  document.documentElement.style.colorScheme = resolvedMode();

  const customAccent = HEX_COLOR.test(settings.customAccent) ? settings.customAccent : "#1b62d6";
  if (settings.accent === "custom") {
    els.app.style.setProperty("--accent-custom", customAccent);
    els.app.style.setProperty("--accent-fg-custom", accentForeground(customAccent));
  } else {
    els.app.style.removeProperty("--accent-custom");
    els.app.style.removeProperty("--accent-fg-custom");
  }

  if (settings.theme === "custom") {
    applyCustomPalette(settings.customPalette);
  } else {
    for (const key of CUSTOM_THEME_VARS) els.app.style.removeProperty(key);
    // 自定义调色板会内联覆盖这两个令牌，切回内置主题时要一并清掉。
    document.documentElement.style.removeProperty("--app-bg");
    document.documentElement.style.removeProperty("--dialog-bg");
  }

  els.app.style.setProperty(
    "--wallpaper-opacity",
    String(clampNumber(settings.wallpaperOpacity, 20, 100) / 100),
  );
  els.app.style.setProperty("--wallpaper-blur", `${clampNumber(settings.wallpaperBlur, 0, 40)}px`);
  els.app.style.setProperty(
    "--wallpaper-dim",
    String(clampNumber(settings.wallpaperDim, 0, 70) / 100),
  );
  applyWallpaper(settings);

  const current = THEME_OPTIONS.find((theme) => theme.id === settings.theme) ?? THEME_OPTIONS[0];
  els.themeQuickLabel.textContent = current.short;
  const themeBtn = document.getElementById("btn-theme-quick");
  if (themeBtn) {
    themeBtn.title = `当前：${current.name}（${current.note}），点击切换`;
  }
}

const WALLPAPER_THUMB_SIZE = 480;

/** 把完整壁纸压成卡片缩略图：列表与选择器只用小图，避免多张大图同时解码占用内存。 */
async function makeWallpaperThumb(dataUrl: string): Promise<string> {
  try {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    if (longest <= 0) return dataUrl;
    const scale = Math.min(1, WALLPAPER_THUMB_SIZE / longest);
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return dataUrl;
    context.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.72);
  } catch {
    return dataUrl;
  }
}

async function readWallpaperFull(id: string): Promise<string> {
  if (wallpaperFull?.id === id) return wallpaperFull.data;
  const data = await api.readWallpaper(id);
  if (data) wallpaperFull = { id, data };
  return data;
}

/** 把设置里的壁纸来源（壁纸库 id 或旧版内联图片）同步到运行时缓存。 */
async function syncWallpaperData(): Promise<void> {
  wallpaperNeedsReload = false;
  const settings = state.settings;
  if (settings.wallpaper !== "custom") {
    // 非自定义壁纸不需要保留整张图片数据。
    state.wallpaperData = "";
    wallpaperFull = null;
    applyAppearance();
    return;
  }
  if (settings.wallpaperAsset) {
    try {
      const data = await readWallpaperFull(settings.wallpaperAsset);
      state.wallpaperData = data;
    } catch {
      state.wallpaperData = "";
    }
    applyAppearance();
    return;
  }
  state.wallpaperData = settings.wallpaperImage ?? "";
  applyAppearance();
}

/** 打开壁纸页时逐张补齐缩略图：串行读取避免多张大图同时进内存，只保留压缩后的缩略图。 */
async function ensureWallpaperThumbs(): Promise<void> {
  if (wallpaperThumbsLoading) return;
  const assets = state.settings.wallpaperLibrary ?? [];
  const missing = assets.filter((asset) => !state.wallpaperThumbs[asset.id]);
  if (missing.length === 0) return;
  wallpaperThumbsLoading = true;
  let changed = false;
  try {
    for (const asset of missing) {
      if (backgroundSuspended) break;
      try {
        const data = await api.readWallpaper(asset.id);
        if (backgroundSuspended) break;
        if (!data) continue;
        const thumb = await makeWallpaperThumb(data);
        if (thumb && !state.wallpaperThumbs[asset.id]) {
          state.wallpaperThumbs = { ...state.wallpaperThumbs, [asset.id]: thumb };
          changed = true;
        }
      } catch {
        // 单张读取失败不影响其它壁纸
      }
    }
  } finally {
    wallpaperThumbsLoading = false;
  }
  if (changed) refreshActive();
}

darkMedia.addEventListener("change", () => {
  if (state.settings.colorMode === "system") {
    applyAppearance();
    if (state.settingsOpen) renderSettings();
  }
});

let saveChain: Promise<void> = Promise.resolve();

function queueSave(): void {
  if (state.loading) return;
  const snapshot = cloneSettings(state.settings);
  saveChain = saveChain
    .then(() => api.saveSettings(snapshot))
    .catch((error) => {
      showToast(`设置保存失败：${String(error)}`, "error");
    });
}

function patchSettings(patch: Partial<Settings>): void {
  state.settings = { ...state.settings, ...patch };
  applyAppearance();
  queueSave();
  scheduleRender();
}

/* ── render orchestration ─────────────────────────────────────── */

function scheduleRender(scope: "all" | "query" = "all"): void {
  if (scope === "all") renderScopeAll = true;
  if (backgroundSuspended) {
    hiddenRenderPending = true;
    return;
  }
  if (renderRaf) return;
  renderRaf = window.requestAnimationFrame(() => {
    renderRaf = 0;
    const full = renderScopeAll;
    renderScopeAll = true;
    if (full) renderAll();
    else renderQueryChange();
  });
}

/// 输入搜索词只影响顶栏、常用栏显隐和结果区，
/// 不重建左侧分类和状态栏，长列表输入时明显更轻。
function renderQueryChange(): void {
  if (state.workspace !== "launcher") {
    renderAll();
    return;
  }
  renderHeader();
  renderQuickbar();
  renderContent();
  renderPreviewPanel();
}

function renderAll(): void {
  if (backgroundSuspended) {
    hiddenRenderPending = true;
    return;
  }
  resultsQuery = "";
  // 设置弹层覆盖整个窗口：此时只需更新弹层与顶层确认框，
  // 不必重复重建被遮挡的启动台网格、侧栏和预览面板，切设置项时明显更轻。
  if (state.settingsOpen) {
    renderSettings();
    renderScanStatus();
    renderOverlays();
    return;
  }
  renderSurfaceTabs();
  renderRail();
  renderHeader();
  renderQuickbar();
  renderSurface();
  renderScanStatus();
  renderInspector();
  renderPreviewPanel();
  renderSettings();
  renderOverlays();
  renderWindowControlsState();
}

function installedWorkspaceTabs(): WorkspaceMeta[] {
  return WORKSPACE_TABS.filter((tab) => !tab.moduleId || moduleReady(tab.moduleId));
}

function renderSurfaceTabs(): void {
  const tabs = installedWorkspaceTabs();
  if (state.workspace !== "launcher" && !tabs.some((tab) => tab.id === state.workspace)) {
    state.workspace = "launcher";
  }
  if (tabs.length <= 1) {
    els.surfaceTabs.hidden = true;
    els.surfaceTabs.innerHTML = "";
    return;
  }
  els.surfaceTabs.hidden = false;
  els.surfaceTabs.innerHTML = tabs
    .map(
      (tab) => `<button class="surface-tab${state.workspace === tab.id ? " is-active" : ""}" role="tab" aria-selected="${
        state.workspace === tab.id
      }" data-surface="${tab.id}" title="${escapeHtml(tab.title)}">${icon(tab.glyph)}<span>${escapeHtml(
        tab.label,
      )}</span></button>`,
    )
    .join("");
}

function workspaceMeta(id: WorkspaceTab): WorkspaceMeta {
  return WORKSPACE_TABS.find((tab) => tab.id === id) ?? WORKSPACE_TABS[0];
}

function surfacePanel(id: WorkspaceTab): string {
  switch (id) {
    case "overview":
      return overviewPanel();
    case "background":
      return backgroundPanel();
    case "performance":
      return performancePanel();
    case "optimize":
      return optimizePanel();
    case "memory":
      return memoryPanel();
    case "cleanup":
      return cleanupPanel();
    default:
      return "";
  }
}

function renderSurface(): void {
  if (state.workspace === "launcher") {
    renderContent();
    return;
  }
  if (state.workspace === "overview" && !state.overviewLoading && !state.overviewLoaded) {
    void loadOverview();
  }
  els.skeleton.hidden = true;
  els.contentBody.hidden = false;

  const previousScroll = els.content.scrollTop;
  const shouldReset = state.resetScroll;
  state.resetScroll = false;
  const activeElement = document.activeElement;
  const activeKey =
    activeElement instanceof HTMLElement && els.contentBody.contains(activeElement)
      ? activeElement.dataset.focusKey
      : undefined;
  resetSelectionDom();
  els.contentBody.innerHTML = `<div class="surface-panel">${surfacePanel(state.workspace)}</div>`;
  observeIconHosts(els.contentBody);
  els.content.scrollTop = shouldReset ? 0 : previousScroll;
  if (activeKey) {
    els.contentBody.querySelector<HTMLElement>(`[data-focus-key="${activeKey}"]`)?.focus({
      preventScroll: true,
    });
  }
}

function refreshActive(): void {
  if (backgroundSuspended) {
    hiddenPanelRefreshPending = true;
    return;
  }
  if (state.settingsOpen) {
    // 设置打开时底层页面被遮挡，等关闭设置时 renderAll 会统一重建。
    renderSettings();
    renderOverlays();
    return;
  }
  renderSurfaceTabs();
  renderHeader();
  renderSurface();
  renderOverlays();
}

let panelRefreshRaf = 0;

/// 同一帧内的多次状态变化合并成一次重绘：
/// 后台 / 内存页并行加载多个数据源时不再连续重建整个面板，降低卡顿与渲染占用。
function schedulePanelRefresh(): void {
  if (backgroundSuspended) {
    hiddenPanelRefreshPending = true;
    return;
  }
  if (panelRefreshRaf) return;
  panelRefreshRaf = window.requestAnimationFrame(() => {
    panelRefreshRaf = 0;
    refreshActive();
  });
}

function setWorkspace(id: WorkspaceTab): void {
  const targetMeta = WORKSPACE_TABS.find((tab) => tab.id === id);
  if (targetMeta?.moduleId && state.modulesLoaded && !moduleReady(targetMeta.moduleId)) {
    showToast(`${moduleStatus(targetMeta.moduleId)?.name ?? "该功能"}插件未安装，请在设置 › 插件中安装`, "info");
    id = "launcher";
  }
  if (state.workspace === id) {
    if (id === "launcher") clearSearch(false);
    return;
  }
  state.workspace = id;
  state.resetScroll = true;
  state.inspectorId = null;
  state.selectedId = null;
  state.previewOpen = false;
  closeCommandPalette();
  closeMenu();
  renderAll();
  if (id === "overview") void loadOverview();
  if (id === "background") loadBackground();
  if (id === "performance") void loadPerformanceStatus();
  if (id === "optimize") {
    void loadPerformanceOptimize();
    void loadOptimizePower();
    void loadOptimizeHibernate();
    void loadOptimizeNetwork();
  }
  if (id === "memory") void loadMemoryStatus();
  if (id === "cleanup") {
    if (!state.cleanupScan) void loadCleanupScan();
    if (!state.cleanupApps) void loadCleanupApps();
    if (!state.cleanupHistory) void loadCleanupHistory();
  }
  if (id === "boot") loadBootState();
}

function visibleApps(): AppEntry[] {
  const hiddenRef = state.settings.hidden;
  if (visibleCache && visibleCache.apps === state.apps && visibleCache.hidden === hiddenRef) {
    return visibleCache.list;
  }
  const hidden = new Set(hiddenRef);
  const list = state.apps.filter((app) => !hidden.has(app.id));
  visibleCache = { apps: state.apps, hidden: hiddenRef, list };
  return list;
}

function appMap(): Map<string, AppEntry> {
  if (appMapCache && appMapCache.apps === state.apps) return appMapCache.map;
  const map = new Map(state.apps.map((app) => [app.id, app]));
  appMapCache = { apps: state.apps, map };
  return map;
}

function categoryById(id: string): Category | undefined {
  const categories = state.settings.categories;
  if (!categoryMapCache || categoryMapCache.categories !== categories) {
    categoryMapCache = {
      categories,
      map: new Map(categories.map((category) => [category.id, category])),
    };
  }
  return categoryMapCache.map.get(id);
}

function effectiveCategory(app: AppEntry): string {
  const overrides = state.settings.overrides;
  const categories = state.settings.categories;
  const cached = effectiveCategoryCache.get(app);
  if (cached && cached.overrides === overrides && cached.categories === categories) {
    return cached.id;
  }
  const override = overrides[app.id];
  let id: string;
  if (override && categoryById(override)) id = override;
  else if (categoryById(app.category)) id = app.category;
  else id = categoryById("other")?.id ?? categories[0]?.id ?? "other";
  effectiveCategoryCache.set(app, { overrides, categories, id });
  return id;
}

/** 当前排序与筛选下的可见应用列表；设置或排序变化时自动重建，避免每次渲染重复排序。 */
function sortedVisibleApps(): AppEntry[] {
  const hidden = state.settings.hidden;
  const recent = state.settings.recent;
  const usage = state.settings.usage;
  if (
    sortedVisibleCache &&
    sortedVisibleCache.apps === state.apps &&
    sortedVisibleCache.hidden === hidden &&
    sortedVisibleCache.sort === state.sort &&
    sortedVisibleCache.recent === recent &&
    sortedVisibleCache.usage === usage
  ) {
    return sortedVisibleCache.list;
  }
  const list = sortApps(visibleApps());
  sortedVisibleCache = { apps: state.apps, hidden, sort: state.sort, recent, usage, list };
  return list;
}

function categoryCounts(): Map<string, number> {
  const counts = new Map<string, number>();
  state.settings.categories.forEach((category) => counts.set(category.id, 0));
  visibleApps().forEach((app) => {
    const id = effectiveCategory(app);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  });
  return counts;
}

function recentApps(): AppEntry[] {
  const map = appMap();
  const hidden = new Set(state.settings.hidden);
  const seen = new Set<string>();
  const result: AppEntry[] = [];
  for (const entry of [...state.settings.recent].sort((a, b) => b.at - a.at)) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    const app = map.get(entry.id);
    if (app && !hidden.has(app.id)) result.push(app);
    if (result.length >= 20) break;
  }
  return result;
}

function pinnedApps(): AppEntry[] {
  const map = appMap();
  const hidden = new Set(state.settings.hidden);
  const result: AppEntry[] = [];
  for (const id of state.settings.pinned) {
    const app = map.get(id);
    if (app && !hidden.has(app.id)) result.push(app);
  }
  return result.slice(0, 9);
}

function recentRank(): Map<string, number> {
  const recent = state.settings.recent;
  if (recentRankCache && recentRankCache.recent === recent) return recentRankCache.rank;
  const rank = new Map<string, number>();
  [...recent]
    .sort((a, b) => b.at - a.at)
    .forEach((entry, index) => {
      if (!rank.has(entry.id)) rank.set(entry.id, index);
    });
  recentRankCache = { recent, rank };
  return rank;
}

function usageRank(): Map<string, number> {
  const usage = state.settings.usage ?? {};
  if (usageRankCache && usageRankCache.usage === usage) return usageRankCache.rank;
  const rank = new Map(Object.entries(usage).map(([id, count]) => [id, count]));
  usageRankCache = { usage, rank };
  return rank;
}

function sortApps(apps: AppEntry[]): AppEntry[] {
  if (state.sort === "recent") {
    const rank = recentRank();
    return [...apps].sort((a, b) => {
      const ra = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return collator.compare(a.name, b.name);
    });
  }
  if (state.sort === "frequent") {
    const usage = usageRank();
    return [...apps].sort((a, b) => {
      const ua = usage.get(a.id) ?? 0;
      const ub = usage.get(b.id) ?? 0;
      if (ua !== ub) return ub - ua;
      return collator.compare(a.name, b.name);
    });
  }
  return [...apps].sort((a, b) => collator.compare(a.name, b.name));
}

function cycleSort(): void {
  const index = SORT_MODES.indexOf(state.sort);
  state.sort = SORT_MODES[(index + 1) % SORT_MODES.length];
  state.cursorIndex = 0;
  state.selectedId = null;
  renderAll();
  showToast(`已按${SORT_LABELS[state.sort]}排序`, "info");
}

function currentNavTitle(): string {
  if (state.query.trim()) return "搜索结果";
  if (state.activeNav === "all") return "全部应用";
  if (state.activeNav === "recent") return "最近使用";
  if (state.activeNav === "pinned") return "常用应用";
  return categoryById(state.activeNav)?.name ?? "全部应用";
}

function relativeTime(timestamp: number | null): string {
  if (!timestamp) return "尚未扫描";
  const diff = Math.max(0, Date.now() - timestamp);
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(timestamp);
}

/* ── rail ─────────────────────────────────────────────────────── */

function renderRail(): void {
  if (
    state.activeNav !== "all" &&
    state.activeNav !== "recent" &&
    state.activeNav !== "pinned" &&
    !categoryById(state.activeNav)
  ) {
    state.activeNav = "all";
  }

  const counts = categoryCounts();
  const total = visibleApps().length;
  const primaryCounts: Record<string, number> = {
    all: total,
    recent: recentApps().length,
    pinned: pinnedApps().length,
  };

  els.railPrimary.querySelectorAll<HTMLElement>("[data-nav]").forEach((item) => {
    const nav = item.dataset.nav ?? "";
    item.classList.toggle("is-active", state.activeNav === nav);
    if (state.activeNav === nav) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
    const count = item.querySelector<HTMLElement>(".rail-count");
    if (count) count.textContent = String(primaryCounts[nav] ?? 0);
  });

  els.railCategories.innerHTML = state.settings.categories
    .map((category) => {
      const count = counts.get(category.id) ?? 0;
      const color = categoryColor(category.id, state.settings.categories);
      const active = state.activeNav === category.id;
      const compactIcon =
        category.builtin === false
          ? `<span class="rail-cat-letter" style="--cat-color:${color}">${escapeHtml(
              category.name.slice(0, 1),
            )}</span>`
          : icon(categoryGlyph(category.id), "rail-cat-glyph");
      return `<button class="rail-item${active ? " is-active" : ""}" data-nav="${escapeHtml(
        category.id,
      )}" data-cat-drop="${escapeHtml(category.id)}" title="拖入应用可归类到「${escapeHtml(
        category.name,
      )}」"${active ? ' aria-current="page"' : ""}>
        <span class="rail-cat-icon"><span class="rail-dot" style="--cat-color:${color}"></span>${compactIcon}</span>
        <span class="rail-text">${escapeHtml(category.name)}</span>
        <span class="rail-count">${count}</span>
      </button>`;
    })
    .join("");

  const settingsBtn = document.getElementById("btn-settings");
  settingsBtn?.classList.toggle("is-active", state.settingsOpen);
}

/* ── header / quickbar ────────────────────────────────────────── */

function renderHeader(): void {
  if (state.workspace !== "launcher") {
    const meta = workspaceMeta(state.workspace);
    els.headActions.hidden = true;
    els.viewTitle.textContent = meta.title;
    els.titlebarCrumb.textContent = meta.title;
    document.title = `${meta.title} · 启点`;
    els.viewSub.innerHTML = `<span>${escapeHtml(meta.description)}</span><span class="sep"></span><span><kbd>Esc</kbd> 返回应用</span>`;
    els.statusCount.textContent = meta.title;
    els.statusRight.innerHTML = "<span><kbd>Esc</kbd> 返回应用</span>";
    return;
  }
  els.headActions.hidden = false;
  const title = currentNavTitle();
  els.viewTitle.textContent = title;
  els.titlebarCrumb.textContent = title;
  document.title = `${title} · 启点`;

  const visible = visibleApps();
  const total = visible.length;
  const parts: string[] = [];
  if (state.query.trim()) {
    parts.push(`${state.lastResults.length} 个匹配`);
    parts.push("↑ ↓ 选择 · Enter 启动");
  } else if (state.activeNav === "recent") {
    parts.push(`${recentApps().length} 个应用`);
    parts.push("按最近启动排序");
  } else if (state.activeNav === "pinned") {
    parts.push(`${pinnedApps().length} 个应用`);
    parts.push("Alt + 1–9 快速启动");
  } else if (state.activeNav !== "all") {
    const category = categoryById(state.activeNav);
    const categoryCount = visible.filter((app) => effectiveCategory(app) === state.activeNav).length;
    parts.push(`${categoryCount} 个应用`);
    if (category) parts.push(`自动归类为「${category.name}」`);
  } else {
    parts.push(`${total} 个应用`);
    const categoriesUsed = new Set(visible.map((app) => effectiveCategory(app))).size;
    if (total > 0) parts.push(`自动归入 ${categoriesUsed} 类`);
    if (state.scanning) parts.push("正在扫描本机");
    else parts.push(`上次扫描 ${relativeTime(state.scannedAt)}`);
  }
  els.viewSub.innerHTML = parts
    .map((part, index) => `${index > 0 ? '<span class="sep"></span>' : ""}${escapeHtml(part)}`)
    .join("");

  els.statusCount.textContent = `${total} 个应用`;

  const sortUse = els.btnSort.querySelector("use");
  sortUse?.setAttribute("href", "#i-sort");
  els.btnSort.classList.toggle("is-on", state.sort !== "name");
  els.btnSort.title = `当前按${SORT_LABELS[state.sort]}排序，点击切换为${
    SORT_LABELS[SORT_MODES[(SORT_MODES.indexOf(state.sort) + 1) % SORT_MODES.length]]
  }`;

  const viewUse = els.btnView.querySelector("use");
  viewUse?.setAttribute("href", state.view === "grid" ? "#i-list" : "#i-grid");
  els.btnView.title = state.view === "grid" ? "切换为列表视图" : "切换为图标视图";

  els.searchWrap.classList.toggle("has-query", state.query.length > 0);
  els.searchClear.hidden = state.query.length === 0;
  els.statusRight.innerHTML = state.query.trim()
    ? "<span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 启动</span>"
    : "<span><kbd>Ctrl</kbd><kbd>K</kbd> 命令</span><span><kbd>F1</kbd> 预览</span><span><kbd>右键</kbd> 更多</span>";
}

function renderQuickbar(): void {
  const pinned = pinnedApps();
  if (state.workspace !== "launcher" || pinned.length === 0 || state.query.trim()) {
    els.quickbar.hidden = true;
    els.quickbarItems.innerHTML = "";
    return;
  }
  els.quickbar.hidden = false;
  els.quickbarItems.innerHTML = pinned
    .map((app, index) => {
      const iconMarkup = renderIconMarkup(app);
      const hostAttr = iconHostAttr(app);
      return `<button class="quick-item" data-quick-id="${escapeHtml(app.id)}" title="${escapeHtml(
        app.name,
      )} · Alt + ${index + 1}">
        <span class="quick-icon"${hostAttr}>${iconMarkup}</span>
        <span class="quick-name">${escapeHtml(app.name)}</span>
        <kbd class="quick-key">${index + 1}</kbd>
      </button>`;
    })
    .join("");
  observeIconHosts(els.quickbarItems);
}

/* ── icons ────────────────────────────────────────────────────── */

function iconHostAttr(app: AppEntry): string {
  if (app.visual || iconCache.has(app.id)) return "";
  // 有自定义协议直读地址时不挂观察器：只有协议失败（或预览模式无协议）才需要 loadIcons 兜底。
  if (!protocolIconMiss.has(app.id) && api.iconUrl(app.id)) return "";
  return ` data-icon-host="${escapeHtml(app.id)}"`;
}

function renderIconMarkup(app: AppEntry): string {
  const cached = cachedIcon(app.id);
  if (cached) {
    return `<img src="${cached}" alt="" draggable="false" loading="lazy" decoding="async" />`;
  }
  if (app.visual) {
    return `<div class="mock-icon" style="--tone:${app.visual.tone}">${icon(app.visual.glyph)}</div>`;
  }
  // 优先走自定义协议直读磁盘缓存；协议失效的应用记入 miss 集，交给 loadIcons 兜底。
  const direct = protocolIconMiss.has(app.id) ? null : api.iconUrl(app.id);
  if (direct) {
    return `<img src="${direct}" alt="" draggable="false" loading="lazy" decoding="async" data-icon-protocol="${escapeHtml(
      app.id,
    )}" />`;
  }
  return placeholderIconMarkup();
}

function placeholderIconMarkup(): string {
  return `<div class="mock-icon placeholder-icon">${icon("monitor")}</div>`;
}

/** 复用同一个观察器并只观察新增节点：重复渲染、预览切换时不再整页重建观察器。 */
function observeIconHostNodes(hosts: Iterable<HTMLElement>): void {
  let observer: IntersectionObserver | null = null;
  for (const host of hosts) {
    if (observedIconHosts.has(host)) continue;
    observer ??= ensureIconObserver();
    observedIconHosts.add(host);
    observer.observe(host);
  }
}

function ensureIconObserver(): IntersectionObserver {
  if (iconObserver) return iconObserver;
  iconObserver = new IntersectionObserver(
    (entries) => {
      const ids = new Set<string>();
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const id = (entry.target as HTMLElement).dataset.iconHost;
        if (id) ids.add(id);
      }
      if (ids.size > 0) enqueueIcons([...ids]);
    },
    { root: null, rootMargin: "800px 0px" },
  );
  return iconObserver;
}

function observeIconHosts(root: ParentNode = els.contentBody): void {
  observeIconHostNodes(root.querySelectorAll<HTMLElement>("[data-icon-host]"));
}

/** 分帧追加剩余的分类区块，避免首帧一次性生成几千个 DOM 节点。 */
function flushPendingSections(): void {
  if (backgroundSuspended || sectionFlushTimer !== 0) return;
  sectionFlushTimer = window.setTimeout(() => {
    sectionFlushTimer = 0;
    const html = pendingSections.shift();
    if (html === undefined) return;
    const template = document.createElement("template");
    template.innerHTML = html;
    const hosts = Array.from(template.content.querySelectorAll<HTMLElement>("[data-icon-host]"));
    els.contentBody.appendChild(template.content);
    observeIconHostNodes(hosts);
    if (pendingSections.length > 0) flushPendingSections();
  }, 16);
}

function enqueueIcons(ids: string[], force = false): void {
  if (state.memorySqueezed || backgroundSuspended) return;
  const map = appMap();
  for (const id of ids) {
    const app = map.get(id);
    if (!app || app.visual || iconCache.has(id) || iconRequested.has(id)) continue;
    // 协议能直读磁盘时不必走 IPC；协议失败（protocolIconMiss）或显式 force 才回退分批加载。
    if (!force && !protocolIconMiss.has(id) && api.iconUrl(id)) continue;
    if (!iconQueue.includes(id)) iconQueue.push(id);
  }
  if (iconQueue.length === 0) return;
  window.clearTimeout(iconFlushTimer);
  iconFlushTimer = window.setTimeout(() => void flushIconQueue(), 10);
}

/// 启动或扫描完成后延迟预热图标；窗口隐藏 / 最小化时先挂起，回到前台再继续。
function scheduleWarmIcons(delay = 3000): void {
  if (!isTauri) return;
  if (backgroundSuspended) {
    warmPending = true;
    return;
  }
  window.clearTimeout(warmIconsTimer);
  warmIconsTimer = window.setTimeout(() => void warmIconsStep(), delay);
}

async function warmIconsStep(): Promise<void> {
  if (state.loading || state.memorySqueezed || backgroundSuspended) return;
  if (!(await windowActive())) {
    warmPending = true;
    return;
  }
  try {
    const result = await api.warmIcons();
    if (backgroundSuspended) return;
    if (result.processed > 0) {
      // 预热推进后清掉失败记录，后续渲染可重新走协议加载。
      protocolIconMiss.clear();
    }
    if (result.processed > 0 && result.pending > 0) {
      // 分批预热：可见时继续下一批，隐藏或最小化时留到下次回到前台。
      if (!(await windowActive())) {
        warmPending = true;
        return;
      }
      window.clearTimeout(warmIconsTimer);
      warmIconsTimer = window.setTimeout(() => void warmIconsStep(), 900);
    }
  } catch {
    // 预热失败不影响列表展示，滚动时仍会按需提取。
  }
}

/** 启动到托盘时挂起的工作：首次回到前台补做壁纸、扫描与图标预热。 */
function flushDeferredStartup(): void {
  if (!deferredStartup) return;
  deferredStartup = false;
  void notifyAutoUpdatedModules();
  if (deferredWallpaper) {
    deferredWallpaper = false;
    void syncWallpaperData();
  }
  const refreshHours = state.settings.autoRefreshHours;
  const stale =
    state.scannedAt === null ||
    (refreshHours > 0 && Date.now() - state.scannedAt > refreshHours * 3_600_000);
  if (stale) void runScan(false, true);
  window.setTimeout(() => void pruneMissingApps(true), 1200);
  window.setTimeout(() => void cleanupLegacyAi(), 9000);
  scheduleWarmIcons(1500);
  window.setTimeout(() => void ensurePinyin(), 600);
}

/** 3.0.0 下线 AI 插件后，清掉旧版本下载的模型与运行时，只在实际存在时提示一次。 */
async function cleanupLegacyAi(): Promise<void> {
  if (!isTauri) return;
  try {
    const freed = await api.cleanupLegacyAi();
    if (freed > 0) {
      showToast(`已清理旧版 AI 组件，释放 ${formatBytes(freed)}`, "success");
    }
  } catch {
    // 清理失败不影响使用，下次启动会再试。
  }
}

async function flushIconQueue(): Promise<void> {
  if (
    state.memorySqueezed ||
    backgroundSuspended ||
    iconInFlight >= ICON_MAX_INFLIGHT ||
    iconQueue.length === 0
  ) {
    return;
  }
  const batch = iconQueue.splice(0, ICON_BATCH_SIZE);
  iconInFlight += 1;
  batch.forEach((id) => iconRequested.add(id));
  if (iconQueue.length > 0) {
    window.clearTimeout(iconFlushTimer);
    iconFlushTimer = window.setTimeout(() => void flushIconQueue(), 0);
  }
  try {
    const result = await api.loadIcons(batch);
    // 内存回收或窗口隐藏后这批结果已经不需要，丢弃即可，恢复时重新按需加载。
    if (state.memorySqueezed || backgroundSuspended) return;
    const loaded: string[] = [];
    for (const [id, url] of Object.entries(result)) {
      if (!url) continue;
      cacheIcon(id, url);
      loaded.push(id);
    }
    updateIconHosts(loaded);
  } catch {
    // 图标缺失时保留字母占位，不阻塞主流程
  } finally {
    iconInFlight -= 1;
    if (!state.memorySqueezed && !backgroundSuspended && iconQueue.length > 0) {
      window.clearTimeout(iconFlushTimer);
      iconFlushTimer = window.setTimeout(() => void flushIconQueue(), 0);
    }
  }
}

/// 一次性扫描所有待替换节点，避免按图标逐个查询 DOM；
/// 替换后移除 data-icon-host，后续渲染与观察者不会重复处理。
function updateIconHosts(ids: string[]): void {
  if (ids.length === 0) return;
  const pending = new Set(ids);
  document.querySelectorAll<HTMLElement>("[data-icon-host]").forEach((host) => {
    const id = host.dataset.iconHost;
    if (!id || !pending.has(id)) return;
    const url = cachedIcon(id);
    if (!url) return;
    host.innerHTML = `<img src="${url}" alt="" draggable="false" loading="lazy" decoding="async" />`;
    host.removeAttribute("data-icon-host");
    observedIconHosts.delete(host);
    iconObserver?.unobserve(host);
    protocolIconMiss.delete(id);
    iconRetryCount.delete(id);
  });
}

/* ── content ──────────────────────────────────────────────────── */

function searchTokens(): string[] {
  return normalizeText(state.query).split(/\s+/).filter(Boolean);
}

/** 取应用当前的搜索索引；分类、名称、发布者或拼音库状态变化时自动重建。 */
function searchIndex(app: AppEntry): SearchIndex {
  const categoryName = categoryById(effectiveCategory(app))?.name ?? "";
  const key = `${searchIndexGeneration()}\u0001${categoryName}\u0001${app.name}\u0001${
    app.publisher ?? ""
  }\u0001${app.version ?? ""}`;
  const cached = searchIndexCache.get(app);
  if (cached && cached.key === key) return cached.index;
  const index = buildSearchIndex(app, categoryName);
  searchIndexCache.set(app, { key, index });
  return index;
}

/** 按需加载拼音库；加载完成后失效旧索引、刷新当前搜索结果并预热索引。 */
async function ensurePinyin(): Promise<void> {
  if (pinyinLoaded()) return;
  if (!pinyinRequest) {
    pinyinRequest = loadPinyin().finally(() => {
      pinyinRequest = null;
    });
  }
  await pinyinRequest;
  if (!pinyinLoaded()) return;
  searchIndexCache = new WeakMap();
  searchWarmApps = null;
  searchWarmIndex = 0;
  if (state.query.trim()) {
    resultsQuery = "";
    scheduleRender("query");
  } else if (
    state.settingsOpen &&
    state.settingsTab === "boot" &&
    (state.hotkeyAppSearch.trim() || state.trayQuickSearch.trim())
  ) {
    refreshBootPickerRegion(state.hotkeyAppSearch.trim() ? "hotkey" : "tray");
  }
  if (state.commandOpen && state.commandMode === "center" && state.commandQuery.trim()) {
    renderCommandResults();
  }
  scheduleSearchWarm(120);
}

/** 空闲时按帧预热搜索索引，避免首次输入关键词时集中做拼音转换造成卡顿。 */
function scheduleSearchWarm(delay = 400): void {
  if (!pinyinLoaded() || state.memorySqueezed || backgroundSuspended) return;
  if (searchWarmApps === state.apps && searchWarmIndex > 0) return;
  window.clearTimeout(searchWarmTimer);
  searchWarmTimer = window.setTimeout(() => {
    searchWarmTimer = 0;
    warmSearchIndexStep();
  }, delay);
}

function warmSearchIndexStep(): void {
  if (!pinyinLoaded() || state.memorySqueezed || backgroundSuspended) return;
  if (searchWarmApps !== state.apps) {
    searchWarmApps = state.apps;
    searchWarmIndex = 0;
  }
  const list = visibleApps();
  const end = Math.min(list.length, searchWarmIndex + 30);
  for (let index = searchWarmIndex; index < end; index += 1) {
    const app = list[index];
    if (app) searchIndex(app);
  }
  searchWarmIndex = end;
  if (end < list.length) {
    searchWarmTimer = window.setTimeout(warmSearchIndexStep, 16);
  }
}

/**
 * 搜索结果按匹配质量降序；同分时保持当前排序偏好（名称 / 最近 / 常用）的相对顺序。
 * 评分覆盖名称、紧凑名、词首缩写、拼音全拼与首字母、发布者、分类、版本与安装路径，
 * 因此「小米」「xiaomi」「xm」「小米互联」都能命中，短拉丁词也不会因为裸子串乱入。
 */
function collectSearchResults(
  tokens: string[],
  phrase: string,
  fuzzy: boolean,
  source: AppEntry[] = sortedVisibleApps(),
): AppEntry[] {
  const scored: { app: AppEntry; score: number; boost: number; order: number }[] = [];
  // 常用 / 最近使用只用来裁决「评分完全相同」的应用，不参与评分本身，
  // 避免热门但弱相关的应用被抬到强相关结果前面（跨档反转）。
  const usage = usageRank();
  const recent = recentRank();
  source.forEach((app, order) => {
    const index = searchIndex(app);
    const score = matchScore(index, tokens, phrase) ??
      (fuzzy ? fuzzyMatchScore(index, tokens, phrase) : null);
    if (score === null) return;
    const rank = recent.get(app.id);
    const boost =
      Math.min(usage.get(app.id) ?? 0, 20) * 2 +
      (rank === undefined ? 0 : Math.max(0, 20 - rank));
    scored.push({ app, score, boost, order });
  });
  scored.sort((a, b) => b.score - a.score || b.boost - a.boost || a.order - b.order);
  return scored.map((item) => item.app);
}

function searchResults(tokens = searchTokens()): AppEntry[] {
  devPerfStart("searchFilter");
  if (tokens.length === 0) {
    devPerfEnd("searchFilter");
    return [];
  }
  const phrase = normalizeText(state.query);
  // 先走精确 / 前缀 / 拼音 / 路径等常规匹配；一个都没有时才启用模糊兜底，
  // 避免模糊结果混进正常搜索，同时保证拼写略错时不至于完全搜不到。
  const strict = collectSearchResults(tokens, phrase, false);
  const results = strict.length > 0 ? strict : collectSearchResults(tokens, phrase, true);
  devPerfEnd("searchFilter");
  return results;
}

/** 归一化文本并保留每个字符对应的原文下标，用于高亮定位；按名称缓存避免逐键重复计算。 */
function highlightMaps(text: string): HighlightMap {
  const cached = highlightMapCache.get(text);
  if (cached) {
    highlightMapCache.delete(text);
    highlightMapCache.set(text, cached);
    return cached;
  }
  let value = "";
  let compact = "";
  const map: number[] = [];
  const compactMap: number[] = [];
  let offset = 0;
  for (const char of text) {
    const start = offset;
    offset += char.length;
    const normalized = char
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    const kept = /[\p{L}\p{N}]/u.test(normalized) ? normalized : " ";
    for (const piece of kept) {
      value += piece;
      map.push(start);
      if (piece !== " ") {
        compact += piece;
        compactMap.push(start);
      }
    }
  }
  const result: HighlightMap = { value, map, compact, compactMap };
  if (highlightMapCache.size >= HIGHLIGHT_CACHE_LIMIT) {
    const oldest = highlightMapCache.keys().next().value;
    if (oldest !== undefined) highlightMapCache.delete(oldest);
  }
  highlightMapCache.set(text, result);
  return result;
}

/** 把 token 在归一化串中的所有出现位置换算成原文区间。 */
function collectHighlightRanges(
  haystack: string,
  source: number[],
  token: string,
  ranges: { start: number; end: number }[],
): void {
  let index = haystack.indexOf(token);
  while (index >= 0 && ranges.length < 64) {
    const start = source[index];
    const last = source[index + token.length - 1];
    if (start !== undefined && last !== undefined) ranges.push({ start, end: last + 1 });
    index = haystack.indexOf(token, index + 1);
  }
}

function highlight(text: string, tokens: string[]): string {
  if (tokens.length === 0) return escapeHtml(text);
  const { value, map, compact, compactMap } = highlightMaps(text);
  const ranges: { start: number; end: number }[] = [];
  for (const token of tokens) {
    collectHighlightRanges(value, map, token, ranges);
    collectHighlightRanges(compact, compactMap, token, ranges);
  }
  if (ranges.length === 0) return escapeHtml(text);
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: { start: number; end: number }[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ start: range.start, end: range.end });
  }
  let html = "";
  let cursor = 0;
  for (const range of merged) {
    html += escapeHtml(text.slice(cursor, range.start));
    html += `<mark>${escapeHtml(text.slice(range.start, range.end))}</mark>`;
    cursor = range.end;
  }
  return `${html}${escapeHtml(text.slice(cursor))}`;
}

function renderAppTile(app: AppEntry, tokens: string[]): string {
  const category = categoryById(effectiveCategory(app));
  const categoryName = category?.name ?? "其他";
  const pinned = state.settings.pinned.includes(app.id);
  const isCursor = tokens.length > 0 && state.lastResults[state.cursorIndex]?.id === app.id;
  const selected = state.selectedId === app.id || isCursor;
  const hostAttr = iconHostAttr(app);
  return `<div class="app-tile${isCursor ? " is-cursor" : ""}${
    selected ? " is-selected" : ""
  }" role="button" tabindex="-1" draggable="true" data-app-id="${escapeHtml(
    app.id,
  )}" title="${escapeHtml(app.name)}${app.publisher ? ` · ${escapeHtml(app.publisher)}` : ""}">
    ${pinned ? `<span class="tile-pin">${icon("pin")}</span>` : ""}
    <span class="app-icon"${hostAttr}>${renderIconMarkup(app)}</span>
    <span class="app-name">${highlight(app.name, tokens)}</span>
    <span class="app-sub">${escapeHtml(app.publisher ?? categoryName)}</span>
    <button class="tile-info" data-inspect="${escapeHtml(
      app.id,
    )}" tabindex="-1" aria-label="查看 ${escapeHtml(app.name)} 详情">${icon("info")}</button>
  </div>`;
}

function renderAppRow(app: AppEntry, tokens: string[]): string {
  const category = categoryById(effectiveCategory(app));
  const categoryName = category?.name ?? "其他";
  const color = categoryColor(effectiveCategory(app), state.settings.categories);
  const pinned = state.settings.pinned.includes(app.id);
  const isCursor = tokens.length > 0 && state.lastResults[state.cursorIndex]?.id === app.id;
  const selected = state.selectedId === app.id || isCursor;
  const hostAttr = iconHostAttr(app);
  return `<div class="app-row${isCursor ? " is-cursor" : ""}${
    selected ? " is-selected" : ""
  }" role="button" tabindex="-1" draggable="true" data-app-id="${escapeHtml(
    app.id,
  )}">
    <span class="app-icon"${hostAttr}>${renderIconMarkup(app)}</span>
    <span class="row-main">
      <span class="row-name">${highlight(app.name, tokens)}${pinned ? ` ${icon("pin", "row-pin")}` : ""}</span>
      <span class="row-sub">${escapeHtml(app.publisher ?? "未知发布者")} · ${escapeHtml(categoryName)}</span>
    </span>
    <span class="row-badge" style="--cat-color:${color}">${escapeHtml(categoryName)}</span>
    <span class="row-version">${app.version ? `v${escapeHtml(app.version)}` : ""}</span>
    <button class="row-info-btn" data-inspect="${escapeHtml(
      app.id,
    )}" tabindex="-1" aria-label="查看 ${escapeHtml(app.name)} 详情">${icon("info")}</button>
    <span class="row-launch">${icon("arrow-up-right")}</span>
  </div>`;
}

function renderApps(list: AppEntry[], tokens: string[] = []): string {
  if (list.length === 0) return "";
  if (state.view === "list") {
    return `<div class="app-list">${list.map((app) => renderAppRow(app, tokens)).join("")}</div>`;
  }
  return `<div class="grid">${list.map((app) => renderAppTile(app, tokens)).join("")}</div>`;
}

function emptyState(
  glyph: string,
  title: string,
  description: string,
  actions: { action: EmptyAction; label: string; primary?: boolean }[],
): string {
  return `<div class="state">
    <div class="state-art">${icon(glyph)}</div>
    <h2>${escapeHtml(title)}</h2>
    <p>${escapeHtml(description)}</p>
    <div class="state-actions">${actions
      .map(
        ({ action, label, primary }) =>
          `<button class="${primary ? "primary-btn" : "ghost-btn"}" data-empty-action="${action}">${escapeHtml(
            label,
          )}</button>`,
      )
      .join("")}</div>
  </div>`;
}

function renderContent(): void {
  devPerfStart("renderContent");
  if (state.loading || (state.apps.length === 0 && state.scanning)) {
    els.skeleton.hidden = false;
    els.contentBody.hidden = true;
    els.contentBody.innerHTML = "";
    pendingSections = [];
    resetSelectionDom();
    devPerfEnd("renderContent");
    return;
  }
  els.skeleton.hidden = true;
  els.contentBody.hidden = false;

  const previousScroll = els.content.scrollTop;
  const shouldReset = state.resetScroll;
  state.resetScroll = false;
  pendingSections = [];

  const tokens = searchTokens();
  const query = state.query.trim();
  const visible = visibleApps();
  const alertHtml = state.scanError
    ? `<div class="alert">${icon("info")}<div class="alert-copy"><strong>${
        state.bootFailed ? "无法载入本地索引" : "扫描未完成"
      }</strong>${escapeHtml(state.scanError)}</div><button data-empty-action="${
        state.bootFailed ? "retry-boot" : "scan"
      }">重试</button></div>`
    : "";

  let body = "";
  let resultsForCursor: AppEntry[] = [];

  if (query.length > 0) {
    if (resultsQuery !== state.query) {
      state.lastResults = searchResults(tokens);
      resultsQuery = state.query;
    }
    resultsForCursor = state.lastResults;
    state.cursorIndex = Math.min(state.cursorIndex, Math.max(0, resultsForCursor.length - 1));
    body =
      resultsForCursor.length === 0
        ? emptyState(
            "search",
            "没有找到匹配的应用",
            `未找到与「${query}」相关的结果。试试应用名称、发布者或分类，也可以用空格分隔多个关键词。`,
            [{ action: "clear-search", label: "清除搜索", primary: true }],
          )
        : renderApps(resultsForCursor, tokens);
  } else if (visible.length === 0) {
    body = state.bootFailed
      ? emptyState("info", "无法载入应用索引", "请确认应用的数据目录可读写，然后重试。", [
          { action: "retry-boot", label: "重新载入", primary: true },
        ])
      : emptyState(
          "grid",
          "还没有发现应用",
          "扫描开始菜单与卸载注册表，会自动整理出可启动的软件。不会读取文件内容，也不会联网。",
          [
            { action: "scan", label: "扫描本机应用", primary: true },
            { action: "settings-scan", label: "扫描设置" },
          ],
        );
  } else if (state.activeNav === "recent") {
    const recent = recentApps();
    body =
      recent.length === 0
        ? emptyState("clock", "还没有使用记录", "从启点启动过的应用会按时间出现在这里。启动记录只保存在本机。", [
            { action: "all", label: "浏览全部应用", primary: true },
          ])
        : renderApps(recent, tokens);
  } else if (state.activeNav === "pinned") {
    const pinned = pinnedApps();
    body =
      pinned.length === 0
        ? emptyState("pin", "还没有固定应用", "右键任意应用选择「固定到常用」，它会出现在顶部快捷栏，并支持 Alt + 数字快速启动。", [
            { action: "all", label: "浏览全部应用", primary: true },
          ])
        : renderApps(pinned, tokens);
  } else if (state.activeNav !== "all") {
    const category = categoryById(state.activeNav);
    const list = sortedVisibleApps().filter(
      (app) => effectiveCategory(app) === state.activeNav,
    );
    body =
      list.length === 0
        ? emptyState(
            "layers",
            category ? `「${category.name}」还是空的` : "这个分类还是空的",
            "把应用拖到左侧分类即可归类；也可以右键应用，选择「移动到分类」。",
            [
              { action: "all", label: "查看全部应用", primary: true },
              { action: "settings-categories", label: "管理分类" },
            ],
          )
        : renderApps(list, tokens);
  } else {
    const buckets = new Map<string, AppEntry[]>();
    for (const app of sortedVisibleApps()) {
      const id = effectiveCategory(app);
      const bucket = buckets.get(id);
      if (bucket) bucket.push(app);
      else buckets.set(id, [app]);
    }
    const groups = state.settings.categories
      .map((category) => {
        const list = buckets.get(category.id) ?? [];
        return { category, list };
      })
      .filter((group) => group.list.length > 0);

    if (groups.length === 0) {
      body = emptyState("grid", "还没有分类内容", "扫描完成后，应用会自动落入对应分类。", [
        { action: "scan", label: "重新扫描", primary: true },
      ]);
    } else {
      // 应用很多时首帧只渲染前几组，其余分组按帧追加，首屏更快出现。
      const FIRST_FRAME_GROUPS = 3;
      const renderGroup = ({ category, list }: { category: Category; list: AppEntry[] }) => {
        const color = categoryColor(category.id, state.settings.categories);
        return `<section class="section">
          <div class="section-head">
            <span class="section-dot" style="--cat-color:${color}"></span>
            <span class="section-title">${escapeHtml(category.name)}</span>
            <span class="section-count">${list.length}</span>
            <span class="section-line"></span>
            <button class="section-more" data-section-cat="${escapeHtml(
              category.id,
            )}" title="查看「${escapeHtml(category.name)}」分类">查看 ${icon("chevron-right")}</button>
          </div>
          ${renderApps(list, tokens)}
        </section>`;
      };
      if (groups.length <= FIRST_FRAME_GROUPS) {
        body = groups.map(renderGroup).join("");
      } else {
        body = groups.slice(0, FIRST_FRAME_GROUPS).map(renderGroup).join("");
        pendingSections = groups.slice(FIRST_FRAME_GROUPS).map(renderGroup);
      }
    }
  }

  state.lastResults = resultsForCursor;
  resetSelectionDom();
  els.contentBody.innerHTML = `${alertHtml}${body}`;
  adoptSelectionDom();
  observeIconHosts(els.contentBody);
  if (shouldReset) els.content.scrollTop = 0;
  else els.content.scrollTop = previousScroll;
  if (pendingSections.length > 0) flushPendingSections();
  devPerfEnd("renderContent");
}

/* ── scan ─────────────────────────────────────────────────────── */

/** 移除已不存在的应用时同步清理图标缓存、常用/最近/隐藏与分类覆盖，避免留下空引用。 */
function forgetRemovedAppIds(ids: Set<string>): void {
  if (ids.size === 0) return;
  ids.forEach((id) => {
    iconCache.delete(id);
    iconRequested.delete(id);
    protocolIconMiss.delete(id);
  });
  const pinned = state.settings.pinned.filter((id) => !ids.has(id));
  const recent = state.settings.recent.filter((entry) => !ids.has(entry.id));
  const hidden = state.settings.hidden.filter((id) => !ids.has(id));
  const overrides = { ...state.settings.overrides };
  let overrideChanged = false;
  for (const id of Object.keys(overrides)) {
    if (ids.has(id)) {
      delete overrides[id];
      overrideChanged = true;
    }
  }
  const settingsChanged =
    pinned.length !== state.settings.pinned.length ||
    recent.length !== state.settings.recent.length ||
    hidden.length !== state.settings.hidden.length ||
    overrideChanged;
  if (settingsChanged) {
    state.settings = { ...state.settings, pinned, recent, hidden, overrides };
    queueSave();
  }
  if (state.inspectorId && ids.has(state.inspectorId)) state.inspectorId = null;
  if (state.selectedId && ids.has(state.selectedId)) state.selectedId = null;
  if (state.commandAppId && ids.has(state.commandAppId)) closeCommandPalette();
}

/**
 * 写入一次扫描结果：按 id 做 diff，只有确实变化时才替换列表、清理旧引用并补拉新图标。
 * 返回新增/移除数量，供 toast 决定是否提示。
 */
function applyScanResult(
  apps: AppEntry[],
  scannedAt: number,
): { added: number; removed: number } {
  const previousIds = new Set(state.apps.map((app) => app.id));
  const nextIds = new Set(apps.map((app) => app.id));
  const addedApps = apps.filter((app) => !previousIds.has(app.id));
  const removedIds = new Set(
    state.apps.filter((app) => !nextIds.has(app.id)).map((app) => app.id),
  );
  state.scannedAt = scannedAt;
  if (addedApps.length === 0 && removedIds.size === 0) {
    // 没有增删时也顺手补拉此前协议直读失败的图标，其余情况完全静默。
    const retryIcons = apps
      .filter((app) => !app.visual && !iconCache.has(app.id) && protocolIconMiss.has(app.id))
      .map((app) => app.id);
    if (retryIcons.length > 0) enqueueIcons(retryIcons, true);
    return { added: 0, removed: 0 };
  }
  state.apps = apps;
  scheduleSearchWarm(1200);
  forgetRemovedAppIds(removedIds);
  const addedIds = new Set(addedApps.map((app) => app.id));
  const missingIcons = apps
    .filter(
      (app) =>
        !app.visual &&
        !iconCache.has(app.id) &&
        (addedIds.has(app.id) || protocolIconMiss.has(app.id)),
    )
    .map((app) => app.id);
  if (missingIcons.length > 0) enqueueIcons(missingIcons, true);
  scheduleWarmIcons(1200);
  return { added: addedApps.length, removed: removedIds.size };
}

/** 扫描差异的中文摘要；无变化时返回空串，调用方据此保持静默。 */
function describeScanDiff(diff: { added: number; removed: number }): string {
  const parts: string[] = [];
  if (diff.added > 0) parts.push(`发现 ${diff.added} 个新应用`);
  if (diff.removed > 0) parts.push(`${diff.removed} 个应用已被移除`);
  return parts.join("，");
}

/** 后台静默重扫：不显示扫描进度、不清空列表，失败只留一行 warn。 */
async function backgroundRescan(): Promise<void> {
  if (backgroundScan || state.scanning) return;
  const task = (async () => {
    try {
      const result = await api.scan(true);
      const diff = applyScanResult(result.apps, result.scannedAt);
      const summary = describeScanDiff(diff);
      if (!summary) return;
      renderAll();
      showToast(summary, "info");
    } catch (error) {
      console.warn("[启点] 后台重扫失败，将在下次窗口获得焦点时重试", error);
    }
  })();
  backgroundScan = task;
  try {
    await task;
  } finally {
    if (backgroundScan === task) backgroundScan = null;
  }
}

/** 焦点/可见性变化时检查是否需要静默重扫：60 秒节流 + 与首次/手动扫描互斥。 */
function maybeFocusRescan(): void {
  if (document.visibilityState === "hidden") return;
  if (state.loading || state.scanning || state.bootFailed) return;
  if (backgroundScan) return;
  if (state.scannedAt !== null && Date.now() - state.scannedAt < FOCUS_RESCAN_MIN_MS) return;
  void backgroundRescan();
}

/** 本地增删应用后把扫描时间顺延，避免紧接着的窗口焦点又触发一次无意义重扫。 */
function markAppsMutated(): void {
  state.scannedAt = Date.now();
}

async function runScan(force: boolean, silent = false): Promise<void> {
  if (state.scanning) return;
  // 后台重扫进行中时先等它结束，避免两次扫描结果互相覆盖。
  if (backgroundScan) await backgroundScan;
  if (state.scanning) return;
  state.scanning = true;
  state.scanError = null;
  state.bootFailed = false;
  state.scanPercent = 0;
  state.scanPhase = "prepare";
  state.scanFound = 0;
  if (state.apps.length === 0) state.loading = true;
  renderAll();

  try {
    const result = await api.scan(force, (progress) => {
      state.scanPhase = progress.phase;
      state.scanPercent = progress.percent;
      state.scanFound = progress.found;
      renderScanStatus();
    });
    const diff = applyScanResult(result.apps, result.scannedAt);
    state.scanPercent = 1;
    state.scanPhase = "done";
    state.scanFound = result.apps.length;
    scheduleWarmIcons(1500);
    if (!silent) {
      const summary = describeScanDiff(diff);
      showToast(
        summary
          ? `扫描完成 · ${summary}（共 ${result.apps.length} 个应用）`
          : `扫描完成 · ${result.apps.length} 个应用，无变化`,
        "success",
      );
    }
  } catch (error) {
    state.scanError = String(error);
    showToast("扫描失败，请检查权限或稍后重试", "error");
  } finally {
    state.scanning = false;
    state.loading = false;
    state.resetScroll = false;
    renderAll();
  }
}

function renderScanStatus(): void {
  const label = PHASE_LABELS[state.scanPhase] ?? "正在扫描";
  els.scanFlag.hidden = !state.scanning;
  els.scanFlagText.textContent = label;
  els.scanProgress.hidden = !state.scanning;
  const percent = Math.max(0, Math.min(1, state.scanPercent));
  els.scanProgressBar.style.width = `${Math.round(percent * 100)}%`;
  els.scanProgressText.textContent = state.scanning
    ? `${label} · ${state.scanFound} 个`
    : "扫描完成";
  els.scanBtn.disabled = state.scanning;
  els.scanBtn.classList.toggle("is-busy", state.scanning);
  const buttonLabel = els.scanBtn.querySelector("span");
  if (buttonLabel) buttonLabel.textContent = state.scanning ? "扫描中" : "重新扫描";

  const modalStatus = els.modalLayer.querySelector<HTMLElement>("[data-settings-scan-status]");
  if (modalStatus) {
    modalStatus.textContent = state.scanning ? `${label} · 已发现 ${state.scanFound} 个` : `上次扫描 ${relativeTime(state.scannedAt)}`;
  }
  els.modalLayer.querySelectorAll<HTMLButtonElement>('[data-settings-action="rescan"]').forEach((btn) => {
    btn.disabled = state.scanning;
  });
}

/* ── inspector ────────────────────────────────────────────────── */

function renderInspector(): void {
  if (state.workspace !== "launcher") {
    els.inspector.hidden = true;
    els.inspector.innerHTML = "";
    return;
  }
  if (!state.inspectorId) {
    els.inspector.hidden = true;
    els.inspector.innerHTML = "";
    return;
  }
  const app = appMap().get(state.inspectorId);
  if (!app) {
    state.inspectorId = null;
    els.inspector.hidden = true;
    els.inspector.innerHTML = "";
    return;
  }
  const category = categoryById(effectiveCategory(app));
  const color = categoryColor(effectiveCategory(app), state.settings.categories);
  const pinned = state.settings.pinned.includes(app.id);
  const hostAttr = iconHostAttr(app);
  const path = app.installLocation || app.shortcutPath || "—";
  const canReveal = app.source !== "uwp" && path !== "—";

  els.inspector.hidden = false;
  els.inspector.innerHTML = `<div class="inspector-head">
      <button class="inspector-close" data-inspector-action="close" aria-label="关闭详情">${icon("close")}</button>
      <div class="inspector-app">
        <span class="inspector-icon"${hostAttr}>${renderIconMarkup(app)}</span>
        <div class="inspector-meta">
          <h2 class="inspector-name" title="${escapeHtml(app.name)}">${escapeHtml(app.name)}</h2>
          <div class="inspector-publisher">${escapeHtml(app.publisher ?? "未知发布者")}</div>
        </div>
      </div>
      <div class="inspector-tags">
        <span class="inspector-tag"><span class="tag-dot" style="--cat-color:${color}"></span>${escapeHtml(
          category?.name ?? "其他",
        )}</span>
        <span class="inspector-tag">${escapeHtml(SOURCE_LABELS[app.source])}</span>
        ${app.version ? `<span class="inspector-tag">v${escapeHtml(app.version)}</span>` : ""}
        ${pinned ? `<span class="inspector-tag is-accent">${icon("pin")}常用</span>` : ""}
      </div>
    </div>
    <div class="inspector-body">
      <div class="detail-block">
        <div class="detail-label">分类</div>
        <div class="category-line">
          <span class="cat-dot" style="--cat-color:${color}"></span>
          <span class="detail-value">${escapeHtml(category?.name ?? "其他")}</span>
          <button class="category-change" data-inspector-action="category">更改</button>
        </div>
      </div>
      <div class="detail-block">
        <div class="detail-label">安装位置</div>
        <div class="detail-value is-mono">${escapeHtml(path)}</div>
      </div>
      <div class="detail-block">
        <div class="detail-label">启动目标</div>
        <div class="detail-value">${escapeHtml(SOURCE_LABELS[app.source])} · ${
          app.launchable ? "可直接启动" : "启动目标不可用"
        }</div>
      </div>
    </div>
    <div class="inspector-actions">
      <button class="primary-btn launch-btn" data-inspector-action="launch"${
        app.launchable ? "" : " disabled"
      }>${icon("arrow-up-right")}启动应用</button>
      <div class="inspector-secondary">
        <button class="ghost-btn" data-inspector-action="reveal"${
          canReveal ? "" : " disabled"
        }>${icon("folder")}位置</button>
        <button class="ghost-btn" data-inspector-action="pin">${icon("pin")}${
          pinned ? "取消固定" : "固定"
        }</button>
        <button class="ghost-btn" data-inspector-action="hide">${icon("eye-off")}隐藏</button>
      </div>
    </div>`;
  observeIconHosts(els.inspector);
}

/* ── selection / preview panel (F1) ───────────────────────────── */

/** 当前启动台渲染顺序下的应用列表，供键盘选择与 F1 预览内部切换使用。 */
function launcherList(): AppEntry[] {
  const query = state.query.trim();
  if (query) {
    return state.lastResults.length > 0 ? state.lastResults : searchResults();
  }
  const sorted = sortedVisibleApps();
  if (state.activeNav === "recent") return recentApps();
  if (state.activeNav === "pinned") return pinnedApps();
  if (state.activeNav !== "all") {
    return sorted.filter((app) => effectiveCategory(app) === state.activeNav);
  }
  // 与「全部应用」的分组渲染顺序保持一致：按分类顺序展开。
  const buckets = new Map<string, AppEntry[]>();
  for (const app of sorted) {
    const id = effectiveCategory(app);
    const bucket = buckets.get(id);
    if (bucket) bucket.push(app);
    else buckets.set(id, [app]);
  }
  return state.settings.categories.flatMap((category) => buckets.get(category.id) ?? []);
}

function selectedApp(): AppEntry | undefined {
  const map = appMap();
  if (state.selectedId) {
    const app = map.get(state.selectedId);
    if (app) return app;
  }
  if (state.query.trim()) {
    return state.lastResults[state.cursorIndex];
  }
  return undefined;
}

function resetSelectionDom(): void {
  selectedDomNodes = [];
  cursorDomNodes = [];
}

/** 整块重建内容区后接管已渲染的选中节点，供后续增量更新复用。 */
function adoptSelectionDom(): void {
  selectedDomNodes = Array.from(
    els.contentBody.querySelectorAll<HTMLElement>("[data-app-id].is-selected"),
  );
  cursorDomNodes = Array.from(
    els.contentBody.querySelectorAll<HTMLElement>("[data-app-id].is-cursor"),
  );
}

function findAppNode(id: string): HTMLElement | null {
  return els.contentBody.querySelector<HTMLElement>(`[data-app-id="${CSS.escape(id)}"]`);
}

function syncSelectionDom(): void {
  const current = selectedApp();
  const id = current?.id ?? null;
  const queryActive = state.query.trim().length > 0;
  for (const node of selectedDomNodes) node.classList.remove("is-selected");
  for (const node of cursorDomNodes) node.classList.remove("is-cursor");
  selectedDomNodes = [];
  cursorDomNodes = [];
  if (!id) return;
  const node = findAppNode(id);
  if (!node) return;
  node.classList.add("is-selected");
  selectedDomNodes = [node];
  if (queryActive) {
    node.classList.add("is-cursor");
    cursorDomNodes = [node];
  }
}

function moveSelection(delta: number): void {
  const list = launcherList();
  if (list.length === 0) return;
  const current = selectedApp();
  let index = current ? list.findIndex((app) => app.id === current.id) : -1;
  index = index < 0 ? 0 : (index + delta + list.length) % list.length;
  const app = list[index];
  if (!app) return;
  state.selectedId = app.id;
  if (state.query.trim()) {
    const cursor = state.lastResults.findIndex((item) => item.id === app.id);
    if (cursor >= 0) state.cursorIndex = cursor;
  }
  syncSelectionDom();
  const node = findAppNode(app.id);
  node?.scrollIntoView({ block: "nearest" });
  if (state.previewOpen) renderPreviewPanel();
}

function togglePreview(): void {
  if (state.workspace !== "launcher" || state.settingsOpen) return;
  if (state.previewOpen) {
    state.previewOpen = false;
    renderPreviewPanel();
    return;
  }
  const app = selectedApp() ?? launcherList()[0];
  if (!app) {
    showToast("先选中一个应用，再按 F1 预览", "info");
    return;
  }
  state.selectedId = app.id;
  state.previewOpen = true;
  state.inspectorId = null;
  renderInspector();
  renderPreviewPanel();
  syncSelectionDom();
}

function renderPreviewPanel(): void {
  if (!state.previewOpen || state.workspace !== "launcher") {
    if (state.previewOpen) state.previewOpen = false;
    els.preview.hidden = true;
    els.preview.innerHTML = "";
    return;
  }
  const app = selectedApp();
  if (!app) {
    state.previewOpen = false;
    els.preview.hidden = true;
    els.preview.innerHTML = "";
    return;
  }
  const category = categoryById(effectiveCategory(app));
  const pinned = state.settings.pinned.includes(app.id);
  const path = app.installLocation || app.shortcutPath || "";
  const canReveal = app.source !== "uwp" && path.length > 0;
  const launches = state.settings.usage?.[app.id] ?? 0;
  let lastAt: number | null = null;
  for (const entry of state.settings.recent) {
    if (entry.id === app.id && (lastAt === null || entry.at > lastAt)) lastAt = entry.at;
  }

  els.preview.hidden = false;
  els.preview.innerHTML = `<div class="preview-head">
      <button class="preview-close" data-preview-action="close" aria-label="关闭预览">${icon("close")}</button>
      <span class="preview-icon"${iconHostAttr(app)}>${renderIconMarkup(app)}</span>
      <div class="preview-title">
        <h2 title="${escapeHtml(app.name)}">${escapeHtml(app.name)}</h2>
        <p>${escapeHtml(app.publisher ?? "未知发布者")}</p>
      </div>
    </div>
    <div class="preview-body">
      <div class="preview-facts">
        <div class="preview-fact"><span>分类</span><strong>${escapeHtml(category?.name ?? "其他")}</strong></div>
        ${app.version ? `<div class="preview-fact"><span>版本</span><strong>v${escapeHtml(app.version)}</strong></div>` : ""}
        <div class="preview-fact"><span>最近使用</span><strong>${lastAt === null ? "从未使用" : relativeTime(lastAt)}</strong></div>
        <div class="preview-fact"><span>启动次数</span><strong>${launches} 次</strong></div>
      </div>
      <button class="preview-path" data-preview-action="copy-path"${path ? "" : " disabled"} title="${
        path ? "点击复制安装路径" : "没有可复制的位置"
      }">
        <span class="preview-path-label">安装路径</span>
        <span class="preview-path-value is-mono">${escapeHtml(path || "未提供")}</span>
        ${path ? `<span class="preview-path-hint">${icon("doc")}复制</span>` : ""}
      </button>
    </div>
    <div class="preview-actions">
      <button class="primary-btn" data-preview-action="launch"${app.launchable ? "" : " disabled"}>${icon(
        "arrow-up-right",
      )}打开</button>
      <div class="preview-actions-row">
        <button class="ghost-btn" data-preview-action="reveal"${canReveal ? "" : " disabled"}>${icon(
          "folder",
        )}打开所在文件夹</button>
        <button class="ghost-btn" data-preview-action="pin">${icon("pin")}${
          pinned ? "取消固定" : "固定到常用"
        }</button>
      </div>
    </div>`;
  observeIconHosts(els.preview);
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // 非安全上下文没有 Clipboard API 时退回临时 textarea。
    try {
      const area = document.createElement("textarea");
      area.value = value;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function handlePreviewAction(target: HTMLElement): void {
  const actionEl = target.closest<HTMLElement>("[data-preview-action]");
  if (!actionEl) return;
  const action = actionEl.dataset.previewAction;
  const app = selectedApp();
  if (!app) return;
  if (action === "close") {
    state.previewOpen = false;
    renderPreviewPanel();
    return;
  }
  if (action === "launch") {
    void launchApp(app);
    return;
  }
  if (action === "reveal") {
    void api
      .reveal(app.id)
      .then(() => showToast("已打开所在文件夹", "success"))
      .catch((error) => showToast(`无法打开文件位置：${String(error)}`, "error"));
    return;
  }
  if (action === "pin") {
    togglePinned(app);
    return;
  }
  if (action === "copy-path") {
    const path = app.installLocation || app.shortcutPath;
    if (!path) return;
    void copyText(path).then((ok) =>
      showToast(ok ? "已复制安装路径" : "复制失败，请手动选择路径", ok ? "success" : "error"),
    );
  }
}

/* ── command palette (Ctrl+K) ─────────────────────────────────── */

type CommandActionId =
  | "launch"
  | "admin"
  | "reveal"
  | "copy"
  | "pin"
  | "hotkey"
  | "trayQuick"
  | "manage"
  | "create"
  | "uninstall";

interface CommandAction {
  id: CommandActionId;
  label: string;
  glyph: string;
  disabled?: boolean;
  /** 禁用时的补充说明，显示在面板底部。 */
  hint?: string;
}

interface PaletteCommand {
  id: string;
  group: "页面" | "设置" | "操作" | "当前应用";
  label: string;
  sub: string;
  glyph: string;
  keywords: string;
  shortcut?: string;
  quick?: boolean;
  run: () => void;
}

interface CommandCenterEntry {
  id: string;
  group: string;
  label: string;
  sub: string;
  glyph?: string;
  shortcut?: string;
  app?: AppEntry;
  run: () => void;
  alternate?: () => void;
}

/**
 * 创建快捷方式时使用的真实启动路径：优先可执行文件（.exe 等），
 * 否则使用应用的 shortcutPath，最后回退安装目录。
 */
function shortcutTargetFor(app: AppEntry): string {
  const location = app.installLocation?.trim() ?? "";
  const shortcut = app.shortcutPath?.trim() ?? "";
  if (/\.(exe|com|bat|cmd)$/i.test(location)) return location;
  return shortcut || location;
}

function commandActions(app: AppEntry): CommandAction[] {
  const path = app.installLocation || app.shortcutPath || "";
  const pinned = state.settings.pinned.includes(app.id);
  const inTrayQuick = (state.settings.trayQuickAppIds ?? []).includes(app.id);
  const canReveal = app.source !== "uwp" && path.length > 0;
  return [
    { id: "launch", label: "打开", glyph: "arrow-up-right", disabled: !app.launchable },
    { id: "admin", label: "以管理员身份运行", glyph: "shield", disabled: !app.launchable },
    { id: "hotkey", label: "设置启动快捷键…", glyph: "zap" },
    {
      id: "trayQuick",
      label: inTrayQuick ? "移出托盘快捷启动" : "加入托盘快捷启动",
      glyph: "pin",
    },
    { id: "reveal", label: "打开所在文件夹", glyph: "folder", disabled: !canReveal },
    { id: "copy", label: "复制应用路径", glyph: "doc", disabled: !path },
    { id: "pin", label: pinned ? "取消固定" : "固定到常用", glyph: "pin" },
    {
      id: "create",
      label: "创建快捷方式",
      glyph: "arrow-up-right",
      disabled: !shortcutTargetFor(app),
      hint: shortcutTargetFor(app) ? undefined : "该应用没有可执行文件或快捷方式路径，暂不支持创建快捷方式。",
    },
    { id: "manage", label: "在「应用管理」中查看", glyph: "trash" },
    { id: "uninstall", label: "卸载此应用", glyph: "trash" },
  ];
}

/** 关闭命令面板；如果设置弹层打开，一并关闭，避免页面跳转被遮挡。 */
function closeOverlaysForNavigation(): void {
  closeCommandPalette();
  if (state.settingsOpen) closeSettings();
}

function navigateFromCommand(workspace: WorkspaceTab): void {
  closeOverlaysForNavigation();
  setWorkspace(workspace);
}

function openSettingsFromCommand(tab?: SettingsTab): void {
  closeCommandPalette();
  if (!tab && state.settingsOpen) {
    closeSettings();
    return;
  }
  openSettings(tab);
}

function toggleLauncherViewFromCommand(): void {
  const next: ViewMode = state.view === "grid" ? "list" : "grid";
  state.view = next;
  saveUiPrefs();
  state.resetScroll = true;
  renderAll();
  showToast(next === "grid" ? "已切换为图标视图" : "已切换为列表视图", "info");
}

function cycleThemeFromCommand(): void {
  const index = THEME_OPTIONS.findIndex((item) => item.id === state.settings.theme);
  const next = THEME_OPTIONS[(index + 1) % THEME_OPTIONS.length] ?? THEME_OPTIONS[0];
  patchSettings({ theme: next.id });
  showToast(`已切换到 ${next.name}`, "info");
}

function cycleColorModeFromCommand(): void {
  const modes: ColorMode[] = ["system", "light", "dark"];
  const next = modes[(modes.indexOf(state.settings.colorMode) + 1) % modes.length];
  patchSettings({ colorMode: next });
  showToast(
    next === "system" ? "已跟随系统明暗" : next === "light" ? "已切换为浅色模式" : "已切换为深色模式",
    "info",
  );
}

async function clearIconCacheFromCommand(): Promise<void> {
  try {
    await api.clearCache();
    iconCache.clear();
    iconRequested.clear();
    iconQueue.length = 0;
    showToast("图标缓存已清除，滚动时会按需重新提取", "success");
    scheduleRender();
  } catch (error) {
    showToast(`清除缓存失败：${String(error)}`, "error");
  }
}

async function openDataDirFromCommand(): Promise<void> {
  try {
    await api.openDataDir();
  } catch (error) {
    showToast(`无法打开数据目录：${String(error)}`, "error");
  }
}

function refreshCurrentWorkspaceFromCommand(): void {
  const workspace = state.workspace;
  if (state.settingsOpen) {
    openSettings(state.settingsTab);
    return;
  }
  if (workspace === "overview") {
    void loadOverview(true);
    return;
  }
  if (workspace === "launcher") {
    void runScan(true);
    return;
  }
  if (workspace === "background") {
    loadBackground();
    return;
  }
  if (workspace === "performance") {
    void loadPerformanceStatus();
    return;
  }
  if (workspace === "optimize") {
    void loadPerformanceOptimize();
    void loadOptimizePower();
    void loadOptimizeHibernate();
    void loadOptimizeNetwork();
    return;
  }
  if (workspace === "memory") {
    void loadMemoryStatus(true);
    return;
  }
  if (workspace === "cleanup") {
    if (state.cleanupSection === "apps") void loadCleanupApps();
    else if (state.cleanupSection === "junk") void loadCleanupScan();
    else if (state.cleanupSection === "registry") void loadCleanupRegistry();
    else if (state.cleanupSection === "shortcuts") void loadBrokenShortcuts();
    else void loadCleanupHistory();
  }
}

const SETTINGS_COMMAND_KEYWORDS: Record<SettingsTab, string> = {
  appearance: "外观 theme 主题 风格 配色 强调色 圆角 模糊 密度 low power 低功耗",
  wallpaper: "壁纸 wallpaper 图片 背景 铺放 模糊 明暗",
  categories: "分类 category 归类 重命名 排序",
  apps: "应用 apps 扫描 scan 隐藏 hidden 缓存 cache",
  boot: "启动 boot 托盘 tray 快捷键 hotkey 热键 自启 autostart",
  plugins: "插件 plugin 模块 module 安装 卸载",
  about: "关于 about 更新 update 备份 backup 恢复 restore 诊断 diagnostics 重置 reset 数据目录 data",
};

/** 全局命令中心的静态命令表；按当前状态动态生成，保证未安装插件不出现入口。 */
function paletteCommands(): PaletteCommand[] {
  const commands: PaletteCommand[] = [];
  const add = (
    id: string,
    group: PaletteCommand["group"],
    label: string,
    sub: string,
    glyph: string,
    keywords: string,
    run: () => void,
    options: { shortcut?: string; quick?: boolean } = {},
  ) => {
    commands.push({ id, group, label, sub, glyph, keywords, run, ...options });
  };

  for (const tab of WORKSPACE_TABS) {
    if (tab.moduleId && !moduleReady(tab.moduleId)) continue;
    add(
      `nav-${tab.id}`,
      "页面",
      `打开${tab.label}`,
      tab.title,
      tab.glyph,
      `${tab.id} ${tab.title} ${tab.description} 页面 功能 切换`,
      () => navigateFromCommand(tab.id),
      { quick: true },
    );
  }
  for (const tab of SETTINGS_TABS) {
    add(
      `settings-${tab.id}`,
      "设置",
      `设置：${tab.label}`,
      `打开设置 › ${tab.label}`,
      tab.glyph,
      `设置 settings ${tab.label} ${SETTINGS_COMMAND_KEYWORDS[tab.id]}`,
      () => openSettingsFromCommand(tab.id),
      { quick: tab.id === "plugins" || tab.id === "about" },
    );
  }
  add("action-scan", "操作", "重新扫描应用", "扫描开始菜单、桌面、注册表与 Store 应用", "refresh", "扫描 scan 刷新 应用索引 重新扫描", () => {
    if (state.settingsOpen) closeSettings();
    void runScan(true);
  }, { shortcut: "Ctrl R", quick: true });
  add("action-refresh", "操作", "刷新当前页面", "重新读取当前管页的数据", "refresh", "刷新 refresh 重载 reload 当前页面", refreshCurrentWorkspaceFromCommand);
  add("action-command", "操作", "打开命令中心", "搜索应用、跳转页面与执行快捷操作", "sparkle", "命令 command 中心 palette 搜索 ctrl k", () => {
    closeCommandPalette();
    openCommandCenter();
  }, { shortcut: "Ctrl K", quick: true });
  add("action-search", "操作", "聚焦启动台搜索", "按名称、拼音、发布者与路径搜索应用", "search", "搜索 search 查找 启动台 ctrl f", () => {
    closeOverlaysForNavigation();
    setWorkspace("launcher");
    window.requestAnimationFrame(() => {
      els.search.focus({ preventScroll: true });
      els.search.select();
    });
  }, { shortcut: "Ctrl F" });
  add("action-view", "操作", "切换应用视图", state.view === "grid" ? "当前图标视图，切换为列表" : "当前列表视图，切换为图标", "list", "视图 view 网格 grid 列表 list 图标", () => {
    if (state.settingsOpen) closeSettings();
    if (state.workspace !== "launcher") setWorkspace("launcher");
    toggleLauncherViewFromCommand();
  });
  add("action-sort", "操作", "切换应用排序", "在名称 / 最近使用 / 常用优先之间切换", "sort", "排序 sort 名称 最近 常用", () => {
    if (state.settingsOpen) closeSettings();
    if (state.workspace !== "launcher") setWorkspace("launcher");
    cycleSort();
    saveUiPrefs();
  });
  add("action-theme", "操作", "切换界面风格", `下一套外观风格（当前 ${THEME_OPTIONS.find((item) => item.id === state.settings.theme)?.name ?? "Win11"}）`, "layers", "主题 theme 风格 外观 win11 miuix macos mono custom", cycleThemeFromCommand);
  add("action-color-mode", "操作", "切换明暗模式", "跟随系统 / 浅色 / 深色", "sun", "明暗 深色 dark 浅色 light 系统 system 主题", cycleColorModeFromCommand);
  add("action-update", "操作", "检查更新", "检查是否有新版本", "refresh", "更新 update 升级 检查版本", () => {
    closeCommandPalette();
    void checkForUpdates();
  }, { quick: true });
  add("action-diag", "操作", "导出诊断包", "在桌面生成脱敏诊断文本", "doc", "诊断 diagnostic 反馈 报告 导出", () => {
    closeCommandPalette();
    void exportDiagnosticsBundle();
  });
  add("action-cache", "操作", "清除图标缓存", "下次显示时重新提取应用图标", "trash", "缓存 cache 图标 icon 清理", () => {
    closeCommandPalette();
    void clearIconCacheFromCommand();
  });
  add("action-data", "操作", "打开数据目录", "打开启点保存设置与壁纸的本地目录", "folder", "数据 data 目录 文件夹 设置", () => {
    closeCommandPalette();
    void openDataDirFromCommand();
  });
  add("action-settings", "操作", "打开设置", "外观、壁纸、分类、应用、启动、插件与关于", "settings", "设置 settings 配置 选项", () => {
    openSettingsFromCommand();
  }, { shortcut: "Ctrl ,", quick: true });
  add("action-backup", "操作", "打开备份与恢复", "导出或从备份文件恢复设置", "doc", "备份 backup 恢复 restore 导入 导出 设置", () => {
    openSettingsFromCommand("about");
  });
  if (moduleReady("boot")) {
    add("action-boot", "操作", "打开快捷键与托盘设置", "配置全局快捷键、托盘快捷启动与开机自启", "power", "快捷键 hotkey 托盘 tray 开机 自启 autostart", () => {
      openSettingsFromCommand("boot");
    });
  }
  return commands;
}

function searchAppsForCommand(query: string, limit = 8): AppEntry[] {
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const phrase = normalizeText(query);
  const list = sortedVisibleApps();
  const strict = collectSearchResults(tokens, phrase, false, list);
  const results = strict.length > 0 ? strict : collectSearchResults(tokens, phrase, true, list);
  return results.slice(0, limit);
}

function paletteCommandMatches(command: PaletteCommand, tokens: string[], phrase: string): number {
  const haystack = normalizeText(
    `${command.label} ${command.sub} ${command.group} ${command.keywords}`,
  );
  if (!tokens.every((token) => haystack.includes(token))) return 0;
  const label = normalizeText(command.label);
  if (label === phrase) return 120;
  if (label.startsWith(phrase)) return 90;
  if (label.includes(phrase)) return 70;
  if (normalizeText(command.sub).includes(phrase)) return 50;
  return 25;
}

/** 命令中心当前上下文的条目列表：输入为空时提供快速入口，输入后同时搜索应用与命令。 */
function commandCenterEntries(): CommandCenterEntry[] {
  const query = state.commandQuery.trim();
  const entries: CommandCenterEntry[] = [];
  const sync = () => {
    if (!state.modulesLoaded) void loadModules();
  };
  sync();
  if (!query) {
    const selected = state.workspace === "launcher" ? selectedApp() : undefined;
    if (selected) {
      entries.push({
        id: `actions-${selected.id}`,
        group: "当前应用",
        label: `应用操作：${selected.name}`,
        sub: "打开、管理员运行、快捷键、创建快捷方式、卸载等",
        glyph: "more",
        app: selected,
        run: () => openAppActions(selected),
      });
    }
    const recent = recentApps().slice(0, 5);
    for (const app of recent) {
      entries.push({
        id: `recent-${app.id}`,
        group: "最近使用",
        label: app.name,
        sub: `${app.publisher ?? "未知发布者"} · 按 Enter 启动`,
        app,
        run: () => launchFromCommand(app),
        alternate: () => openAppActions(app),
      });
    }
    const commands = paletteCommands().filter((command) => command.quick);
    for (const command of commands) {
      entries.push({
        id: command.id,
        group: command.group,
        label: command.label,
        sub: command.sub,
        glyph: command.glyph,
        shortcut: command.shortcut,
        run: command.run,
      });
    }
    return entries;
  }

  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  const phrase = normalizeText(query);
  const apps = searchAppsForCommand(query, 8);
  for (const app of apps) {
    entries.push({
      id: `app-${app.id}`,
      group: "应用",
      label: app.name,
      sub: [app.publisher, categoryById(effectiveCategory(app))?.name].filter(Boolean).join(" · ") || "应用",
      app,
      run: () => launchFromCommand(app),
      alternate: () => openAppActions(app),
    });
  }
  const commands = paletteCommands()
    .map((command, order) => ({ command, order, score: paletteCommandMatches(command, tokens, phrase) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, 10);
  for (const { command } of commands) {
    entries.push({
      id: command.id,
      group: command.group === "当前应用" ? "操作" : command.group,
      label: command.label,
      sub: command.sub,
      glyph: command.glyph,
      shortcut: command.shortcut,
      run: command.run,
    });
  }
  return entries;
}

function openCommandCenter(): void {
  if (state.commandOpen && state.commandMode === "center") {
    closeCommandPalette();
    return;
  }
  state.commandAppId = null;
  state.commandMode = "center";
  state.commandQuery = "";
  state.commandIndex = 0;
  state.commandOpen = true;
  closeMenu();
  renderCommandPalette();
  void ensurePinyin().then(() => {
    if (state.commandOpen && state.commandMode === "center" && state.commandQuery.trim()) {
      renderCommandResults();
    }
  });
  window.requestAnimationFrame(() => {
    const input = els.commandLayer.querySelector<HTMLInputElement>("[data-command-input]");
    input?.focus({ preventScroll: true });
    input?.select();
  });
}

function openAppActions(app: AppEntry): void {
  const actions = commandActions(app);
  const firstEnabled = actions.findIndex((action) => !action.disabled);
  state.selectedId = app.id;
  state.commandAppId = app.id;
  state.commandMode = "actions";
  state.shortcutForm = null;
  state.commandQuery = "";
  state.commandIndex = firstEnabled >= 0 ? firstEnabled : 0;
  state.commandOpen = true;
  closeMenu();
  renderCommandPalette();
  syncSelectionDom();
  window.requestAnimationFrame(() => {
    els.commandLayer.querySelector<HTMLElement>(".command-palette")?.focus({ preventScroll: true });
  });
}

function launchFromCommand(app: AppEntry): void {
  closeOverlaysForNavigation();
  void launchApp(app);
}

function renderCommandResults(): void {
  const region = els.commandLayer.querySelector<HTMLElement>(".command-results");
  if (!region) return;
  const entries = commandCenterEntries();
  if (entries.length === 0) {
    state.commandIndex = 0;
    region.innerHTML = `<div class="command-empty">${icon("search")}<strong>没有找到匹配项</strong><span>试试应用名称、拼音首字母，或输入「设置」「扫描」「内存」等关键词</span></div>`;
  } else {
    state.commandIndex = Math.min(Math.max(0, state.commandIndex), entries.length - 1);
    let lastGroup = "";
    const rows: string[] = [];
    entries.forEach((entry, index) => {
      if (entry.group !== lastGroup) {
        lastGroup = entry.group;
        rows.push(`<div class="command-group-label">${escapeHtml(entry.group)}</div>`);
      }
      const active = index === state.commandIndex;
      const iconMarkup = entry.app
        ? `<span class="command-icon"${iconHostAttr(entry.app)}>${renderIconMarkup(entry.app)}</span>`
        : `<span class="command-glyph">${icon(entry.glyph ?? "sparkle")}</span>`;
      rows.push(`<button class="command-item command-center-item${active ? " is-active" : ""}" role="option" aria-selected="${active}" data-command-center-index="${index}" data-focus-key="command-${index}">
        ${iconMarkup}
        <span class="command-item-copy"><strong>${escapeHtml(entry.label)}</strong><small>${escapeHtml(entry.sub)}</small></span>
        ${entry.shortcut ? `<kbd class="command-item-key">${escapeHtml(entry.shortcut)}</kbd>` : entry.app ? `<span class="command-item-hint">${icon("arrow-up-right")}</span>` : ""}
      </button>`);
    });
    region.innerHTML = rows.join("");
  }
  observeIconHosts(region);
  const active = region.querySelector<HTMLElement>(".command-center-item.is-active");
  active?.scrollIntoView({ block: "nearest" });
  const selected = entries[state.commandIndex];
  const hint = els.commandLayer.querySelector<HTMLElement>("[data-command-hint]");
  if (hint) {
    hint.innerHTML = selected?.app
      ? `<span>${icon("info")}Enter 启动应用</span><span><kbd>Ctrl</kbd><kbd>Enter</kbd> 应用操作</span>`
      : `<span>${icon("info")}Enter 执行</span><span>输入名称、拼音或功能关键词搜索</span>`;
  }
}

function renderCommandCenter(): void {
  const query = state.commandQuery;
  els.commandLayer.innerHTML = `<div class="command-palette command-center" role="dialog" aria-modal="true" aria-label="命令中心" tabindex="-1">
    <div class="command-search">
      <span class="command-search-icon">${icon("search")}</span>
      <input type="text" data-command-input value="${escapeHtml(
        query,
      )}" placeholder="搜索应用、页面或操作…" spellcheck="false" autocomplete="off" aria-label="搜索应用、页面或操作" />
      <button class="command-search-clear" data-command-clear aria-label="清除搜索"${
        query ? "" : " hidden"
      }>${icon("close")}</button>
      <kbd class="command-esc">Esc</kbd>
    </div>
    <div class="command-results" role="listbox" aria-label="命令结果"></div>
    <div class="command-foot command-center-foot" data-command-hint></div>
  </div>`;
  els.commandLayer.hidden = false;
  renderCommandResults();
  const input = els.commandLayer.querySelector<HTMLInputElement>("[data-command-input]");
  if (input) {
    input.addEventListener("input", () => {
      state.commandQuery = input.value;
      state.commandIndex = 0;
      if (input.value.trim()) void ensurePinyin();
      const clear = els.commandLayer.querySelector<HTMLElement>("[data-command-clear]");
      if (clear) clear.hidden = input.value.length === 0;
      renderCommandResults();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        moveCommandCursor(event.key === "ArrowDown" ? 1 : -1);
      } else if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        if (event.ctrlKey || event.metaKey) {
          const entry = commandCenterEntries()[state.commandIndex];
          if (entry?.app) openAppActions(entry.app);
          else executeCommandCenterIndex();
        } else {
          executeCommandCenterIndex();
        }
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeCommandPalette();
      }
    });
  }
  window.requestAnimationFrame(() => {
    input?.focus({ preventScroll: true });
    const length = input?.value.length ?? 0;
    input?.setSelectionRange(length, length);
  });
}

function renderCommandPalette(): void {
  if (!state.commandOpen) {
    els.commandLayer.hidden = true;
    els.commandLayer.innerHTML = "";
    return;
  }
  if (state.commandMode === "center") {
    renderCommandCenter();
    return;
  }
  const app = state.commandAppId ? appMap().get(state.commandAppId) : undefined;
  if (!app) {
    closeCommandPalette();
    return;
  }
  if (state.commandMode === "createShortcut" && state.shortcutForm) {
    renderShortcutForm(app);
    return;
  }
  const actions = commandActions(app);
  state.commandIndex = Math.min(Math.max(0, state.commandIndex), actions.length - 1);
  const hint = actions[state.commandIndex]?.hint;
  els.commandLayer.innerHTML = `<div class="command-palette" role="dialog" aria-modal="true" aria-label="应用命令" tabindex="-1">
    <div class="command-head">
      <span class="command-icon"${iconHostAttr(app)}>${renderIconMarkup(app)}</span>
      <div class="command-meta">
        <strong>${escapeHtml(app.name)}</strong>
        <span>${escapeHtml(app.publisher ?? "未知发布者")}</span>
      </div>
      <kbd class="command-esc">Esc</kbd>
    </div>
    <div class="command-list">
      ${actions
        .map(
          (action, index) => `<button class="command-item${
            index === state.commandIndex ? " is-active" : ""
          }" data-command-action="${action.id}" data-command-index="${index}"${
            action.disabled ? " disabled" : ""
          }${action.hint ? ` title="${escapeHtml(action.hint)}"` : ""}>${icon(action.glyph)}<span>${escapeHtml(
            action.label,
          )}</span></button>`,
        )
        .join("")}
    </div>
    ${hint ? `<div class="command-hint">${icon("info")}<span>${escapeHtml(hint)}</span></div>` : ""}
    <div class="command-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 执行</span><span><kbd>Esc</kbd> 关闭</span></div>
  </div>`;
  els.commandLayer.hidden = false;
  observeIconHosts(els.commandLayer);
}

/** 创建快捷方式表单：名称、位置与管理员运行，target 固定为应用真实启动路径。 */
function renderShortcutForm(app: AppEntry): void {
  const form = state.shortcutForm;
  if (!form) return;
  const target = shortcutTargetFor(app);
  const locations: { id: ShortcutLocation; label: string }[] = [
    { id: "desktop", label: "桌面" },
    { id: "startMenu", label: "开始菜单" },
    { id: "sameFolder", label: "与程序同目录" },
  ];
  els.commandLayer.innerHTML = `<div class="command-palette command-form" role="dialog" aria-modal="true" aria-label="创建快捷方式" tabindex="-1">
    <div class="command-head">
      <span class="command-icon"${iconHostAttr(app)}>${renderIconMarkup(app)}</span>
      <div class="command-meta">
        <strong>创建快捷方式</strong>
        <span>${escapeHtml(app.name)}</span>
      </div>
      <kbd class="command-esc">Esc</kbd>
    </div>
    <div class="command-form-body">
      <label class="command-field">
        <span>名称</span>
        <input data-shortcut-name value="${escapeHtml(form.name)}" maxlength="80" spellcheck="false" />
      </label>
      <label class="command-field">
        <span>位置</span>
        <select data-shortcut-location>
          ${locations
            .map(
              (item) =>
                `<option value="${item.id}"${
                  form.location === item.id ? " selected" : ""
                }>${item.label}</option>`,
            )
            .join("")}
        </select>
      </label>
      <label class="command-check">
        <input type="checkbox" data-shortcut-admin${form.runAsAdmin ? " checked" : ""} />
        <span>以管理员身份运行</span>
      </label>
      <div class="command-target"><span>目标</span><code title="${escapeHtml(target)}">${escapeHtml(
        target,
      )}</code></div>
    </div>
    <div class="command-form-actions">
      <button class="ghost-btn" data-command-form="cancel">取消</button>
      <button class="primary-btn" data-command-form="submit">${icon("check")}创建</button>
    </div>
  </div>`;
  els.commandLayer.hidden = false;
  observeIconHosts(els.commandLayer);
  window.requestAnimationFrame(() => {
    const input = els.commandLayer.querySelector<HTMLInputElement>("[data-shortcut-name]");
    input?.focus({ preventScroll: true });
    input?.select();
  });
}

async function submitShortcutForm(): Promise<void> {
  const form = state.shortcutForm;
  const app = state.commandAppId ? appMap().get(state.commandAppId) : undefined;
  if (!form || !app) return;
  const target = shortcutTargetFor(app);
  if (!target) {
    showToast("该应用没有可执行文件或快捷方式路径，无法创建快捷方式", "error");
    return;
  }
  const name = form.name.trim() || app.name;
  try {
    const path = await api.createShortcut({
      target,
      name,
      location: form.location,
      runAsAdmin: form.runAsAdmin,
    });
    closeCommandPalette();
    showToast(`已创建快捷方式：${path}`, "success");
  } catch (error) {
    showToast(`创建快捷方式失败：${String(error)}`, "error");
  }
}

function closeCommandPalette(): void {
  if (!state.commandOpen && els.commandLayer.hidden) return;
  state.commandOpen = false;
  state.commandAppId = null;
  state.commandIndex = 0;
  state.commandMode = "center";
  state.commandQuery = "";
  state.shortcutForm = null;
  els.commandLayer.hidden = true;
  els.commandLayer.innerHTML = "";
}

function moveCommandCursor(delta: number): void {
  if (state.commandMode === "center") {
    const entries = commandCenterEntries();
    if (entries.length === 0) return;
    state.commandIndex = (state.commandIndex + delta + entries.length) % entries.length;
    const nodes = els.commandLayer.querySelectorAll<HTMLElement>(".command-center-item");
    nodes.forEach((node, index) => {
      const active = index === state.commandIndex;
      node.classList.toggle("is-active", active);
      node.setAttribute("aria-selected", String(active));
    });
    const active = nodes[state.commandIndex];
    active?.scrollIntoView({ block: "nearest" });
    const entry = entries[state.commandIndex];
    const hint = els.commandLayer.querySelector<HTMLElement>("[data-command-hint]");
    if (hint) {
      hint.innerHTML = entry?.app
        ? `<span>${icon("info")}Enter 启动应用</span><span><kbd>Ctrl</kbd><kbd>Enter</kbd> 应用操作</span>`
        : `<span>${icon("info")}Enter 执行</span><span>输入名称、拼音或功能关键词搜索</span>`;
    }
    return;
  }
  const app = state.commandAppId ? appMap().get(state.commandAppId) : undefined;
  if (!app) return;
  const actions = commandActions(app);
  if (actions.length === 0) return;
  let next = state.commandIndex;
  for (let step = 0; step < actions.length; step += 1) {
    next = (next + delta + actions.length) % actions.length;
    if (!actions[next]?.disabled) break;
  }
  state.commandIndex = next;
  els.commandLayer.querySelectorAll<HTMLElement>(".command-item").forEach((node, index) => {
    node.classList.toggle("is-active", index === next);
  });
}

function executeCommandCenterIndex(): void {
  const entries = commandCenterEntries();
  const entry = entries[state.commandIndex];
  if (!entry) return;
  entry.run();
}

function executeCommandAction(id: CommandActionId): void {
  const app = state.commandAppId ? appMap().get(state.commandAppId) : undefined;
  if (!app) {
    closeCommandPalette();
    return;
  }
  const action = commandActions(app).find((item) => item.id === id);
  if (!action || action.disabled) return;
  if (action.id === "create") {
    state.commandMode = "createShortcut";
    state.shortcutForm = {
      appId: app.id,
      name: app.name,
      location: "desktop",
      runAsAdmin: false,
    };
    renderCommandPalette();
    return;
  }
  closeCommandPalette();
  if (action.id === "launch") {
    void launchApp(app);
    return;
  }
  if (action.id === "admin") {
    void launchAppAsAdmin(app);
    return;
  }
  if (action.id === "reveal") {
    void api
      .reveal(app.id)
      .then(() => showToast("已打开所在文件夹", "success"))
      .catch((error) => showToast(`无法打开文件位置：${String(error)}`, "error"));
    return;
  }
  if (action.id === "copy") {
    const path = app.installLocation || app.shortcutPath;
    if (!path) return;
    void copyText(path).then((ok) =>
      showToast(ok ? "已复制应用路径" : "复制失败，请手动选择路径", ok ? "success" : "error"),
    );
    return;
  }
  if (action.id === "pin") {
    togglePinned(app);
    return;
  }
  if (action.id === "hotkey") {
    openAppHotkeySetup(app);
    return;
  }
  if (action.id === "trayQuick") {
    toggleTrayQuickApp(app.id);
    return;
  }
  if (action.id === "uninstall") {
    void openUninstallForLauncherApp(app);
    return;
  }
  state.cleanupAppQuery = app.name;
  setWorkspace("cleanup");
  showToast(`已在「应用管理」中筛选 ${app.name}`, "success");
}

function recordLaunch(app: AppEntry): void {
  const recent = [
    { id: app.id, at: Date.now() },
    ...state.settings.recent.filter((entry) => entry.id !== app.id),
  ].slice(0, 20);
  const usage = { ...(state.settings.usage ?? {}) };
  usage[app.id] = (usage[app.id] ?? 0) + 1;
  patchSettings({ recent, usage });
}

async function launchAppAsAdmin(app: AppEntry): Promise<void> {
  if (!app.launchable) {
    showToast(`「${app.name}」没有可用的启动目标`, "error");
    return;
  }
  try {
    const result: LaunchResult = await api.launch(app.id, { admin: true });
    if (!result.ok) {
      showToast(result.error ? `管理员启动失败：${result.error}` : "管理员启动失败", "error");
      return;
    }
    recordLaunch(app);
    showToast(`已以管理员身份启动 ${app.name}`, "success");
  } catch (error) {
    showToast(`管理员启动失败：${String(error)}`, "error");
  }
}

/* ── file drag & drop ──────────────────────────────────────────── */

let fileDragDepth = 0;

function isFileDrag(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  return Boolean(types && Array.from(types).includes("Files"));
}

function setFileDropVisible(visible: boolean): void {
  els.fileDropLayer.hidden = !visible;
}

function handleFileDrop(files: FileList | null): void {
  const file = files?.[0];
  if (!file) return;
  // Tauri 会给 File 注入绝对路径；浏览器预览没有该字段，直接提示。
  const path = (file as File & { path?: string }).path ?? "";
  if (!path) {
    showToast("无法读取文件路径，请在桌面版中拖入 .exe / .lnk / .url", "error");
    return;
  }
  void addCustomApp(path);
}

async function addCustomApp(path: string): Promise<void> {
  try {
    const app = await api.addCustomApp(path);
    if (!app) {
      showToast("该文件类型不支持，仅支持 .exe / .lnk / .url", "error");
      return;
    }
    state.apps = [...state.apps.filter((item) => item.id !== app.id), app];
    markAppsMutated();
    state.resetScroll = true;
    renderAll();
    showToast(`已添加 ${app.name}`, "success");
  } catch (error) {
    showToast(`添加失败：${String(error)}`, "error");
  }
}

/* ── plugins ──────────────────────────────────────────────────── */

const MODULE_GLYPH: Record<ModuleId, string> = {
  background: "shield",
  performance: "monitor",
  optimize: "zap",
  memory: "cpu",
  cleanup: "trash",
  boot: "power",
};

const MODULE_UNINSTALL_NOTE: Record<ModuleId, string> = {
  background: "卸载后启动项与进程列表不可用，已经改过的自启动设置会保留。",
  performance: "卸载后体检入口停止工作，已记录的健康评分与清理记录保留。",
  optimize: "卸载后一键优化、临时文件清理、电源计划、DNS 与深层内存清理入口停止工作；已应用的注册表优化不会自动回滚，可在重装后还原。",
  memory: "卸载后停止内存监控与自动调节，WebView2 恢复为正常档位，常驻线程退出。",
  cleanup: "卸载后残留扫描入口消失，已删除的文件夹不会恢复。",
  boot: "卸载后关闭窗口会直接退出，全局快捷键与应用快捷键全部失效，开机自启动会被关闭。",
};

function moduleStatus(id: ModuleId): ModuleStatus | null {
  return state.modules.find((module) => module.id === id) ?? null;
}

/** 按 id 查找任意插件的展示名，供依赖列表使用。 */
function moduleName(id: string): string {
  return state.modules.find((module) => module.id === id)?.name ?? id;
}

function moduleReady(id: ModuleId): boolean {
  return moduleStatus(id)?.installed ?? false;
}

function backgroundAction(cls: string, label: string): string {
  if (moduleReady("background")) {
    return `<button class="${cls}" data-surface="background">${label}</button>`;
  }
  return `<span class="surface-missing">安装后台管理后可处理</span>`;
}

function pluginCard(module: ModuleStatus): string {
  const busy = state.moduleBusy === module.id;
  const pending = state.modulePendingUninstall === module.id;
  const broken = module.installed && module.needsReinstall;
  const updatable = module.installed && module.updatable && !broken;
  const size = module.sizeBytes > 0 ? formatBytes(module.sizeBytes) : "—";
  const installedVersion = module.installedVersion ?? "未知";
  const dependencies = module.dependencies
    .map((id) => `<span class="plugin-chip is-dependency">${escapeHtml(moduleName(id))}</span>`)
    .join("");
  const perms =
    module.permissions.length > 0
      ? `<div class="plugin-perms">
          <span class="plugin-perms-title">会做什么</span>
          <div class="plugin-chips">${module.permissions
            .map((permission) => `<span class="plugin-chip is-perm">${escapeHtml(permission)}</span>`)
            .join("")}</div>
        </div>`
      : "";
  const mainButton = broken
    ? `<button class="primary-btn" data-settings-action="module-reinstall" data-value="${module.id}"${
        busy ? " disabled" : ""
      }>${busy ? "重新安装中…" : "重新安装"}</button>`
    : module.installed
      ? updatable
        ? `<button class="primary-btn" data-settings-action="module-update" data-value="${module.id}"${
            busy ? " disabled" : ""
          }>${busy ? "更新中…" : "更新"}</button>`
        : ""
      : `<button class="primary-btn" data-settings-action="module-install" data-value="${module.id}"${
          busy ? " disabled" : ""
        }>${busy ? "安装中…" : "安装"}</button>`;
  const uninstallButton =
    module.installed && !broken
      ? `<button class="ghost-btn${pending ? " is-danger" : ""}" data-settings-action="module-uninstall" data-value="${
          module.id
        }"${busy ? " disabled" : ""}>${pending ? "确认卸载" : "卸载"}</button>`
      : "";
  return `<article class="plugin-card${module.installed ? " is-installed" : ""}">
    <div class="plugin-head">
      <span class="plugin-icon">${icon(MODULE_GLYPH[module.id])}</span>
      <div class="plugin-copy">
        <div class="plugin-title">${escapeHtml(module.name)}<span class="plugin-version">内置最新 v${escapeHtml(
          module.version,
        )}</span>${module.resident ? `<span class="plugin-badge">常驻</span>` : ""}</div>
        <p class="plugin-desc">${escapeHtml(module.description)}</p>
      </div>
      <span class="plugin-state">${broken ? "状态损坏" : module.installed ? "已安装" : "未安装"}</span>
    </div>
    <div class="plugin-meta">
      ${
        broken
          ? `<span class="plugin-update is-broken">状态损坏，需要重新安装</span>`
          : updatable
            ? `<span class="plugin-update">可更新 v${escapeHtml(
                installedVersion,
              )} → v${escapeHtml(module.version)}</span>`
            : ""
      }
      <span>${module.installed ? `已安装 v${escapeHtml(installedVersion)}` : "未安装"}</span>
      <span>体积 ${size}</span>
      ${
        module.dependencies.length > 0
          ? `<span class="plugin-dep-label">依赖</span>${dependencies}`
          : ""
      }
    </div>
    <div class="plugin-chips">${module.features
      .map((feature) => `<span class="plugin-chip">${escapeHtml(feature)}</span>`)
      .join("")}</div>
    ${perms}
    <div class="plugin-foot">
      <span class="plugin-size">${
        module.installed ? `插件数据 ${size}` : "安装后才生效"
      }</span>
      <span class="plugin-actions">${uninstallButton}${mainButton}</span>
    </div>
    ${pending ? `<p class="plugin-warn">${escapeHtml(MODULE_UNINSTALL_NOTE[module.id])}</p>` : ""}
  </article>`;
}

function pluginsPanel(): string {
  if (!state.modulesLoaded && state.modulesLoading) {
    return `<section class="settings-section">
      <h3 class="settings-section-title">插件</h3>
      <p class="settings-section-desc">正在读取本机插件状态。</p>
    </section>`;
  }
  if (state.modules.length === 0) {
    return `<section class="settings-section">
      <h3 class="settings-section-title">插件</h3>
      <p class="settings-section-desc">${escapeHtml(
        state.modulesError ?? "暂时读不到插件列表。",
      )}</p>
      <button class="ghost-btn" data-settings-action="plugins-refresh">${icon("refresh")}重新读取</button>
    </section>`;
  }
  const installed = state.modules.filter((module) => module.installed);
  const totalBytes = installed.reduce((sum, module) => sum + module.sizeBytes, 0);
  const outdated = installed.filter((module) => module.updatable && !module.needsReinstall).length;
  const cards = state.modules.map(pluginCard).join("");

  return `<section class="settings-section">
    <h3 class="settings-section-title">插件</h3>
    <p class="settings-section-desc">启动应用内置；后台、性能、内存、应用管理安装后出现在主界面顶部标签，启动与托盘安装后在设置 › 启动中配置。卸载后立即停用并释放常驻内存。</p>
    <div class="plugin-summary">${icon("box")}已安装 ${installed.length}/${state.modules.length} · 插件数据 ${formatBytes(
      totalBytes,
    )}${outdated > 0 ? ` · ${outdated} 个可更新` : ""}</div>
    <div class="plugin-list">${cards}</div>
  </section>`;
}

async function loadModules(): Promise<void> {
  if (state.modulesLoading) return;
  state.modulesLoading = true;
  state.modulesError = null;
  refreshActive();
  try {
    state.modules = await api.modules();
    state.modulesLoaded = true;
    state.modulesError = null;
    if (state.workspace === "overview") void loadOverview(true);
  } catch (error) {
    state.modulesError = String(error);
  } finally {
    state.modulesLoading = false;
    refreshActive();
  }
}

async function installModule(id: ModuleId): Promise<void> {
  if (state.moduleBusy) return;
  state.moduleBusy = id;
  state.modulePendingUninstall = null;
  refreshActive();
  try {
    state.modules = await api.installModule(id);
    state.modulesLoaded = true;
    state.modulesError = null;
    state.overviewLoaded = false;
    const name = moduleStatus(id)?.name ?? "插件";
    showToast(
      id === "boot" ? `${name}已安装，可在设置 › 启动中配置` : `${name}已安装，已加入顶部标签`,
      "success",
    );
    if (id === "background") loadBackground();
    if (id === "performance") void loadPerformanceStatus();
    if (id === "optimize") {
      void loadPerformanceOptimize();
      void loadOptimizePower();
      void loadOptimizeHibernate();
      void loadOptimizeNetwork();
    }
    if (id === "memory") void loadMemoryStatus();
    if (id === "boot") loadBootState();
  } catch (error) {
    showToast(`插件安装失败：${String(error)}`, "error");
  } finally {
    state.moduleBusy = null;
    refreshActive();
  }
}

async function uninstallModule(id: ModuleId): Promise<void> {
  if (state.moduleBusy) return;
  if (state.modulePendingUninstall !== id) {
    state.modulePendingUninstall = id;
    refreshActive();
    return;
  }
  state.moduleBusy = id;
  state.modulePendingUninstall = null;
  refreshActive();
  try {
    const name = moduleStatus(id)?.name ?? "插件";
    state.modules = await api.uninstallModule(id);
    state.modulesLoaded = true;
    state.overviewLoaded = false;
    showToast(`${name}已卸载`, "success");
    if (id === "background") {
      state.startupItems = [];
      state.processes = [];
      state.expandedGroups.clear();
    }
    if (id === "performance") {
      state.perfStatus = null;
      state.perfSystem = null;
      state.perfSystemAt = null;
      state.perfPrevious = null;
      state.perfPreviousAt = null;
      state.perfTempScan = null;
      state.perfTempSelected.clear();
      state.perfLastClean = null;
    }
    if (id === "memory") {
      state.memoryStatus = null;
      state.memoryTop = null;
      state.memoryCandidates = null;
      state.memoryCandidatePicks = new Set<string>();
      state.memoryExpandedGroup = null;
      state.memorySkipQuery = "";
      state.memorySamples = [];
      state.memoryLastAvailability = null;
      state.memorySqueezed = false;
    }
    if (id === "cleanup") {
      state.cleanupScan = null;
      state.cleanupSelected.clear();
      state.cleanupFilter = "all";
      state.cleanupFolderQuery = "";
      state.cleanupFolderSort = "size";
      state.cleanupLast = null;
      state.cleanupError = null;
      state.cleanupPendingDelete = false;
      state.cleanupApps = null;
      state.cleanupAppsError = null;
      state.cleanupAppQuery = "";
      state.cleanupAppFilter = "all";
      state.cleanupAppSort = "name";
      state.cleanupAppDetailId = null;
      state.cleanupAppDetail = null;
      state.cleanupAppDetailLoading = false;
      state.cleanupAppDetailError = null;
      state.cleanupAppSizes = {};
      state.cleanupMeasureBusy = false;
      state.cleanupExportBusy = false;
      state.cleanupRegistryQuery = "";
      state.cleanupRegistry = null;
      state.cleanupRegistryLoading = false;
      state.cleanupRegistryError = null;
      state.cleanupRegistrySelected.clear();
      state.cleanupRegistryBusy = false;
      state.cleanupRegistryPending = false;
      state.cleanupRegistryLast = null;
      state.cleanupHistory = null;
      state.cleanupHistoryLoading = false;
      state.cleanupHistoryError = null;
      state.cleanupHistoryBusy = false;
      state.uninstallFlow = null;
    }
    if (id === "boot") {
      state.autoStart = false;
      state.hotkeyStatus = null;
      state.hotkeyCapture = null;
      state.trayAvailable = false;
      syncCloseHint(false);
    }
  } catch (error) {
    showToast(`插件卸载失败：${String(error)}`, "error");
  } finally {
    state.moduleBusy = null;
    if (state.workspace === id) state.workspace = "launcher";
    refreshActive();
  }
}

/** 更新安装数据后重新拉取对应插件的运行数据，不切换当前页面。 */
function reloadModuleRuntime(id: ModuleId): void {
  if (id === "background") loadBackground();
  if (id === "performance") void loadPerformanceStatus();
  if (id === "optimize") {
    void loadPerformanceOptimize();
    void loadOptimizePower();
    void loadOptimizeHibernate();
    void loadOptimizeNetwork();
  }
  if (id === "memory") void loadMemoryStatus();
  if (id === "boot") loadBootState();
}

async function updateModule(id: ModuleId): Promise<void> {
  if (state.moduleBusy) return;
  state.moduleBusy = id;
  state.modulePendingUninstall = null;
  refreshActive();
  try {
    state.modules = await api.updateModule(id);
    state.modulesLoaded = true;
    state.modulesError = null;
    state.overviewLoaded = false;
    showToast("插件已更新", "success");
    reloadModuleRuntime(id);
  } catch (error) {
    showToast(`插件更新失败：${String(error)}`, "error");
  } finally {
    state.moduleBusy = null;
    refreshActive();
  }
}

/** 状态损坏时先卸载残留清单再安装；不把当前页面踢回启动台。 */
async function reinstallModule(id: ModuleId): Promise<void> {
  if (state.moduleBusy) return;
  state.moduleBusy = id;
  state.modulePendingUninstall = null;
  refreshActive();
  try {
    try {
      await api.uninstallModule(id);
    } catch {
      // 清单已损坏时卸载可能失败，直接重装覆盖即可。
    }
    state.modules = await api.installModule(id);
    state.modulesLoaded = true;
    state.modulesError = null;
    state.overviewLoaded = false;
    showToast("插件已重新安装", "success");
    reloadModuleRuntime(id);
  } catch (error) {
    showToast(`插件重新安装失败：${String(error)}`, "error");
  } finally {
    state.moduleBusy = null;
    refreshActive();
  }
}

function syncCloseHint(trayAvailable: boolean): void {
  const button = document.getElementById("btn-close");
  if (!button) return;
  const label = trayAvailable ? "关闭窗口（隐藏到系统托盘）" : "关闭窗口（将直接退出）";
  button.title = label;
  button.setAttribute("aria-label", label);
}

function prepareTab(tab: SettingsTab): void {
  if (tab === "plugins" && !state.modulesLoaded) void loadModules();
  if (tab === "boot" && moduleReady("boot")) loadBootState();
  if (tab === "wallpaper") void ensureWallpaperThumbs();
}

function bootSettings(): string {
  if (moduleReady("boot")) return bootPanel();
  const meta = moduleStatus("boot");
  if (!meta) {
    return `<section class="settings-section">
      <h3 class="settings-section-title">启动与托盘</h3>
      <p class="settings-section-desc">正在读取插件状态…</p>
    </section>`;
  }
  return `<section class="settings-section">
    <h3 class="settings-section-title">启动与托盘</h3>
    <p class="settings-section-desc">开机自启动、托盘菜单与全局快捷键属于可选插件，安装统一在「插件」页管理。</p>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-copy"><div class="setting-title">${escapeHtml(
          meta.name,
        )} · 未安装</div><div class="setting-desc">安装后，这里会出现开机自启、托盘行为、全局快捷键与应用快捷键设置。</div></div>
        <div class="setting-control"><button class="primary-btn" data-settings-action="tab" data-value="plugins">前往插件安装</button></div>
      </div>
    </div>
  </section>`;
}

/* ── settings ─────────────────────────────────────────────────── */

function settingsHtml(): string {
  const modalClass = `modal${settingsAnimated ? " no-enter" : ""}`;
  const tabButtons = SETTINGS_TABS.map(
    (tab) => `<button class="tab${state.settingsTab === tab.id ? " is-active" : ""}" role="tab" aria-selected="${
      state.settingsTab === tab.id
    }" data-settings-action="tab" data-value="${tab.id}" data-focus-key="tab-${tab.id}">${icon(tab.glyph)}${
      tab.label
    }</button>`,
  ).join("");

  return `<div class="${modalClass}" role="dialog" aria-modal="true" aria-label="设置">
    <div class="modal-head">
      <div>
        <h2 class="modal-title">设置</h2>
        <p class="modal-sub">外观、壁纸、分类、应用索引、启动、插件与关于 · 已安装插件的入口在主界面顶部标签</p>
      </div>
      <button class="modal-close" data-settings-action="close" data-close-settings aria-label="关闭设置">${icon(
        "close",
      )}</button>
    </div>
    <div class="tabs" role="tablist">${tabButtons}</div>
    <div class="modal-body">
      <div class="tab-panel" data-panel="appearance"${state.settingsTab === "appearance" ? "" : " hidden"}>
        ${appearancePanel()}
      </div>
      <div class="tab-panel" data-panel="wallpaper"${state.settingsTab === "wallpaper" ? "" : " hidden"}>
        ${wallpaperPanel()}
      </div>
      <div class="tab-panel" data-panel="categories"${state.settingsTab === "categories" ? "" : " hidden"}>
        ${categoriesPanel()}
      </div>
      <div class="tab-panel" data-panel="apps"${state.settingsTab === "apps" ? "" : " hidden"}>
        ${scanPanel()}
      </div>
      <div class="tab-panel" data-panel="boot"${state.settingsTab === "boot" ? "" : " hidden"}>
        ${bootSettings()}
      </div>
      <div class="tab-panel" data-panel="plugins"${state.settingsTab === "plugins" ? "" : " hidden"}>
        ${pluginsPanel()}
      </div>
      <div class="tab-panel" data-panel="about"${state.settingsTab === "about" ? "" : " hidden"}>
        ${aboutPanel()}
      </div>
    </div>
    <div class="modal-foot">
      <div class="modal-foot-left">${icon("shield")}<span>数据仅保存在本机 · 无遥测</span></div>
      <div class="modal-foot-right"><span>v${APP_VERSION}</span></div>
    </div>
  </div>`;
}

function lockedDialogHtml(): string {
  const prompt = state.lockedPrompt;
  if (!prompt) return "";
  const rows = prompt.processes
    .map(
      (process) =>
        `<div class="locked-item"><span>${escapeHtml(
          process.name || "未知进程",
        )}</span><span class="locked-pid">PID ${process.pid}</span></div>`,
    )
    .join("");
  return `<div class="locked-dialog-layer">
      <button class="locked-backdrop" data-settings-action="locked-cancel" aria-label="取消"></button>
      <div class="locked-dialog" role="alertdialog" aria-modal="true" aria-labelledby="locked-title">
        <h3 id="locked-title">${escapeHtml(prompt.title)}</h3>
        <p class="locked-desc">${escapeHtml(prompt.description)}</p>
        <div class="locked-list">${rows}</div>
        <div class="locked-actions">
          <button class="ghost-btn" data-settings-action="locked-cancel"${
            state.lockedBusy ? " disabled" : ""
          }>取消</button>
          <button class="mini-danger" data-settings-action="locked-kill"${
            state.lockedBusy ? " disabled" : ""
          }>${state.lockedBusy ? "处理中…" : "结束这些进程后重试"}</button>
        </div>
      </div>
    </div>`;
}

/** 全局覆盖层：卸载确认面板在下，占用进程确认框在上（后渲染者优先）。 */
function renderOverlays(): void {
  const html = `${uninstallDialogHtml()}${lockedDialogHtml()}${optimizePresetDialogHtml()}`;
  overlayLayer.hidden = html.length === 0;
  overlayLayer.innerHTML = html;
  if (!overlayLayer.hidden && state.uninstallFlow && !state.lockedPrompt) {
    // 每次阶段刷新后把焦点留在面板内，避免键盘输入落到底层搜索框。
    overlayLayer.querySelector<HTMLElement>(".uninstall-dialog")?.focus({ preventScroll: true });
  } else if (state.lockedPrompt && !state.lockedBusy) {
    // 确认框优先接管焦点，默认停在“取消”上，避免误触结束进程。
    overlayLayer
      .querySelector<HTMLElement>('[data-settings-action="locked-cancel"]')
      ?.focus({ preventScroll: true });
  }
}

function uninstallBusy(): boolean {
  const stage = state.uninstallFlow?.stage;
  return stage === "uninstaller" || stage === "waiting" || stage === "cleanup";
}

/** 官方卸载程序的常见成功码：0 成功，1641/3010 表示成功后需要重启。 */
function uninstallExitOk(report: UninstallReport): boolean {
  return report.exitCode === 0 || report.exitCode === 1641 || report.exitCode === 3010;
}

function uninstallDialogHtml(): string {
  const flow = state.uninstallFlow;
  if (!flow) return "";
  const { app } = flow;
  const busy = uninstallBusy();
  const started = flow.stage !== "confirm";
  const report = flow.report;
  const exitOk = report ? uninstallExitOk(report) : false;
  const size = app.sizeBytes > 0 ? formatBytes(app.sizeBytes) : "未知";
  const location = app.installLocation?.trim() || "未记录安装位置";

  const step1 =
    !started
      ? "is-pending"
      : flow.stage === "uninstaller"
        ? "is-active"
        : flow.stage === "failed" && (!report || !exitOk)
          ? "is-error"
          : "is-done";
  const step2 =
    flow.stage === "waiting"
      ? "is-active"
      : flow.stage === "uninstaller"
        ? "is-pending"
        : flow.stage === "failed" && (!report || !exitOk)
          ? "is-error"
          : started
            ? "is-done"
            : "is-pending";
  const cleanupRequested = flow.removeLeftovers || flow.removeData;
  const step3 = !cleanupRequested
    ? "is-skipped"
    : flow.stage === "cleanup"
      ? "is-active"
      : !started || flow.stage === "uninstaller" || flow.stage === "waiting"
        ? "is-pending"
        : !exitOk
          ? "is-skipped"
          : flow.stage === "failed" || (report?.errors.length ?? 0) > 0
            ? "is-error"
            : "is-done";
  const step4 =
    flow.stage === "done" ? "is-done" : flow.stage === "failed" ? "is-error" : "is-pending";

  const remainingDirs = report?.remainingDirs ?? [];
  const remainingDataDirs = report?.remainingDataDirs ?? [];
  const remainingShortcuts = report?.remainingShortcuts ?? [];
  const remainingCount = remainingDirs.length + remainingDataDirs.length;
  const hasResidual =
    remainingCount > 0 || remainingShortcuts.length > 0 || Boolean(report?.registryEntryRemaining);
  const details = [
    !started
      ? "确认后将运行应用自带的卸载程序"
      : flow.stage === "uninstaller"
        ? "正在启动并调用卸载程序…"
        : flow.stage === "failed" && (!report || !exitOk)
          ? "卸载程序未正常结束"
          : "已调用系统登记的卸载程序",
    flow.stage === "uninstaller"
      ? "卸载程序运行中，请勿关闭启点"
      : flow.stage === "waiting"
        ? "等待卸载程序退出…"
        : started
          ? "卸载程序已结束"
          : "等待调用卸载程序",
    !cleanupRequested
      ? "未勾选，安装目录与数据目录会保留"
      : flow.stage === "cleanup"
        ? "正在删除安装目录 / 数据目录残留…"
        : report && exitOk
          ? report.removedDirs.length + report.removedDataDirs.length > 0
            ? `已清理 ${
                report.removedDirs.length + report.removedDataDirs.length
              } 个目录，释放 ${formatBytes(report.freedBytes)}`
            : "没有可清理的残留目录"
          : "卸载完成后执行",
    flow.stage === "confirm"
      ? "等待开始"
      : flow.stage === "done"
        ? hasResidual
          ? "完成（复检发现残留）"
          : "完成（复检通过）"
        : flow.stage === "failed"
          ? "卸载未完成"
          : "处理中…",
  ];
  const steps = [
    { title: "调用官方卸载程序", cls: step1, detail: details[0] },
    { title: "等待卸载完成", cls: step2, detail: details[1] },
    { title: "清理残留目录", cls: step3, detail: details[2] },
    { title: "结果摘要", cls: step4, detail: details[3] },
  ]
    .map(
      (step, index) =>
        `<li class="uninstall-step ${step.cls}"><span class="uninstall-step-dot">${
          step.cls === "is-done" ? icon("check") : String(index + 1)
        }</span><div><strong>${step.title}</strong><small>${step.detail}</small></div></li>`,
    )
    .join("");

  let result = "";
  if (flow.stage === "done" || flow.stage === "failed") {
    const lines: string[] = [];
    if (flow.error) {
      lines.push(`调用卸载失败：${flow.error}`);
    } else if (!report) {
      lines.push("卸载未返回结果");
    } else if (exitOk) {
      const removedTotal = report.removedDirs.length + report.removedDataDirs.length;
      const cleaned = cleanupRequested
        ? removedTotal > 0
          ? `已清理 ${removedTotal} 个残留目录，释放 ${formatBytes(report.freedBytes)}`
          : "未发现可清理的残留目录"
        : remainingCount > 0
          ? `安装目录与数据目录已保留，复检发现 ${remainingCount} 个目录仍在`
          : "安装目录与数据目录已保留，复检未发现额外目录";
      lines.push(`已卸载 ${app.name}，${cleaned}。`);
      if (remainingCount > 0) {
        lines.push(
          `复检残留：安装目录 ${remainingDirs.length} 个 · 关联数据目录 ${remainingDataDirs.length} 个 · 合计 ${formatBytes(
            report.leftoverBytes ?? 0,
          )}（${report.leftoverFiles ?? 0} 个文件）`,
        );
      }
      const removedShortcuts = report.removedShortcuts ?? [];
      if (removedShortcuts.length > 0) {
        lines.push(`已自动清理 ${removedShortcuts.length} 个失效快捷方式。`);
      }
      if (remainingShortcuts.length > 0) {
        lines.push(`复检发现 ${remainingShortcuts.length} 个失效快捷方式仍指向该应用。`);
      }
      if (report.registryEntryRemaining) lines.push("卸载登记项仍存在，可能需要管理员权限清理。");
      if (!hasResidual && report.errors.length === 0) {
        lines.push("复检通过：未发现残留目录、关联数据目录、失效快捷方式或卸载登记项。");
      }
      if (report.errors.length > 0) lines.push(`部分残留未能清理：${report.errors[0]}`);
      if (report.timedOut) lines.push("卸载程序超时，可能仍在前台运行。");
    } else {
      lines.push(`卸载 ${app.name} 未完成：${report.errors[0] ?? "卸载程序未正常结束"}`);
    }
    const ok = flow.stage === "done";
    const residualItems = [...remainingDirs, ...remainingDataDirs, ...remainingShortcuts];
    const residualHtml =
      ok && residualItems.length > 0
        ? `<div class="uninstall-residual">${icon("info")}<div><strong>复检发现以下残留</strong>${residualItems
            .slice(0, 6)
            .map((item) => `<code title="${escapeHtml(item)}">${escapeHtml(item)}</code>`)
            .join("")}${
            residualItems.length > 6
              ? `<small>另有 ${residualItems.length - 6} 项未展开</small>`
              : ""
          }</div></div>`
        : "";
    result = `<div class="uninstall-result ${ok ? "is-success" : "is-error"}">${icon(
      ok ? "check" : "info",
    )}<div>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}</div></div>${residualHtml}`;
  }

  const actions = busy
    ? `<span class="uninstall-hint">卸载程序运行中，请稍候；结束后会立即显示结果。</span>
       <button class="ghost-btn" data-uninstall-action="cancel" disabled>取消</button>`
    : flow.stage === "confirm"
      ? `<span class="uninstall-hint">将调用系统登记的卸载程序${
          flow.removeLeftovers ? "，随后清理安装目录" : ""
        }${flow.removeData ? "，并清理关联数据目录" : ""}。</span>
         <button class="ghost-btn" data-uninstall-action="cancel">取消</button>
         <button class="mini-danger uninstall-confirm" data-uninstall-action="start">卸载</button>`
      : flow.stage === "done"
        ? `${
            remainingCount > 0
              ? `<button class="mini-danger" data-uninstall-action="cleanup-remaining">清理剩余残留</button>`
              : ""
          }${
            remainingShortcuts.length > 0
              ? `<button class="ghost-btn" data-uninstall-action="open-shortcuts">处理失效快捷方式</button>`
              : ""
          }<button class="ghost-btn" data-uninstall-action="cancel">完成</button>`
        : `<span class="uninstall-hint">${
            report?.locked.length ? "结束占用进程后将自动重试。" : "可关闭面板稍后再试。"
          }</span>
           <button class="ghost-btn" data-uninstall-action="cancel">关闭</button>
           <button class="mini-danger" data-uninstall-action="start">重试</button>`;

  return `<div class="uninstall-layer">
      <button class="uninstall-backdrop" data-uninstall-action="cancel" aria-label="取消卸载"></button>
      <div class="uninstall-dialog" role="dialog" aria-modal="true" aria-labelledby="uninstall-title" tabindex="-1">
        <div class="uninstall-head">
          <div>
            <h3 id="uninstall-title">卸载 ${escapeHtml(app.name)}</h3>
            <p>先运行应用自带的卸载程序，再按需清理残留；结束后会自动复检目录、数据、快捷方式与卸载登记。</p>
          </div>
          <button class="uninstall-close" data-uninstall-action="cancel" aria-label="关闭"${
            busy ? " disabled" : ""
          }>${icon("close")}</button>
        </div>
        <div class="uninstall-facts">
          <div><span>应用名</span><strong>${escapeHtml(app.name)}</strong></div>
          <div><span>安装位置</span><code title="${escapeHtml(location)}">${escapeHtml(
            location,
          )}</code></div>
          <div><span>占用大小</span><strong>${size}</strong></div>
        </div>
        ${
          (app.runningProcesses ?? 0) > 0
            ? `<div class="uninstall-running">${icon("info")}<span>检测到 ${app.runningProcesses} 个相关进程正在运行；建议先保存工作并退出应用，卸载程序可能会提示关闭它。</span></div>`
            : ""
        }
        <button class="cleanup-choice${flow.removeLeftovers ? " is-on" : ""}" role="checkbox" aria-checked="${
          flow.removeLeftovers
        }" data-uninstall-action="toggle-leftovers"${flow.stage === "confirm" ? "" : " disabled"}>
          <span class="cleanup-choice-box">${icon("check")}</span>
          <span><strong>同时清理安装目录残留</strong><small>卸载完成后删除安装目录中剩余的文件；失效的卸载登记会自动移除</small></span>
        </button>
        <button class="cleanup-choice${flow.removeData ? " is-on" : ""}" role="checkbox" aria-checked="${
          flow.removeData
        }" data-uninstall-action="toggle-data"${flow.stage === "confirm" ? "" : " disabled"}>
          <span class="cleanup-choice-box">${icon("check")}</span>
          <span><strong>同时清理关联数据目录</strong><small>删除匹配的 LocalAppData / Roaming / ProgramData 数据目录，可能包含聊天记录与本地设置，删除后不可恢复</small></span>
        </button>
        <ol class="uninstall-steps">${steps}</ol>
        ${result}
        <div class="uninstall-actions">${actions}</div>
      </div>
    </div>`;
}

function themeOption(theme: (typeof THEME_OPTIONS)[number]): string {
  const selected = state.settings.theme === theme.id;
  const dark = resolvedMode() === "dark" ? " is-dark" : "";
  return `<button class="theme-option${selected ? " is-selected" : ""}" data-settings-action="theme" data-value="${theme.id}" aria-pressed="${selected}" data-focus-key="theme-${theme.id}">
    <div class="theme-preview preview-${theme.id}${dark}" aria-hidden="true">
      <div class="p-rail"><span class="p-nav is-active"></span><span class="p-nav"></span><span class="p-nav"></span><span class="p-nav"></span></div>
      <div class="p-main"><span class="p-title"></span><span class="p-sub"></span><div class="p-grid"><span class="p-tile is-accent"></span><span class="p-tile"></span><span class="p-tile"></span><span class="p-tile"></span><span class="p-tile"></span><span class="p-tile"></span><span class="p-tile"></span><span class="p-tile"></span></div></div>
    </div>
    <span class="theme-option-name"><span>${theme.name}<small>${theme.note}</small></span><span class="theme-check">${icon("check")}</span></span>
  </button>`;
}

function themePresetOption(preset: (typeof THEME_PRESETS)[number]): string {
  const selected = state.settings.themePreset === preset.id;
  return `<button class="preset-option${selected ? " is-selected" : ""}" data-settings-action="preset" data-value="${
    preset.id
  }" aria-pressed="${selected}" data-focus-key="preset-${preset.id}">
    <span class="preset-preview preset-${preset.id}" aria-hidden="true"></span>
    <span class="preset-copy"><strong>${preset.name}</strong><small>${preset.note}</small></span>
    <span class="theme-check preset-check">${icon("check")}</span>
  </button>`;
}

type WallpaperSliderKey = "opacity" | "blur" | "dim" | "x" | "y" | "zoom";

function wallpaperRangeRow(
  title: string,
  key: WallpaperSliderKey,
  value: number,
  min: number,
  max: number,
  unit: string,
  desc: string,
): string {
  return `<div class="setting-row">
    <div class="setting-copy"><div class="setting-title">${title}</div><div class="setting-desc">${desc}</div></div>
    <div class="setting-control">
      <span class="range-value" data-wallpaper-value="${key}">${value}${unit}</span>
      <input class="range-input" type="range" min="${min}" max="${max}" step="1" value="${value}" data-wallpaper-range="${key}" data-focus-key="wallpaper-${key}" aria-label="${title}" />
    </div>
  </div>`;
}

function wallpaperOption(item: (typeof WALLPAPERS)[number]): string {
  const settings = state.settings;
  const selected = settings.wallpaper === item.id;
  const customThumb = settings.wallpaperAsset
    ? state.wallpaperThumbs[settings.wallpaperAsset] ?? ""
    : "";
  // 壁纸库图片优先用压缩缩略图做卡片预览，避免把完整大图再内联一份到 DOM。
  const customImage =
    item.id === "custom"
      ? customThumb || (settings.wallpaperAsset ? "" : state.wallpaperData || settings.wallpaperImage)
      : "";
  const previewClass = [
    "wallpaper-preview",
    item.id === "custom" ? "is-custom" : `wp-${item.id}`,
    customImage ? "has-image" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const style = customImage ? ` style="background-image:url(&quot;${customImage}&quot;)"` : "";
  const inner =
    item.id === "custom" && !customImage && !settings.wallpaperAsset ? icon("plus") : "";
  return `<button class="wallpaper-option${selected ? " is-selected" : ""}" data-settings-action="wallpaper" data-value="${item.id}" aria-pressed="${selected}" data-focus-key="wallpaper-${item.id}">
    <span class="${previewClass}" aria-hidden="true"${style}>${inner}</span>
    <span class="wallpaper-copy">${item.name}<small>${item.note}</small></span>
    <span class="theme-check wallpaper-check">${icon("check")}</span>
  </button>`;
}

function wallpaperAssetCard(asset: WallpaperAsset): string {
  const active =
    state.settings.wallpaper === "custom" && state.settings.wallpaperAsset === asset.id;
  const thumb = state.wallpaperThumbs[asset.id] ?? "";
  const style = thumb ? ` style="background-image:url(&quot;${thumb}&quot;)"` : "";
  const size = asset.bytes > 0 ? `${Math.max(1, Math.round(asset.bytes / 1024))} KB` : "本地文件";
  return `<div class="wallpaper-asset${active ? " is-active" : ""}">
    <button class="wallpaper-asset-pick" data-settings-action="wallpaper-asset" data-id="${
      asset.id
    }" data-focus-key="wallpaper-asset-${asset.id}" title="${escapeHtml(asset.name)}">
      <span class="wallpaper-asset-thumb${thumb ? " has-image" : ""}"${style}>${
        thumb ? "" : icon("plus")
      }</span>
      <span class="wallpaper-asset-name">${escapeHtml(asset.name)}</span>
      <span class="wallpaper-asset-size">${size}</span>
    </button>
    <button class="wallpaper-asset-del" data-settings-action="wallpaper-asset-delete" data-id="${
      asset.id
    }" data-focus-key="wallpaper-asset-del-${asset.id}" title="从壁纸库删除">${icon("close")}</button>
  </div>`;
}

function wallpaperPanel(): string {
  const settings = state.settings;
  const library = settings.wallpaperLibrary ?? [];
  const customActive = settings.wallpaper === "custom";
  return `<div class="settings-section">
      <h3 class="settings-section-title">壁纸</h3>
      <p class="settings-section-desc">壁纸铺在主题氛围层下方，可与任意界面风格、配色自由组合；上传的图片保存在本机数据目录。</p>
      <div class="wallpaper-options">${WALLPAPERS.map(wallpaperOption).join("")}</div>
      <div class="wallpaper-actions">
        <button data-settings-action="wallpaper-upload" data-focus-key="wallpaper-upload">${icon(
          "plus",
        )}上传图片到壁纸库</button>
        <input type="file" accept="image/*" multiple hidden data-wallpaper-file />
      </div>
    </div>
    <div class="settings-section">
      <h3 class="settings-section-title">壁纸库</h3>
      <p class="settings-section-desc">最多保留 12 张，点缩略图切换当前壁纸，右上角 × 删除；文件存放在数据目录的 wallpapers 文件夹。</p>
      <div class="wallpaper-library">${
        library.length === 0
          ? `<div class="wallpaper-library-empty">还没有上传过壁纸，点上方「上传图片到壁纸库」添加。</div>`
          : library.map(wallpaperAssetCard).join("")
      }</div>
    </div>
    ${
      customActive
        ? `<div class="settings-section">
      <h3 class="settings-section-title">图片壁纸调节</h3>
      <div class="settings-card">
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">铺放方式</div><div class="setting-desc">填充会裁切边缘，适应会完整显示，平铺适合纹理图。</div></div>
          <div class="setting-control"><div class="chips">${WALLPAPER_FITS.map(
            (fit) =>
              `<button class="chip${settings.wallpaperFit === fit.id ? " is-active" : ""}" data-settings-action="wallpaper-fit" data-value="${fit.id}" data-focus-key="wallpaper-fit-${fit.id}">${fit.label}</button>`,
          ).join("")}</div></div>
        </div>
        ${wallpaperRangeRow("水平位置", "x", settings.wallpaperX, 0, 100, "%", "调整图片的横向焦点，数值越小越偏左。")}
        ${wallpaperRangeRow("垂直位置", "y", settings.wallpaperY, 0, 100, "%", "调整图片的纵向焦点，数值越小越偏上。")}
        ${wallpaperRangeRow("缩放", "zoom", settings.wallpaperZoom, 100, 200, "%", "在铺放基础上继续放大，便于裁掉不想显示的部分。")}
      </div>
    </div>`
        : ""
    }
    <div class="settings-section">
      <h3 class="settings-section-title">壁纸强度</h3>
      <div class="settings-card wallpaper-sliders">
        ${wallpaperRangeRow("不透明度", "opacity", settings.wallpaperOpacity, 20, 100, "%", "越低越接近纯色背景，兼顾氛围与可读性。")}
        ${wallpaperRangeRow("模糊", "blur", settings.wallpaperBlur, 0, 40, "px", "柔化照片类壁纸，减少文字干扰；低功耗模式自动关闭。")}
        ${wallpaperRangeRow("明暗", "dim", settings.wallpaperDim, 0, 70, "%", "浅色模式提亮、深色模式压暗，提升内容对比度。")}
      </div>
    </div>`;
}

type PaletteColorKey = "bgLight" | "bgDark" | "panelLight" | "panelDark" | "textLight" | "textDark";
type PaletteRangeKey = "radius" | "panelOpacity" | "blur" | "iconSize";

function paletteColorField(label: string, key: PaletteColorKey, value: string): string {
  return `<label class="palette-field"><span>${label}</span><input type="color" data-palette-color="${key}" value="${value}" aria-label="${label}" data-focus-key="palette-${key}" /></label>`;
}

function paletteRangeRow(
  title: string,
  key: PaletteRangeKey,
  value: number,
  min: number,
  max: number,
  unit: string,
  desc: string,
): string {
  return `<div class="setting-row">
    <div class="setting-copy"><div class="setting-title">${title}</div><div class="setting-desc">${desc}</div></div>
    <div class="setting-control">
      <span class="range-value" data-palette-value="${key}">${value}${unit}</span>
      <input class="range-input" type="range" min="${min}" max="${max}" step="1" value="${value}" data-palette-range="${key}" data-focus-key="palette-range-${key}" aria-label="${title}" />
    </div>
  </div>`;
}

function palettePanel(): string {
  const palette = state.settings.customPalette;
  const active = state.settings.theme === "custom";
  return `<div class="settings-section">
      <h3 class="settings-section-title">自定义配色与形状</h3>
      <p class="settings-section-desc">${
        active
          ? "当前使用「自定义」风格，下面的颜色与形状会实时生效。"
          : "仅在选择「自定义」风格时生效；修改任意一项会自动切换过去，浅色与深色分别设置。"
      }</p>
      <div class="settings-card">
        <div class="palette-grid">
          ${paletteColorField("浅色背景", "bgLight", palette.bgLight)}
          ${paletteColorField("浅色面板", "panelLight", palette.panelLight)}
          ${paletteColorField("浅色文字", "textLight", palette.textLight)}
          ${paletteColorField("深色背景", "bgDark", palette.bgDark)}
          ${paletteColorField("深色面板", "panelDark", palette.panelDark)}
          ${paletteColorField("深色文字", "textDark", palette.textDark)}
        </div>
        ${paletteRangeRow("圆角", "radius", palette.radius, 0, 30, "px", "同时作用于图标、卡片、面板与弹窗。")}
        ${paletteRangeRow("面板透明度", "panelOpacity", palette.panelOpacity, 30, 100, "%", "侧栏、卡片与设置面板的不透明程度。")}
        ${paletteRangeRow("面板模糊", "blur", palette.blur, 0, 48, "px", "自定义主题下由这里控制，替代外观页的模糊档位。")}
        ${paletteRangeRow("图标大小", "iconSize", palette.iconSize, 28, 64, "px", "启动台与列表中的图标尺寸。")}
      </div>
    </div>`;
}

function customThemeItem(theme: CustomTheme): string {
  const themeName = THEME_OPTIONS.find((item) => item.id === theme.theme)?.short ?? "自定义";
  const presetName = THEME_PRESETS.find((item) => item.id === theme.preset)?.name ?? "默认";
  const wallpaperName = WALLPAPERS.find((item) => item.id === theme.wallpaper)?.name ?? "无壁纸";
  const cornerName =
    theme.corners === "sharp" ? "直角" : theme.corners === "round" ? "大圆角" : "跟随主题";
  const accentColor =
    theme.accent === "custom"
      ? theme.customAccent
      : (ACCENTS.find((item) => item.id === theme.accent)?.color ?? "#1b62d6");
  return `<div class="custom-theme-item">
    <span class="custom-theme-swatch" style="background:${accentColor}"></span>
    <div class="custom-theme-copy">
      <div class="custom-theme-name">${escapeHtml(theme.name)}</div>
      <div class="custom-theme-meta">${themeName} · ${presetName} · ${wallpaperName} · ${cornerName}</div>
    </div>
    <button data-settings-action="custom-theme-apply" data-id="${escapeHtml(theme.id)}" data-focus-key="custom-theme-apply-${theme.id}">应用</button>
    <button class="is-danger" data-settings-action="custom-theme-delete" data-id="${escapeHtml(
      theme.id,
    )}" data-focus-key="custom-theme-delete-${theme.id}">删除</button>
  </div>`;
}

function customThemesPanel(): string {
  const themes = state.settings.customThemes ?? [];
  return `<div class="settings-section">
      <h3 class="settings-section-title">我的主题</h3>
      <p class="settings-section-desc">把当前的主题、配色、壁纸、圆角与模糊保存成方案，之后一键还原；最多保留 12 套。</p>
      <div class="settings-card">
        <div class="custom-theme-new">
          <input data-custom-theme-name maxlength="16" placeholder="主题名称，例如「夜间极光」" value="${escapeHtml(
            state.customThemeName,
          )}" aria-label="主题名称" data-focus-key="custom-theme-name" />
          <button data-settings-action="custom-theme-save" data-focus-key="custom-theme-save">保存当前外观</button>
        </div>
        ${
          themes.length === 0
            ? `<div class="custom-theme-empty">还没有保存的主题：先调好外观，再点「保存当前外观」。</div>`
            : themes.map(customThemeItem).join("")
        }
      </div>
    </div>`;
}

function themePanel(): string {
  const modes: { id: ColorMode; label: string }[] = [
    { id: "system", label: "跟随系统" },
    { id: "light", label: "浅色" },
    { id: "dark", label: "深色" },
  ];
  const settings = state.settings;
  return `<div class="settings-section">
      <h3 class="settings-section-title">界面风格</h3>
      <p class="settings-section-desc">决定布局、圆角与字体：Windows 原生、Miuix 柔和、macOS 通透、Mono 直角，或完全自定义。</p>
      <div class="theme-options">${THEME_OPTIONS.map(themeOption).join("")}</div>
    </div>
    <div class="settings-section">
      <h3 class="settings-section-title">主题配色</h3>
      <p class="settings-section-desc">主题决定窗口背景氛围，并同步推荐强调色；应用后仍可在下方单独调整。</p>
      <div class="preset-options">${THEME_PRESETS.map(themePresetOption).join("")}</div>
    </div>
    <div class="settings-section">
      <h3 class="settings-section-title">明暗与强调色</h3>
      <div class="settings-card">
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">明暗模式</div><div class="setting-desc">跟随系统时会自动响应 Windows 主题切换。</div></div>
          <div class="setting-control"><div class="chips">${modes
            .map(
              (mode) =>
                `<button class="chip${settings.colorMode === mode.id ? " is-active" : ""}" data-settings-action="mode" data-value="${mode.id}" data-focus-key="mode-${mode.id}">${mode.label}</button>`,
            )
            .join("")}</div></div>
        </div>
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">强调色</div><div class="setting-desc">用于选中态、快捷按钮与分类点缀；支持直接取色，前景色按亮度自动适配。</div></div>
          <div class="setting-control"><div class="swatches">${ACCENTS.map(
            (accent) =>
              `<button class="swatch${settings.accent === accent.id ? " is-selected" : ""}" style="--swatch-color:${
                accent.color
              }" data-settings-action="accent" data-value="${accent.id}" data-focus-key="accent-${accent.id}" title="${accent.name}" aria-label="${accent.name}" aria-pressed="${
                settings.accent === accent.id
              }">${icon("check")}</button>`,
          ).join("")}<label class="accent-picker${
            settings.accent === "custom" ? " is-selected" : ""
          }" title="自定义强调色" data-focus-key="accent-custom"><input type="color" data-custom-accent value="${
            HEX_COLOR.test(settings.customAccent) ? settings.customAccent : "#1b62d6"
          }" aria-label="自定义强调色" /></label></div></div>
        </div>
      </div>
    </div>
    ${palettePanel()}`;
}

function appearancePanel(): string {
  return `${themePanel()}${displayPanel()}${customThemesPanel()}`;
}

function displayPanel(): string {
  const densities: { id: Density; label: string }[] = [
    { id: "cozy", label: "舒适" },
    { id: "compact", label: "紧凑" },
  ];
  const corners: { id: CornerStyle; label: string }[] = [
    { id: "soft", label: "跟随主题" },
    { id: "sharp", label: "直角" },
    { id: "round", label: "大圆角" },
  ];
  const blurs: { id: BlurLevel; label: string }[] = [
    { id: "off", label: "关闭" },
    { id: "standard", label: "标准" },
    { id: "strong", label: "加强" },
  ];
  return `<div class="settings-section">
      <h3 class="settings-section-title">显示细节</h3>
      <p class="settings-section-desc">控制密度、圆角、模糊与能耗；「自定义」风格下，圆角与模糊由上方自定义配色接管。</p>
      <div class="settings-card">
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">信息密度</div><div class="setting-desc">紧凑模式会缩小图标与间距，单屏显示更多应用。</div></div>
          <div class="setting-control"><div class="chips">${densities
            .map(
              (density) =>
                `<button class="chip${state.settings.density === density.id ? " is-active" : ""}" data-settings-action="density" data-value="${density.id}" data-focus-key="density-${density.id}">${density.label}</button>`,
            )
            .join("")}</div></div>
        </div>
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">圆角</div><div class="setting-desc">跟随主题使用各风格默认形状；直角更利落，大圆角更柔和，对全部面板生效。</div></div>
          <div class="setting-control"><div class="chips">${corners
            .map(
              (corner) =>
                `<button class="chip${state.settings.corners === corner.id ? " is-active" : ""}" data-settings-action="corners" data-value="${corner.id}" data-focus-key="corners-${corner.id}">${corner.label}</button>`,
            )
            .join("")}</div></div>
        </div>
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">面板模糊</div><div class="setting-desc">侧栏、设置与浮层的背景模糊强度；关闭后最省 GPU，加强后壁纸更通透。</div></div>
          <div class="setting-control"><div class="chips">${blurs
            .map(
              (blur) =>
                `<button class="chip${state.settings.blur === blur.id ? " is-active" : ""}" data-settings-action="blur" data-value="${blur.id}" data-focus-key="blur-${blur.id}">${blur.label}</button>`,
            )
            .join("")}</div></div>
        </div>
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">低功耗模式</div><div class="setting-desc">关闭背景模糊、阴影与过渡动画，降低 GPU 与电量占用；空闲时不运行任何轮询任务。</div></div>
          <div class="setting-control"><button class="switch" role="switch" aria-checked="${
            state.settings.lowPower
          }" data-settings-action="toggle" data-key="lowPower" data-focus-key="toggle-lowPower" aria-label="低功耗模式"></button></div>
        </div>
      </div>
      <p class="settings-section-desc" style="margin-top:10px;padding-left:4px">图标按需提取并缓存，窗口隐藏时不会后台刷新；空闲时不运行任何轮询任务。</p>
    </div>`;
}

function categoriesPanel(): string {
  const counts = categoryCounts();
  const rows = state.settings.categories
    .map((category, index) => {
      const builtin = category.builtin !== false;
      const color = categoryColor(category.id, state.settings.categories);
      const editing = state.editingCategoryId === category.id;
      const pending = state.pendingCategoryDelete === category.id;
      const nameHtml = editing
        ? `<input class="cat-name-input" data-cat-rename-input data-category-id="${escapeHtml(
            category.id,
          )}" data-focus-key="rename-${category.id}" maxlength="16" value="${escapeHtml(
            state.renameDraft,
          )}" aria-label="分类名称" />`
        : `<span class="cat-name">${escapeHtml(category.name)}</span>`;
      const actions = editing
        ? `<button class="cat-action" data-settings-action="category-rename-save" data-category-id="${escapeHtml(
            category.id,
          )}" title="保存">${icon("check")}</button>
           <button class="cat-action" data-settings-action="category-rename-cancel" title="取消">${icon("close")}</button>`
        : `<button class="cat-action" data-settings-action="category-up" data-category-id="${escapeHtml(
            category.id,
          )}" data-focus-key="cat-up-${escapeHtml(category.id)}" title="上移" ${
            index === 0 ? "disabled" : ""
          }>${icon("arrow-up")}</button>
           <button class="cat-action" data-settings-action="category-down" data-category-id="${escapeHtml(
             category.id,
           )}" data-focus-key="cat-down-${escapeHtml(category.id)}" title="下移" ${
             index === state.settings.categories.length - 1 ? "disabled" : ""
           }>${icon("arrow-down")}</button>
           <button class="cat-action" data-settings-action="category-rename" data-category-id="${escapeHtml(
             category.id,
           )}" data-focus-key="cat-rename-${escapeHtml(category.id)}" title="重命名">${icon(
             "edit",
           )}</button>
           ${
             builtin
               ? ""
               : `<button class="cat-action is-danger" data-settings-action="category-delete" data-category-id="${escapeHtml(
                   category.id,
                 )}" data-focus-key="cat-delete-${escapeHtml(
                   category.id,
                 )}" title="${pending ? "再次点击确认删除" : "删除分类"}">${
                   pending ? icon("check") : icon("trash")
                 }</button>`
           }`;
      return `<div class="cat-row">
        <span class="cat-dot" style="--cat-color:${color}"></span>
        ${nameHtml}
        <span class="cat-count">${counts.get(category.id) ?? 0}</span>
        <div class="cat-actions">${actions}</div>
      </div>`;
    })
    .join("");

  return `<div class="settings-section">
      <h3 class="settings-section-title">应用分类</h3>
      <div class="settings-card"><div class="cat-list">${rows}</div></div>
      <div class="cat-add">
        <input class="text-input" id="new-category-name" data-new-category-input maxlength="16" placeholder="新分类名称…" value="${escapeHtml(
          state.newCategoryDraft,
        )}" aria-label="新分类名称" />
        <button class="primary-btn" data-settings-action="category-add">添加分类</button>
      </div>
    </div>
    <div class="settings-section">
      <h3 class="settings-section-title">使用方式</h3>
      <div class="settings-card">
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">拖拽归类</div><div class="setting-desc">把任意应用拖到左侧分类即可；右键应用也可以选择「移动到分类」。内置分类可重命名和排序，自定义分类可删除。</div></div>
        </div>
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">恢复默认分类</div><div class="setting-desc">恢复内置分类的名称与顺序，并移除自定义分类；应用的自动分类不受影响。</div></div>
          <div class="setting-control"><button class="ghost-btn" data-settings-action="categories-reset">恢复默认</button></div>
        </div>
      </div>
    </div>`;
}

function scanPanel(): string {
  const hiddenApps = state.settings.hidden
    .map((id) => appMap().get(id))
    .filter((app): app is AppEntry => Boolean(app));
  const sourceCounts = new Map<AppEntry["source"], number>();
  for (const app of state.apps) {
    sourceCounts.set(app.source, (sourceCounts.get(app.source) ?? 0) + 1);
  }
  const sourceRows = (Object.keys(SOURCE_LABELS) as AppEntry["source"][])
    .filter((key) => (sourceCounts.get(key) ?? 0) > 0)
    .map(
      (key) =>
        `<div class="scan-source-row"><span>${SOURCE_LABELS[key]}</span><span>${sourceCounts.get(
          key,
        )}</span></div>`,
    )
    .join("");
  const hiddenHtml =
    hiddenApps.length > 0
      ? `<div class="settings-section">
          <h3 class="settings-section-title">已隐藏的应用 · ${hiddenApps.length}</h3>
          <div class="settings-card"><div class="cat-list">${hiddenApps
            .map(
              (app) => `<div class="cat-row hidden-row">
                <span class="cat-dot" style="--cat-color:${categoryColor(
                  effectiveCategory(app),
                  state.settings.categories,
                )}"></span>
                <span class="cat-name">${escapeHtml(app.name)}</span>
                <button class="ghost-btn" data-settings-action="restore-hidden" data-app-id="${escapeHtml(
                  app.id,
                )}">恢复</button>
              </div>`,
            )
            .join("")}</div></div>
        </div>`
      : "";

  return `<div class="settings-section">
      <h3 class="settings-section-title">扫描范围</h3>
      <p class="settings-section-desc">决定收录哪些来源；切换开关后会自动重新扫描。</p>
      <div class="settings-card">
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">Microsoft Store 应用</div><div class="setting-desc">读取已注册的 UWP / Microsoft Store 应用。关闭后会跳过该来源。</div></div>
          <div class="setting-control"><button class="switch" role="switch" aria-checked="${
            state.settings.scanUwp
          }" data-settings-action="toggle" data-key="scanUwp" data-focus-key="toggle-scanUwp" aria-label="扫描 Microsoft Store 应用"></button></div>
        </div>
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">系统内置应用</div><div class="setting-desc">包含计算器、设置等系统 UWP 应用；关闭时只显示用户安装的应用。</div></div>
          <div class="setting-control"><button class="switch" role="switch" aria-checked="${
            state.settings.includeSystemApps
          }" data-settings-action="toggle" data-key="includeSystemApps" data-focus-key="toggle-includeSystemApps" aria-label="显示系统内置应用"></button></div>
        </div>
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">安装目录补充扫描</div><div class="setting-desc">额外扫描 Program Files 与 LocalAppData\Programs，找回没有快捷方式和注册表记录的绿色软件；只收录带版本信息的主程序，首次扫描会稍慢。</div></div>
          <div class="setting-control"><button class="switch" role="switch" aria-checked="${
            state.settings.scanInstallDirs
          }" data-settings-action="toggle" data-key="scanInstallDirs" data-focus-key="toggle-scanInstallDirs" aria-label="安装目录补充扫描"></button></div>
        </div>
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">自动刷新索引</div><div class="setting-desc">每次打开时检查缓存年龄；超过间隔就在后台重新扫描，不常驻后台。</div></div>
          <div class="setting-control"><div class="chips">${REFRESH_OPTIONS.map(
            (option) =>
              `<button class="chip${
                state.settings.autoRefreshHours === option.value ? " is-active" : ""
              }" data-settings-action="refresh" data-value="${option.value}" data-focus-key="refresh-${option.value}">${option.label}</button>`,
          ).join("")}</div></div>
        </div>
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">应用索引</div><div class="setting-desc">已收录 ${visibleApps().length} 个应用 · <span data-settings-scan-status>上次扫描 ${relativeTime(
            state.scannedAt,
          )}</span></div></div>
          <div class="setting-control"><button class="ghost-btn" data-settings-action="rescan" ${
            state.scanning ? "disabled" : ""
          }>${icon("refresh")}立即扫描</button></div>
        </div>
      </div>
      <p class="setting-desc" style="margin-top:8px;padding-left:4px">扫描读取开始菜单快捷方式、卸载注册表键值与 Store 应用清单；开启补充扫描时还会读取 Program Files 下 exe 的版本资源。不读取文件内容，也不发起网络请求。</p>
    </div>
    <div class="settings-section">
      <h3 class="settings-section-title">扫描来源</h3>
      <p class="settings-section-desc">共 ${state.apps.length} 个应用。开始菜单索引与任务栏搜索同源（shell:AppsFolder）；若某个应用缺失，请先在 Windows 开始菜单确认它是否可见，再回到这里重新扫描。</p>
      <div class="settings-card">
        <div class="scan-source-list">${
          sourceRows || `<div class="scan-source-row"><span>尚未扫描</span><span>0</span></div>`
        }</div>
      </div>
    </div>
    ${hiddenHtml}
    <div class="settings-section">
      <h3 class="settings-section-title">本地缓存</h3>
      <div class="settings-card">
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">图标与扫描缓存</div><div class="setting-desc">删除本地图标缓存，下次显示时按需重新提取；不会删除应用分类与偏好。</div></div>
          <div class="setting-control"><button class="ghost-btn" data-settings-action="clear-cache">清除缓存</button></div>
        </div>
      </div>
    </div>`;
}

/* ── overview ─────────────────────────────────────────────────── */

async function loadOverview(force = false): Promise<void> {
  if (state.overviewLoading) return;
  if (!force && state.overviewLoaded && state.overviewAt && Date.now() - state.overviewAt < 30_000) {
    return;
  }
  state.overviewLoading = true;
  state.overviewError = null;
  schedulePanelRefresh();
  const errors: string[] = [];
  const tasks: Promise<void>[] = [];
  if (moduleReady("performance") && (force || !state.perfSystem)) {
    tasks.push(
      api
        .performanceSystemInfo()
        .then((info) => {
          state.perfSystem = info;
          state.perfSystemAt = Date.now();
          state.perfSystemError = null;
        })
        .catch((error) => {
          state.perfSystemError = String(error);
          errors.push(`系统体检：${String(error)}`);
        }),
    );
  }
  if (moduleReady("memory")) {
    tasks.push(
      api
        .memoryStatus()
        .then((status) => {
          setMemoryStatus(status);
          state.memoryError = null;
        })
        .catch((error) => {
          state.memoryError = String(error);
          errors.push(`内存状态：${String(error)}`);
        }),
    );
  }
  if (moduleReady("background")) {
    if (force || state.startupItems.length === 0) {
      tasks.push(
        api
          .listStartup(false)
          .then((scan) => {
            state.startupItems = scan.items;
            state.startupAdvancedOk = scan.advancedOk;
            state.startupError = null;
          })
          .catch((error) => {
            state.startupError = String(error);
            errors.push(`启动项：${String(error)}`);
          }),
      );
    }
    if (force || state.processes.length === 0) {
      tasks.push(
        api
          .listProcesses()
          .then((items) => {
            state.processes = items;
            state.processesError = null;
          })
          .catch((error) => {
            state.processesError = String(error);
            errors.push(`进程：${String(error)}`);
          }),
      );
    }
  }
  if (moduleReady("cleanup") && (force || state.cleanupHistory === null)) {
    tasks.push(
      api
        .cleanupHistory()
        .then((history) => {
          state.cleanupHistory = history;
          state.cleanupHistoryError = null;
        })
        .catch((error) => {
          state.cleanupHistoryError = String(error);
          errors.push(`卸载记录：${String(error)}`);
        }),
    );
  }
  await Promise.all(tasks);
  state.overviewError = errors.length > 0 ? errors.join("；") : null;
  state.overviewAt = Date.now();
  state.overviewLoaded = true;
  state.overviewLoading = false;
  schedulePanelRefresh();
}

function overviewCard(title: string, glyph: string, body: string, action = ""): string {
  return `<section class="overview-card">
    <div class="overview-card-head">
      <div class="overview-card-title">${icon(glyph)}<span>${escapeHtml(title)}</span></div>
      ${action}
    </div>
    ${body}
  </section>`;
}

function overviewLauncherCard(): string {
  const visible = visibleApps();
  const pinned = pinnedApps().length;
  const recent = recentApps();
  const scanText = state.scanning
    ? "正在扫描本机应用"
    : state.scannedAt
      ? `上次扫描 ${relativeTime(state.scannedAt)}`
      : "尚未扫描";
  return overviewCard(
    "应用启动台",
    "grid",
    `<div class="overview-stat-row">
      <div class="overview-stat"><strong>${visible.length}</strong><span>个应用</span></div>
      <div class="overview-stat"><strong>${pinned}</strong><span>常用固定</span></div>
      <div class="overview-stat"><strong>${recent.length}</strong><span>最近使用</span></div>
    </div>
    <p class="overview-note">${escapeHtml(scanText)}${
      visible.length > 0
        ? ` · 已归入 ${new Set(visible.map((app) => effectiveCategory(app))).size} 个分类`
        : ""
    }</p>
    <div class="overview-card-foot">
      <button class="ghost-btn" data-surface="launcher">${icon("grid")}打开启动台</button>
      <button class="ghost-btn" data-settings-action="rescan"${state.scanning ? " disabled" : ""}>${icon(
        "refresh",
      )}重新扫描</button>
    </div>`,
    `<span class="overview-badge">${state.settings.autoRefreshHours === 0 ? "手动刷新" : `每 ${state.settings.autoRefreshHours} 小时刷新`}</span>`,
  );
}

function overviewHealthCard(): string {
  const info = state.perfSystem;
  if (!info) {
    if (state.perfSystemError) {
      return overviewCard(
        "系统体检",
        "monitor",
        `<div class="overview-error">${icon("info")}<span>${escapeHtml(state.perfSystemError)}</span></div>
        <div class="overview-card-foot"><button class="ghost-btn" data-settings-action="overview-refresh">${icon("refresh")}重试</button></div>`,
        `<button class="overview-link" data-surface="performance">打开体检 →</button>`,
      );
    }
    return overviewCard(
      "系统体检",
      "monitor",
      `<div class="overview-loading"><span class="inline-spinner"></span><span>正在读取系统状态…</span></div>`,
      `<button class="overview-link" data-surface="performance">打开体检 →</button>`,
    );
  }
  const score = Math.min(100, Math.max(0, Math.round(info.score)));
  const tone = score >= 90 ? "is-good" : score >= 65 ? "" : "is-bad";
  const topIssues = info.issues.filter((issue) => issue.severity !== "ok").slice(0, 2);
  const issueHtml =
    topIssues.length > 0
      ? topIssues
          .map(
            (issue) =>
              `<div class="overview-issue is-${escapeHtml(issue.severity)}"><span></span>${escapeHtml(
                issue.title,
              )}</div>`,
          )
          .join("")
      : `<div class="overview-ok">${icon("check")}各项状态正常</div>`;
  const memoryPercent = info.memory.totalBytes
    ? Math.round((info.memory.usedBytes / info.memory.totalBytes) * 100)
    : 0;
  return overviewCard(
    "系统体检",
    "monitor",
    `<div class="overview-health-main">
      <div class="overview-score${tone}" style="--score:${score}%"><strong>${score}</strong><span>分</span></div>
      <div class="overview-health-copy">
        <strong>${escapeHtml(info.scoreLabel)}</strong>
        <span>CPU ${Math.round(info.cpu.usagePercent)}% · 内存 ${memoryPercent}% · 自启动 ${info.startupEnabled}/${info.startupTotal}</span>
      </div>
    </div>
    <div class="overview-issues">${issueHtml}</div>
    <div class="overview-card-foot">
      <button class="ghost-btn" data-surface="performance">${icon("monitor")}查看完整体检</button>
    </div>`,
    state.overviewLoading ? '<span class="overview-badge">刷新中</span>' : "",
  );
}

function overviewMemoryCard(): string {
  const status = state.memoryStatus;
  if (!status) {
    return overviewCard(
      "内存状态",
      "cpu",
      state.memoryError
        ? `<div class="overview-error">${icon("info")}<span>${escapeHtml(state.memoryError)}</span></div>`
        : `<div class="overview-loading"><span class="inline-spinner"></span><span>正在读取内存状态…</span></div>`,
      `<button class="overview-link" data-surface="memory">打开内存管理 →</button>`,
    );
  }
  const used = Math.min(100, Math.max(0, Math.round(status.systemUsedPercent)));
  const pressure = memoryPressureLabel(status.pressureLevel);
  const tone =
    status.pressureLevel === "critical"
      ? "is-bad"
      : status.pressureLevel === "strained"
        ? "is-warn"
        : status.pressureLevel === "balanced"
          ? ""
          : "is-good";
  return overviewCard(
    "内存状态",
    "cpu",
    `<div class="overview-meter-head"><strong>${used}%</strong><span class="overview-pressure ${tone}">压力${escapeHtml(
      pressure,
    )} · 指数 ${status.pressureScore}</span></div>
    <div class="overview-meter"><span style="width:${used}%"></span></div>
    <div class="overview-meta-grid">
      <div><span>可用</span><strong>${formatBytes(status.systemAvailBytes)}</strong></div>
      <div><span>总计</span><strong>${formatBytes(status.systemTotalBytes)}</strong></div>
      <div><span>今日释放</span><strong>${formatBytes(status.todayReleasedBytes)}</strong></div>
    </div>
    <div class="overview-card-foot">
      <button class="ghost-btn" data-surface="memory">${icon("cpu")}打开内存管理</button>
    </div>`,
    `<span class="overview-badge">${status.mode === "auto" ? "自动" : status.mode === "custom" ? "自定义" : "手动"}${
      status.fullscreenPaused ? " · 全屏暂停" : ""
    }</span>`,
  );
}

function overviewBackgroundCard(): string {
  const items = state.startupItems;
  const enabled = items.filter((item) => item.enabled).length;
  const suggested = items.filter(
    (item) => item.enabled && item.editable && item.recommendation === "disable",
  ).length;
  const processGroups = buildProcessGroups(state.processes);
  const groups = processGroups.length;
  const topCpu = [...processGroups]
    .filter((group) => group.cpuPercent > 0)
    .sort((a, b) => b.cpuPercent - a.cpuPercent || b.memoryBytes - a.memoryBytes)[0];
  const loading = (state.startupLoading || state.processesLoading) && items.length === 0 && state.processes.length === 0;
  const body = loading
    ? `<div class="overview-loading"><span class="inline-spinner"></span><span>正在读取启动项与进程…</span></div>`
    : state.startupError && state.processesError
      ? `<div class="overview-error">${icon("info")}<span>${escapeHtml(state.startupError)}</span></div>`
      : `<div class="overview-stat-row">
          <div class="overview-stat"><strong>${enabled}<small>/${items.length}</small></strong><span>已启用自启动</span></div>
          <div class="overview-stat"><strong>${suggested}</strong><span>建议关闭</span></div>
          <div class="overview-stat"><strong>${groups}</strong><span>运行进程组</span></div>
        </div>
        <p class="overview-note">${
          topCpu
            ? `当前 CPU 最高：${escapeHtml(topCpu.title)} ${topCpu.cpuPercent}% · 内存 ${formatMemory(
                topCpu.memoryBytes,
              )}${suggested > 0 ? ` · ${suggested} 个启动项建议关闭` : ""}`
            : suggested > 0
              ? `有 ${suggested} 个可编辑启动项标记为建议关闭，可到后台管理一键处理。`
              : "启动项与进程状态正常，可按需到后台管理调整。"
        }</p>`;
  return overviewCard(
    "启动与后台",
    "shield",
    `${body}
    <div class="overview-card-foot">
      <button class="ghost-btn" data-surface="background">${icon("shield")}打开后台管理</button>
    </div>`,
    state.overviewLoading ? '<span class="overview-badge">刷新中</span>' : "",
  );
}

function overviewCleanupCard(): string {
  const history = state.cleanupHistory ?? [];
  const last = history[0];
  const cleanCount = history.filter((record) => record.ok).length;
  const freed = history.reduce((sum, record) => sum + (record.ok ? record.freedBytes : 0), 0);
  return overviewCard(
    "应用管理",
    "trash",
    `<div class="overview-stat-row">
      <div class="overview-stat"><strong>${history.length}</strong><span>卸载记录</span></div>
      <div class="overview-stat"><strong>${cleanCount}</strong><span>成功卸载</span></div>
      <div class="overview-stat"><strong>${formatBytes(freed)}</strong><span>累计清理</span></div>
    </div>
    <p class="overview-note">${
      last
        ? `最近：${escapeHtml(last.appName)} · ${relativeTime(last.at)}${last.ok ? "" : " · 未完成"}`
        : "管理已安装应用、残留清理、注册表残留与失效快捷方式。"
    }</p>
    <div class="overview-card-foot">
      <button class="ghost-btn" data-surface="cleanup">${icon("trash")}打开应用管理</button>
    </div>`,
    `<span class="overview-badge">v${escapeHtml(moduleStatus("cleanup")?.version ?? "")}</span>`,
  );
}

function overviewOptimizeCard(): string {
  return overviewCard(
    "系统优化",
    "zap",
    `<div class="overview-feature-list">
      <span>${icon("shield")}51 项可撤销系统策略</span>
      <span>${icon("trash")}36 处垃圾清理与复扫</span>
      <span>${icon("globe")}公共 DNS 测速、切换校验与网络诊断</span>
      <span>${icon("power")}电源计划与深层内存清理</span>
    </div>
    <div class="overview-card-foot">
      <button class="ghost-btn" data-surface="optimize">${icon("zap")}打开系统优化</button>
    </div>`,
    `<span class="overview-badge">v${escapeHtml(moduleStatus("optimize")?.version ?? "")}</span>`,
  );
}

function overviewPanel(): string {
  const installed = state.modules.filter((module) => module.installed).map((module) => module.id);
  const missing = state.modules.filter((module) => !module.installed);
  const recent = recentApps().slice(0, 6);
  const hasAnyModule = installed.some((id) => id !== "boot");
  const moduleCards: string[] = [];
  if (installed.includes("performance")) moduleCards.push(overviewHealthCard());
  if (installed.includes("memory")) moduleCards.push(overviewMemoryCard());
  if (installed.includes("background")) moduleCards.push(overviewBackgroundCard());
  if (installed.includes("cleanup")) moduleCards.push(overviewCleanupCard());
  if (installed.includes("optimize")) moduleCards.push(overviewOptimizeCard());
  const recentHtml =
    recent.length > 0
      ? `<div class="overview-recent-grid">${recent
          .map(
            (app) =>
              `<button class="overview-recent-item" data-app-id="${escapeHtml(app.id)}" title="启动 ${escapeHtml(
                app.name,
              )}">
                <span class="overview-recent-icon"${iconHostAttr(app)}>${renderIconMarkup(app)}</span>
                <span class="overview-recent-name">${escapeHtml(app.name)}</span>
              </button>`,
          )
          .join("")}</div>`
      : `<div class="overview-empty-note">${icon("clock")}<span>启动过的应用会出现在这里，方便快速再次打开。</span></div>`;
  const bootLink = installed.includes("boot")
    ? `<button class="ghost-btn" data-settings-action="overview-settings" data-value="boot">${icon(
        "power",
      )}快捷键与托盘</button>`
    : "";
  return `<div class="overview-panel">
    <section class="overview-hero">
      <div class="overview-hero-copy">
        <span class="overview-eyebrow">${icon("sparkle")}启点总览</span>
        <h2>把常用应用与系统状态放在一个页面</h2>
        <p>已索引 ${visibleApps().length} 个应用 · ${
          state.overviewAt ? `状态更新于 ${relativeTime(state.overviewAt)}` : "状态按需读取"
        } · 所有数据只保存在本机</p>
      </div>
      <div class="overview-hero-actions">
        <button class="primary-btn" data-settings-action="overview-command">${icon("sparkle")}命令中心 <kbd>Ctrl K</kbd></button>
        <button class="ghost-btn" data-settings-action="overview-refresh"${
          state.overviewLoading ? " disabled" : ""
        }>${state.overviewLoading ? '<span class="inline-spinner"></span>' : icon("refresh")}刷新</button>
      </div>
    </section>
    ${
      state.overviewError
        ? `<div class="overview-error overview-error-banner">${icon("info")}<span>部分状态读取失败：${escapeHtml(
            state.overviewError,
          )}</span></div>`
        : ""
    }
    <div class="overview-grid">
      ${overviewLauncherCard()}
      ${moduleCards.join("")}
    </div>
    ${
      !hasAnyModule && state.modulesLoaded
        ? `<section class="overview-card overview-extend-card">
            <div class="overview-card-title">${icon("box")}<span>扩展工具箱</span></div>
            <p class="overview-note">系统体检、系统优化、内存管理、后台管理与应用管理均为内置插件，安装后出现在顶部标签；不联网下载、不常驻后台。</p>
            <div class="overview-module-chips">${missing
              .map((module) => `<span class="overview-module-chip">${escapeHtml(module.name)}</span>`)
              .join("")}</div>
            <div class="overview-card-foot">
              <button class="primary-btn" data-settings-action="overview-settings" data-value="plugins">前往插件安装</button>
            </div>
          </section>`
        : ""
    }
    <section class="overview-card overview-recent-card">
      <div class="overview-card-head">
        <div class="overview-card-title">${icon("clock")}<span>最近使用</span></div>
        <button class="overview-link" data-settings-action="overview-recent">查看全部 →</button>
      </div>
      ${recentHtml}
    </section>
    <div class="overview-shortcuts">
      <button class="ghost-btn" data-settings-action="overview-settings" data-value="appearance">${icon(
        "settings",
      )}设置</button>
      <button class="ghost-btn" data-settings-action="overview-settings" data-value="about">${icon(
        "info",
      )}更新与备份</button>
      ${bootLink}
      ${
        missing.length > 0 && hasAnyModule
          ? `<button class="ghost-btn" data-settings-action="overview-settings" data-value="plugins">${icon(
              "box",
            )}管理插件${missing.length > 0 ? `（${missing.length} 个可安装）` : ""}</button>`
          : ""
      }
    </div>
  </div>`;
}

const STARTUP_SOURCE_LABELS: Record<StartupSource, string> = {
  registry: "注册表 Run",
  runOnce: "注册表 RunOnce",
  policy: "组策略 Run",
  startupFolder: "启动文件夹",
  scheduledTask: "计划任务",
  service: "自动服务",
};

const STARTUP_SOURCE_ICONS: Record<StartupSource, string> = {
  registry: "power",
  runOnce: "refresh",
  policy: "shield",
  startupFolder: "folder",
  scheduledTask: "clock",
  service: "settings",
};

function startupSourceLabel(source: StartupSource): string {
  return STARTUP_SOURCE_LABELS[source] ?? "启动项";
}

const STARTUP_CATEGORY_LABELS: Record<StartupCategory, string> = {
  security: "安全防护",
  input: "输入法",
  driver: "驱动与硬件",
  chat: "社交通讯",
  sync: "云同步",
  gaming: "游戏平台",
  updater: "更新器",
  remote: "远程控制",
  media: "影音娱乐",
  office: "办公文档",
  dev: "开发工具",
  system: "系统组件",
  other: "其他",
};

function startupCategoryLabel(category?: StartupCategory | null): string {
  if (!category) return "其他";
  return STARTUP_CATEGORY_LABELS[category] ?? "其他";
}

function startupImpact(item: StartupItem): string {
  if (item.source === "scheduledTask") {
    return "登录或开机时由任务计划程序触发；可直接在启点启用 / 禁用（需管理员权限），关闭不会删除任务。";
  }
  if (item.source === "service") {
    return "Windows 自动启动服务；可在启点禁用 / 恢复自动启动（需要管理员权限），禁用不会停止当前运行中的服务进程，也不会卸载服务。";
  }
  if (item.source === "runOnce") {
    return "一次性启动项，下次登录执行一次后会自动移除；启点只读展示。";
  }
  if (item.source === "policy") {
    return "由组策略或管理软件写入的启动项；启点只读展示。";
  }
  if (item.editable) {
    return "登录 Windows 后自动运行。关闭只取消自启动，不会卸载应用，之后仍可从启点打开。";
  }
  return "系统级启动项，所有用户共用。修改需要管理员权限，请在任务管理器或 Windows 设置中调整。";
}

function startupRow(item: StartupItem): string {
  const busy = state.startupBusyId === item.id;
  const scope = item.scope === "user" ? "当前用户" : "所有用户";
  const readOnly = !item.editable;
  // 所有用户共用的启动项要写 HKLM，普通权限下先提示需要管理员，而不是让用户点了才报错。
  const needsAdmin = item.editable && item.scope !== "user" && state.elevated === false;
  const locked = readOnly || needsAdmin;
  const lockLabel = readOnly
    ? item.source === "registry" || item.source === "startupFolder"
      ? "系统级"
      : "只读"
    : "需要管理员";
  const publisher = item.publisher?.trim();
  const runningNote =
    item.source === "service" && item.running !== null && item.running !== undefined
      ? ` · 服务${item.running ? "运行中" : "已停止"}`
      : "";
  const reason = item.reason?.trim() || startupImpact(item);
  const toggleLabel = item.editable
    ? `${item.name} 的自启动，当前${item.enabled ? "已启用" : "已禁用"}，点击${
        item.enabled ? "禁用" : "启用"
      }`
    : `${item.name}，只读启动项，不可修改`;
  return `<div class="startup-row${item.enabled ? "" : " is-off"}">
    <div class="startup-symbol">${icon(STARTUP_SOURCE_ICONS[item.source] ?? "power")}</div>
    <div class="startup-copy">
      <div class="startup-head">
        <span class="startup-name">${escapeHtml(item.name)}</span>
        <span class="startup-source">${scope} · ${startupSourceLabel(item.source)}${
          publisher ? ` · ${escapeHtml(publisher)}` : ""
        }</span>
        <span class="startup-tag is-category">${escapeHtml(startupCategoryLabel(item.category))}</span>
        ${item.recommendation === "disable" && item.enabled ? `<span class="startup-tag is-disable">建议关闭</span>` : ""}
        ${item.recommendation === "keep" ? `<span class="startup-tag is-keep">建议保留</span>` : ""}
        ${item.impact === "high" && item.enabled ? `<span class="startup-tag is-high">高影响</span>` : ""}
        ${locked ? `<span class="startup-lock">${icon("shield")}${lockLabel}</span>` : ""}
      </div>
      <div class="startup-command" title="${escapeHtml(item.command)}">${escapeHtml(item.command)}</div>
      <div class="startup-impact">${escapeHtml(reason)}${runningNote}</div>
    </div>
    <button class="switch" role="switch" aria-checked="${item.enabled}" aria-label="${escapeHtml(
      toggleLabel,
    )}" data-settings-action="startup-toggle" data-id="${escapeHtml(
      item.id,
    )}" data-focus-key="startup-${escapeHtml(item.id)}"${
      locked || busy ? " disabled" : ""
    }${
      locked
        ? ` title="${readOnly ? "只读项，请在 Windows 中修改" : "需要管理员权限，请以管理员身份重新打开启点"}"`
        : ""
    }></button>
  </div>`;
}

function processRow(item: ProcessItem): string {
  const info = describeProcess(item);
  const pending = state.pendingPidKill === item.pid;
  const detail =
    item.description && item.description !== info.title
      ? `${item.description}${item.company ? ` · ${item.company}` : ""}`
      : "同一应用的进程实例；结束它只影响这一份运行。";
  return `<div class="process-row${item.protected ? " is-protected" : ""}">
    <div class="process-row-main">
      <span class="process-row-name">${escapeHtml(item.name)}.exe</span>
      <span class="process-row-pid">PID ${item.pid}</span>
      <span class="process-row-cpu${(item.cpuPercent ?? 0) >= 20 ? " is-hot" : ""}">CPU ${item.cpuPercent ?? 0}%</span>
      <span class="process-row-memory">${formatMemory(item.memoryBytes)}</span>
      ${
        item.protected
          ? `<span class="process-lock-small">${icon("shield")}已保护</span>`
          : `<button class="mini-danger${pending ? " is-confirming" : ""}" data-settings-action="kill-process" data-pid="${
              item.pid
            }" data-focus-key="kill-pid-${item.pid}"${state.killing ? " disabled" : ""}>${
              pending ? "确认" : "结束"
            }</button>`
      }
    </div>
    <p class="process-row-explain">${escapeHtml(detail)}</p>
  </div>`;
}

function processGroupCard(group: ProcessGroup): string {
  const expanded = state.expandedGroups.has(group.key);
  const pending = state.pendingGroupKill === group.key;
  const locked = group.protectedGroup || group.level === "system";
  return `<article class="process-card risk-${group.level}">
    <div class="process-head">
      <div class="process-avatar">${icon("cpu")}</div>
      <div class="process-copy">
        <div class="process-title-row">
          <span class="process-title">${escapeHtml(group.title)}</span>
          <span class="risk-badge risk-${group.level}">${riskLabel(group.level)}</span>
          <span class="startup-tag is-category">${escapeHtml(group.categoryLabel)}</span>
        </div>
        <div class="process-meta">${group.items.length} 个进程 · ${formatMemory(
          group.memoryBytes,
        )} · <span class="process-group-cpu${group.cpuPercent >= 20 ? " is-hot" : ""}">CPU ${
          group.cpuPercent
        }%</span>${
          group.publisher && group.publisher !== group.title
            ? ` · ${escapeHtml(group.publisher)}`
            : ""
        }</div>
        <p class="process-explain">${escapeHtml(group.explain)}</p>
        <button class="process-expand" data-settings-action="toggle-process-group" data-group="${escapeHtml(
          group.key,
        )}" data-focus-key="expand-${escapeHtml(group.key)}">
          ${icon("chevron-down", expanded ? "is-open" : "")}${expanded ? "收起进程" : "查看每个进程"}
        </button>
      </div>
      <div class="process-actions">
        ${
          locked
            ? `<span class="process-lock">${icon("shield")}已保护</span>`
            : `<button class="mini-danger${pending ? " is-confirming" : ""}" data-settings-action="kill-group" data-group="${escapeHtml(
                group.key,
              )}" data-focus-key="kill-group-${escapeHtml(group.key)}"${
                state.killing ? " disabled" : ""
              }>${pending ? "确认结束" : "结束应用"}</button>`
        }
      </div>
    </div>
    ${expanded ? `<div class="process-children">${group.items.map(processRow).join("")}</div>` : ""}
  </article>`;
}

function backgroundState(message: string, error = false): string {
  return `<div class="background-state${error ? " is-error" : ""}">${
    error ? icon("info") : '<span class="inline-spinner"></span>'
  }<div><p>${escapeHtml(message)}</p>${
    error
      ? `<button class="ghost-btn" data-settings-action="background-refresh">重新读取</button>`
      : ""
  }</div></div>`;
}

const STARTUP_IMPACT_WEIGHT: Record<string, number> = { high: 3, medium: 2, low: 1 };
const STARTUP_SOURCE_ORDER: Record<string, number> = {
  registry: 0,
  runOnce: 1,
  policy: 2,
  startupFolder: 3,
  scheduledTask: 4,
  service: 5,
};

/** 切换排序只影响展示顺序，不改变启用状态。 */
function sortedStartupItems(): StartupItem[] {
  const items = [...state.startupItems];
  if (state.startupSort === "name") {
    return items.sort((a, b) => collator.compare(a.name, b.name));
  }
  if (state.startupSort === "source") {
    return items.sort((a, b) => {
      const sa = STARTUP_SOURCE_ORDER[a.source] ?? 9;
      const sb = STARTUP_SOURCE_ORDER[b.source] ?? 9;
      if (sa !== sb) return sa - sb;
      return collator.compare(a.name, b.name);
    });
  }
  // 影响优先：已启用的高影响项排最前，只读项后置。
  return items.sort((a, b) => {
    const wa = a.enabled ? (STARTUP_IMPACT_WEIGHT[a.impact] ?? 1) : 0;
    const wb = b.enabled ? (STARTUP_IMPACT_WEIGHT[b.impact] ?? 1) : 0;
    if (wa !== wb) return wb - wa;
    if (a.editable !== b.editable) return a.editable ? -1 : 1;
    return collator.compare(a.name, b.name);
  });
}

function setStartupSort(mode: string): void {
  if (mode !== "impact" && mode !== "name" && mode !== "source") return;
  state.startupSort = mode;
  refreshActive();
}

const STARTUP_FILTER_OPTIONS: { id: UiState["startupFilter"]; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "suggest", label: "建议关闭" },
  { id: "keep", label: "建议保留" },
  { id: "disabled", label: "已禁用" },
  { id: "readonly", label: "只读" },
];

/** 启动项搜索与筛选：多个关键词按空格分隔，需全部命中。 */
function filteredStartupItems(): StartupItem[] {
  const terms = state.startupQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return sortedStartupItems().filter((item) => {
    if (state.startupFilter === "suggest" && !(item.enabled && item.editable && item.recommendation === "disable"))
      return false;
    if (state.startupFilter === "keep" && item.recommendation !== "keep") return false;
    if (state.startupFilter === "disabled" && item.enabled) return false;
    if (state.startupFilter === "readonly" && item.editable) return false;
    if (terms.length === 0) return true;
    const haystack = [
      item.name,
      item.command,
      item.publisher ?? "",
      item.path ?? "",
      startupCategoryLabel(item.category),
      startupSourceLabel(item.source),
      item.reason ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

function startupListHtml(): string {
  const items = filteredStartupItems();
  if (items.length === 0) {
    return `<div class="background-state">${icon("info")}<div><p>没有符合当前搜索或筛选条件的启动项。</p></div></div>`;
  }
  return `<div class="startup-list">${items.map(startupRow).join("")}</div>`;
}

const PROCESS_FILTER_OPTIONS: { id: UiState["processFilter"]; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "safe", label: "可安全结束" },
  { id: "caution", label: "谨慎结束" },
  { id: "system", label: "系统保护" },
];

const PROCESS_SORT_OPTIONS: { id: UiState["processSort"]; label: string }[] = [
  { id: "cpu", label: "CPU" },
  { id: "memory", label: "内存" },
  { id: "risk", label: "默认" },
  { id: "name", label: "名称" },
  { id: "count", label: "进程数" },
];

/** 进程分组搜索与筛选：支持名称、PID、路径、发布者、描述与分类。 */
function filteredProcessGroups(): ProcessGroup[] {
  const terms = state.processQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let groups = buildProcessGroups(state.processes);
  if (state.processFilter !== "all") {
    groups = groups.filter((group) => group.level === state.processFilter);
  }
  if (terms.length > 0) {
    groups = groups.filter((group) => {
      const haystack = [
        group.title,
        group.name,
        group.publisher,
        group.explain,
        group.categoryLabel,
        ...group.items.map(
          (item) =>
            `${item.name} ${item.pid} ${item.path ?? ""} ${item.company ?? ""} ${item.description ?? ""}`,
        ),
      ]
        .join(" ")
        .toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }
  if (state.processSort === "cpu") {
    return [...groups].sort(
      (a, b) =>
        b.cpuPercent - a.cpuPercent ||
        b.memoryBytes - a.memoryBytes ||
        collator.compare(a.title, b.title),
    );
  }
  if (state.processSort === "memory") {
    return [...groups].sort((a, b) => b.memoryBytes - a.memoryBytes || collator.compare(a.title, b.title));
  }
  if (state.processSort === "name") {
    return [...groups].sort((a, b) => collator.compare(a.title, b.title));
  }
  if (state.processSort === "count") {
    return [...groups].sort(
      (a, b) =>
        b.items.length - a.items.length ||
        b.memoryBytes - a.memoryBytes ||
        collator.compare(a.title, b.title),
    );
  }
  return groups;
}

function processListHtml(): string {
  const groups = filteredProcessGroups();
  if (groups.length === 0) {
    return `<div class="background-state">${icon("cpu")}<div><p>没有符合当前搜索或筛选条件的进程。</p></div></div>`;
  }
  return `<div class="process-list">${groups.map(processGroupCard).join("")}</div>`;
}

function refreshBackgroundListRegion(): void {
  const region = els.contentBody.querySelector<HTMLElement>("#background-list-region");
  if (!region) return;
  const isStartup = state.backgroundSection === "startup";
  region.innerHTML = isStartup ? startupListHtml() : processListHtml();
  const hint = els.contentBody.querySelector<HTMLElement>("#background-search-hint");
  if (hint) {
    hint.textContent = isStartup
      ? `显示 ${filteredStartupItems().length} / ${state.startupItems.length} 项`
      : `显示 ${filteredProcessGroups().length} / ${buildProcessGroups(state.processes).length} 组`;
  }
}

function startupContent(): string {
  if (state.startupLoading && state.startupItems.length === 0) {
    return backgroundState("正在读取启动项…");
  }
  if (state.startupError) {
    return backgroundState(`读取启动项失败：${state.startupError}`, true);
  }
  if (state.startupItems.length === 0) {
    return `<div class="background-state">${icon("power")}<div><p>${
      state.startupAdvancedOk
        ? "没有发现注册表、启动文件夹、计划任务或自动服务中的自启动项。"
        : "只读到注册表与启动文件夹，计划任务和自动服务读取失败。"
    }</p></div></div>`;
  }
  const enabled = state.startupItems.filter((item) => item.enabled).length;
  const editable = state.startupItems.filter((item) => item.editable).length;
  const suggestCount = state.startupItems.filter(
    (item) => item.enabled && item.editable && item.recommendation === "disable",
  ).length;
  const countOf = (source: StartupSource) =>
    state.startupItems.filter((item) => item.source === source).length;
  const counts = {
    registry: countOf("registry"),
    runOnce: countOf("runOnce"),
    policy: countOf("policy"),
    startupFolder: countOf("startupFolder"),
    scheduledTask: countOf("scheduledTask"),
    service: countOf("service"),
  };
  const advancedWarning = state.startupAdvancedOk
    ? ""
    : `<div class="background-note is-warn">${icon("info")}<span>计划任务或自动服务读取失败，当前只显示注册表与启动文件夹；点右上角“刷新”重试。</span></div>`;
  const highImpact = state.startupItems.filter((item) => item.enabled && item.impact === "high").length;
  const keepCount = state.startupItems.filter(
    (item) => item.recommendation === "keep" && item.enabled,
  ).length;
  const sortOptions: { id: UiState["startupSort"]; label: string }[] = [
    { id: "impact", label: "影响优先" },
    { id: "name", label: "名称" },
    { id: "source", label: "来源" },
  ];
  const filterCounts: Record<UiState["startupFilter"], number> = {
    all: state.startupItems.length,
    suggest: state.startupItems.filter(
      (item) => item.enabled && item.editable && item.recommendation === "disable",
    ).length,
    keep: state.startupItems.filter((item) => item.recommendation === "keep").length,
    disabled: state.startupItems.filter((item) => !item.enabled).length,
    readonly: state.startupItems.filter((item) => !item.editable).length,
  };
  return `<div class="background-summary">
      <span><strong>${enabled}</strong> / ${state.startupItems.length} 个已启用</span>
      <span class="${highImpact > 0 ? "is-warn" : ""}">${
        highImpact > 0 ? `${highImpact} 个高影响项` : "没有高影响项"
      }</span>
      <span>${suggestCount > 0 ? `${suggestCount} 个建议关闭` : "没有建议关闭项"}${
        keepCount > 0 ? ` · ${keepCount} 个建议保留` : ""
      }</span>
      <span>注册表 ${counts.registry} · 运行一次 ${counts.runOnce} · 组策略 ${counts.policy}</span>
      <span>启动文件夹 ${counts.startupFolder} · 计划任务 ${counts.scheduledTask} · 自动服务 ${counts.service}</span>
      <span>${editable} 个可在启点修改</span>
    </div>
    ${
      suggestCount > 0 || highImpact > 0
        ? `<div class="background-suggest">${icon("zap")}<div><strong>${
            suggestCount > 0 ? `建议关闭 ${suggestCount} 项` : `有 ${highImpact} 个高影响启动项`
          }</strong><span>更新器、游戏平台、云盘等不随登录启动也能正常工作；关闭只取消自启动，不卸载应用。</span></div>${
            suggestCount > 0
              ? `<button class="ghost-btn is-accent" data-settings-action="startup-close-suggest" data-focus-key="startup-close-suggest"${
                  state.startupBusyId ? " disabled" : ""
                }>${state.startupBusyId ? "处理中…" : "一键关闭建议项"}</button>`
              : ""
          }</div>`
        : ""
    }
    ${advancedWarning}
    <div class="background-guide">
      <div class="guide-head">${icon("power")}<strong>自启动是什么？</strong></div>
      <p>登录 Windows 后自动运行的程序，来源包括注册表 Run / RunOnce、启动文件夹、第三方计划任务和自动服务。关闭它只取消下次自动启动，不会卸载软件；计划任务、注册表 / 启动文件夹项与第三方自动服务可在启点启停并回读校验，系统级项需要管理员权限；一次性与组策略项仍为只读。</p>
    </div>
    <div class="background-search-row">
      <input class="background-search" type="search" data-startup-search data-focus-key="startup-search" placeholder="搜索名称、命令、发布者、路径或分类" value="${escapeHtml(
        state.startupQuery,
      )}" aria-label="搜索启动项">
      <span class="background-search-hint" id="background-search-hint">显示 ${filteredStartupItems().length} / ${state.startupItems.length} 项</span>
    </div>
    <div class="background-filters">
      <div class="chips">${STARTUP_FILTER_OPTIONS.map(
        (option) =>
          `<button class="chip${state.startupFilter === option.id ? " is-active" : ""}" data-settings-action="startup-filter" data-value="${option.id}" data-focus-key="startup-filter-${option.id}">${option.label} ${filterCounts[option.id]}</button>`,
      ).join("")}</div>
    </div>
    <div class="startup-sort">
      <span>排序</span>
      <div class="chips">${sortOptions
        .map(
          (option) =>
            `<button class="chip${state.startupSort === option.id ? " is-active" : ""}" data-settings-action="startup-sort" data-value="${option.id}" data-focus-key="startup-sort-${option.id}">${option.label}</button>`,
        )
        .join("")}</div>
    </div>
    <div id="background-list-region">${startupListHtml()}</div>
    <div class="background-note">${icon("info")}<span>计划任务、注册表 / 启动文件夹项与第三方自动服务可直接在启点启停并回读校验；一次性与组策略项仍为只读展示；Store 应用的启动项由系统管理，暂不在此列出。${
      state.elevated === false ? "系统级项、计划任务与服务需要以管理员身份重新打开启点后才能修改。" : ""
    }开关修改在下次登录（服务则下次开机）时生效。</span></div>`;
}

function processContent(): string {
  if (state.processesLoading && state.processes.length === 0) {
    return backgroundState("正在读取运行中的进程…");
  }
  if (state.processesError) {
    return backgroundState(`读取进程失败：${state.processesError}`, true);
  }
  const groups = buildProcessGroups(state.processes);
  if (groups.length === 0) {
    return `<div class="background-state">${icon("cpu")}<div><p>当前没有可显示的进程。</p></div></div>`;
  }
  const totalMemory = state.processes.reduce((sum, item) => sum + item.memoryBytes, 0);
  const totalCpu = state.processes.reduce((sum, item) => sum + (item.cpuPercent ?? 0), 0);
  const protectedGroups = groups.filter((group) => group.protectedGroup).length;
  const cpuHot = [...groups]
    .filter((group) => group.cpuPercent > 0)
    .sort((a, b) => b.cpuPercent - a.cpuPercent || b.memoryBytes - a.memoryBytes)
    .slice(0, 3);
  const filterCounts: Record<UiState["processFilter"], number> = {
    all: groups.length,
    safe: groups.filter((group) => group.level === "safe").length,
    caution: groups.filter((group) => group.level === "caution").length,
    system: groups.filter((group) => group.level === "system").length,
  };
  return `${
    cpuHot.length > 0
      ? `<div class="background-hot">${icon("cpu")}<div><strong>最近 0.3 秒 CPU 占用最高：${escapeHtml(
          cpuHot[0].title,
        )} ${cpuHot[0].cpuPercent}%</strong><span>${cpuHot
          .map(
            (group) =>
              `${escapeHtml(group.title)} ${group.cpuPercent}% · 内存 ${formatMemory(group.memoryBytes)}`,
          )
          .join("　")}</span></div></div>`
      : ""
  }
    <div class="background-guide">
      <div class="guide-head">${icon("info")}<strong>进程是什么？</strong></div>
      <p>进程就是正在运行的一次程序。一个软件可能开多个进程：主程序、标签页或插件、后台更新。结束子进程通常只影响对应功能，结束整组会退出整个应用。</p>
      <ul class="guide-list">
        <li><strong>可安全结束</strong>：浏览器、聊天、音乐等前台应用；结束前请保存正在编辑的内容。</li>
        <li><strong>谨慎结束</strong>：更新器、索引、云同步等后台工具；关闭后相应功能会暂时失效。</li>
        <li><strong>已保护</strong>：Windows 系统进程和启点界面依赖的进程，启点不允许误关。</li>
      </ul>
    </div>
    <div class="background-summary">
      <span>${state.processes.length} 个进程 · ${groups.length} 个应用 · 内存合计 ${formatMemory(
        totalMemory,
      )} · CPU 合计约 ${Math.min(100, totalCpu)}%</span>
      <span>${protectedGroups} 个受保护 · CPU 为 0.3 秒采样估算</span>
    </div>
    <div class="background-search-row">
      <input class="background-search" type="search" data-process-search data-focus-key="process-search" placeholder="搜索名称、PID、路径、发布者或用途" value="${escapeHtml(
        state.processQuery,
      )}" aria-label="搜索进程">
      <span class="background-search-hint" id="background-search-hint">显示 ${filteredProcessGroups().length} / ${groups.length} 组</span>
    </div>
    <div class="background-filters">
      <div class="chips">${PROCESS_FILTER_OPTIONS.map(
        (option) =>
          `<button class="chip${state.processFilter === option.id ? " is-active" : ""}" data-settings-action="process-filter" data-value="${option.id}" data-focus-key="process-filter-${option.id}">${option.label} ${filterCounts[option.id]}</button>`,
      ).join("")}</div>
    </div>
    <div class="startup-sort">
      <span>排序</span>
      <div class="chips">${PROCESS_SORT_OPTIONS.map(
        (option) =>
          `<button class="chip${state.processSort === option.id ? " is-active" : ""}" data-settings-action="process-sort" data-value="${option.id}" data-focus-key="process-sort-${option.id}">${option.label}</button>`,
      ).join("")}</div>
    </div>
    <div id="background-list-region">${processListHtml()}</div>
    <div class="background-note">${icon("shield")}<span>结束进程会立即丢失未保存的内容，且不会卸载应用。系统进程和启点自身依赖的进程已被保护，不提供结束按钮。</span></div>`;
}

function backgroundPanel(): string {
  const enabled = state.startupItems.filter((item) => item.enabled).length;
  const groups = buildProcessGroups(state.processes);
  return `<div class="settings-section">
      <div class="background-head">
        <div>
          <h3 class="settings-section-title">启动与后台</h3>
          <p class="background-lead">管理登录自启动和正在运行的进程；只在本机操作，不联网。</p>
        </div>
        <button class="ghost-btn" data-settings-action="background-refresh" data-focus-key="background-refresh">${
          icon("refresh")
        }刷新</button>
      </div>
      <div class="chips background-tabs">
        <button class="chip${state.backgroundSection === "startup" ? " is-active" : ""}" data-settings-action="background-section" data-value="startup">自启动 ${
          state.startupLoading ? "…" : `${enabled} 已启用 / 共 ${state.startupItems.length}`
        }</button>
        <button class="chip${state.backgroundSection === "processes" ? " is-active" : ""}" data-settings-action="background-section" data-value="processes">运行中 ${
          state.processesLoading ? "…" : `${groups.length} 组 / ${state.processes.length} 个`
        }</button>
      </div>
    </div>
    ${state.backgroundSection === "startup" ? startupContent() : processContent()}`;
}

async function loadStartup(force = false): Promise<void> {
  if (state.startupLoading) return;
  state.startupLoading = true;
  state.startupError = null;
  schedulePanelRefresh();
  try {
    const scan = await api.listStartup(force);
    state.startupItems = scan.items;
    state.startupAdvancedOk = scan.advancedOk;
  } catch (error) {
    state.startupError = String(error);
  } finally {
    state.startupLoading = false;
    schedulePanelRefresh();
  }
}

async function loadProcesses(): Promise<void> {
  if (state.processesLoading) return;
  state.processesLoading = true;
  state.processesError = null;
  schedulePanelRefresh();
  try {
    state.processes = await api.listProcesses();
  } catch (error) {
    state.processesError = String(error);
  } finally {
    state.processesLoading = false;
    schedulePanelRefresh();
  }
}

function loadBackground(): void {
  if (state.workspace !== "background" || !moduleReady("background")) return;
  if (state.elevated === null) {
    api
      .elevatedStatus()
      .then((elevated) => {
        state.elevated = elevated;
        if (state.workspace === "background" && state.settingsOpen) schedulePanelRefresh();
      })
      .catch(() => {
        state.elevated = false;
      });
  }
  void loadStartup();
  void loadProcesses();
}

function armGroupKill(key: string): void {
  state.pendingGroupKill = key;
  state.pendingPidKill = null;
  refreshActive();
  window.setTimeout(() => {
    if (state.pendingGroupKill === key) {
      state.pendingGroupKill = null;
      refreshActive();
    }
  }, 4000);
}

function armPidKill(pid: number): void {
  state.pendingPidKill = pid;
  state.pendingGroupKill = null;
  refreshActive();
  window.setTimeout(() => {
    if (state.pendingPidKill === pid) {
      state.pendingPidKill = null;
      refreshActive();
    }
  }, 4000);
}

async function toggleStartup(item: StartupItem): Promise<void> {
  if (!item.editable || state.startupBusyId) return;
  state.startupBusyId = item.id;
  refreshActive();
  try {
    const scan = await api.setStartupEnabled(item.id, !item.enabled);
    state.startupItems = scan.items;
    state.startupAdvancedOk = scan.advancedOk;
    const message =
      item.source === "service" && item.enabled && item.running
        ? `已禁用「${item.name}」的服务自启并回读校验，当前服务仍在运行，下次开机不再自动启动`
        : item.enabled
          ? `已关闭「${item.name}」的自启动并回读校验，不会卸载应用`
          : `已恢复「${item.name}」的自启动并回读校验`;
    showToast(message, "success");
  } catch (error) {
    showToast(`修改启动项失败：${String(error)}`, "error");
  } finally {
    state.startupBusyId = null;
    refreshActive();
  }
}

/** 一键关闭「建议关闭」的启动项：只关可编辑、当前启用且被评估为建议关闭的项。 */
async function closeSuggestedStartup(): Promise<void> {
  if (state.startupBusyId) return;
  const targets = state.startupItems.filter(
    (item) => item.enabled && item.editable && item.recommendation === "disable",
  );
  if (targets.length === 0) {
    showToast("没有可关闭的建议项", "info");
    return;
  }
  state.startupBusyId = "__batch__";
  refreshActive();
  let done = 0;
  let failed = 0;
  for (const item of targets) {
    try {
      const scan = await api.setStartupEnabled(item.id, false);
      state.startupItems = scan.items;
      state.startupAdvancedOk = scan.advancedOk;
      done += 1;
    } catch {
      failed += 1;
    }
  }
  state.startupBusyId = null;
  refreshActive();
  showToast(
    `已关闭 ${done} 项建议项并回读校验${failed > 0 ? `，${failed} 项失败` : ""}，可在下次登录 / 开机生效`,
    failed > 0 ? "error" : "success",
  );
}

async function terminateGroup(key: string): Promise<void> {
  if (state.killing) return;
  const group = buildProcessGroups(state.processes).find((item) => item.key === key);
  if (!group || group.protectedGroup || group.level === "system") return;
  if (state.pendingGroupKill !== key) {
    armGroupKill(key);
    return;
  }
  state.pendingGroupKill = null;
  state.killing = true;
  refreshActive();
  try {
    const targets: ProcessTarget[] = group.items.map((item) => ({
      pid: item.pid,
      name: item.name,
    }));
    const report = await api.terminateProcesses(targets);
    if (report.terminated > 0) {
      showToast(`已结束「${group.title}」的 ${report.terminated} 个进程`, "success");
    }
    if (report.failed.length > 0) {
      showToast(
        `${report.failed.length} 个进程未能结束：${report.failed[0].error}`,
        "error",
      );
    }
    await loadProcesses();
  } catch (error) {
    showToast(`结束应用失败：${String(error)}`, "error");
  } finally {
    state.killing = false;
    refreshActive();
  }
}

async function terminateProcess(pid: number): Promise<void> {
  if (state.killing) return;
  const item = state.processes.find((process) => process.pid === pid);
  if (!item || item.protected) return;
  if (state.pendingPidKill !== pid) {
    armPidKill(pid);
    return;
  }
  state.pendingPidKill = null;
  state.killing = true;
  refreshActive();
  try {
    const targets: ProcessTarget[] = [{ pid: item.pid, name: item.name }];
    const report = await api.terminateProcesses(targets);
    if (report.terminated > 0) {
      showToast(`已结束 ${item.name}.exe（PID ${pid}）`, "success");
    }
    if (report.failed.length > 0) {
      showToast(`未能结束进程：${report.failed[0].error}`, "error");
    }
    await loadProcesses();
  } catch (error) {
    showToast(`结束进程失败：${String(error)}`, "error");
  } finally {
    state.killing = false;
    refreshActive();
  }
}

interface PowerPlanOption {
  guid: string;
  name: string;
  desc: string;
  /** 卓越性能：激活后 GUID 是系统新建的真实方案，按名称匹配当前档位。 */
  ultimate?: boolean;
}

const PERF_POWER_PLANS: PowerPlanOption[] = [
  {
    guid: "a1841308-3541-4fab-bc81-f71556f20b4a",
    name: "省电",
    desc: "降低性能，延长电池续航",
  },
  {
    guid: "381b4222-f694-41f0-9685-ff5bb260df2e",
    name: "均衡",
    desc: "性能与功耗平衡，推荐",
  },
  {
    guid: "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c",
    name: "高性能",
    desc: "释放性能，增加耗电和发热",
  },
  {
    guid: "e9a42b02-d5df-448d-aa00-03f14749eb61",
    name: "卓越性能",
    desc: "Windows 隐藏的极致方案，最小化微延迟；首次启用会自动创建",
    ultimate: true,
  },
];

/// 一键清理覆盖的安全项：缓存、转储、临时目录与回收站。
/// 不含系统日志（可能用于排查问题）、事件日志、诊断转储与 Windows.old（体积大、需手动确认）。
const SAFE_CLEAN_IDS = [
  "userTemp",
  "windowsTemp",
  "systemTemp32",
  "updateCache",
  "prefetch",
  "d3dCache",
  "dxCache",
  "glCache",
  "inetCache",
  "transferCache",
  "wer",
  "werSystem",
  "crashDumps",
  "thumbnailCache",
  "chromeCache",
  "edgeCache",
  "braveCache",
  "firefoxCache",
  "teamsCache",
  "discordCache",
  "slackCache",
  "nvidiaCache",
  "amdCache",
  "intelCache",
  "vscodeCache",
  "cursorCache",
  "webviewCache",
  "steamCache",
  "wechatCache",
] as const;

const PERF_TEMP_DESCRIPTIONS: Record<string, string> = {
  userTemp: "应用运行时留下的临时文件；缓存类全部清理，被占用的自动安排重启后删除。",
  windowsTemp: "Windows 安装和更新临时文件；被占用的文件会自动安排重启后删除。",
  updateCache: "Windows 更新下载缓存，清理后不影响已安装的更新。",
  logs: "系统日志目录里超过保留天数的 .log 文件，删除不影响系统运行。",
  prefetch: "应用启动预读取缓存，删除后下次启动会重新生成。",
  d3dCache: "显卡着色器缓存，删除后游戏或应用首次启动会重新编译。",
  dxCache: "DirectX 渲染缓存，删除后自动重建。",
  glCache: "OpenGL 着色器缓存，删除后自动重建。",
  inetCache: "IE 与兼容性视图的网络缓存，删除后自动重建。",
  transferCache: "Windows 更新 P2P 传递缓存，常见几个 GB；清理后仍可正常更新。",
  wer: "用户级 Windows 崩溃报告，删除不影响系统和应用。",
  werSystem: "系统级 Windows 错误报告队列，删除不影响系统运行。",
  crashDumps: "应用崩溃时留下的转储文件，删除不影响应用运行。",
  minidump: "蓝屏小转储，仅在需要排查蓝屏时有用。",
  liveKernel: "内核实时转储，用于诊断驱动问题。",
  eventLogs: "系统事件日志 .evtx；排查故障时会用到，建议按保留期清理。",
  thumbnailCache: "资源管理器生成的缩略图与图标缓存，删除后会自动重建；被占用时会自动跳过。",
  systemTemp32: "32 位子系统临时目录，可安全清理。",
  chromeCache: "Chrome 所有 profile 与根目录的 Cache / Code Cache / GPUCache / Service Worker 缓存，清理后首次打开网页稍慢。",
  edgeCache: "Edge 所有 profile 与根目录的缓存、Service Worker 与 Media Cache，清理后首次打开网页稍慢。",
  braveCache: "Brave 浏览器各 profile 与根目录缓存，未安装时自动跳过。",
  firefoxCache: "Firefox 各 profile 的 cache2 / startupCache / shader-cache 目录，清理后首次打开网页稍慢。",
  teamsCache: "Teams 桌面端与商店版缓存，清理后首次启动需重新加载数据。",
  discordCache: "Discord 缓存，清理后首次启动需重新加载头像与图片。",
  slackCache: "Slack 缓存，清理后首次启动需重新同步频道。",
  nvidiaCache: "NVIDIA 驱动生成的 DXCache / GLCache / NV_Cache，删除后游戏首次启动会重新编译。",
  amdCache: "AMD 驱动生成的 DxCache / GLCache / DxcCache / VkCache，删除后自动重建。",
  intelCache: "Intel 显卡着色器缓存，删除后游戏或应用首次启动会重新编译。",
  vscodeCache: "VS Code 的 Cache / Code Cache / GPUCache / CachedData，清理后首次启动稍慢。",
  cursorCache: "Cursor 的 Cache / Code Cache / GPUCache / CachedData，清理后首次启动稍慢。",
  webviewCache: "WebView2 应用的浏览器缓存与着色器缓存，清理后依赖 WebView2 的应用首次加载稍慢。",
  steamCache: "Steam 客户端网页缓存与 appcache，清理后首次打开商店或社区需重新加载。",
  wechatCache: "微信客户端缓存目录（不删除聊天记录与图片文件）；清理前建议先退出微信。",
  windowsSetupLogs: "Windows 安装与升级日志，按保留期清理；排查安装故障时会用到。",
  windowsOld: "升级 Windows 后遗留的旧系统，通常 10 GB 以上；删除后无法回滚到旧版本。",
  recycleBin: "清空后无法恢复；一键安全清理默认不包含回收站，请手动勾选。",
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  const gb = bytes / 1024 ** 3;
  if (gb >= 1024) return `${(gb / 1024).toFixed(1)} TB`;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / 1024 ** 2;
  if (mb >= 1) return `${Math.round(mb)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours} 小时 ${minutes} 分钟`;
}

function formatPerfDate(value: number | null): string {
  return value ? new Date(value).toLocaleDateString("zh-CN") : "—";
}

function formatDateTime(value: number): string {
  return new Date(value).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function perfMediaLabel(mediaType: string): string {
  const value = mediaType.toLowerCase();
  if (value === "ssd") return "SSD";
  if (value === "hdd") return "HDD";
  if (value.includes("scm")) return "SCM";
  return "磁盘";
}

function perfHealthLabel(health: string): { label: string; tone: string } {
  const value = health.toLowerCase();
  if (value === "healthy") return { label: "健康", tone: "ok" };
  if (value === "warning") return { label: "需注意", tone: "warn" };
  if (value === "unhealthy") return { label: "异常", tone: "bad" };
  return { label: "未知", tone: "muted" };
}

function perfState(message: string, error = false, action = "perf-refresh"): string {
  return `<div class="background-state${error ? " is-error" : ""}">${
    error ? icon("info") : '<span class="inline-spinner"></span>'
  }<div><p>${escapeHtml(message)}</p>${
    error
      ? `<button class="ghost-btn" data-settings-action="${action}">重试</button>`
      : ""
  }</div></div>`;
}

function performanceInstallCard(): string {
  const version = state.perfStatus?.availableVersion ?? "1.9.0";
  return `<div class="perf-install-card">
    <div class="perf-hero">
      <div class="perf-hero-icon">${icon("monitor")}</div>
      <div class="perf-hero-copy">
        <h3>系统体检</h3>
        <p>只体检不优化：五维评分构成、逐项体检清单、提交内存与电池状态、CPU 与磁盘状态、资源排行与趋势。安装前不运行、不常驻内存。</p>
      </div>
      <span class="perf-version">v${escapeHtml(version)}</span>
    </div>
    <div class="perf-feature-grid">
      <div class="perf-feature">${icon("monitor")}<div><strong>评分与体检项</strong><span>内存、CPU、系统盘、磁盘健康、启动项五维评分，逐项给出正常 / 注意 / 异常。</span></div></div>
      <div class="perf-feature">${icon("hard-drive")}<div><strong>磁盘与系统状态</strong><span>所有固定磁盘占用、物理磁盘健康、提交内存、电源计划、运行时长与电池。</span></div></div>
      <div class="perf-feature">${icon("cpu")}<div><strong>资源排行</strong><span>0.3 秒采样，列出占用最高的进程与应用，并记录 30 天评分趋势。</span></div></div>
    </div>
    <div class="perf-note">${icon("info")}<span>清理、一键优化、电源计划与 DNS 等优化动作已拆分到「系统优化」插件，避免把体检和优化混在一起；体检项里的建议动作会直接跳转到对应页面。模块由启点主程序内置，点击安装时才写入本地模块清单，不联网、0 常驻内存。</span></div>
    <div class="perf-install-actions">
      <button class="primary-btn" data-settings-action="perf-install" data-focus-key="perf-install"${
        state.perfInstalling ? " disabled" : ""
      }>${state.perfInstalling ? "正在安装…" : "安装模块"}</button>
      <span>无需联网下载 · 0 后台进程</span>
    </div>
  </div>`;
}

function optimizeInstallCard(): string {
  const version = moduleStatus("optimize")?.version ?? "1.0.0";
  return `<div class="perf-install-card">
    <div class="perf-hero">
      <div class="perf-hero-icon">${icon("zap")}</div>
      <div class="perf-hero-copy">
        <h3>系统优化</h3>
        <p>集中所有主动优化动作：一键优化、临时文件清理、电源计划、DNS 与深层内存清理。安装前不运行、不常驻内存。</p>
      </div>
      <span class="perf-version">v${escapeHtml(version)}</span>
    </div>
    <div class="perf-feature-grid">
      <div class="perf-feature">${icon("shield")}<div><strong>一键优化</strong><span>51 项可撤销的系统策略，写入前先备份原值。</span></div></div>
      <div class="perf-feature">${icon("trash")}<div><strong>临时文件清理</strong><span>36 个位置：系统缓存、浏览器 / 开发工具 / 聊天软件 / 显卡缓存、转储、Windows.old，清理后复扫核对剩余。</span></div></div>
      <div class="perf-feature">${icon("power")}<div><strong>电源计划</strong><span>省电、均衡、高性能与隐藏的卓越性能之间切换。</span></div></div>
      <div class="perf-feature">${icon("globe")}<div><strong>刷新 DNS</strong><span>处理域名解析异常，不影响网络配置。</span></div></div>
      <div class="perf-feature">${icon("cpu")}<div><strong>深层内存清理</strong><span>清空系统待机列表与已修改页面，不关闭应用。</span></div></div>
    </div>
    <div class="perf-note">${icon("info")}<span>参考 Winhance 的优化模块：优化动作与体检监控分开。被占用或权限不足的文件会自动取回所有权并安排重启后删除。点击安装只写入本地模块清单，不联网、0 常驻内存。</span></div>
    <div class="perf-install-actions">
      <button class="primary-btn" data-settings-action="opt-install" data-focus-key="opt-install"${
        state.optimizeInstalling ? " disabled" : ""
      }>${state.optimizeInstalling ? "正在安装…" : "安装模块"}</button>
      <span>无需联网下载 · 0 后台进程</span>
    </div>
  </div>`;
}

function performanceMetrics(): string {
  if (state.perfSystemLoading && !state.perfSystem) {
    return perfState("正在读取系统状态…");
  }
  if (state.perfSystemError) {
    return perfState(`系统体检失败：${state.perfSystemError}`, true);
  }
  if (!state.perfSystem) {
    return perfState("正在读取系统状态…");
  }
  const info = state.perfSystem;
  const memoryPercent = info.memory.totalBytes
    ? Math.min(100, (info.memory.usedBytes / info.memory.totalBytes) * 100)
    : 0;
  const cpuPercent = Math.min(100, Math.max(0, info.cpu.usagePercent));
  const diskPercent = info.disk.totalBytes
    ? Math.min(100, (info.disk.usedBytes / info.disk.totalBytes) * 100)
    : 0;
  const meterTone = (percent: number): string =>
    percent >= 90 ? " is-high" : percent >= 80 ? " is-warn" : "";
  const disks = info.disks.length > 0 ? info.disks : [info.disk];
  const diskFree = disks.reduce((sum, disk) => sum + disk.freeBytes, 0);
  const diskTotal = disks.reduce((sum, disk) => sum + disk.totalBytes, 0);
  const commitPercent =
    info.memory.commitTotalBytes > 0
      ? Math.min(100, (info.memory.commitUsedBytes / info.memory.commitTotalBytes) * 100)
      : null;
  const power = info.power;
  let advice = "";
  let adviceAction = "";
  if (cpuPercent >= 85) {
    advice = `CPU 占用较高（${Math.round(cpuPercent)}%），可查看下方资源排行或前往后台结束占用高的应用。`;
    adviceAction = backgroundAction("control-link", "打开后台管理 →");
  } else if (memoryPercent >= 80) {
    advice = `内存使用较高（${Math.round(memoryPercent)}%），可前往后台关闭暂时不用的应用。`;
    adviceAction = backgroundAction("control-link", "打开后台管理 →");
  } else if (diskPercent >= 90) {
    advice = `系统盘空间偏紧（已用 ${Math.round(diskPercent)}%），可前往系统优化清理临时文件释放空间。`;
    adviceAction = perfOptimizeLink("前往系统优化清理 →");
  }
  return `<div class="perf-metrics">
      <div class="perf-metric">
        <div class="perf-metric-head">${icon("cpu")}<span>CPU</span><strong>${Math.round(
          cpuPercent,
        )}%</strong></div>
        <div class="perf-metric-value">${info.cpu.logical} 线程</div>
        <div class="perf-meter"><span style="width:${cpuPercent.toFixed(1)}%" class="${meterTone(cpuPercent)}"></span></div>
        <div class="perf-metric-sub" title="${escapeHtml(info.cpu.name)}">${escapeHtml(
          info.cpu.name,
        )}</div>
      </div>
      <div class="perf-metric">
        <div class="perf-metric-head">${icon("cpu")}<span>内存</span><strong>${Math.round(
          memoryPercent,
        )}%</strong></div>
        <div class="perf-metric-value">${formatBytes(info.memory.usedBytes)} / ${formatBytes(
          info.memory.totalBytes,
        )}</div>
        <div class="perf-meter"><span style="width:${memoryPercent.toFixed(1)}%" class="${meterTone(memoryPercent)}"></span></div>
        <div class="perf-metric-sub">可用 ${formatBytes(info.memory.freeBytes)}${
          commitPercent === null ? "" : ` · 提交 ${Math.round(commitPercent)}%`
        }</div>
      </div>
      <div class="perf-metric">
        <div class="perf-metric-head">${icon("hard-drive")}<span>系统盘 ${escapeHtml(
          info.disk.drive,
        )}</span><strong>${Math.round(diskPercent)}%</strong></div>
        <div class="perf-metric-value">${formatBytes(info.disk.usedBytes)} / ${formatBytes(
          info.disk.totalBytes,
        )}</div>
        <div class="perf-meter"><span style="width:${diskPercent.toFixed(1)}%" class="${meterTone(diskPercent)}"></span></div>
        <div class="perf-metric-sub">可用 ${formatBytes(info.disk.freeBytes)}</div>
      </div>
      <div class="perf-metric">
        <div class="perf-metric-head">${icon("hard-drive")}<span>固定磁盘</span><strong>${
          disks.length
        } 块</strong></div>
        <div class="perf-metric-value">可用 ${formatBytes(diskFree)}</div>
        <div class="perf-metric-sub">共 ${formatBytes(diskTotal)} · 含系统盘</div>
      </div>
      <div class="perf-metric">
        <div class="perf-metric-head">${icon("power")}<span>电源计划</span></div>
        <div class="perf-metric-value">${escapeHtml(power.name)}</div>
        <div class="perf-metric-sub">${
          power.error ? escapeHtml(power.error) : "切换选项在下方，随时可恢复"
        }</div>
      </div>
      <div class="perf-metric">
        <div class="perf-metric-head">${icon("zap")}<span>自启动</span></div>
        <div class="perf-metric-value">${info.startupEnabled} / ${info.startupTotal} 已启用</div>
        ${backgroundAction("control-link perf-inline-link", "去后台管理 →")}
      </div>
    </div>
    <div class="perf-os-line">${icon("monitor")}<span>${escapeHtml(
      info.os.caption,
    )}${info.os.version ? ` ${escapeHtml(info.os.version)}` : ""}${
      info.os.build ? ` · 构建 ${escapeHtml(info.os.build)}` : ""
    } · 已运行 ${formatUptime(info.os.uptimeSeconds)}</span></div>
    ${advice ? `<div class="perf-advice">${icon("info")}<span>${escapeHtml(advice)}</span>${adviceAction}</div>` : ""}`;
}

function perfOptimizeLink(label: string): string {
  if (moduleReady("optimize")) {
    return `<button class="control-link" data-surface="optimize">${label}</button>`;
  }
  return `<span class="surface-missing">安装系统优化后可处理</span>`;
}

function perfIssueAction(id: string): string {
  if (id === "memory" || id === "startup" || id === "cpu" || id === "commit") {
    return backgroundAction(
      "control-link",
      id === "startup" ? "管理启动项 →" : "去后台管理 →",
    );
  }
  if (id === "disk" || id === "other_disk") {
    return perfOptimizeLink("前往系统优化清理 →");
  }
  if (id === "power") {
    return perfOptimizeLink("打开系统优化 →");
  }
  return "";
}

function perfCheckAction(check: PerfCheck): string {
  if (check.action === "background") {
    return backgroundAction("control-link", "去后台管理 →");
  }
  if (check.action === "temp") {
    return perfOptimizeLink("前往系统优化清理 →");
  }
  if (check.action === "optimize") {
    return perfOptimizeLink("打开系统优化 →");
  }
  return "";
}

function performanceChecksCard(): string {
  const info = state.perfSystem;
  if (!info) return "";
  const checks = info.checks ?? [];
  if (checks.length === 0) return "";
  const counts = { ok: 0, info: 0, warn: 0, bad: 0 };
  for (const check of checks) {
    if (check.status === "bad") counts.bad += 1;
    else if (check.status === "warn") counts.warn += 1;
    else if (check.status === "info") counts.info += 1;
    else counts.ok += 1;
  }
  const summary = [
    `<span class="perf-check-summary is-ok">${counts.ok} 项正常</span>`,
    counts.info > 0 ? `<span class="perf-check-summary is-info">${counts.info} 项提示</span>` : "",
    counts.warn > 0 ? `<span class="perf-check-summary is-warn">${counts.warn} 项注意</span>` : "",
    counts.bad > 0 ? `<span class="perf-check-summary is-bad">${counts.bad} 项异常</span>` : "",
  ].join("");
  return `<div class="perf-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("shield")}<div><strong>体检项清单</strong><p>逐项检查内存、CPU、磁盘、启动项与系统状态；每项给出当前值与建议动作，只读不改。</p></div></div>
      <div class="perf-check-summary-row">${summary}</div>
    </div>
    <div class="perf-check-grid">
      ${checks
        .map((check) => {
          const action = perfCheckAction(check);
          const statusLabel =
            check.status === "bad"
              ? "异常"
              : check.status === "warn"
                ? "注意"
                : check.status === "info"
                  ? "提示"
                  : "正常";
          const glyph =
            check.status === "ok"
              ? "check"
              : check.status === "info"
                ? "info"
                : check.status === "warn"
                  ? "zap"
                  : "close";
          return `<div class="perf-check-row is-${escapeHtml(check.status)}">
            <span class="perf-check-icon" aria-hidden="true">${icon(glyph)}</span>
            <div class="perf-check-copy">
              <div class="perf-check-title"><strong>${escapeHtml(check.label)}</strong><span class="perf-check-badge">${statusLabel}</span></div>
              <small>${escapeHtml(check.detail)}</small>
            </div>
            <span class="perf-check-value">${escapeHtml(check.value)}</span>
            ${action}
          </div>`;
        })
        .join("")}
    </div>
  </div>`;
}

/** 把当前体检结果整理成可粘贴求助的纯文本报告。 */
function buildPerformanceReport(): string {
  const info = state.perfSystem;
  if (!info) return "";
  const percent = (used: number, total: number) =>
    total > 0 ? `${((used / total) * 100).toFixed(0)}%` : "—";
  const lines: string[] = [];
  lines.push(`启点 · 系统体检报告`);
  lines.push(`时间：${new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(Date.now())}`);
  lines.push(`系统：${info.os.caption} ${info.os.version}（Build ${info.os.build}）`);
  lines.push(`运行时长：${Math.floor(info.os.uptimeSeconds / 3600)} 小时`);
  lines.push(`健康评分：${info.score} 分（${info.scoreLabel}）`);
  if (state.perfPrevious) {
    const compare = comparePerfSystem(state.perfPrevious, info);
    const bits: string[] = [];
    if (compare.scoreDelta !== 0) {
      bits.push(`评分 ${compare.scoreDelta > 0 ? "+" : ""}${compare.scoreDelta}`);
    }
    if (compare.memoryDelta !== 0) {
      bits.push(
        `内存占用${compare.memoryDelta < 0 ? "减少" : "增加"} ${formatBytes(
          Math.abs(compare.memoryDelta),
        )}`,
      );
    }
    if (compare.diskFreeDelta !== 0) {
      bits.push(
        `系统盘可用${compare.diskFreeDelta > 0 ? "增加" : "减少"} ${formatBytes(
          Math.abs(compare.diskFreeDelta),
        )}`,
      );
    }
    if (compare.startupDelta !== 0) {
      bits.push(
        `启动项${compare.startupDelta < 0 ? "减少" : "增加"} ${Math.abs(compare.startupDelta)} 项`,
      );
    }
    if (compare.resolved.length > 0) bits.push(`已解决 ${compare.resolved.length} 个问题`);
    if (compare.added.length > 0) bits.push(`新增 ${compare.added.length} 个问题`);
    lines.push(`复检对比：${bits.length > 0 ? bits.join(" · ") : "与上次体检持平"}`);
  }
  lines.push("");
  if (info.scoreParts.length > 0) {
    lines.push(
      `评分构成：${info.scoreParts
        .map((part) => `${part.label} ${part.points}/${part.maxPoints}`)
        .join(" · ")}`,
    );
  }
  lines.push(`CPU：${info.cpu.name} · ${info.cpu.logical} 线程 · 占用 ${info.cpu.usagePercent}%`);
  lines.push(
    `内存：${formatBytes(info.memory.usedBytes)} / ${formatBytes(info.memory.totalBytes)}（${percent(
      info.memory.usedBytes,
      info.memory.totalBytes,
    )}）`,
  );
  if (info.memory.commitTotalBytes > 0) {
    lines.push(
      `提交内存：${formatBytes(info.memory.commitUsedBytes)} / ${formatBytes(
        info.memory.commitTotalBytes,
      )}（${percent(info.memory.commitUsedBytes, info.memory.commitTotalBytes)}）`,
    );
  }
  for (const disk of info.disks) {
    lines.push(
      `磁盘 ${disk.drive}${disk.system ? "（系统盘）" : ""}：${formatBytes(
        disk.usedBytes,
      )} / ${formatBytes(disk.totalBytes)}（${percent(disk.usedBytes, disk.totalBytes)}）`,
    );
  }
  for (const physical of info.physicalDisks) {
    lines.push(
      `物理磁盘 ${physical.name}：${physical.mediaType || "未知介质"} · ${formatBytes(
        physical.sizeBytes,
      )} · 健康 ${physical.health || "未知"}`,
    );
  }
  if (info.battery?.present) {
    lines.push(
      `电池：${info.battery.percent ?? "未知"}% · ${
        info.battery.acOnline ? "已接通电源" : info.battery.charging ? "正在充电" : "使用电池"
      }`,
    );
  }
  lines.push(`启动项：${info.startupEnabled} / ${info.startupTotal} 项启用`);
  lines.push(`电源计划：${info.power.name}`);
  lines.push("");
  if (info.checks.length > 0) {
    lines.push("体检项：");
    for (const check of info.checks) {
      const status =
        check.status === "bad"
          ? "异常"
          : check.status === "warn"
            ? "注意"
            : check.status === "info"
              ? "提示"
              : "正常";
      lines.push(`· [${status}] ${check.label}：${check.value}（${check.detail}）`);
    }
    lines.push("");
  }
  lines.push(info.issues.length > 0 ? "扣分项与提示：" : "扣分项：无");
  for (const issue of info.issues) {
    lines.push(
      `· ${issue.title}${issue.points > 0 ? `（-${issue.points} 分）` : ""}：${issue.detail}`,
    );
  }
  if (info.hogs.length > 0) {
    lines.push("");
    lines.push("占用最高的进程：");
    for (const hog of [...info.hogs].sort((a, b) => b.memoryBytes - a.memoryBytes).slice(0, 5)) {
      lines.push(
        `· ${hog.name}：内存 ${formatBytes(hog.memoryBytes)} · CPU ${hog.cpuPercent.toFixed(1)}%`,
      );
    }
  }
  lines.push("");
  lines.push(`累计清理：${formatBytes(info.cleanupTotalBytes)} · ${info.cleanupCount} 次`);
  return lines.join("\n");
}

async function copyPerformanceReport(): Promise<void> {
  const text = buildPerformanceReport();
  if (!text) {
    showToast("还没有体检数据，先刷新一次", "info");
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    showToast("体检报告已复制到剪贴板，可直接粘贴给他人", "success");
  } catch (error) {
    showToast(`复制失败：${String(error)}`, "error");
  }
}

interface PerfComparison {
  scoreDelta: number;
  memoryDelta: number;
  diskFreeDelta: number;
  startupDelta: number;
  resolved: PerfSystemInfo["issues"];
  added: PerfSystemInfo["issues"];
}

function comparePerfSystem(previous: PerfSystemInfo, current: PerfSystemInfo): PerfComparison {
  const keyOf = (issue: PerfSystemInfo["issues"][number]) => `${issue.id}|${issue.title}`;
  const meaningful = (issue: PerfSystemInfo["issues"][number]) =>
    issue.severity !== "ok" || issue.points > 0;
  const previousIssues = previous.issues.filter(meaningful);
  const currentIssues = current.issues.filter(meaningful);
  return {
    scoreDelta: current.score - previous.score,
    memoryDelta: current.memory.usedBytes - previous.memory.usedBytes,
    diskFreeDelta: current.disk.freeBytes - previous.disk.freeBytes,
    startupDelta: current.startupEnabled - previous.startupEnabled,
    resolved: previousIssues.filter(
      (old) => !currentIssues.some((item) => keyOf(item) === keyOf(old)),
    ),
    added: currentIssues.filter(
      (item) => !previousIssues.some((old) => keyOf(old) === keyOf(item)),
    ),
  };
}

function performanceCompareCard(): string {
  const previous = state.perfPrevious;
  const current = state.perfSystem;
  if (!previous || !current || !state.perfPreviousAt) return "";
  const compare = comparePerfSystem(previous, current);
  const scoreTone =
    compare.scoreDelta > 0 ? "is-good" : compare.scoreDelta < 0 ? "is-bad" : "is-muted";
  const scoreTitle =
    compare.scoreDelta > 0
      ? `本次复检提升 ${compare.scoreDelta} 分`
      : compare.scoreDelta < 0
        ? `本次复检下降 ${Math.abs(compare.scoreDelta)} 分`
        : "评分与上次体检持平";
  const item = (label: string, value: string, detail: string, tone: string) => `<div class="perf-compare-item ${tone}">
      <span>${label}</span>
      <strong>${value}</strong>
      <small>${detail}</small>
    </div>`;
  const startupDetail =
    compare.startupDelta === 0
      ? "无变化"
      : compare.startupDelta < 0
        ? `已关闭 ${Math.abs(compare.startupDelta)} 项`
        : `增加 ${compare.startupDelta} 项`;
  const memoryDetail =
    compare.memoryDelta === 0
      ? "无变化"
      : compare.memoryDelta < 0
        ? `减少 ${formatBytes(-compare.memoryDelta)}`
        : `增加 ${formatBytes(compare.memoryDelta)}`;
  const diskDetail =
    compare.diskFreeDelta === 0
      ? "无变化"
      : compare.diskFreeDelta > 0
        ? `可用空间增加 ${formatBytes(compare.diskFreeDelta)}`
        : `可用空间减少 ${formatBytes(-compare.diskFreeDelta)}`;
  const issueBits: string[] = [];
  if (compare.resolved.length > 0) {
    const names = compare.resolved.slice(0, 3).map((issue) => issue.title);
    issueBits.push(`<div class="perf-compare-issues is-good">${icon(
      "check",
    )}<span>已解决 ${compare.resolved.length} 项：${escapeHtml(names.join("、"))}${
      compare.resolved.length > names.length ? " 等" : ""
    }</span></div>`);
  }
  if (compare.added.length > 0) {
    const names = compare.added.slice(0, 3).map((issue) => issue.title);
    issueBits.push(`<div class="perf-compare-issues is-warn">${icon("info")}<span>新增 ${
      compare.added.length
    } 项：${escapeHtml(names.join("、"))}${
      compare.added.length > names.length ? " 等" : ""
    }</span></div>`);
  }
  return `<div class="perf-card perf-compare-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("refresh")}<div><strong>本次复检对比</strong><p>与 ${escapeHtml(
        formatDateTime(state.perfPreviousAt),
      )} 的体检结果对比；内存、CPU 等实时指标会随系统负载正常波动。</p></div></div>
      <button class="ghost-btn" data-settings-action="perf-compare-dismiss" data-focus-key="perf-compare-dismiss">清除对比</button>
    </div>
    <div class="perf-compare-summary ${scoreTone}">${icon(
      compare.scoreDelta >= 0 ? "zap" : "info",
    )}<span>${scoreTitle}</span><small>${previous.score} 分 → ${current.score} 分</small></div>
    <div class="perf-compare-grid">
      ${item(
        "健康评分",
        `${previous.score} → ${current.score}`,
        compare.scoreDelta === 0
          ? "与上次持平"
          : `${compare.scoreDelta > 0 ? "+" : ""}${compare.scoreDelta} 分`,
        scoreTone,
      )}
      ${item(
        "内存占用",
        `${formatBytes(previous.memory.usedBytes)} → ${formatBytes(current.memory.usedBytes)}`,
        memoryDetail,
        compare.memoryDelta < 0 ? "is-good" : compare.memoryDelta > 0 ? "is-warn" : "is-muted",
      )}
      ${item(
        "系统盘可用",
        `${formatBytes(previous.disk.freeBytes)} → ${formatBytes(current.disk.freeBytes)}`,
        diskDetail,
        compare.diskFreeDelta > 0 ? "is-good" : compare.diskFreeDelta < 0 ? "is-warn" : "is-muted",
      )}
      ${item(
        "启用启动项",
        `${previous.startupEnabled} → ${current.startupEnabled} 项`,
        startupDetail,
        compare.startupDelta < 0 ? "is-good" : compare.startupDelta > 0 ? "is-warn" : "is-muted",
      )}
    </div>
    ${issueBits.length > 0 ? `<div class="perf-compare-issues-list">${issueBits.join("")}</div>` : ""}
  </div>`;
}

function performanceScoreCard(): string {
  const info = state.perfSystem;
  if (!info) return "";
  const circumference = 2 * Math.PI * 31;
  const offset = circumference * (1 - info.score / 100);
  const scoreTone = info.score >= 90 ? " is-good" : info.score >= 65 ? "" : " is-bad";
  const lost = info.issues.reduce((sum, issue) => sum + (issue.points ?? 0), 0);
  const parts = info.scoreParts ?? [];
  const partsHtml =
    parts.length > 0
      ? `<div class="perf-parts">${parts
          .map((part) => {
            const pct =
              part.maxPoints > 0 ? Math.min(100, Math.round((part.points / part.maxPoints) * 100)) : 0;
            const tone = pct >= 90 ? " is-good" : pct >= 65 ? "" : " is-bad";
            return `<div class="perf-part" title="${escapeHtml(part.detail)}">
              <span class="perf-part-label">${escapeHtml(part.label)}</span>
              <span class="perf-part-bar"><i style="width:${pct}%" class="${tone.trim()}"></i></span>
              <span class="perf-part-points">${part.points}/${part.maxPoints}</span>
            </div>`;
          })
          .join("")}</div>`
      : "";
  return `<div class="perf-score">
    <div class="perf-score-ring">
      <svg viewBox="0 0 72 72" aria-hidden="true">
        <circle class="perf-score-track" cx="36" cy="36" r="31" />
        <circle class="perf-score-value${scoreTone}" cx="36" cy="36" r="31" stroke-dasharray="${circumference.toFixed(
          1,
        )}" stroke-dashoffset="${offset.toFixed(1)}" />
      </svg>
      <div class="perf-score-number"><strong>${info.score}</strong><small>分</small></div>
    </div>
    <div class="perf-score-copy">
      <div class="perf-score-title"><strong>${escapeHtml(info.scoreLabel)}</strong><span>性能体检${
        lost > 0 ? ` · 共扣 ${lost} 分` : ""
      }</span></div>
      ${partsHtml}
      <div class="perf-issues">${info.issues
        .map(
          (issue) => `<div class="perf-issue is-${escapeHtml(issue.severity)}">
            <span class="perf-issue-dot"></span>
            <div class="perf-issue-copy"><strong>${escapeHtml(issue.title)}</strong><small>${escapeHtml(
              issue.detail,
            )}</small></div>
            ${
              issue.points > 0
                ? `<span class="perf-issue-points" title="这一项扣掉的分数">-${issue.points}</span>`
                : ""
            }
            ${perfIssueAction(issue.id)}
          </div>`,
        )
        .join("")}</div>
    </div>
    <div class="perf-score-clean">累计清理 ${formatBytes(info.cleanupTotalBytes)}<span>${
      info.cleanupCount
    } 次 · ${info.lastCleanAt ? `上次 ${formatPerfDate(info.lastCleanAt)}` : "还没有清理记录"}</span></div>
  </div>`;
}

function perfDiskRow(disk: PerfDiskInfo): string {
  const percent = disk.totalBytes
    ? Math.min(100, (disk.usedBytes / disk.totalBytes) * 100)
    : 0;
  return `<div class="perf-disk-row">
    <div class="perf-disk-name"><strong>${escapeHtml(disk.drive)}</strong>${
      disk.system ? `<span class="perf-disk-tag">系统盘</span>` : ""
    }</div>
    <div class="perf-disk-bar"><div class="perf-meter"><span style="width:${percent.toFixed(
      1,
    )}%"></span></div></div>
    <div class="perf-disk-size"><strong>${Math.round(percent)}%</strong><span>${formatBytes(
      disk.freeBytes,
    )} 可用 / ${formatBytes(disk.totalBytes)}</span></div>
  </div>`;
}

function performanceDiskCard(): string {
  const info = state.perfSystem;
  if (!info) return "";
  const disks = info.disks.length > 0 ? info.disks : [info.disk];
  return `<div class="perf-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("hard-drive")}<div><strong>存储与磁盘健康</strong><p>逐个显示固定磁盘占用；物理磁盘信息每 7 天读取一次，不常驻后台。</p></div></div>
    </div>
    <div class="perf-disk-list">${disks.map(perfDiskRow).join("")}</div>
    ${
      info.physicalDisks.length > 0
        ? `<div class="perf-hardware-list">${info.physicalDisks
            .map((disk) => {
              const health = perfHealthLabel(disk.health);
              return `<div class="perf-hw-row">
                <span class="perf-hw-name" title="${escapeHtml(disk.name)}">${escapeHtml(
                  disk.name,
                )}</span>
                <span class="perf-hw-tag">${perfMediaLabel(disk.mediaType)}</span>
                <span class="perf-hw-health is-${health.tone}">${health.label}</span>
                <span class="perf-hw-size">${formatBytes(disk.sizeBytes)}</span>
              </div>`;
            })
            .join("")}</div>`
        : `<div class="perf-note">${icon("info")}<span>未能读取物理磁盘信息，部分虚拟机或精简系统不提供该接口；上面的分区占用仍可正常使用。</span></div>`
    }
  </div>`;
}

function perfHogRow(hog: PerfHog, index: number): string {
  return `<div class="perf-hog-row">
    <span class="perf-hog-rank">${index + 1}</span>
    <span class="perf-hog-name" title="${escapeHtml(hog.name)}">${escapeHtml(hog.name)}${
      hog.protected ? `<span class="perf-hog-protected">受保护</span>` : ""
    }</span>
    <span class="perf-hog-cpu"><i style="width:${Math.min(100, hog.cpuPercent)}%"></i><strong>${
      hog.cpuPercent
    }%</strong></span>
    <span class="perf-hog-mem">${formatBytes(hog.memoryBytes)}</span>
  </div>`;
}

function performanceHogsCard(): string {
  const hogs = state.perfSystem?.hogs ?? [];
  if (hogs.length === 0) return "";
  return `<div class="perf-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("cpu")}<div><strong>资源占用排行</strong><p>0.3 秒采样；CPU 为整机占比，进程内多线程占用已合并。结束进程请到后台管理。</p></div></div>
      ${backgroundAction("control-link", "去后台管理 →")}
    </div>
    <div class="perf-hog-list">${hogs.map(perfHogRow).join("")}</div>
  </div>`;
}

function performanceHistoryCard(): string {
  const info = state.perfSystem;
  if (!info) return "";
  const history = info.history;
  const cleans = info.recentCleans;
  if (history.length === 0 && cleans.length === 0) return "";
  const scores = history.map((point) => point.score);
  const min = scores.length > 0 ? Math.min(...scores) : 0;
  const max = scores.length > 0 ? Math.max(...scores) : 0;
  const latest = scores.length > 0 ? scores[scores.length - 1] : 0;
  const width = 600;
  const height = 88;
  const points =
    history.length >= 2
      ? history
          .map((point, index) => {
            const x = (index / (history.length - 1)) * width;
            const span = Math.max(1, max - min);
            const y = height - 10 - ((point.score - min) / span) * (height - 20);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(" ")
      : "";
  return `<div class="perf-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("zap")}<div><strong>体检趋势与清理记录</strong><p>每天记录一次评分，最多保留 30 天；清理记录保留最近 10 次。</p></div></div>
    </div>
    <div class="perf-history-grid">
      <div class="perf-history-main">
        ${
          points
            ? `<svg class="perf-history-chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${points}" vector-effect="non-scaling-stroke" /></svg>`
            : `<div class="perf-history-empty">评分点不足，明天再打开性能页就能看到趋势。</div>`
        }
        <div class="perf-history-meta"><span>${
          points ? `最近 ${history.length} 天` : "趋势"
        }</span><span>${points ? `最低 ${min} · 最高 ${max} · 最新 ${latest}` : ""}</span></div>
      </div>
      <div class="perf-clean-list">
        ${
          cleans.length > 0
            ? cleans
                .slice(0, 5)
                .map(
                  (record) =>
                    `<div class="perf-clean-row"><span>${formatPerfDate(record.at)}</span><strong>${formatBytes(
                      record.freedBytes,
                    )}</strong><small>${record.files} 个文件</small></div>`,
                )
                .join("")
            : `<div class="perf-clean-empty">还没有清理记录</div>`
        }
      </div>
    </div>
  </div>`;
}

function performanceSafeClean(): string {
  const pending = state.perfPendingClean === "safe";
  const last = state.perfLastClean;
  const safeCount = SAFE_CLEAN_IDS.length;
  const pendingBytes = last?.pendingBytes ?? 0;
  const remainingBytes = last?.remainingBytes ?? 0;
  return `<div class="perf-card perf-safe-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("zap")}<div><strong>安全清理</strong><p>一键清理 ${safeCount} 项：系统临时目录、更新与 P2P 缓存、浏览器 / 开发工具 / 聊天软件 / 显卡缓存、各类转储、缩略图缓存，并刷新 DNS。不含回收站与系统日志，不结束应用、不改启动项或电源计划。</p></div></div>
      <button class="primary-btn perf-safe-btn" data-settings-action="perf-clean-safe" data-focus-key="perf-safe-clean"${
        state.perfTempBusy ? " disabled" : ""
      }>${state.perfTempBusy ? "正在清理…" : pending ? "确认安全清理" : "一键安全清理"}</button>
    </div>
    ${
      last
        ? `<div class="perf-result">${icon("check")}<span>立即释放 ${formatBytes(
            last.freedBytes,
          )} · ${last.files} 个文件${
            pendingBytes > 0
              ? ` · 重启后释放约 ${formatBytes(pendingBytes)}（${last.pendingReboot} 个对象）`
              : ""
          }${last.failed > 0 ? ` · ${last.failed} 项未能清理` : ""}${
            remainingBytes > 0 ? ` · 复扫剩余 ${formatBytes(remainingBytes)}` : ""
          }</span></div>`
        : ""
    }
    <div class="perf-note">${icon("info")}<span>一键清理覆盖 ${safeCount} 项缓存与临时目录，但保留回收站、系统日志、蓝屏与内核转储、Windows.old，这些请在下方临时文件清理中手动勾选。被占用或无权限的文件会取回所有权重试，仍占用则安排重启后删除；清理后会立即复扫并显示剩余量。</span></div>
  </div>`;
}

const OPTIMIZE_STATE_LABEL: Record<string, { label: string; tone: string }> = {
  applied: { label: "已优化", tone: "ok" },
  default: { label: "默认", tone: "muted" },
  custom: { label: "外部设置", tone: "warn" },
  unknown: { label: "读取受限", tone: "muted" },
};

/** 优化项类别筛选与 DNS 预设档位。 */
type OptimizeCategory = "all" | "privacy" | "performance" | "services" | "updates";
type OptimizeRiskFilter = "all" | "low" | "medium" | "high";
type DnsPresetId = "auto" | "ali" | "tencent" | "google" | "cloudflare";

interface OptimizeSummary {
  applied: number;
  immediate: number;
  explorer: number;
  restart: number;
  relogin: number;
}

const OPT_BENEFIT_META: Record<string, { label: string; tone: string }> = {
  performance: { label: "性能与资源", tone: "performance" },
  quiet: { label: "界面与通知", tone: "quiet" },
  privacy: { label: "隐私与追踪", tone: "privacy" },
  updates: { label: "更新与驱动", tone: "updates" },
  network: { label: "网络与更新分发", tone: "network" },
};

const OPT_EFFECTIVENESS_META: Record<string, { label: string; tone: string }> = {
  high: { label: "效果明显", tone: "high" },
  medium: { label: "效果中等", tone: "medium" },
  low: { label: "效果有限", tone: "low" },
};

const OPT_BENEFIT_ORDER = ["performance", "quiet", "privacy", "updates", "network"] as const;

function optimizeBenefitLabel(item: OptimizeItem): string {
  return OPT_BENEFIT_META[item.benefit ?? "privacy"]?.label ?? "其它";
}

function optimizeEffectivenessMeta(item: OptimizeItem): { label: string; tone: string } {
  return OPT_EFFECTIVENESS_META[item.effectiveness ?? "medium"] ?? OPT_EFFECTIVENESS_META.medium;
}

const OPT_CATEGORIES: { id: OptimizeCategory; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "privacy", label: "隐私" },
  { id: "performance", label: "性能" },
  { id: "services", label: "服务" },
  { id: "updates", label: "更新" },
];

const OPT_RISK_OPTIONS: { id: OptimizeRiskFilter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "low", label: "低风险" },
  { id: "medium", label: "中风险" },
  { id: "high", label: "高风险" },
];

/** 风险徽章的文案与色调。 */
function optimizeRiskMeta(risk: string): { label: string; tone: "low" | "medium" | "high" } {
  if (risk === "high") return { label: "高风险", tone: "high" };
  if (risk === "medium") return { label: "中风险", tone: "medium" };
  return { label: "低风险", tone: "low" };
}

/** 网络优化 DNS 预设，与 Rust 端 network.rs 保持一致。 */
const OPT_DNS_PRESETS: { id: DnsPresetId; label: string; primary?: string; secondary?: string }[] = [
  { id: "auto", label: "自动获取" },
  { id: "ali", label: "阿里", primary: "223.5.5.5", secondary: "223.6.6.6" },
  { id: "tencent", label: "腾讯", primary: "119.29.29.29", secondary: "119.28.28.28" },
  { id: "google", label: "Google", primary: "8.8.8.8", secondary: "8.8.4.4" },
  { id: "cloudflare", label: "Cloudflare", primary: "1.1.1.1", secondary: "1.0.0.1" },
];

function optimizeValueLine(item: OptimizeItem): string {
  return item.values
    .map((value) => {
      if (value.error) {
        return `${value.hive}\\${value.path}\\${value.name} 读取受限`;
      }
      const current = value.current === null ? "未设置" : String(value.current);
      return `${value.hive}\\${value.path}\\${value.name} = ${value.target}（当前 ${current}）`;
    })
    .join(" · ");
}

function optimizeRow(item: OptimizeItem): string {
  const selected = state.perfOptimizeSelected.has(item.id);
  const status = item.available
    ? (OPTIMIZE_STATE_LABEL[item.state] ?? OPTIMIZE_STATE_LABEL.custom)
    : { label: "不适用", tone: "muted" };
  const valueLine = item.available
    ? optimizeValueLine(item)
    : (item.unavailableReason ?? "当前系统不适用");
  const selectable = item.available && item.state !== "unknown" && item.state !== "applied";
  const risk = optimizeRiskMeta(item.risk);
  const benefit = OPT_BENEFIT_META[item.benefit ?? "privacy"] ?? OPT_BENEFIT_META.privacy;
  const effect = optimizeEffectivenessMeta(item);
  const impactOpen = state.perfOptImpactOpen === item.id;
  const impact = item.impact || item.description;
  return `<div class="perf-opt-row${selected ? " is-selected" : ""}${
    item.available ? "" : " is-unavailable"
  }">
    <button class="perf-check" role="checkbox" aria-checked="${selected}" aria-label="选择 ${escapeHtml(
      item.name,
    )}" data-settings-action="perf-opt-toggle" data-id="${escapeHtml(item.id)}"${
      state.perfOptimizeBusy || !selectable ? " disabled" : ""
    }>${icon("check")}</button>
    <div class="perf-opt-copy">
      <div class="perf-opt-name">
        <strong>${escapeHtml(item.name)}</strong>
        <button class="perf-risk-badge is-${risk.tone}" title="影响：${escapeHtml(
          impact,
        )}" aria-expanded="${impactOpen}" data-settings-action="perf-opt-impact" data-id="${escapeHtml(
          item.id,
        )}">${risk.label}</button>
        <span class="perf-benefit-badge is-${benefit.tone}" title="实际收益方向">${benefit.label}</span>
        <span class="perf-effect-badge is-${effect.tone}" title="实际效果评估：基于该策略对响应、资源或界面干扰的真实影响">${effect.label}</span>
        ${item.recommended ? `<span class="perf-recommend-tag" title="会被智能优化默认选中">推荐</span>` : ""}
        <span class="perf-opt-tag is-${status.tone}">${status.label}</span>
        ${item.requiresRestart ? `<span class="perf-restart-tag">需重启生效</span>` : ""}
      </div>
      <div class="perf-opt-desc">${escapeHtml(item.description)}</div>
      ${impactOpen ? `<div class="perf-opt-impact">影响：${escapeHtml(impact)}</div>` : ""}
      <div class="perf-opt-meta">
        ${item.available ? `<span>${escapeHtml(item.applies)}</span>` : ""}
        ${item.requiresAdmin ? `<span>需管理员</span>` : ""}
        ${item.backedUp ? `<span>已备份原值</span>` : ""}
      </div>
      <div class="perf-opt-path" title="${escapeHtml(valueLine)}">${escapeHtml(valueLine)}</div>
    </div>
    ${
      item.backedUp
        ? `<button class="ghost-btn perf-opt-restore" data-settings-action="perf-opt-restore" data-id="${escapeHtml(
            item.id,
          )}"${state.perfOptimizeBusy ? " disabled" : ""} data-focus-key="perf-opt-restore-${escapeHtml(
            item.id,
          )}">还原</button>`
        : ""
    }
  </div>`;
}

function optimizeHistoryCard(): string {
  const sessions = state.optSessions;
  const open = state.optSessionsOpen;
  const rows = (sessions ?? [])
    .map((session) => {
      const busy = state.optSessionBusy === session.sessionId;
      const pending = state.optSessionPendingUndo === session.sessionId;
      return `<div class="perf-history-row">
        <div class="perf-history-main">
          <strong>${new Date(session.at).toLocaleString("zh-CN")}</strong>
          <span>${session.itemCount} 项 · ${
            session.restored ? "已还原" : "未全部还原"
          }</span>
        </div>
        ${
          session.restored
            ? `<span class="perf-history-state is-restored">已还原</span>`
            : `<button class="ghost-btn${pending ? " is-confirming" : ""}" data-settings-action="opt-session-undo" data-id="${escapeHtml(
                session.sessionId,
              )}"${busy ? " disabled" : ""}>${
                busy ? "撤销中…" : pending ? "确认撤销本批次" : "撤销本批次"
              }</button>`
        }
      </div>`;
    })
    .join("");
  return `<div class="perf-card perf-history-card">
    <button class="perf-history-head" data-settings-action="opt-sessions-toggle" data-focus-key="opt-sessions-toggle" aria-expanded="${open}">
      <div class="perf-card-title">${icon("doc")}<div><strong>优化记录</strong><p>每次应用都会记录批次，可按批次撤销；默认折叠。</p></div></div>
      <span class="perf-history-count">${sessions ? `${sessions.length} 批` : "—"} · ${open ? "收起" : "展开"}</span>
    </button>
    ${
      open
        ? `<div class="perf-history-body">
            ${
              state.optSessionsError
                ? `<div class="perf-empty-inline">${icon("info")}<span>读取优化记录失败：${escapeHtml(
                    state.optSessionsError,
                  )}</span></div>`
                : state.optSessionsLoading && !sessions
                  ? `<div class="perf-empty-inline">${icon("info")}<span>正在读取优化记录…</span></div>`
                  : rows
                    ? rows
                    : `<div class="perf-empty-inline">${icon("info")}<span>还没有优化记录。</span></div>`
            }
          </div>`
        : ""
    }
  </div>`;
}

/** 激进预设的确认框：创建还原点失败后保留原因，让用户决定是否继续。 */
function optimizePresetDialogHtml(): string {
  const pending = state.optPresetPending;
  if (!pending) return "";
  const preset = state.optPresets?.find((item) => item.id === pending.id);
  const name = preset?.name ?? "激进";
  const failed = pending.stage === "restoreFailed";
  const needsProtection = failed && (pending.error ?? "").includes("系统保护未开启");
  return `<div class="locked-dialog-layer">
      <button class="locked-backdrop" data-settings-action="opt-preset-cancel" aria-label="取消"></button>
      <div class="locked-dialog preset-dialog" role="alertdialog" aria-modal="true" aria-labelledby="preset-title">
        <h3 id="preset-title">应用「${escapeHtml(name)}」预设？</h3>
        <p class="locked-desc">该预设包含高风险项，建议先创建系统还原点。创建还原点可能需要几秒。</p>
        ${
          failed
            ? `<p class="plugin-warn">${escapeHtml(pending.error ?? "创建还原点失败：未知原因")}</p>`
            : ""
        }
        <div class="locked-actions">
          <button class="ghost-btn" data-settings-action="opt-preset-cancel"${
            state.optPresetBusy ? " disabled" : ""
          }>取消</button>
          <button class="ghost-btn" data-settings-action="opt-preset-skip"${
            state.optPresetBusy ? " disabled" : ""
          }>直接继续</button>
          <button class="primary-btn" data-settings-action="${
            needsProtection ? "opt-preset-enable-protection" : "opt-preset-restore-point"
          }"${state.optPresetBusy ? " disabled" : ""}>${
            state.optPresetBusy
              ? needsProtection
                ? "正在开启系统保护…"
                : "正在创建还原点…"
              : needsProtection
                ? "开启系统保护并重试"
                : failed
                  ? "重试创建还原点"
                  : "创建还原点并继续"
          }</button>
        </div>
      </div>
    </div>`;
}

function optimizeDuration(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.max(0, Math.round(ms))} ms`;
}

/** 结果区的总耗时与逐项耗时：失败项全列，成功项只列最慢 3 项，其余可展开。 */
function optimizeOutcomeDetail(outcome: OptimizeOutcome): string {
  const items = outcome.items ?? [];
  if (items.length === 0) return "";
  const nameOf = (id: string) =>
    state.perfOptimize.find((item) => item.id === id)?.name ?? id;
  const failed = items.filter((item) => !item.ok);
  const slowest = items
    .filter((item) => item.ok)
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, 3);
  const shownIds = new Set([...failed, ...slowest].map((item) => item.id));
  const rest = items.filter((item) => !shownIds.has(item.id));
  const row = (item: NonNullable<OptimizeOutcome["items"]>[number]) => `<div class="perf-outcome-row${item.ok ? "" : " is-failed"}">
    <span class="perf-outcome-name">${escapeHtml(nameOf(item.id))}</span>
    ${item.ok ? "" : `<span class="perf-outcome-reason">${escapeHtml(item.reason ?? "执行失败")}</span>`}
    <span class="perf-outcome-ms">${optimizeDuration(item.durationMs)}</span>
  </div>`;
  return `<div class="perf-outcome-detail">
    <div class="perf-outcome-head">
      <span>总耗时 ${optimizeDuration(outcome.totalMs ?? 0)}</span>
      <span>${items.length} 项${failed.length > 0 ? ` · ${failed.length} 项失败` : ""}</span>
    </div>
    ${failed.map(row).join("")}
    ${slowest.map(row).join("")}
    ${
      rest.length > 0
        ? state.perfOptOutcomeExpanded
          ? rest.map(row).join("") +
            `<button class="ghost-btn perf-outcome-more" data-settings-action="perf-opt-outcome-toggle" data-focus-key="perf-opt-outcome-toggle">收起耗时明细</button>`
          : `<button class="ghost-btn perf-outcome-more" data-settings-action="perf-opt-outcome-toggle" data-focus-key="perf-opt-outcome-toggle">展开其余 ${rest.length} 项耗时</button>`
        : ""
    }
  </div>`;
}

function optimizeStatsFromItems(items: OptimizeItem[]): OptimizeEffectStats {
  const stats: OptimizeEffectStats = {
    applied: 0,
    available: 0,
    recommendedApplied: 0,
    recommendedAvailable: 0,
    highEffectApplied: 0,
    highEffectAvailable: 0,
    servicesDisabled: 0,
    servicesAvailable: 0,
    pendingRestart: 0,
    backedUp: 0,
    byBenefit: {},
    byBenefitAvailable: {},
  };
  for (const item of items) {
    if (!item.available) continue;
    const benefit = item.benefit ?? "privacy";
    stats.available += 1;
    stats.byBenefitAvailable[benefit] = (stats.byBenefitAvailable[benefit] ?? 0) + 1;
    if (item.recommended) stats.recommendedAvailable += 1;
    if (item.effectiveness === "high") stats.highEffectAvailable += 1;
    if (item.id.startsWith("svc-")) stats.servicesAvailable += 1;
    if (item.backedUp) stats.backedUp += 1;
    if (item.state !== "applied") continue;
    stats.applied += 1;
    stats.byBenefit[benefit] = (stats.byBenefit[benefit] ?? 0) + 1;
    if (item.recommended) stats.recommendedApplied += 1;
    if (item.effectiveness === "high") stats.highEffectApplied += 1;
    if (item.id.startsWith("svc-")) stats.servicesDisabled += 1;
    if (item.requiresRestart) stats.pendingRestart += 1;
  }
  return stats;
}

/** 当前实际效果概览 + 本次执行前后的快照对比。 */
function optimizeEffectOverview(items: OptimizeItem[]): string {
  const stats = optimizeStatsFromItems(items);
  const before = state.perfOptOutcome?.effectBefore ?? null;
  const after = state.perfOptOutcome?.effectAfter ?? null;
  const benefitRows = OPT_BENEFIT_ORDER.map((id) => {
    const meta = OPT_BENEFIT_META[id];
    const total = stats.byBenefitAvailable[id] ?? 0;
    if (total === 0) return "";
    const applied = stats.byBenefit[id] ?? 0;
    const pct = Math.round((applied / total) * 100);
    return `<div class="perf-effect-benefit">
      <span class="perf-effect-benefit-name">${meta?.label ?? id}</span>
      <span class="perf-effect-bar"><i class="is-${meta?.tone ?? id}" style="width:${pct}%"></i></span>
      <span class="perf-effect-benefit-count">${applied}/${total}</span>
    </div>`;
  }).join("");
  let deltaHtml = "";
  if (before && after) {
    const changes: string[] = [];
    if (after.applied !== before.applied) {
      changes.push(`已生效 ${before.applied} → ${after.applied} 项`);
    }
    if (after.servicesDisabled !== before.servicesDisabled) {
      changes.push(`禁用服务 ${before.servicesDisabled} → ${after.servicesDisabled} 项`);
    }
    if (after.highEffectApplied !== before.highEffectApplied) {
      changes.push(`效果明显 ${before.highEffectApplied} → ${after.highEffectApplied} 项`);
    }
    if (after.recommendedApplied !== before.recommendedApplied) {
      changes.push(`推荐项 ${before.recommendedApplied} → ${after.recommendedApplied} 项`);
    }
    if (changes.length === 0) {
      changes.push("本次没有新增生效项：所选项目可能已处于目标值、被跳过或当前系统不适用");
    }
    deltaHtml = `<div class="perf-effect-delta">${icon("check")}<span>本次实际变化：${escapeHtml(
      changes.join(" · "),
    )}</span></div>`;
  }
  return `<div class="perf-effect-panel">
    <div class="perf-effect-head">
      <div><strong>当前实际效果</strong><span>只统计真正写入并回读一致的项目，不把隐私开关当性能提升</span></div>
      <span class="perf-effect-total">${stats.applied}/${stats.available} 已生效</span>
    </div>
    <div class="perf-effect-metrics">
      <div class="perf-effect-metric"><span>效果明显</span><strong>${stats.highEffectApplied}<small>/${stats.highEffectAvailable}</small></strong></div>
      <div class="perf-effect-metric"><span>推荐项</span><strong>${stats.recommendedApplied}<small>/${stats.recommendedAvailable}</small></strong></div>
      <div class="perf-effect-metric"><span>后台服务已禁用</span><strong>${stats.servicesDisabled}<small>/${stats.servicesAvailable}</small></strong></div>
      <div class="perf-effect-metric"><span>已设置待重启/重登录</span><strong>${stats.pendingRestart}</strong></div>
    </div>
    <div class="perf-effect-benefits">${benefitRows}</div>
    ${deltaHtml}
    <p class="perf-effect-note">${icon("info")}<span>界面动画、透明效果与后台服务对响应和资源占用更直接；隐私、通知与更新项主要减少打扰或控制更新行为，不等同于性能提升。策略多需重启、重新登录或重启资源管理器后完全生效。</span></p>
  </div>`;
}

/** 最近一次一键优化的结果摘要条（可关闭），应用成功后的生效时机一目了然。 */
function optimizeSummaryHtml(): string {
  const summary = state.perfOptimizeSummary;
  if (!summary) return "";
  const parts: string[] = [];
  if (summary.immediate > 0) parts.push(`${summary.immediate} 项立即生效`);
  if (summary.explorer > 0) parts.push(`${summary.explorer} 项需重启资源管理器`);
  if (summary.relogin > 0) parts.push(`${summary.relogin} 项需重新登录`);
  if (summary.restart > 0) parts.push(`${summary.restart} 项需重启生效`);
  const empty = summary.applied === 0;
  return `<div class="perf-opt-result${empty ? " is-muted" : ""}">
    ${icon("check")}
    <div>
      <strong>${empty ? "没有项目被改动" : `已应用 ${summary.applied} 项，开始生效`}</strong>
      <span>${
        empty
          ? "所选项目已处于优化状态、当前系统不适用或被跳过"
          : (parts.length > 0 ? parts.join(" · ") : "全部立即生效")
      }</span>
    </div>
    <button class="ghost-btn is-quiet" data-settings-action="perf-opt-summary-dismiss" data-focus-key="perf-opt-summary-dismiss" aria-label="关闭提示">${icon("close")}</button>
    ${state.perfOptOutcome ? optimizeOutcomeDetail(state.perfOptOutcome) : ""}
  </div>`;
}

const OPT_GROUPS: { id: string; title: string; note: string }[] = [
  { id: "safe", title: "安全项", note: "不改变系统功能，随时可还原" },
  { id: "advanced", title: "进阶项", note: "会关闭部分系统功能，按需选择" },
];

/** 类别 / 风险 / 搜索三重筛选；只影响渲染，不改动勾选状态。 */
function optimizeVisibleItems(): OptimizeItem[] {
  const query = state.perfOptQuery.trim().toLowerCase();
  return state.perfOptimize.filter((item) => {
    if (state.perfOptCategory !== "all" && item.category !== state.perfOptCategory) return false;
    if (state.perfOptRisk !== "all" && optimizeRiskMeta(item.risk).tone !== state.perfOptRisk) {
      return false;
    }
    if (query) {
      const haystack = `${item.name}\n${item.description}\n${item.impact}\n${optimizeBenefitLabel(
        item,
      )}\n${optimizeEffectivenessMeta(item).label}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

/** 筛选条与列表区域；搜索输入时不重建输入框本身，避免丢失焦点。 */
function optimizeListRegionHtml(): string {
  const items = state.perfOptimize;
  const visible = optimizeVisibleItems();
  const categoryChips = `<div class="chips perf-opt-cats">${OPT_CATEGORIES.map((option) => {
    const count =
      option.id === "all"
        ? items.length
        : items.filter((item) => item.category === option.id).length;
    return `<button class="chip${state.perfOptCategory === option.id ? " is-active" : ""}" data-settings-action="perf-opt-category" data-value="${option.id}" data-focus-key="perf-opt-cat-${option.id}">${option.label}<span class="chips-count">${count}</span></button>`;
  }).join("")}</div>`;
  const riskChips = `<div class="chips perf-risk-cats">${OPT_RISK_OPTIONS.map((option) => {
    const count =
      option.id === "all"
        ? items.length
        : items.filter((item) => optimizeRiskMeta(item.risk).tone === option.id).length;
    return `<button class="chip perf-risk-chip is-${option.id}${
      state.perfOptRisk === option.id ? " is-active" : ""
    }" data-settings-action="perf-opt-risk" data-value="${option.id}" data-focus-key="perf-opt-risk-${option.id}">${option.label}<span class="chips-count">${count}</span></button>`;
  }).join("")}</div>`;
  const groups = OPT_GROUPS.map((group) => {
    const list = visible.filter((item) => item.group === group.id);
    if (list.length === 0) return "";
    return `<div class="perf-opt-group">
      <div class="perf-opt-group-head"><strong>${group.title}</strong><span>${group.note}</span></div>
      <div class="perf-opt-list">${list.map(optimizeRow).join("")}</div>
    </div>`;
  }).join("");
  return `<div class="perf-opt-filters">${categoryChips}${riskChips}</div>
    ${groups}
    ${
      visible.length === 0
        ? `<div class="perf-empty-inline">${icon("info")}<span>没有符合当前筛选的优化项目，试试调整类别、风险或搜索词。</span></div>`
        : ""
    }`;
}

function optimizePresetBar(): string {
  if (!state.optPresets && state.optPresetsLoading) {
    return `<div class="perf-preset-bar"><span class="perf-preset-title">预设方案</span><span class="perf-preset-hint">正在读取…</span></div>`;
  }
  const presets = state.optPresets ?? [];
  if (presets.length === 0) return "";
  return `<div class="perf-preset-bar">
    <span class="perf-preset-title">预设方案</span>
    <div class="perf-preset-actions">${presets
      .map((preset) => {
        const riskMax = optimizeRiskMeta(preset.riskMax).tone;
        return `<button class="perf-preset is-${riskMax}" data-settings-action="opt-preset" data-value="${escapeHtml(
          preset.id,
        )}" title="${escapeHtml(preset.description)}"${
          state.optPresetBusy || state.perfOptimizeBusy ? " disabled" : ""
        }>${escapeHtml(preset.name)}<small>${preset.itemIds.length} 项</small></button>`;
      })
      .join("")}</div>
    <span class="perf-preset-hint">一键勾选，不会立即执行</span>
  </div>`;
}

function performanceOptimizeCard(): string {
  if (state.perfOptimizeError) {
    return perfState(`读取优化项失败：${state.perfOptimizeError}`, true, "perf-opt-refresh");
  }
  if (state.perfOptimizeLoading && state.perfOptimize.length === 0) {
    return perfState("正在读取系统优化项…", false, "perf-opt-refresh");
  }
  const items = state.perfOptimize;
  if (items.length === 0) return "";
  const selected = items.filter((item) => state.perfOptimizeSelected.has(item.id));
  const backed = items.filter((item) => item.backedUp);
  const hasAdmin = selected.some((item) => item.requiresAdmin);
  const pending = state.perfOptimizePending === "apply";
  const restorePending = state.perfOptimizePending === "restoreAll";
  const smartCount = items.filter(
    (item) =>
      item.available &&
      item.state !== "applied" &&
      item.state !== "unknown" &&
      item.recommended,
  ).length;
  const summary = optimizeSummaryHtml();
  return `<div class="perf-card perf-opt-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("zap")}<div><strong>一键优化（可撤销）</strong><p>每项写入前先备份原值，写入后回读校验，可单项或全部还原。智能优化只勾选效果明确、风险不超过中等的推荐项，不再把全部低风险开关都算进去。</p></div></div>
      <div class="perf-card-actions">
        <button class="primary-btn perf-opt-btn" data-settings-action="perf-opt-smart" data-focus-key="perf-opt-smart" title="只选择效果明确且风险不超过中等的推荐项目"${
          state.perfOptimizeBusy || smartCount === 0 ? " disabled" : ""
        }>${
          state.perfOptimizeBusy
            ? "正在优化…"
            : pending
              ? `确认智能优化 ${smartCount} 项`
              : `智能优化（${smartCount} 项）`
        }</button>
      </div>
    </div>
    ${optimizePresetBar()}
    <div class="perf-opt-toolbar">
      <span>智能优化已改为只勾选推荐项；也可以在下方按类别、实际效果和风险手动勾选。</span>
      <div>
        <button class="ghost-btn" data-settings-action="perf-opt-select-safe"${
          state.perfOptimizeBusy ? " disabled" : ""
        }>选中推荐项</button>
        <button class="primary-btn perf-opt-btn" data-settings-action="perf-opt-apply" data-focus-key="perf-opt-apply"${
          state.perfOptimizeBusy || selected.length === 0 ? " disabled" : ""
        }>${
          state.perfOptimizeBusy
            ? "正在应用…"
            : pending
              ? `确认应用 ${selected.length} 项`
              : `应用选中项（${selected.length}）`
        }</button>
      </div>
    </div>
    ${optimizeEffectOverview(items)}
    <div class="perf-opt-search-row">
      <input class="perf-opt-search" type="search" data-opt-search data-focus-key="opt-search" placeholder="搜索名称、描述、收益方向或效果" value="${escapeHtml(
        state.perfOptQuery,
      )}" aria-label="搜索优化项">
      <span class="perf-opt-search-hint">筛选不影响已勾选项</span>
    </div>
    ${summary}
    <div id="opt-list-region">${optimizeListRegionHtml()}</div>
    <div class="perf-opt-foot">
      <span>${
        backed.length > 0 ? `已记录 ${backed.length} 项的原始值，可随时还原` : "还没有应用任何优化项"
      }${hasAdmin ? " · 系统级项目需要管理员权限" : ""}</span>
      ${
        backed.length > 0
          ? `<button class="ghost-btn${restorePending ? " is-confirming" : ""}" data-settings-action="perf-opt-restore-all" data-focus-key="perf-opt-restore-all"${
              state.perfOptimizeBusy ? " disabled" : ""
            }>${restorePending ? "确认全部还原" : "全部还原"}</button>`
          : ""
      }
    </div>
    <div class="perf-note">${icon("info")}<span>只修改策略键，不卸载组件、不关闭服务，也不改文件权限。每项写入后都会回读校验，读回值不一致会自动回滚，不会只改界面；标注「不适用」的项目在当前系统版本上不会被系统读取。还原只写回被启点备份过的值。</span></div>
  </div>`;
}

function performanceTempCategory(row: PerfTempCategory): string {
  const selected = state.perfTempSelected.has(row.id);
  const disabled = !row.accessible || row.bytes === 0;
  const description = PERF_TEMP_DESCRIPTIONS[row.id] ?? "临时文件目录。";
  return `<div class="perf-temp-row${row.accessible ? "" : " is-unavailable"}">
    <button class="perf-check" role="checkbox" aria-checked="${selected}" aria-label="选择 ${escapeHtml(
      row.name,
    )}" data-settings-action="perf-toggle-category" data-category="${row.id}"${
      disabled ? " disabled" : ""
    }>${icon("check")}</button>
    <div class="perf-temp-copy">
      <div class="perf-temp-name">${escapeHtml(row.name)}</div>
      <div class="perf-temp-desc">${escapeHtml(description)}</div>
      <div class="perf-temp-path" title="${escapeHtml(row.path)}">${escapeHtml(row.path || "路径不可用")}</div>
      ${
        !row.accessible
          ? `<div class="perf-temp-error">${icon("info")}${escapeHtml(
              row.error || "目录不可访问，可能需要管理员权限",
            )}</div>`
          : row.errors > 0
            ? `<div class="perf-temp-error">${icon("info")}发现 ${row.errors} 个无法访问的文件或目录${
                row.error ? `：${escapeHtml(row.error)}` : "，可能需要管理员权限"
              }</div>`
            : ""
      }
    </div>
    <div class="perf-temp-size">
      <strong>${row.accessible ? formatBytes(row.bytes) : "—"}</strong>
      <span>${row.accessible ? `${row.files} 个文件` : "不可访问"}</span>
    </div>
  </div>`;
}

function performanceTempCard(): string {
  const scan = state.perfTempScan;
  const selected = scan?.categories.filter(
    (category) => state.perfTempSelected.has(category.id) && category.accessible,
  ) ?? [];
  const selectedBytes = selected.reduce((sum, category) => sum + category.bytes, 0);
  const pending = state.perfPendingClean === "selected";
  return `<div class="perf-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("trash")}<div><strong>临时文件清理</strong><p>${
        scan?.categories.length ?? 36
      } 个清理位置：系统临时文件、更新缓存、浏览器 / 开发工具 / 聊天软件 / 显卡缓存、转储与旧系统目录。缓存类不受保留期限制，删掉会自动重建。</p></div></div>
      <div class="perf-card-actions">
        <div class="chips perf-day-chips">${[7, 30, 90]
          .map(
            (days) =>
              `<button class="chip${state.perfTempDays === days ? " is-active" : ""}" data-settings-action="perf-temp-days" data-value="${days}" data-focus-key="perf-days-${days}">${days} 天</button>`,
          )
          .join("")}</div>
        <button class="ghost-btn" data-settings-action="perf-temp-scan" data-focus-key="perf-scan"${
          state.perfTempLoading ? " disabled" : ""
        }>${state.perfTempLoading ? "扫描中…" : "扫描"}</button>
      </div>
    </div>
    ${
      state.perfTempError
        ? perfState(`扫描失败：${state.perfTempError}`, true, "perf-temp-scan")
        : state.perfTempLoading && !scan
          ? perfState("正在扫描临时文件…")
          : scan
            ? `<div class="perf-scan-summary"><span>共发现 <strong>${formatBytes(
                scan.totalBytes,
              )}</strong> · ${scan.totalFiles} 个文件 · 日志按 ${scan.days} 天，缓存与转储全部清理，回收站按全部</span><span>${selected.length} 项已选择</span></div>
              <div class="perf-temp-list">${scan.categories
                .map(performanceTempCategory)
                .join("")}</div>
              <div class="perf-clean-actions">
                <span>选中 ${formatBytes(selectedBytes)}${scan.totalFiles === 0 ? " · 当前没有可清理文件" : ""}</span>
                <div class="perf-clean-bulk">
                  <button class="ghost-btn" data-settings-action="perf-temp-select-all"${
                    state.perfTempBusy ? " disabled" : ""
                  }>全选可清理</button>
                  <button class="ghost-btn" data-settings-action="perf-temp-select-none"${
                    state.perfTempBusy || selected.length === 0 ? " disabled" : ""
                  }>清空选择</button>
                </div>
                <button class="mini-danger${pending ? " is-confirming" : ""}" data-settings-action="perf-clean-selected" data-focus-key="perf-clean-selected"${
                  state.perfTempBusy || selected.length === 0 ? " disabled" : ""
                }>${state.perfTempBusy ? "清理中…" : pending ? "确认清理" : "清理选中"}</button>
              </div>`
            : `<div class="perf-empty-scan">${icon("info")}<span>点击“扫描”查看可清理内容。日志按 ${state.perfTempDays} 天保留，缓存、转储与 Windows.old 会全部计入。扫描只读，不会删除任何内容。</span></div>`
    }
  </div>`;
}

function performanceCleanReport(): string {
  const result = state.perfLastClean;
  if (!result) return "";
  const pendingBytes = result.pendingBytes ?? 0;
  const remainingBytes = result.remainingBytes ?? 0;
  const remainingFiles = result.remainingFiles ?? 0;
  const diskBefore = result.diskFreeBefore ?? 0;
  const diskAfter = result.diskFreeAfter ?? 0;
  const actualDelta = diskAfter - diskBefore;
  const rows = result.categories
    .filter(
      (category) =>
        category.freedBytes > 0 ||
        (category.pendingBytes ?? 0) > 0 ||
        (category.remainingBytes ?? 0) > 0 ||
        category.failed > 0 ||
        Boolean(category.error),
    )
    .map((category) => {
      const pendingBytes = category.pendingBytes ?? 0;
      const remainingBytes = category.remainingBytes ?? 0;
      const remainingFiles = category.remainingFiles ?? 0;
      const hasIssue = category.failed > 0 || remainingBytes > 0;
      const detail = [
        category.freedBytes > 0 ? `立即释放 ${formatBytes(category.freedBytes)}` : "",
        pendingBytes > 0 ? `重启后释放 ${formatBytes(pendingBytes)}` : "",
        remainingBytes > 0 ? `剩余 ${formatBytes(remainingBytes)}（${remainingFiles} 个文件）` : "",
        category.failed > 0 ? `${category.failed} 项失败` : "",
        category.error && hasIssue ? category.error : "",
      ]
        .filter(Boolean)
        .join(" · ");
      return `<div class="perf-clean-report-row${hasIssue ? " is-warn" : ""}">
        <span class="perf-clean-report-name">${escapeHtml(category.name)}</span>
        <span class="perf-clean-report-detail">${escapeHtml(
          detail || (remainingBytes === 0 ? "已清理干净" : "仍有残留"),
        )}</span>
      </div>`;
    })
    .join("");
  return `<div class="perf-clean-report">
    <div class="perf-clean-report-head">${icon("shield")}<strong>清理结果与复扫</strong><span>已重新扫描并核对剩余内容</span></div>
    <div class="perf-scan-summary">
      <span>立即释放 <strong>${formatBytes(result.freedBytes)}</strong> · ${result.files} 个文件</span>
      <span>重启后释放 ${formatBytes(pendingBytes)}（${result.pendingReboot} 个对象） · 复扫剩余 ${formatBytes(
        remainingBytes,
      )}（${remainingFiles} 个文件）${
        result.failed > 0 ? ` · ${result.failed} 项失败` : ""
      }</span>
    </div>
    ${
      diskBefore > 0 && diskAfter > 0
        ? `<div class="perf-clean-verify${actualDelta < 0 ? " is-warn" : ""}">${icon(
            "hard-drive",
          )}<span>系统盘可用空间 ${formatBytes(diskBefore)} → ${formatBytes(diskAfter)}（${
            actualDelta > 0
              ? `实际增加 ${formatBytes(actualDelta)}`
              : actualDelta < 0
                ? `实际减少 ${formatBytes(-actualDelta)}`
                : "基本持平"
          }）；实际可用空间会受其它程序写入、系统缓存与待重启删除影响，与「立即释放」统计可能存在差异。</span></div>`
        : ""
    }
    ${rows ? `<div class="perf-clean-report-list">${rows}</div>` : ""}
  </div>`;
}

function diskParentPath(current: string): string | null {
  const trimmed = current.replace(/[\\/]+$/, "");
  if (!trimmed || /^[A-Za-z]:$/.test(trimmed)) return null;
  const index = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  if (index <= 0) return null;
  const parent = trimmed.slice(0, index);
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
}

/** 磁盘空间分析：系统盘目录、根目录文件与最大文件排行（“空间去哪了”）。 */
function performanceUsageCard(): string {
  const scan = state.diskUsage;
  const largeFiles = scan?.largeFiles ?? [];
  const currentPath = scan?.currentPath ?? (scan ? `${scan.drive}\\` : "");
  const parent = currentPath ? diskParentPath(currentPath) : null;
  return `<div class="perf-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("hard-drive")}<div><strong>磁盘空间分析</strong><p>找出系统盘里真正占用空间的大目录与大文件；点击目录名称可逐层查看，文件夹图标可定位到资源管理器。</p></div></div>
      <button class="ghost-btn" data-settings-action="perf-disk-scan" data-focus-key="perf-disk-scan"${
        state.diskUsageLoading ? " disabled" : ""
      }>${state.diskUsageLoading ? "分析中…" : scan ? "重新分析" : "分析"}</button>
    </div>
    ${
      state.diskUsageError && !scan
        ? perfState(`磁盘分析失败：${state.diskUsageError}`, true, "perf-disk-scan")
        : state.diskUsageLoading && !scan
          ? perfState("正在统计目录与大文件占用，大容量磁盘可能需要一点时间…")
          : scan
            ? `<div class="perf-scan-summary"><span>${escapeHtml(
                scan.drive,
              )} 盘已用 <strong>${formatBytes(scan.usedBytes)}</strong> / ${formatBytes(
                scan.totalBytes,
              )}</span><span class="perf-usage-path">${escapeHtml(currentPath)}${
                parent
                  ? `<button class="ghost-btn perf-usage-up" data-settings-action="perf-disk-up" data-focus-key="perf-disk-up">返回上级</button>`
                  : ""
              }</span></div>
              ${
                state.diskUsageError
                  ? `<div class="background-note is-warn">${icon("info")}<span>${escapeHtml(state.diskUsageError)}</span></div>`
                  : ""
              }
              ${
                scan.entries.length > 0
                  ? `<div class="perf-usage-list">${scan.entries
                      .slice(0, 12)
                      .map((entry) => {
                        const width = scan.usedBytes
                          ? Math.max(2, Math.min(100, (entry.bytes / scan.usedBytes) * 100))
                          : 0;
                        const nameHtml = entry.isFile
                          ? `<span class="perf-usage-name" title="${escapeHtml(entry.path)}">${escapeHtml(
                              entry.name,
                            )}<span class="perf-usage-tag">文件</span></span>`
                          : `<button class="perf-usage-name perf-usage-enter" data-settings-action="perf-disk-enter" data-path="${escapeHtml(
                              entry.path,
                            )}" title="${escapeHtml(entry.path)}（点击查看子目录）">${escapeHtml(
                              entry.name,
                            )}</button>`;
                        return `<div class="perf-usage-row">
                          <div class="perf-usage-head">
                            ${nameHtml}
                            <span class="perf-usage-meta">${formatBytes(entry.bytes)}${
                              entry.isFile ? "" : ` · ${entry.files.toLocaleString("zh-CN")} 个文件`
                            }</span>
                            <button class="ghost-btn cleanup-icon-btn perf-usage-open" data-settings-action="perf-disk-reveal" data-path="${escapeHtml(
                              entry.path,
                            )}" title="打开所在位置" aria-label="打开 ${escapeHtml(entry.name)} 所在位置">${icon("folder")}</button>
                          </div>
                          <div class="perf-meter perf-usage-meter"><span style="width:${width.toFixed(1)}%"></span></div>
                        </div>`;
                      })
                      .join("")}</div>`
                  : `<div class="perf-empty-scan">${icon("info")}<span>当前目录没有可统计的子目录或文件。</span></div>`
              }
              ${
                largeFiles.length > 0
                  ? `<div class="perf-large-title">${icon("doc")}<span>最大文件</span><small>当前目录下发现的前 ${largeFiles.length} 个大文件</small></div>
                     <div class="perf-large-list">${largeFiles
                       .map(
                         (file) => `<div class="perf-large-row">
                           <div class="perf-large-copy">
                             <strong title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</strong>
                             <span title="${escapeHtml(file.path)}">${escapeHtml(file.path)}</span>
                           </div>
                           <span class="perf-large-size">${formatBytes(file.bytes)}</span>
                           <button class="ghost-btn cleanup-icon-btn perf-usage-open" data-settings-action="perf-disk-reveal" data-path="${escapeHtml(
                             file.path,
                           )}" title="打开所在位置" aria-label="打开 ${escapeHtml(file.name)} 所在位置">${icon("folder")}</button>
                         </div>`,
                       )
                       .join("")}</div>`
                  : ""
              }
              <div class="perf-note">${icon("info")}<span>统计当前目录的子目录、文件与最大文件，只读不会改动任何文件；点击目录名称可继续进入子目录，点击文件夹图标可定位到资源管理器。Windows.old 可在上方临时文件清理中勾选，hiberfil.sys 可在「休眠与快速启动」卡片中关闭休眠释放。</span></div>`
            : perfState("点击“分析”查看系统盘被什么占用了。分析只读，不会删除任何文件。")
    }
  </div>`;
}

async function revealDiskPath(path: string): Promise<void> {
  try {
    await api.performanceDiskReveal(path);
  } catch (error) {
    showToast(`无法打开位置：${String(error)}`, "error");
  }
}

async function loadDiskUsage(force = false, path?: string): Promise<void> {
  if (!moduleReady("optimize") || state.diskUsageLoading) return;
  if (path !== undefined) {
    state.diskUsage = null;
  }
  state.diskUsageLoading = true;
  state.diskUsageError = null;
  refreshActive();
  try {
    state.diskUsage = await api.performanceDiskUsage(undefined, force, path);
  } catch (error) {
    state.diskUsageError = String(error);
  } finally {
    state.diskUsageLoading = false;
    refreshActive();
  }
}

function performancePowerCard(): string {
  const power = state.optPower;
  const current = power?.guid ?? "";
  const currentName = power?.name ?? "读取中";
  return `<div class="perf-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("power")}<div><strong>电源计划</strong><p>当前：${escapeHtml(
        currentName,
      )}。高性能与卓越性能会增加耗电和发热，笔记本建议均衡或省电。</p></div></div>
    </div>
    <div class="perf-power-options">${PERF_POWER_PLANS.map((plan) => {
      // 卓越性能激活后 GUID 是系统新建的真实方案，按名称匹配当前档位。
      const active =
        current.toLowerCase() === plan.guid ||
        (plan.ultimate && currentName.includes("卓越性能"));
      return `<button class="perf-power-option${active ? " is-active" : ""}" aria-pressed="${active}" data-settings-action="perf-power" data-guid="${
        plan.guid
      }" data-focus-key="perf-power-${plan.guid}"${
        state.perfPowerBusy ? " disabled" : ""
      }>
        <span class="perf-power-name">${plan.name}${active ? `<span class="perf-current">当前</span>` : ""}</span>
        <span class="perf-power-desc">${plan.desc}</span>
      </button>`;
    }).join("")}</div>
    <div class="perf-note">${icon("info")}<span>切换使用 Windows 自带的 powercfg，操作后立即生效；可随时切回均衡。卓越性能是系统隐藏方案，首次启用会自动创建；部分设备可能没有高性能计划。</span></div>
  </div>`;
}

function performanceHibernateCard(): string {
  const info = state.optHibernate;
  const confirm = state.optHibernateConfirm;
  let body = "";
  if (state.optHibernateError && !info) {
    body = perfState(`读取休眠状态失败：${state.optHibernateError}`, true, "perf-hibernate-refresh");
  } else if (!info) {
    body = perfState("正在读取休眠状态…", false, "perf-hibernate-refresh");
  } else {
    const enabled = info.enabled;
    const disabled = state.optHibernateBusy || !info.elevated;
    const actionLabel = state.optHibernateBusy
      ? enabled
        ? "关闭中…"
        : "开启中…"
      : enabled
        ? confirm
          ? "确认关闭休眠"
          : "关闭休眠并释放空间"
        : "重新开启休眠";
    body = `<div class="perf-hibernate-status ${enabled ? "is-on" : "is-off"}">
      <div class="perf-hibernate-copy">
        <strong>${enabled ? "休眠已开启" : "休眠已关闭"}</strong>
        <span>${
          enabled
            ? `hiberfil.sys 占用 ${formatBytes(info.hiberfilBytes)} · 系统盘可用 ${formatBytes(
                info.diskFreeBytes,
              )}`
            : `未占用 hiberfil.sys · 系统盘可用 ${formatBytes(info.diskFreeBytes)}`
        }</span>
        ${
          !info.elevated
            ? "<small>当前不是管理员权限，修改休眠设置需以管理员身份重新打开启点。</small>"
            : ""
        }
      </div>
      <button class="${
        enabled && confirm ? "mini-danger is-confirming" : enabled ? "ghost-btn" : "primary-btn"
      }" data-settings-action="perf-hibernate-toggle" data-focus-key="perf-hibernate-toggle"${
        disabled ? " disabled" : ""
      }${
        !info.elevated ? ' title="需要管理员权限"' : ""
      }>${actionLabel}</button>
    </div>`;
  }
  return `<div class="perf-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("power")}<div><strong>休眠与快速启动</strong><p>休眠会生成 hiberfil.sys 占用系统盘空间；关闭休眠可释放该文件，同时会关闭快速启动与混合睡眠，需要时可重新开启。</p></div></div>
      <button class="ghost-btn" data-settings-action="perf-hibernate-refresh" data-focus-key="perf-hibernate-refresh"${
        state.optHibernateLoading ? " disabled" : ""
      }>${state.optHibernateLoading ? "读取中…" : "刷新"}</button>
    </div>
    ${body}
    <div class="perf-note">${icon("info")}<span>修改使用 Windows 自带 powercfg /hibernate，并回读注册表与 hiberfil.sys 核对是否生效；关闭休眠不会删除个人文件，只释放休眠镜像并关闭快速启动 / 混合睡眠。</span></div>
  </div>`;
}

function dnsPresetName(id: string): string {
  return OPT_DNS_PRESETS.find((option) => option.id === id)?.label ?? id;
}

function networkDiagHtml(): string {
  const report = state.optDiag;
  if (!report) return "";
  const okCount = report.probes.filter((probe) => probe.ok).length;
  const allOk = okCount === report.probes.length;
  return `<div class="perf-diag is-${allOk ? "ok" : "warn"}">
    <div class="perf-diag-head">${icon(allOk ? "check" : "info")}<span>${
      allOk ? "网络基本正常，可以正常上网" : `${okCount}/${report.probes.length} 项正常，部分目标不可达`
    }</span></div>
    <div class="perf-diag-list">${report.probes
      .map(
        (probe) =>
          `<div class="perf-diag-row${probe.ok ? "" : " is-fail"}">
        <span class="perf-diag-name">${escapeHtml(probe.label)}</span>
        <span class="perf-diag-value">${
          probe.target === "resolve"
            ? probe.ok
              ? probe.ms !== null && probe.ms !== undefined
                ? `解析成功 · ${probe.ms} ms`
                : "解析成功"
              : "解析失败"
            : probe.ok && probe.ms !== null && probe.ms !== undefined
              ? `${probe.ms} ms`
              : "超时/失败"
        }</span>
      </div>`,
      )
      .join("")}</div>
  </div>`;
}

function networkBenchHtml(): string {
  const report = state.optDnsBench;
  if (!report) {
    return state.optDnsBenchError
      ? `<div class="perf-diag is-warn"><div class="perf-diag-head">${icon("info")}<span>${escapeHtml(
          state.optDnsBenchError,
        )}</span></div></div>`
      : "";
  }
  const entries = [...report.entries].sort((a, b) => {
    const okDiff = Number(b.ok) - Number(a.ok);
    if (okDiff !== 0) return okDiff;
    const aMs = a.ms ?? Number.POSITIVE_INFINITY;
    const bMs = b.ms ?? Number.POSITIVE_INFINITY;
    return aMs - bMs;
  });
  const fastest = entries.find((entry) => entry.ok && entry.ms !== null && entry.ms !== undefined) ?? null;
  const hasAny = entries.some((entry) => entry.ms !== null && entry.ms !== undefined);
  return `<div class="perf-diag is-${fastest ? "ok" : "warn"}">
    <div class="perf-diag-head">${icon(fastest ? "check" : "info")}<span>${
      fastest
        ? `公共 DNS 测速：${escapeHtml(fastest.name)} 最快（${fastest.ms} ms）`
        : hasAny
          ? "公共 DNS 测速：部分节点超时"
          : "公共 DNS 测速：全部节点无响应"
    }</span>${
      fastest && state.optDnsPreset !== fastest.id
        ? `<button class="ghost-btn is-accent perf-bench-use" data-settings-action="perf-dns-preset" data-value="${escapeHtml(
            fastest.id,
          )}"${state.optDnsBusy ? " disabled" : ""}>选用${escapeHtml(fastest.name)}</button>`
        : ""
    }</div>
    <div class="perf-diag-list">${entries
      .map((entry) => {
        const available = entry.ms !== null && entry.ms !== undefined;
        const value = available
          ? `${entry.ms} ms${entry.ok ? "" : ` · ${entry.success}/${entry.total} 成功`}`
          : escapeHtml(entry.error ?? "无响应");
        return `<div class="perf-diag-row${available ? "" : " is-fail"}">
        <span class="perf-diag-name">${escapeHtml(entry.name)}${
          entry.id === fastest?.id ? '<span class="perf-bench-best">最快</span>' : ""
        }</span>
        <span class="perf-diag-value">${value}</span>
      </div>`;
      })
      .join("")}</div>
    <div class="perf-bench-meta">直接向公共 DNS 查询 ${entries[0]?.total ?? 3} 个常见域名的平均耗时，越小越快，仅作当前网络下的参考。</div>
  </div>`;
}

function performanceNetworkCard(): string {
  const dns = state.optDns;
  const backup = dns?.backup ?? null;
  const activePreset = dns?.activePreset ?? null;
  const hasBackup = backup !== null;
  const lastActionAuto = backup?.preset === "auto";
  const autoAlreadyApplied = lastActionAuto || (!hasBackup && activePreset === null);
  const busy = state.optDnsBusy || state.perfDnsBusy;
  const addr =
    dns && dns.interfaces.length > 0
      ? dns.interfaces
          .map(
            (iface) =>
              `${escapeHtml(iface.alias) || `接口 ${iface.index}`}：${iface.servers.join(" / ")}`,
          )
          .join("；")
      : "";
  const applyLabel =
    state.optDnsPreset === "auto"
      ? autoAlreadyApplied
        ? "当前已是自动获取"
        : "恢复自动获取"
      : `应用${dnsPresetName(state.optDnsPreset)}`;
  return `<div class="perf-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("globe")}<div><strong>网络优化</strong><p>网页打不开或解析异常时先点「网络诊断」；需要稳定 DNS 时先测速再选定档位一键切换，切换后立即回读校验，随时可还原。切换需要管理员权限。</p></div></div>
      <button class="ghost-btn" data-settings-action="perf-dns" data-focus-key="perf-dns"${
        state.perfDnsBusy ? " disabled" : ""
      }>${state.perfDnsBusy ? "刷新中…" : "刷新 DNS 缓存"}</button>
    </div>
    <div class="perf-dns">
      <div class="perf-dns-head">
        <span>当前 DNS${activePreset ? `：${dnsPresetName(activePreset)}（实际生效）` : ""}${
          hasBackup ? " · 已备份原配置" : ""
        }</span>
        ${
          hasBackup
            ? `<button class="ghost-btn is-accent" data-settings-action="perf-dns-restore" data-focus-key="perf-dns-restore"${
                busy ? " disabled" : ""
              }>${state.optDnsBusy ? "还原中…" : "还原 DNS"}</button>`
            : `<span class="perf-dns-default">${
                state.optDnsLoading ? "读取中…" : activePreset ? "可随时恢复自动获取" : "DHCP 自动获取"
              }</span>`
        }
      </div>
      <div class="perf-dns-addr">${
        state.optDnsLoading
          ? ""
          : state.optDnsError
            ? `<span class="perf-dns-err">${escapeHtml(state.optDnsError)}</span>`
            : addr
      }</div>
      <div class="perf-dns-presets">${OPT_DNS_PRESETS.map((option) => {
        const active = state.optDnsPreset === option.id;
        return `<button class="perf-power-option${active ? " is-active" : ""}" aria-pressed="${active}" data-settings-action="perf-dns-preset" data-value="${option.id}" data-focus-key="perf-dns-preset-${option.id}"${
          busy ? " disabled" : ""
        }>
          <span class="perf-power-name">${option.label}${active ? '<span class="perf-current">当前</span>' : ""}</span>
          <span class="perf-power-desc">${
            option.primary ? `${option.primary} · ${option.secondary}` : "使用路由器分配的 DNS"
          }</span>
        </button>`;
      }).join("")}</div>
      <div class="perf-dns-actions">
        <button class="primary-btn" data-settings-action="perf-dns-apply" data-focus-key="perf-dns-apply"${
          busy || (state.optDnsPreset === "auto" && autoAlreadyApplied) ? " disabled" : ""
        }>${state.optDnsBusy ? "切换中…" : applyLabel}</button>
        <button class="ghost-btn" data-settings-action="perf-dns-diag" data-focus-key="perf-dns-diag"${
          state.optDiagBusy ? " disabled" : ""
        }>${state.optDiagBusy ? "诊断中…" : "网络诊断"}</button>
        <button class="ghost-btn" data-settings-action="perf-dns-bench" data-focus-key="perf-dns-bench"${
          state.optDnsBenchBusy ? " disabled" : ""
        }>${state.optDnsBenchBusy ? "测速中…" : "DNS 解析测速"}</button>
      </div>
      ${networkBenchHtml()}
      ${state.optDiag ? networkDiagHtml() : ""}
    </div>
    <div class="perf-note">${icon("info")}<span>切换前会备份当前配置，切换后立即回读校验接口 DNS 是否生效，原配置随时可还原；诊断与测速只发网络探测、不改设置。切换后建议点「刷新 DNS 缓存」让新地址立即生效。</span></div>
  </div>`;
}

function performanceModuleFooter(): string {
  const status = state.perfStatus;
  if (!status) return "";
  const pending = state.perfPendingUninstall;
  return `<div class="perf-module-footer">
    <div class="perf-module-info">${icon("box")}<div><strong>体检模块 v${escapeHtml(
      status.installedVersion ?? status.availableVersion,
    )}</strong><span>安装于 ${formatPerfDate(status.installedAt)} · 模块清单 ${formatBytes(
      status.sizeBytes,
    )} · 功能代码随主程序内置 · 0 常驻内存</span><span class="perf-module-path" title="${escapeHtml(
      status.path ?? "",
    )}">${escapeHtml(status.path ?? "")}</span></div></div>
    <button class="mini-danger${pending ? " is-confirming" : ""}" data-settings-action="perf-uninstall" data-focus-key="perf-uninstall"${
      state.perfUninstalling ? " disabled" : ""
    }>${state.perfUninstalling ? "卸载中…" : pending ? "确认卸载" : "卸载模块"}</button>
    <div class="perf-uninstall-note">卸载只会删除模块清单和状态，体检评分与历史记录保留；已应用的优化项归属「系统优化」插件，不受影响。</div>
  </div>`;
}

function optimizeModuleFooter(): string {
  const status = moduleStatus("optimize");
  if (!status) return "";
  return `<div class="perf-module-footer">
    <div class="perf-module-info">${icon("box")}<div><strong>优化模块 v${escapeHtml(
      status.version,
    )}</strong><span>安装于 ${formatPerfDate(status.installedAt)} · 模块清单 ${formatBytes(
      status.sizeBytes,
    )} · 功能代码随主程序内置 · 0 常驻内存</span></div></div>
    <button class="mini-danger${state.modulePendingUninstall === "optimize" ? " is-confirming" : ""}" data-settings-action="module-uninstall" data-value="optimize" data-focus-key="opt-uninstall"${
      state.moduleBusy === "optimize" ? " disabled" : ""
    }>${state.moduleBusy === "optimize" ? "卸载中…" : state.modulePendingUninstall === "optimize" ? "确认卸载" : "卸载模块"}</button>
    <div class="perf-uninstall-note">卸载只删除模块清单和状态；已应用的注册表优化不会自动回滚，可重装后在“一键优化”里还原，已清理的临时文件不会恢复。</div>
  </div>`;
}

function optimizeMemoryCard(): string {
  return `<div class="perf-card">
    <div class="perf-card-head">
      <div class="perf-card-title">${icon("cpu")}<div><strong>深层内存清理</strong><p>清空 Windows 待机页、低优先级待机页与已修改页面列表，释放物理内存，不关闭应用。需要管理员权限。</p></div></div>
      <button class="ghost-btn" data-settings-action="memory-purge" data-focus-key="opt-memory-purge"${
        state.memoryPurgeBusy ? " disabled" : ""
      }>${state.memoryPurgeBusy ? "正在清理…" : "清理系统缓存与待机列表"}</button>
    </div>
  </div>`;
}

function performanceDashboard(): string {
  const updatedAt = state.perfSystemAt
    ? new Intl.DateTimeFormat("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(state.perfSystemAt)
    : "";
  return `<div class="settings-section perf-shell">
    <div class="perf-head">
      <div>
        <h3 class="settings-section-title">系统体检</h3>
        <p class="background-lead">模块已安装 · 只体检不优化 · 按需读取 · 无后台进程${
          updatedAt ? ` · 上次体检 ${updatedAt}` : ""
        }</p>
      </div>
      <div class="perf-head-actions">
        ${performancePrivilegeBadge()}
        <button class="ghost-btn" data-settings-action="perf-copy-report" data-focus-key="perf-copy-report"${
          state.perfSystem ? "" : " disabled"
        }>${icon("doc")}复制报告</button>
        <button class="ghost-btn" data-settings-action="perf-refresh" data-focus-key="perf-refresh">${
          icon("refresh")
        }刷新</button>
      </div>
    </div>
    ${performanceMetrics()}
    ${performanceScoreCard()}
    ${performanceCompareCard()}
    ${performanceChecksCard()}
    ${performanceDiskCard()}
    ${performanceHogsCard()}
    ${performanceHistoryCard()}
    ${performanceModuleFooter()}
  </div>`;
}

function optimizeDashboard(): string {
  return `<div class="settings-section perf-shell">
    <div class="perf-head">
      <div>
        <h3 class="settings-section-title">系统优化</h3>
        <p class="background-lead">模块已安装 · 参考 Winhance 优化分类 · 动作与体检分开 · 无后台进程</p>
      </div>
      <div class="perf-head-actions">
        ${performancePrivilegeBadge()}
        <button class="ghost-btn" data-settings-action="opt-refresh" data-focus-key="opt-refresh">${
          icon("refresh")
        }刷新</button>
      </div>
    </div>
    ${performanceOptimizeCard()}
    ${optimizeHistoryCard()}
    ${performanceSafeClean()}
    ${performanceTempCard()}
    ${performanceCleanReport()}
    ${performanceUsageCard()}
    ${optimizeMemoryCard()}
    ${performancePowerCard()}
    ${performanceHibernateCard()}
    ${performanceNetworkCard()}
    ${optimizeModuleFooter()}
  </div>`;
}

function performancePanel(): string {
  if (state.perfStatusError) {
    return perfState(`读取性能模块失败：${state.perfStatusError}`, true);
  }
  if (!moduleReady("performance")) {
    return `<div class="settings-section">${performanceInstallCard()}</div>`;
  }
  return performanceDashboard();
}

function optimizePanel(): string {
  if (!moduleReady("optimize")) {
    return `<div class="settings-section">${optimizeInstallCard()}</div>`;
  }
  return optimizeDashboard();
}

function performancePrivilegeBadge(): string {
  if (state.elevated === null) return "";
  return `<span class="perf-privilege is-${state.elevated ? "ok" : "warn"}">${
    state.elevated
      ? "管理员权限"
      : "普通权限 · 系统级清理（Windows 临时文件、更新缓存）会受限，可在设置里以管理员身份重启"
  }</span>`;
}

async function loadPerformanceStatus(compare = false): Promise<void> {
  if (state.perfStatusLoading || !moduleReady("performance")) return;
  state.perfStatusLoading = true;
  state.perfStatusError = null;
  refreshActive();
  try {
    if (state.elevated === null) {
      api
        .elevatedStatus()
        .then((elevated) => {
          state.elevated = elevated;
          refreshActive();
        })
        .catch(() => {
          state.elevated = false;
          refreshActive();
        });
    }
    const status = await api.performanceModuleStatus();
    state.perfStatus = status;
    if (!status.installed) {
      state.perfSystem = null;
      state.perfSystemError = null;
      state.perfSystemAt = null;
      state.perfPrevious = null;
      state.perfPreviousAt = null;
      state.perfTempScan = null;
      state.perfLastClean = null;
      state.perfTempSelected = new Set<string>();
      state.perfOptimize = [];
      state.perfOptimizeError = null;
      state.perfOptimizeSelected = new Set<string>();
      state.perfOptimizeTouched = false;
    }
  } catch (error) {
    state.perfStatusError = String(error);
  } finally {
    state.perfStatusLoading = false;
    refreshActive();
    if (state.perfStatus?.installed) {
      void loadPerformanceSystem(compare);
      void loadPerformanceOptimize();
    }
  }
}

async function loadPerformanceSystem(compare = false): Promise<void> {
  if (!moduleReady("performance") || state.perfSystemLoading) return;
  state.perfSystemLoading = true;
  state.perfSystemError = null;
  refreshActive();
  try {
    const previous = compare ? state.perfSystem : null;
    const previousAt = compare ? state.perfSystemAt : null;
    const next = await api.performanceSystemInfo();
    if (previous) {
      state.perfPrevious = previous;
      state.perfPreviousAt = previousAt;
    }
    state.perfSystem = next;
    state.perfSystemAt = Date.now();
  } catch (error) {
    state.perfSystemError = String(error);
  } finally {
    state.perfSystemLoading = false;
    refreshActive();
  }
}

async function installPerformance(): Promise<void> {
  if (state.perfInstalling) return;
  state.perfInstalling = true;
  refreshActive();
  try {
    state.perfStatus = await api.performanceModuleInstall();
    showToast("性能优化模块已安装", "success");
    await loadPerformanceSystem();
  } catch (error) {
    showToast(`安装性能模块失败：${String(error)}`, "error");
  } finally {
    state.perfInstalling = false;
    refreshActive();
  }
}

function requestPerformanceUninstall(): void {
  if (state.perfUninstalling) return;
  if (!state.perfPendingUninstall) {
    state.perfPendingUninstall = true;
    refreshActive();
    window.setTimeout(() => {
      if (state.perfPendingUninstall) {
        state.perfPendingUninstall = false;
        refreshActive();
      }
    }, 4000);
    return;
  }
  void uninstallPerformance();
}

async function uninstallPerformance(): Promise<void> {
  state.perfPendingUninstall = false;
  state.perfUninstalling = true;
  refreshActive();
  try {
    state.perfStatus = await api.performanceModuleUninstall();
    state.perfSystem = null;
    state.perfSystemAt = null;
    state.perfPrevious = null;
    state.perfPreviousAt = null;
    state.perfTempScan = null;
    state.perfTempSelected = new Set<string>();
    state.perfLastClean = null;
    state.perfOptimize = [];
    state.perfOptimizeError = null;
    state.perfOptimizeSelected = new Set<string>();
    state.perfOptimizeTouched = false;
    showToast("性能优化模块已卸载，工具已停用", "success");
  } catch (error) {
    showToast(`卸载性能模块失败：${String(error)}`, "error");
  } finally {
    state.perfUninstalling = false;
    refreshActive();
  }
}

async function scanPerformanceTemp(): Promise<void> {
  if (!moduleReady("optimize") || state.perfTempLoading) return;
  state.perfTempLoading = true;
  state.perfTempError = null;
  refreshActive();
  try {
    const scan = await api.performanceScanTemp(state.perfTempDays);
    state.perfTempScan = scan;
    state.perfTempSelected = new Set(
      scan.categories
        .filter((category) => category.accessible && category.bytes > 0)
        .map((category) => category.id),
    );
  } catch (error) {
    state.perfTempError = String(error);
  } finally {
    state.perfTempLoading = false;
    refreshActive();
  }
}

function setPerformanceDays(days: number): void {
  if (![7, 30, 90].includes(days)) return;
  state.perfTempDays = days;
  state.perfTempScan = null;
  state.perfTempSelected = new Set<string>();
  state.perfTempError = null;
  refreshActive();
}

function togglePerformanceCategory(id: string): void {
  const row = state.perfTempScan?.categories.find((category) => category.id === id);
  if (!row || !row.accessible || row.bytes === 0) return;
  if (state.perfTempSelected.has(id)) state.perfTempSelected.delete(id);
  else state.perfTempSelected.add(id);
  refreshActive();
}

function requestPerformanceClean(mode: "safe" | "selected"): void {
  if (state.perfTempBusy) return;
  if (mode === "selected") {
    const selected = state.perfTempScan?.categories.filter(
      (category) => state.perfTempSelected.has(category.id) && category.accessible,
    );
    if (!selected || selected.length === 0) {
      showToast("请先扫描并选择要清理的项目", "info");
      return;
    }
  }
  if (state.perfPendingClean !== mode) {
    state.perfPendingClean = mode;
    refreshActive();
    window.setTimeout(() => {
      if (state.perfPendingClean === mode) {
        state.perfPendingClean = null;
        refreshActive();
      }
    }, 4000);
    return;
  }
  void runPerformanceClean(mode);
}

async function runPerformanceClean(mode: "safe" | "selected"): Promise<void> {
  state.perfPendingClean = null;
  state.perfTempBusy = true;
  refreshActive();
  const days = mode === "safe" ? 7 : state.perfTempDays;
  const selectedIds =
    mode === "safe"
      ? [...SAFE_CLEAN_IDS]
      : state.perfTempScan?.categories
          .filter((category) => state.perfTempSelected.has(category.id) && category.accessible)
          .map((category) => category.id) ?? [];
  if (selectedIds.length === 0) {
    state.perfTempBusy = false;
    refreshActive();
    return;
  }
  try {
    const result = await api.performanceCleanTemp(selectedIds, days);
    state.perfLastClean = result;
    if (state.perfTempScan) {
      const categories = state.perfTempScan.categories.map((category) => {
        const cleaned = result.categories.find((item) => item.id === category.id);
        if (!cleaned) return category;
        return {
          ...category,
          bytes: cleaned.remainingBytes ?? Math.max(0, category.bytes - cleaned.freedBytes),
          files: cleaned.remainingFiles ?? Math.max(0, category.files - cleaned.files),
          errors: category.errors + (cleaned.failed > 0 ? cleaned.failed : 0),
          error: cleaned.error ?? category.error ?? null,
        };
      });
      state.perfTempScan = {
        ...state.perfTempScan,
        categories,
        totalBytes: categories.reduce((sum, category) => sum + category.bytes, 0),
        totalFiles: categories.reduce((sum, category) => sum + category.files, 0),
      };
      state.perfTempSelected = new Set(
        categories
          .filter(
            (category) =>
              category.accessible && category.bytes > 0 && state.perfTempSelected.has(category.id),
          )
          .map((category) => category.id),
      );
    }
    let message = `立即释放 ${formatBytes(result.freedBytes)}，处理 ${result.files} 个文件`;
    if (result.pendingReboot > 0) {
      const pendingBytes = result.pendingBytes ?? 0;
      message += `，${result.pendingReboot} 个对象已安排重启后删除${
        pendingBytes > 0 ? `（约 ${formatBytes(pendingBytes)}）` : ""
      }`;
    }
    if (result.failed > 0) message += `，${result.failed} 项未清理`;
    if ((result.remainingBytes ?? 0) > 0) {
      message += `，复扫剩余 ${formatBytes(result.remainingBytes ?? 0)}`;
    }
    if ((result.diskFreeBefore ?? 0) > 0 && (result.diskFreeAfter ?? 0) > 0) {
      message += ` · 系统盘可用 ${formatBytes(result.diskFreeBefore ?? 0)} → ${formatBytes(
        result.diskFreeAfter ?? 0,
      )}`;
    }
    if (mode === "safe") {
      try {
        const dns = await api.performanceFlushDns();
        message += ` · ${dns}`;
      } catch (error) {
        message += ` · DNS 刷新失败：${String(error)}`;
      }
    }
    showToast(message, result.freedBytes > 0 ? "success" : "info");
  } catch (error) {
    showToast(`清理失败：${String(error)}`, "error");
  } finally {
    state.perfTempBusy = false;
    if (state.perfStatus?.installed) void loadPerformanceSystem(true);
    refreshActive();
  }
}

async function setPerformancePower(guid: string): Promise<void> {
  if (state.perfPowerBusy) return;
  if (state.optPower && state.optPower.guid.toLowerCase() === guid.toLowerCase()) return;
  state.perfPowerBusy = guid;
  refreshActive();
  try {
    const power = await api.performanceSetPower(guid);
    state.optPower = power;
    showToast(`已切换到「${power.name}」电源计划`, "success");
  } catch (error) {
    showToast(`切换电源计划失败：${String(error)}`, "error");
  } finally {
    state.perfPowerBusy = null;
    refreshActive();
  }
}

async function loadOptimizePower(): Promise<void> {
  if (!moduleReady("optimize") || state.optPower !== null || state.perfPowerBusy) return;
  try {
    state.optPower = await api.optimizePowerStatus();
  } catch {
    state.optPower = null;
  } finally {
    refreshActive();
  }
}

let hibernateConfirmTimer: number | null = null;

function clearHibernateConfirm(): void {
  if (hibernateConfirmTimer !== null) {
    window.clearTimeout(hibernateConfirmTimer);
    hibernateConfirmTimer = null;
  }
  state.optHibernateConfirm = false;
}

async function loadOptimizeHibernate(force = false): Promise<void> {
  if (!moduleReady("optimize") || state.optHibernateLoading) return;
  if (!force && state.optHibernate !== null) return;
  state.optHibernateLoading = true;
  state.optHibernateError = null;
  refreshActive();
  try {
    state.optHibernate = await api.optimizeHibernateStatus();
  } catch (error) {
    state.optHibernateError = String(error);
  } finally {
    state.optHibernateLoading = false;
    refreshActive();
  }
}

async function requestToggleHibernate(): Promise<void> {
  const info = state.optHibernate;
  if (!info || state.optHibernateBusy) return;
  if (info.enabled && !state.optHibernateConfirm) {
    state.optHibernateConfirm = true;
    refreshActive();
    hibernateConfirmTimer = window.setTimeout(() => {
      if (state.optHibernateConfirm) {
        state.optHibernateConfirm = false;
        hibernateConfirmTimer = null;
        refreshActive();
      }
    }, 5000);
    return;
  }
  clearHibernateConfirm();
  state.optHibernateBusy = true;
  state.optHibernateError = null;
  refreshActive();
  try {
    const result = await api.optimizeSetHibernate(!info.enabled);
    state.optHibernate = result.info;
    if (result.freedBytes > 0 || !result.info.enabled) {
      state.diskUsage = null;
    }
    showToast(result.message, "success");
    if (state.perfStatus?.installed) void loadPerformanceSystem();
  } catch (error) {
    showToast(`修改休眠设置失败：${String(error)}`, "error");
  } finally {
    state.optHibernateBusy = false;
    refreshActive();
  }
}

async function loadPerformanceOptimize(): Promise<void> {
  if (!moduleReady("optimize") || state.perfOptimizeLoading) return;
  state.perfOptimizeLoading = true;
  state.perfOptimizeError = null;
  refreshActive();
  try {
    const items = await api.optimizeList();
    state.perfOptimize = items;
    // 系统版本或权限变化后，勾选集合里不能留下已不可用的项；已生效的项也不需要再选。
    const selectable = new Set(
      items
        .filter((item) => item.available && item.state !== "applied")
        .map((item) => item.id),
    );
    state.perfOptimizeSelected = new Set(
      [...state.perfOptimizeSelected].filter((id) => selectable.has(id)),
    );
    if (!state.perfOptimizeTouched) {
      state.perfOptimizeSelected = new Set(
        items
          .filter(
            (item) => item.group === "safe" && item.available && item.state !== "applied",
          )
          .map((item) => item.id),
      );
      state.perfOptimizeTouched = true;
    }
  } catch (error) {
    state.perfOptimizeError = String(error);
  } finally {
    state.perfOptimizeLoading = false;
    refreshActive();
    void loadOptimizePresets();
    if (state.optSessions === null) void loadOptimizeSessions();
  }
}

async function loadOptimizePresets(): Promise<void> {
  if (!moduleReady("optimize") || state.optPresetsLoading || state.optPresets !== null) return;
  state.optPresetsLoading = true;
  refreshActive();
  try {
    state.optPresets = await api.optimizePresets();
  } catch {
    state.optPresets = [];
  } finally {
    state.optPresetsLoading = false;
    refreshActive();
  }
}

async function loadOptimizeSessions(force = false): Promise<void> {
  if (!moduleReady("optimize") || state.optSessionsLoading) return;
  if (state.optSessions !== null && !force) return;
  state.optSessionsLoading = true;
  state.optSessionsError = null;
  refreshActive();
  try {
    state.optSessions = await api.optimizeSessions();
  } catch (error) {
    state.optSessionsError = String(error);
  } finally {
    state.optSessionsLoading = false;
    refreshActive();
  }
}

/** 用预设替换当前勾选（只保留可执行的项），不会立即应用。 */
function applyOptimizePreset(preset: OptimizePreset): void {
  const next = new Set<string>();
  for (const id of preset.itemIds) {
    const item = state.perfOptimize.find((entry) => entry.id === id);
    if (!item || !item.available || item.state === "applied" || item.state === "unknown") continue;
    next.add(id);
  }
  state.perfOptimizeSelected = next;
  clearOptimizeConfirm();
  state.perfOptimizePending = null;
  state.optPresetPending = null;
  refreshActive();
}

function requestOptimizePreset(id: string): void {
  if (state.perfOptimizeBusy || state.optPresetBusy) return;
  const preset = state.optPresets?.find((item) => item.id === id);
  if (!preset) return;
  if (preset.riskMax === "high") {
    state.optPresetPending = { id, stage: "confirm", error: null };
    refreshActive();
    return;
  }
  applyOptimizePreset(preset);
  showToast(`已按「${preset.name}」勾选 ${state.perfOptimizeSelected.size} 项`, "info");
}

async function createRestorePointAndContinue(): Promise<void> {
  const pending = state.optPresetPending;
  if (!pending || state.optPresetBusy) return;
  const preset = state.optPresets?.find((item) => item.id === pending.id);
  if (!preset) {
    state.optPresetPending = null;
    refreshActive();
    return;
  }
  state.optPresetBusy = true;
  refreshActive();
  try {
    const message = await api.createRestorePoint();
    state.optPresetBusy = false;
    applyOptimizePreset(preset);
    showToast(message, "success");
  } catch (error) {
    state.optPresetBusy = false;
    state.optPresetPending = {
      id: pending.id,
      stage: "restoreFailed",
      error: String(error),
    };
    refreshActive();
  }
}

async function enableRestoreProtectionAndContinue(): Promise<void> {
  const pending = state.optPresetPending;
  if (!pending || state.optPresetBusy) return;
  const preset = state.optPresets?.find((item) => item.id === pending.id);
  if (!preset) {
    state.optPresetPending = null;
    refreshActive();
    return;
  }
  state.optPresetBusy = true;
  refreshActive();
  try {
    await api.enableRestoreProtection();
  } catch (error) {
    state.optPresetBusy = false;
    state.optPresetPending = {
      id: pending.id,
      stage: "restoreFailed",
      error: String(error),
    };
    refreshActive();
    return;
  }
  state.optPresetBusy = false;
  await createRestorePointAndContinue();
}

function skipRestorePointAndApply(): void {
  const pending = state.optPresetPending;
  if (!pending) return;
  const preset = state.optPresets?.find((item) => item.id === pending.id);
  state.optPresetPending = null;
  if (preset) applyOptimizePreset(preset);
  else refreshActive();
}

function cancelOptimizePreset(): void {
  if (state.optPresetBusy) return;
  state.optPresetPending = null;
  refreshActive();
}

let optSessionConfirmTimer: number | null = null;

function clearOptSessionConfirm(): void {
  if (optSessionConfirmTimer !== null) {
    window.clearTimeout(optSessionConfirmTimer);
    optSessionConfirmTimer = null;
  }
}

async function requestUndoSession(sessionId: string): Promise<void> {
  if (state.optSessionBusy) return;
  if (state.optSessionPendingUndo !== sessionId) {
    clearOptSessionConfirm();
    state.optSessionPendingUndo = sessionId;
    refreshActive();
    optSessionConfirmTimer = window.setTimeout(() => {
      if (state.optSessionPendingUndo === sessionId) {
        state.optSessionPendingUndo = null;
        optSessionConfirmTimer = null;
        refreshActive();
      }
    }, 4000);
    return;
  }
  clearOptSessionConfirm();
  state.optSessionPendingUndo = null;
  state.optSessionBusy = sessionId;
  refreshActive();
  try {
    const outcome = await api.undoSession(sessionId);
    showToast(
      outcome.message,
      outcome.cancelled ? "info" : outcome.changed.length > 0 ? "success" : "info",
    );
    if (!outcome.cancelled) {
      await loadPerformanceOptimize();
      void loadOptimizeSessions(true);
    }
  } catch (error) {
    showToast(`撤销批次失败：${String(error)}`, "error");
  } finally {
    state.optSessionBusy = null;
    refreshActive();
  }
}

let optimizeConfirmTimer: number | null = null;

function clearOptimizeConfirm(): void {
  if (optimizeConfirmTimer !== null) {
    window.clearTimeout(optimizeConfirmTimer);
    optimizeConfirmTimer = null;
  }
}

function toggleOptimizeItem(id: string): void {
  const item = state.perfOptimize.find((entry) => entry.id === id);
  if (!item || item.state === "unknown" || item.state === "applied" || !item.available)
    return;
  if (state.perfOptimizeSelected.has(id)) state.perfOptimizeSelected.delete(id);
  else state.perfOptimizeSelected.add(id);
  clearOptimizeConfirm();
  state.perfOptimizePending = null;
  refreshActive();
}

function selectSafeOptimizeItems(): void {
  state.perfOptimizeSelected = new Set(
    state.perfOptimize
      .filter(
        (item) =>
          item.recommended &&
          item.available &&
          item.state !== "applied" &&
          item.state !== "unknown",
      )
      .map((item) => item.id),
  );
  clearOptimizeConfirm();
  state.perfOptimizePending = null;
  refreshActive();
}

/** 一键智能优化：只勾选后端标记为推荐的项目（效果明确、风险不超过中等）。 */
function requestSmartOptimize(): void {
  if (state.perfOptimizeBusy) return;
  const selected = new Set<string>();
  for (const item of state.perfOptimize) {
    if (!item.available || item.state === "applied" || item.state === "unknown") continue;
    if (item.recommended) selected.add(item.id);
  }
  state.perfOptimizeSelected = selected;
  clearOptimizeConfirm();
  if (selected.size === 0) {
    showToast("没有需要优化的项目", "info");
    return;
  }
  if (state.perfOptimizePending !== "apply") {
    state.perfOptimizePending = "apply";
    refreshActive();
    optimizeConfirmTimer = window.setTimeout(() => {
      if (state.perfOptimizePending === "apply") {
        state.perfOptimizePending = null;
        optimizeConfirmTimer = null;
        refreshActive();
      }
    }, 4000);
    return;
  }
  void runOptimize("apply");
}

function requestOptimize(mode: "apply" | "restoreAll"): void {
  if (state.perfOptimizeBusy) return;
  if (mode === "apply") {
    const selected = state.perfOptimizeSelected.size;
    if (selected === 0) {
      showToast("请先选择要优化的项目", "info");
      return;
    }
  } else {
    const backed = state.perfOptimize.filter((item) => item.backedUp).length;
    if (backed === 0) {
      showToast("没有已优化并备份过原值的项目，无需还原", "info");
      return;
    }
  }
  if (state.perfOptimizePending !== mode) {
    clearOptimizeConfirm();
    state.perfOptimizePending = mode;
    refreshActive();
    optimizeConfirmTimer = window.setTimeout(() => {
      if (state.perfOptimizePending === mode) {
        state.perfOptimizePending = null;
        optimizeConfirmTimer = null;
        refreshActive();
      }
    }, 4000);
    return;
  }
  void runOptimize(mode);
}

async function runOptimize(mode: "apply" | "restoreAll"): Promise<void> {
  clearOptimizeConfirm();
  state.perfOptimizePending = null;
  state.perfOptimizeBusy = true;
  refreshActive();
  try {
    const ids =
      mode === "apply"
        ? [...state.perfOptimizeSelected]
        : state.perfOptimize.filter((item) => item.backedUp).map((item) => item.id);
    const outcome =
      mode === "apply" ? await api.optimizeApply(ids) : await api.optimizeRestore([], true);
    if (mode === "apply") {
      if (outcome.changed.length > 0 || outcome.message !== "") {
        state.perfOptimizeSummary = buildOptimizeSummary(outcome.changed);
      }
      state.perfOptOutcome = outcome.items && outcome.items.length > 0 ? outcome : null;
      state.perfOptOutcomeExpanded = false;
      const changed = new Set(outcome.changed);
      state.perfOptimizeSelected = new Set(
        [...state.perfOptimizeSelected].filter((id) => !changed.has(id)),
      );
    } else {
      state.perfOptimizeSummary = null;
      state.perfOptOutcome =
        outcome.effectBefore && outcome.effectAfter
          ? outcome
          : outcome.items && outcome.items.length > 0
            ? outcome
            : null;
      state.perfOptOutcomeExpanded = false;
    }
    showToast(
      outcome.message,
      outcome.cancelled ? "info" : outcome.changed.length > 0 ? "success" : "info",
    );
    if (!outcome.cancelled) {
      await loadPerformanceOptimize();
      if (mode === "apply") void loadOptimizeSessions(true);
    }
  } catch (error) {
    showToast(`${mode === "apply" ? "应用优化项失败" : "还原失败"}：${String(error)}`, "error");
  } finally {
    state.perfOptimizeBusy = false;
    refreshActive();
  }
}

/** 按各项目的生效时机汇总最近一次一键优化的结果。 */
function buildOptimizeSummary(changed: string[]): OptimizeSummary {
  const summary: OptimizeSummary = {
    applied: changed.length,
    immediate: 0,
    explorer: 0,
    restart: 0,
    relogin: 0,
  };
  for (const id of changed) {
    const item = state.perfOptimize.find((entry) => entry.id === id);
    if (!item) {
      summary.immediate += 1;
      continue;
    }
    const applies = item.applies;
    if (applies.includes("资源管理器")) summary.explorer += 1;
    else if (applies.includes("登录")) summary.relogin += 1;
    else if (applies.includes("重启") || applies.includes("开机")) summary.restart += 1;
    else summary.immediate += 1;
  }
  return summary;
}

async function restoreSingleOptimizeItem(id: string): Promise<void> {
  if (state.perfOptimizeBusy) return;
  state.perfOptimizeBusy = true;
  refreshActive();
  try {
    const outcome = await api.optimizeRestore([id], false);
    showToast(
      outcome.message,
      outcome.cancelled ? "info" : outcome.changed.length > 0 ? "success" : "info",
    );
    if (!outcome.cancelled) void loadPerformanceOptimize();
  } catch (error) {
    showToast(`还原失败：${String(error)}`, "error");
  } finally {
    state.perfOptimizeBusy = false;
    refreshActive();
  }
}

async function flushPerformanceDns(): Promise<void> {
  if (state.perfDnsBusy) return;
  state.perfDnsBusy = true;
  refreshActive();
  try {
    const message = await api.performanceFlushDns();
    showToast(message, "success");
  } catch (error) {
    showToast(`刷新 DNS 失败：${String(error)}`, "error");
  } finally {
    state.perfDnsBusy = false;
    refreshActive();
  }
}

/* ── network optimization（DNS 切换 / 诊断） ─────────────────── */

async function loadOptimizeNetwork(): Promise<void> {
  if (!moduleReady("optimize") || state.optDnsLoading || state.optDns !== null) return;
  state.optDnsLoading = true;
  state.optDnsError = null;
  refreshActive();
  try {
    state.optDns = await api.optimizeDnsStatus();
  } catch (error) {
    state.optDnsError = String(error);
  } finally {
    state.optDnsLoading = false;
    refreshActive();
  }
}

function setOptimizeCategory(category: string): void {
  const valid: OptimizeCategory[] = ["all", "privacy", "performance", "services", "updates"];
  if (!valid.includes(category as OptimizeCategory)) return;
  state.perfOptCategory = category as OptimizeCategory;
  refreshActive();
}

function setOptimizeRisk(risk: string): void {
  const valid: OptimizeRiskFilter[] = ["all", "low", "medium", "high"];
  if (!valid.includes(risk as OptimizeRiskFilter)) return;
  state.perfOptRisk = risk as OptimizeRiskFilter;
  refreshActive();
}

/** 搜索时只替换列表区域，保持输入框焦点与光标位置。 */
function refreshOptimizeListRegion(): void {
  const region = els.contentBody.querySelector<HTMLElement>("#opt-list-region");
  if (region) region.innerHTML = optimizeListRegionHtml();
}

function toggleOptimizeImpact(id: string): void {
  state.perfOptImpactOpen = state.perfOptImpactOpen === id ? null : id;
  refreshActive();
}

function setDnsPreset(preset: string): void {
  const valid: DnsPresetId[] = ["auto", "ali", "tencent", "google", "cloudflare"];
  if (!valid.includes(preset as DnsPresetId)) return;
  state.optDnsPreset = preset as DnsPresetId;
  state.optDiag = null;
  refreshActive();
}

async function applyOptimizeDns(): Promise<void> {
  if (state.optDnsBusy) return;
  state.optDnsBusy = true;
  state.optDiag = null;
  refreshActive();
  try {
    const outcome = await api.optimizeDnsSet(state.optDnsPreset);
    if (!outcome.cancelled) {
      state.optDns = await api.optimizeDnsStatus();
      void flushPerformanceDns();
    }
    showToast(outcome.message, outcome.cancelled ? "info" : "success");
  } catch (error) {
    state.optDns = await api.optimizeDnsStatus().catch(() => state.optDns);
    showToast(`切换 DNS 失败：${String(error)}`, "error");
  } finally {
    state.optDnsBusy = false;
    refreshActive();
  }
}

async function restoreOptimizeDns(): Promise<void> {
  if (state.optDnsBusy) return;
  state.optDnsBusy = true;
  refreshActive();
  try {
    const outcome = await api.optimizeDnsRestore();
    if (!outcome.cancelled) {
      state.optDns = await api.optimizeDnsStatus();
      void flushPerformanceDns();
    }
    showToast(outcome.message, outcome.cancelled ? "info" : "success");
  } catch (error) {
    showToast(`还原 DNS 失败：${String(error)}`, "error");
  } finally {
    state.optDnsBusy = false;
    refreshActive();
  }
}

async function runNetworkDiagnose(): Promise<void> {
  if (state.optDiagBusy) return;
  state.optDiagBusy = true;
  refreshActive();
  try {
    state.optDiag = await api.optimizeNetworkDiag();
  } catch (error) {
    showToast(`网络诊断失败：${String(error)}`, "error");
  } finally {
    state.optDiagBusy = false;
    refreshActive();
  }
}

async function runDnsBenchmark(): Promise<void> {
  if (state.optDnsBenchBusy) return;
  state.optDnsBenchBusy = true;
  state.optDnsBench = null;
  state.optDnsBenchError = null;
  refreshActive();
  try {
    state.optDnsBench = await api.optimizeDnsBenchmark();
  } catch (error) {
    state.optDnsBenchError = `DNS 解析测速失败：${String(error)}`;
  } finally {
    state.optDnsBenchBusy = false;
    refreshActive();
  }
}

/* ── cleanup / app management ────────────────────────────────── */

function formatCleanupDate(timestamp: number): string {
  if (!timestamp) return "未知";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(timestamp);
}

async function loadCleanupScan(): Promise<void> {
  if (state.cleanupLoading || !moduleReady("cleanup")) return;
  state.cleanupLoading = true;
  state.cleanupError = null;
  state.cleanupPendingDelete = false;
  refreshActive();
  try {
    const scan = await api.cleanupScan();
    state.cleanupScan = scan;
    state.cleanupSelected = new Set<string>();
  } catch (error) {
    state.cleanupError = String(error);
  } finally {
    state.cleanupLoading = false;
    refreshActive();
  }
}

async function loadCleanupApps(): Promise<void> {
  if (state.cleanupAppsLoading || !moduleReady("cleanup")) return;
  state.cleanupAppsLoading = true;
  state.cleanupAppsError = null;
  refreshActive();
  try {
    state.cleanupApps = await api.cleanupApps();
  } catch (error) {
    state.cleanupAppsError = String(error);
  } finally {
    state.cleanupAppsLoading = false;
    refreshActive();
  }
}

const CLEANUP_APP_FILTERS = [
  { id: "all", label: "全部" },
  { id: "uninstallable", label: "带卸载程序" },
  { id: "portable", label: "便携版" },
  { id: "running", label: "运行中" },
  { id: "current", label: "当前用户" },
  { id: "allUsers", label: "所有用户" },
  { id: "missing", label: "目录缺失" },
] as const;

const CLEANUP_APP_SORTS = [
  { id: "name", label: "名称" },
  { id: "size", label: "占用" },
  { id: "date", label: "安装时间" },
  { id: "publisher", label: "发布者" },
] as const;

function cleanupAppSize(app: CleanupApp): {
  bytes: number;
  installBytes: number;
  dataBytes: number;
  files: number;
  dataFiles: number;
  measured: boolean;
} {
  const measured = state.cleanupAppSizes[app.id];
  if (measured) {
    const dataBytes = measured.dataBytes ?? 0;
    return {
      bytes: measured.sizeBytes + dataBytes,
      installBytes: measured.sizeBytes,
      dataBytes,
      files: measured.files,
      dataFiles: measured.dataFiles ?? 0,
      measured: true,
    };
  }
  return {
    bytes: app.sizeBytes,
    installBytes: app.sizeBytes,
    dataBytes: 0,
    files: 0,
    dataFiles: 0,
    measured: false,
  };
}

function formatInstallDate(raw?: string | null): string {
  const text = (raw ?? "").trim();
  if (!text) return "";
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(text);
  if (!match) return text;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function installDateValue(raw?: string | null): number {
  const text = (raw ?? "").trim();
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(text);
  if (!match) return 0;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
}

function formatCleanupDateTime(timestamp: number): string {
  if (!timestamp) return "未知";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(timestamp);
}

function matchCleanupAppFilter(
  app: CleanupApp,
  filter: UiState["cleanupAppFilter"],
): boolean {
  if (filter === "uninstallable") return app.uninstallable;
  if (filter === "portable") return !app.uninstallable;
  if (filter === "current") return app.scope.includes("当前");
  if (filter === "allUsers") return app.scope.includes("所有");
  if (filter === "missing") return Boolean(app.installMissing);
  if (filter === "running") return (app.runningProcesses ?? 0) > 0;
  return true;
}

function cleanupAppGlyph(name: string): string {
  const text = name.trim();
  const first = Array.from(text)[0] ?? "?";
  let hue = 215;
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code !== undefined) hue = (hue * 31 + code) % 360;
  }
  return `<span class="cleanup-app-glyph" style="--glyph-hue:${hue}" aria-hidden="true">${escapeHtml(
    first.toUpperCase(),
  )}</span>`;
}

const cleanupAppIconCache = new Map<string, string | null>();
const cleanupAppIconPending = new Set<string>();
const cleanupAppIconQueue: string[] = [];
let cleanupAppIconTimer = 0;
let cleanupAppIconInFlight = 0;
const CLEANUP_ICON_MAX_INFLIGHT = 4;

function applyCleanupAppIcon(key: string, url: string): void {
  document.querySelectorAll<HTMLElement>("[data-cleanup-icon-key]").forEach((host) => {
    if (host.dataset.cleanupIconKey !== key) return;
    host.innerHTML = `<img src="${url}" alt="" draggable="false" loading="lazy" decoding="async" />`;
    host.classList.add("is-app-icon");
    host.removeAttribute("data-cleanup-icon-key");
  });
}

function flushCleanupAppIconQueue(): void {
  cleanupAppIconTimer = 0;
  while (cleanupAppIconInFlight < CLEANUP_ICON_MAX_INFLIGHT && cleanupAppIconQueue.length > 0) {
    const key = cleanupAppIconQueue.shift();
    if (!key || cleanupAppIconCache.has(key)) continue;
    cleanupAppIconPending.add(key);
    cleanupAppIconInFlight += 1;
    void api
      .cleanupAppIcon(key)
      .then((url) => {
        cleanupAppIconCache.set(key, url);
        if (url) applyCleanupAppIcon(key, url);
      })
      .catch(() => {
        cleanupAppIconCache.set(key, null);
      })
      .finally(() => {
        cleanupAppIconPending.delete(key);
        cleanupAppIconInFlight -= 1;
        if (cleanupAppIconQueue.length > 0 && cleanupAppIconTimer === 0) {
          cleanupAppIconTimer = window.setTimeout(flushCleanupAppIconQueue, 0);
        }
      });
  }
}

function requestCleanupAppIcon(key: string): void {
  if (cleanupAppIconCache.has(key) || cleanupAppIconPending.has(key)) return;
  if (cleanupAppIconQueue.includes(key)) return;
  cleanupAppIconQueue.push(key);
  if (cleanupAppIconTimer === 0) {
    cleanupAppIconTimer = window.setTimeout(flushCleanupAppIconQueue, 0);
  }
}

/** 卸载登记优先用可执行文件路径现场提取图标；演示数据或提取失败时退回启动台图标 / 首字母。 */
function cleanupAppGlyphHtml(app: CleanupApp): string {
  const matched = state.apps.find((entry) => cleanupAppMatchesEntry(entry, app));
  const iconPath = app.iconPath?.trim() ?? "";
  if (!isTauri && matched?.visual) {
    return `<span class="cleanup-app-glyph is-app-icon" aria-hidden="true">${renderIconMarkup(
      matched,
    )}</span>`;
  }
  if (iconPath) {
    const cached = cleanupAppIconCache.get(iconPath);
    if (cached) {
      return `<span class="cleanup-app-glyph is-app-icon" aria-hidden="true"><img src="${cached}" alt="" draggable="false" loading="lazy" decoding="async" /></span>`;
    }
    if (!cleanupAppIconCache.has(iconPath)) requestCleanupAppIcon(iconPath);
    const text = app.name.trim();
    const first = Array.from(text)[0] ?? "?";
    let hue = 215;
    for (const ch of text) {
      const code = ch.codePointAt(0);
      if (code !== undefined) hue = (hue * 31 + code) % 360;
    }
    return `<span class="cleanup-app-glyph" style="--glyph-hue:${hue}" data-cleanup-icon-key="${escapeHtml(
      iconPath,
    )}" aria-hidden="true">${escapeHtml(first.toUpperCase())}</span>`;
  }
  if (matched) {
    const hasIcon = Boolean(
      matched.visual ||
        cachedIcon(matched.id) ||
        (!protocolIconMiss.has(matched.id) && api.iconUrl(matched.id)),
    );
    if (hasIcon) {
      return `<span class="cleanup-app-glyph is-app-icon" aria-hidden="true">${renderIconMarkup(
        matched,
      )}</span>`;
    }
  }
  return cleanupAppGlyph(app.name);
}

function cleanupAppDetailHtml(app: CleanupApp): string {
  if (state.cleanupAppDetailLoading) {
    return `<div class="cleanup-app-detail">${perfState("正在统计安装目录与关联数据目录……")}</div>`;
  }
  if (state.cleanupAppDetailError) {
    return `<div class="cleanup-app-detail">${perfState(
      `读取详情失败：${state.cleanupAppDetailError}`,
      true,
      "cleanup-app-detail-retry",
    )}</div>`;
  }
  const detail = state.cleanupAppDetail;
  if (!detail || detail.id !== app.id) return "";
  const dataBytes = detail.dataDirs.reduce((sum, dir) => sum + dir.sizeBytes, 0);
  const dataFiles = detail.dataDirs.reduce((sum, dir) => sum + dir.files, 0);
  const totalBytes = detail.folderSize + dataBytes;
  const totalFiles = detail.folderFiles + dataFiles;
  const metrics = [
    {
      label: "总占用",
      value: totalBytes > 0 ? formatBytes(totalBytes) : "—",
      note: totalFiles > 0 ? `${totalFiles} 个文件` : "尚未统计",
    },
    {
      label: "安装目录",
      value: app.installMissing
        ? "目录缺失"
        : detail.folderSize > 0
          ? formatBytes(detail.folderSize)
          : "空 / 不存在",
      note: detail.folderSize > 0 ? `${detail.folderFiles} 个文件` : "",
    },
    {
      label: "关联数据",
      value: detail.dataDirs.length > 0 ? formatBytes(dataBytes) : "未发现",
      note:
        detail.dataDirs.length > 0
          ? `${detail.dataDirs.length} 个目录 · ${dataFiles} 个文件`
          : "",
    },
  ];
  const metaItems = [
    `最后修改 ${detail.folderModified ? formatCleanupDate(detail.folderModified) : "—"}`,
    `安装日期 ${formatInstallDate(detail.installDate) || "未登记"}`,
    `用户范围 ${detail.scope || "—"}`,
  ];
  if (detail.quietCommand) metaItems.push("支持静默卸载");
  if ((app.runningProcesses ?? 0) > 0) {
    metaItems.push(`运行中 ${app.runningProcesses} 个进程`);
  }
  const dataDirs =
    detail.dataDirs.length > 0
      ? `<div class="cleanup-detail-dirs">${detail.dataDirs
          .map(
            (dir) => `<div class="cleanup-detail-dir">
              <div class="cleanup-detail-dir-copy">
                <div class="cleanup-path" title="${escapeHtml(dir.path)}">${escapeHtml(dir.path)}</div>
                <div class="cleanup-meta">${formatBytes(dir.sizeBytes)} · ${dir.files} 个文件</div>
              </div>
              <button class="ghost-btn cleanup-icon-btn" data-settings-action="cleanup-copy" data-copy="${escapeHtml(
                dir.path,
              )}" title="复制目录路径" aria-label="复制 ${escapeHtml(
                dir.path,
              )}">${icon("doc")}</button>
              <button class="ghost-btn" data-settings-action="cleanup-open" data-path="${escapeHtml(
                dir.path,
              )}">打开</button>
            </div>`,
          )
          .join("")}</div>`
      : `<div class="cleanup-detail-empty">没有找到与名称、发布者或可执行文件名匹配的 LocalAppData / Roaming / ProgramData 一级目录。</div>`;
  const copyButton = (value: string, label: string) =>
    `<button class="ghost-btn cleanup-copy-btn" data-settings-action="cleanup-copy" data-copy="${escapeHtml(
      value,
    )}" aria-label="复制${label}">${icon("doc")}复制</button>`;
  const commands = detail.uninstallCommand
    ? `<div class="cleanup-detail-copy-row"><div class="cleanup-detail-code" title="${escapeHtml(
        detail.uninstallCommand,
      )}">${escapeHtml(detail.uninstallCommand)}</div>${copyButton(
        detail.uninstallCommand,
        "卸载命令",
      )}</div>${
        detail.quietCommand
          ? `<div class="cleanup-detail-copy-row"><div class="cleanup-detail-code is-sub" title="${escapeHtml(
              detail.quietCommand,
            )}">静默：${escapeHtml(detail.quietCommand)}</div>${copyButton(
              detail.quietCommand,
              "静默卸载命令",
            )}</div>`
          : ""
      }`
    : `<div class="cleanup-detail-empty">没有登记卸载命令（便携版 / 未登记应用）。</div>`;
  const registryRow = detail.registryKey
    ? `<div class="cleanup-detail-copy-row"><div class="cleanup-detail-code is-sub" title="${escapeHtml(
        detail.registryKey,
      )}">${escapeHtml(detail.registryKey)}</div>${copyButton(
        detail.registryKey,
        "注册表路径",
      )}</div>`
    : `<div class="cleanup-detail-empty">便携版 / 未登记应用，没有卸载注册表项。</div>`;
  return `<div class="cleanup-app-detail">
    <div class="cleanup-detail-grid">${metrics
      .map(
        (metric) =>
          `<div class="cleanup-detail-fact"><span>${metric.label}</span><strong>${escapeHtml(
            metric.value,
          )}</strong>${
            metric.note ? `<small>${escapeHtml(metric.note)}</small>` : ""
          }</div>`,
      )
      .join("")}</div>
    <div class="cleanup-detail-meta">${metaItems
      .map((item) => `<span>${escapeHtml(item)}</span>`)
      .join("")}</div>
    <div class="cleanup-detail-block">
      <span class="cleanup-detail-label">关联数据目录${
        detail.dataDirs.length > 0 ? ` · ${detail.dataDirs.length}` : ""
      }</span>
      ${dataDirs}
    </div>
    <div class="cleanup-detail-block">
      <span class="cleanup-detail-label">卸载登记</span>
      ${commands}
      ${registryRow}
    </div>
  </div>`;
}

function cleanupAppRow(app: CleanupApp): string {
  const meta = [
    app.publisher,
    app.version ? `v${app.version}` : null,
    app.scope || null,
    app.installDate ? `安装于 ${formatInstallDate(app.installDate)}` : null,
    app.quiet ? "支持静默卸载" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const size = cleanupAppSize(app);
  const detailOpen = state.cleanupAppDetailId === app.id;
  const sizeNote = size.measured
    ? size.dataBytes > 0
      ? `实测 · 数据 ${formatBytes(size.dataBytes)}`
      : `${size.files} 个文件`
    : app.sizeBytes > 0
      ? ""
      : "未统计";
  const sizeTitle = size.measured
    ? `实测占用：安装 ${formatBytes(size.installBytes)}${
        size.dataBytes > 0 ? ` + 数据 ${formatBytes(size.dataBytes)}` : ""
      }${size.files + size.dataFiles > 0 ? ` · ${size.files + size.dataFiles} 个文件` : ""}`
    : "注册表登记大小（点击「计算实际占用」获取实测值）";
  const installPath = app.installLocation;
  const openButton =
    installPath && !app.installMissing
      ? `<button class="ghost-btn cleanup-icon-btn" data-settings-action="cleanup-open" data-path="${escapeHtml(
          installPath,
        )}" title="打开安装目录" aria-label="打开 ${escapeHtml(
          app.name,
        )} 的安装目录">${icon("folder")}</button>`
      : "";
  const uninstallButton = app.uninstallable
    ? `<button class="ghost-btn" data-settings-action="cleanup-uninstall-open" data-id="${escapeHtml(
        app.id,
      )}">卸载</button>`
    : "";
  const row = `<div class="cleanup-app-row">
    ${cleanupAppGlyphHtml(app)}
    <div class="cleanup-copy">
      <div class="cleanup-name">${escapeHtml(app.name)}${
        app.uninstallable
          ? ""
          : `<span class="cleanup-badge is-portable">便携版</span>`
      }${
        (app.runningProcesses ?? 0) > 0
          ? `<span class="cleanup-badge is-running" title="当前检测到 ${app.runningProcesses} 个相关进程正在运行">运行中 ${app.runningProcesses}</span>`
          : ""
      }${
        app.installMissing
          ? `<span class="cleanup-badge is-missing" title="已登记的安装目录不存在">${icon(
              "info",
            )}目录缺失</span>`
          : ""
      }</div>
      <div class="cleanup-meta">${escapeHtml(meta) || "—"}</div>
      <div class="cleanup-path" title="${escapeHtml(installPath ?? "")}">${escapeHtml(
        installPath ?? "未记录安装目录",
      )}</div>
    </div>
    <div class="cleanup-app-size" title="${escapeHtml(sizeTitle)}">
      <strong>${size.bytes > 0 ? formatBytes(size.bytes) : "—"}</strong>
      ${sizeNote ? `<small>${sizeNote}</small>` : ""}
    </div>
    <div class="cleanup-row-actions">
      ${openButton}
      ${uninstallButton}
      <button class="ghost-btn cleanup-detail-btn" data-settings-action="cleanup-app-detail" data-id="${escapeHtml(
        app.id,
      )}" aria-expanded="${detailOpen}">${detailOpen ? "收起" : "详情"}${icon(
        "chevron-down",
      )}</button>
    </div>
  </div>`;
  return `<div class="cleanup-app-item${detailOpen ? " is-open" : ""}">${row}${
    detailOpen ? cleanupAppDetailHtml(app) : ""
  }</div>`;
}

/** 已安装应用按搜索词、筛选与排序过滤，供列表与计数共用。 */
function filteredCleanupApps(): CleanupApp[] {
  const apps = state.cleanupApps ?? [];
  const query = state.cleanupAppQuery.trim().toLowerCase();
  return [...apps]
    .filter((app) => matchCleanupAppFilter(app, state.cleanupAppFilter))
    .filter((app) =>
      query.length === 0
        ? true
        : `${app.name} ${app.publisher ?? ""} ${app.installLocation ?? ""} ${
            app.version ?? ""
          }`
            .toLowerCase()
            .includes(query),
    )
    .sort((a, b) => {
      if (state.cleanupAppSort === "size") {
        return (
          cleanupAppSize(b).bytes - cleanupAppSize(a).bytes ||
          collator.compare(a.name, b.name)
        );
      }
      if (state.cleanupAppSort === "date") {
        return (
          installDateValue(b.installDate) - installDateValue(a.installDate) ||
          collator.compare(a.name, b.name)
        );
      }
      if (state.cleanupAppSort === "publisher") {
        return (
          collator.compare(a.publisher ?? "", b.publisher ?? "") ||
          collator.compare(a.name, b.name)
        );
      }
      return collator.compare(a.name, b.name);
    });
}

function cleanupAppsListHtml(): string {
  const apps = state.cleanupApps ?? [];
  const visible = filteredCleanupApps();
  const filtered =
    state.cleanupAppQuery.trim().length > 0 || state.cleanupAppFilter !== "all";
  const totalBytes = visible.reduce((sum, app) => sum + cleanupAppSize(app).bytes, 0);
  const measured = visible.some((app) => Boolean(state.cleanupAppSizes[app.id]));
  const summary = `<div class="cleanup-summary"><span>${
    filtered
      ? `筛选出 ${visible.length} / ${apps.length} 个应用`
      : `共 ${apps.length} 个应用 · 带卸载程序 ${
          apps.filter((app) => app.uninstallable).length
        } · 便携版 ${apps.filter((app) => !app.uninstallable).length}`
  }</span><span>${
    visible.length > 0
      ? `当前列表 ${formatBytes(totalBytes)}${measured ? "（含实测）" : ""}`
      : "当前列表为空"
  }</span></div>`;
  if (visible.length === 0) {
    return `${summary}<div class="perf-empty-scan">${icon("search")}<span>没有匹配的应用，试试调整搜索词或筛选条件。</span></div>`;
  }
  return `${summary}<div class="cleanup-app-list">${visible
    .map(cleanupAppRow)
    .join("")}</div>`;
}

/** 只替换列表容器，避免搜索时重建输入框导致焦点与光标丢失。 */
function refreshCleanupAppList(): void {
  const wrap = document.querySelector<HTMLElement>(".cleanup-app-list-wrap");
  if (wrap) wrap.innerHTML = cleanupAppsListHtml();
}

function cleanupAppsSection(): string {
  const apps = state.cleanupApps;
  const filterCounts = new Map<string, number>();
  for (const filter of CLEANUP_APP_FILTERS) {
    filterCounts.set(
      filter.id,
      (apps ?? []).filter((app) => matchCleanupAppFilter(app, filter.id)).length,
    );
  }
  const head = `<div class="cleanup-pane-head">
    <p class="cleanup-pane-desc">卸载会调用应用自带的卸载程序；便携版与未登记程序也可查看详情与占用。</p>
    <div class="cleanup-head-actions">
      <button class="ghost-btn" data-settings-action="cleanup-apps-measure" data-focus-key="cleanup-apps-measure"${
        state.cleanupMeasureBusy || !apps || apps.length === 0 ? " disabled" : ""
      }>${icon("cpu")}${state.cleanupMeasureBusy ? "统计中…" : "计算实际占用"}</button>
      <button class="ghost-btn" data-settings-action="cleanup-apps-export" data-focus-key="cleanup-apps-export"${
        state.cleanupExportBusy || !apps || apps.length === 0 ? " disabled" : ""
      }>${icon("doc")}${state.cleanupExportBusy ? "导出中…" : "导出列表"}</button>
      <button class="ghost-btn" data-settings-action="cleanup-apps-refresh" data-focus-key="cleanup-apps-refresh"${
        state.cleanupAppsLoading ? " disabled" : ""
      }>${icon("refresh")}${state.cleanupAppsLoading ? "读取中…" : "刷新"}</button>
    </div>
  </div>`;
  const body =
    state.cleanupAppsLoading && !apps
      ? perfState("正在读取本机已安装应用……")
      : state.cleanupAppsError
        ? perfState(`读取已安装应用失败：${state.cleanupAppsError}`, true, "cleanup-apps-refresh")
        : !apps
          ? `<div class="perf-empty-scan">${icon("box")}<span>读取后会列出注册表中登记的应用；卸载会调用应用自带的卸载程序。</span></div>`
          : apps.length === 0
            ? `<div class="perf-empty-scan">${icon("check")}<span>没有找到可卸载的已安装应用。</span></div>`
            : `<div class="cleanup-toolbar-card">
                 <div class="cleanup-toolbar-main">
                   <label class="cleanup-search">
                     ${icon("search")}
                     <input type="search" placeholder="搜索名称、发布者、安装路径或版本" value="${escapeHtml(
                       state.cleanupAppQuery,
                     )}" data-app-search aria-label="搜索已安装应用" />
                   </label>
                   <div class="cleanup-sort"><span class="cleanup-toolbar-label">排序</span>${CLEANUP_APP_SORTS.map(
                     (sort) =>
                       `<button class="chip${
                         state.cleanupAppSort === sort.id ? " is-active" : ""
                       }" data-settings-action="cleanup-app-sort" data-value="${
                         sort.id
                       }" data-focus-key="cleanup-app-sort-${sort.id}">${sort.label}</button>`,
                   ).join("")}</div>
                 </div>
                 <div class="cleanup-toolbar-sub">
                   <div class="cleanup-app-filters">${CLEANUP_APP_FILTERS.map(
                     (filter) =>
                       `<button class="chip${
                         state.cleanupAppFilter === filter.id ? " is-active" : ""
                       }" data-settings-action="cleanup-app-filter" data-value="${
                         filter.id
                       }" data-focus-key="cleanup-app-filter-${filter.id}">${filter.label} <small>${
                         filterCounts.get(filter.id) ?? 0
                       }</small></button>`,
                   ).join("")}</div>
                 </div>
               </div>
               <div class="cleanup-app-list-wrap">${cleanupAppsListHtml()}</div>`;
  return `<div class="cleanup-pane-inner">${head}${body}<div class="cleanup-pane-note">${icon(
    "info",
  )}<span>列表会补入启动台索引里的便携版 / 绿色版程序（最多 60 个）；目录缺失表示登记的安装目录已不存在。</span></div></div>`;
}

const LARGE_FOLDER_BYTES = 500 * 1024 ** 2;

function cleanupCandidates(): CleanupCandidate[] {
  const list = state.cleanupScan?.candidates ?? [];
  const query = state.cleanupFolderQuery.trim().toLowerCase();
  const filtered = list.filter((candidate) => {
    if (state.cleanupFilter === "suspect") {
      return !candidate.referenced && !candidate.ignored;
    }
    if (state.cleanupFilter === "large") {
      return candidate.sizeBytes >= LARGE_FOLDER_BYTES;
    }
    if (state.cleanupFilter === "ignored") {
      return candidate.ignored;
    }
    return true;
  });
  const matched =
    query.length === 0
      ? filtered
      : filtered.filter((candidate) =>
          `${candidate.name} ${candidate.path} ${candidate.root}`
            .toLowerCase()
            .includes(query),
        );
  return [...matched].sort((a, b) =>
    state.cleanupFolderSort === "modified"
      ? b.lastModified - a.lastModified || b.sizeBytes - a.sizeBytes
      : b.sizeBytes - a.sizeBytes || b.lastModified - a.lastModified,
  );
}

function recomputeCleanupScan(
  scan: CleanupScan,
  candidates: CleanupCandidate[],
): CleanupScan {
  return {
    ...scan,
    candidates,
    suspects: candidates.filter((item) => !item.referenced && !item.ignored).length,
    ignoredCount: candidates.filter((item) => item.ignored).length,
    totalBytes: candidates.reduce((sum, item) => sum + item.sizeBytes, 0),
  };
}

function cleanupRow(candidate: CleanupCandidate): string {
  const selected = state.cleanupSelected.has(candidate.id);
  const kindLabel = candidate.kind === "data" ? "应用数据" : "安装目录";
  const badge = candidate.referenced
    ? `<span class="cleanup-badge is-referenced">${icon("shield")}已安装</span>`
    : candidate.ignored
      ? `<span class="cleanup-badge is-ignored">已忽略</span>`
      : `<span class="cleanup-badge is-suspect">疑似残留</span>`;
  const check = candidate.referenced
    ? `<button class="perf-check" role="checkbox" aria-checked="false" aria-label="受保护，不能删除" disabled>${icon(
        "shield",
      )}</button>`
    : candidate.ignored
      ? `<button class="perf-check" role="checkbox" aria-checked="false" aria-label="已忽略，不参与清理" disabled>${icon(
          "shield",
        )}</button>`
      : `<button class="perf-check" role="checkbox" aria-checked="${selected}" aria-label="选择 ${escapeHtml(
          candidate.name,
        )}" data-settings-action="cleanup-toggle" data-id="${escapeHtml(
          candidate.id,
        )}"${state.cleanupBusy ? " disabled" : ""}>${icon("check")}</button>`;
  const ignoreButton = `<button class="ghost-btn" data-settings-action="cleanup-ignore" data-path="${escapeHtml(
    candidate.path,
  )}" data-ignored="${candidate.ignored ? "false" : "true"}"${
    state.cleanupBusy ? " disabled" : ""
  }>${candidate.ignored ? "取消忽略" : "忽略"}</button>`;
  return `<div class="cleanup-row${selected ? " is-selected" : ""}${
    candidate.referenced ? " is-referenced" : ""
  }${candidate.ignored ? " is-ignored" : ""}">
    ${check}
    <div class="cleanup-copy">
      <div class="cleanup-name">${escapeHtml(candidate.name)}${badge}</div>
      <div class="cleanup-path" title="${escapeHtml(candidate.path)}">${escapeHtml(candidate.path)}</div>
      <div class="cleanup-meta">${escapeHtml(candidate.root)} · ${kindLabel} · ${
        candidate.files
      } 个文件 · 最后修改 ${formatCleanupDate(candidate.lastModified)}</div>
    </div>
    <div class="cleanup-size">${formatBytes(candidate.sizeBytes)}</div>
    ${ignoreButton}
    <button class="ghost-btn cleanup-open" data-settings-action="cleanup-open" data-path="${escapeHtml(
      candidate.path,
    )}"${state.cleanupBusy ? " disabled" : ""}>打开</button>
  </div>`;
}

async function setCleanupCandidateIgnored(path: string, ignored: boolean): Promise<void> {
  if (state.cleanupBusy) return;
  try {
    await api.cleanupSetIgnored(path, ignored);
    if (state.cleanupScan) {
      const candidates = state.cleanupScan.candidates.map((candidate) =>
        candidate.path === path ? { ...candidate, ignored } : candidate,
      );
      state.cleanupScan = recomputeCleanupScan(state.cleanupScan, candidates);
      if (ignored) {
        const target = candidates.find((candidate) => candidate.path === path);
        if (target) state.cleanupSelected.delete(target.id);
      }
    }
    state.cleanupPendingDelete = false;
    showToast(ignored ? "已忽略该目录，不再计入疑似残留" : "已取消忽略", "info");
  } catch (error) {
    showToast(`更新忽略名单失败：${String(error)}`, "error");
  } finally {
    refreshActive();
  }
}

async function loadBrokenShortcuts(): Promise<void> {
  if (state.brokenScanLoading) return;
  state.brokenScanLoading = true;
  state.brokenScanError = null;
  state.brokenSelected = new Set<string>();
  refreshActive();
  try {
    state.brokenShortcuts = await api.scanBrokenShortcuts();
  } catch (error) {
    state.brokenScanError = String(error);
  } finally {
    state.brokenScanLoading = false;
    refreshActive();
  }
}

function shortcutParentDir(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const index = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return index > 0 ? trimmed.slice(0, index) : trimmed;
}

function brokenShortcutRow(item: BrokenShortcut): string {
  const selected = state.brokenSelected.has(item.path);
  return `<div class="shortcut-row${selected ? " is-selected" : ""}">
    <button class="perf-check" role="checkbox" aria-checked="${selected}" aria-label="选择 ${escapeHtml(
      item.name,
    )}" data-settings-action="shortcut-toggle" data-path="${escapeHtml(item.path)}"${
      state.brokenBusy ? " disabled" : ""
    }>${icon("check")}</button>
    <div class="shortcut-copy">
      <div class="shortcut-name">${escapeHtml(item.name)}<span class="shortcut-kind">${escapeHtml(
        item.kind.toUpperCase(),
      )}</span></div>
      <div class="shortcut-target" title="${escapeHtml(item.target ?? "")}">${
        item.target ? escapeHtml(item.target) : "目标为空"
      }</div>
      <div class="shortcut-reason">${escapeHtml(item.reason)}</div>
    </div>
    <div class="shortcut-actions">
      ${
        item.target
          ? `<button class="ghost-btn cleanup-icon-btn" data-settings-action="cleanup-copy" data-copy="${escapeHtml(
              item.target,
            )}" title="复制目标路径" aria-label="复制 ${escapeHtml(
              item.name,
            )} 的目标路径">${icon("doc")}</button>`
          : ""
      }
      <button class="ghost-btn cleanup-icon-btn" data-settings-action="cleanup-open" data-path="${escapeHtml(
        shortcutParentDir(item.path),
      )}" title="打开所在文件夹" aria-label="打开 ${escapeHtml(
        item.name,
      )} 所在文件夹">${icon("folder")}</button>
      <button class="ghost-btn" data-settings-action="shortcut-relocate-open" data-path="${escapeHtml(
        item.path,
      )}" data-name="${escapeHtml(item.name)}" data-target="${escapeHtml(item.target ?? "")}"${
        state.brokenBusy ? " disabled" : ""
      }>重新定位</button>
    </div>
  </div>`;
}

function filteredBrokenShortcuts(): BrokenShortcut[] {
  const list = state.brokenShortcuts ?? [];
  const query = state.brokenQuery.trim().toLowerCase();
  if (!query) return list;
  return list.filter((item) =>
    [item.name, item.path, item.target ?? "", item.reason, item.kind]
      .join(" ")
      .toLowerCase()
      .includes(query),
  );
}

function brokenShortcutListHtml(): string {
  const list = state.brokenShortcuts ?? [];
  const filtered = filteredBrokenShortcuts();
  const query = state.brokenQuery.trim();
  const selectedCount = list.filter((item) => state.brokenSelected.has(item.path)).length;
  if (filtered.length === 0) {
    return `<div class="perf-empty-scan">${icon("search")}<span>没有匹配「${escapeHtml(
      query,
    )}」的失效快捷方式。</span></div>`;
  }
  const allFilteredSelected = filtered.every((item) =>
    state.brokenSelected.has(item.path),
  );
  return `<div class="cleanup-summary">
      <span>共 ${list.length} 个失效快捷方式${
        query ? ` · 匹配 ${filtered.length}` : ""
      } · 已选 ${selectedCount} 个</span>
      <span>扫描只读，不会自动修改你的快捷方式</span>
    </div>
    <div class="shortcut-list">${filtered.map(brokenShortcutRow).join("")}</div>
    <div class="cleanup-actions">
      <button class="ghost-btn" data-settings-action="shortcut-select-all"${
        state.brokenBusy ? " disabled" : ""
      }>${allFilteredSelected ? "取消全选" : "全选"}</button>
      <span>已选 ${selectedCount} 个</span>
      <button class="mini-danger" data-settings-action="shortcut-delete"${
        state.brokenBusy || selectedCount === 0 ? " disabled" : ""
      }>${state.brokenBusy ? "删除中…" : "删除选中"}</button>
    </div>`;
}

function refreshBrokenShortcutList(): void {
  const wrap = document.querySelector<HTMLElement>(".cleanup-broken-wrap");
  if (wrap) wrap.innerHTML = brokenShortcutListHtml();
}

function cleanupBrokenSection(): string {
  const list = state.brokenShortcuts;
  const body = state.brokenScanLoading
    ? perfState("正在扫描桌面与开始菜单中的快捷方式……")
    : state.brokenScanError
      ? perfState(`扫描失效快捷方式失败：${state.brokenScanError}`, true, "shortcut-scan")
      : list === null
        ? `<div class="perf-empty-scan">${icon("info")}<span>点击「扫描」检查桌面与开始菜单中的失效快捷方式。扫描只读，不会自动修改你的快捷方式。</span></div>`
        : list.length === 0
          ? `<div class="perf-empty-scan">${icon("check")}<span>没有发现失效的快捷方式</span></div>`
          : `<div class="cleanup-toolbar-card">
               <div class="cleanup-toolbar-main">
                 <label class="cleanup-search">
                   ${icon("search")}
                   <input type="search" placeholder="搜索名称、目标路径或失效原因" value="${escapeHtml(
                     state.brokenQuery,
                   )}" data-broken-search aria-label="搜索失效快捷方式" />
                 </label>
               </div>
             </div>
             <div class="cleanup-broken-wrap">${brokenShortcutListHtml()}</div>`;
  return `<div class="cleanup-pane-inner">
    <div class="cleanup-pane-head">
      <p class="cleanup-pane-desc">检查桌面与开始菜单中目标丢失的快捷方式；扫描只读，可逐个重新定位或删除选中项。</p>
      <div class="cleanup-head-actions">
        <button class="ghost-btn" data-settings-action="shortcut-scan" data-focus-key="shortcut-scan"${
          state.brokenScanLoading ? " disabled" : ""
        }>${icon("refresh")}${state.brokenScanLoading ? "扫描中…" : "扫描"}</button>
      </div>
    </div>
    ${body}
    ${state.relocatePrompt ? relocatePromptMarkup() : ""}
  </div>`;
}

/** 轻量「重新定位」弹层，不依赖系统文件选择器。 */
function relocatePromptMarkup(): string {
  const prompt = state.relocatePrompt;
  if (!prompt) return "";
  return `<div class="shortcut-dialog-layer" role="presentation">
    <div class="shortcut-dialog" role="dialog" aria-modal="true" aria-label="重新定位快捷方式">
      <div class="shortcut-dialog-head">
        <strong>重新定位快捷方式</strong>
        <span title="${escapeHtml(prompt.name)}">${escapeHtml(prompt.name)}</span>
      </div>
      <label class="shortcut-dialog-field">
        <span>新的目标路径</span>
        <input data-relocate-input value="${escapeHtml(prompt.target)}" placeholder="例如 C:\\Program Files\\App\\App.exe" spellcheck="false" />
      </label>
      <p class="shortcut-dialog-hint">仅更新这一个快捷方式的目标，不会移动或删除原文件。</p>
      <div class="shortcut-dialog-actions">
        <button class="ghost-btn" data-settings-action="shortcut-relocate-cancel"${
          state.brokenBusy ? " disabled" : ""
        }>取消</button>
        <button class="primary-btn" data-settings-action="shortcut-relocate-save"${
          state.brokenBusy ? " disabled" : ""
        }>${state.brokenBusy ? "保存中…" : "保存"}</button>
      </div>
    </div>
  </div>`;
}

function toggleBrokenShortcut(path: string): void {
  if (state.brokenBusy) return;
  if (state.brokenSelected.has(path)) state.brokenSelected.delete(path);
  else state.brokenSelected.add(path);
  refreshActive();
}

function toggleBrokenSelectAll(): void {
  const visible = filteredBrokenShortcuts();
  if (visible.length === 0) return;
  const allSelected = visible.every((item) => state.brokenSelected.has(item.path));
  const next = new Set(state.brokenSelected);
  for (const item of visible) {
    if (allSelected) next.delete(item.path);
    else next.add(item.path);
  }
  state.brokenSelected = next;
  refreshActive();
}

async function deleteSelectedBrokenShortcuts(): Promise<void> {
  if (state.brokenBusy) return;
  const list = state.brokenShortcuts ?? [];
  const paths = list
    .filter((item) => state.brokenSelected.has(item.path))
    .map((item) => item.path);
  if (paths.length === 0) {
    showToast("请先选择要删除的快捷方式", "info");
    return;
  }
  state.brokenBusy = true;
  refreshActive();
  try {
    const deleted = await api.deleteShortcuts(paths);
    const removing = new Set(paths);
    state.brokenShortcuts = (state.brokenShortcuts ?? []).filter(
      (item) => !removing.has(item.path),
    );
    state.brokenSelected = new Set<string>();
    showToast(`已删除 ${deleted} 个失效快捷方式`, "success");
  } catch (error) {
    showToast(`删除失败：${String(error)}`, "error");
  } finally {
    state.brokenBusy = false;
    refreshActive();
  }
}

async function saveRelocatedShortcut(): Promise<void> {
  const prompt = state.relocatePrompt;
  if (!prompt || state.brokenBusy) return;
  const newTarget = prompt.target.trim();
  if (!newTarget) {
    showToast("请输入新的目标路径", "error");
    return;
  }
  state.brokenBusy = true;
  refreshActive();
  try {
    await api.relocateShortcut(prompt.path, newTarget);
    state.relocatePrompt = null;
    showToast("已重新定位快捷方式", "success");
    await loadBrokenShortcuts();
  } catch (error) {
    showToast(`重新定位失败：${String(error)}`, "error");
  } finally {
    state.brokenBusy = false;
    refreshActive();
  }
}

function cleanupFolderBodyHtml(scan: CleanupScan): string {
  if (!scan.advancedOk) {
    return `<div class="background-note is-warn">${icon("info")}<span>无法读取开始菜单快捷方式或运行中进程，不能安全判断哪些文件夹仍被引用；为避免误删，本次不提供列表。请点右上角“重新扫描”重试。</span></div>`;
  }
  const candidates = cleanupCandidates();
  const selectable = candidates.filter((candidate) => !candidate.referenced && !candidate.ignored);
  const selected = selectable.filter((candidate) => state.cleanupSelected.has(candidate.id));
  const selectedBytes = selected.reduce((sum, candidate) => sum + candidate.sizeBytes, 0);
  const filteredBytes = candidates.reduce((sum, candidate) => sum + candidate.sizeBytes, 0);
  const pending = state.cleanupPendingDelete;
  const filters: { id: UiState["cleanupFilter"]; label: string; count: number }[] = [
    { id: "all", label: "全部", count: scan.candidates.length },
    { id: "suspect", label: "疑似残留", count: scan.suspects },
    {
      id: "large",
      label: "大文件夹",
      count: scan.candidates.filter((item) => item.sizeBytes >= LARGE_FOLDER_BYTES).length,
    },
    { id: "ignored", label: "已忽略", count: scan.ignoredCount },
  ];
  const query = state.cleanupFolderQuery.trim();
  const emptyText =
    query.length > 0
      ? `没有匹配「${query}」的文件夹。`
      : state.cleanupFilter === "suspect"
        ? "当前没有疑似残留文件夹，列出的目录都仍被应用引用或被忽略。"
        : state.cleanupFilter === "large"
          ? `没有超过 ${formatBytes(LARGE_FOLDER_BYTES)} 的文件夹。`
          : state.cleanupFilter === "ignored"
            ? "还没有忽略任何文件夹。"
            : "没有扫描到应用文件夹。";
  const list =
    candidates.length === 0
      ? `<div class="perf-empty-scan">${icon("check")}<span>${escapeHtml(emptyText)}</span></div>`
      : `<div class="cleanup-list">${candidates.map(cleanupRow).join("")}</div>
         <button class="cleanup-choice${state.settings.cleanupRecycleBin ? " is-on" : ""}" role="checkbox" aria-checked="${
           state.settings.cleanupRecycleBin
         }" data-settings-action="cleanup-recycle-toggle"${
           state.cleanupBusy ? " disabled" : ""
         }>
           <span class="cleanup-choice-box">${icon("check")}</span>
           <span><strong>删除到回收站</strong><small>${
             state.settings.cleanupRecycleBin
               ? "可从回收站恢复；清空回收站后才释放磁盘空间"
               : "直接永久删除，不进入回收站，删除后不可恢复"
           }</small></span>
         </button>
         <div class="cleanup-actions">
           <button class="ghost-btn" data-settings-action="cleanup-select-all"${
             state.cleanupBusy || selectable.length === 0 ? " disabled" : ""
           }>${selectable.length > 0 && selected.length === selectable.length ? "取消全选" : "全选可清理"}</button>
           <span>已选 ${selected.length} 个 · ${formatBytes(selectedBytes)}</span>
           <button class="mini-danger${pending ? " is-confirming" : ""}" data-settings-action="cleanup-delete"${
             state.cleanupBusy || selected.length === 0 ? " disabled" : ""
           }>${state.cleanupBusy ? "删除中…" : pending ? (state.settings.cleanupRecycleBin ? "确认移入回收站" : "确认永久删除") : "删除选中"}</button>
         </div>`;
  return `<div class="cleanup-summary">
      <span>扫描 ${scan.scannedDirs} 个目录 · ${scan.candidates.length} 个文件夹 · 合计 ${formatBytes(
        scan.totalBytes,
      )}</span>
      <span>疑似残留 ${scan.suspects} 个 · 已忽略 ${scan.ignoredCount} 个 · ${
        filteredBytes > 0 ? `当前列表 ${formatBytes(filteredBytes)}` : "当前列表为空"
      }</span>
    </div>
    <div class="cleanup-filters">${filters
      .map(
        (filter) =>
          `<button class="cleanup-filter${
            state.cleanupFilter === filter.id ? " is-active" : ""
          }" data-settings-action="cleanup-filter" data-value="${filter.id}" aria-pressed="${
            state.cleanupFilter === filter.id
          }">${filter.label}<small>${filter.count}</small></button>`,
      )
      .join("")}</div>
    <div class="cleanup-roots">${scan.roots
      .map((root) => `<span class="cleanup-root">${escapeHtml(root)}</span>`)
      .join("")}</div>
    ${list}`;
}

function refreshCleanupFolderList(): void {
  const wrap = document.querySelector<HTMLElement>(".cleanup-folder-wrap");
  if (wrap && state.cleanupScan) wrap.innerHTML = cleanupFolderBodyHtml(state.cleanupScan);
}

function cleanupFolderSection(): string {
  const scan = state.cleanupScan;
  const last = state.cleanupLast
    ? `<div class="cleanup-result" role="status">${icon("check")}<span>${
        state.cleanupLast.recycled ? "已移入回收站" : "已永久删除"
      } ${state.cleanupLast.deleted.length} 个文件夹，共 ${formatBytes(
        state.cleanupLast.freedBytes,
      )}；${state.cleanupLast.files} 个文件。${
        state.cleanupLast.recycled ? "清空回收站后释放空间。" : ""
      }${
        state.cleanupLast.errors.length > 0
          ? ` ${state.cleanupLast.errors.length} 项未能删除。`
          : ""
      }</span></div>`
    : "";
  const body =
    state.cleanupLoading && !scan
      ? perfState("正在扫描安装目录与应用数据并核对引用……首次扫描可能需要几秒。")
      : state.cleanupError
        ? perfState(`扫描失败：${state.cleanupError}`, true, "cleanup-refresh")
        : !scan
          ? `<div class="perf-empty-scan">${icon("trash")}<span>扫描后会列出安装目录与应用数据文件夹，并标注是否仍被应用引用。</span></div>`
          : `${scan.advancedOk ? `<div class="cleanup-toolbar-card">
                <div class="cleanup-toolbar-main">
                  <label class="cleanup-search">
                    ${icon("search")}
                    <input type="search" placeholder="搜索文件夹名称或路径" value="${escapeHtml(
                      state.cleanupFolderQuery,
                    )}" data-cleanup-folder-search aria-label="搜索残留文件夹" />
                  </label>
                  <div class="cleanup-sort"><span class="cleanup-toolbar-label">排序</span>
                    <button class="chip${
                      state.cleanupFolderSort === "size" ? " is-active" : ""
                    }" data-settings-action="cleanup-folder-sort" data-value="size" data-focus-key="cleanup-folder-sort-size">占用</button>
                    <button class="chip${
                      state.cleanupFolderSort === "modified" ? " is-active" : ""
                    }" data-settings-action="cleanup-folder-sort" data-value="modified" data-focus-key="cleanup-folder-sort-modified">最近修改</button>
                  </div>
                </div>
              </div>` : ""}
              <div class="cleanup-folder-wrap">${cleanupFolderBodyHtml(scan)}</div>`;

  return `<div class="cleanup-pane-inner">
    <div class="cleanup-pane-head">
      <p class="cleanup-pane-desc">扫描安装目录与应用数据，标记仍被引用的目录；确认无引用后再清理。</p>
      <div class="cleanup-head-actions">
        <button class="ghost-btn" data-settings-action="cleanup-refresh" data-focus-key="cleanup-refresh"${
          state.cleanupLoading ? " disabled" : ""
        }>${icon("refresh")}${state.cleanupLoading ? "扫描中…" : "重新扫描"}</button>
      </div>
    </div>
    ${last}
    ${body}
    <div class="cleanup-pane-note">${icon("info")}<span>只扫描 Program Files、ProgramData、LocalAppData 等应用目录；Windows、Microsoft、Packages、Temp 等系统目录不会列出。</span></div>
  </div>`;
}

function cleanupRegistryRow(item: CleanupRegistryOrphan): string {
  const selected = state.cleanupRegistrySelected.has(item.id);
  const meta = [item.publisher, item.version ? `v${item.version}` : null, item.scope]
    .filter(Boolean)
    .join(" · ");
  return `<div class="cleanup-row${selected ? " is-selected" : ""}">
    <button class="perf-check" role="checkbox" aria-checked="${selected}" aria-label="选择 ${escapeHtml(
      item.name,
    )}" data-settings-action="cleanup-registry-toggle" data-id="${escapeHtml(
      item.id,
    )}"${state.cleanupRegistryBusy ? " disabled" : ""}>${icon("check")}</button>
    <div class="cleanup-copy">
      <div class="cleanup-name">${escapeHtml(item.name)}<span class="cleanup-badge is-suspect">${escapeHtml(
        item.reason,
      )}</span></div>
      <div class="cleanup-meta">${escapeHtml(meta)}${
        item.installLocation
          ? ` · 原安装目录 ${escapeHtml(item.installLocation)}`
          : ""
      }</div>
      <div class="cleanup-path" title="${escapeHtml(item.keyPath)}">${escapeHtml(
        item.keyPath,
      )}</div>
    </div>
    <button class="ghost-btn cleanup-icon-btn" data-settings-action="cleanup-copy" data-copy="${escapeHtml(
      item.keyPath,
    )}" title="复制注册表路径" aria-label="复制 ${escapeHtml(
      item.name,
    )} 的注册表路径">${icon("doc")}</button>
  </div>`;
}

function filteredCleanupRegistry(): CleanupRegistryOrphan[] {
  const list = state.cleanupRegistry ?? [];
  const query = state.cleanupRegistryQuery.trim().toLowerCase();
  if (!query) return list;
  return list.filter((item) =>
    [
      item.name,
      item.publisher ?? "",
      item.version ?? "",
      item.keyPath,
      item.installLocation ?? "",
      item.reason,
      item.scope,
    ]
      .join(" ")
      .toLowerCase()
      .includes(query),
  );
}

function cleanupRegistryListHtml(): string {
  const list = state.cleanupRegistry ?? [];
  const filtered = filteredCleanupRegistry();
  const query = state.cleanupRegistryQuery.trim();
  if (filtered.length === 0) {
    return `<div class="perf-empty-scan">${icon("search")}<span>没有匹配「${escapeHtml(
      query,
    )}」的失效卸载登记。</span></div>`;
  }
  const selectedCount = list.filter((item) =>
    state.cleanupRegistrySelected.has(item.id),
  ).length;
  const allFilteredSelected = filtered.every((item) =>
    state.cleanupRegistrySelected.has(item.id),
  );
  return `<div class="cleanup-summary">
      <span>共 ${list.length} 个失效卸载登记${
        query ? ` · 匹配 ${filtered.length}` : ""
      } · 已选 ${selectedCount} 个</span>
      <span>删除只移除 Uninstall 注册表项，不删除文件</span>
    </div>
    <div class="cleanup-list">${filtered.map(cleanupRegistryRow).join("")}</div>
    <div class="cleanup-actions">
      <button class="ghost-btn" data-settings-action="cleanup-registry-select-all"${
        state.cleanupRegistryBusy ? " disabled" : ""
      }>${allFilteredSelected ? "取消全选" : "全选"}</button>
      <span>已选 ${selectedCount} 个</span>
      <button class="mini-danger${
        state.cleanupRegistryPending ? " is-confirming" : ""
      }" data-settings-action="cleanup-registry-delete"${
        state.cleanupRegistryBusy || selectedCount === 0 ? " disabled" : ""
      }>${state.cleanupRegistryBusy ? "删除中…" : state.cleanupRegistryPending ? "确认删除注册表项" : "删除选中"}</button>
    </div>`;
}

function refreshCleanupRegistryList(): void {
  const wrap = document.querySelector<HTMLElement>(".cleanup-registry-wrap");
  if (wrap) wrap.innerHTML = cleanupRegistryListHtml();
}

function cleanupRegistrySection(): string {
  const list = state.cleanupRegistry;
  const last = state.cleanupRegistryLast
    ? `<div class="cleanup-result" role="status">${icon("check")}<span>已删除 ${
        state.cleanupRegistryLast.removed.length
      } 个注册表残留${
        state.cleanupRegistryLast.errors.length > 0
          ? `，${state.cleanupRegistryLast.errors.length} 项失败：${escapeHtml(
              state.cleanupRegistryLast.errors[0],
            )}`
          : ""
      }</span></div>`
    : "";
  const body =
    state.cleanupRegistryLoading && !list
      ? perfState("正在检查注册表中的卸载登记……")
      : state.cleanupRegistryError
        ? perfState(
            `扫描注册表残留失败：${state.cleanupRegistryError}`,
            true,
            "cleanup-registry-scan",
          )
        : list === null
          ? `<div class="perf-empty-scan">${icon("info")}<span>点击「扫描」检查卸载登记：卸载程序与安装目录（含图标路径）均已不存在时判定为残留。删除只移除注册表项，不会删除任何文件。</span></div>`
          : list.length === 0
            ? `<div class="perf-empty-scan">${icon("check")}<span>没有发现失效的卸载登记。</span></div>`
            : `<div class="cleanup-toolbar-card">
                 <div class="cleanup-toolbar-main">
                   <label class="cleanup-search">
                     ${icon("search")}
                     <input type="search" placeholder="搜索应用名、发布者、安装目录或注册表路径" value="${escapeHtml(
                       state.cleanupRegistryQuery,
                     )}" data-cleanup-registry-search aria-label="搜索注册表残留" />
                   </label>
                 </div>
               </div>
               <div class="cleanup-registry-wrap">${cleanupRegistryListHtml()}</div>`;
  return `<div class="cleanup-pane-inner">
    <div class="cleanup-pane-head">
      <p class="cleanup-pane-desc">检查失效的卸载登记；删除只移除 Uninstall 注册表项，不会删除任何文件。</p>
      <div class="cleanup-head-actions">
        <button class="ghost-btn" data-settings-action="cleanup-registry-scan" data-focus-key="cleanup-registry-scan"${
          state.cleanupRegistryLoading ? " disabled" : ""
        }>${icon("refresh")}${state.cleanupRegistryLoading ? "扫描中…" : "扫描"}</button>
      </div>
    </div>
    ${last}
    ${body}
  </div>`;
}

function cleanupHistorySection(): string {
  const list = state.cleanupHistory;
  const body =
    state.cleanupHistoryLoading && !list
      ? perfState("正在读取卸载记录……")
      : state.cleanupHistoryError
        ? perfState(
            `读取卸载记录失败：${state.cleanupHistoryError}`,
            true,
            "cleanup-history-refresh",
          )
        : !list
          ? `<div class="perf-empty-scan">${icon("info")}<span>通过启点卸载应用后，会在这里保留最近 40 条记录。</span></div>`
          : list.length === 0
            ? `<div class="perf-empty-scan">${icon("check")}<span>还没有卸载记录。</span></div>`
            : `<div class="cleanup-summary">
                 <span>共 ${list.length} 条记录 · 成功 ${
                   list.filter((record) => record.ok).length
                 } 条 · 累计清理 ${formatBytes(
                   list.reduce((sum, record) => sum + record.freedBytes, 0),
                 )}</span>
                 <span>仅保存在本机 · 最多保留 40 条</span>
               </div>
               <div class="cleanup-history-list">${list
                .map(
                  (record) => `<div class="cleanup-history-row${
                    record.ok ? "" : " is-failed"
                  }">
                    <span class="cleanup-history-dot">${icon(
                      record.ok ? "check" : "info",
                    )}</span>
                    <div class="cleanup-copy">
                      <div class="cleanup-name">${escapeHtml(
                        record.appName,
                      )}<span class="cleanup-badge ${
                        record.ok ? "is-referenced" : "is-suspect"
                      }">${record.ok ? "已卸载" : "未完成"}</span></div>
                      <div class="cleanup-meta">${formatCleanupDateTime(record.at)}${
                        record.removedDirs > 0
                          ? ` · 清理 ${record.removedDirs} 个目录`
                          : ""
                      }${record.files > 0 ? ` · ${record.files} 个文件` : ""}${
                        (record.removedShortcuts ?? 0) > 0
                          ? ` · 清理 ${record.removedShortcuts} 个快捷方式`
                          : ""
                      }${record.registryRemoved ? " · 已清理注册表项" : ""}${
                        record.exitCode !== null ? ` · 退出码 ${record.exitCode}` : ""
                      }${record.timedOut ? " · 超时" : ""}</div>
                    </div>
                    <div class="cleanup-size">${
                      record.freedBytes > 0 ? formatBytes(record.freedBytes) : "—"
                    }</div>
                  </div>`,
                )
                .join("")}</div>`;
  return `<div class="cleanup-pane-inner">
    <div class="cleanup-pane-head">
      <p class="cleanup-pane-desc">记录通过启点执行的卸载结果（时间、释放空间与清理项），仅保存在本机，最多 40 条。</p>
      <div class="cleanup-head-actions">
        <button class="ghost-btn" data-settings-action="cleanup-history-refresh" data-focus-key="cleanup-history-refresh"${
          state.cleanupHistoryLoading ? " disabled" : ""
        }>${icon("refresh")}${state.cleanupHistoryLoading ? "读取中…" : "刷新"}</button>
        ${
          list && list.length > 0
            ? `<button class="ghost-btn" data-settings-action="cleanup-history-clear"${
                state.cleanupHistoryBusy ? " disabled" : ""
              }>${state.cleanupHistoryBusy ? "清空中…" : "清空记录"}</button>`
            : ""
        }
      </div>
    </div>
    ${body}
  </div>`;
}

const CLEANUP_SECTIONS = [
  { id: "apps", label: "已安装应用", glyph: "box" },
  { id: "junk", label: "残留清理", glyph: "trash" },
  { id: "registry", label: "注册表残留", glyph: "layers" },
  { id: "shortcuts", label: "失效快捷方式", glyph: "arrow-up-right" },
  { id: "history", label: "卸载记录", glyph: "clock" },
] as const;

function cleanupTabsHtml(): string {
  const counts: Record<UiState["cleanupSection"], number | null> = {
    apps: state.cleanupApps ? state.cleanupApps.length : null,
    junk: state.cleanupScan ? state.cleanupScan.suspects : null,
    registry: state.cleanupRegistry ? state.cleanupRegistry.length : null,
    shortcuts: state.brokenShortcuts ? state.brokenShortcuts.length : null,
    history: state.cleanupHistory ? state.cleanupHistory.length : null,
  };
  return CLEANUP_SECTIONS.map((section) => {
    const active = state.cleanupSection === section.id;
    const count = counts[section.id];
    return `<button class="cleanup-tab${active ? " is-active" : ""}" role="tab" aria-selected="${active}" data-settings-action="cleanup-section" data-value="${
      section.id
    }" data-focus-key="cleanup-section-${section.id}">${icon(section.glyph)}<span>${
      section.label
    }</span>${count === null ? "" : `<small>${count}</small>`}</button>`;
  }).join("");
}

function cleanupPanel(): string {
  const body =
    state.cleanupSection === "junk"
      ? cleanupFolderSection()
      : state.cleanupSection === "registry"
        ? cleanupRegistrySection()
        : state.cleanupSection === "shortcuts"
          ? cleanupBrokenSection()
          : state.cleanupSection === "history"
            ? cleanupHistorySection()
            : cleanupAppsSection();
  return `<div class="cleanup-tabs" role="tablist" aria-label="应用管理分区">${cleanupTabsHtml()}</div><div class="cleanup-pane" role="tabpanel">${body}</div>`;
}

function toggleCleanupCandidate(id: string): void {
  if (state.cleanupBusy) return;
  const candidate = state.cleanupScan?.candidates.find((item) => item.id === id);
  if (!candidate || candidate.referenced || candidate.ignored) return;
  if (state.cleanupSelected.has(id)) state.cleanupSelected.delete(id);
  else state.cleanupSelected.add(id);
  state.cleanupPendingDelete = false;
  refreshActive();
}

function toggleCleanupSelectAll(): void {
  if (state.cleanupBusy) return;
  const selectable = cleanupCandidates().filter(
    (candidate) => !candidate.referenced && !candidate.ignored,
  );
  const selectedVisible = selectable.filter((candidate) =>
    state.cleanupSelected.has(candidate.id),
  );
  if (selectable.length > 0 && selectedVisible.length === selectable.length) {
    state.cleanupSelected = new Set<string>();
  } else {
    state.cleanupSelected = new Set(selectable.map((candidate) => candidate.id));
  }
  state.cleanupPendingDelete = false;
  refreshActive();
}

function requestCleanupDelete(): void {
  if (state.cleanupBusy) return;
  const paths = cleanupCandidates()
    .filter((candidate) => state.cleanupSelected.has(candidate.id))
    .map((candidate) => candidate.path);
  if (paths.length === 0) {
    showToast("请先选择要删除的文件夹", "info");
    return;
  }
  if (!state.cleanupPendingDelete) {
    state.cleanupPendingDelete = true;
    refreshActive();
    window.setTimeout(() => {
      if (state.cleanupPendingDelete) {
        state.cleanupPendingDelete = false;
        refreshActive();
      }
    }, 5000);
    return;
  }
  void runCleanupDelete(paths);
}

async function runCleanupDelete(paths: string[]): Promise<void> {
  state.cleanupPendingDelete = false;
  state.cleanupBusy = true;
  refreshActive();
  try {
    const report = await api.cleanupDelete(paths, state.settings.cleanupRecycleBin);
    state.cleanupLast = report;
    const deleted = new Set(report.deleted);
    if (state.cleanupScan) {
      const candidates = state.cleanupScan.candidates.filter(
        (candidate) => !deleted.has(candidate.path),
      );
      state.cleanupScan = recomputeCleanupScan(state.cleanupScan, candidates);
    }
    state.cleanupSelected = new Set<string>();
    const locked = report.locked ?? [];
    if (locked.length > 0) {
      // 仍有进程占用时弹确认框，列出进程并提供「结束后重试」。
      const remaining = paths.filter((path) => !deleted.has(path));
      state.lockedPrompt = {
        title: "仍有进程占用这些文件夹",
        description:
          "结束下列进程后会重新执行一次删除。请先确认它们不是正在使用的重要程序。",
        processes: locked,
        retry: () => runCleanupDelete(remaining),
      };
      return;
    }
    let summary = `${report.recycled ? "已移入回收站" : "已删除"} ${
      report.deleted.length
    } 个，共 ${formatBytes(report.freedBytes)}`;
    if (report.pendingReboot.length > 0) {
      summary += `；${report.pendingReboot.length} 个文件夹被占用，已安排重启后删除`;
    }
    if (report.errors.length > 0) {
      showToast(
        `${summary}；${report.errors.length} 项未能删除：${report.errors[0]}`,
        report.deleted.length > 0 ? "info" : "error",
      );
    } else {
      showToast(
        `${report.recycled ? "已移入回收站" : "已删除"} ${report.deleted.length} 个文件夹，共 ${formatBytes(
          report.freedBytes,
        )}${
          report.pendingReboot.length > 0
            ? `；${report.pendingReboot.length} 个被占用，已安排重启后删除`
            : ""
        }`,
        report.recycled ? "info" : "success",
      );
    }
  } catch (error) {
    // 全部失败时后端以字符串报错，占用的 locked 不带回；这里补查一次进程，
    // 仍能给出「结束进程后重试」的确认框；查不到则保持原有错误提示。
    try {
      const locked = await api.checkPathLocks(paths);
      if (locked.length > 0) {
        state.lockedPrompt = {
          title: "仍有进程占用这些文件夹",
          description:
            "结束下列进程后会重新执行一次删除。请先确认它们不是正在使用的重要程序。",
          processes: locked,
          retry: () => runCleanupDelete(paths),
        };
        return;
      }
    } catch {
      // 查询占用失败时直接展示原始错误
    }
    showToast(`删除残留文件夹失败：${String(error)}`, "error");
  } finally {
    state.cleanupBusy = false;
    refreshActive();
  }
}

async function openCleanupFolder(path: string): Promise<void> {
  try {
    await api.cleanupOpen(path);
  } catch (error) {
    showToast(`无法打开文件夹：${String(error)}`, "error");
  }
}

async function toggleCleanupAppDetail(id: string): Promise<void> {
  if (state.cleanupAppDetailId === id) {
    state.cleanupAppDetailId = null;
    state.cleanupAppDetail = null;
    state.cleanupAppDetailError = null;
    state.cleanupAppDetailLoading = false;
    refreshActive();
    return;
  }
  await loadCleanupAppDetail(id);
}

async function loadCleanupAppDetail(id: string): Promise<void> {
  state.cleanupAppDetailId = id;
  state.cleanupAppDetail = null;
  state.cleanupAppDetailError = null;
  state.cleanupAppDetailLoading = true;
  refreshActive();
  try {
    const detail = await api.cleanupAppDetail(id);
    if (state.cleanupAppDetailId !== id) return;
    state.cleanupAppDetail = detail;
  } catch (error) {
    if (state.cleanupAppDetailId !== id) return;
    state.cleanupAppDetailError = String(error);
  } finally {
    if (state.cleanupAppDetailId === id) {
      state.cleanupAppDetailLoading = false;
      refreshActive();
    }
  }
}

async function measureCleanupApps(): Promise<void> {
  if (state.cleanupMeasureBusy || !state.cleanupApps || state.cleanupApps.length === 0) return;
  state.cleanupMeasureBusy = true;
  refreshActive();
  try {
    const list = await api.cleanupMeasureApps(state.cleanupApps.map((app) => app.id));
    const next: Record<string, CleanupAppMeasure> = {};
    for (const item of list) next[item.id] = item;
    state.cleanupAppSizes = next;
    const counted = list.filter((item) => item.sizeBytes > 0).length;
    const dataCounted = list.filter((item) => (item.dataBytes ?? 0) > 0).length;
    showToast(
      `已统计 ${counted} 个应用，其中 ${dataCounted} 个含关联数据目录占用`,
      "success",
    );
  } catch (error) {
    showToast(`统计实际占用失败：${String(error)}`, "error");
  } finally {
    state.cleanupMeasureBusy = false;
    refreshActive();
  }
}

async function exportCleanupApps(): Promise<void> {
  if (state.cleanupExportBusy) return;
  state.cleanupExportBusy = true;
  refreshActive();
  try {
    const path = await api.cleanupExportApps(state.cleanupAppSizes);
    showToast(`已导出应用列表：${path}`, "success");
  } catch (error) {
    showToast(`导出应用列表失败：${String(error)}`, "error");
  } finally {
    state.cleanupExportBusy = false;
    refreshActive();
  }
}

async function loadCleanupHistory(): Promise<void> {
  if (state.cleanupHistoryLoading || !moduleReady("cleanup")) return;
  state.cleanupHistoryLoading = true;
  state.cleanupHistoryError = null;
  refreshActive();
  try {
    state.cleanupHistory = await api.cleanupHistory();
  } catch (error) {
    state.cleanupHistoryError = String(error);
  } finally {
    state.cleanupHistoryLoading = false;
    refreshActive();
  }
}

async function clearCleanupHistory(): Promise<void> {
  if (state.cleanupHistoryBusy) return;
  state.cleanupHistoryBusy = true;
  refreshActive();
  try {
    await api.cleanupClearHistory();
    state.cleanupHistory = [];
    showToast("已清空卸载记录", "success");
  } catch (error) {
    showToast(`清空卸载记录失败：${String(error)}`, "error");
  } finally {
    state.cleanupHistoryBusy = false;
    refreshActive();
  }
}

async function loadCleanupRegistry(): Promise<void> {
  if (state.cleanupRegistryLoading || !moduleReady("cleanup")) return;
  state.cleanupRegistryLoading = true;
  state.cleanupRegistryError = null;
  state.cleanupRegistryPending = false;
  refreshActive();
  try {
    state.cleanupRegistry = await api.cleanupScanRegistry();
    state.cleanupRegistrySelected = new Set<string>();
  } catch (error) {
    state.cleanupRegistryError = String(error);
  } finally {
    state.cleanupRegistryLoading = false;
    refreshActive();
  }
}

function toggleCleanupRegistry(id: string): void {
  if (state.cleanupRegistryBusy) return;
  if (state.cleanupRegistrySelected.has(id)) state.cleanupRegistrySelected.delete(id);
  else state.cleanupRegistrySelected.add(id);
  state.cleanupRegistryPending = false;
  refreshActive();
}

function toggleCleanupRegistrySelectAll(): void {
  if (state.cleanupRegistryBusy) return;
  const visible = filteredCleanupRegistry();
  if (visible.length === 0) return;
  const allSelected = visible.every((item) => state.cleanupRegistrySelected.has(item.id));
  const next = new Set(state.cleanupRegistrySelected);
  for (const item of visible) {
    if (allSelected) next.delete(item.id);
    else next.add(item.id);
  }
  state.cleanupRegistrySelected = next;
  state.cleanupRegistryPending = false;
  refreshActive();
}

function requestCleanupRegistryDelete(): void {
  if (state.cleanupRegistryBusy) return;
  const ids = (state.cleanupRegistry ?? [])
    .filter((item) => state.cleanupRegistrySelected.has(item.id))
    .map((item) => item.id);
  if (ids.length === 0) {
    showToast("请先选择要删除的注册表残留", "info");
    return;
  }
  if (!state.cleanupRegistryPending) {
    state.cleanupRegistryPending = true;
    refreshActive();
    window.setTimeout(() => {
      if (state.cleanupRegistryPending) {
        state.cleanupRegistryPending = false;
        refreshActive();
      }
    }, 5000);
    return;
  }
  void runCleanupRegistryDelete(ids);
}

async function runCleanupRegistryDelete(ids: string[]): Promise<void> {
  state.cleanupRegistryPending = false;
  state.cleanupRegistryBusy = true;
  refreshActive();
  try {
    const report = await api.cleanupDeleteRegistry(ids);
    state.cleanupRegistryLast = report;
    if (report.errors.length === 0) {
      const removing = new Set(ids);
      state.cleanupRegistry = (state.cleanupRegistry ?? []).filter(
        (item) => !removing.has(item.id),
      );
    }
    // 部分项可能因权限或重新校验失败而保留，重新扫描保证列表与真实状态一致。
    try {
      state.cleanupRegistry = await api.cleanupScanRegistry();
    } catch {
      // 重新扫描失败时保留现有列表
    }
    state.cleanupRegistrySelected = new Set<string>();
    if (report.removed.length > 0) {
      showToast(
        `已删除 ${report.removed.length} 个注册表残留${
          report.errors.length > 0 ? `，${report.errors.length} 项失败` : ""
        }`,
        report.errors.length > 0 ? "info" : "success",
      );
    } else {
      showToast(
        `删除注册表残留失败：${report.errors[0] ?? "未知原因"}`,
        "error",
      );
    }
  } catch (error) {
    showToast(`删除注册表残留失败：${String(error)}`, "error");
  } finally {
    state.cleanupRegistryBusy = false;
    refreshActive();
  }
}

function resetUpdateProgress(): void {
  state.updateProgress = null;
  state.updateDownloadedBytes = null;
  state.updateContentLength = 0;
  state.updateSpeedBytesPerSec = 0;
  state.updateEtaSeconds = null;
  state.updateSource = null;
}

function formatTransferSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "";
  if (bytesPerSecond >= 1024 ** 2) return `${(bytesPerSecond / 1024 ** 2).toFixed(1)} MB/s`;
  if (bytesPerSecond >= 1024) return `${Math.round(bytesPerSecond / 1024)} KB/s`;
  return `${Math.round(bytesPerSecond)} B/s`;
}

function formatTransferEta(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return rest > 0 ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
}

function updateProgressMetaText(): string {
  const parts: string[] = [];
  const downloaded = state.updateDownloadedBytes;
  const total = state.updateContentLength;
  if (downloaded !== null && downloaded > 0) {
    if (total > 0) {
      parts.push(`${formatBytes(Math.min(downloaded, total))} / ${formatBytes(total)}`);
    } else {
      parts.push(`已下载 ${formatBytes(downloaded)}`);
    }
  }
  const speed = formatTransferSpeed(state.updateSpeedBytesPerSec);
  if (speed) parts.push(speed);
  if (
    state.updateEtaSeconds !== null &&
    state.updateEtaSeconds > 0 &&
    state.updateEtaSeconds < 86_400
  ) {
    parts.push(`剩余约 ${formatTransferEta(state.updateEtaSeconds)}`);
  }
  if (state.updateSource) parts.push(`来源 ${state.updateSource}`);
  return parts.join(" · ");
}

/** 更新下载进度：就地更新进度条、速度、剩余时间与来源，避免每块数据都重建设置页。 */
function handleUpdateProgress(progress: UpdateProgress): void {
  if (!state.updateInstalling && !state.updateDownloading) return;
  const total = progress.contentLength;
  const percent =
    total > 0
      ? Math.min(100, Math.max(0, Math.round((progress.downloadedBytes / total) * 100)))
      : null;
  state.updateProgress = percent;
  state.updateDownloadedBytes = progress.downloadedBytes;
  state.updateContentLength = Math.max(0, progress.contentLength);
  state.updateSpeedBytesPerSec = Math.max(0, progress.speedBytesPerSec ?? 0);
  state.updateEtaSeconds = progress.etaSeconds ?? null;
  state.updateSource = progress.source ?? null;
  const wrap = els.modalLayer.querySelector<HTMLElement>(".update-progress");
  if (wrap) {
    const label = wrap.querySelector<HTMLElement>(".update-progress-head strong");
    if (label) label.textContent = percent == null ? "准备中" : `${percent}%`;
    const bar = wrap.querySelector<HTMLElement>(".update-progress-track span");
    if (bar) bar.style.width = `${percent ?? 0}%`;
    const meta = wrap.querySelector<HTMLElement>(".update-progress-meta");
    if (meta) {
      const text = updateProgressMetaText();
      meta.textContent = text;
      meta.hidden = !text;
    }
    return;
  }
  if (state.settingsOpen && state.settingsTab === "about") refreshActive();
}

/** 更新状态只影响设置 › 关于，不在主界面触发重绘或弹窗。 */
function refreshUpdateUi(): void {
  if (state.settingsOpen && state.settingsTab === "about") refreshActive();
}

let updatePromptShown = false;
let updatePromptPending = false;

/**
 * 自动更新失败后的重试间隔（30 秒起，逐次翻倍，最长 30 分钟）。
 * 网络短暂波动时无需用户手动点检查；成功后重置退避计数。
 */
const UPDATE_RETRY_DELAYS_MS = [
  30_000, 60_000, 120_000, 300_000, 600_000, 1_200_000, 1_800_000,
];
let updateRetryTimer: number | null = null;
let updateRetryAttempt = 0;

function formatUpdateRetryTime(at: number): string {
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(at);
}

function clearUpdateRetry(): void {
  if (updateRetryTimer !== null) {
    window.clearTimeout(updateRetryTimer);
    updateRetryTimer = null;
  }
  state.updateRetryAt = null;
}

function resetUpdateRetry(): void {
  clearUpdateRetry();
  updateRetryAttempt = 0;
}

/**
 * 检查更新或后台下载失败后安排一次自动重试；只在开启自动更新时运行。
 * 重试前会再次确认没有正在进行的下载 / 安装，避免并发触发。
 */
function scheduleUpdateRetry(): void {
  if (updateRetryTimer !== null) return;
  if (!state.settings.autoDownloadUpdates || state.updateStaged || state.updateInstalling) {
    return;
  }
  const delay =
    UPDATE_RETRY_DELAYS_MS[Math.min(updateRetryAttempt, UPDATE_RETRY_DELAYS_MS.length - 1)];
  updateRetryAttempt += 1;
  state.updateRetryAt = Date.now() + delay;
  refreshUpdateUi();
  updateRetryTimer = window.setTimeout(() => {
    updateRetryTimer = null;
    state.updateRetryAt = null;
    if (!state.settings.autoDownloadUpdates) {
      refreshUpdateUi();
      return;
    }
    if (
      state.updateStaged ||
      state.updateDownloading ||
      state.updateInstalling ||
      state.updateChecking
    ) {
      return;
    }
    if (state.updateInfo) {
      void startBackgroundUpdate(state.updateInfo);
    } else {
      void autoCheckForUpdates();
    }
  }, delay);
}

/** 启动时自动检查一次更新：失败静默；开启自动更新时后台下载，不打断当前使用。 */
async function autoCheckForUpdates(): Promise<void> {
  if (
    state.updateChecking ||
    state.updateInstalling ||
    state.updateDownloading ||
    state.updateChecked
  ) {
    return;
  }
  try {
    const info = await api.checkUpdate();
    state.updateChecked = true;
    state.updateLastCheckedAt = Date.now();
    resetUpdateRetry();
    if (!info) return;
    state.updateInfo = info;
    refreshUpdateUi();
    if (state.settings.autoDownloadUpdates) {
      await startBackgroundUpdate(info);
    } else {
      await promptUpdateAvailable();
    }
  } catch {
    // 离线或网络异常时静默；开启自动更新时按退避间隔自动重试，仍可在设置里手动检查。
    scheduleUpdateRetry();
  }
}

/**
 * 后台静默下载更新包：下载和签名校验期间应用照常使用，不弹安装程序、不重启。
 * 下载完成后只等待窗口隐藏、最小化或退出等安全时机再静默安装。
 */
async function startBackgroundUpdate(info: UpdateInfo): Promise<void> {
  if (state.updateInstalling || state.updateDownloading) return;
  clearUpdateRetry();
  if (state.updateStaged && state.updateInfo?.version === info.version) {
    resetUpdateRetry();
    await maybeInstallStagedUpdate();
    return;
  }
  state.updateDownloading = true;
  state.updateStaged = false;
  resetUpdateProgress();
  state.updateError = null;
  refreshUpdateUi();
  try {
    const staged = await api.downloadUpdate(info.version);
    state.updateInfo = staged ?? info;
    state.updateDownloading = false;
    resetUpdateProgress();
    if (!state.settings.autoDownloadUpdates) {
      // 下载期间用户关闭了自动更新：丢弃已下载包，保留更新提示供手动安装。
      await api.clearStagedUpdate().catch(() => undefined);
      state.updateStaged = false;
      resetUpdateRetry();
      refreshUpdateUi();
      return;
    }
    state.updateStaged = true;
    resetUpdateRetry();
    refreshUpdateUi();
    if (!backgroundSuspended && (await windowActive())) {
      showToast(
        `新版本 v${state.updateInfo.version} 已在后台下载完成，隐藏到托盘或退出时自动安装`,
        "info",
      );
    }
    await maybeInstallStagedUpdate();
  } catch (error) {
    state.updateDownloading = false;
    resetUpdateProgress();
    const raw = String(error);
    state.updateError = raw.startsWith("下载或安装更新失败") ? raw : `更新下载失败：${raw}`;
    scheduleUpdateRetry();
    refreshUpdateUi();
  }
}

/** 只有窗口不可见、最小化或已隐藏时才真正安装，避免打断正在使用的用户。 */
async function maybeInstallStagedUpdate(): Promise<void> {
  if (!state.updateStaged || !state.settings.autoDownloadUpdates || state.updateInstalling) return;
  if (backgroundSuspended || !(await windowActive())) {
    await installStagedUpdate(true);
  }
}

/** 窗口隐藏 / 最小化时同步触发一次静默安装检查。 */
function requestHiddenAutoInstall(): void {
  if (
    !state.updateStaged ||
    !state.settings.autoDownloadUpdates ||
    state.updateInstalling ||
    state.updateDownloading
  ) {
    return;
  }
  void installStagedUpdate(true);
}

/** 有可用更新时提示一次；窗口隐藏或最小化时先记下，回到前台再提示。 */
async function promptUpdateAvailable(): Promise<void> {
  const info = state.updateInfo;
  if (!info || updatePromptShown) return;
  if (!(await windowActive())) {
    updatePromptPending = true;
    return;
  }
  updatePromptShown = true;
  updatePromptPending = false;
  showToast(`发现新版本 v${info.version}`, "info", {
    label: "查看更新",
    onClick: () => openSettings("about"),
  });
}

async function checkForUpdates(): Promise<void> {
  if (state.updateChecking || state.updateInstalling || state.updateDownloading) return;
  resetUpdateRetry();
  state.updateChecking = true;
  state.updateError = null;
  refreshActive();
  try {
    const info = await api.checkUpdate();
    state.updateChecked = true;
    state.updateLastCheckedAt = Date.now();
    state.updateInfo = info;
    if (!info) {
      resetUpdateRetry();
      showToast("已是最新版本", "info");
    } else if (state.settings.autoDownloadUpdates) {
      await startBackgroundUpdate(info);
    }
  } catch (error) {
    const raw = String(error);
    const message = raw.startsWith("检查更新失败") ? raw : `检查更新失败：${raw}`;
    state.updateError = message;
    scheduleUpdateRetry();
    showToast(message, "error");
  } finally {
    state.updateChecking = false;
    refreshActive();
  }
}

/**
 * 安装更新：hidden=true 时静默安装并以隐藏方式重启回托盘（不弹窗、不抢焦点）；
 * 手动在关于页点击安装时走可见流程。桌面端安装程序启动后进程会退出。
 */
async function installStagedUpdate(hidden: boolean): Promise<void> {
  if (state.updateInstalling || (!state.updateInfo && !state.updateStaged)) return;
  resetUpdateRetry();
  state.updateInstalling = true;
  state.updateDownloading = false;
  resetUpdateProgress();
  state.updateError = null;
  if (!hidden) refreshUpdateUi();
  try {
    await api.installUpdate({ hidden, restart: true });
    // 桌面端正常路径会退出并交给安装程序，能走到这里说明已安装完成或处于预览模式。
    state.updateInstalling = false;
    resetUpdateProgress();
    state.updateStaged = false;
    state.updateInfo = null;
    state.updateChecked = true;
    refreshUpdateUi();
    if (!hidden) {
      showToast(
        isTauri ? "更新已安装，正在重启启点…" : "预览模式：已模拟完成更新安装",
        "success",
      );
    }
  } catch (error) {
    state.updateInstalling = false;
    resetUpdateProgress();
    const raw = String(error);
    const message =
      raw.startsWith("下载或安装更新失败") || raw.startsWith("更新安装失败")
        ? raw
        : `更新安装失败：${raw}`;
    state.updateError = message;
    scheduleUpdateRetry();
    refreshUpdateUi();
    if (!hidden) {
      showToast(`${message}；可复制下方手动下载地址安装`, "error");
    }
  }
}

async function startUpdateInstall(): Promise<void> {
  if (!state.updateInfo || state.updateInstalling || state.updateDownloading) return;
  await installStagedUpdate(false);
}

function settingsImportPreviewHtml(): string {
  const pending = state.settingsImportPending;
  if (!pending) return "";
  const settings = pending.settings;
  const detail = [
    `${settings.categories.length} 个分类`,
    `${settings.pinned.length} 个常用固定`,
    `${settings.customThemes.length} 套自定义主题`,
    `${Object.keys(settings.overrides).length} 个分类覆盖`,
  ];
  return `<div class="backup-confirm">
    <div class="backup-confirm-head">${icon("info")}<strong>恢复设置备份？</strong></div>
    <p class="backup-confirm-meta">文件：${escapeHtml(pending.fileName)}${
      pending.appVersion ? ` · 备份版本 v${escapeHtml(pending.appVersion)}` : ""
    }${pending.exportedAt ? ` · 导出时间 ${formatDateTime(pending.exportedAt)}` : ""}</p>
    <div class="backup-summary">${detail
      .map((item) => `<span>${escapeHtml(item)}</span>`)
      .join("")}</div>
    <p class="backup-confirm-note">恢复后将覆盖当前设置；备份不包含壁纸图片，本机不存在的壁纸会自动停用。应用本身与扫描缓存不受影响。</p>
    <div class="backup-confirm-actions">
      <button class="ghost-btn" data-settings-action="settings-import-cancel"${
        state.settingsImportBusy ? " disabled" : ""
      }>取消</button>
      <button class="primary-btn" data-settings-action="settings-import-confirm"${
        state.settingsImportBusy ? " disabled" : ""
      }>${state.settingsImportBusy ? '<span class="inline-spinner"></span>' : icon("check")}${
        state.settingsImportBusy ? "恢复中…" : "确认恢复"
      }</button>
    </div>
  </div>`;
}

async function exportSettingsBackup(): Promise<void> {
  if (state.settingsBackupBusy) return;
  await saveChain;
  state.settingsBackupBusy = true;
  state.settingsBackupPath = null;
  refreshActive();
  try {
    const path = await api.exportSettingsBackup();
    state.settingsBackupPath = path;
    showToast(`设置备份已导出：${path}`, "success", {
      label: "打开所在文件夹",
      onClick: () => void openDiagnosticsFolder(path),
    });
  } catch (error) {
    showToast(`导出设置备份失败：${String(error)}`, "error");
  } finally {
    state.settingsBackupBusy = false;
    refreshActive();
  }
}

async function loadSettingsBackupFile(file: File): Promise<void> {
  state.settingsImportError = null;
  state.settingsImportPending = null;
  try {
    if (file.size > 4 * 1024 * 1024) throw new Error("备份文件过大（超过 4 MB）");
    const text = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("不是有效的 JSON 文件");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("备份文件格式无效");
    }
    const envelope = parsed as Record<string, unknown>;
    let rawSettings: unknown = envelope;
    let appVersion: string | null = null;
    let exportedAt: number | null = null;
    if (envelope.type === "settings-backup" || (envelope.settings && typeof envelope.settings === "object")) {
      if (envelope.app && envelope.app !== "QiDian") {
        throw new Error("这不是启点的设置备份");
      }
      rawSettings = envelope.settings;
      appVersion = typeof envelope.appVersion === "string" ? envelope.appVersion : null;
      exportedAt = typeof envelope.exportedAt === "number" ? envelope.exportedAt : null;
    }
    if (!rawSettings || typeof rawSettings !== "object" || Array.isArray(rawSettings)) {
      throw new Error("备份文件缺少设置内容");
    }
    const candidate = rawSettings as Record<string, unknown>;
    if (typeof candidate.theme !== "string" && !Array.isArray(candidate.categories)) {
      throw new Error("备份文件缺少设置内容");
    }
    const settings = normalizeSettings(rawSettings);
    state.settingsImportPending = {
      settings,
      fileName: file.name || "settings.json",
      appVersion,
      exportedAt,
    };
    refreshActive();
  } catch (error) {
    state.settingsImportPending = null;
    state.settingsImportError = error instanceof Error ? error.message : String(error);
    showToast(`读取备份失败：${state.settingsImportError}`, "error");
    refreshActive();
  }
}

async function confirmSettingsImport(): Promise<void> {
  const pending = state.settingsImportPending;
  if (!pending || state.settingsImportBusy) return;
  await saveChain;
  state.settingsImportBusy = true;
  state.settingsImportError = null;
  refreshActive();
  try {
    const settings = await api.importSettingsBackup(pending.settings);
    state.settings = settings;
    state.activeNav = "all";
    state.overviewLoaded = false;
    state.wallpaperThumbs = {};
    state.wallpaperData = "";
    wallpaperFull = null;
    state.settingsImportPending = null;
    applyAppearance();
    void syncWallpaperData();
    showToast("已从备份恢复设置", "success");
    renderAll();
  } catch (error) {
    state.settingsImportError = `恢复设置失败：${String(error)}`;
    showToast(state.settingsImportError, "error");
  } finally {
    state.settingsImportBusy = false;
    refreshActive();
  }
}

async function exportDiagnosticsBundle(): Promise<void> {
  if (state.diagExporting) return;
  state.diagExporting = true;
  refreshActive();
  try {
    const path = await api.exportDiagnostics();
    state.diagPath = path;
    showToast(`诊断包已导出：${path}`, "success", {
      label: "打开所在文件夹",
      onClick: () => void openDiagnosticsFolder(path),
    });
  } catch (error) {
    showToast(`导出诊断包失败：${String(error)}`, "error");
  } finally {
    state.diagExporting = false;
    refreshActive();
  }
}

/** 打开导出文件所在目录：后端只允许桌面目录下 QiDian- 前缀的导出文件。 */
async function openDiagnosticsFolder(path: string): Promise<void> {
  try {
    await api.openExportFolder(path);
  } catch {
    showToast(`无法自动打开文件夹，请手动打开：${path}`, "info");
  }
}

async function retryLockedProcesses(): Promise<void> {
  const prompt = state.lockedPrompt;
  if (!prompt || state.lockedBusy) return;
  state.lockedBusy = true;
  refreshActive();
  try {
    const targets: ProcessTarget[] = prompt.processes.map((process) => ({
      pid: process.pid,
      name: process.name,
    }));
    const report = await api.terminateProcesses(targets);
    if (report.terminated > 0) {
      showToast(`已结束 ${report.terminated} 个进程，正在重试…`, "info");
    }
    if (report.failed.length > 0) {
      showToast(`部分进程未能结束：${report.failed[0].error}`, "error");
    }
    // 关闭对话框后复用各自捕获的调用参数重新执行。
    const retry = prompt.retry;
    state.lockedPrompt = null;
    state.lockedBusy = false;
    await retry();
  } catch (error) {
    state.lockedBusy = false;
    showToast(`结束进程失败：${String(error)}`, "error");
    refreshActive();
  }
}

/** 打开统一的卸载确认面板（应用管理列表与命令中心共用）。 */
function openUninstallDialog(app: CleanupApp): void {
  if (uninstallBusy()) return;
  state.uninstallFlow = {
    app,
    removeLeftovers: false,
    removeData: false,
    stage: "confirm",
    report: null,
    error: null,
  };
  renderOverlays();
}

function openUninstallDialogById(id: string): void {
  const app = state.cleanupApps?.find((item) => item.id === id);
  if (!app || !app.uninstallable) return;
  openUninstallDialog(app);
}

/** 命令中心入口：按安装目录/名称把启动台应用映射到卸载登记，再进入同一确认面板。 */
async function openUninstallForLauncherApp(app: AppEntry): Promise<void> {
  if (!moduleReady("cleanup")) {
    showToast("应用管理插件未安装，暂不能卸载", "info");
    return;
  }
  if (!state.cleanupApps) {
    state.cleanupAppsLoading = true;
    try {
      state.cleanupApps = await api.cleanupApps();
      state.cleanupAppsError = null;
    } catch (error) {
      state.cleanupAppsError = String(error);
    } finally {
      state.cleanupAppsLoading = false;
    }
  }
  const match = (state.cleanupApps ?? []).find(
    (item) => item.uninstallable && cleanupAppMatchesEntry(app, item),
  );
  if (!match) {
    showToast(`未找到 ${app.name} 的卸载登记，可在「应用管理」中查看`, "info");
    refreshActive();
    return;
  }
  openUninstallDialog(match);
}

function toggleUninstallLeftovers(): void {
  const flow = state.uninstallFlow;
  if (!flow || flow.stage !== "confirm") return;
  flow.removeLeftovers = !flow.removeLeftovers;
  renderOverlays();
}

function toggleUninstallData(): void {
  const flow = state.uninstallFlow;
  if (!flow || flow.stage !== "confirm") return;
  flow.removeData = !flow.removeData;
  renderOverlays();
}

function closeUninstallDialog(): void {
  if (uninstallBusy()) return;
  state.uninstallFlow = null;
  renderOverlays();
}

function handleUninstallAction(action: string | undefined): void {
  if (action === "cancel") closeUninstallDialog();
  else if (action === "toggle-leftovers") toggleUninstallLeftovers();
  else if (action === "toggle-data") toggleUninstallData();
  else if (action === "start") void runUninstallFlow();
  else if (action === "cleanup-remaining") void cleanupRemainingAfterUninstall();
  else if (action === "open-shortcuts") openUninstallShortcuts();
}

/** 安装目录相等（忽略大小写与尾部分隔符）或名称一致时，视为同一个应用。 */
function cleanupAppMatchesEntry(entry: AppEntry, app: CleanupApp): boolean {
  const normalizePath = (value?: string | null) =>
    (value ?? "").replace(/[\\/]+$/, "").toLowerCase();
  const entryPath = normalizePath(entry.installLocation);
  const appPath = normalizePath(app.installLocation);
  if (
    entryPath &&
    appPath &&
    (entryPath === appPath ||
      entryPath.startsWith(`${appPath}\\`) ||
      appPath.startsWith(`${entryPath}\\`))
  ) {
    return true;
  }
  return entry.name.trim().toLowerCase() === app.name.trim().toLowerCase();
}

/** 卸载成功后立刻从启动台列表移除，并清理相关缓存与空引用。 */
function removeUninstalledApp(app: CleanupApp): boolean {
  const removedIds = new Set(
    state.apps.filter((entry) => cleanupAppMatchesEntry(entry, app)).map((entry) => entry.id),
  );
  markAppsMutated();
  if (removedIds.size === 0) return false;
  state.apps = state.apps.filter((entry) => !removedIds.has(entry.id));
  forgetRemovedAppIds(removedIds);
  return true;
}

/** 卸载流程：确认 → 调起卸载程序 → 等待结束 →（可选）清理残留 → 结果摘要。 */
async function runUninstallFlow(): Promise<void> {
  const flow = state.uninstallFlow;
  if (!flow || uninstallBusy()) return;
  if (flow.stage !== "confirm" && flow.stage !== "failed") return;
  const app = flow.app;
  const removeLeftovers = flow.removeLeftovers;
  const removeData = flow.removeData;
  flow.stage = "uninstaller";
  flow.report = null;
  flow.error = null;
  renderOverlays();

  // 后端一次性完成“卸载 + 残留清理”，这里用短暂延时把两个阶段分别呈现出来。
  const waitTimer = window.setTimeout(() => {
    if (state.uninstallFlow === flow && flow.stage === "uninstaller") {
      flow.stage = "waiting";
      renderOverlays();
    }
  }, 800);

  let removed = false;
  try {
    const report = await api.cleanupUninstall(app.id, removeLeftovers, removeData);
    window.clearTimeout(waitTimer);
    if (state.uninstallFlow !== flow) return;
    if (removeLeftovers || removeData) {
      flow.stage = "cleanup";
      renderOverlays();
    }
    flow.report = report;
    const exitOk = uninstallExitOk(report);
    flow.stage = exitOk && report.errors.length === 0 ? "done" : "failed";
    if (exitOk) {
      removed = removeUninstalledApp(app);
      state.cleanupApps = (state.cleanupApps ?? []).filter((item) => item.id !== app.id);
      if (state.cleanupAppDetailId === app.id) {
        state.cleanupAppDetailId = null;
        state.cleanupAppDetail = null;
        state.cleanupAppDetailLoading = false;
        state.cleanupAppDetailError = null;
      }
      void loadCleanupHistory();
      if ((report.removedShortcuts?.length ?? 0) > 0 && state.brokenShortcuts) {
        const removedShortcutSet = new Set(report.removedShortcuts ?? []);
        state.brokenShortcuts = state.brokenShortcuts.filter(
          (item) => !removedShortcutSet.has(item.path),
        );
        state.brokenSelected = new Set(
          [...state.brokenSelected].filter((path) => !removedShortcutSet.has(path)),
        );
      }
      const removedCleanupDirs = [...report.removedDirs, ...report.removedDataDirs];
      if (removedCleanupDirs.length > 0 && state.cleanupScan) {
        const removedDirs = new Set(removedCleanupDirs);
        state.cleanupScan = {
          ...state.cleanupScan,
          candidates: state.cleanupScan.candidates.filter(
            (candidate) => !removedDirs.has(candidate.path),
          ),
        };
      }
      const removedShortcuts = report.removedShortcuts?.length ?? 0;
      const cleanedDirs =
        (removeLeftovers || removeData) && removedCleanupDirs.length > 0
          ? `，清理 ${removedCleanupDirs.length} 个残留目录（${formatBytes(report.freedBytes)}）`
          : "";
      const cleaned =
        `${cleanedDirs}${removedShortcuts > 0 ? `，清理 ${removedShortcuts} 个失效快捷方式` : ""}`;
      const residualTotal =
        (report.remainingDirs?.length ?? 0) + (report.remainingDataDirs?.length ?? 0);
      const residualNote =
        residualTotal > 0
          ? `，复检仍有 ${residualTotal} 个残留目录（${formatBytes(report.leftoverBytes ?? 0)}）`
          : report.remainingShortcuts?.length
            ? `，复检发现 ${report.remainingShortcuts.length} 个失效快捷方式`
            : report.registryEntryRemaining
              ? "，卸载登记项仍存在"
              : "";
      showToast(
        report.errors.length > 0
          ? `已卸载 ${app.name}，但残留清理未完成`
          : report.errors.length === 0 && residualTotal === 0 && !report.remainingShortcuts?.length && !report.registryEntryRemaining
            ? `已卸载 ${app.name}${cleaned}，复检通过`
            : `已卸载 ${app.name}${cleaned}${residualNote}`,
        report.errors.length > 0 ? "error" : residualTotal > 0 || report.remainingShortcuts?.length ? "info" : "success",
      );
      void pruneMissingApps(true);
    } else {
      showToast(
        `卸载 ${app.name} 失败：${report.errors[0] ?? "卸载程序未正常结束"}`,
        "error",
      );
    }
    if (
      report.errors.length > 0 &&
      report.locked.length > 0 &&
      flow.removeLeftovers &&
      !flow.removeData &&
      report.registryRemoved &&
      flow.app.installLocation
    ) {
      state.lockedPrompt = {
        title: `仍有进程占用 ${app.name} 的残留目录`,
        description: `已卸载 ${app.name}，但残留目录仍被下列进程占用。结束它们后会继续清理，不会再次运行卸载程序。请先确认它们不是正在使用的重要程序。`,
        processes: report.locked,
        retry: () => retryUninstallFlow(),
      };
    }
  } catch (error) {
    window.clearTimeout(waitTimer);
    if (state.uninstallFlow !== flow) return;
    flow.error = String(error);
    flow.stage = "failed";
    showToast(`卸载失败：${String(error)}`, "error");
  } finally {
    window.clearTimeout(waitTimer);
    if (removed) renderAll();
    else refreshActive();
  }
}

/** 锁占用确认框结束进程后的重试：已卸载则只补删残留，否则重走卸载。 */
async function retryUninstallFlow(): Promise<void> {
  const flow = state.uninstallFlow;
  if (!flow || uninstallBusy()) return;
  const report = flow.report;
  if (
    report &&
    uninstallExitOk(report) &&
    ((report.remainingDirs?.length ?? 0) > 0 || (report.remainingDataDirs?.length ?? 0) > 0)
  ) {
    await cleanupRemainingAfterUninstall();
    return;
  }
  if (
    report &&
    uninstallExitOk(report) &&
    report.registryRemoved &&
    flow.removeLeftovers &&
    flow.app.installLocation
  ) {
    await continueLeftoverCleanup(flow);
    return;
  }
  await runUninstallFlow();
}

/** 卸载完成后用户选择继续清理复检发现的残留目录（不重新运行卸载程序）。 */
async function cleanupRemainingAfterUninstall(): Promise<void> {
  const flow = state.uninstallFlow;
  if (!flow || uninstallBusy()) return;
  const report = flow.report;
  if (!report) return;
  const remainingDirs = report.remainingDirs ?? [];
  const remainingDataDirs = report.remainingDataDirs ?? [];
  const paths = [...remainingDirs, ...remainingDataDirs];
  if (paths.length === 0) return;
  flow.removeLeftovers = true;
  flow.removeData = true;
  flow.stage = "cleanup";
  flow.error = null;
  renderOverlays();
  try {
    const result = await api.cleanupDelete(paths, false);
    if (state.uninstallFlow !== flow) return;
    const cleaned = new Set([...result.deleted, ...result.pendingReboot]);
    const removedDirs = remainingDirs.filter((path) => cleaned.has(path));
    const removedDataDirs = remainingDataDirs.filter((path) => cleaned.has(path));
    flow.report = {
      ...report,
      removedDirs: [...report.removedDirs, ...removedDirs],
      removedDataDirs: [...report.removedDataDirs, ...removedDataDirs],
      freedBytes: report.freedBytes + result.freedBytes,
      files: report.files + result.files,
      remainingDirs: remainingDirs.filter((path) => !cleaned.has(path)),
      remainingDataDirs: remainingDataDirs.filter((path) => !cleaned.has(path)),
      leftoverBytes: Math.max(0, (report.leftoverBytes ?? 0) - result.freedBytes),
      leftoverFiles: Math.max(0, (report.leftoverFiles ?? 0) - result.files),
      errors: result.errors,
      locked: result.locked,
    };
    flow.stage = result.errors.length > 0 ? "failed" : "done";
    if (result.errors.length > 0) {
      showToast(`仍有 ${result.errors.length} 项残留未能清理：${result.errors[0]}`, "error");
    } else {
      showToast(
        result.freedBytes > 0
          ? `已清理剩余残留，释放 ${formatBytes(result.freedBytes)}`
          : "已清理剩余残留",
        "success",
      );
    }
    void loadCleanupHistory();
  } catch (error) {
    if (state.uninstallFlow === flow) {
      flow.error = String(error);
      flow.stage = "failed";
      showToast(`清理剩余残留失败：${String(error)}`, "error");
    }
  } finally {
    renderOverlays();
    refreshActive();
  }
}

/** 关闭卸载结果面板并跳转到失效快捷方式分区。 */
function openUninstallShortcuts(): void {
  state.uninstallFlow = null;
  renderOverlays();
  state.workspace = "cleanup";
  state.cleanupSection = "shortcuts";
  state.resetScroll = true;
  renderAll();
  if (!state.brokenShortcuts && !state.brokenScanLoading) void loadBrokenShortcuts();
}

/** 卸载程序已成功但残留目录被占用时，仅重试删除安装目录。 */
async function continueLeftoverCleanup(flow: UninstallFlow): Promise<void> {
  const directory = flow.app.installLocation;
  if (!directory) return;
  flow.stage = "cleanup";
  flow.error = null;
  renderOverlays();
  try {
    const result = await api.cleanupDelete([directory], false);
    if (state.uninstallFlow !== flow) return;
    const previous = flow.report;
    const cleaned = new Set([...result.deleted, ...result.pendingReboot]);
    flow.report = {
      ...(previous ?? { registryRemoved: true }),
      appName: previous?.appName ?? flow.app.name,
      exitCode: previous?.exitCode ?? 0,
      timedOut: previous?.timedOut ?? false,
      removedDirs: [
        ...(previous?.removedDirs ?? []),
        ...result.deleted,
        ...result.pendingReboot,
      ],
      removedDataDirs: previous?.removedDataDirs ?? [],
      freedBytes: (previous?.freedBytes ?? 0) + result.freedBytes,
      files: (previous?.files ?? 0) + result.files,
      remainingDirs: (previous?.remainingDirs ?? []).filter((path) => !cleaned.has(path)),
      remainingDataDirs: previous?.remainingDataDirs ?? [],
      leftoverBytes: Math.max(0, (previous?.leftoverBytes ?? 0) - result.freedBytes),
      leftoverFiles: Math.max(0, (previous?.leftoverFiles ?? 0) - result.files),
      registryRemoved: previous?.registryRemoved ?? true,
      errors: result.errors,
      locked: result.locked,
    };
    flow.stage = result.errors.length > 0 ? "failed" : "done";
    if (result.errors.length > 0) {
      showToast(`残留清理未完成：${result.errors[0]}`, "error");
      if (result.locked.length > 0) {
        state.lockedPrompt = {
          title: `仍有进程占用 ${flow.app.name} 的安装目录`,
          description: "结束下列进程后会继续清理残留目录。请先确认它们不是正在使用的重要程序。",
          processes: result.locked,
          retry: () => retryUninstallFlow(),
        };
      }
    } else {
      showToast(
        result.freedBytes > 0
          ? `已清理 ${flow.app.name} 的残留，释放 ${formatBytes(result.freedBytes)}`
          : `已清理 ${flow.app.name} 的残留`,
        "success",
      );
    }
  } catch (error) {
    if (state.uninstallFlow === flow) {
      flow.error = String(error);
      flow.stage = "failed";
      showToast(`残留清理失败：${String(error)}`, "error");
    }
  } finally {
    renderOverlays();
    refreshActive();
  }
}

/* ── memory ─────────────────────────────────────────────────── */

function memoryModeCard(mode: MemoryMode, glyphName: string, title: string, desc: string): string {
  const active = state.settings.memoryMode === mode;
  return `<button class="mem-mode${active ? " is-active" : ""}" data-settings-action="memory-mode" data-value="${mode}" aria-pressed="${active}"${
    state.memoryBusy ? " disabled" : ""
  }>
    <span class="mem-mode-icon">${icon(glyphName)}</span>
    <span><strong>${title}</strong><small>${desc}</small></span>
  </button>`;
}

const MEMORY_PRESSURE_LABELS: Record<MemoryPressureLevel, string> = {
  ample: "充裕",
  balanced: "平稳",
  strained: "偏高",
  critical: "紧张",
};

const MEMORY_DEPTH_OPTIONS: { id: MemoryTrimDepth; label: string; hint: string }[] = [
  { id: "gentle", label: "温和", hint: "最多 2 个应用 · 冷却 15 分钟" },
  { id: "balanced", label: "均衡", hint: "最多 4 个应用 · 冷却 10 分钟" },
  { id: "deep", label: "深度", hint: "最多 8 个应用 · 冷却 5 分钟" },
];

const MEMORY_TRIGGER_LABELS: Record<string, string> = {
  manual: "手动固定",
  emergency: "紧急低内存",
  event_low: "系统低内存通知",
  commit: "提交内存压力",
  threshold: "达到降档阈值",
  predictive: "趋势预测提前降档",
  event_high: "系统恢复通知",
  recovery: "压力恢复",
  cooldown: "切换冷却中",
  hold: "保持观察",
  hidden: "窗口隐藏",
  shown: "窗口显示",
};

function memoryPressureLabel(level: MemoryPressureLevel): string {
  return MEMORY_PRESSURE_LABELS[level] ?? "平稳";
}

function memoryDepthLabel(depth: MemoryTrimDepth): string {
  return MEMORY_DEPTH_OPTIONS.find((option) => option.id === depth)?.label ?? "均衡";
}

function memoryTriggerLabel(trigger: string): string {
  return MEMORY_TRIGGER_LABELS[trigger] ?? trigger;
}

function memoryAppTitle(key: string): string {
  const group = state.memoryTop?.find((item) => item.key === key);
  if (group) return group.title;
  if (!key) return "未知应用";
  return key
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join(" ");
}

function memoryMetrics(): string {
  if (state.memoryError && !state.memoryStatus) {
    return perfState(`读取内存状态失败：${state.memoryError}`, true, "memory-refresh");
  }
  if (!state.memoryStatus) {
    return perfState("正在读取内存状态…", false, "memory-refresh");
  }
  const status = state.memoryStatus;
  const used = Math.max(0, Math.min(100, status.systemUsedPercent));
  const pressureLabel = memoryPressureLabel(status.pressureLevel);
  const last = status.lastAction;
  const powerLabel =
    status.powerSource === "battery"
      ? `电池${status.batteryPercent != null ? ` ${status.batteryPercent}%` : ""}`
      : status.powerSource === "ac"
        ? "已接通电源"
        : "电源未知";
  const monitor =
    status.monitor === "event"
      ? "系统通知 · 自适应巡检"
      : status.monitor === "timer"
        ? `每 ${status.effectiveIntervalSec} 秒检查`
        : "手动固定";
  const commitPercent = Math.max(
    0,
    Math.min(100, status.systemCommitUsedPercent),
  );
  const commitUsed = Math.max(
    0,
    status.systemCommitTotalBytes - status.systemCommitAvailBytes,
  );
  const idleMinutes = Math.floor(status.userIdleSeconds / 60);
  const idleText = idleMinutes >= 1 ? `${idleMinutes} 分钟未操作` : "刚刚有操作";
  const meterTone = (percent: number): string =>
    percent >= 90 ? " is-high" : percent >= 80 ? " is-warn" : "";
  return `<div class="perf-metrics">
    <div class="perf-metric">
      <div class="perf-metric-head">${icon("cpu")}系统内存<strong>${used}%</strong></div>
      <div class="perf-metric-value">${formatBytes(status.systemAvailBytes)} 可用</div>
      <div class="perf-meter"><span style="width:${used}%" class="${meterTone(used)}"></span></div>
      <div class="perf-metric-sub">共 ${formatBytes(status.systemTotalBytes)} · 压力${pressureLabel} ${status.pressureScore} · ${powerLabel}</div>
    </div>
    <div class="perf-metric">
      <div class="perf-metric-head">${icon("hard-drive")}启点占用<strong>工作集</strong></div>
      <div class="perf-metric-value">${formatBytes(status.selfWorkingSetBytes)}</div>
      <div class="perf-metric-sub">私有 ${formatBytes(status.selfPrivateBytes)}</div>
    </div>
    <div class="perf-metric">
      <div class="perf-metric-head">${icon("zap")}当前档位<strong>${monitor}</strong></div>
      <div class="perf-metric-value">${status.level === "low" ? "低占用" : "正常"}</div>
      <div class="perf-metric-sub">${
        status.level === "low" ? "后台与低内存时优先省内存" : "优先保证界面响应速度"
      }</div>
    </div>
    <div class="perf-metric">
      <div class="perf-metric-head">${icon("refresh")}上次调节<strong>本次运行</strong></div>
      <div class="perf-metric-value">${last ? escapeHtml(last.reason) : "暂无记录"}</div>
      <div class="perf-metric-sub">${
        last
          ? `${last.level === "low" ? "切到低占用" : "恢复正常"}${
              last.releasedBytes > 0 ? ` · 释放 ${formatBytes(last.releasedBytes)}` : ""
            }`
          : "本次运行尚未记录"
      }</div>
    </div>
    <div class="perf-metric">
      <div class="perf-metric-head">${icon("layers")}提交内存<strong>${commitPercent}%</strong></div>
      <div class="perf-metric-value">${formatBytes(commitUsed)} / ${formatBytes(
        status.systemCommitTotalBytes,
      )}</div>
      <div class="perf-meter"><span style="width:${commitPercent}%" class="${meterTone(commitPercent)}"></span></div>
      <div class="perf-metric-sub">${
        status.commitPressure ? "接近上限，建议关闭占用高的应用" : "页面文件与物理内存合计"
      }</div>
    </div>
    <div class="perf-metric">
      <div class="perf-metric-head">${icon("clock")}空闲释放<strong>${
        status.idleTrim ? "已开启" : "已关闭"
      }</strong></div>
      <div class="perf-metric-value">${idleText}</div>
      <div class="perf-metric-sub">离开 5 分钟后，压力指数 ≥35 或使用率 ≥60% 时释放；冷却 5–20 分钟自适应</div>
    </div>
  </div>`;
}

function memoryPressureCard(): string {
  const status = state.memoryStatus;
  if (!status) return "";
  const score = Math.max(0, Math.min(100, status.pressureScore));
  const level = status.pressureLevel;
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const dash = (score / 100) * circumference;
  const components = status.pressureComponents;
  const factors = [
    { label: "阈值位置", weight: "62%", value: components.threshold, max: 100, text: `${components.threshold}` },
    { label: "绝对使用率", weight: "14%", value: components.absolute, max: 100, text: `${components.absolute}` },
    { label: "安全余量", weight: "12%", value: components.headroom, max: 100, text: `${components.headroom}` },
    { label: "提交内存", weight: "12%", value: components.commit, max: 100, text: `${components.commit}` },
    { label: "趋势加分", weight: "+12", value: components.trend, max: 12, text: `+${components.trend}` },
  ];
  const factorRows = factors
    .map(
      (factor) => `<div class="mem-factor">
        <span class="mem-factor-label">${factor.label}<small>${factor.weight}</small></span>
        <span class="mem-factor-bar"><i style="width:${Math.max(0, Math.min(100, (factor.value / factor.max) * 100)).toFixed(1)}%"></i></span>
        <span class="mem-factor-value">${factor.text}</span>
      </div>`,
    )
    .join("");
  const trendLabel =
    status.trend === "rising"
      ? `上升 +${status.trendSlopePerMin.toFixed(1)}%/分`
      : status.trend === "falling"
        ? `下降 ${status.trendSlopePerMin.toFixed(1)}%/分`
        : "趋势平稳";
  const forecastText = status.predictive
    ? `预计 ${status.forecastHorizonSec} 秒后 ${status.forecastUsedPercent}%（拟合 ${status.trendConfidence}%）`
    : "趋势预测已关闭";
  return `<div class="settings-card mem-hero is-${level}">
    <div class="mem-gauge" role="img" aria-label="内存压力指数 ${score}，${memoryPressureLabel(level)}">
      <svg viewBox="0 0 120 120">
        <circle class="mem-gauge-track" cx="60" cy="60" r="${radius}" />
        <circle class="mem-gauge-arc" cx="60" cy="60" r="${radius}" stroke-dasharray="${dash.toFixed(2)} ${circumference.toFixed(2)}" transform="rotate(-90 60 60)" />
        <text class="mem-gauge-score" x="60" y="59" text-anchor="middle">${score}</text>
        <text class="mem-gauge-unit" x="60" y="75" text-anchor="middle">压力指数</text>
      </svg>
      <span class="mem-level-badge is-${level}">${memoryPressureLabel(level)}</span>
    </div>
    <div class="mem-hero-main">
      <div class="mem-hero-head">
        <div>
          <strong>多因子内存压力</strong>
          <small>${trendLabel} · ${forecastText} · 下次评估约 ${status.effectiveIntervalSec} 秒后</small>
        </div>
        <span class="mem-hero-flag${status.trendGuard ? " is-on" : ""}">${status.trendGuard ? "已触发趋势提前降档" : status.canRecover ? "已满足恢复条件" : "持续评估中"}</span>
      </div>
      <div class="mem-factors">${factorRows}</div>
    </div>
  </div>`;
}

function memoryDecisionCard(): string {
  const status = state.memoryStatus;
  if (!status) return "";
  const decision = status.decision;
  const cooldown = decision?.blockedByCooldown
    ? ` · 冷却剩余 ${decision.cooldownRemainingSec} 秒`
    : "";
  const decisionLine = decision
    ? `<div class="mem-decision-current">
        <span class="mem-trigger-badge">${escapeHtml(memoryTriggerLabel(decision.trigger))}</span>
        <div class="mem-decision-copy">
          <strong>${escapeHtml(decision.summary)}</strong>
          <small>目标 ${decision.targetLevel === "low" ? "低占用" : "正常"}档位 · ${
            decision.changed ? "本次已调整" : "本次未调整"
          }${cooldown} · 下次评估约 ${decision.nextIntervalSec} 秒后 · ${new Date(decision.at).toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })}</small>
        </div>
      </div>`
    : `<div class="mem-decision-current is-empty"><div class="mem-decision-copy"><strong>等待下一次策略判定</strong><small>触发检查后会记录判定原因、目标档位与下次评估间隔。</small></div></div>`;
  return `<div class="settings-card mem-decision">
    <div class="mem-history-head">算法判定<span>阈值降档 ${status.effectiveLowPercent}% · 恢复 ${status.effectiveRecoverPercent}% · 安全余量 ${formatBytes(status.reserveBytes)}</span></div>
    ${decisionLine}
    <ul class="mem-algo-list">
      <li><strong>压力指数</strong> = 阈值位置 62% + 绝对使用率 14% + 安全余量 12% + 提交内存 12% + 上升趋势加分（最多 12，按置信度缩放）。</li>
      <li><strong>趋势预测</strong>：最近 5 分钟采样按时间指数衰减加权回归（半衰期 120 秒），置信度按样本量打折；可信且预测 60 秒内越过降档阈值时提前降档。</li>
      <li><strong>滞回恢复</strong>：使用率回到恢复阈值以下、紧急低内存与提交压力解除，且压力指数 ≤30 才恢复，避免来回切换。</li>
      <li><strong>自适应巡检与冷却</strong>：自动模式由系统低 / 高内存通知即时触发，并按压力与趋势自适应巡检（紧张 15 秒、偏高 30 秒、充裕 120–300 秒）；定时 / 巡检切换 15 秒起指数退避，最长 4 分钟。</li>
      <li><strong>前台应用保护</strong>：自动候选跳过当前前台应用的全部同名进程；手动释放仍可勾选。</li>
    </ul>
  </div>`;
}

function memoryTrendCard(): string {
  const status = state.memoryStatus;
  const backendSeries = status?.series ?? [];
  const samples: { at: number; used: number }[] =
    backendSeries.length >= 2
      ? backendSeries.map((sample) => ({ at: sample.at, used: sample.used }))
      : state.memorySamples;
  if (samples.length < 2) {
    return `<div class="mem-trend">
      <div class="mem-trend-head">内存趋势与预测<span>刷新后开始采样</span></div>
      <div class="mem-trend-empty">刷新一次或等待自动调节，就能看到使用率变化</div>
    </div>`;
  }
  const width = 360;
  const height = 68;
  const pad = 5;
  const values = samples.map((sample) => sample.used);
  const low = status?.effectiveLowPercent;
  const recover = status?.effectiveRecoverPercent;
  let minVal = Math.min(...values);
  let maxVal = Math.max(...values);
  if (low !== undefined) maxVal = Math.max(maxVal, low);
  if (recover !== undefined) minVal = Math.min(minVal, recover);
  if (low !== undefined && recover !== undefined) minVal = Math.min(minVal, recover);
  const lo = Math.max(0, Math.floor(minVal - 4));
  const hi = Math.min(100, Math.ceil(maxVal + 4));
  const span = Math.max(1, hi - lo);
  const yFor = (used: number): number =>
    height - pad - (Math.max(0, Math.min(100, used - lo)) / span) * (height - pad * 2);
  const step = (width - pad * 2) / (samples.length - 1);
  const points = samples.map((sample, index) => {
    const x = pad + index * step;
    const y = yFor(sample.used);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const last = samples[samples.length - 1];
  const lowY = low !== undefined && low >= lo && low <= hi ? yFor(low) : null;
  const recoverY = recover !== undefined && recover >= lo && recover <= hi ? yFor(recover) : null;
  const thresholdLines = [
    lowY !== null
      ? `<line class="mem-trend-threshold is-low" x1="${pad}" x2="${width - pad}" y1="${lowY.toFixed(1)}" y2="${lowY.toFixed(1)}" />`
      : "",
    recoverY !== null
      ? `<line class="mem-trend-threshold is-recover" x1="${pad}" x2="${width - pad}" y1="${recoverY.toFixed(1)}" y2="${recoverY.toFixed(1)}" />`
      : "",
  ].join("");
  const trendText = status
    ? status.trend === "rising"
      ? `上升 +${status.trendSlopePerMin.toFixed(1)}%/分`
      : status.trend === "falling"
        ? `下降 ${status.trendSlopePerMin.toFixed(1)}%/分`
        : "趋势平稳"
    : "";
  const sourceText = backendSeries.length >= 2 ? "后台采样" : "本次采样";
  const legend =
    low !== undefined || recover !== undefined
      ? `<span class="mem-trend-legend">${
          low !== undefined ? `<i class="is-low"></i>降档 ${low}%` : ""
        }${recover !== undefined ? `<i class="is-recover"></i>恢复 ${recover}%` : ""}</span>`
      : "";
  return `<div class="mem-trend">
    <div class="mem-trend-head">内存趋势与预测<span>${sourceText} · 最近 ${samples.length} 个点${trendText ? ` · ${trendText}` : ""}</span></div>
    <svg class="mem-trend-chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="内存使用率趋势">
      ${thresholdLines}
      <polygon class="mem-trend-area" points="${pad},${height - pad} ${points.join(" ")} ${width - pad},${height - pad}" />
      <polyline class="mem-trend-line" points="${points.join(" ")}" />
      <circle class="mem-trend-dot" cx="${(pad + (samples.length - 1) * step).toFixed(1)}" cy="${yFor(last.used).toFixed(1)}" r="2.8" />
    </svg>
    <div class="mem-trend-foot">
      <span>最新 ${last.used}%${status ? ` · 平滑 ${status.smoothedUsedPercent}% · 预测 ${status.forecastUsedPercent}%（${status.forecastHorizonSec} 秒，拟合 ${status.trendConfidence}%）` : ""}</span>
      ${legend}
    </div>
  </div>`;
}

function memoryWeekCard(): string {
  const status = state.memoryStatus;
  const week = status?.week ?? [];
  if (!week.length) {
    return `<div class="mem-week">
      <div class="mem-history-head">近 7 天内存历史<span>暂无数据</span></div>
      <div class="mem-event"><div class="mem-event-copy"><strong>还没有历史记录</strong><small>刷新或等待自动调节后，会按本地日期汇总每日释放量与峰值。</small></div></div>
    </div>`;
  }
  const maxReleased = Math.max(...week.map((day) => day.releasedBytes), 1);
  const totalReleased = week.reduce((sum, day) => sum + day.releasedBytes, 0);
  const totalTrims = week.reduce((sum, day) => sum + day.trimCount, 0);
  const maxPeak = Math.max(...week.map((day) => day.peakPercent));
  const columns = week
    .map((day) => {
      const height = day.releasedBytes > 0 ? Math.max(8, Math.round((day.releasedBytes / maxReleased) * 100)) : 4;
      const label = day.today ? "今天" : day.date.slice(5);
      const title = `${day.date} · 释放 ${formatBytes(day.releasedBytes)} · 释放 ${day.trimCount} 次 · 调节 ${day.adjustCount} 次 · 峰值 ${day.peakPercent}% · 最低可用 ${formatBytes(day.minAvailBytes)}`;
      return `<div class="mem-week-col${day.today ? " is-today" : ""}" title="${escapeHtml(title)}">
        <span class="mem-week-bar"><i style="height:${height}%"></i></span>
        <span class="mem-week-day">${escapeHtml(label)}</span>
        <span class="mem-week-val">${day.releasedBytes > 0 ? formatBytes(day.releasedBytes) : "—"}</span>
      </div>`;
    })
    .join("");
  return `<div class="mem-week">
    <div class="mem-history-head">近 7 天内存历史<span>累计释放 ${formatBytes(totalReleased)} · 释放 ${totalTrims} 次 · 最高使用 ${maxPeak}%</span></div>
    <div class="mem-week-chart">${columns}</div>
    <div class="mem-top-foot"><span>按本地日期聚合，只保存在本机 · 柱高代表当日释放量</span></div>
  </div>`;
}

function memoryThresholdCard(): string {
  const lowOptions = MEMORY_LOW_OPTIONS;
  const recoverOptions = MEMORY_RECOVER_OPTIONS;
  const intervalOptions = MEMORY_INTERVAL_OPTIONS;
  const status = state.memoryStatus;
  const smart = state.settings.memorySmartThresholds;
  const chips = (action: string, values: number[], current: number, suffix: string) =>
    values
      .map(
        (value) =>
          `<button class="chip${value === current ? " is-active" : ""}" data-settings-action="${action}" data-value="${value}" data-focus-key="${action}-${value}">${value}${suffix}</button>`,
      )
      .join("");
  const totalGb = status ? status.systemTotalBytes / 1024 ** 3 : 0;
  const totalLabel =
    totalGb >= 10 ? `${Math.round(totalGb)} GB` : totalGb > 0 ? `${totalGb.toFixed(1)} GB` : "读取中";
  const manualRows = `<div class="setting-row">
      <div class="setting-copy"><div class="setting-title">策略预设</div><div class="setting-desc">一键套用阈值与释放偏好，之后仍可逐项调整。</div></div>
      <div class="setting-control"><div class="chips">${MEMORY_PRESETS.map((preset) => {
        const active =
          state.settings.memoryLowPercent === preset.low &&
          state.settings.memoryRecoverPercent === preset.recover &&
          state.settings.memoryTrimWorkingSet === preset.trim;
        return `<button class="chip${active ? " is-active" : ""}" data-settings-action="memory-preset" data-value="${preset.id}" data-focus-key="memory-preset-${preset.id}">${preset.label}</button>`;
      }).join("")}</div></div>
    </div>
    <div class="setting-row">
      <div class="setting-copy"><div class="setting-title">按本机推荐</div><div class="setting-desc">根据物理内存总量给出一组阈值，适合不想手动调的情况。</div></div>
      <div class="setting-control"><button class="ghost-btn" data-settings-action="memory-recommend" data-focus-key="memory-recommend">使用推荐值</button></div>
    </div>
    <div class="setting-row">
      <div class="setting-copy"><div class="setting-title">降档阈值</div><div class="setting-desc">系统内存使用率达到该值时，启点切到低占用；紧急低内存、提交压力与可信的趋势预测可提前触发。</div></div>
      <div class="setting-control"><div class="chips">${chips("memory-low", lowOptions, state.settings.memoryLowPercent, "%")}</div></div>
    </div>
    <div class="setting-row">
      <div class="setting-copy"><div class="setting-title">恢复阈值</div><div class="setting-desc">内存回落到该值以下且压力指数回落、安全余量达标后恢复正常档位，两个阈值保留间隔避免反复切换。</div></div>
      <div class="setting-control"><div class="chips">${chips("memory-recover", recoverOptions, state.settings.memoryRecoverPercent, "%")}</div></div>
    </div>`;
  const smartRows = `<div class="setting-row">
      <div class="setting-copy"><div class="setting-title">本机识别</div><div class="setting-desc">物理内存 ${totalLabel}，当前可用 ${
        status ? formatBytes(status.systemAvailBytes) : "读取中"
      }；阈值随总内存和供电状态自动调整。</div></div>
      <div class="setting-control"><span class="mem-auto-value">降档 ${status?.effectiveLowPercent ?? "—"}% · 恢复 ${
        status?.effectiveRecoverPercent ?? "—"
      }%</span></div>
    </div>`;
  return `<div class="settings-card">
    <div class="setting-row">
      <div class="setting-copy"><div class="setting-title">按本机内存自动调整阈值</div><div class="setting-desc">自动识别物理内存总量与当前可用量；8 / 12 / 16 / 24 / 32 / 64 / 128 GB 关键容量之间平滑插值，换内存后自动变化。</div></div>
      <div class="setting-control"><button class="switch" role="switch" aria-checked="${smart}" aria-label="按本机内存自动调整阈值，当前${
        smart ? "已开启" : "已关闭"
      }" data-settings-action="memory-smart-toggle" data-focus-key="memory-smart-toggle"></button></div>
    </div>
    ${smart ? smartRows : manualRows}
    ${
      state.settings.memoryMode === "custom"
        ? `<div class="setting-row">
            <div class="setting-copy"><div class="setting-title">检查间隔</div><div class="setting-desc">自定义模式会按这个间隔读取一次内存状态；自动模式不轮询。</div></div>
            <div class="setting-control"><div class="chips">${chips("memory-interval", intervalOptions, state.settings.memoryIntervalSec, " 秒")}</div></div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><div class="setting-title">自适应检查间隔</div><div class="setting-desc">${
              state.settings.memoryAdaptiveInterval
                ? `按压力档位动态调整：紧张 15 秒、偏高 30 秒、平稳 30–60 秒、充裕 120–300 秒；当前实际约 ${
                    state.memoryStatus?.effectiveIntervalSec ?? state.settings.memoryIntervalSec
                  } 秒。`
                : "固定按上面选择的间隔检查，不随压力变化。"
            }</div></div>
            <div class="setting-control"><button class="switch" role="switch" aria-checked="${
              state.settings.memoryAdaptiveInterval
            }" aria-label="自适应检查间隔，当前${
              state.settings.memoryAdaptiveInterval ? "已开启" : "已关闭"
            }" data-settings-action="memory-adaptive-toggle" data-focus-key="memory-adaptive-toggle"></button></div>
          </div>`
        : ""
    }
  </div>`;
}

function memoryManualCard(): string {
  const levels: { id: MemoryLevel; label: string; desc: string }[] = [
    { id: "low", label: "低占用", desc: "优先省内存，界面切换稍慢" },
    { id: "normal", label: "正常", desc: "优先响应速度" },
  ];
  return `<div class="settings-card">
    <div class="setting-row">
      <div class="setting-copy"><div class="setting-title">固定档位</div><div class="setting-desc">手动模式下不跟随系统内存压力变化。</div></div>
      <div class="setting-control"><div class="chips">${levels
        .map(
          (level) =>
            `<button class="chip${state.settings.memoryLevel === level.id ? " is-active" : ""}" data-settings-action="memory-level" data-value="${level.id}" data-focus-key="memory-level-${level.id}" title="${level.desc}">${level.label}</button>`,
        )
        .join("")}</div></div>
    </div>
  </div>`;
}

function memoryHistoryCard(): string {
  const history = state.memoryStatus?.history ?? [];
  if (!history.length) {
    return `<div class="settings-card mem-history">
      <div class="mem-history-head">调节记录<span>已保存到本机</span></div>
      <div class="mem-event"><div class="mem-event-copy"><strong>还没有调节记录</strong><small>触发自动调节或手动操作后会记在这里，并在重启后保留</small></div></div>
    </div>`;
  }
  const rows = history
    .slice(0, 6)
    .map(
      (action) => `<div class="mem-event">
        <span class="mem-event-dot${action.level === "low" ? " is-low" : ""}"></span>
        <div class="mem-event-copy"><strong>${escapeHtml(action.reason)}</strong><small>${
          action.level === "low" ? "切到低占用" : "恢复正常"
        }${action.releasedBytes > 0 ? ` · 释放 ${formatBytes(action.releasedBytes)}` : " · 未释放工作集"}${
          action.detail ? ` · ${escapeHtml(action.detail)}` : ""
        }</small></div>
      </div>`,
    )
    .join("");
  return `<div class="settings-card mem-history">
    <div class="mem-history-head">调节记录<span>已保存到本机 · 最近 ${Math.min(history.length, 6)} 条</span></div>
    ${rows}
  </div>`;
}

function memoryTrimReportCard(): string {
  const report = state.memoryStatus?.lastTrim;
  if (!report) {
    return `<div class="settings-card mem-history">
      <div class="mem-history-head">上次释放报告<span>暂无</span></div>
      <div class="mem-event"><div class="mem-event-copy"><strong>还没有释放报告</strong><small>手动释放或自动触发后，会记录选中应用、跳过原因与实际回收量。</small></div></div>
    </div>`;
  }
  const scopeLabel =
    report.scope === "system"
      ? "全部应用"
      : report.scope === "app"
        ? "单应用"
        : report.scope === "selected"
          ? "所选应用"
          : "仅启点";
  const items = report.items
    .slice(0, 8)
    .map(
      (item) => `<div class="mem-app-row">
        <span class="mem-app-icon">${escapeHtml(memoryAppTitle(item.app).slice(0, 1).toUpperCase())}</span>
        <div class="mem-app-copy"><strong>${escapeHtml(memoryAppTitle(item.app))}</strong><small>${
          item.processes
        } 个进程 · ${formatBytes(item.beforeBytes)} → ${formatBytes(item.afterBytes)}${
          item.priority > 0 ? ` · 优先级 ${item.priority}` : ""
        }</small></div>
        <span class="mem-app-size is-freed">+${formatBytes(item.freedBytes)}</span>
      </div>`,
    )
    .join("");
  const more =
    report.items.length > 8
      ? `<div class="mem-report-more">另有 ${report.items.length - 8} 个应用未展开</div>`
      : "";
  const availableBefore =
    report.availableBeforeBytes ?? state.memoryLastAvailability?.before ?? 0;
  const availableAfter =
    report.availableAfterBytes ?? state.memoryLastAvailability?.after ?? 0;
  return `<div class="settings-card mem-report">
    <div class="mem-history-head">上次释放报告<span>${escapeHtml(report.source)} · ${scopeLabel} · ${memoryDepthLabel(
      report.depth,
    )}力度 · ${new Date(report.at).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })} · 已保存</span></div>
    ${
      report.limitedReason
        ? `<div class="mem-report-note">${icon("info")}<span>${escapeHtml(report.limitedReason)}</span></div>`
        : ""
    }
    <div class="mem-report-grid">
      <div><span>实际回收</span><strong>${formatBytes(report.reclaimedBytes)}</strong><small>${
        report.expectedBytes > 0 ? `预计 ${formatBytes(report.expectedBytes)}` : "仅启点/单应用"
      }</small></div>
      <div><span>选中应用</span><strong>${report.selectedApps} / ${report.budgetApps}</strong><small>目标 ${formatBytes(
        report.targetBytes,
      )}</small></div>
      <div><span>已收缩</span><strong>${report.trimmedApps} 应用</strong><small>${report.trimmedProcesses} 个进程 · 失败 ${report.failedProcesses}</small></div>
      <div><span>扫描与跳过</span><strong>${report.scannedApps} 个应用</strong><small>保护 ${report.skippedProtected} · 前台 ${report.skippedForeground} · 冷却 ${report.skippedCooldown} · 过小 ${report.skippedSmall}</small></div>
    </div>
    ${
      availableBefore > 0 && availableAfter > 0
        ? `<div class="mem-verify">${icon("info")}<span>释放前后重新采样：系统可用内存 ${formatBytes(
            availableBefore,
          )} → ${formatBytes(
            availableAfter,
          )}（可用内存会受系统缓存回收与其它进程活动影响，存在正常波动；自动释放同样记录）</span></div>`
        : ""
    }
    <div class="mem-report-meta">启点自身 ${formatBytes(report.selfBytes)} · 其它应用 ${formatBytes(
      report.systemBytes,
    )} · 合格候选 ${report.eligibleApps} · 耗时 ${report.durationMs} ms</div>
    ${items || `<div class="mem-event"><div class="mem-event-copy"><strong>本次没有收缩可记录的应用</strong><small>候选可能都在保护名单、冷却中，或工作集已经处于低位。</small></div></div>`}
    ${more}
  </div>`;
}

function memoryCandidatesCard(): string {
  if (state.memoryCandidatesError && !state.memoryCandidates) {
    return `<div class="settings-card mem-history">
      <div class="mem-history-head">释放优先级与候选计划<span>读取失败</span></div>
      <div class="mem-event"><div class="mem-event-copy"><strong>暂时算不出候选优先级</strong><small>${escapeHtml(
        state.memoryCandidatesError,
      )}</small></div></div>
    </div>`;
  }
  const plan = state.memoryCandidates;
  if (!plan) {
    return `<div class="settings-card mem-history">
      <div class="mem-history-head">释放优先级与候选计划<span>${
        state.memoryCandidatesLoading ? "评分中…" : "暂无数据"
      }</span></div>
    </div>`;
  }
  const rows = plan.candidates
    .slice(0, 8)
    .map((candidate, index) => {
      const group = state.memoryTop?.find((item) => item.key === candidate.key);
      const title = group?.title ?? memoryAppTitle(candidate.key);
      const guarded = candidate.protected;
      const picked = state.memoryCandidatePicks.has(candidate.key) && !guarded;
      const canTrim = Boolean(group) && !group?.protectedGroup && !state.memoryTrimBusy;
      const flags = [
        candidate.selected ? `<span class="mem-pill is-selected">计划选中</span>` : "",
        candidate.protected ? `<span class="mem-pill is-protected">保护名单</span>` : "",
        candidate.foreground
          ? `<span class="mem-pill is-foreground">前台使用中</span>`
          : "",
        candidate.inCooldown
          ? `<span class="mem-pill">冷却 ${candidate.cooldownRemainingSec}s</span>`
          : "",
      ]
        .filter(Boolean)
        .join("");
      const key = escapeHtml(candidate.key);
      return `<div class="mem-candidate-row${candidate.selected ? " is-selected" : ""}${
        candidate.protected ? " is-protected" : ""
      }${candidate.foreground ? " is-foreground" : ""}${picked ? " is-picked" : ""}">
        <button class="mem-pick${picked ? " is-on" : ""}" data-settings-action="memory-pick" data-value="${key}" data-focus-key="memory-pick-${key}" aria-pressed="${picked}" aria-label="${
          picked ? "取消选择" : "选择释放"
        } ${escapeHtml(title)}" title="${picked ? "取消选择" : "加入手动释放"}"${
          guarded || state.memoryTrimBusy ? " disabled" : ""
        }>${icon("check")}</button>
        <span class="mem-candidate-rank">${index + 1}</span>
        <span class="mem-app-icon">${escapeHtml(title.slice(0, 1).toUpperCase())}</span>
        <div class="mem-app-copy">
          <strong>${escapeHtml(title)}${flags}</strong>
          <small>${candidate.processes} 个进程 · 工作集 ${formatBytes(
            candidate.workingSetBytes,
          )} · 预计可回收 ${formatBytes(candidate.reclaimableBytes)}（回收率 ${
            candidate.predictedYieldPercent
          }%）</small>
        </div>
        <div class="mem-priority">
          <span class="mem-priority-value">${candidate.priority}</span>
          <span class="mem-priority-bar"><i style="width:${candidate.priority}%"></i></span>
        </div>
        <div class="mem-app-actions">
          <button class="mem-app-btn" data-settings-action="memory-app-trim" data-value="${key}" data-focus-key="memory-candidate-trim-${key}" title="只收缩该应用工作集，不结束应用"${
            canTrim ? "" : " disabled"
          }>释放</button>
          <button class="mem-app-btn is-icon${guarded ? " is-on" : ""}" data-settings-action="memory-skip-key" data-value="${key}" data-focus-key="memory-candidate-skip-${key}" aria-pressed="${guarded}" aria-label="${
            guarded ? "从释放保护名单移除" : "加入释放保护名单"
          }" title="${
            guarded ? "从释放保护名单移除" : "加入释放保护名单：自动批量释放会跳过"
          }">${icon("shield")}</button>
        </div>
      </div>`;
    })
    .join("");
  const pickedCandidates = plan.candidates.filter(
    (candidate) => state.memoryCandidatePicks.has(candidate.key) && !candidate.protected,
  );
  const pickedBytes = pickedCandidates.reduce(
    (sum, candidate) => sum + candidate.reclaimableBytes,
    0,
  );
  return `<div class="settings-card mem-candidates">
    <div class="mem-history-head">释放优先级与候选计划<span>${memoryDepthLabel(
      plan.depth,
    )}力度 · 计划 ${plan.selectedCount}/${plan.maxApps} 个应用 · 目标 ${formatBytes(
      plan.targetBytes,
    )} · 预计回收 ${formatBytes(plan.estimatedReclaimBytes)}</span></div>
    <div class="mem-candidates-note">评分 = 工作集规模 60% + 历史回收率 30% + 冷却新鲜度 10%；自动释放按优先级选取，达到数量或目标回收量即停止，同一应用冷却 ${plan.cooldownSec} 秒；前台应用自动跳过，左侧勾选仍可手动释放。</div>
    ${
      rows ||
      `<div class="mem-event"><div class="mem-event-copy"><strong>当前没有可评分的应用</strong><small>受保护进程、前台进程与 pid ≤ 4 的系统进程不会进入候选。</small></div></div>`
    }
    <div class="mem-pick-bar">
      <span>手动选择 ${pickedCandidates.length} 个应用 · 预计可回收 ${formatBytes(pickedBytes)}</span>
      <div class="mem-pick-actions">
        ${
          pickedCandidates.length > 0
            ? `<button class="ghost-btn" data-settings-action="memory-pick-clear" data-focus-key="memory-pick-clear"${
                state.memoryTrimBusy ? " disabled" : ""
              }>清空</button>`
            : ""
        }
        <button class="primary-btn mem-pick-btn" data-settings-action="memory-trim-selected" data-focus-key="memory-trim-selected"${
          pickedCandidates.length === 0 || state.memoryTrimBusy ? " disabled" : ""
        }>${state.memoryTrimBusy ? "正在释放…" : `释放所选（${pickedCandidates.length}）`}</button>
      </div>
    </div>
    <div class="mem-top-foot"><span>仅收缩工作集，不结束应用 · 盾牌 = 自动批量释放跳过</span></div>
  </div>`;
}

function memoryTopCard(): string {
  if (state.memoryTopError && !state.memoryTop) {
    return `<div class="settings-card mem-history">
      <div class="mem-history-head">内存占用最高的应用<span>读取失败</span></div>
      <div class="mem-event"><div class="mem-event-copy"><strong>暂时读不到进程列表</strong><small>${escapeHtml(
        state.memoryTopError,
      )}</small></div></div>
    </div>`;
  }
  if (!state.memoryTop?.length) {
    return `<div class="settings-card mem-history">
      <div class="mem-history-head">内存占用最高的应用<span>${state.memoryTopLoading ? "读取中…" : "暂无数据"}</span></div>
    </div>`;
  }
  const skip = state.settings.memorySkipApps ?? [];
  const totalMemory = state.memoryStatus?.systemTotalBytes ?? 0;
  const rows = state.memoryTop
    .slice(0, 4)
    .map((group) => {
      const guarded = processKeys(group).some((key) => skip.includes(key));
      const key = escapeHtml(group.key);
      const expanded = state.memoryExpandedGroup === group.key;
      const share = totalMemory > 0 ? Math.round((group.memoryBytes / totalMemory) * 100) : 0;
      const note = [
        `${group.items.length} 个进程`,
        share > 0 ? `占内存 ${share}%` : "",
        group.protectedGroup ? "系统保护" : "",
        guarded ? "已保护 · 批量释放跳过" : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const processRows = expanded
        ? `<div class="mem-process-list">${[...group.items]
            .sort((left, right) => right.memoryBytes - left.memoryBytes)
            .slice(0, 12)
            .map(
              (item) => `<div class="mem-process-row">
                <span class="mem-process-name">${escapeHtml(item.name)}<small>PID ${item.pid}</small></span>
                <span class="mem-process-size">${formatBytes(item.memoryBytes)}</span>
                <button class="mem-app-btn" data-settings-action="memory-pid-trim" data-value="${item.pid}" data-group="${key}" data-focus-key="memory-pid-${item.pid}" title="只收缩该进程工作集"${
                  item.protected || state.memoryTrimBusy ? " disabled" : ""
                }>释放</button>
              </div>`,
            )
            .join("")}${
            group.items.length > 12
              ? `<div class="mem-process-more">另有 ${group.items.length - 12} 个进程未展开</div>`
              : ""
          }</div>`
        : "";
      return `<div class="mem-app-group${expanded ? " is-open" : ""}">
        <div class="mem-app-row">
          <button class="mem-app-btn is-icon mem-expand-btn${expanded ? " is-open" : ""}" data-settings-action="memory-group-toggle" data-value="${key}" data-focus-key="memory-group-toggle-${key}" aria-expanded="${expanded}" aria-label="${
            expanded ? "收起进程" : "展开进程"
          }" title="${expanded ? "收起进程明细" : "展开进程明细"}">${icon(
            expanded ? "chevron-down" : "chevron-right",
          )}</button>
          <span class="mem-app-icon">${escapeHtml(group.name.slice(0, 1).toUpperCase())}</span>
          <div class="mem-app-copy"><strong>${escapeHtml(group.title)}</strong><small>${note}</small></div>
          <span class="mem-app-size">${formatBytes(group.memoryBytes)}</span>
          <div class="mem-app-actions">
            <button class="mem-app-btn" data-settings-action="memory-app-trim" data-value="${key}" data-focus-key="memory-app-trim-${key}" title="只收缩工作集，不结束应用"${
              group.protectedGroup || state.memoryTrimBusy ? " disabled" : ""
            }>释放</button>
            <button class="mem-app-btn is-icon${guarded ? " is-on" : ""}" data-settings-action="memory-skip" data-value="${key}" data-focus-key="memory-skip-${key}" aria-pressed="${guarded}" aria-label="${
              guarded ? "从释放保护名单移除" : "加入释放保护名单"
            }" title="${
              guarded ? "从释放保护名单移除" : "加入释放保护名单：批量释放时跳过"
            }">${icon("shield")}</button>
          </div>
        </div>
        ${processRows}
      </div>`;
    })
    .join("");
  return `<div class="settings-card mem-history">
    <div class="mem-history-head">内存占用最高的应用<span>可单独释放工作集</span></div>
    ${rows}
    <div class="mem-top-foot">${backgroundAction(
      "ghost-btn",
      "去后台管理",
    )}<span>释放不结束应用；盾牌 = 批量释放时跳过</span></div>
  </div>`;
}

function memorySkipRows(): string {
  const skip = state.settings.memorySkipApps ?? [];
  const query = state.memorySkipQuery.trim().toLowerCase();
  const chips = skip
    .map(
      (key) =>
        `<button class="chip is-active" data-settings-action="memory-skip-remove" data-value="${escapeHtml(
          key,
        )}" data-focus-key="memory-skip-list-${escapeHtml(key)}" title="点击移出保护名单">${escapeHtml(
          memoryAppTitle(key),
        )} ×</button>`,
    )
    .join("");
  const matches = query
    ? (state.memoryTop ?? [])
        .filter((group) => {
          if (group.protectedGroup) return false;
          const keys = processKeys(group);
          if (keys.some((key) => skip.includes(key))) return false;
          return (
            group.title.toLowerCase().includes(query) ||
            group.key.toLowerCase().includes(query) ||
            keys.some((key) => key.includes(query))
          );
        })
        .slice(0, 6)
        .map(
          (group) =>
            `<button class="chip" data-settings-action="memory-skip-add" data-value="${escapeHtml(
              group.key,
            )}" data-focus-key="memory-skip-add-${escapeHtml(group.key)}">${escapeHtml(
              group.title,
            )} +</button>`,
        )
        .join("")
    : "";
  return `${
    skip.length
      ? `<div class="mem-skip-chips"><div class="chips">${chips}</div></div>`
      : `<div class="mem-event"><div class="mem-event-copy"><strong>批量释放目前不会跳过任何应用</strong><small>搜索并加入需要保护的应用，或在上方列表点盾牌；「全部应用」、空闲释放与定时释放都会跳过它们。</small></div></div>`
  }${
    query
      ? `<div class="mem-skip-matches"><span>匹配应用</span><div class="chips">${
          matches || `<span class="mem-skip-empty">没有匹配的可保护应用</span>`
        }</div></div>`
      : ""
  }`;
}

function refreshMemorySkipRegion(): void {
  const region =
    els.contentBody.querySelector<HTMLElement>("#mem-skip-region") ??
    els.modalLayer.querySelector<HTMLElement>("#mem-skip-region");
  if (region) region.innerHTML = memorySkipRows();
}

function memorySkipCard(): string {
  const skip = state.settings.memorySkipApps ?? [];
  return `<div class="settings-card mem-skip">
    <div class="mem-history-head">释放保护名单<span>${skip.length ? `${skip.length} 个应用` : "暂无"}</span></div>
    <div class="mem-skip-search">
      <input class="background-search" type="search" data-memory-skip-search data-focus-key="memory-skip-search" placeholder="搜索应用名，把游戏、编辑器、虚拟机加入保护名单" value="${escapeHtml(
        state.memorySkipQuery,
      )}" />
    </div>
    <div id="mem-skip-region">${memorySkipRows()}</div>
    <div class="mem-top-foot"><span>「全部应用」、空闲释放与定时释放都会跳过名单内应用；仅启点范围不受影响</span></div>
  </div>`;
}

function memoryPanel(): string {
  const trim = state.settings.memoryTrimWorkingSet;
  const trimScope = state.settings.memoryTrimScope;
  const status = state.memoryStatus;
  const paused = status?.fullscreenPaused ?? false;
  const emergency = status?.emergencyLow ?? false;
  const emergencyAlert = emergency
    ? `<div class="mem-alert">${icon("info")}<span>可用内存已低于安全线，启点已强制进入低占用；恢复到安全线以上后自动解除。</span></div>`
    : "";
  const commitAlert = status?.commitPressure
    ? `<div class="mem-alert">${icon("info")}<span>提交内存接近上限（${
        status.systemCommitUsedPercent
      }%），页面文件也快用满；建议关闭占用高的应用或调大虚拟内存。</span>${backgroundAction(
        "ghost-btn",
        "查看应用",
      )}</div>`
    : "";
  const alert =
    status &&
    !emergency &&
    !status.commitPressure &&
    (status.pressureLevel === "critical" || status.pressureLevel === "strained")
      ? `<div class="mem-alert">${icon("info")}<span>内存压力${memoryPressureLabel(
          status.pressureLevel,
        )}（指数 ${status.pressureScore}），已用 ${status.systemUsedPercent}%，当前可用 ${formatBytes(
          status.systemAvailBytes,
        )}。可以先处理占用最高的应用。</span>${backgroundAction("ghost-btn", "查看应用")}</div>`
      : "";
  const guardAlert =
    status?.trendGuard
      ? `<div class="mem-alert mem-alert-trend">${icon("arrow-up")}<span>内存使用呈上升趋势（+${status.trendSlopePerMin.toFixed(
          1,
        )}%/分，拟合 ${status.trendConfidence}%），预计 ${status.forecastHorizonSec} 秒后约 ${status.forecastUsedPercent}%，已达降档阈值 ${status.effectiveLowPercent}%；已提前评估低占用档位。</span></div>`
      : "";
  const pauseAlert = paused
    ? `<div class="mem-alert">${icon("eye-off")}<span>检测到全屏应用，后台释放与图标缓存清理已暂停；退出全屏后自动恢复。</span></div>`
    : "";
  const powerNote =
    status?.powerSource === "battery" && status.powerAware
      ? `<div class="mem-power">${icon("power")}<span>电池供电${
          status.batteryPercent != null ? `（${status.batteryPercent}%）` : ""
        }，降档阈值临时下调为 ${status.effectiveLowPercent}%，恢复阈值 ${status.effectiveRecoverPercent}%。</span></div>`
      : "";
  const depth = state.settings.memoryTrimDepth;
  const predictive = state.settings.memoryPredictive;
  return `<div class="settings-section">
    <div class="perf-head">
      <div>
        <h3 class="settings-section-title">内存动态管理</h3>
        <p class="background-lead">默认只调节启点自身；选择“全部应用”时会按压力评分、候选优先级与力度预算，释放其它程序的空闲工作集，不结束应用。自动模式由系统通知与自适应巡检共同驱动，并自动跳过前台应用。</p>
      </div>
      <button class="ghost-btn" data-settings-action="memory-refresh" data-focus-key="memory-refresh"${
        state.memoryLoading ? " disabled" : ""
      }>${icon("refresh")}刷新</button>
    </div>
    ${memoryPressureCard()}
    ${memoryMetrics()}
    ${memoryTrendCard()}
    ${memoryWeekCard()}
    ${
      status
        ? `<div class="mem-summary"><span class="mem-summary-dot"></span>累计释放 ${formatBytes(
            status.totalReleasedBytes,
          )} · 今日释放 ${formatBytes(status.todayReleasedBytes)}（调节 ${
            status.todayAdjustCount
          } 次）· 今日峰值 ${status.todayPeakPercent}% · 最低可用 ${formatBytes(
            status.todayMinAvailBytes,
          )}</div>`
        : ""
    }
    ${emergencyAlert}
    ${commitAlert}
    ${alert}
    ${guardAlert}
    ${pauseAlert}
    ${powerNote}
    <div class="settings-card">
      <div class="mem-modes">
        ${memoryModeCard("auto", "zap", "自动", "系统通知 + 自适应巡检")}
        ${memoryModeCard("custom", "settings", "自定义", "按阈值与间隔检查并调节")}
        ${memoryModeCard("manual", "cpu", "手动", "固定档位，不随系统变化")}
      </div>
    </div>
    ${state.settings.memoryMode === "manual" ? memoryManualCard() : memoryThresholdCard()}
    ${memoryDecisionCard()}
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-copy"><div class="setting-title">隐藏或低内存时释放工作集</div><div class="setting-desc">窗口隐藏时释放；窗口可见时仅在进入低占用档位时释放一次，按下面的释放范围、力度与候选评分执行；重新打开时可能多一次载入。</div></div>
        <div class="setting-control"><button class="switch" role="switch" aria-checked="${trim}" aria-label="隐藏或低内存时释放工作集，当前${
          trim ? "已开启" : "已关闭"
        }" data-settings-action="memory-trim-toggle" data-focus-key="memory-trim-toggle"></button></div>
      </div>
      <div class="setting-row">
        <div class="setting-copy"><div class="setting-title">释放范围</div><div class="setting-desc">仅启点最安全；全部应用会释放其它程序的工作集，下次访问时重新载入，可能短暂变慢。电池供电或全屏时自动退回仅启点。</div></div>
        <div class="setting-control"><div class="chips">
          <button class="chip${trimScope === "self" ? " is-active" : ""}" data-settings-action="memory-scope" data-value="self" data-focus-key="memory-scope-self">仅启点</button>
          <button class="chip${trimScope === "system" ? " is-active" : ""}" data-settings-action="memory-scope" data-value="system" data-focus-key="memory-scope-system">全部应用</button>
        </div></div>
      </div>
      <div class="setting-row">
        <div class="setting-copy"><div class="setting-title">释放力度</div><div class="setting-desc">控制单次批量释放的应用数量上限、同一应用冷却时间与目标回收量。力度越深覆盖越多，但更多应用需要重新载入。</div></div>
        <div class="setting-control"><div class="chips">${MEMORY_DEPTH_OPTIONS.map(
          (option) =>
            `<button class="chip${depth === option.id ? " is-active" : ""}" data-settings-action="memory-depth" data-value="${option.id}" data-focus-key="memory-depth-${option.id}" title="${option.hint}">${option.label}</button>`,
        ).join("")}</div></div>
      </div>
      <div class="setting-row">
        <div class="setting-copy"><div class="setting-title">趋势预测提前降档</div><div class="setting-desc">根据最近 5 分钟采样做时间加权回归（半衰期 120 秒），置信度按样本量打折；当预测 60 秒内将越过降档阈值且拟合可信时提前进入低占用，并按置信度增加趋势分。</div></div>
        <div class="setting-control"><button class="switch" role="switch" aria-checked="${predictive}" aria-label="趋势预测提前降档，当前${
          predictive ? "已开启" : "已关闭"
        }" data-settings-action="memory-predictive-toggle" data-focus-key="memory-predictive-toggle"></button></div>
      </div>
      <div class="setting-row">
        <div class="setting-copy"><div class="setting-title">空闲时自动释放</div><div class="setting-desc">键鼠 5 分钟无操作，且压力指数 ≥35 或使用率 ≥60% 时，按释放范围与力度执行一次；压力紧张时冷却 5 分钟，上次回收很少时延长到 15–20 分钟；全屏时跳过。</div></div>
        <div class="setting-control"><button class="switch" role="switch" aria-checked="${
          state.settings.memoryIdleTrim
        }" aria-label="空闲时自动释放，当前${
          state.settings.memoryIdleTrim ? "已开启" : "已关闭"
        }" data-settings-action="memory-idle-toggle" data-focus-key="memory-idle-toggle"></button></div>
      </div>
      <div class="setting-row">
        <div class="setting-copy"><div class="setting-title">定时释放工作集</div><div class="setting-desc">按固定间隔自动释放一次，遵循释放范围、力度、预算与保护名单；窗口隐藏时由隐藏释放接管，全屏与手动模式下跳过。${
          state.settings.memoryScheduledTrimMin > 0 && status && status.scheduledTrimNextSec > 0
            ? `下次约 ${Math.max(1, Math.round(status.scheduledTrimNextSec / 60))} 分钟后执行。`
            : ""
        }</div></div>
        <div class="setting-control"><div class="chips">${MEMORY_SCHEDULED_OPTIONS.map(
          (option) =>
            `<button class="chip${
              state.settings.memoryScheduledTrimMin === option.value ? " is-active" : ""
            }" data-settings-action="memory-scheduled" data-value="${option.value}" data-focus-key="memory-scheduled-${option.value}">${option.label}</button>`,
        ).join("")}</div></div>
      </div>
      <div class="setting-row">
        <div class="setting-copy"><div class="setting-title">隐藏时清理图标缓存</div><div class="setting-desc">隐藏或低内存时清空界面图标缓存，只影响启点；再次打开会重新读取图标，可能短暂显示占位。</div></div>
        <div class="setting-control"><button class="switch" role="switch" aria-checked="${
          state.settings.memoryDropIcons
        }" aria-label="隐藏时清理图标缓存，当前${
          state.settings.memoryDropIcons ? "已开启" : "已关闭"
        }" data-settings-action="memory-icons-toggle" data-focus-key="memory-icons-toggle"></button></div>
      </div>
      <div class="setting-row">
        <div class="setting-copy"><div class="setting-title">全屏/游戏时暂停释放</div><div class="setting-desc">检测到前台全屏应用时，暂不释放工作集、不清理图标缓存；退出全屏后自动恢复。</div></div>
        <div class="setting-control"><button class="switch" role="switch" aria-checked="${
          state.settings.memoryPauseFullscreen
        }" aria-label="全屏或游戏时暂停释放，当前${
          state.settings.memoryPauseFullscreen ? "已开启" : "已关闭"
        }" data-settings-action="memory-fullscreen-toggle" data-focus-key="memory-fullscreen-toggle"></button></div>
      </div>
      <div class="setting-row">
        <div class="setting-copy"><div class="setting-title">电池供电时更积极降档</div><div class="setting-desc">使用电池时降档与恢复阈值下调 5–8 个百分点（电量越低越积极）；接通电源后按设定值执行。</div></div>
        <div class="setting-control"><button class="switch" role="switch" aria-checked="${
          state.settings.memoryPowerAware
        }" aria-label="电池供电时更积极降档，当前${
          state.settings.memoryPowerAware ? "已开启" : "已关闭"
        }" data-settings-action="memory-power-toggle" data-focus-key="memory-power-toggle"></button></div>
      </div>
    </div>
    ${memorySkipCard()}
    ${memoryCandidatesCard()}
    ${memoryHistoryCard()}
    ${memoryTopCard()}
    <div class="boot-actions">
      <button class="primary-btn" data-settings-action="memory-apply" data-focus-key="memory-apply"${
        state.memoryBusy ? " disabled" : ""
      }>${state.memoryBusy ? "正在调节…" : "立即检查并调节"}</button>
      <button class="ghost-btn" data-settings-action="memory-trim" data-focus-key="memory-trim"${
        state.memoryTrimBusy ? " disabled" : ""
      }>${state.memoryTrimBusy ? "正在释放…" : "释放一次内存"}</button>
    </div>
    ${memoryTrimReportCard()}
    <div class="background-note">${icon("info")}<span>“释放一次内存”只收缩进程工作集，不会关闭应用；释放优先级由工作集规模、历史回收率与冷却新鲜度计算，并按“温和 / 均衡 / 深度”限制应用数量与目标回收量。上方列表里的“释放”只作用于该应用，盾牌把它加入保护名单后自动批量释放会跳过。系统级深度清理（待机列表、已修改页面）已移动到「系统优化」插件。自动模式由 Windows 低内存/恢复通知即时触发，并按压力与趋势自适应巡检（15–300 秒），低内存通知会直接降档，恢复通知会尝试回升；定时与巡检切换带 15 秒起步的指数退避冷却，紧急低内存与提交压力不受冷却限制。压力指数综合阈值位置、绝对使用率、可用余量、提交内存与时间加权趋势；开启预测后，60 秒内将越过降档阈值且拟合可信时会提前降档。自动候选会跳过当前前台应用的全部同名进程，手动释放仍可选择；释放范围默认仅启点，选择全部应用后会影响其它程序的下次载入速度。窗口隐藏时还会挂起 WebView2，并自动释放壁纸原图、搜索索引、图标与后端进程/启动项快照缓存，显示前自动恢复。今日峰值与最低可用每分钟落盘一次，只保存在本机。</span></div>
  </div>`;
}

function setMemoryStatus(status: MemoryStatus): void {
  state.memoryStatus = status;
  const now = Date.now();
  const last = state.memorySamples[state.memorySamples.length - 1];
  if (last && now - last.at < 10_000) {
    last.at = now;
    last.used = status.systemUsedPercent;
  } else {
    state.memorySamples.push({ at: now, used: status.systemUsedPercent });
  }
  if (state.memorySamples.length > 40) {
    state.memorySamples.splice(0, state.memorySamples.length - 40);
  }
}

async function loadMemoryStatus(forceTop = false): Promise<void> {
  if (state.memoryLoading || !moduleReady("memory")) return;
  state.memoryLoading = true;
  state.memoryError = null;
  schedulePanelRefresh();
  try {
    setMemoryStatus(await api.memoryStatus());
    const tasks: Promise<void>[] = [];
    if (forceTop || !state.memoryTop) tasks.push(loadMemoryTop());
    if (forceTop || !state.memoryCandidates) tasks.push(loadMemoryCandidates());
    if (tasks.length) await Promise.all(tasks);
  } catch (error) {
    state.memoryError = String(error);
  } finally {
    state.memoryLoading = false;
    schedulePanelRefresh();
  }
}

async function loadMemoryTop(): Promise<void> {
  if (state.memoryTopLoading) return;
  state.memoryTopLoading = true;
  state.memoryTopError = null;
  schedulePanelRefresh();
  try {
    const items = await api.listProcesses();
    state.memoryTop = buildProcessGroups(items)
      .sort((a, b) => b.memoryBytes - a.memoryBytes)
      .slice(0, 120);
    if (
      state.memoryExpandedGroup &&
      !state.memoryTop.some((group) => group.key === state.memoryExpandedGroup)
    ) {
      state.memoryExpandedGroup = null;
    }
  } catch (error) {
    state.memoryTopError = String(error);
  } finally {
    state.memoryTopLoading = false;
    schedulePanelRefresh();
  }
}

let memoryCandidatesSeq = 0;

async function loadMemoryCandidates(): Promise<void> {
  const seq = ++memoryCandidatesSeq;
  state.memoryCandidatesLoading = true;
  state.memoryCandidatesError = null;
  schedulePanelRefresh();
  try {
    const plan = await api.memoryCandidates();
    if (seq !== memoryCandidatesSeq) return;
    state.memoryCandidates = plan;
    const allowed = new Set(
      plan.candidates.filter((candidate) => !candidate.protected).map((candidate) => candidate.key),
    );
    state.memoryCandidatePicks = new Set(
      [...state.memoryCandidatePicks].filter((key) => allowed.has(key)),
    );
  } catch (error) {
    if (seq !== memoryCandidatesSeq) return;
    state.memoryCandidatesError = String(error);
  } finally {
    if (seq === memoryCandidatesSeq) {
      state.memoryCandidatesLoading = false;
      schedulePanelRefresh();
    }
  }
}

function patchMemory(patch: Partial<Settings>): void {
  let next = { ...patch };
  if (next.memoryLowPercent !== undefined) {
    const low = next.memoryLowPercent;
    const valid = MEMORY_RECOVER_OPTIONS.filter((value) => value + 5 <= low);
    const current = next.memoryRecoverPercent ?? state.settings.memoryRecoverPercent;
    next = {
      ...next,
      memoryRecoverPercent: Math.min(current, valid[valid.length - 1] ?? MEMORY_RECOVER_OPTIONS[0]),
    };
  } else if (next.memoryRecoverPercent !== undefined) {
    const recover = next.memoryRecoverPercent;
    const low = next.memoryLowPercent ?? state.settings.memoryLowPercent;
    if (recover + 5 > low) {
      const valid = MEMORY_RECOVER_OPTIONS.filter((value) => value + 5 <= low);
      next = {
        ...next,
        memoryRecoverPercent: valid[valid.length - 1] ?? MEMORY_RECOVER_OPTIONS[0],
      };
    }
  }
  patchSettings(next);
  saveChain = saveChain.then(async () => {
    try {
      setMemoryStatus(await api.memoryStatus());
      state.memoryError = null;
    } catch (error) {
      state.memoryError = String(error);
    }
    void loadMemoryCandidates();
    refreshActive();
  });
}

/** 记录并返回释放前后系统可用内存的真实变化，供提示和报告展示。 */
function noteMemoryAvailability(before: number | null | undefined, after: number): string {
  if (!before || before <= 0 || after <= 0) return "";
  state.memoryLastAvailability = { before, after, at: Date.now() };
  return `可用内存 ${formatBytes(before)} → ${formatBytes(after)}`;
}

async function applyMemoryNow(): Promise<void> {
  if (state.memoryBusy) return;
  state.memoryBusy = true;
  refreshActive();
  try {
    const status = await api.memoryApply();
    setMemoryStatus(status);
    state.memoryError = null;
    showToast(
      `已检查，当前为${status.level === "low" ? "低占用" : "正常"}档位`,
      "success",
    );
  } catch (error) {
    showToast(`调节内存档位失败：${String(error)}`, "error");
  } finally {
    state.memoryBusy = false;
    refreshActive();
  }
}

async function trimMemoryNow(): Promise<void> {
  if (state.memoryTrimBusy) return;
  const beforeAvail = state.memoryStatus?.systemAvailBytes ?? null;
  state.memoryTrimBusy = true;
  refreshActive();
  try {
    const status = await api.memoryTrim();
    setMemoryStatus(status);
    state.memoryError = null;
    const freed = status.lastAction?.releasedBytes ?? 0;
    const availNote = noteMemoryAvailability(beforeAvail, status.systemAvailBytes);
    showToast(
      `${
        freed > 0 ? `已释放 ${formatBytes(freed)} 工作集` : "工作集已在低位，本次没有可释放的部分"
      }${availNote ? ` · ${availNote}` : ""}`,
      freed > 0 ? "success" : "info",
    );
    void loadMemoryTop();
    void loadMemoryCandidates();
  } catch (error) {
    showToast(`释放内存失败：${String(error)}`, "error");
  } finally {
    state.memoryTrimBusy = false;
    refreshActive();
  }
}

function toggleMemoryPick(key: string): void {
  if (!key) return;
  const candidate = state.memoryCandidates?.candidates.find((item) => item.key === key);
  if (candidate?.protected) return;
  const next = new Set(state.memoryCandidatePicks);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  state.memoryCandidatePicks = next;
  refreshActive();
}

async function trimMemorySelected(): Promise<void> {
  if (state.memoryTrimBusy) return;
  const keys = [...state.memoryCandidatePicks];
  if (keys.length === 0) return;
  const beforeAvail = state.memoryStatus?.systemAvailBytes ?? null;
  state.memoryTrimBusy = true;
  refreshActive();
  try {
    const status = await api.memoryTrimSelected(keys);
    setMemoryStatus(status);
    state.memoryError = null;
    state.memoryCandidatePicks = new Set();
    const freed = status.lastAction?.releasedBytes ?? 0;
    const availNote = noteMemoryAvailability(beforeAvail, status.systemAvailBytes);
    showToast(
      `${
        freed > 0
          ? `已释放所选 ${keys.length} 个应用共 ${formatBytes(freed)} 工作集，应用不会退出`
          : "所选应用的工作集已在低位，本次没有可释放的部分"
      }${availNote ? ` · ${availNote}` : ""}`,
      freed > 0 ? "success" : "info",
    );
    void loadMemoryTop();
    void loadMemoryCandidates();
  } catch (error) {
    showToast(`释放所选应用失败：${String(error)}`, "error");
  } finally {
    state.memoryTrimBusy = false;
    refreshActive();
  }
}

async function trimMemoryPid(group: ProcessGroup, pid: number): Promise<void> {
  if (state.memoryTrimBusy) return;
  const beforeAvail = state.memoryStatus?.systemAvailBytes ?? null;
  state.memoryTrimBusy = true;
  refreshActive();
  const label = `${group.title} · PID ${pid}`;
  try {
    const status = await api.memoryTrimApp(label, [pid]);
    setMemoryStatus(status);
    state.memoryError = null;
    const freed = status.lastAction?.releasedBytes ?? 0;
    const availNote = noteMemoryAvailability(beforeAvail, status.systemAvailBytes);
    showToast(
      `${
        freed > 0
          ? `${label} 已释放 ${formatBytes(freed)} 工作集`
          : `${label} 的工作集已在低位，本次没有可释放的部分`
      }${availNote ? ` · ${availNote}` : ""}`,
      freed > 0 ? "success" : "info",
    );
    void loadMemoryTop();
    void loadMemoryCandidates();
  } catch (error) {
    showToast(`释放 ${label} 失败：${String(error)}`, "error");
  } finally {
    state.memoryTrimBusy = false;
    refreshActive();
  }
}

async function trimMemoryApp(group: ProcessGroup): Promise<void> {
  if (state.memoryTrimBusy) return;
  const beforeAvail = state.memoryStatus?.systemAvailBytes ?? null;
  state.memoryTrimBusy = true;
  refreshActive();
  try {
    const status = await api.memoryTrimApp(
      group.title,
      group.items.map((item) => item.pid),
    );
    setMemoryStatus(status);
    state.memoryError = null;
    const freed = status.lastAction?.releasedBytes ?? 0;
    const availNote = noteMemoryAvailability(beforeAvail, status.systemAvailBytes);
    showToast(
      `${
        freed > 0
          ? `${group.title} 已释放 ${formatBytes(freed)} 工作集，应用不会退出`
          : `${group.title} 的工作集已在低位，本次没有可释放的部分`
      }${availNote ? ` · ${availNote}` : ""}`,
      freed > 0 ? "success" : "info",
    );
    void loadMemoryTop();
    void loadMemoryCandidates();
  } catch (error) {
    showToast(`释放 ${group.title} 失败：${String(error)}`, "error");
  } finally {
    state.memoryTrimBusy = false;
    refreshActive();
  }
}

function processKeys(group: ProcessGroup): string[] {
  const keys = new Set<string>();
  for (const item of group.items) {
    const key = item.name.trim().toLowerCase().replace(/\.exe$/, "") || item.name;
    keys.add(key);
  }
  return [...keys];
}

function toggleSkipApp(group: ProcessGroup): void {
  const current = state.settings.memorySkipApps ?? [];
  const keys = processKeys(group);
  const guarded = keys.some((key) => current.includes(key));
  const next = guarded
    ? current.filter((item) => !keys.includes(item))
    : [...current, ...keys.filter((key) => !current.includes(key))];
  patchMemory({ memorySkipApps: next });
  showToast(
    guarded
      ? `已把 ${group.title} 移出释放保护名单`
      : `已保护 ${group.title}：「全部应用」与空闲释放会跳过它`,
    "info",
  );
}

function removeSkipKey(key: string): void {
  if (!key) return;
  const next = (state.settings.memorySkipApps ?? []).filter((item) => item !== key);
  patchMemory({ memorySkipApps: next });
}

function toggleSkipKey(key: string): void {
  if (!key) return;
  const current = state.settings.memorySkipApps ?? [];
  const guarded = current.includes(key);
  const next = guarded ? current.filter((item) => item !== key) : [...current, key];
  patchMemory({ memorySkipApps: next });
  const title = memoryAppTitle(key);
  showToast(
    guarded
      ? `已把 ${title} 移出释放保护名单`
      : `已保护 ${title}：「全部应用」与空闲释放会跳过它`,
    "info",
  );
}

async function purgeMemorySystem(): Promise<void> {
  if (state.memoryPurgeBusy) return;
  const beforeAvail = state.memoryStatus?.systemAvailBytes ?? null;
  state.memoryPurgeBusy = true;
  refreshActive();
  try {
    const freed = await api.memoryPurgeSystem();
    await loadMemoryStatus(true);
    state.memoryError = null;
    const availNote = noteMemoryAvailability(
      beforeAvail,
      state.memoryStatus?.systemAvailBytes ?? 0,
    );
    showToast(
      `${
        freed > 0
          ? `已清理系统缓存与待机列表，系统报告释放约 ${formatBytes(freed)}`
          : "系统缓存与待机列表已清理"
      }${availNote ? ` · ${availNote}` : ""}`,
      "success",
    );
  } catch (error) {
    showToast(`清理系统缓存失败：${String(error)}`, "error");
  } finally {
    state.memoryPurgeBusy = false;
    refreshActive();
  }
}

function smartThresholdsFor(total: number): [number, number] {
  const gb = total / 1024 ** 3;
  if (gb > 0 && gb <= 8.5) return [80, 50];
  if (gb > 0 && gb <= 12.5) return [82, 52];
  if (gb > 0 && gb <= 16.5) return [85, 55];
  if (gb > 0 && gb <= 24.5) return [87, 60];
  if (gb > 0 && gb <= 32.5) return [88, 62];
  if (gb > 0 && gb <= 64.5) return [90, 65];
  return [90, 70];
}

function recommendMemory(): void {
  const total = state.memoryStatus?.systemTotalBytes ?? 0;
  const [low, recover] = smartThresholdsFor(total);
  patchMemory({
    memoryLowPercent: low,
    memoryRecoverPercent: recover,
    memoryTrimWorkingSet: true,
  });
  const gb = total / 1024 ** 3;
  showToast(
    `已按本机${gb > 0 ? ` ${Math.round(gb)} GB ` : " "}内存应用推荐阈值`,
    "success",
  );
}

function bootStatus(value: boolean | null, good: string, bad: string): string {
  if (value === null) {
    return `<span class="boot-status is-pending"><span class="inline-spinner"></span>检测中</span>`;
  }
  return `<span class="boot-status ${value ? "is-good" : "is-bad"}">${value ? good : bad}</span>`;
}

const HOTKEY_KEY_LABELS: Record<string, string> = {
  Backquote: "`",
  Backslash: "\\",
  BracketLeft: "[",
  BracketRight: "]",
  Comma: ",",
  Period: ".",
  Semicolon: ";",
  Slash: "/",
  Quote: "'",
  Minus: "-",
  Equal: "=",
  NumpadAdd: "Num+",
  NumpadSubtract: "Num-",
  NumpadMultiply: "Num*",
  NumpadDivide: "Num/",
  NumpadDecimal: "Num.",
  NumpadEnter: "NumEnter",
  Numpad0: "Num0",
  Numpad1: "Num1",
  Numpad2: "Num2",
  Numpad3: "Num3",
  Numpad4: "Num4",
  Numpad5: "Num5",
  Numpad6: "Num6",
  Numpad7: "Num7",
  Numpad8: "Num8",
  Numpad9: "Num9",
};

function hotkeyKeyLabel(part: string): string {
  if (part.toLowerCase() === "super") return "Win";
  return HOTKEY_KEY_LABELS[part] ?? part;
}

function hotkeyKbd(accelerator: string): string {
  if (!accelerator.trim()) return `<span class="hotkey-empty">未设置</span>`;
  return accelerator
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean)
    .map(hotkeyKeyLabel)
    .map((part) => `<kbd>${escapeHtml(part)}</kbd>`)
    .join(`<i>+</i>`);
}

function hotkeyStatusEntry(id: string): HotkeyStatusEntry | undefined {
  return state.hotkeyStatus?.find((item) => item.id === id);
}

function hotkeyStatusLabel(entry: HotkeyStatusEntry | undefined): string {
  if (!entry) return `<span class="hotkey-state">待应用</span>`;
  if (entry.ok) {
    if (state.hotkeyPause?.paused) {
      return `<span class="hotkey-state is-paused" title="全屏或指定应用在前台时自动暂停，离开后恢复">已暂停</span>`;
    }
    return `<span class="hotkey-state is-good">正常</span>`;
  }
  const reason = entry.reason?.trim() || "注册失败";
  return `<span class="hotkey-state is-bad" title="${escapeHtml(reason)}">${escapeHtml(
    reason,
  )}</span>`;
}

/** 录制式输入框：非捕获态显示现有组合，捕获态显示草稿或提示。 */
function hotkeyInput(
  accelerator: string,
  listening: boolean,
  placeholder = "未设置",
  id = "",
): string {
  const value = listening ? (state.hotkeyDraft ?? "") : accelerator;
  return `<input class="hotkey-input${listening ? " is-listening" : ""}" readonly spellcheck="false" value="${escapeHtml(
    value,
  )}" placeholder="${escapeHtml(listening ? "请按下快捷键…" : placeholder)}"${
    id ? ` data-hotkey-input="${escapeHtml(id)}"` : ""
  } aria-label="快捷键" />`;
}

function hotkeyBindingRow(appId: string, accelerator: string): string {
  const app = state.apps.find((item) => item.id === appId);
  const status = hotkeyStatusEntry(`app:${appId}`);
  const listening =
    state.hotkeyCapture?.kind === "app" && state.hotkeyCapture.appId === appId;
  return `<div class="hotkey-row${listening ? " is-listening" : ""}">
    <div class="hotkey-app-name" title="${escapeHtml(app?.name ?? appId)}">${escapeHtml(
      app?.name ?? "已移除的应用",
    )}</div>
    ${hotkeyInput(accelerator, listening)}
    ${listening ? `<span class="hotkey-state is-live">录制中</span>` : hotkeyStatusLabel(status)}
    <div class="hotkey-actions">
      <button class="ghost-btn" data-settings-action="${
        listening ? "boot-hotkey-cancel" : "boot-hotkey-app-edit"
      }" data-id="${escapeHtml(appId)}">${listening ? "取消" : "录入"}</button>
      <button class="mini-danger" data-settings-action="boot-hotkey-app-delete" data-id="${escapeHtml(
        appId,
      )}"${listening ? " disabled" : ""}>清除</button>
    </div>
  </div>`;
}

function hotkeyCaptureBar(label: string): string {
  return `<div class="hotkey-capture-bar">${icon("zap")}<span>正在为 ${escapeHtml(
    label,
  )} 录制：按下组合键后按 Enter 确认，Esc 取消，Backspace 清除。Win 键为系统保留，不可使用。</span></div>`;
}

function hotkeyOverviewRows(settings: Settings): string {
  const apps = new Map(state.apps.map((app) => [app.id, app.name]));
  const rows: { id: string; accelerator: string; role: string }[] = [
    { id: "toggle", accelerator: settings.hotkeyToggle, role: "显示 / 隐藏窗口" },
  ];
  for (const [appId, accelerator] of Object.entries(settings.appHotkeys)) {
    rows.push({
      id: `app:${appId}`,
      accelerator,
      role: apps.get(appId) ?? "已移除的应用",
    });
  }
  return rows
    .map((row) => {
      const entry = hotkeyStatusEntry(row.id);
      const accelerator = entry?.accelerator || row.accelerator;
      const status = entry
        ? entry.ok
          ? state.hotkeyPause?.paused
            ? `<span class="hotkey-state is-paused" title="全屏或指定应用在前台时自动暂停，离开后恢复">已暂停</span>`
            : `<span class="hotkey-state is-good">正常</span>`
          : `<span class="hotkey-state is-bad">${
              entry.reason?.trim() ? escapeHtml(entry.reason) : "注册失败"
            }</span>`
        : `<span class="hotkey-state">待应用</span>`;
      return `<div class="hotkey-table-row">
        <div class="hotkey-table-key">${hotkeyKbd(accelerator)}</div>
        <div class="hotkey-table-role">${escapeHtml(row.role)}</div>
        <div class="hotkey-table-state">${status}</div>
      </div>`;
    })
    .join("");
}

/** 快捷功能选择器：按名称 / 拼音 / 发布者 / 路径搜索应用，排除已选项。 */
function pickerApps(
  query: string,
  exclude: Set<string>,
  limit = 40,
): { apps: AppEntry[]; total: number } {
  const pool = state.apps.filter((app) => !exclude.has(app.id));
  const phrase = normalizeText(query);
  if (!phrase) {
    const sorted = [...pool].sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
    return { apps: sorted.slice(0, limit), total: sorted.length };
  }
  const tokens = phrase.split(/\s+/).filter(Boolean);
  const strict: { app: AppEntry; score: number }[] = [];
  const fuzzy: { app: AppEntry; score: number }[] = [];
  for (const app of pool) {
    const index = searchIndex(app);
    const exact = matchScore(index, tokens, phrase);
    if (exact !== null) {
      strict.push({ app, score: exact });
      continue;
    }
    const loose = fuzzyMatchScore(index, tokens, phrase);
    if (loose !== null) fuzzy.push({ app, score: loose });
  }
  const ranked = (strict.length > 0 ? strict : fuzzy).sort(
    (a, b) => b.score - a.score || a.app.name.localeCompare(b.app.name, "zh-Hans-CN"),
  );
  return { apps: ranked.slice(0, limit).map((item) => item.app), total: ranked.length };
}

function pickerRow(app: AppEntry, action: string, selected = false, disabled = false): string {
  const sub = app.publisher?.trim() || app.installLocation || "应用";
  return `<button class="picker-row${selected ? " is-selected" : ""}" data-settings-action="${action}" data-id="${escapeHtml(
    app.id,
  )}"${disabled ? " disabled" : ""}>
    <span class="picker-icon"${iconHostAttr(app)}>${renderIconMarkup(app)}</span>
    <span class="picker-copy"><strong>${escapeHtml(app.name)}</strong><small>${escapeHtml(
      sub,
    )}</small></span>
    ${selected ? `<span class="picker-check">${icon("check")}</span>` : ""}
  </button>`;
}

function hotkeyPickerHtml(): string {
  const bound = new Set(Object.keys(state.settings.appHotkeys));
  const { apps, total } = pickerApps(state.hotkeyAppSearch, bound);
  if (apps.length === 0) {
    return `<div class="picker-empty">${
      state.apps.length === 0
        ? "还没有可绑定快捷键的应用，请先扫描应用"
        : total === 0 && state.hotkeyAppSearch.trim()
          ? "没有匹配的应用，换个关键词试试"
          : "所有应用都已绑定快捷键"
    }</div>`;
  }
  const more =
    total > apps.length
      ? `<div class="picker-more">共 ${total} 个匹配，仅显示前 ${apps.length} 个，可输入更精确的关键词</div>`
      : "";
  return `${apps
    .map((app) => pickerRow(app, "boot-hotkey-app-select", app.id === state.hotkeyAppPick))
    .join("")}${more}`;
}

function trayQuickPickerHtml(): string {
  const picked = state.settings.trayQuickAppIds ?? [];
  const exclude = new Set(picked);
  const full = picked.length >= 6;
  const { apps, total } = pickerApps(state.trayQuickSearch, exclude);
  if (apps.length === 0) {
    return `<div class="picker-empty">${
      state.apps.length === 0
        ? "还没有应用，请先扫描应用"
        : total === 0 && state.trayQuickSearch.trim()
          ? "没有匹配的应用，换个关键词试试"
          : "已选完所有应用"
    }</div>`;
  }
  const more =
    total > apps.length ? `<div class="picker-more">共 ${total} 个匹配，仅显示前 ${apps.length} 个</div>` : "";
  return `${
    full ? `<div class="picker-more">已达 6 个上限，移除后再添加</div>` : ""
  }${apps.map((app) => pickerRow(app, "boot-tray-app-add", false, full)).join("")}${more}`;
}

function refreshBootPickerRegion(kind: "hotkey" | "tray"): void {
  const region = document.getElementById(
    kind === "hotkey" ? "boot-hotkey-app-list" : "boot-tray-quick-list",
  );
  if (!region) return;
  region.innerHTML = kind === "hotkey" ? hotkeyPickerHtml() : trayQuickPickerHtml();
  observeIconHosts(region);
}

function bootPanel(): string {
  if (state.bootError) {
    return perfState(`读取启动设置失败：${state.bootError}`, true, "boot-refresh");
  }
  const autoStart = state.autoStart === true;
  const autoBusy = state.autoStart === null || state.bootLoading || state.autoStartBusy;
  const settings = state.settings;
  const capture = state.hotkeyCapture;
  const bindings = Object.entries(settings.appHotkeys);
  const availableApps = state.apps.filter((app) => !(app.id in settings.appHotkeys));
  const toggleListening = capture?.kind === "toggle";
  const captureApp =
    capture?.kind === "app"
      ? state.apps.find((app) => app.id === capture.appId)
      : null;
  const failedCount = state.hotkeyStatus?.filter((item) => !item.ok).length ?? 0;
  const hotkeyWarn =
    failedCount > 0
      ? `<div class="hotkey-warn">${icon("info")}<span>以下快捷键被其他程序占用，已保留原配置。可以恢复默认快捷键后重新设置。</span><button class="ghost-btn" data-settings-action="boot-hotkey-restore-all"${
          state.bootLoading ? " disabled" : ""
        }>恢复默认快捷键</button></div>`
      : "";
  const pauseApps = settings.hotkeyPauseApps ?? [];
  const paused = state.hotkeyPause?.paused === true;
  const pausedApp = state.hotkeyPause?.app?.trim();
  const pauseReason =
    state.hotkeyPause?.reason === "fullscreen"
      ? `全屏应用${pausedApp ? `（${pausedApp}.exe）` : ""}`
      : `指定应用${pausedApp ? `（${pausedApp}.exe）` : ""}`;
  const pauseBanner = paused
    ? `<div class="hotkey-warn is-paused">${icon("zap")}<span>快捷键已暂停：${escapeHtml(
        pauseReason,
      )} 在前台，离开后自动恢复。</span></div>`
    : "";
  const pauseAppsHtml =
    pauseApps.length === 0
      ? `<div class="hotkey-empty-note">${icon("info")}<span>还没有指定应用。全屏避让已覆盖大多数游戏和视频场景，这里可以补充普通窗口的应用。</span></div>`
      : `<div class="hotkey-pause-list">${pauseApps
          .map(
            (exe) =>
              `<span class="hotkey-pause-chip">${escapeHtml(exe)}.exe<button class="hotkey-pause-remove" data-settings-action="boot-hotkey-pause-remove" data-value="${escapeHtml(
                exe,
              )}" aria-label="移除 ${escapeHtml(exe)}.exe"${
                state.hotkeyPauseBusy ? " disabled" : ""
              }>${icon("close")}</button></span>`,
          )
          .join("")}</div>`;
  const pauseOptions = state.hotkeyWindowApps
    .filter((app) => !pauseApps.includes(app.exe))
    .map(
      (app) =>
        `<option value="${escapeHtml(app.exe)}"${
          state.hotkeyPausePick === app.exe ? " selected" : ""
        }>${escapeHtml(app.exe)}.exe · ${escapeHtml(app.title.slice(0, 28))}</option>`,
    )
    .join("");
  const pickedApp = state.hotkeyAppPick
    ? state.apps.find((app) => app.id === state.hotkeyAppPick)
    : undefined;
  const trayQuickIds = (settings.trayQuickAppIds ?? []).filter((id) =>
    state.apps.some((app) => app.id === id),
  );
  const trayQuickChips =
    trayQuickIds.length === 0
      ? `<div class="hotkey-empty-note">${icon("info")}<span>还没有指定托盘快捷应用；未指定时会自动显示固定到常用的应用，没有固定则显示最近使用。</span></div>`
      : `<div class="hotkey-pause-list tray-quick-list">${trayQuickIds
          .map((id) => {
            const app = state.apps.find((item) => item.id === id);
            return `<span class="hotkey-pause-chip tray-quick-chip">${escapeHtml(
              app?.name ?? id,
            )}<button class="hotkey-pause-remove" data-settings-action="boot-tray-app-remove" data-id="${escapeHtml(
              id,
            )}" aria-label="移除 ${escapeHtml(app?.name ?? id)}">${icon("close")}</button></span>`;
          })
          .join("")}</div>`;

  return `<div class="settings-section">
    <div class="perf-head">
      <div>
        <h3 class="settings-section-title">启动与托盘</h3>
        <p class="background-lead">${
          isTauri
            ? `关闭窗口${settings.closeToTray ? "隐藏到托盘" : "直接退出"}；按 ${escapeHtml(
                settings.hotkeyToggle,
              )} 或点击托盘图标唤出启点。`
            : "此页为桌面版能力预览；托盘、全局快捷键和开机登录启动仅在 Windows 桌面客户端生效。"
        }</p>
      </div>
      <button class="ghost-btn" data-settings-action="boot-refresh" data-focus-key="boot-refresh"${
        state.bootLoading ? " disabled" : ""
      }>${icon("refresh")}刷新</button>
    </div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-title">开机自启动</div>
          <div class="setting-desc">${
            !isTauri
              ? `浏览器预览仅演示开关状态，不会写入注册表；桌面版开启后登录 Windows 会自动在系统托盘运行。`
              : autoStart
                ? "已启用：登录 Windows 后自动隐藏到系统托盘，不弹出主窗口。"
                : "启用后登录 Windows 时自动在系统托盘运行，需要时按快捷键唤出。"
          }</div>
        </div>
        <div class="setting-control">
          <button class="switch" role="switch" aria-checked="${autoStart}" aria-label="开机自启动，当前${
            autoStart ? "已开启" : "已关闭"
          }" data-settings-action="autostart-toggle" data-focus-key="autostart-toggle"${
            autoBusy ? " disabled" : ""
          }></button>
        </div>
      </div>
    </div>

    <div class="perf-head">
      <div>
        <h3 class="settings-section-title">全局快捷键</h3>
        <p class="background-lead">在任意程序中生效；修改后自动保存并重新注册。</p>
      </div>
    </div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-title">显示 / 隐藏启点</div>
          <div class="setting-desc">${
            !isTauri
              ? "浏览器预览不注册全局热键；桌面版可录入组合键。"
              : toggleListening
                ? "按下组合键后按 Enter 写入，Esc 取消，Backspace 不可清空全局快捷键。"
                : "点击“录入”后按下组合键，再按 Enter 写入；至少包含 Ctrl / Alt 之一（Shift 可叠加）。"
          }</div>
        </div>
        <div class="setting-control hotkey-control">
          ${hotkeyInput(settings.hotkeyToggle, toggleListening, "未设置")}
          ${
            !isTauri
              ? `<span class="boot-status is-pending">仅桌面版</span>`
              : hotkeyStatusLabel(hotkeyStatusEntry("toggle"))
          }
          <button class="ghost-btn" data-settings-action="${
            toggleListening ? "boot-hotkey-cancel" : "boot-hotkey-edit"
          }">${toggleListening ? "取消" : "录入"}</button>
        </div>
      </div>
      ${toggleListening ? hotkeyCaptureBar("显示 / 隐藏启点") : ""}
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-title">双击 Ctrl 唤出窗口</div>
          <div class="setting-desc">连续按两次 Ctrl 显示 / 隐藏启点；不影响 Ctrl+C 等组合键。</div>
        </div>
        <div class="setting-control">
          <button class="switch" role="switch" aria-checked="${settings.doubleCtrlEnabled}" aria-label="双击 Ctrl 唤出窗口，当前${
            settings.doubleCtrlEnabled ? "已开启" : "已关闭"
          }" data-settings-action="boot-double-ctrl"${
            state.doubleCtrlBusy ? " disabled" : ""
          }></button>
        </div>
      </div>
    </div>

    <div class="perf-head">
      <div>
        <h3 class="settings-section-title">快捷键避让</h3>
        <p class="background-lead">全屏或指定应用在前台时自动停用全部全局快捷键（含双击 Ctrl），离开后自动恢复；不改动你的快捷键配置。</p>
      </div>
    </div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-title">全屏时暂停快捷键</div>
          <div class="setting-desc">游戏、全屏视频、演示时生效，把按键交还给前台程序；退出全屏后自动恢复。</div>
        </div>
        <div class="setting-control">
          <button class="switch" role="switch" aria-checked="${settings.hotkeyPauseFullscreen}" aria-label="全屏时暂停快捷键，当前${
            settings.hotkeyPauseFullscreen ? "已开启" : "已关闭"
          }" data-settings-action="boot-hotkey-pause-fullscreen"${
            state.hotkeyPauseBusy || state.bootLoading ? " disabled" : ""
          }></button>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-title">指定应用在前台时暂停</div>
          <div class="setting-desc">这些应用处于前台时暂停全部全局快捷键；适合游戏、远程桌面、OBS 等。${
            paused ? `当前已暂停（${escapeHtml(pauseReason)}）。` : ""
          }</div>
        </div>
        <div class="setting-control">
          <span class="hotkey-pause-count">${pauseApps.length} / 30</span>
        </div>
      </div>
      ${pauseAppsHtml}
      <div class="hotkey-add hotkey-pause-add">
        <select class="hotkey-select" data-hotkey-pause-pick aria-label="选择正在运行的应用"${
          state.hotkeyPauseBusy ? " disabled" : ""
        }>
          <option value="">选择正在运行的应用…</option>
          ${pauseOptions}
        </select>
        <button class="ghost-btn" data-settings-action="boot-hotkey-pause-add-pick"${
          state.hotkeyPauseBusy || !state.hotkeyPausePick || pauseApps.length >= 30 ? " disabled" : ""
        }>添加</button>
      </div>
      <div class="hotkey-add">
        <input class="hotkey-pause-input" type="text" data-hotkey-pause-input placeholder="或输入进程名，如 game.exe" maxlength="64" value="${escapeHtml(
          state.hotkeyPauseInput,
        )}" aria-label="输入要避让的进程名"${state.hotkeyPauseBusy ? " disabled" : ""}>
        <button class="ghost-btn" data-settings-action="boot-hotkey-pause-add-input"${
          state.hotkeyPauseBusy || pauseApps.length >= 30 ? " disabled" : ""
        }>添加进程</button>
      </div>
      <div class="hotkey-empty-note">${icon("info")}<span>在前台窗口切换时约 0.3 秒内生效；全屏判断与「内存管理」的全屏检测一致。浏览器预览仅演示界面，桌面版才会真正暂停。</span></div>
    </div>

    <div class="perf-head">
      <div>
        <h3 class="settings-section-title">快捷键一览</h3>
        <p class="background-lead">查看所有全局快捷键的注册状态；失败时原配置会保留。</p>
      </div>
    </div>
    <div class="settings-card">
      ${pauseBanner}
      ${hotkeyWarn}
      <div class="hotkey-table">
        <div class="hotkey-table-head">
          <span>快捷键</span><span>作用</span><span>状态</span>
        </div>
        ${
          state.hotkeyStatus === null
            ? `<div class="hotkey-table-empty">正在读取快捷键状态…</div>`
            : hotkeyOverviewRows(settings)
        }
      </div>
    </div>

    <div class="perf-head" id="boot-app-hotkeys">
      <div>
        <h3 class="settings-section-title">应用快捷键</h3>
        <p class="background-lead">最多 20 个；按下后直接启动对应应用。也可以直接在应用上右键或按 Ctrl+Shift+K 选择“设置启动快捷键”，一步直达。</p>
      </div>
    </div>
    <div class="settings-card">
      <div class="picker-toolbar">
        <div class="picker-selected">
          ${
            pickedApp
              ? `<span class="picker-selected-app"><span class="picker-icon"${iconHostAttr(
                  pickedApp,
                )}>${renderIconMarkup(pickedApp)}</span><span><strong>${escapeHtml(
                  pickedApp.name,
                )}</strong><small>已选择，点击右侧按钮录制快捷键</small></span></span>`
              : `<span class="picker-selected-empty">${icon("search")}从下方搜索并选择一个应用</span>`
          }
        </div>
        <button class="primary-btn" data-settings-action="boot-hotkey-app-add"${
          capture || bindings.length >= 20 || !pickedApp ? " disabled" : ""
        }>${bindings.length >= 20 ? "已达上限" : capture ? "录制中…" : "录制快捷键"}</button>
      </div>
      <div class="picker-search-wrap">
        <label class="picker-search">
          ${icon("search")}
          <input type="search" placeholder="搜索应用名称、拼音或发布者，如 weixin / wx / 微信" value="${escapeHtml(
            state.hotkeyAppSearch,
          )}" data-hotkey-app-search aria-label="搜索要绑定快捷键的应用"${capture ? " disabled" : ""} />
        </label>
        <span class="picker-count">${availableApps.length} 个可选</span>
      </div>
      <div class="picker-list" id="boot-hotkey-app-list">${hotkeyPickerHtml()}</div>
      ${capture?.kind === "app" ? hotkeyCaptureBar(captureApp?.name ?? "该应用") : ""}
      ${
        bindings.length === 0
          ? `<div class="hotkey-empty-note">${icon("info")}<span>还没有应用快捷键。搜索并选择应用后点击“录制快捷键”，按下组合键即可。</span></div>`
          : `<div class="hotkey-list">${bindings
              .map(([appId, accelerator]) => hotkeyBindingRow(appId, accelerator))
              .join("")}</div>`
      }
    </div>

    <div class="perf-head">
      <div>
        <h3 class="settings-section-title">系统托盘</h3>
        <p class="background-lead">托盘常驻，关闭窗口时可选择隐藏或退出。</p>
      </div>
    </div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-title">托盘状态</div>
          <div class="setting-desc">${
            !isTauri
              ? "浏览器预览没有系统托盘；桌面版左键点击托盘图标显示窗口。"
              : `左键点击托盘图标显示窗口；右键菜单可显示、隐藏、退出，并列出常用应用的快捷启动。${
                  state.trayAvailable === false ? "当前托盘图标创建失败。" : ""
                }`
          }</div>
        </div>
        <div class="setting-control">${
          !isTauri
            ? `<span class="boot-status is-pending">仅桌面版</span>`
            : bootStatus(state.trayAvailable, "已启用", "不可用")
        }</div>
      </div>
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-title">关闭窗口时隐藏到托盘</div>
          <div class="setting-desc">${
            !isTauri
              ? "浏览器预览关闭标签页即结束；桌面版可自行选择关闭行为。"
              : state.trayAvailable === false
                ? "系统托盘不可用，关闭窗口会直接退出启点。"
                : settings.closeToTray
                  ? "点击关闭按钮或 Alt+F4 时隐藏到托盘，程序继续运行。"
                  : "点击关闭按钮或 Alt+F4 直接退出启点，托盘图标同时消失。"
          }</div>
        </div>
        <div class="setting-control">
          <button class="switch" role="switch" aria-checked="${settings.closeToTray}" aria-label="关闭窗口时隐藏到托盘" data-settings-action="boot-close-toggle"${
            isTauri && state.trayAvailable === false ? " disabled" : ""
          }></button>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-title">托盘快捷启动</div>
          <div class="setting-desc">${
            !isTauri
              ? "浏览器预览无托盘菜单；桌面版可在右键菜单顶部直接启动常用应用。"
              : state.trayAvailable === false
                ? "系统托盘不可用，无法显示快捷启动菜单。"
                : "右键菜单顶部列出你选择的常用应用（最多 6 个）；未选择时自动显示固定的常用应用或最近使用。"
          }</div>
        </div>
        <div class="setting-control">
          <button class="switch" role="switch" aria-checked="${settings.trayQuickApps}" aria-label="托盘快捷启动" data-settings-action="boot-tray-quick"${
            isTauri && state.trayAvailable === false ? " disabled" : ""
          }></button>
        </div>
      </div>
      ${
        settings.trayQuickApps
          ? `<div class="tray-quick-panel">
              <div class="tray-quick-head">
                <div class="setting-title">托盘快捷应用</div>
                <span class="hotkey-pause-count">${trayQuickIds.length} / 6</span>
              </div>
              ${trayQuickChips}
              <div class="picker-search-wrap">
                <label class="picker-search">
                  ${icon("search")}
                  <input type="search" placeholder="搜索应用名称、拼音或发布者，点击加入托盘菜单" value="${escapeHtml(
                    state.trayQuickSearch,
                  )}" data-tray-quick-search aria-label="搜索要加入托盘快捷启动的应用" />
                </label>
              </div>
              <div class="picker-list picker-list-compact" id="boot-tray-quick-list">${trayQuickPickerHtml()}</div>
            </div>`
          : ""
      }
    </div>
    <div class="boot-actions">
      <button class="ghost-btn" data-settings-action="boot-hide" data-focus-key="boot-hide"${
        state.trayAvailable === false
          ? ` disabled aria-disabled="true" title="${
              isTauri ? "系统托盘不可用，无法隐藏窗口" : "浏览器预览没有系统托盘"
            }"`
          : ""
      }>${icon("eye-off")}立即隐藏到托盘</button>
      <button class="mini-danger${state.quitPending ? " is-confirming" : ""}" data-settings-action="boot-quit" data-focus-key="boot-quit">${
        state.quitPending ? "确认退出" : "退出启点"
      }</button>
    </div>
    <div class="background-note">${icon("info")}<span>${
      isTauri
        ? `退出后托盘图标会消失，开机自启动设置仍保留。以后可在任务栏右下角托盘或按 ${escapeHtml(
            settings.hotkeyToggle,
          )} 找回启点。`
        : "浏览器预览退出只会关闭标签页；桌面版退出后会移除托盘图标，开机自启动设置仍然保留。"
    }</span></div>
  </div>`;
}

async function loadBootState(): Promise<void> {
  if (state.bootLoading || !moduleReady("boot")) return;
  state.bootLoading = true;
  state.bootError = null;
  refreshActive();
  try {
    const [autoStart, hotkey, trayAvailable, pause, windowApps] = await Promise.all([
      api.autostartStatus(),
      api.hotkeyStatus(),
      api.trayStatus(),
      api.hotkeyPauseState().catch(() => null),
      api.hotkeyWindowApps().catch(() => [] as HotkeyWindowApp[]),
    ]);
    state.autoStart = autoStart;
    state.hotkeyStatus = hotkey;
    state.trayAvailable = trayAvailable;
    if (pause) state.hotkeyPause = pause;
    state.hotkeyWindowApps = windowApps;
    if (!windowApps.some((app) => app.exe === state.hotkeyPausePick)) {
      state.hotkeyPausePick = "";
    }
    if (state.hotkeyAppPick && !state.apps.some((app) => app.id === state.hotkeyAppPick)) {
      state.hotkeyAppPick = "";
    }
    syncCloseHint(trayAvailable);
  } catch (error) {
    state.bootError = String(error);
  } finally {
    state.bootLoading = false;
    refreshActive();
  }
}

async function toggleAutostart(): Promise<void> {
  if (state.autoStart === null || state.autoStartBusy) return;
  state.autoStartBusy = true;
  refreshActive();
  try {
    const enabled = await api.setAutostart(!state.autoStart);
    state.autoStart = enabled;
    showToast(
      enabled
        ? "已开启开机自启动，登录后将隐藏到系统托盘"
        : "已关闭开机自启动",
      "success",
    );
  } catch (error) {
    showToast(`修改开机自启动失败：${String(error)}`, "error");
  } finally {
    state.autoStartBusy = false;
    refreshActive();
  }
}

async function loadHotkeyStatus(): Promise<void> {
  try {
    state.hotkeyStatus = await api.hotkeyStatus();
    refreshActive();
  } catch {
    // 状态读取失败不阻塞设置修改
  }
}

function startHotkeyCapture(
  target: { kind: "toggle" } | { kind: "app"; appId: string },
): void {
  state.hotkeyCapture = target;
  state.hotkeyDraft = null;
  refreshActive();
}

function cancelHotkeyCapture(): void {
  state.hotkeyCapture = null;
  state.hotkeyDraft = null;
  refreshActive();
}

function acceleratorFromEvent(event: KeyboardEvent): string | null {
  // Win（Super）组合由系统保留，不生成 accelerator。
  if (event.metaKey) return null;
  const parts: string[] = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");

  const code = event.code;
  let name: string | null = null;
  if (/^Key[A-Z]$/.test(code)) name = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) name = code.slice(5);
  else if (/^F([1-9]|1\d|2[0-4])$/.test(code)) name = code;
  else if (event.key === " ") name = "Space";
  else if (
    ["Enter", "Tab", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown"].includes(
      event.key,
    )
  ) {
    name = event.key;
  } else if (event.key === "ArrowUp") name = "Up";
  else if (event.key === "ArrowDown") name = "Down";
  else if (event.key === "ArrowLeft") name = "Left";
  else if (event.key === "ArrowRight") name = "Right";
  else if (event.code === "Minus") name = "Minus";
  else if (event.code === "Equal") name = "Equal";
  else if (event.code === "BracketLeft") name = "BracketLeft";
  else if (event.code === "BracketRight") name = "BracketRight";
  else if (event.code === "Backslash") name = "Backslash";
  else if (event.code === "Semicolon") name = "Semicolon";
  else if (event.code === "Quote") name = "Quote";
  else if (event.code === "Comma") name = "Comma";
  else if (event.code === "Period") name = "Period";
  else if (event.code === "Slash") name = "Slash";
  else if (event.code === "Backquote") name = "Backquote";
  else if (/^Numpad[0-9]$/.test(event.code)) name = event.code;
  else if (event.code === "NumpadAdd") name = "NumpadAdd";
  else if (event.code === "NumpadSubtract") name = "NumpadSubtract";
  else if (event.code === "NumpadMultiply") name = "NumpadMultiply";
  else if (event.code === "NumpadDivide") name = "NumpadDivide";
  else if (event.code === "NumpadDecimal") name = "NumpadDecimal";
  else if (event.code === "NumpadEnter") name = "NumpadEnter";

  if (!name) return null;
  // 与现有格式一致：必须带 Ctrl / Alt（F1-F24 可单独使用），Shift 只作叠加。
  const strong = event.ctrlKey || event.altKey;
  if (!strong && !/^F\d+$/.test(name)) return null;
  return [...parts, name].join("+");
}

async function commitHotkey(combo: string): Promise<void> {
  const capture = state.hotkeyCapture;
  state.hotkeyCapture = null;
  state.hotkeyDraft = null;
  if (!capture) return;
  const lower = combo.toLowerCase();
  if (capture.kind === "toggle") {
    const conflict = Object.entries(state.settings.appHotkeys).find(
      ([, accelerator]) => accelerator.toLowerCase() === lower,
    );
    if (conflict) {
      showToast("这个组合已经用于应用快捷键，请换一个", "error");
      refreshActive();
      return;
    }
    state.settings = { ...state.settings, hotkeyToggle: combo };
  } else {
    const conflict =
      state.settings.hotkeyToggle.toLowerCase() === lower ||
      Object.entries(state.settings.appHotkeys).some(
        ([id, accelerator]) =>
          id !== capture.appId && accelerator.toLowerCase() === lower,
      );
    if (conflict) {
      showToast("这个组合已被其它快捷键占用，请换一个", "error");
      refreshActive();
      return;
    }
    state.settings = {
      ...state.settings,
      appHotkeys: { ...state.settings.appHotkeys, [capture.appId]: combo },
    };
    const next = state.apps.find((app) => !(app.id in state.settings.appHotkeys));
    state.hotkeyAppPick = next?.id ?? "";
  }
  refreshActive();
  await queueSaveAndWait();
  await loadHotkeyStatus();
  const entry =
    capture.kind === "toggle"
      ? hotkeyStatusEntry("toggle")
      : hotkeyStatusEntry(`app:${capture.appId}`);
  const ok = entry ? entry.ok : true;
  showToast(
    ok ? `已设置快捷键：${combo}` : `${combo} 未能注册，可能已被其它程序占用`,
    ok ? "success" : "error",
  );
}

/** 捕获时按 Backspace：应用快捷键可清空，全局键必须保留。 */
async function clearCapturedHotkey(): Promise<void> {
  const capture = state.hotkeyCapture;
  if (!capture) return;
  if (capture.kind === "toggle") {
    showToast("全局快捷键不能为空，请录制新的组合键", "error");
    return;
  }
  await deleteAppHotkey(capture.appId);
}

async function deleteAppHotkey(appId: string): Promise<void> {
  if (!(appId in state.settings.appHotkeys)) {
    state.hotkeyCapture = null;
    state.hotkeyDraft = null;
    refreshActive();
    return;
  }
  const next = { ...state.settings.appHotkeys };
  delete next[appId];
  state.settings = { ...state.settings, appHotkeys: next };
  if (state.hotkeyCapture?.kind === "app" && state.hotkeyCapture.appId === appId) {
    state.hotkeyCapture = null;
    state.hotkeyDraft = null;
  }
  refreshActive();
  await queueSaveAndWait();
  await loadHotkeyStatus();
  showToast("已移除该应用的快捷键", "info");
}

/** 恢复默认快捷键：调用后端重新注册，再刷新状态。 */
async function restoreDefaultHotkeys(): Promise<void> {
  state.hotkeyCapture = null;
  state.hotkeyDraft = null;
  try {
    await api.hotkeyRestoreDefaults();
    state.settings = {
      ...state.settings,
      hotkeyToggle: DEFAULT_SETTINGS.hotkeyToggle,
      appHotkeys: {},
    };
    refreshActive();
    await loadHotkeyStatus();
    showToast("已恢复默认快捷键", "success");
  } catch (error) {
    showToast(`恢复默认快捷键失败：${String(error)}`, "error");
  }
}

async function toggleDoubleCtrl(): Promise<void> {
  if (state.doubleCtrlBusy) return;
  const enabled = !state.settings.doubleCtrlEnabled;
  state.doubleCtrlBusy = true;
  state.settings = { ...state.settings, doubleCtrlEnabled: enabled };
  refreshActive();
  try {
    // 同时写入设置文件并让后端重新挂载监听。
    await queueSaveAndWait();
    await api.setDoubleCtrl(enabled);
    showToast(enabled ? "已开启双击 Ctrl 唤出窗口" : "已关闭双击 Ctrl 唤出窗口", "info");
  } catch (error) {
    state.settings = { ...state.settings, doubleCtrlEnabled: !enabled };
    void queueSave();
    showToast(`设置失败：${String(error)}`, "error");
  } finally {
    state.doubleCtrlBusy = false;
    refreshActive();
  }
}

/** 规范化用户输入的进程名：去引号、小写、去掉 .exe 后缀。 */
function normalizePauseExe(raw: string): string {
  const cleaned = raw.trim().replace(/^"|"$/g, "").toLowerCase();
  const stem = cleaned.endsWith(".exe") ? cleaned.slice(0, -4) : cleaned;
  return stem.trim();
}

async function saveHotkeyPauseApps(next: string[], toast: string): Promise<void> {
  state.settings = { ...state.settings, hotkeyPauseApps: next };
  refreshActive();
  await queueSaveAndWait();
  showToast(toast, "success");
}

async function addHotkeyPauseApp(raw: string): Promise<void> {
  if (state.hotkeyPauseBusy) return;
  const exe = normalizePauseExe(raw);
  if (!exe) {
    showToast("请先选择或输入要避让的应用进程名", "error");
    return;
  }
  if (!/^[a-z0-9_.\- ]{1,64}$/.test(exe)) {
    showToast("进程名只能包含字母、数字、点、下划线和连字符", "error");
    return;
  }
  const current = state.settings.hotkeyPauseApps ?? [];
  if (current.includes(exe)) {
    showToast("这个应用已经在避让列表里", "info");
    return;
  }
  if (current.length >= 30) {
    showToast("避让列表最多 30 个应用", "error");
    return;
  }
  state.hotkeyPauseBusy = true;
  state.hotkeyPausePick = "";
  state.hotkeyPauseInput = "";
  try {
    await saveHotkeyPauseApps([...current, exe], `已添加避让应用：${exe}.exe`);
  } catch (error) {
    showToast(`保存失败：${String(error)}`, "error");
  } finally {
    state.hotkeyPauseBusy = false;
    refreshActive();
  }
}

async function removeHotkeyPauseApp(exe: string): Promise<void> {
  if (state.hotkeyPauseBusy) return;
  const current = state.settings.hotkeyPauseApps ?? [];
  if (!current.includes(exe)) return;
  state.hotkeyPauseBusy = true;
  try {
    await saveHotkeyPauseApps(
      current.filter((item) => item !== exe),
      `已移除避让应用：${exe}.exe`,
    );
  } catch (error) {
    showToast(`保存失败：${String(error)}`, "error");
  } finally {
    state.hotkeyPauseBusy = false;
    refreshActive();
  }
}

async function toggleHotkeyPauseFullscreen(): Promise<void> {
  if (state.hotkeyPauseBusy) return;
  const next = !state.settings.hotkeyPauseFullscreen;
  state.hotkeyPauseBusy = true;
  state.settings = { ...state.settings, hotkeyPauseFullscreen: next };
  refreshActive();
  try {
    await queueSaveAndWait();
    showToast(next ? "已开启全屏时暂停快捷键" : "已关闭全屏时暂停快捷键", "info");
  } catch (error) {
    state.settings = { ...state.settings, hotkeyPauseFullscreen: !next };
    showToast(`保存失败：${String(error)}`, "error");
  } finally {
    state.hotkeyPauseBusy = false;
    refreshActive();
  }
}

function toggleCloseToTray(): void {
  if (isTauri && state.trayAvailable === false) return;
  const closeToTray = !state.settings.closeToTray;
  patchSettings({ closeToTray });
  showToast(
    closeToTray ? "关闭窗口时将隐藏到托盘" : "关闭窗口时将直接退出启点",
    "info",
  );
}

function toggleTrayQuickApps(): void {
  if (isTauri && state.trayAvailable === false) return;
  const trayQuickApps = !state.settings.trayQuickApps;
  patchSettings({ trayQuickApps });
  showToast(
    trayQuickApps ? "托盘右键菜单将显示常用应用" : "已关闭托盘快捷启动",
    "info",
  );
}

/** 把应用加入 / 移出托盘快捷启动列表（最多 6 个）。 */
function toggleTrayQuickApp(appId: string): void {
  if (isTauri && state.trayAvailable === false) {
    showToast("系统托盘不可用，无法设置托盘快捷启动", "error");
    return;
  }
  const app = state.apps.find((item) => item.id === appId);
  if (!app) return;
  const current = state.settings.trayQuickAppIds ?? [];
  const exists = current.includes(appId);
  if (!exists && current.length >= 6) {
    showToast("托盘快捷启动最多 6 个应用，请先在设置里移除一个", "info");
    return;
  }
  const next = exists ? current.filter((id) => id !== appId) : [...current, appId];
  patchSettings({ trayQuickAppIds: next });
  if (!state.settings.trayQuickApps) patchSettings({ trayQuickApps: true });
  showToast(
    exists ? `已将「${app.name}」移出托盘快捷启动` : `已将「${app.name}」加入托盘快捷启动`,
    "success",
  );
}

function addTrayQuickApp(appId: string): void {
  const app = state.apps.find((item) => item.id === appId);
  if (!app) return;
  const current = state.settings.trayQuickAppIds ?? [];
  if (current.includes(appId)) return;
  if (current.length >= 6) {
    showToast("托盘快捷启动最多 6 个应用", "info");
    return;
  }
  patchSettings({ trayQuickAppIds: [...current, appId] });
  showToast(`已将「${app.name}」加入托盘快捷启动`, "success");
  refreshBootPickerRegion("tray");
}

function removeTrayQuickApp(appId: string): void {
  const current = state.settings.trayQuickAppIds ?? [];
  if (!current.includes(appId)) return;
  const app = state.apps.find((item) => item.id === appId);
  patchSettings({ trayQuickAppIds: current.filter((id) => id !== appId) });
  showToast(`已将「${app?.name ?? "应用"}」移出托盘快捷启动`, "info");
  refreshBootPickerRegion("tray");
}

/** 从应用右键 / 命令中心直达：打开启动设置并立即为这个应用录制快捷键。 */
function openAppHotkeySetup(app: AppEntry): void {
  state.hotkeyAppPick = app.id;
  state.hotkeyAppSearch = "";
  openSettings("boot");
  pendingBootSection = "boot-app-hotkeys";
  startHotkeyCapture({ kind: "app", appId: app.id });
}

async function hideToTray(): Promise<void> {
  if (!isTauri) {
    showToast("预览模式不会隐藏窗口；桌面版会隐藏到系统托盘", "info");
    return;
  }
  if (state.trayAvailable === false) {
    showToast("系统托盘不可用，当前无法隐藏窗口", "error");
    return;
  }
  closeSettings();
  try {
    await hideWindow();
    requestHiddenAutoInstall();
  } catch (error) {
    showToast(`隐藏窗口失败：${String(error)}`, "error");
  }
}

function requestQuitApp(): void {
  if (!state.quitPending) {
    state.quitPending = true;
    refreshActive();
    window.setTimeout(() => {
      if (state.quitPending) {
        state.quitPending = false;
        refreshActive();
      }
    }, 4000);
    return;
  }
  state.quitPending = false;
  if (!isTauri) {
    refreshActive();
    showToast("预览模式不会退出启点；桌面版会结束进程并移除托盘图标", "info");
    return;
  }
  void (async () => {
    try {
      await queueSaveAndWait();
    } catch {
      // 保存失败也允许退出
    }
    await api.quitApp();
  })().catch((error) => showToast(`退出失败：${String(error)}`, "error"));
}

function releaseCard(release: Release, current: boolean): string {
  const sections = release.sections
    .map(
      (section) => `<div class="release-section">
        <h4>${escapeHtml(section.title)}</h4>
        <ul class="release-list">${section.items
          .map((item) => `<li>${escapeHtml(item)}</li>`)
          .join("")}</ul>
      </div>`,
    )
    .join("");
  return `<article class="release-card${current ? " is-current" : ""}">
    <div class="release-head">
      <div class="release-title"><span class="release-version">v${escapeHtml(
        release.version,
      )}</span><span class="release-date">${escapeHtml(release.date)}</span></div>
      ${current ? '<span class="release-badge">当前版本</span>' : ""}
    </div>
    ${sections}
  </article>`;
}

function updateActionResult(): string {
  const progressMeta = updateProgressMetaText();
  const metaHtml = progressMeta
    ? `<div class="update-progress-meta">${escapeHtml(progressMeta)}</div>`
    : "";
  if (state.updateInstalling) {
    const percent = state.updateProgress;
    const installingLabel =
      percent !== null && percent < 100 ? "正在下载并安装更新…" : "正在安装更新…";
    return `<div class="update-progress" role="status" aria-live="polite">
        <div class="update-progress-head"><span>${installingLabel}</span><strong>${
          percent == null ? "准备中" : `${percent}%`
        }</strong></div>
        <div class="update-progress-track"><span style="width:${percent ?? 0}%"></span></div>
        ${metaHtml}
        <div class="update-sub">更新程序正在静默处理，完成后启点会自动重启。</div>
      </div>`;
  }
  if (state.updateDownloading) {
    const percent = state.updateProgress;
    return `<div class="update-progress" role="status" aria-live="polite">
        <div class="update-progress-head"><span>正在后台下载更新…</span><strong>${
          percent == null ? "准备中" : `${percent}%`
        }</strong></div>
        <div class="update-progress-track"><span style="width:${percent ?? 0}%"></span></div>
        ${metaHtml}
        <div class="update-sub">下载完全在后台进行，不影响当前使用；完成后会在隐藏到托盘、最小化或退出时自动静默安装。</div>
      </div>`;
  }
  if (state.updateInfo) {
    const info = state.updateInfo;
    const notes = info.notes.trim();
    const longNotes = notes.length > 160;
    const staged = state.updateStaged;
    return `<div class="update-found">
        <div class="setting-title">${staged ? "新版本已准备好" : "发现新版本"} v${escapeHtml(info.version)}</div>
        <div class="update-sub">当前 v${escapeHtml(info.currentVersion || APP_VERSION)}${
          info.date ? ` · ${escapeHtml(info.date)}` : ""
        }</div>
        ${
          staged
            ? `<div class="update-sub">已在后台下载并通过签名校验：窗口隐藏到托盘、最小化或退出启点时会自动静默安装；也可以立即安装（会立刻重启启点）。</div>`
            : state.settings.autoDownloadUpdates
              ? `<div class="update-sub">自动更新已开启：下载会在后台进行，赶时间可直接点击立即安装。</div>`
              : ""
        }
        ${
          notes
            ? `<details class="update-notes"${longNotes ? "" : " open"}><summary>更新说明</summary><div class="update-notes-body">${escapeHtml(
                notes,
              )}</div></details>`
            : ""
        }
        ${
          state.updateError
            ? `<div class="update-error">${escapeHtml(state.updateError)}${
                state.updateRetryAt
                  ? ` · 将于 ${escapeHtml(formatUpdateRetryTime(state.updateRetryAt))} 自动重试`
                  : ""
              }</div>`
            : ""
        }
        <div class="update-actions">
          <button class="primary-btn" data-settings-action="update-install" data-focus-key="update-install">${icon(
            "arrow-down",
          )}${
            staged
              ? "立即安装"
              : state.updateError
                ? "重试下载并安装"
                : "下载并安装"
          }</button>
        </div>
        <p class="update-manual">手动下载：<span>${RELEASE_ASSET_URL}</span><br />加速镜像：<span>${RELEASE_MIRROR_URL}</span><br />可复制到浏览器打开，适用于网络受限或自动更新失败时；请核对发布页校验值。</p>
      </div>`;
  }
  return `<div class="update-actions">
      <button class="ghost-btn" data-settings-action="update-check" data-focus-key="update-check"${
        state.updateChecking ? " disabled" : ""
      }>${
        state.updateChecking ? '<span class="inline-spinner"></span>' : icon("refresh")
      }${state.updateChecking ? "检查中…" : "检查更新"}</button>
      ${
        state.updateChecked
          ? `<span class="update-sub">已是最新版本（v${escapeHtml(APP_VERSION)}）${
              state.updateLastCheckedAt
                ? ` · 上次检查 ${new Intl.DateTimeFormat("zh-CN", {
                    hour: "2-digit",
                    minute: "2-digit",
                  }).format(state.updateLastCheckedAt)}`
                : ""
            }</span>`
          : ""
      }
    </div>
    ${
      state.updateError
        ? `<div class="update-error">${escapeHtml(state.updateError)}${
            state.updateRetryAt
              ? ` · 将于 ${escapeHtml(formatUpdateRetryTime(state.updateRetryAt))} 自动重试`
              : ""
          }</div>
          <p class="update-manual">手动下载：<span>${RELEASE_ASSET_URL}</span><br />加速镜像：<span>${RELEASE_MIRROR_URL}</span></p>`
        : ""
    }`;
}

function updatesPanel(): string {
  const current = RELEASES.find((release) => release.version === APP_VERSION) ?? RELEASES[0];
  const older = current
    ? RELEASES.filter((release) => release.version !== current.version)
    : [];
  return `<div class="settings-section">
      <h3 class="settings-section-title">当前版本</h3>
      <div class="update-hero">
        <div>
          <div class="update-version">v${escapeHtml(APP_VERSION)}</div>
          <div class="update-sub">构建于 ${escapeHtml(__APP_BUILD_DATE__)} · Windows x64</div>
        </div>
        <span class="update-status">${icon("shield")}${
          state.settings.autoDownloadUpdates ? "静默自动更新" : "启动时检查更新"
        }</span>
      </div>
      <div class="settings-card update-auto-card">
        <div class="setting-row">
          <div class="setting-copy">
            <div class="setting-title">静默自动更新</div>
            <div class="setting-desc">${
              state.settings.autoDownloadUpdates
                ? "已开启：每次启动检查到新版本后会在后台静默下载并校验签名；只有窗口隐藏到托盘、最小化或退出启点时才会静默安装并重启，不打断正在使用的你。"
                : "关闭时只提示有新版本，由你点击“下载并安装”；开启后无需确认，新版本会在后台下载并在不使用时自动静默安装。"
            }</div>
          </div>
          <div class="setting-control">
            <button class="switch" role="switch" aria-checked="${state.settings.autoDownloadUpdates}" aria-label="静默自动更新，当前${
              state.settings.autoDownloadUpdates ? "已开启" : "已关闭"
            }" data-settings-action="update-auto-download" data-focus-key="update-auto-download"></button>
          </div>
        </div>
      </div>
      <div class="update-note">${icon("info")}<span>启点每次启动会自动检查一次是否有新版本，只请求版本信息、不上传任何数据；自动更新在后台下载，只会在隐藏到托盘、最小化或退出时静默安装，不会在您使用期间强制重启。</span></div>
      ${updateActionResult()}
    </div>
    <div class="settings-section">
      <h3 class="settings-section-title">最新更新公告</h3>
      ${current ? releaseCard(current, true) : `<div class="settings-card"><div class="setting-row"><div class="setting-copy"><div class="setting-desc">暂无更新公告。</div></div></div></div>`}
    </div>
    ${
      older.length > 0
        ? `<div class="settings-section"><details class="release-history"><summary>历史版本 · ${older.length}</summary>${older
            .map((release) => releaseCard(release, false))
            .join("")}</details></div>`
        : ""
    }`;
}

function aboutPanel(): string {
  return `<div class="about-card">
      <div class="about-hero">
        <div class="about-logo">${icon("brand")}</div>
        <div><h3 class="about-name">启点</h3><div class="about-version">LaunchDeck · v${APP_VERSION} · 构建于 ${__APP_BUILD_DATE__}</div></div>
      </div>
      <p class="about-desc">把桌面快捷方式收进一个安静的分类启动台。启动快、占用小、空闲不耗电；所有扫描与启动记录只留在本机。</p>
      <div class="about-points">
        <span class="about-point">${icon("zap")}按需加载</span>
        <span class="about-point">${icon("hard-drive")}本地索引</span>
        <span class="about-point">${icon("cpu")}零后台轮询</span>
        <span class="about-point">${icon("shield")}无遥测</span>
      </div>
      <div class="shortcut-table">
        <div class="kbd-group"><kbd>Ctrl</kbd><kbd>K</kbd></div><span>命令中心（搜索应用、页面与操作）</span>
        <div class="kbd-group"><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>K</kbd></div><span>当前应用的快捷操作</span>
        <div class="kbd-group"><kbd>Ctrl</kbd><kbd>F</kbd></div><span>聚焦启动台搜索</span>
        <div class="kbd-group"><kbd>↑</kbd><kbd>↓</kbd></div><span>在搜索结果中选择</span>
        <div class="kbd-group"><kbd>Enter</kbd></div><span>启动选中的应用</span>
        <div class="kbd-group"><kbd>F1</kbd></div><span>打开 / 关闭应用预览</span>
        <div class="kbd-group"><kbd>Alt</kbd><kbd>1–9</kbd></div><span>启动顶部常用应用</span>
        <div class="kbd-group"><kbd>Ctrl</kbd><kbd>R</kbd></div><span>重新扫描</span>
        <div class="kbd-group"><kbd>Ctrl</kbd><kbd>,</kbd></div><span>打开设置</span>
        <div class="kbd-group"><kbd>Esc</kbd></div><span>关闭浮层 / 返回应用 / 清除搜索</span>
      </div>
    </div>
    <div class="setting-row" style="margin-top:12px;padding:12px 4px 0;border-top:1px solid var(--divider)">
      <div class="setting-copy"><div class="setting-title">技术栈</div><div class="setting-desc">Tauri 2 · Rust · Windows WebView2 · 无前端框架 · 无后台服务</div></div>
    </div>
    ${updatesPanel()}
    <div class="settings-section">
      <h3 class="settings-section-title">诊断</h3>
      <div class="settings-card">
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">导出诊断包</div><div class="setting-desc">在本机桌面生成脱敏的 txt：版本、系统信息与最近错误摘要。不上传任何内容，可自行检查后再附给开发者。</div></div>
          <div class="setting-control">
            <button class="ghost-btn" data-settings-action="diag-export"${
              state.diagExporting ? " disabled" : ""
            }>${
              state.diagExporting ? '<span class="inline-spinner"></span>' : icon("doc")
            }${state.diagExporting ? "导出中…" : "导出"}</button>
            ${
              state.diagPath
                ? `<button class="ghost-btn" data-settings-action="diag-open">${icon(
                    "folder",
                  )}打开所在文件夹</button>`
                : ""
            }
          </div>
        </div>
        ${
          state.diagPath
            ? `<div class="setting-row"><div class="setting-copy"><div class="setting-desc update-path">${escapeHtml(
                state.diagPath,
              )}</div></div></div>`
            : ""
        }
      </div>
    </div>
    <div class="settings-section">
      <h3 class="settings-section-title">赞赏</h3>
      <div class="settings-card about-reward">
        <img class="about-reward-img" src="${rewardQr}" alt="微信赞赏码" loading="lazy" />
        <div class="setting-copy">
          <div class="setting-title">请作者喝杯奶茶</div>
          <div class="setting-desc">微信扫一扫即可赞赏。完全自愿，不影响任何功能与后续更新。</div>
        </div>
      </div>
    </div>
    <div class="settings-section">
      <h3 class="settings-section-title">备份与恢复</h3>
      <p class="settings-section-desc">把外观、分类、固定、快捷键、内存与应用设置保存为桌面 JSON；不包含壁纸图片文件、应用缓存或任何账号信息。</p>
      <div class="settings-card">
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">导出设置备份</div><div class="setting-desc">在桌面生成 QiDian-Settings-日期.json，可用于重装或更换电脑后恢复。</div></div>
          <div class="setting-control">
            <button class="ghost-btn" data-settings-action="settings-backup-export"${
              state.settingsBackupBusy ? " disabled" : ""
            }>${
              state.settingsBackupBusy ? '<span class="inline-spinner"></span>' : icon("doc")
            }${state.settingsBackupBusy ? "导出中…" : "导出备份"}</button>
          </div>
        </div>
        ${
          state.settingsBackupPath
            ? `<div class="setting-row"><div class="setting-copy"><div class="setting-desc update-path">${escapeHtml(
                state.settingsBackupPath,
              )}</div></div><div class="setting-control"><button class="ghost-btn" data-settings-action="settings-backup-open-folder">${icon(
                "folder",
              )}打开所在文件夹</button><button class="ghost-btn" data-settings-action="settings-backup-copy" data-copy="${escapeHtml(
                state.settingsBackupPath,
              )}">${icon("doc")}复制路径</button></div></div>`
            : ""
        }
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">从备份恢复</div><div class="setting-desc">选择之前导出的设置备份 JSON；确认后会覆盖当前外观、分类与偏好设置，不会卸载应用。</div></div>
          <div class="setting-control">
            <input type="file" hidden accept=".json,application/json" data-settings-backup-file />
            <button class="ghost-btn" data-settings-action="settings-backup-import"${
              state.settingsImportBusy ? " disabled" : ""
            }>${icon("folder")}选择备份…</button>
          </div>
        </div>
      </div>
      ${settingsImportPreviewHtml()}
      ${
        state.settingsImportError
          ? `<div class="backup-error">${icon("info")}<span>${escapeHtml(state.settingsImportError)}</span></div>`
          : ""
      }
    </div>
    <div class="settings-section">
      <h3 class="settings-section-title">重置与数据</h3>
      <div class="settings-card">
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">数据目录</div><div class="setting-desc">设置、分类、图标缓存与壁纸都保存在本机；卸载时默认保留。</div></div>
          <div class="setting-control"><button class="ghost-btn" data-settings-action="open-data">打开目录</button></div>
        </div>
        <div class="setting-row">
          <div class="setting-copy"><div class="setting-title">恢复默认设置</div><div class="setting-desc">重置外观、分类、固定与启动记录；不会卸载任何应用。${
            state.resetPending ? "再次点击确认恢复默认设置。" : ""
          }</div></div>
          <div class="setting-control"><button class="ghost-btn${
            state.resetPending ? " is-danger" : ""
          }" data-settings-action="reset-settings">${
            state.resetPending ? "再次点击确认" : "恢复默认"
          }</button></div>
        </div>
      </div>
    </div>`;
}

function renderSettings(): void {
  if (!state.settingsOpen) {
    els.modalLayer.hidden = true;
    els.modalLayer.innerHTML = "";
    return;
  }
  const entering = !settingsAnimated;
  const previousBody = els.modalLayer.querySelector<HTMLElement>(".modal-body");
  const previousScroll = entering ? 0 : (previousBody?.scrollTop ?? 0);
  const activeElement = document.activeElement;
  const activeKey =
    activeElement instanceof HTMLElement && els.modalLayer.contains(activeElement)
      ? activeElement.dataset.focusKey
      : undefined;

  els.modalLayer.innerHTML = settingsHtml();
  els.modalLayer.hidden = false;
  observeIconHosts(els.modalLayer);
  settingsAnimated = true;
  const body = els.modalLayer.querySelector<HTMLElement>(".modal-body");
  if (body) body.scrollTop = previousScroll;
  if (pendingBootSection) {
    const section = els.modalLayer.querySelector<HTMLElement>(`#${pendingBootSection}`);
    if (section) {
      pendingBootSection = null;
      window.requestAnimationFrame(() => section.scrollIntoView({ block: "start" }));
    }
  }

  if (activeKey) {
    const target = els.modalLayer.querySelector<HTMLElement>(`[data-focus-key="${activeKey}"]`);
    target?.focus({ preventScroll: true });
  }
  if (state.editingCategoryId) {
    window.requestAnimationFrame(() => {
      const input = els.modalLayer.querySelector<HTMLInputElement>("[data-cat-rename-input]");
      if (input && document.activeElement !== input) {
        input.focus();
        input.select();
      }
    });
  }
}

function openSettings(tab?: SettingsTab): void {
  if (state.settingsOpen && !tab) {
    closeSettings();
    return;
  }
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  state.settingsOpen = true;
  state.previewOpen = false;
  closeCommandPalette();
  settingsAnimated = false;
  if (tab) state.settingsTab = tab;
  state.editingCategoryId = null;
  state.pendingCategoryDelete = null;
  state.newCategoryDraft = "";
  state.pendingGroupKill = null;
  state.pendingPidKill = null;
  state.perfPendingUninstall = false;
  state.perfPendingClean = null;
  state.quitPending = false;
  state.modulePendingUninstall = null;
  state.settingsImportPending = null;
  state.settingsImportError = null;
  state.resetPending = false;
  renderAll();
  prepareTab(state.settingsTab);
  if (!state.modulesLoaded) void loadModules();
  window.requestAnimationFrame(() => {
    const close = els.modalLayer.querySelector<HTMLElement>("[data-close-settings]");
    close?.focus({ preventScroll: true });
  });
}

function closeSettings(): void {
  if (!state.settingsOpen) return;
  state.settingsOpen = false;
  state.editingCategoryId = null;
  state.pendingCategoryDelete = null;
  state.pendingGroupKill = null;
  state.pendingPidKill = null;
  state.perfPendingUninstall = false;
  state.perfPendingClean = null;
  state.quitPending = false;
  state.modulePendingUninstall = null;
  state.lockedPrompt = null;
  state.lockedBusy = false;
  state.hotkeyCapture = null;
  state.hotkeyDraft = null;
  state.relocatePrompt = null;
  pendingBootSection = null;
  state.settingsImportPending = null;
  state.settingsImportError = null;
  state.resetPending = false;
  renderAll();
  queueSave();
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  else if (state.workspace === "launcher") els.search.focus({ preventScroll: true });
}

/* ── modal actions ────────────────────────────────────────────── */

async function onModalClick(event: MouseEvent): Promise<void> {
  const target = event.target as HTMLElement;
  if (target === els.modalLayer) {
    closeSettings();
    return;
  }
  if (target.classList.contains("shortcut-dialog-layer")) {
    state.relocatePrompt = null;
    refreshActive();
    return;
  }
  const actionEl = target.closest<HTMLElement>("[data-settings-action]");
  if (!actionEl) return;
  const action = actionEl.dataset.settingsAction;

  switch (action) {
    case "close":
      closeSettings();
      return;
    case "overview-refresh":
      void loadOverview(true);
      return;
    case "overview-command":
      openCommandCenter();
      return;
    case "overview-settings": {
      const tab = actionEl.dataset.value as SettingsTab | undefined;
      if (tab && SETTINGS_TABS.some((item) => item.id === tab)) openSettings(tab);
      return;
    }
    case "overview-recent":
      closeOverlaysForNavigation();
      state.activeNav = "recent";
      state.workspace = "launcher";
      state.resetScroll = true;
      renderAll();
      return;
    case "tab": {
      const tab = actionEl.dataset.value as SettingsTab | undefined;
      if (tab) {
        const previousTab = state.settingsTab;
        state.settingsTab = tab;
        state.editingCategoryId = null;
        state.pendingCategoryDelete = null;
        state.pendingGroupKill = null;
        state.pendingPidKill = null;
        state.perfPendingUninstall = false;
        state.perfPendingClean = null;
        state.quitPending = false;
        state.modulePendingUninstall = null;
        state.lockedPrompt = null;
        state.lockedBusy = false;
        state.hotkeyCapture = null;
        state.hotkeyDraft = null;
        state.relocatePrompt = null;
        state.resetPending = false;
        refreshActive();
        const body = els.modalLayer.querySelector<HTMLElement>(".modal-body");
        if (body) body.scrollTop = 0;
        if (tab !== previousTab) prepareTab(tab);
      }
      return;
    }
    case "plugins-refresh":
      void loadModules();
      return;
    case "module-install": {
      const id = actionEl.dataset.value as ModuleId | undefined;
      if (id) void installModule(id);
      return;
    }
    case "module-uninstall": {
      const id = actionEl.dataset.value as ModuleId | undefined;
      if (id) void uninstallModule(id);
      return;
    }
    case "module-update": {
      const id = actionEl.dataset.value as ModuleId | undefined;
      if (id) void updateModule(id);
      return;
    }
    case "module-reinstall": {
      const id = actionEl.dataset.value as ModuleId | undefined;
      if (id) void reinstallModule(id);
      return;
    }
    case "cleanup-section": {
      const value = actionEl.dataset.value as UiState["cleanupSection"] | undefined;
      if (
        value === "apps" ||
        value === "junk" ||
        value === "registry" ||
        value === "shortcuts" ||
        value === "history"
      ) {
        if (state.cleanupSection !== value) {
          state.cleanupSection = value;
          state.resetScroll = true;
          refreshActive();
        }
      }
      return;
    }
    case "cleanup-apps-refresh":
      void loadCleanupApps();
      return;
    case "cleanup-copy": {
      const text = actionEl.dataset.copy ?? "";
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        showToast("已复制到剪贴板", "success");
      } catch (error) {
        showToast(`复制失败：${String(error)}`, "error");
      }
      return;
    }
    case "cleanup-apps-measure":
      void measureCleanupApps();
      return;
    case "cleanup-apps-export":
      void exportCleanupApps();
      return;
    case "cleanup-app-filter": {
      const value = actionEl.dataset.value as UiState["cleanupAppFilter"] | undefined;
      if (
        value === "all" ||
        value === "uninstallable" ||
        value === "portable" ||
        value === "running" ||
        value === "current" ||
        value === "allUsers" ||
        value === "missing"
      ) {
        state.cleanupAppFilter = value;
        refreshActive();
      }
      return;
    }
    case "cleanup-app-detail": {
      const id = actionEl.dataset.id;
      if (id) void toggleCleanupAppDetail(id);
      return;
    }
    case "cleanup-app-detail-retry": {
      if (state.cleanupAppDetailId) void loadCleanupAppDetail(state.cleanupAppDetailId);
      return;
    }
    case "cleanup-uninstall-open": {
      const id = actionEl.dataset.id;
      if (id) openUninstallDialogById(id);
      return;
    }
    case "cleanup-refresh":
      void loadCleanupScan();
      return;
    case "cleanup-filter": {
      const value = actionEl.dataset.value as UiState["cleanupFilter"] | undefined;
      if (value === "all" || value === "suspect" || value === "large" || value === "ignored") {
        state.cleanupFilter = value;
        state.cleanupPendingDelete = false;
        refreshActive();
      }
      return;
    }
    case "cleanup-folder-sort": {
      const value = actionEl.dataset.value;
      if (value !== "size" && value !== "modified") return;
      if (state.cleanupFolderSort === value) return;
      state.cleanupFolderSort = value;
      refreshActive();
      return;
    }
    case "cleanup-ignore": {
      const path = actionEl.dataset.path;
      const ignored = actionEl.dataset.ignored === "true";
      if (path) void setCleanupCandidateIgnored(path, ignored);
      return;
    }
    case "cleanup-app-sort": {
      const value = actionEl.dataset.value;
      if (
        value !== "name" &&
        value !== "size" &&
        value !== "date" &&
        value !== "publisher"
      ) {
        return;
      }
      if (state.cleanupAppSort === value) return;
      state.cleanupAppSort = value;
      refreshActive();
      return;
    }
    case "cleanup-registry-scan":
      void loadCleanupRegistry();
      return;
    case "cleanup-registry-toggle": {
      const id = actionEl.dataset.id;
      if (id) toggleCleanupRegistry(id);
      return;
    }
    case "cleanup-registry-select-all":
      toggleCleanupRegistrySelectAll();
      return;
    case "cleanup-registry-delete":
      requestCleanupRegistryDelete();
      return;
    case "cleanup-history-refresh":
      void loadCleanupHistory();
      return;
    case "cleanup-history-clear":
      void clearCleanupHistory();
      return;
    case "shortcut-scan":
      void loadBrokenShortcuts();
      return;
    case "shortcut-toggle": {
      const path = actionEl.dataset.path;
      if (path) toggleBrokenShortcut(path);
      return;
    }
    case "shortcut-select-all":
      toggleBrokenSelectAll();
      return;
    case "shortcut-delete":
      void deleteSelectedBrokenShortcuts();
      return;
    case "shortcut-relocate-open": {
      const path = actionEl.dataset.path;
      if (!path) return;
      state.relocatePrompt = {
        path,
        name: actionEl.dataset.name ?? "快捷方式",
        target: actionEl.dataset.target ?? "",
      };
      refreshActive();
      window.requestAnimationFrame(() => {
        els.contentBody.querySelector<HTMLInputElement>("[data-relocate-input]")?.focus({
          preventScroll: true,
        });
      });
      return;
    }
    case "shortcut-relocate-cancel":
      state.relocatePrompt = null;
      refreshActive();
      return;
    case "shortcut-relocate-save":
      void saveRelocatedShortcut();
      return;
    case "cleanup-recycle-toggle": {
      const cleanupRecycleBin = !state.settings.cleanupRecycleBin;
      patchSettings({ cleanupRecycleBin });
      showToast(
        cleanupRecycleBin
          ? "删除的文件夹会移入回收站，可恢复"
          : "删除将永久生效，不进入回收站",
        "info",
      );
      return;
    }
    case "cleanup-toggle": {
      const id = actionEl.dataset.id;
      if (id) toggleCleanupCandidate(id);
      return;
    }
    case "cleanup-select-all":
      toggleCleanupSelectAll();
      return;
    case "cleanup-open": {
      const path = actionEl.dataset.path;
      if (path) void openCleanupFolder(path);
      return;
    }
    case "cleanup-delete":
      requestCleanupDelete();
      return;
    case "boot-refresh":
      void loadBootState();
      return;
    case "autostart-toggle":
      void toggleAutostart();
      return;
    case "boot-hotkey-edit":
      startHotkeyCapture({ kind: "toggle" });
      return;
    case "boot-hotkey-cancel":
      cancelHotkeyCapture();
      return;
    case "boot-hotkey-restore-all":
      void restoreDefaultHotkeys();
      return;
    case "boot-double-ctrl":
      void toggleDoubleCtrl();
      return;
    case "boot-hotkey-pause-fullscreen":
      void toggleHotkeyPauseFullscreen();
      return;
    case "boot-hotkey-pause-add-pick":
      if (state.hotkeyPausePick) void addHotkeyPauseApp(state.hotkeyPausePick);
      return;
    case "boot-hotkey-pause-add-input":
      void addHotkeyPauseApp(state.hotkeyPauseInput);
      return;
    case "boot-hotkey-pause-remove": {
      const exe = actionEl.dataset.value;
      if (exe) void removeHotkeyPauseApp(exe);
      return;
    }
    case "boot-hotkey-app-select": {
      const appId = actionEl.dataset.id;
      if (!appId) return;
      state.hotkeyAppPick = appId;
      refreshActive();
      return;
    }
    case "boot-hotkey-app-add": {
      const appId = state.hotkeyAppPick;
      if (!appId) {
        showToast("请先搜索并选择要绑定快捷键的应用", "info");
        return;
      }
      if (!state.apps.some((app) => app.id === appId)) {
        state.hotkeyAppPick = "";
        showToast("该应用已不在列表中，请重新选择", "error");
        refreshActive();
        return;
      }
      startHotkeyCapture({ kind: "app", appId });
      return;
    }
    case "boot-tray-app-add": {
      const appId = actionEl.dataset.id;
      if (appId) addTrayQuickApp(appId);
      return;
    }
    case "boot-tray-app-remove": {
      const appId = actionEl.dataset.id;
      if (appId) removeTrayQuickApp(appId);
      return;
    }
    case "boot-hotkey-app-edit": {
      const appId = actionEl.dataset.id;
      if (appId) startHotkeyCapture({ kind: "app", appId });
      return;
    }
    case "boot-hotkey-app-delete": {
      const appId = actionEl.dataset.id;
      if (appId) void deleteAppHotkey(appId);
      return;
    }
    case "boot-close-toggle":
      toggleCloseToTray();
      return;
    case "boot-tray-quick":
      toggleTrayQuickApps();
      return;
    case "boot-hide":
      void hideToTray();
      return;
    case "boot-quit":
      requestQuitApp();
      return;
    case "memory-refresh":
      void loadMemoryStatus(true).then(() => showToast("内存状态已刷新", "success"));
      return;
    case "memory-preset": {
      const preset = MEMORY_PRESETS.find((item) => item.id === actionEl.dataset.value);
      if (preset) {
        patchMemory({
          memoryLowPercent: preset.low,
          memoryRecoverPercent: preset.recover,
          memoryTrimWorkingSet: preset.trim,
        });
      }
      return;
    }
    case "memory-mode": {
      const mode = actionEl.dataset.value as MemoryMode | undefined;
      if (mode) patchMemory({ memoryMode: mode });
      return;
    }
    case "memory-low": {
      const value = Number(actionEl.dataset.value);
      if (Number.isFinite(value)) patchMemory({ memoryLowPercent: value });
      return;
    }
    case "memory-recover": {
      const value = Number(actionEl.dataset.value);
      if (Number.isFinite(value)) patchMemory({ memoryRecoverPercent: value });
      return;
    }
    case "memory-interval": {
      const value = Number(actionEl.dataset.value);
      if (Number.isFinite(value)) patchMemory({ memoryIntervalSec: value });
      return;
    }
    case "memory-level": {
      const level = actionEl.dataset.value as MemoryLevel | undefined;
      if (level) patchMemory({ memoryLevel: level });
      return;
    }
    case "memory-trim-toggle":
      patchMemory({ memoryTrimWorkingSet: !state.settings.memoryTrimWorkingSet });
      return;
    case "memory-scope": {
      const scope = actionEl.dataset.value as MemoryTrimScope | undefined;
      if (scope === "self" || scope === "system") {
        patchMemory({ memoryTrimScope: scope });
        showToast(
          scope === "system"
            ? "已允许释放全部应用的空闲工作集；电池与全屏时仍退回仅启点"
            : "释放范围已改为仅启点",
          "info",
        );
      }
      return;
    }
    case "memory-idle-toggle":
      patchMemory({ memoryIdleTrim: !state.settings.memoryIdleTrim });
      return;
    case "memory-scheduled": {
      const value = Number(actionEl.dataset.value);
      if ([0, 30, 60, 120, 240].includes(value)) {
        patchMemory({ memoryScheduledTrimMin: value });
        showToast(
          value > 0 ? `已开启定时释放：每 ${value >= 60 ? `${value / 60} 小时` : `${value} 分钟`}一次` : "已关闭定时释放",
          "info",
        );
      }
      return;
    }
    case "memory-pick":
      toggleMemoryPick(actionEl.dataset.value ?? "");
      return;
    case "memory-pick-clear":
      state.memoryCandidatePicks = new Set();
      refreshActive();
      return;
    case "memory-trim-selected":
      void trimMemorySelected();
      return;
    case "memory-group-toggle": {
      const key = actionEl.dataset.value ?? "";
      state.memoryExpandedGroup = state.memoryExpandedGroup === key ? null : key;
      refreshActive();
      return;
    }
    case "memory-pid-trim": {
      const pid = Number(actionEl.dataset.value);
      const groupKey = actionEl.dataset.group ?? "";
      const group = state.memoryTop?.find((item) => item.key === groupKey);
      if (group && Number.isFinite(pid)) void trimMemoryPid(group, pid);
      return;
    }
    case "memory-icons-toggle":
      patchMemory({ memoryDropIcons: !state.settings.memoryDropIcons });
      return;
    case "memory-fullscreen-toggle":
      patchMemory({ memoryPauseFullscreen: !state.settings.memoryPauseFullscreen });
      return;
    case "memory-smart-toggle":
      patchMemory({ memorySmartThresholds: !state.settings.memorySmartThresholds });
      return;
    case "memory-power-toggle":
      patchMemory({ memoryPowerAware: !state.settings.memoryPowerAware });
      return;
    case "memory-adaptive-toggle":
      patchMemory({ memoryAdaptiveInterval: !state.settings.memoryAdaptiveInterval });
      return;
    case "memory-depth": {
      const depth = actionEl.dataset.value as MemoryTrimDepth | undefined;
      if (depth === "gentle" || depth === "balanced" || depth === "deep") {
        patchMemory({ memoryTrimDepth: depth });
        showToast(`释放力度已改为${memoryDepthLabel(depth)}`, "info");
      }
      return;
    }
    case "memory-predictive-toggle":
      patchMemory({ memoryPredictive: !state.settings.memoryPredictive });
      return;
    case "memory-skip-key":
      toggleSkipKey(actionEl.dataset.value ?? "");
      return;
    case "memory-recommend":
      recommendMemory();
      return;
    case "memory-apply":
      void applyMemoryNow();
      return;
    case "memory-trim":
      void trimMemoryNow();
      return;
    case "memory-app-trim": {
      const key = actionEl.dataset.value;
      const group = state.memoryTop?.find((item) => item.key === key);
      if (group) void trimMemoryApp(group);
      return;
    }
    case "memory-skip": {
      const key = actionEl.dataset.value ?? "";
      const group = state.memoryTop?.find((item) => item.key === key);
      if (group) toggleSkipApp(group);
      return;
    }
    case "memory-skip-remove":
      removeSkipKey(actionEl.dataset.value ?? "");
      return;
    case "memory-skip-add":
      toggleSkipKey(actionEl.dataset.value ?? "");
      return;
    case "memory-purge":
      void purgeMemorySystem();
      return;
    case "perf-install":
      void installPerformance();
      return;
    case "opt-install":
      void installModule("optimize");
      return;
    case "opt-refresh":
      state.perfPendingClean = null;
      state.perfOptimizePending = null;
      state.optPower = null;
      state.optHibernate = null;
      state.optHibernateError = null;
      state.optHibernateConfirm = false;
      state.optDns = null;
      state.optDnsError = null;
      state.optDiag = null;
      state.optDnsBench = null;
      state.optDnsBenchError = null;
      state.optPresets = null;
      clearOptimizeConfirm();
      void loadPerformanceOptimize();
      void loadOptimizePresets();
      void loadOptimizeSessions(true);
      void loadOptimizePower();
      void loadOptimizeHibernate();
      void loadOptimizeNetwork();
      return;
    case "perf-copy-report":
      void copyPerformanceReport();
      return;
    case "perf-refresh":
      state.perfPendingUninstall = false;
      state.perfPendingClean = null;
      state.perfOptimizePending = null;
      clearOptimizeConfirm();
      void loadPerformanceStatus(true);
      return;
    case "perf-compare-dismiss":
      state.perfPrevious = null;
      state.perfPreviousAt = null;
      refreshActive();
      return;
    case "perf-uninstall":
      requestPerformanceUninstall();
      return;
    case "perf-temp-days": {
      const days = Number(actionEl.dataset.value ?? "7");
      setPerformanceDays(days);
      return;
    }
    case "perf-temp-scan":
      void scanPerformanceTemp();
      return;
    case "perf-disk-scan":
      void loadDiskUsage(true);
      return;
    case "perf-disk-reveal": {
      const path = actionEl.dataset.path;
      if (path) void revealDiskPath(path);
      return;
    }
    case "perf-disk-enter": {
      const path = actionEl.dataset.path;
      if (path) void loadDiskUsage(true, path);
      return;
    }
    case "perf-disk-up": {
      const current = state.diskUsage?.currentPath;
      const parent = current ? diskParentPath(current) : null;
      if (parent) void loadDiskUsage(true, parent);
      return;
    }
    case "perf-toggle-category": {
      const id = actionEl.dataset.category;
      if (id) togglePerformanceCategory(id);
      return;
    }
    case "perf-temp-select-all": {
      const scan = state.perfTempScan;
      if (!scan || state.perfTempBusy) return;
      state.perfTempSelected = new Set(
        scan.categories
          .filter((category) => category.accessible && category.bytes > 0)
          .map((category) => category.id),
      );
      refreshActive();
      return;
    }
    case "perf-temp-select-none":
      if (state.perfTempBusy) return;
      state.perfTempSelected = new Set();
      refreshActive();
      return;
    case "perf-clean-selected":
      requestPerformanceClean("selected");
      return;
    case "perf-clean-safe":
      requestPerformanceClean("safe");
      return;
    case "perf-power": {
      const guid = actionEl.dataset.guid;
      if (guid) void setPerformancePower(guid);
      return;
    }
    case "perf-hibernate-refresh":
      void loadOptimizeHibernate(true);
      return;
    case "perf-hibernate-toggle":
      void requestToggleHibernate();
      return;
    case "perf-dns":
      void flushPerformanceDns();
      return;
    case "perf-dns-preset": {
      const preset = actionEl.dataset.value;
      if (preset) setDnsPreset(preset);
      return;
    }
    case "perf-dns-apply":
      void applyOptimizeDns();
      return;
    case "perf-dns-restore":
      void restoreOptimizeDns();
      return;
    case "perf-dns-diag":
      void runNetworkDiagnose();
      return;
    case "perf-dns-bench":
      void runDnsBenchmark();
      return;
    case "perf-opt-category": {
      const category = actionEl.dataset.value;
      if (category) setOptimizeCategory(category);
      return;
    }
    case "perf-opt-risk": {
      const risk = actionEl.dataset.value;
      if (risk) setOptimizeRisk(risk);
      return;
    }
    case "perf-opt-impact": {
      const id = actionEl.dataset.id;
      if (id) toggleOptimizeImpact(id);
      return;
    }
    case "perf-opt-outcome-toggle":
      state.perfOptOutcomeExpanded = !state.perfOptOutcomeExpanded;
      refreshActive();
      return;
    case "opt-preset": {
      const id = actionEl.dataset.value;
      if (id) requestOptimizePreset(id);
      return;
    }
    case "opt-preset-cancel":
      cancelOptimizePreset();
      return;
    case "opt-preset-skip":
      skipRestorePointAndApply();
      return;
    case "opt-preset-restore-point":
      void createRestorePointAndContinue();
      return;
    case "opt-preset-enable-protection":
      void enableRestoreProtectionAndContinue();
      return;
    case "opt-sessions-toggle":
      state.optSessionsOpen = !state.optSessionsOpen;
      if (state.optSessionsOpen) void loadOptimizeSessions();
      refreshActive();
      return;
    case "opt-session-undo": {
      const id = actionEl.dataset.id;
      if (id) void requestUndoSession(id);
      return;
    }
    case "perf-opt-summary-dismiss":
      state.perfOptimizeSummary = null;
      refreshActive();
      return;
    case "perf-opt-toggle": {
      const id = actionEl.dataset.id;
      if (id) toggleOptimizeItem(id);
      return;
    }
    case "perf-opt-select-safe":
      selectSafeOptimizeItems();
      return;
    case "perf-opt-smart":
      requestSmartOptimize();
      return;
    case "perf-opt-apply":
      requestOptimize("apply");
      return;
    case "perf-opt-restore-all":
      requestOptimize("restoreAll");
      return;
    case "perf-opt-restore": {
      const id = actionEl.dataset.id;
      if (id) void restoreSingleOptimizeItem(id);
      return;
    }
    case "perf-opt-refresh":
      void loadPerformanceOptimize();
      return;
    case "background-section": {
      const section = actionEl.dataset.value;
      if (section === "startup" || section === "processes") {
        state.backgroundSection = section;
        state.pendingGroupKill = null;
        state.pendingPidKill = null;
        refreshActive();
        if (section === "startup") loadStartup();
        else loadProcesses();
      }
      return;
    }
    case "background-refresh": {
      state.pendingGroupKill = null;
      state.pendingPidKill = null;
      if (state.backgroundSection === "startup") void loadStartup(true);
      else void loadProcesses();
      return;
    }
    case "startup-toggle": {
      const id = actionEl.dataset.id;
      const item = state.startupItems.find((entry) => entry.id === id);
      if (item) void toggleStartup(item);
      return;
    }
    case "startup-close-suggest":
      void closeSuggestedStartup();
      return;
    case "startup-sort": {
      const mode = actionEl.dataset.value;
      if (mode) setStartupSort(mode);
      return;
    }
    case "startup-filter": {
      const value = actionEl.dataset.value;
      if (
        value === "all" ||
        value === "suggest" ||
        value === "keep" ||
        value === "disabled" ||
        value === "readonly"
      ) {
        state.startupFilter = value;
        refreshActive();
      }
      return;
    }
    case "process-filter": {
      const value = actionEl.dataset.value;
      if (value === "all" || value === "safe" || value === "caution" || value === "system") {
        state.processFilter = value;
        refreshActive();
      }
      return;
    }
    case "process-sort": {
      const value = actionEl.dataset.value;
      if (
        value === "cpu" ||
        value === "risk" ||
        value === "memory" ||
        value === "name" ||
        value === "count"
      ) {
        state.processSort = value;
        refreshActive();
      }
      return;
    }
    case "toggle-process-group": {
      const key = actionEl.dataset.group;
      if (!key) return;
      if (state.expandedGroups.has(key)) state.expandedGroups.delete(key);
      else state.expandedGroups.add(key);
      state.pendingPidKill = null;
      refreshActive();
      return;
    }
    case "kill-group": {
      const key = actionEl.dataset.group;
      if (key) void terminateGroup(key);
      return;
    }
    case "kill-process": {
      const pid = Number(actionEl.dataset.pid ?? "0");
      if (pid > 0) void terminateProcess(pid);
      return;
    }
    case "theme": {
      const theme = actionEl.dataset.value as ThemeId;
      if (theme !== state.settings.theme) {
        const next = THEME_OPTIONS.find((item) => item.id === theme);
        patchSettings({ theme });
        showToast(`已切换到 ${next?.name ?? theme}`, "info");
      }
      return;
    }
    case "mode": {
      const mode = actionEl.dataset.value as ColorMode;
      patchSettings({ colorMode: mode });
      return;
    }
    case "density": {
      const density = actionEl.dataset.value as Density;
      patchSettings({ density });
      return;
    }
    case "corners": {
      const corners = actionEl.dataset.value as CornerStyle;
      if (corners === "soft" || corners === "sharp" || corners === "round") {
        patchSettings({ corners });
      }
      return;
    }
    case "blur": {
      const blur = actionEl.dataset.value as BlurLevel;
      if (blur === "off" || blur === "standard" || blur === "strong") {
        patchSettings({ blur });
      }
      return;
    }
    case "refresh": {
      const hours = Number(actionEl.dataset.value ?? "12");
      const safeHours = REFRESH_OPTIONS.some((option) => option.value === hours) ? hours : 12;
      patchSettings({ autoRefreshHours: safeHours });
      showToast(
        safeHours === 0
          ? "已关闭自动刷新，仍可随时手动扫描"
          : `已设置为每 ${safeHours === 168 ? "7 天" : `${safeHours} 小时`}检查一次索引`,
        "info",
      );
      return;
    }
    case "accent": {
      const accent = actionEl.dataset.value as AccentChoice;
      patchSettings({ accent });
      return;
    }
    case "preset": {
      const preset = THEME_PRESETS.find((item) => item.id === actionEl.dataset.value);
      if (!preset) return;
      patchSettings({ themePreset: preset.id, accent: preset.accent });
      showToast(`已应用「${preset.name}」主题`, "info");
      return;
    }
    case "wallpaper": {
      const wallpaper = actionEl.dataset.value as WallpaperId;
      if (wallpaper === "custom") {
        const library = state.settings.wallpaperLibrary ?? [];
        const active = state.settings.wallpaperAsset;
        if (!active && !state.settings.wallpaperImage) {
          if (library.length === 0) {
            els.modalLayer.querySelector<HTMLInputElement>("[data-wallpaper-file]")?.click();
            return;
          }
          const latest = library[library.length - 1];
          patchSettings({ wallpaper: "custom", wallpaperAsset: latest.id });
          void syncWallpaperData();
          return;
        }
        patchSettings({ wallpaper: "custom" });
        void syncWallpaperData();
        return;
      }
      patchSettings({ wallpaper });
      return;
    }
    case "wallpaper-upload":
      els.modalLayer.querySelector<HTMLInputElement>("[data-wallpaper-file]")?.click();
      return;
    case "wallpaper-asset": {
      const id = actionEl.dataset.id;
      if (!id) return;
      patchSettings({ wallpaper: "custom", wallpaperAsset: id, wallpaperImage: "" });
      void syncWallpaperData();
      return;
    }
    case "wallpaper-asset-delete": {
      const id = actionEl.dataset.id;
      if (!id) return;
      const library = (state.settings.wallpaperLibrary ?? []).filter((asset) => asset.id !== id);
      const wasActive = state.settings.wallpaperAsset === id;
      const nextThumbs = { ...state.wallpaperThumbs };
      delete nextThumbs[id];
      state.wallpaperThumbs = nextThumbs;
      const settingsPatch: Partial<Settings> = { wallpaperLibrary: library };
      if (wasActive) {
        settingsPatch.wallpaperAsset = "";
        settingsPatch.wallpaper = "none";
        state.wallpaperData = "";
        if (wallpaperFull?.id === id) wallpaperFull = null;
      }
      patchSettings(settingsPatch);
      applyAppearance();
      refreshActive();
      void api.deleteWallpaper(id).catch(() => undefined);
      showToast("已从壁纸库删除", "info");
      return;
    }
    case "wallpaper-fit": {
      const fit = actionEl.dataset.value as WallpaperFit;
      if (fit === "cover" || fit === "contain" || fit === "tile" || fit === "stretch") {
        patchSettings({ wallpaperFit: fit });
      }
      return;
    }
    case "custom-theme-save":
      saveCustomTheme();
      return;
    case "custom-theme-apply": {
      const id = actionEl.dataset.id;
      if (id) applyCustomTheme(id);
      return;
    }
    case "custom-theme-delete": {
      const id = actionEl.dataset.id;
      if (!id) return;
      const next = (state.settings.customThemes ?? []).filter((item) => item.id !== id);
      patchSettings({ customThemes: next });
      refreshActive();
      showToast("已删除该主题", "info");
      return;
    }
    case "toggle": {
      const key = actionEl.dataset.key;
      if (key === "lowPower") {
        patchSettings({ lowPower: !state.settings.lowPower });
      } else if (key === "scanUwp") {
        patchSettings({ scanUwp: !state.settings.scanUwp });
        void saveChain.then(() => runScan(true, true));
      } else if (key === "includeSystemApps") {
        patchSettings({ includeSystemApps: !state.settings.includeSystemApps });
        void saveChain.then(() => runScan(true, true));
      } else if (key === "scanInstallDirs") {
        patchSettings({ scanInstallDirs: !state.settings.scanInstallDirs });
        void saveChain.then(() => runScan(true, true));
      }
      return;
    }
    case "category-up":
    case "category-down": {
      const id = actionEl.dataset.categoryId;
      if (!id) return;
      const index = state.settings.categories.findIndex((category) => category.id === id);
      const targetIndex = action === "category-up" ? index - 1 : index + 1;
      if (index < 0 || targetIndex < 0 || targetIndex >= state.settings.categories.length) return;
      const categories = [...state.settings.categories];
      [categories[index], categories[targetIndex]] = [categories[targetIndex], categories[index]];
      patchSettings({ categories });
      return;
    }
    case "category-rename": {
      const id = actionEl.dataset.categoryId;
      const category = id ? categoryById(id) : undefined;
      if (!category) return;
      state.editingCategoryId = category.id;
      state.renameDraft = category.name;
      state.pendingCategoryDelete = null;
      refreshActive();
      window.requestAnimationFrame(() => {
        const input = els.modalLayer.querySelector<HTMLInputElement>("[data-cat-rename-input]");
        input?.focus();
        input?.select();
      });
      return;
    }
    case "category-rename-save": {
      commitCategoryRename();
      return;
    }
    case "category-rename-cancel": {
      state.editingCategoryId = null;
      state.renameDraft = "";
      refreshActive();
      return;
    }
    case "category-delete": {
      const id = actionEl.dataset.categoryId;
      if (!id) return;
      const category = categoryById(id);
      if (!category || category.builtin !== false) return;
      if (state.pendingCategoryDelete !== id) {
        state.pendingCategoryDelete = id;
        refreshActive();
        return;
      }
      const categories = state.settings.categories.filter((item) => item.id !== id);
      const overrides = { ...state.settings.overrides };
      for (const [appId, categoryId] of Object.entries(overrides)) {
        if (categoryId === id) delete overrides[appId];
      }
      patchSettings({ categories, overrides });
      state.pendingCategoryDelete = null;
      showToast(`已删除分类「${category.name}」，相关应用回到自动分类`, "info");
      return;
    }
    case "category-add": {
      addCategory();
      return;
    }
    case "categories-reset": {
      const builtinIds = new Set(DEFAULT_CATEGORIES.map((category) => category.id));
      const overrides = Object.fromEntries(
        Object.entries(state.settings.overrides).filter(([, categoryId]) => builtinIds.has(categoryId)),
      );
      patchSettings({
        categories: DEFAULT_CATEGORIES.map((category) => ({ ...category })),
        overrides,
      });
      state.pendingCategoryDelete = null;
      state.editingCategoryId = null;
      showToast("已恢复默认分类", "info");
      return;
    }
    case "rescan": {
      void runScan(true);
      return;
    }
    case "clear-cache": {
      try {
        await api.clearCache();
        iconCache.clear();
        iconRequested.clear();
        iconQueue.length = 0;
        showToast("图标缓存已清除，滚动时会按需重新提取", "success");
        scheduleRender();
      } catch (error) {
        showToast(`清除缓存失败：${String(error)}`, "error");
      }
      return;
    }
    case "update-check": {
      void checkForUpdates();
      return;
    }
    case "update-install": {
      void startUpdateInstall();
      return;
    }
    case "update-auto-download": {
      const next = !state.settings.autoDownloadUpdates;
      patchSettings({ autoDownloadUpdates: next });
      resetUpdateRetry();
      showToast(
        next
          ? "已开启静默自动更新：新版本会后台下载，隐藏到托盘或退出时自动安装"
          : "已关闭自动更新，发现新版本时只提示",
        "info",
      );
      if (next && state.updateInfo && !state.updateInstalling && !state.updateDownloading) {
        if (state.updateStaged) void maybeInstallStagedUpdate();
        else void startBackgroundUpdate(state.updateInfo);
      } else if (next && !state.updateInfo && !state.updateChecked && !state.updateChecking) {
        void autoCheckForUpdates();
      } else if (!next) {
        if (state.updateStaged) {
          state.updateStaged = false;
          void api.clearStagedUpdate().catch(() => undefined);
        }
        state.updateError = null;
        refreshUpdateUi();
      }
      return;
    }
    case "settings-backup-export":
      void exportSettingsBackup();
      return;
    case "settings-backup-open-folder":
      if (state.settingsBackupPath) void openDiagnosticsFolder(state.settingsBackupPath);
      return;
    case "settings-backup-copy": {
      const text = actionEl.dataset.copy ?? "";
      if (!text) return;
      void copyText(text).then((ok) =>
        showToast(ok ? "已复制备份路径" : "复制失败，请手动选择路径", ok ? "success" : "error"),
      );
      return;
    }
    case "settings-backup-import": {
      els.modalLayer.querySelector<HTMLInputElement>("[data-settings-backup-file]")?.click();
      return;
    }
    case "settings-import-cancel":
      state.settingsImportPending = null;
      state.settingsImportError = null;
      refreshActive();
      return;
    case "settings-import-confirm":
      void confirmSettingsImport();
      return;
    case "diag-export": {
      void exportDiagnosticsBundle();
      return;
    }
    case "diag-open": {
      if (state.diagPath) void openDiagnosticsFolder(state.diagPath);
      return;
    }
    case "locked-cancel": {
      state.lockedPrompt = null;
      state.lockedBusy = false;
      refreshActive();
      return;
    }
    case "locked-kill": {
      void retryLockedProcesses();
      return;
    }
    case "open-data": {
      try {
        await api.openDataDir();
      } catch (error) {
        showToast(`无法打开数据目录：${String(error)}`, "error");
      }
      return;
    }
    case "restore-hidden": {
      const id = actionEl.dataset.appId;
      if (!id) return;
      patchSettings({ hidden: state.settings.hidden.filter((hiddenId) => hiddenId !== id) });
      const app = appMap().get(id);
      showToast(`已恢复${app ? `「${app.name}」` : "应用"}`, "success");
      return;
    }
    case "reset-settings": {
      if (!state.resetPending) {
        state.resetPending = true;
        refreshActive();
        window.setTimeout(() => {
          if (state.resetPending) {
            state.resetPending = false;
            if (state.settingsOpen) refreshActive();
          }
        }, 4000);
        return;
      }
      state.resetPending = false;
      try {
        await saveChain;
        const settings = await api.resetSettings();
        state.settings = settings;
        state.activeNav = "all";
        state.settingsTab = "appearance";
        state.overviewLoaded = false;
        state.wallpaperThumbs = {};
        state.wallpaperData = "";
        wallpaperFull = null;
        applyAppearance();
        void syncWallpaperData();
        showToast("已恢复默认设置", "info");
        renderAll();
      } catch (error) {
        showToast(`恢复默认设置失败：${String(error)}`, "error");
      }
      return;
    }
  }
}

function addCategory(): void {
  const input = els.modalLayer.querySelector<HTMLInputElement>("[data-new-category-input]");
  const name = (input?.value ?? state.newCategoryDraft).trim();
  if (!name) {
    showToast("请输入分类名称", "error");
    input?.focus();
    return;
  }
  if (name.length > 16) {
    showToast("分类名称最多 16 个字符", "error");
    return;
  }
  if (state.settings.categories.length >= 20) {
    showToast("分类数量已达上限（20 个）", "error");
    return;
  }
  if (state.settings.categories.some((category) => category.name.toLowerCase() === name.toLowerCase())) {
    showToast("已存在同名分类", "error");
    return;
  }
  const category: Category = {
    id: `custom-${Date.now().toString(36)}`,
    name,
    builtin: false,
  };
  state.newCategoryDraft = "";
  patchSettings({ categories: [...state.settings.categories, category] });
  showToast(`已添加分类「${name}」`, "success");
  window.requestAnimationFrame(() => {
    els.modalLayer.querySelector<HTMLInputElement>("[data-new-category-input]")?.focus();
  });
}

function commitCategoryRename(): void {
  const id = state.editingCategoryId;
  if (!id) return;
  const category = categoryById(id);
  if (!category) return;
  const input = els.modalLayer.querySelector<HTMLInputElement>("[data-cat-rename-input]");
  const name = (input?.value ?? state.renameDraft).trim();
  if (!name) {
    showToast("分类名称不能为空", "error");
    input?.focus();
    return;
  }
  if (name.length > 16) {
    showToast("分类名称最多 16 个字符", "error");
    return;
  }
  if (
    state.settings.categories.some(
      (item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    showToast("已存在同名分类", "error");
    return;
  }
  const categories = state.settings.categories.map((item) =>
    item.id === id ? { ...item, name } : item,
  );
  state.editingCategoryId = null;
  state.renameDraft = "";
  patchSettings({ categories });
  showToast(`已重命名为「${name}」`, "success");
}

function saveCustomTheme(): void {
  const settings = state.settings;
  const fallback = `我的主题 ${(settings.customThemes?.length ?? 0) + 1}`;
  const name = (state.customThemeName.trim() || fallback).slice(0, 16);
  const theme: CustomTheme = {
    id: `ct-${Date.now().toString(36)}`,
    name,
    theme: settings.theme,
    preset: settings.themePreset,
    accent: settings.accent,
    customAccent: settings.customAccent,
    wallpaper: settings.wallpaper,
    // 壁纸像素由后端文件保存，方案里只记录引用与调节参数。
    wallpaperImage: "",
    wallpaperAsset: settings.wallpaperAsset,
    wallpaperFit: settings.wallpaperFit,
    wallpaperX: settings.wallpaperX,
    wallpaperY: settings.wallpaperY,
    wallpaperZoom: settings.wallpaperZoom,
    wallpaperOpacity: settings.wallpaperOpacity,
    wallpaperBlur: settings.wallpaperBlur,
    wallpaperDim: settings.wallpaperDim,
    corners: settings.corners,
    blur: settings.blur,
    colorMode: settings.colorMode,
    density: settings.density,
    palette: { ...settings.customPalette },
  };
  const next = [...(settings.customThemes ?? []), theme].slice(-12);
  state.customThemeName = "";
  patchSettings({ customThemes: next });
  refreshActive();
  showToast(`已保存主题「${name}」`, "success");
}

function applyCustomTheme(id: string): void {
  const current = state.settings;
  const theme = (current.customThemes ?? []).find((item) => item.id === id);
  if (!theme) return;
  const library = current.wallpaperLibrary ?? [];
  const assetExists = library.some((asset) => asset.id === theme.wallpaperAsset);
  const wallpaperAsset = assetExists ? theme.wallpaperAsset : "";
  const wallpaperImage = theme.wallpaperImage || current.wallpaperImage;
  const wallpaper =
    theme.wallpaper === "custom" && !wallpaperAsset && !wallpaperImage
      ? "none"
      : theme.wallpaper;
  patchSettings({
    theme: theme.theme,
    themePreset: theme.preset,
    accent: theme.accent,
    customAccent: theme.customAccent,
    customPalette: { ...theme.palette },
    wallpaper,
    wallpaperImage,
    wallpaperAsset,
    wallpaperFit: theme.wallpaperFit,
    wallpaperX: theme.wallpaperX,
    wallpaperY: theme.wallpaperY,
    wallpaperZoom: theme.wallpaperZoom,
    wallpaperOpacity: theme.wallpaperOpacity,
    wallpaperBlur: theme.wallpaperBlur,
    wallpaperDim: theme.wallpaperDim,
    corners: theme.corners,
    blur: theme.blur,
    colorMode: theme.colorMode,
    density: theme.density,
  });
  void syncWallpaperData();
  refreshActive();
  showToast(`已应用主题「${theme.name}」`, "info");
}

/** 压缩到最长边 2560 × 1600，并按体积自动降质，最终以 JPEG data URL 返回。 */
async function compressWallpaper(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2560 / bitmap.width, 1600 / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建画布");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  let quality = 0.86;
  let dataUrl = canvas.toDataURL("image/jpeg", quality);
  while (dataUrl.length > WALLPAPER_MAX_CHARS && quality > 0.42) {
    quality -= 0.08;
    dataUrl = canvas.toDataURL("image/jpeg", quality);
  }
  if (dataUrl.length > WALLPAPER_MAX_CHARS) throw new Error("图片压缩后仍超出大小限制");
  return dataUrl;
}

/** 支持一次上传多张：逐张压缩、写入后端，最后激活最后一张。 */
async function importWallpapers(files: File[]): Promise<void> {
  const images = files.filter((file) => file.type.startsWith("image/"));
  if (images.length === 0) {
    showToast("请选择图片文件", "error");
    return;
  }
  let library = [...(state.settings.wallpaperLibrary ?? [])];
  const thumbs = { ...state.wallpaperThumbs };
  let activeId = "";
  let activeData = "";
  let added = 0;
  for (const file of images) {
    try {
      const dataUrl = await compressWallpaper(file);
      const id = `wp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const bytes = await api.saveWallpaper(id, dataUrl);
      const name = (file.name.replace(/\.[^.]+$/, "").trim() || "本地壁纸").slice(0, 24);
      library.push({ id, name, addedAt: Date.now(), bytes });
      thumbs[id] = await makeWallpaperThumb(dataUrl);
      activeId = id;
      activeData = dataUrl;
      added += 1;
    } catch (error) {
      showToast(`「${file.name}」处理失败：${String(error)}`, "error");
    }
  }
  if (!activeId) return;
  const overflow = Math.max(0, library.length - 12);
  const evicted = library.slice(0, overflow);
  library = library.slice(-12);
  for (const asset of evicted) {
    delete thumbs[asset.id];
    if (wallpaperFull?.id === asset.id) wallpaperFull = null;
    void api.deleteWallpaper(asset.id).catch(() => undefined);
  }
  state.wallpaperThumbs = thumbs;
  state.wallpaperData = activeData;
  wallpaperFull = { id: activeId, data: activeData };
  patchSettings({
    wallpaperLibrary: library,
    wallpaper: "custom",
    wallpaperAsset: activeId,
    wallpaperImage: "",
  });
  applyAppearance();
  refreshActive();
  showToast(added > 1 ? `已添加 ${added} 张壁纸` : "壁纸已添加", "success");
}

function onModalInput(event: Event): void {
  const target = event.target as HTMLInputElement;
  if (target.matches("[data-hotkey-app-search]")) {
    state.hotkeyAppSearch = target.value;
    refreshBootPickerRegion("hotkey");
    return;
  }
  if (target.matches("[data-tray-quick-search]")) {
    state.trayQuickSearch = target.value;
    refreshBootPickerRegion("tray");
    return;
  }
  if (target.matches("[data-memory-skip-search]")) {
    state.memorySkipQuery = target.value;
    refreshMemorySkipRegion();
    return;
  }
  if (target.matches("[data-hotkey-pause-input]")) {
    state.hotkeyPauseInput = target.value;
  } else if (target.matches("[data-new-category-input]")) {
    state.newCategoryDraft = target.value;
  } else if (target.matches("[data-cat-rename-input]")) {
    state.renameDraft = target.value;
  } else if (target.matches("[data-custom-theme-name]")) {
    state.customThemeName = target.value;
  } else if (target.matches("[data-custom-accent]")) {
    if (!HEX_COLOR.test(target.value)) return;
    state.settings = { ...state.settings, accent: "custom", customAccent: target.value };
    applyAppearance();
    els.modalLayer.querySelectorAll(".swatch.is-selected").forEach((swatch) => {
      swatch.classList.remove("is-selected");
      swatch.setAttribute("aria-pressed", "false");
    });
    target.closest(".accent-picker")?.classList.add("is-selected");
  } else if (target.matches("[data-palette-color]")) {
    const key = target.dataset.paletteColor as PaletteColorKey | undefined;
    if (!key || !HEX_COLOR.test(target.value)) return;
    state.settings = {
      ...state.settings,
      theme: "custom",
      customPalette: { ...state.settings.customPalette, [key]: target.value },
    };
    applyAppearance();
  } else if (target.matches("[data-palette-range]")) {
    const key = target.dataset.paletteRange as PaletteRangeKey | undefined;
    if (key !== "radius" && key !== "panelOpacity" && key !== "blur" && key !== "iconSize") {
      return;
    }
    const limits =
      key === "radius"
        ? { min: 0, max: 30, unit: "px" }
        : key === "panelOpacity"
          ? { min: 30, max: 100, unit: "%" }
          : key === "blur"
            ? { min: 0, max: 48, unit: "px" }
            : { min: 28, max: 64, unit: "px" };
    const value = clampNumber(Number(target.value), limits.min, limits.max);
    state.settings = {
      ...state.settings,
      theme: "custom",
      customPalette: { ...state.settings.customPalette, [key]: value },
    };
    applyAppearance();
    const label = els.modalLayer.querySelector<HTMLElement>(`[data-palette-value="${key}"]`);
    if (label) label.textContent = `${value}${limits.unit}`;
  } else if (target.matches("[data-wallpaper-range]")) {
    const key = target.dataset.wallpaperRange as WallpaperSliderKey | undefined;
    if (key !== "opacity" && key !== "blur" && key !== "dim" && key !== "x" && key !== "y" && key !== "zoom") {
      return;
    }
    const limits =
      key === "opacity"
        ? { min: 20, max: 100, unit: "%" }
        : key === "blur"
          ? { min: 0, max: 40, unit: "px" }
          : key === "dim"
            ? { min: 0, max: 70, unit: "%" }
            : key === "zoom"
              ? { min: 100, max: 200, unit: "%" }
              : { min: 0, max: 100, unit: "%" };
    const value = clampNumber(Number(target.value), limits.min, limits.max);
    const next: Settings = { ...state.settings };
    if (key === "opacity") next.wallpaperOpacity = value;
    else if (key === "blur") next.wallpaperBlur = value;
    else if (key === "dim") next.wallpaperDim = value;
    else if (key === "x") next.wallpaperX = value;
    else if (key === "y") next.wallpaperY = value;
    else next.wallpaperZoom = value;
    state.settings = next;
    applyAppearance();
    const label = els.modalLayer.querySelector<HTMLElement>(`[data-wallpaper-value="${key}"]`);
    if (label) label.textContent = `${value}${limits.unit}`;
  }
}

function onModalKeydown(event: KeyboardEvent): void {
  // 录制快捷键时由全局 keydown 统一处理，避免 Esc 直接关闭设置。
  if (state.hotkeyCapture) return;
  const target = event.target as HTMLElement;
  if (target.matches("[data-hotkey-app-search]") && event.key === "Enter") {
    event.preventDefault();
    event.stopPropagation();
    const { apps } = pickerApps(
      state.hotkeyAppSearch,
      new Set(Object.keys(state.settings.appHotkeys)),
    );
    if (apps[0]) {
      state.hotkeyAppPick = apps[0].id;
      refreshActive();
    }
    return;
  }
  if (target.matches("[data-tray-quick-search]") && event.key === "Enter") {
    event.preventDefault();
    event.stopPropagation();
    const picked = state.settings.trayQuickAppIds ?? [];
    if (picked.length >= 6) {
      showToast("托盘快捷启动最多 6 个应用", "info");
      return;
    }
    const { apps } = pickerApps(state.trayQuickSearch, new Set(picked));
    if (apps[0]) addTrayQuickApp(apps[0].id);
    return;
  }
  if (target.matches("[data-cat-rename-input]")) {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      commitCategoryRename();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      state.editingCategoryId = null;
      state.renameDraft = "";
      refreshActive();
      return;
    }
  }
  if (target.matches("[data-new-category-input]") && event.key === "Enter") {
    event.preventDefault();
    event.stopPropagation();
    addCategory();
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeSettings();
    return;
  }
  if (event.key === "Tab") {
    const modal = els.modalLayer.querySelector<HTMLElement>(".modal");
    if (!modal) return;
    const focusable = [
      ...modal.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((element) => element.offsetParent !== null);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}

/* ── context menu ─────────────────────────────────────────────── */

function openContextMenu(app: AppEntry, x: number, y: number): void {
  state.menu = { appId: app.id, x, y, mode: "main" };
  renderMenu();
}

function renderMenu(): void {
  const menu = state.menu;
  if (!menu) {
    els.menuLayer.hidden = true;
    els.menuLayer.innerHTML = "";
    return;
  }
  const app = appMap().get(menu.appId);
  if (!app) {
    closeMenu();
    return;
  }
  const pinned = state.settings.pinned.includes(app.id);
  const inTrayQuick = (state.settings.trayQuickAppIds ?? []).includes(app.id);
  const canReveal = app.source !== "uwp";
  let contents = "";

  if (menu.mode === "main") {
    contents = `<div class="menu-heading">${escapeHtml(app.name)}</div>
      <button class="menu-item" data-menu-action="launch"${app.launchable ? "" : " disabled"}>${icon(
        "arrow-up-right",
      )}启动应用</button>
      <button class="menu-item" data-menu-action="admin"${app.launchable ? "" : " disabled"}>${icon(
        "shield",
      )}以管理员身份运行</button>
      <button class="menu-item" data-menu-action="hotkey">${icon("zap")}设置启动快捷键…</button>
      <button class="menu-item" data-menu-action="tray-quick">${icon("pin")}${
        inTrayQuick ? "移出托盘快捷启动" : "加入托盘快捷启动"
      }</button>
      <button class="menu-item" data-menu-action="inspect">${icon("info")}应用详情</button>
      <button class="menu-item" data-menu-action="reveal"${canReveal ? "" : " disabled"}>${icon(
        "folder",
      )}打开文件位置</button>
      <div class="menu-sep"></div>
      <button class="menu-item" data-menu-action="pin">${icon("pin")}${
        pinned ? "取消固定" : "固定到常用"
      }</button>
      <button class="menu-item" data-menu-action="move">${icon("layers")}移动到分类<span class="menu-chevron">${icon(
        "chevron-right",
      )}</span></button>
      <div class="menu-sep"></div>
      <button class="menu-item is-danger" data-menu-action="hide">${icon("eye-off")}隐藏此应用</button>`;
  } else {
    const override = state.settings.overrides[app.id];
    contents = `<div class="menu-heading"><button class="menu-back" data-menu-action="back" aria-label="返回">${icon(
      "chevron-left",
    )}</button>移动到分类</div>
      <button class="menu-item" data-menu-action="auto"${override ? "" : " disabled"}>${icon(
        "sparkle",
      )}恢复自动分类${override ? "" : `<span class="menu-chevron">${icon("check")}</span>`}</button>
      <div class="menu-sep"></div>
      ${state.settings.categories
        .map((item) => {
          const color = categoryColor(item.id, state.settings.categories);
          const selected = effectiveCategory(app) === item.id;
          return `<button class="menu-item" data-menu-cat="${escapeHtml(item.id)}">
            <span class="menu-cat-dot" style="--cat-color:${color}"></span>${escapeHtml(item.name)}
            ${selected ? `<span class="menu-chevron">${icon("check")}</span>` : ""}
          </button>`;
        })
        .join("")}`;
  }

  els.menuLayer.innerHTML = `<div class="context-menu" role="menu">${contents}</div>`;
  els.menuLayer.hidden = false;

  const menuEl = els.menuLayer.querySelector<HTMLElement>(".context-menu");
  if (menuEl) {
    const rect = menuEl.getBoundingClientRect();
    const padding = 10;
    const left = Math.max(padding, Math.min(menu.x, window.innerWidth - rect.width - padding));
    const top = Math.max(padding, Math.min(menu.y, window.innerHeight - rect.height - padding));
    menuEl.style.left = `${left}px`;
    menuEl.style.top = `${top}px`;
  }
}

function closeMenu(): void {
  state.menu = null;
  els.menuLayer.hidden = true;
  els.menuLayer.innerHTML = "";
}

async function onMenuClick(event: MouseEvent): Promise<void> {
  const target = event.target as HTMLElement;
  if (target === els.menuLayer) {
    closeMenu();
    return;
  }
  const moveEl = target.closest<HTMLElement>("[data-menu-cat]");
  if (moveEl) {
    const categoryId = moveEl.dataset.menuCat;
    const menu = state.menu;
    const app = menu ? appMap().get(menu.appId) : undefined;
    if (categoryId && app) {
      const category = categoryById(categoryId);
      patchSettings({
        overrides: { ...state.settings.overrides, [app.id]: categoryId },
      });
      showToast(`已移动到「${category?.name ?? "分类"}」`, "success");
    }
    closeMenu();
    return;
  }

  const actionEl = target.closest<HTMLElement>("[data-menu-action]");
  if (!actionEl) return;
  const action = actionEl.dataset.menuAction;
  const menu = state.menu;
  const app = menu ? appMap().get(menu.appId) : undefined;
  if (!app) {
    closeMenu();
    return;
  }

  if (action === "back") {
    if (menu) menu.mode = "main";
    renderMenu();
    return;
  }
  if (action === "move") {
    if (menu) menu.mode = "move";
    renderMenu();
    return;
  }
  if (action === "auto") {
    const overrides = { ...state.settings.overrides };
    delete overrides[app.id];
    patchSettings({ overrides });
    showToast("已恢复自动分类", "success");
    closeMenu();
    return;
  }
  if (action === "launch") {
    closeMenu();
    await launchApp(app);
    return;
  }
  if (action === "admin") {
    closeMenu();
    await launchAppAsAdmin(app);
    return;
  }
  if (action === "hotkey") {
    closeMenu();
    openAppHotkeySetup(app);
    return;
  }
  if (action === "tray-quick") {
    closeMenu();
    toggleTrayQuickApp(app.id);
    return;
  }
  if (action === "inspect") {
    closeMenu();
    state.inspectorId = app.id;
    state.selectedId = app.id;
    state.previewOpen = false;
    renderPreviewPanel();
    scheduleRender();
    return;
  }
  if (action === "reveal") {
    closeMenu();
    try {
      await api.reveal(app.id);
  } catch (error) {
      showToast(`无法打开文件位置：${String(error)}`, "error");
    }
    return;
  }
  if (action === "pin") {
    closeMenu();
    togglePinned(app);
    return;
  }
  if (action === "hide") {
    closeMenu();
    hideApp(app);
  }
}

/* ── app actions ──────────────────────────────────────────────── */

let lastAppPruneAt = 0;

async function pruneMissingApps(force = false): Promise<void> {
  const now = Date.now();
  if (!force && !(await windowActive())) return;
  if (!force && now - lastAppPruneAt < 15_000) return;
  lastAppPruneAt = now;
  try {
    const apps = await api.pruneApps();
    const currentIds = new Set(apps.map((app) => app.id));
    const removed = state.apps.filter((app) => !currentIds.has(app.id));
    if (removed.length === 0) return;
    const removedIds = new Set(removed.map((app) => app.id));
    removedIds.forEach((id) => {
      iconCache.delete(id);
      iconRequested.delete(id);
    });
    state.apps = apps;
    state.settings.pinned = state.settings.pinned.filter((id) => !removedIds.has(id));
    state.settings.recent = state.settings.recent.filter((entry) => !removedIds.has(entry.id));
    state.settings.hidden = state.settings.hidden.filter((id) => !removedIds.has(id));
    state.resetScroll = true;
    queueSave();
    renderAll();
    showToast(`已从列表移除 ${removed.length} 个不存在的应用`, "info");
  } catch {
    // 清理失败时保留现有列表，不影响使用
  }
}

async function launchApp(app: AppEntry, sourceEl?: HTMLElement): Promise<void> {
  if (!app.launchable) {
    showToast(`「${app.name}」没有可用的启动目标`, "error");
    return;
  }
  sourceEl?.classList.add("is-launching");
  window.setTimeout(() => sourceEl?.classList.remove("is-launching"), 480);
  try {
    const result: LaunchResult = await api.launch(app.id);
    if (!result.ok) {
      showToast(result.error ? `启动失败：${result.error}` : "启动失败", "error", {
        label: "重新扫描",
        onClick: () => void runScan(true),
      });
      void pruneMissingApps(true);
      return;
    }
    // 本地同步累加启动次数，让「常用优先」在下次渲染时立刻反映最新排序。
    recordLaunch(app);
    showToast(`已启动 ${app.name}`, "success");
  } catch (error) {
    showToast(`启动失败：${String(error)}`, "error", {
      label: "重新扫描",
      onClick: () => void runScan(true),
    });
  }
}

function togglePinned(app: AppEntry): void {
  const pinned = [...state.settings.pinned];
  const index = pinned.indexOf(app.id);
  if (index >= 0) {
    pinned.splice(index, 1);
    patchSettings({ pinned });
    showToast(`已从常用中移除 ${app.name}`, "info");
    return;
  }
  if (pinned.length >= 9) {
    showToast("常用栏最多固定 9 个应用", "error");
    return;
  }
  pinned.push(app.id);
  patchSettings({ pinned });
  showToast(`已固定 ${app.name}，可用 Alt + ${pinned.length} 启动`, "success");
}

function hideApp(app: AppEntry): void {
  if (state.settings.hidden.includes(app.id)) return;
  patchSettings({
    hidden: [...state.settings.hidden, app.id],
    pinned: state.settings.pinned.filter((id) => id !== app.id),
  });
  if (state.inspectorId === app.id) state.inspectorId = null;
  showToast(`已隐藏 ${app.name}，可在「设置 > 扫描」中恢复`, "info");
}

function setCategory(app: AppEntry, categoryId: string): void {
  const category = categoryById(categoryId);
  if (!category) return;
  if (effectiveCategory(app) === categoryId && state.settings.overrides[app.id] === categoryId) return;
  patchSettings({
    overrides: { ...state.settings.overrides, [app.id]: categoryId },
  });
  showToast(`已把 ${app.name} 移动到「${category.name}」`, "success");
}

function setNav(nav: NavKey): void {
  state.workspace = "launcher";
  state.activeNav = nav;
  state.query = "";
  els.search.value = "";
  state.cursorIndex = 0;
  state.selectedId = null;
  state.resetScroll = true;
  els.searchWrap.classList.remove("has-query");
  els.searchClear.hidden = true;
  renderAll();
}

function clearSearch(focus = true): void {
  state.query = "";
  state.cursorIndex = 0;
  state.selectedId = null;
  els.search.value = "";
  els.searchWrap.classList.remove("has-query");
  els.searchClear.hidden = true;
  state.resetScroll = true;
  if (focus) els.search.focus({ preventScroll: true });
  scheduleRender("query");
}

function updateSearch(value: string): void {
  if (value.trim()) void ensurePinyin();
  const previousIds = state.lastResults.map((app) => app.id);
  const previousTokens = searchTokens();
  state.query = value;
  state.cursorIndex = 0;
  state.selectedId = null;
  state.resetScroll = true;
  els.searchWrap.classList.toggle("has-query", value.length > 0);
  els.searchClear.hidden = value.length === 0;
  state.lastResults = searchResults();
  resultsQuery = value;

  // 结果的应用 id 序列（含顺序）和高亮 token 都没变时，只同步光标高亮，不整块重绘。
  // 典型场景：输入后又删回同一个词。高亮 token 也参与比较，避免结果相同但
  // <mark> 位置该变时留下旧高亮。千条以内的 includes 是微秒级，无需额外缓存。
  const tokens = searchTokens();
  const unchanged =
    tokens.length === previousTokens.length &&
    tokens.every((token, index) => token === previousTokens[index]) &&
    state.lastResults.length === previousIds.length &&
    state.lastResults.every((app, index) => app.id === previousIds[index]);
  if (unchanged) {
    // 保留「输入即回到顶部」的语义，并清掉标记，避免后续无关重绘再跳一次。
    els.content.scrollTop = 0;
    state.resetScroll = false;
    syncSelectionDom();
    if (state.previewOpen) renderPreviewPanel();
    return;
  }

  scheduleRender("query");
}

function moveSearchCursor(delta: number): void {
  const tokens = searchTokens();
  const results = state.lastResults.length > 0 ? state.lastResults : searchResults(tokens);
  if (results.length === 0) return;
  state.cursorIndex = (state.cursorIndex + delta + results.length) % results.length;
  const current = results[state.cursorIndex];
  state.selectedId = current?.id ?? null;
  syncSelectionDom();
  const target = current ? findAppNode(current.id) : null;
  target?.scrollIntoView({ block: "nearest" });
  if (state.previewOpen) renderPreviewPanel();
}

/* ── toasts ───────────────────────────────────────────────────── */

function showToast(
  message: string,
  type: "success" | "error" | "info" = "info",
  action?: { label: string; onClick: () => void },
): void {
  while (els.toastStack.childElementCount >= 3) {
    els.toastStack.firstElementChild?.remove();
  }
  const toast = document.createElement("div");
  toast.className = `toast${type === "error" ? " is-error" : ""}`;
  toast.setAttribute("role", "status");
  toast.innerHTML = `<span class="toast-icon">${icon(
    type === "success" ? "check" : "info",
  )}</span><span class="toast-copy">${escapeHtml(message)}</span>`;
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "toast-action";
    button.textContent = action.label;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      action.onClick();
      toast.classList.add("is-leaving");
      window.setTimeout(() => toast.remove(), 220);
    });
    toast.appendChild(button);
  }
  els.toastStack.appendChild(toast);
  window.setTimeout(() => {
    toast.classList.add("is-leaving");
    window.setTimeout(() => toast.remove(), 220);
  }, action ? 6500 : 2800);
}

/* ── events ───────────────────────────────────────────────────── */

els.search.addEventListener("input", () => updateSearch(els.search.value));

els.search.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    if (!state.query.trim()) return;
    event.preventDefault();
    moveSearchCursor(event.key === "ArrowDown" ? 1 : -1);
    return;
  }
  if (event.key === "Enter") {
    if (!state.query.trim()) return;
    event.preventDefault();
    const results = state.lastResults.length > 0 ? state.lastResults : searchResults();
    const app = results[state.cursorIndex];
    if (app) void launchApp(app);
    return;
  }
  if (event.key === "Escape" && els.search.value.length > 0) {
    event.preventDefault();
    event.stopPropagation();
    clearSearch();
  }
});

els.searchClear.addEventListener("click", () => clearSearch());

document.getElementById("btn-scan")?.addEventListener("click", () => void runScan(true));

document.getElementById("btn-settings")?.addEventListener("click", () => openSettings());

document.getElementById("btn-add-category")?.addEventListener("click", () => openSettings("categories"));

document.getElementById("btn-theme-quick")?.addEventListener("click", () => {
  const index = THEME_OPTIONS.findIndex((item) => item.id === state.settings.theme);
  const next = THEME_OPTIONS[(index + 1) % THEME_OPTIONS.length] ?? THEME_OPTIONS[0];
  patchSettings({ theme: next.id });
  showToast(`已切换到 ${next.name}`, "info");
});

els.btnSort.addEventListener("click", () => {
  cycleSort();
  saveUiPrefs();
});

const viewScrollPositions: Partial<Record<ViewMode, number>> = {};

els.btnView.addEventListener("click", () => {
  const current = els.content.scrollTop;
  viewScrollPositions[state.view] = current;
  state.view = state.view === "grid" ? "list" : "grid";
  saveUiPrefs();
  state.resetScroll = false;
  const target = viewScrollPositions[state.view] ?? current;
  renderAll();
  window.requestAnimationFrame(() => {
    els.content.scrollTop = target;
  });
});

document.getElementById("btn-min")?.addEventListener("click", () => {
  void minimizeWindow();
});

els.btnMax.addEventListener("click", () => void handleMaximize());

document.getElementById("btn-close")?.addEventListener("click", () => {
  if (isTauri) {
    void closeWithSave();
  } else {
    showToast("预览模式不会关闭窗口；桌面版关闭后会隐藏到系统托盘", "info");
  }
});

async function closeWithSave(): Promise<void> {
  try {
    await queueSaveAndWait();
  } catch {
    // 即使保存失败也允许关闭
  }
  await closeWindow();
}

async function queueSaveAndWait(): Promise<void> {
  queueSave();
  await saveChain;
}

async function handleMaximize(): Promise<void> {
  try {
    const maximized = await toggleMaximizeWindow();
    applyMaximized(maximized);
  } catch {
    showToast("无法切换窗口大小", "error");
  }
}

function applyMaximized(maximized: boolean): void {
  els.app.dataset.maximized = String(maximized);
  const use = els.btnMax.querySelector("use");
  use?.setAttribute("href", maximized ? "#i-restore" : "#i-maximize");
  els.btnMax.title = maximized ? "向下还原" : "最大化";
  els.btnMax.setAttribute("aria-label", maximized ? "向下还原" : "最大化");
}

function renderWindowControlsState(): void {
  const maximized = els.app.dataset.maximized === "true";
  const use = els.btnMax.querySelector("use");
  use?.setAttribute("href", maximized ? "#i-restore" : "#i-maximize");
}

watchMaximize((maximized) => applyMaximized(maximized));

els.app.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  if (els.modalLayer.contains(target) || els.menuLayer.contains(target)) return;

  const emptyAction = target.closest<HTMLElement>("[data-empty-action]");
  if (emptyAction) {
    const action = emptyAction.dataset.emptyAction as EmptyAction | undefined;
    if (action === "scan") void runScan(true);
    else if (action === "retry-boot") void boot();
    else if (action === "clear-search") clearSearch();
    else if (action === "all") setNav("all");
    else if (action === "settings") openSettings();
    else if (action === "settings-scan") openSettings("apps");
    else if (action === "settings-categories") openSettings("categories");
    return;
  }

  const surface = target.closest<HTMLElement>("[data-surface]");
  if (surface) {
    const id = surface.dataset.surface as WorkspaceTab | undefined;
    if (id) setWorkspace(id);
    return;
  }

  const inspect = target.closest<HTMLElement>("[data-inspect]");
  if (inspect) {
    const id = inspect.dataset.inspect;
    if (id) {
      state.inspectorId = id;
      state.selectedId = id;
      state.previewOpen = false;
      renderPreviewPanel();
      renderInspector();
    }
    return;
  }

  const quick = target.closest<HTMLElement>("[data-quick-id]");
  if (quick) {
    const app = appMap().get(quick.dataset.quickId ?? "");
    if (app) void launchApp(app, quick);
    return;
  }

  const railItem = target.closest<HTMLElement>("[data-nav]");
  if (railItem) {
    const nav = railItem.dataset.nav;
    if (nav) setNav(nav);
    return;
  }

  const sectionCat = target.closest<HTMLElement>("[data-section-cat]");
  if (sectionCat) {
    const id = sectionCat.dataset.sectionCat;
    if (id) setNav(id);
    return;
  }

  const tile = target.closest<HTMLElement>("[data-app-id]");
  if (tile) {
    const app = appMap().get(tile.dataset.appId ?? "");
    if (app) void launchApp(app, tile);
    return;
  }

  const inspectorAction = target.closest<HTMLElement>("[data-inspector-action]");
  if (inspectorAction) {
    const action = inspectorAction.dataset.inspectorAction;
    const app = state.inspectorId ? appMap().get(state.inspectorId) : undefined;
    if (action === "close") {
      state.inspectorId = null;
      renderInspector();
      return;
    }
    if (!app) return;
    if (action === "launch") void launchApp(app);
    else if (action === "reveal") {
      void api.reveal(app.id).catch((error) => showToast(`无法打开文件位置：${String(error)}`, "error"));
    } else if (action === "pin") {
      togglePinned(app);
    } else if (action === "hide") {
      hideApp(app);
      renderInspector();
    } else if (action === "category") {
      const rect = inspectorAction.getBoundingClientRect();
      openContextMenu(app, rect.left, rect.bottom + 6);
      if (state.menu) state.menu.mode = "move";
      renderMenu();
    }
  }
});

els.app.addEventListener("contextmenu", (event) => {
  const target = event.target as HTMLElement;
  if (target.closest("input, textarea, [contenteditable='true'], .is-mono")) {
    return;
  }
  event.preventDefault();
  if (els.modalLayer.contains(target)) return;

  let app: AppEntry | undefined;
  const entity = target.closest<HTMLElement>("[data-app-id]");
  const quick = target.closest<HTMLElement>("[data-quick-id]");
  if (entity) {
    app = appMap().get(entity.dataset.appId ?? "");
  } else if (quick) {
    app = appMap().get(quick.dataset.quickId ?? "");
  } else if (els.inspector.contains(target) && state.inspectorId) {
    app = appMap().get(state.inspectorId);
  }

  if (!app) {
    closeMenu();
    return;
  }
  openContextMenu(app, event.clientX, event.clientY);
});

els.modalLayer.addEventListener("click", (event) => void onModalClick(event));
// 全局卸载面板：自己的动作走卸载流程；占用进程确认框复用设置弹层的处理分支。
overlayLayer.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  const uninstallEl = target.closest<HTMLElement>("[data-uninstall-action]");
  if (uninstallEl) {
    handleUninstallAction(uninstallEl.dataset.uninstallAction);
    return;
  }
  if (target.closest("[data-settings-action]")) void onModalClick(event);
});
els.modalLayer.addEventListener("change", (event) => {
  const target = event.target as HTMLElement;
  const backupInput = target.closest<HTMLInputElement>("[data-settings-backup-file]");
  if (backupInput) {
    const file = backupInput.files?.[0];
    backupInput.value = "";
    if (file) void loadSettingsBackupFile(file);
    return;
  }
  const fileInput = target.closest<HTMLInputElement>("[data-wallpaper-file]");
  if (fileInput) {
    const files = Array.from(fileInput.files ?? []);
    fileInput.value = "";
    if (files.length > 0) void importWallpapers(files);
    return;
  }
  if (target.matches("[data-palette-range]") || target.matches("[data-palette-color]")) {
    queueSave();
    refreshActive();
    return;
  }
  if (target.matches("[data-wallpaper-range]") || target.matches("[data-custom-accent]")) {
    queueSave();
    return;
  }
  const pausePick = target.closest<HTMLSelectElement>("[data-hotkey-pause-pick]");
  if (pausePick) {
    state.hotkeyPausePick = pausePick.value;
    refreshActive();
  }
});
els.contentBody.addEventListener("click", (event) => {
  void onModalClick(event);
});
els.contentBody.addEventListener("input", (event) => {
  const target = event.target as HTMLElement;
  const relocate = target.closest<HTMLInputElement>("[data-relocate-input]");
  if (relocate) {
    if (state.relocatePrompt) state.relocatePrompt.target = relocate.value;
    return;
  }
  const input = target.closest<HTMLInputElement>("[data-app-search]");
  if (input) {
    state.cleanupAppQuery = input.value;
    refreshCleanupAppList();
    return;
  }
  const folderSearch = target.closest<HTMLInputElement>("[data-cleanup-folder-search]");
  if (folderSearch) {
    state.cleanupFolderQuery = folderSearch.value;
    refreshCleanupFolderList();
    return;
  }
  const registrySearch = target.closest<HTMLInputElement>("[data-cleanup-registry-search]");
  if (registrySearch) {
    state.cleanupRegistryQuery = registrySearch.value;
    state.cleanupRegistrySelected = new Set<string>();
    state.cleanupRegistryPending = false;
    refreshCleanupRegistryList();
    return;
  }
  const brokenSearch = target.closest<HTMLInputElement>("[data-broken-search]");
  if (brokenSearch) {
    state.brokenQuery = brokenSearch.value;
    state.brokenSelected = new Set<string>();
    refreshBrokenShortcutList();
    return;
  }
  const optSearch = target.closest<HTMLInputElement>("[data-opt-search]");
  if (optSearch) {
    state.perfOptQuery = optSearch.value;
    refreshOptimizeListRegion();
    return;
  }
  const memorySkipSearch = target.closest<HTMLInputElement>("[data-memory-skip-search]");
  if (memorySkipSearch) {
    state.memorySkipQuery = memorySkipSearch.value;
    refreshMemorySkipRegion();
    return;
  }
  const startupSearch = target.closest<HTMLInputElement>("[data-startup-search]");
  if (startupSearch) {
    state.startupQuery = startupSearch.value;
    refreshBackgroundListRegion();
    return;
  }
  const processSearch = target.closest<HTMLInputElement>("[data-process-search]");
  if (processSearch) {
    state.processQuery = processSearch.value;
    refreshBackgroundListRegion();
  }
});
els.contentBody.addEventListener("keydown", (event) => {
  if (!state.relocatePrompt) return;
  if (event.key === "Enter") {
    if (!(event.target as HTMLElement).matches("[data-relocate-input]")) return;
    event.preventDefault();
    event.stopPropagation();
    void saveRelocatedShortcut();
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    state.relocatePrompt = null;
    refreshActive();
  }
});
els.modalLayer.addEventListener("input", onModalInput);
els.modalLayer.addEventListener("keydown", onModalKeydown);
els.menuLayer.addEventListener("click", (event) => void onMenuClick(event));

els.preview.addEventListener("click", (event) => {
  event.stopPropagation();
  handlePreviewAction(event.target as HTMLElement);
});
els.commandLayer.addEventListener("click", (event) => {
  event.stopPropagation();
  const target = event.target as HTMLElement;
  const clear = target.closest<HTMLElement>("[data-command-clear]");
  if (clear) {
    const input = els.commandLayer.querySelector<HTMLInputElement>("[data-command-input]");
    if (input) {
      input.value = "";
      input.focus({ preventScroll: true });
    }
    state.commandQuery = "";
    state.commandIndex = 0;
    clear.hidden = true;
    renderCommandResults();
    return;
  }
  const centerItem = target.closest<HTMLElement>("[data-command-center-index]");
  if (centerItem) {
    const index = Number(centerItem.dataset.commandCenterIndex);
    const entry = commandCenterEntries()[index];
    if (entry) {
      if ((event.ctrlKey || event.metaKey) && entry.app) openAppActions(entry.app);
      else entry.run();
    }
    return;
  }
  const formAction = target.closest<HTMLElement>("[data-command-form]")?.dataset.commandForm;
  if (formAction === "submit") {
    void submitShortcutForm();
    return;
  }
  if (formAction === "cancel") {
    closeCommandPalette();
    return;
  }
  const actionEl = target.closest<HTMLElement>("[data-command-action]");
  if (actionEl) {
    executeCommandAction(actionEl.dataset.commandAction as CommandActionId);
    return;
  }
  if (!target.closest(".command-palette")) closeCommandPalette();
});
els.commandLayer.addEventListener("input", (event) => {
  const input = (event.target as HTMLElement).closest<HTMLInputElement>("[data-shortcut-name]");
  if (!input || !state.shortcutForm) return;
  state.shortcutForm.name = input.value;
});
els.commandLayer.addEventListener("change", (event) => {
  const target = event.target as HTMLElement;
  if (!state.shortcutForm) return;
  const select = target.closest<HTMLSelectElement>("[data-shortcut-location]");
  if (select) {
    const value = select.value;
    if (value === "desktop" || value === "startMenu" || value === "sameFolder") {
      state.shortcutForm.location = value;
    }
    return;
  }
  const admin = target.closest<HTMLInputElement>("[data-shortcut-admin]");
  if (admin) state.shortcutForm.runAsAdmin = admin.checked;
});
els.commandLayer.addEventListener("keydown", (event) => {
  if (state.commandMode !== "createShortcut") return;
  if (event.key === "Enter") {
    event.preventDefault();
    void submitShortcutForm();
  }
});
els.contentBody.addEventListener("pointerover", (event) => {
  const node = (event.target as HTMLElement).closest<HTMLElement>("[data-app-id]");
  const id = node?.dataset.appId;
  if (!id || state.selectedId === id) return;
  state.selectedId = id;
  syncSelectionDom();
  if (state.previewOpen) renderPreviewPanel();
});

window.addEventListener("resize", () => closeMenu());
// 浏览器预览与 Tauri 都会派发这两个事件；互斥由 backgroundScan 保证，不会重复扫描。
window.addEventListener("focus", maybeFocusRescan);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    suspendForBackground();
  } else {
    resumeFromBackground();
    maybeFocusRescan();
  }
});
els.content.addEventListener("scroll", () => {
  if (state.menu) closeMenu();
});

window.addEventListener("keydown", (event) => {
  // 卸载面板打开时屏蔽底层快捷键；占用进程确认框优先处理自己的按钮。
  if (state.uninstallFlow) {
    if (event.key === "Escape" && !state.lockedPrompt) {
      event.preventDefault();
      closeUninstallDialog();
    }
    return;
  }
  if (state.hotkeyCapture) {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      cancelHotkeyCapture();
      return;
    }
    if (event.key === "Enter") {
      if (state.hotkeyDraft) void commitHotkey(state.hotkeyDraft);
      else showToast("请先按下要录制的快捷键组合", "error");
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      void clearCapturedHotkey();
      return;
    }
    if (["Control", "Alt", "Shift", "Meta"].includes(event.key)) return;
    if (event.metaKey) {
      showToast("Win 键组合为系统保留，请使用 Ctrl / Alt / Shift", "error");
      return;
    }
    const combo = acceleratorFromEvent(event);
    if (!combo) {
      showToast("请按字母、数字、功能键或符号键，并至少包含 Ctrl / Alt 之一", "error");
      return;
    }
    // 先写入输入框，按 Enter 才提交。
    state.hotkeyDraft = combo;
    refreshActive();
    return;
  }
  const target = event.target as HTMLElement;
  const mod = event.ctrlKey || event.metaKey;

  if (mod && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (state.commandOpen) {
      if (state.commandMode === "center" && !event.shiftKey) {
        closeCommandPalette();
        return;
      }
      closeCommandPalette();
    }
    if (event.shiftKey) {
      if (state.workspace !== "launcher" || state.settingsOpen) return;
      const app = selectedApp() ?? launcherList()[0];
      if (app) openAppActions(app);
      return;
    }
    closeMenu();
    if (state.settingsOpen) {
      // 命令中心可以覆盖在设置弹层之上；执行页面跳转时会自动关闭设置。
    }
    openCommandCenter();
    return;
  }

  if (state.commandOpen) {
    if (state.commandMode === "createShortcut") {
      if (event.key === "Escape") {
        event.preventDefault();
        closeCommandPalette();
      }
      return;
    }
    if (state.commandMode === "center") {
      if (target.matches("[data-command-input]")) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        moveCommandCursor(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const entry = commandCenterEntries()[state.commandIndex];
        if (entry?.app && (event.ctrlKey || event.metaKey)) openAppActions(entry.app);
        else executeCommandCenterIndex();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        closeCommandPalette();
        return;
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveCommandCursor(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const app = state.commandAppId ? appMap().get(state.commandAppId) : undefined;
      const action = app ? commandActions(app)[state.commandIndex] : undefined;
      if (action) executeCommandAction(action.id);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeCommandPalette();
      return;
    }
  }

  if (event.key === "F1") {
    if (state.workspace !== "launcher" || state.settingsOpen || state.menu || state.commandOpen) return;
    event.preventDefault();
    togglePreview();
    return;
  }
  if (mod && event.key.toLowerCase() === "f") {
    event.preventDefault();
    if (state.commandOpen) closeCommandPalette();
    if (state.settingsOpen) closeSettings();
    if (state.workspace !== "launcher") setWorkspace("launcher");
    els.search.focus({ preventScroll: true });
    els.search.select();
    return;
  }
  if (mod && event.key.toLowerCase() === "r") {
    event.preventDefault();
    if (!state.settingsOpen && state.workspace === "launcher") void runScan(true);
    return;
  }
  if (mod && event.key === ",") {
    event.preventDefault();
    openSettings();
    return;
  }
  if (event.key === "Escape") {
    if (state.commandOpen) {
      event.preventDefault();
      closeCommandPalette();
      return;
    }
    if (state.menu) {
      event.preventDefault();
      closeMenu();
      return;
    }
    if (state.settingsOpen) {
      event.preventDefault();
      closeSettings();
      return;
    }
    if (state.previewOpen) {
      event.preventDefault();
      state.previewOpen = false;
      renderPreviewPanel();
      return;
    }
    if (state.workspace !== "launcher") {
      event.preventDefault();
      setWorkspace("launcher");
      return;
    }
    if (state.inspectorId) {
      event.preventDefault();
      state.inspectorId = null;
      renderInspector();
      return;
    }
    if (state.query) {
      event.preventDefault();
      clearSearch();
      return;
    }
  }
  if (state.settingsOpen || state.menu) return;

  // F1 预览打开时，左右方向键在应用之间移动并同步刷新预览内容。
  if (state.previewOpen && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    event.preventDefault();
    moveSelection(event.key === "ArrowRight" ? 1 : -1);
    return;
  }

  if (event.altKey && /^[1-9]$/.test(event.key)) {
    const index = Number(event.key) - 1;
    const app = pinnedApps()[index];
    if (app) {
      event.preventDefault();
      void launchApp(app);
    }
    return;
  }

  const isEditable =
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable;
  if (
    state.workspace === "launcher" &&
    !isEditable &&
    !mod &&
    !event.altKey &&
    event.key.length === 1 &&
    event.key !== " "
  ) {
    event.preventDefault();
    els.search.focus({ preventScroll: true });
    els.search.value = state.query + event.key;
    updateSearch(els.search.value);
  }
});



/* drag & drop */
els.app.addEventListener("dragstart", (event) => {
  const entity = (event.target as HTMLElement).closest<HTMLElement>("[data-app-id]");
  if (!entity) return;
  const app = appMap().get(entity.dataset.appId ?? "");
  if (!app) return;
  state.dragId = app.id;
  entity.classList.add("is-dragging");
  event.dataTransfer?.setData("text/x-qidian-app", app.id);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
});

els.app.addEventListener("dragend", () => {
  state.dragId = null;
  els.contentBody.querySelectorAll(".is-dragging").forEach((node) => node.classList.remove("is-dragging"));
  document.querySelectorAll(".is-drop-target").forEach((node) => node.classList.remove("is-drop-target"));
});

els.app.addEventListener("dragover", (event) => {
  if (isFileDrag(event)) return; // 外部文件走全局高亮层，避免与分类拖拽冲突。
  const target = (event.target as HTMLElement).closest<HTMLElement>("[data-cat-drop]");
  document.querySelectorAll(".is-drop-target").forEach((node) => {
    if (node !== target) node.classList.remove("is-drop-target");
  });
  if (!target) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  target.classList.add("is-drop-target");
});

els.app.addEventListener("dragleave", (event) => {
  if (isFileDrag(event)) return;
  const target = (event.target as HTMLElement).closest<HTMLElement>("[data-cat-drop]");
  if (target && !target.contains(event.relatedTarget as Node)) {
    target.classList.remove("is-drop-target");
  }
});

els.app.addEventListener("drop", (event) => {
  if (isFileDrag(event)) return; // 交给 window 的 drop 处理器。
  const target = (event.target as HTMLElement).closest<HTMLElement>("[data-cat-drop]");
  if (!target) return;
  event.preventDefault();
  target.classList.remove("is-drop-target");
  const appId = event.dataTransfer?.getData("text/x-qidian-app") || state.dragId;
  const categoryId = target.dataset.catDrop;
  const app = appId ? appMap().get(appId) : undefined;
  if (app && categoryId) setCategory(app, categoryId);
  state.dragId = null;
});

/* 外部文件拖入：显示整窗高亮，松手后只处理第一个文件。 */
window.addEventListener("dragenter", (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  fileDragDepth += 1;
  setFileDropVisible(true);
});

window.addEventListener("dragover", (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  setFileDropVisible(true);
});

window.addEventListener("dragleave", (event) => {
  if (!isFileDrag(event) && fileDragDepth === 0) return;
  fileDragDepth = Math.max(0, fileDragDepth - 1);
  if (fileDragDepth === 0) setFileDropVisible(false);
});

window.addEventListener("drop", (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  fileDragDepth = 0;
  setFileDropVisible(false);
  handleFileDrop(event.dataTransfer?.files ?? null);
});

/* helpers */

interface UiPrefs {
  sort: SortMode;
  view: ViewMode;
}

function loadUiPrefs(): UiPrefs {
  try {
    const raw = localStorage.getItem("qidian.ui.v1");
    if (!raw) return { sort: "name", view: "grid" };
    const parsed = JSON.parse(raw) as Partial<UiPrefs>;
    return {
      sort:
        parsed.sort === "recent" || parsed.sort === "frequent"
          ? (parsed.sort as SortMode)
          : "name",
      view: parsed.view === "list" ? "list" : "grid",
    };
  } catch {
    return { sort: "name", view: "grid" };
  }
}

function saveUiPrefs(): void {
  try {
    localStorage.setItem(
      "qidian.ui.v1",
      JSON.stringify({ sort: state.sort, view: state.view }),
    );
  } catch {
    // 忽略存储异常
  }
}

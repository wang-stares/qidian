import type {
  AppEntry,
  AppSource,
  BrokenShortcut,
  CreateShortcutSpec,
  HotkeyStatus,
  MemoryCandidate,
  MemoryCandidatePlan,
  MemoryDayStat,
  MemoryLastAction,
  MemoryPolicyDecision,
  MemoryPressureComponents,
  MemorySeriesPoint,
  MemoryStatus,
  MemoryTrimDepth,
  MemoryTrimItem,
  MemoryTrimReport,
  ModuleId,
  ModuleStatus,
  OptimizeEffectStats,
  OptimizeItem,
  OptimizeOutcome,
  OptimizeOutcomeItem,
  OptimizePreset,
  OptimizeSession,
  PerfCleanResult,
  PerfCleanRecord,
  PerfModuleStatus,
  PerfPowerInfo,
  HibernateInfo,
  HibernateResult,
  PerfSystemInfo,
  PerfTempCategory,
  PerfTempScan,
  ProcessItem,
  ProcessTarget,
  Settings,
  StartupCategory,
  StartupItem,
  StartupScan,
  CleanupApp,
  CleanupAppDetail,
  CleanupAppMeasure,
  CleanupCandidate,
  CleanupDeleteReport,
  CleanupRegistryDeleteReport,
  CleanupRegistryOrphan,
  CleanupScan,
  CleanupUninstallRecord,
  DiagReport,
  DiskUsageScan,
  DnsBenchmarkReport,
  DnsStatus,
  TerminateReport,
  UninstallReport,
} from "./types";
import { cloneSettings, DEFAULT_SETTINGS } from "./defaults";

interface Seed {
  name: string;
  category: string;
  publisher: string;
  version?: string;
  source?: AppSource;
  location?: string;
  glyph: string;
  tone: string;
}

const SEEDS: Seed[] = [
  { name: "Visual Studio Code", category: "dev", publisher: "Microsoft", version: "1.96.2", location: "C:\\Program Files\\Microsoft VS Code", glyph: "code", tone: "#2f6feb" },
  { name: "Cursor", category: "dev", publisher: "Anysphere", version: "0.44.11", location: "C:\\Users\\you\\AppData\\Local\\Programs\\cursor", glyph: "code", tone: "#21252b" },
  { name: "IntelliJ IDEA Ultimate", category: "dev", publisher: "JetBrains", version: "2024.3", location: "C:\\Program Files\\JetBrains\\IntelliJ IDEA 2024.3", glyph: "code", tone: "#e8632c" },
  { name: "Docker Desktop", category: "dev", publisher: "Docker Inc.", version: "4.37.1", location: "C:\\Program Files\\Docker\\Docker", glyph: "box", tone: "#2496ed" },
  { name: "Postman", category: "dev", publisher: "Postman Inc.", version: "11.23.0", location: "C:\\Users\\you\\AppData\\Local\\Postman", glyph: "layers", tone: "#f26b3a" },
  { name: "Windows Terminal", category: "dev", publisher: "Microsoft", version: "1.22", source: "uwp", glyph: "terminal", tone: "#334155" },
  { name: "Git Bash", category: "dev", publisher: "The Git Development Community", version: "2.47.1", location: "C:\\Program Files\\Git", glyph: "terminal", tone: "#c2410c" },
  { name: "PyCharm Professional", category: "dev", publisher: "JetBrains", version: "2024.3", location: "C:\\Program Files\\JetBrains\\PyCharm 2024.3", glyph: "code", tone: "#0e8a57" },
  { name: "Unity Hub", category: "dev", publisher: "Unity Technologies", version: "3.8.0", location: "C:\\Program Files\\Unity Hub", glyph: "layers", tone: "#30343b" },
  { name: "Android Studio", category: "dev", publisher: "Google LLC", version: "2024.2.2", location: "C:\\Program Files\\Android\\Android Studio", glyph: "code", tone: "#0b8457" },

  { name: "Microsoft Word", category: "office", publisher: "Microsoft Corporation", version: "16.0.18324", location: "C:\\Program Files\\Microsoft Office\\root\\Office16", glyph: "doc", tone: "#2b579a" },
  { name: "Microsoft Excel", category: "office", publisher: "Microsoft Corporation", version: "16.0.18324", location: "C:\\Program Files\\Microsoft Office\\root\\Office16", glyph: "table", tone: "#217346" },
  { name: "Microsoft PowerPoint", category: "office", publisher: "Microsoft Corporation", version: "16.0.18324", location: "C:\\Program Files\\Microsoft Office\\root\\Office16", glyph: "monitor", tone: "#c43e1c" },
  { name: "飞书", category: "office", publisher: "字节跳动", version: "7.32.9", location: "C:\\Users\\you\\AppData\\Local\\Feishu", glyph: "chat", tone: "#3370ff" },
  { name: "Notion", category: "office", publisher: "Notion Labs", version: "4.8.2", location: "C:\\Users\\you\\AppData\\Local\\Programs\\Notion", glyph: "doc", tone: "#202124" },
  { name: "WPS Office", category: "office", publisher: "金山办公", version: "12.1.0", location: "C:\\Program Files\\Kingsoft\\WPS Office", glyph: "doc", tone: "#d94a37" },
  { name: "钉钉", category: "office", publisher: "阿里巴巴", version: "7.6.15", location: "C:\\Program Files\\DingTalk", glyph: "chat", tone: "#1677ff" },
  { name: "Adobe Acrobat", category: "office", publisher: "Adobe", version: "24.3", location: "C:\\Program Files\\Adobe\\Acrobat DC", glyph: "doc", tone: "#e23a3a" },

  { name: "Figma", category: "design", publisher: "Figma", version: "124.6.4", location: "C:\\Users\\you\\AppData\\Local\\Figma", glyph: "palette", tone: "#a259ff" },
  { name: "Adobe Photoshop 2024", category: "design", publisher: "Adobe", version: "25.11", location: "C:\\Program Files\\Adobe\\Adobe Photoshop 2024", glyph: "palette", tone: "#2d7ff9" },
  { name: "Adobe Illustrator 2024", category: "design", publisher: "Adobe", version: "28.7", location: "C:\\Program Files\\Adobe\\Adobe Illustrator 2024", glyph: "palette", tone: "#e07b00" },
  { name: "Blender", category: "design", publisher: "Blender Foundation", version: "4.3.0", location: "C:\\Program Files\\Blender Foundation\\Blender 4.3", glyph: "layers", tone: "#e86a17" },

  { name: "PotPlayer", category: "media", publisher: "Kakao", version: "1.7.22347", location: "C:\\Program Files\\DAUM\\PotPlayer", glyph: "play", tone: "#3b4b63" },
  { name: "Spotify", category: "media", publisher: "Spotify AB", version: "1.2.49", location: "C:\\Users\\you\\AppData\\Roaming\\Spotify", glyph: "music", tone: "#17994a" },
  { name: "网易云音乐", category: "media", publisher: "网易", version: "3.1.6", location: "C:\\Program Files\\NetEase\\CloudMusic", glyph: "music", tone: "#cf3232" },
  { name: "OBS Studio", category: "media", publisher: "OBS Project", version: "31.0.0", location: "C:\\Program Files\\obs-studio", glyph: "monitor", tone: "#2b2f36" },
  { name: "剪映专业版", category: "media", publisher: "字节跳动", version: "6.1.1", location: "C:\\Users\\you\\AppData\\Local\\JianyingPro", glyph: "sparkle", tone: "#6d5df6" },

  { name: "Steam", category: "game", publisher: "Valve", version: "2.10.91", location: "C:\\Program Files (x86)\\Steam", glyph: "gamepad", tone: "#1b2838" },
  { name: "Epic Games Launcher", category: "game", publisher: "Epic Games", version: "17.2.2", location: "C:\\Program Files (x86)\\Epic Games\\Launcher", glyph: "gamepad", tone: "#31313a" },
  { name: "WeGame", category: "game", publisher: "腾讯", version: "5.9.3", location: "C:\\Program Files\\WeGame", glyph: "gamepad", tone: "#2c6ed5" },
  { name: "Xbox", category: "game", publisher: "Microsoft", version: "2411", source: "uwp", glyph: "gamepad", tone: "#107c10" },

  { name: "微信", category: "social", publisher: "腾讯", version: "3.9.12", location: "C:\\Program Files\\Tencent\\WeChat", glyph: "chat", tone: "#07a855" },
  { name: "QQ", category: "social", publisher: "腾讯", version: "9.9.15", location: "C:\\Program Files\\Tencent\\QQNT", glyph: "chat", tone: "#0ea5e9" },
  { name: "Discord", category: "social", publisher: "Discord Inc.", version: "1.0.9176", location: "C:\\Users\\you\\AppData\\Local\\Discord", glyph: "chat", tone: "#5865f2" },

  { name: "Google Chrome", category: "network", publisher: "Google LLC", version: "131.0", location: "C:\\Program Files\\Google\\Chrome\\Application", glyph: "globe", tone: "#3b82f6" },
  { name: "Microsoft Edge", category: "network", publisher: "Microsoft Corporation", version: "131.0", location: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application", glyph: "globe", tone: "#0a9ca5" },
  { name: "迅雷", category: "network", publisher: "迅雷网络", version: "24.0.2", location: "C:\\Program Files\\Thunder Network\\Thunder", glyph: "arrow-down", tone: "#1e88e5" },
  { name: "百度网盘", category: "network", publisher: "百度", version: "7.5.0", location: "C:\\Program Files\\Baidu\\BaiduNetdisk", glyph: "hard-drive", tone: "#2468f2" },

  { name: "火绒安全", category: "security", publisher: "火绒", version: "6.0.4", location: "C:\\Program Files\\Huorong\\Sysdiag", glyph: "shield", tone: "#e0632f" },
  { name: "360安全卫士", category: "security", publisher: "奇虎 360", version: "13.0", location: "C:\\Program Files (x86)\\360\\360Safe", glyph: "shield", tone: "#12a150" },

  { name: "7-Zip", category: "system", publisher: "Igor Pavlov", version: "24.08", location: "C:\\Program Files\\7-Zip", glyph: "box", tone: "#596b7d" },
  { name: "Everything", category: "system", publisher: "voidtools", version: "1.4.1", location: "C:\\Program Files\\Everything", glyph: "search", tone: "#9a7b3f" },
  { name: "PowerToys", category: "system", publisher: "Microsoft Corporation", version: "0.86.0", location: "C:\\Program Files\\PowerToys", glyph: "wrench", tone: "#6d4aff" },
  { name: "计算器", category: "system", publisher: "Microsoft", version: "11.2410", source: "uwp", glyph: "grid", tone: "#64748b" },
  { name: "截图工具", category: "system", publisher: "Microsoft", version: "11.2409", source: "uwp", glyph: "monitor", tone: "#64748b" },
  { name: "Geek Uninstaller", category: "system", publisher: "Thomas Koen", version: "1.5.2", location: "C:\\Program Files\\Geek Uninstaller", glyph: "trash", tone: "#3f6b5a" },
];

export const MOCK_APPS: AppEntry[] = SEEDS.map((seed, index) => {
  const source = seed.source ?? (index % 7 === 3 ? "registry" : "startMenu");
  const id = `mock-${String(index + 1).padStart(2, "0")}`;
  return {
    id,
    name: seed.name,
    category: seed.category,
    publisher: seed.publisher,
    version: seed.version ?? null,
    source,
    installLocation: seed.location ?? null,
    shortcutPath:
      source === "uwp"
        ? `shell:AppsFolder\\${seed.publisher}.${seed.name}_mock!App`
        : `${seed.location ?? ""}\\${seed.name}.exe`,
    launchable: true,
    visual: { glyph: seed.glyph, tone: seed.tone },
  };
});

function idsByNames(names: string[]): string[] {
  return names
    .map((name) => MOCK_APPS.find((app) => app.name === name)?.id)
    .filter((id): id is string => Boolean(id));
}

export const MOCK_PINNED_IDS = idsByNames([
  "微信",
  "Google Chrome",
  "Visual Studio Code",
  "Figma",
  "Spotify",
  "Steam",
]);

const now = Date.now();
const recentNames: [string, number][] = [
  ["Visual Studio Code", 8 * 60 * 1000],
  ["微信", 26 * 60 * 1000],
  ["Google Chrome", 55 * 60 * 1000],
  ["Figma", 2.4 * 60 * 60 * 1000],
  ["飞书", 4.1 * 60 * 60 * 1000],
  ["Steam", 20 * 60 * 60 * 1000],
];

export const MOCK_RECENT = recentNames.map(([name, delta]) => ({
  id: idsByNames([name])[0],
  at: now - delta,
}));

export const MOCK_SETTINGS: Settings = (() => {
  const settings = cloneSettings(DEFAULT_SETTINGS);
  settings.pinned = MOCK_PINNED_IDS;
  settings.recent = MOCK_RECENT;
  settings.usage = {
    [idsByNames(["Google Chrome"])[0]]: 38,
    [idsByNames(["微信"])[0]]: 27,
    [idsByNames(["Visual Studio Code"])[0]]: 19,
    [idsByNames(["飞书"])[0]]: 11,
    [idsByNames(["Steam"])[0]]: 4,
  };
  settings.appHotkeys = {
    [MOCK_APPS[0].id]: "Ctrl+Alt+1",
    [MOCK_APPS[1].id]: "Ctrl+Alt+P",
  };
  return settings;
})();

export const MOCK_ICON_URLS = Object.fromEntries(
  MOCK_APPS.map((app) => [app.id, ""]),
);

/** 基础字段 + 运行期由评估函数补齐的 impact / recommendation。 */
let mockStartup: Omit<StartupItem, "impact" | "recommendation">[] = [
  {
    id: "demo-startup-onedrive",
    name: "OneDrive",
    command: "C:\\Users\\you\\AppData\\Local\\Microsoft\\OneDrive\\OneDrive.exe /background",
    source: "registry",
    scope: "user",
    enabled: true,
    editable: true,
  },
  {
    id: "demo-startup-wechat",
    name: "WeChat",
    command: "C:\\Program Files\\Tencent\\WeChat\\WeChat.exe",
    source: "registry",
    scope: "user",
    enabled: true,
    editable: true,
  },
  {
    id: "demo-startup-steam",
    name: "Steam",
    command: "C:\\Program Files (x86)\\Steam\\steam.exe -silent",
    source: "registry",
    scope: "user",
    enabled: true,
    editable: true,
  },
  {
    id: "demo-startup-tencent-meeting",
    name: "腾讯会议",
    command: "C:\\Program Files\\Tencent\\WeMeet\\wemeetapp.exe -auto",
    source: "registry",
    scope: "user",
    enabled: true,
    editable: true,
  },
  {
    id: "demo-startup-baidu",
    name: "百度网盘",
    command: "C:\\Program Files\\Baidu\\BaiduNetdisk\\BaiduNetdisk.exe",
    source: "registry",
    scope: "user",
    enabled: false,
    editable: true,
  },
  {
    id: "demo-startup-netease",
    name: "网易云音乐",
    command: "C:\\Users\\you\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\网易云音乐.lnk",
    source: "startupFolder",
    scope: "user",
    enabled: false,
    editable: true,
  },
  {
    id: "demo-startup-thunder",
    name: "迅雷",
    command: "C:\\Users\\you\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Thunder.lnk",
    source: "startupFolder",
    scope: "user",
    enabled: true,
    editable: true,
  },
  {
    id: "demo-startup-huorong",
    name: "火绒安全",
    command: "C:\\Program Files\\Huorong\\Sysdiag\\bin\\HipsTray.exe",
    source: "registry",
    scope: "machine",
    enabled: true,
    editable: false,
  },
  {
    id: "demo-startup-adobe",
    name: "Adobe Updater",
    command: "C:\\Program Files (x86)\\Common Files\\Adobe\\Adobe Desktop Common\\Updater\\AdobeUpdater.exe",
    source: "registry",
    scope: "machine",
    enabled: true,
    editable: false,
  },
  {
    id: "demo-startup-sogou",
    name: "搜狗输入法",
    command: "C:\\Program Files (x86)\\SogouInput\\SogouCloud.exe",
    source: "registry",
    scope: "machine",
    enabled: true,
    editable: false,
  },
  {
    id: "demo-startup-runonce-teams",
    name: "Teams 更新器",
    command: "C:\\Users\\you\\AppData\\Local\\Microsoft\\TeamsUpdate\\TeamsUpdate.exe -update",
    source: "runOnce",
    scope: "user",
    enabled: true,
    editable: false,
  },
  {
    id: "demo-startup-policy-agent",
    name: "公司安全客户端",
    command: "C:\\Program Files\\CorpSec\\agent.exe /autostart",
    source: "policy",
    scope: "machine",
    enabled: true,
    editable: false,
  },
  {
    id: "demo-startup-task-acrobat",
    name: "Adobe Acrobat 更新",
    command: "计划任务：\\Adobe\\Acrobat Update Task",
    source: "scheduledTask",
    scope: "machine",
    enabled: true,
    editable: true,
  },
  {
    id: "demo-startup-task-onedrive",
    name: "OneDrive 登录启动",
    command: "计划任务：\\OneDrive\\OneDrive Startup Task",
    source: "scheduledTask",
    scope: "machine",
    enabled: false,
    editable: true,
  },
  {
    id: "demo-startup-service-adobe",
    name: "Adobe Genuine Service",
    command: "\"C:\\Program Files (x86)\\Common Files\\Adobe\\Adobe Desktop Common\\ADS\\Adobe Genuine Service.exe\"",
    source: "service",
    scope: "machine",
    enabled: true,
    editable: true,
  },
  {
    id: "demo-startup-service-steam",
    name: "Steam Client Service",
    command: "\"C:\\Program Files (x86)\\Common Files\\Steam\\steamservice.exe\" /RunAsService",
    source: "service",
    scope: "machine",
    enabled: false,
    editable: true,
  },
];

let mockProcesses: ProcessItem[] = [
  { pid: 4212, name: "chrome", path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", memoryBytes: 436 * 1024 * 1024, company: "Google LLC", description: "Google Chrome", protected: false },
  { pid: 4236, name: "chrome", path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", memoryBytes: 218 * 1024 * 1024, company: "Google LLC", description: "Google Chrome", protected: false },
  { pid: 4310, name: "chrome", path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", memoryBytes: 154 * 1024 * 1024, company: "Google LLC", description: "Google Chrome", protected: false },
  { pid: 4440, name: "chrome", path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", memoryBytes: 92 * 1024 * 1024, company: "Google LLC", description: "Google Chrome", protected: false },
  { pid: 5620, name: "Code", path: "C:\\Users\\you\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe", memoryBytes: 512 * 1024 * 1024, company: "Microsoft Corporation", description: "Visual Studio Code", protected: false },
  { pid: 5712, name: "Code", path: "C:\\Users\\you\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe", memoryBytes: 236 * 1024 * 1024, company: "Microsoft Corporation", description: "Visual Studio Code", protected: false },
  { pid: 5876, name: "Code", path: "C:\\Users\\you\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe", memoryBytes: 121 * 1024 * 1024, company: "Microsoft Corporation", description: "Visual Studio Code", protected: false },
  { pid: 6120, name: "WeChat", path: "C:\\Program Files\\Tencent\\WeChat\\WeChat.exe", memoryBytes: 388 * 1024 * 1024, company: "Tencent", description: "WeChat", protected: false },
  { pid: 6204, name: "WeChat", path: "C:\\Program Files\\Tencent\\WeChat\\WeChat.exe", memoryBytes: 96 * 1024 * 1024, company: "Tencent", description: "WeChat", protected: false },
  { pid: 7180, name: "msedgewebview2", path: "C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application\\131.0.2903.112\\msedgewebview2.exe", memoryBytes: 182 * 1024 * 1024, company: "Microsoft Corporation", description: "Microsoft Edge WebView2", protected: true },
  { pid: 7244, name: "msedgewebview2", path: "C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application\\131.0.2903.112\\msedgewebview2.exe", memoryBytes: 74 * 1024 * 1024, company: "Microsoft Corporation", description: "Microsoft Edge WebView2", protected: true },
  { pid: 8256, name: "qidian", path: "C:\\Users\\you\\AppData\\Local\\Programs\\QiDian\\QiDian.exe", memoryBytes: 42 * 1024 * 1024, company: "QiDian", description: "启点", protected: true },
  { pid: 612, name: "svchost", path: "C:\\Windows\\System32\\svchost.exe", memoryBytes: 38 * 1024 * 1024, company: "Microsoft Corporation", description: "Host Process for Windows Services", protected: true },
  { pid: 788, name: "svchost", path: "C:\\Windows\\System32\\svchost.exe", memoryBytes: 24 * 1024 * 1024, company: "Microsoft Corporation", description: "Host Process for Windows Services", protected: true },
  { pid: 932, name: "svchost", path: "C:\\Windows\\System32\\svchost.exe", memoryBytes: 31 * 1024 * 1024, company: "Microsoft Corporation", description: "Host Process for Windows Services", protected: true },
  { pid: 1108, name: "svchost", path: "C:\\Windows\\System32\\svchost.exe", memoryBytes: 18 * 1024 * 1024, company: "Microsoft Corporation", description: "Host Process for Windows Services", protected: true },
  { pid: 1440, name: "explorer", path: "C:\\Windows\\explorer.exe", memoryBytes: 126 * 1024 * 1024, company: "Microsoft Corporation", description: "Windows Explorer", protected: true },
  { pid: 1332, name: "dwm", path: "C:\\Windows\\System32\\dwm.exe", memoryBytes: 68 * 1024 * 1024, company: "Microsoft Corporation", description: "Desktop Window Manager", protected: true },
  { pid: 3488, name: "SearchIndexer", path: "C:\\Windows\\System32\\SearchIndexer.exe", memoryBytes: 144 * 1024 * 1024, company: "Microsoft Corporation", description: "Microsoft Windows Search Indexer", protected: false },
  { pid: 3044, name: "OneDrive", path: "C:\\Users\\you\\AppData\\Local\\Microsoft\\OneDrive\\OneDrive.exe", memoryBytes: 88 * 1024 * 1024, company: "Microsoft Corporation", description: "Microsoft OneDrive", protected: false },
  { pid: 2512, name: "steam", path: "C:\\Program Files (x86)\\Steam\\steam.exe", memoryBytes: 184 * 1024 * 1024, company: "Valve Corporation", description: "Steam Client Bootstrapper", protected: false },
  { pid: 3720, name: "spotify", path: "C:\\Users\\you\\AppData\\Roaming\\Spotify\\Spotify.exe", memoryBytes: 262 * 1024 * 1024, company: "Spotify AB", description: "Spotify", protected: false },
  { pid: 3792, name: "spotify", path: "C:\\Users\\you\\AppData\\Roaming\\Spotify\\Spotify.exe", memoryBytes: 104 * 1024 * 1024, company: "Spotify AB", description: "Spotify", protected: false },
  { pid: 4892, name: "Adobe Desktop Service", path: "C:\\Program Files (x86)\\Common Files\\Adobe\\Adobe Desktop Common\\ADS\\Adobe Desktop Service.exe", memoryBytes: 72 * 1024 * 1024, company: "Adobe Inc.", description: "Adobe Desktop Service", protected: false },
];

/** 前端 mock 也复用一个轻量评估：按名称关键词给出分类、建议与原因。 */
function mockStartupAssessment(
  name: string,
  source: string,
): {
  impact: "high" | "medium" | "low";
  recommendation: "keep" | "disable" | "optional";
  category: StartupCategory;
  reason: string;
  publisher: string | null;
} {
  const lower = name.toLowerCase();
  const category: StartupCategory = /update|更新|updater|acrobat/.test(lower)
    ? "updater"
    : /火绒|安全|defender/.test(lower)
      ? "security"
      : /输入法|sogou|搜狗/.test(lower)
        ? "input"
        : /onedrive|网盘|云/.test(lower)
          ? "sync"
          : /steam|游戏/.test(lower)
            ? "gaming"
            : /迅雷|music|音乐/.test(lower)
              ? "media"
              : /teams|微信|qq/.test(lower)
                ? "chat"
                : "other";
  const impact: "high" | "medium" | "low" =
    source === "service"
      ? "high"
      : source === "scheduledTask" || source === "registry"
        ? "medium"
        : "low";
  const recommendation: "keep" | "disable" | "optional" =
    category === "security" || category === "input"
      ? "keep"
      : category === "updater" || category === "gaming"
        ? "disable"
        : "optional";
  const reason =
    recommendation === "keep"
      ? "属于安全或输入相关组件，禁用可能影响使用，建议保留。"
      : recommendation === "disable"
        ? "更新器或游戏平台不需要随登录常驻，需要时手动打开即可。"
        : "没有必须随登录启动的必要，关闭可减少后台占用。";
  const publisher = /火绒/.test(name)
    ? "北京火绒网络科技有限公司"
    : /sogou|搜狗/.test(name)
      ? "Sogou"
      : /adobe/i.test(name)
        ? "Adobe Inc."
        : /teams/i.test(name)
          ? "Microsoft Corporation"
          : /steam/i.test(name)
            ? "Valve Corporation"
            : null;
  return { impact, recommendation, category, reason, publisher };
}

export function mockStartupItems(): StartupItem[] {
  return mockStartup.map((item) => ({ ...item, ...mockStartupAssessment(item.name, item.source) }));
}

export function mockStartupScan(): StartupScan {
  return { items: mockStartupItems(), advancedOk: true };
}

export function mockSetStartupEnabled(id: string, enabled: boolean): StartupScan {
  const item = mockStartup.find((entry) => entry.id === id);
  if (!item || !item.editable) throw new Error("该启动项不可修改");
  item.enabled = enabled;
  return mockStartupScan();
}

let mockCleanupAppsList: CleanupApp[] = [
  {
    id: "cleanup-app-chrome",
    name: "Google Chrome",
    publisher: "Google LLC",
    version: "128.0",
    installLocation: "C:\\Program Files\\Google\\Chrome",
    sizeBytes: Math.round(1.1 * 1024 ** 3),
    scope: "所有用户",
    iconPath: null,
    quiet: true,
    uninstallable: true,
    installDate: "20240318",
    runningProcesses: 6,
  },
  {
    id: "cleanup-app-wechat",
    name: "微信",
    publisher: "Tencent",
    version: "3.9.11",
    installLocation: "C:\\Program Files\\Tencent\\WeChat",
    sizeBytes: Math.round(890 * 1024 ** 2),
    scope: "所有用户",
    iconPath: null,
    quiet: false,
    uninstallable: true,
    installDate: "20231102",
    runningProcesses: 2,
  },
  {
    id: "cleanup-app-spotify",
    name: "Spotify",
    publisher: "Spotify AB",
    version: "1.2.42",
    installLocation: "C:\\Users\\you\\AppData\\Local\\Programs\\Spotify",
    sizeBytes: Math.round(312 * 1024 ** 2),
    scope: "当前用户",
    iconPath: null,
    quiet: true,
    uninstallable: true,
    installDate: "20240527",
    runningProcesses: 0,
  },
  {
    id: "cleanup-app-oldgame",
    name: "OldGame",
    publisher: "Old Studio",
    version: "1.0.4",
    installLocation: "C:\\Program Files (x86)\\OldGame",
    sizeBytes: Math.round(1.6 * 1024 ** 3),
    scope: "所有用户",
    iconPath: null,
    quiet: true,
    uninstallable: true,
    installDate: "20220709",
    runningProcesses: 0,
  },
  {
    id: "cleanup-app-legacytool",
    name: "LegacyTool",
    publisher: "Legacy Inc.",
    version: "2.3.0",
    installLocation: "C:\\ProgramData\\LegacyTool",
    sizeBytes: Math.round(486 * 1024 ** 2),
    scope: "所有用户",
    iconPath: null,
    quiet: false,
    uninstallable: true,
    installDate: "20210615",
    installMissing: true,
    runningProcesses: 0,
  },
  {
    id: "cleanup-app-oldplayer",
    name: "OldPlayer",
    publisher: "Old Player Team",
    version: "0.9.1",
    installLocation: "C:\\Users\\you\\AppData\\Local\\Programs\\OldPlayer",
    sizeBytes: Math.round(212 * 1024 ** 2),
    scope: "当前用户",
    iconPath: null,
    quiet: true,
    uninstallable: true,
    installDate: "20230411",
    runningProcesses: 1,
  },
  {
    id: "cleanup-app-portabletool",
    name: "PortableTool",
    publisher: "独立开发者",
    version: "2.1",
    installLocation: "D:\\Tools\\PortableTool",
    sizeBytes: 0,
    scope: "",
    iconPath: null,
    quiet: false,
    uninstallable: false,
    installDate: null,
    runningProcesses: 0,
  },
];

export function mockCleanupApps(): CleanupApp[] {
  return mockCleanupAppsList.map((item) => ({ ...item }));
}

let mockCleanupHistoryList: CleanupUninstallRecord[] = [
  {
    at: Date.now() - 5 * 86_400_000,
    appName: "OldChat",
    freedBytes: Math.round(158 * 1024 ** 2),
    files: 322,
    removedDirs: 1,
    registryRemoved: true,
    exitCode: 0,
    timedOut: false,
    ok: true,
  },
  {
    at: Date.now() - 19 * 86_400_000,
    appName: "NoteTaker",
    freedBytes: Math.round(486 * 1024 ** 2),
    files: 96,
    removedDirs: 1,
    registryRemoved: true,
    exitCode: 0,
    timedOut: false,
    ok: true,
  },
];

export function mockCleanupHistory(): CleanupUninstallRecord[] {
  return mockCleanupHistoryList.map((item) => ({ ...item }));
}

export function mockCleanupClearHistory(): void {
  mockCleanupHistoryList = [];
}

export function mockCleanupUninstall(
  id: string,
  removeLeftovers: boolean,
  removeData = false,
): UninstallReport {
  const app = mockCleanupAppsList.find((item) => item.id === id);
  if (!app) throw new Error("应用不存在或已经被卸载");
  mockCleanupAppsList = mockCleanupAppsList.filter((item) => item.id !== id);
  const dataDir = `C:\\Users\\you\\AppData\\Roaming\\${app.name.replace(/\s+/g, "")}`;
  const report: UninstallReport = {
    appName: app.name,
    exitCode: 0,
    timedOut: false,
    removedDirs: [],
    removedDataDirs: [],
    freedBytes: 0,
    files: 0,
    registryRemoved: true,
    errors: [],
    locked: [],
    remainingDirs: [],
    remainingDataDirs: [],
    leftoverBytes: 0,
    leftoverFiles: 0,
    registryEntryRemaining: false,
    removedShortcuts: [],
    remainingShortcuts: [],
  };
  if (removeLeftovers && app.installLocation) {
    report.removedDirs.push(app.installLocation);
    report.freedBytes = app.sizeBytes;
    report.files = Math.max(1, Math.round(app.sizeBytes / (3 * 1024 ** 2)));
  } else if (app.installLocation) {
    report.remainingDirs!.push(app.installLocation);
    report.leftoverBytes = (report.leftoverBytes ?? 0) + app.sizeBytes;
    report.leftoverFiles = (report.leftoverFiles ?? 0) + Math.max(1, Math.round(app.sizeBytes / (3 * 1024 ** 2)));
  }
  const dataBytes = Math.round(Math.max(app.sizeBytes, 32 * 1024 ** 2) * 0.12);
  if (removeData) {
    report.removedDataDirs.push(dataDir);
    report.freedBytes += dataBytes;
    report.files += Math.max(1, Math.round(dataBytes / (4 * 1024 ** 2)));
  } else {
    report.remainingDataDirs!.push(dataDir);
    report.leftoverBytes = (report.leftoverBytes ?? 0) + dataBytes;
    report.leftoverFiles = (report.leftoverFiles ?? 0) + Math.max(1, Math.round(dataBytes / (4 * 1024 ** 2)));
  }
  report.removedShortcuts = [`C:\\Users\\you\\Desktop\\${app.name}.lnk`];
  mockCleanupHistoryList = [
    {
      at: Date.now(),
      appName: app.name,
      freedBytes: report.freedBytes,
      files: report.files,
      removedDirs: report.removedDirs.length + report.removedDataDirs.length,
      removedShortcuts: report.removedShortcuts.length,
      registryRemoved: report.registryRemoved,
      exitCode: report.exitCode,
      timedOut: false,
      ok: true,
    },
    ...mockCleanupHistoryList,
  ].slice(0, 40);
  return report;
}

export function mockCleanupAppDetail(id: string): CleanupAppDetail {
  const app = mockCleanupAppsList.find((item) => item.id === id);
  if (!app) throw new Error("应用不存在或已经被卸载");
  const folderSize = app.sizeBytes;
  const dataDirs = app.uninstallable
    ? [
        {
          path: `C:\\Users\\you\\AppData\\Roaming\\${app.name.replace(/\s+/g, "")}`,
          sizeBytes: Math.round(folderSize * 0.12),
          files: Math.max(12, Math.round(folderSize / (6 * 1024 ** 2))),
        },
        {
          path: `C:\\Users\\you\\AppData\\Local\\${app.name.replace(/\s+/g, "")}`,
          sizeBytes: Math.round(folderSize * 0.08),
          files: Math.max(8, Math.round(folderSize / (9 * 1024 ** 2))),
        },
      ]
    : [];
  return {
    id: app.id,
    name: app.name,
    publisher: app.publisher,
    version: app.version,
    scope: app.scope || "便携版",
    installLocation: app.installLocation,
    installDate: app.installDate,
    folderSize,
    folderFiles: Math.max(1, Math.round(folderSize / (3 * 1024 ** 2))),
    folderModified: Date.now() - 12 * 86_400_000,
    dataDirs,
    registryKey: `HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${app.name}`,
    uninstallCommand: app.uninstallable
      ? `"${app.installLocation}\\unins000.exe"`
      : null,
    quietCommand: app.quiet ? `"${app.installLocation}\\unins000.exe" /VERYSILENT` : null,
    uninstallable: app.uninstallable,
  };
}

export function mockCleanupMeasureApps(ids: string[]): CleanupAppMeasure[] {
  return mockCleanupAppsList
    .filter((item) => ids.length === 0 || ids.includes(item.id))
    .map((item) => {
      const sizeBytes = item.sizeBytes > 0 ? Math.round(item.sizeBytes * 1.04) : 0;
      const dataBytes = item.uninstallable ? Math.round(item.sizeBytes * 0.12) : 0;
      return {
        id: item.id,
        sizeBytes,
        files: Math.max(1, Math.round(item.sizeBytes / (2.6 * 1024 ** 2))),
        dataBytes,
        dataFiles: dataBytes > 0 ? Math.max(4, Math.round(dataBytes / (4 * 1024 ** 2))) : 0,
      };
    });
}

let mockCleanupIgnored: string[] = [];

export function mockCleanupSetIgnored(path: string, ignored: boolean): string[] {
  const key = path.replace(/[\\/]+$/, "").toLowerCase();
  if (ignored) {
    if (!mockCleanupIgnored.includes(key)) mockCleanupIgnored.push(key);
  } else {
    mockCleanupIgnored = mockCleanupIgnored.filter((item) => item !== key);
  }
  return [...mockCleanupIgnored];
}

let mockCleanupCandidates: CleanupCandidate[] = [
  {
    id: "cleanup-adobe-old",
    name: "Adobe",
    path: "C:\\Program Files\\Adobe",
    root: "Program Files",
    kind: "install",
    sizeBytes: Math.round(2.4 * 1024 ** 3),
    files: 812,
    lastModified: Date.now() - 124 * 86_400_000,
    referenced: false,
    ignored: false,
  },
  {
    id: "cleanup-chrome-installed",
    name: "Chrome",
    path: "C:\\Program Files\\Google\\Chrome",
    root: "Program Files",
    kind: "install",
    sizeBytes: Math.round(1.1 * 1024 ** 3),
    files: 486,
    lastModified: Date.now() - 2 * 86_400_000,
    referenced: true,
    ignored: false,
  },
  {
    id: "cleanup-pixelworks",
    name: "PixelWorks",
    path: "C:\\Program Files (x86)\\PixelWorks",
    root: "Program Files (x86)",
    kind: "install",
    sizeBytes: Math.round(1.6 * 1024 ** 3),
    files: 2314,
    lastModified: Date.now() - 301 * 86_400_000,
    referenced: false,
    ignored: false,
  },
  {
    id: "cleanup-notetaker",
    name: "NoteTaker",
    path: "C:\\ProgramData\\NoteTaker",
    root: "ProgramData",
    kind: "install",
    sizeBytes: Math.round(486 * 1024 ** 2),
    files: 96,
    lastModified: Date.now() - 48 * 86_400_000,
    referenced: false,
    ignored: false,
  },
  {
    id: "cleanup-retroplayer",
    name: "RetroPlayer",
    path: "C:\\Users\\you\\AppData\\Local\\Programs\\RetroPlayer",
    root: "LocalAppData\\Programs",
    kind: "install",
    sizeBytes: Math.round(212 * 1024 ** 2),
    files: 54,
    lastModified: Date.now() - 17 * 86_400_000,
    referenced: false,
    ignored: false,
  },
  {
    id: "cleanup-wechat-data",
    name: "WeChat",
    path: "C:\\Users\\you\\AppData\\Roaming\\Tencent\\WeChat",
    root: "AppData\\Roaming",
    kind: "data",
    sizeBytes: Math.round(3.2 * 1024 ** 3),
    files: 12890,
    lastModified: Date.now() - 86_400_000,
    referenced: true,
    ignored: false,
  },
  {
    id: "cleanup-code-data",
    name: "Code",
    path: "C:\\Users\\you\\AppData\\Roaming\\Code",
    root: "AppData\\Roaming",
    kind: "data",
    sizeBytes: Math.round(640 * 1024 ** 2),
    files: 4321,
    lastModified: Date.now() - 3 * 86_400_000,
    referenced: true,
    ignored: false,
  },
  {
    id: "cleanup-oldchat-data",
    name: "OldChat",
    path: "C:\\Users\\you\\AppData\\Local\\OldChat",
    root: "LocalAppData",
    kind: "data",
    sizeBytes: Math.round(158 * 1024 ** 2),
    files: 322,
    lastModified: Date.now() - 210 * 86_400_000,
    referenced: false,
    ignored: false,
  },
];

export function mockCleanupScan(): CleanupScan {
  const ignored = new Set(mockCleanupIgnored);
  const candidates = mockCleanupCandidates.map((item) => ({
    ...item,
    ignored: ignored.has(item.path.replace(/[\\/]+$/, "").toLowerCase()),
  }));
  return {
    candidates,
    references: 1284,
    roots: [
      "C:\\Program Files",
      "C:\\Program Files (x86)",
      "C:\\ProgramData",
      "C:\\Users\\you\\AppData\\Local\\Programs",
      "C:\\Users\\you\\AppData\\Local",
      "C:\\Users\\you\\AppData\\Roaming",
    ],
    scannedDirs: 128,
    suspects: candidates.filter((item) => !item.referenced && !item.ignored).length,
    ignoredCount: candidates.filter((item) => item.ignored).length,
    totalBytes: candidates.reduce((sum, item) => sum + item.sizeBytes, 0),
    advancedOk: true,
  };
}

let mockCleanupRegistryOrphans: CleanupRegistryOrphan[] = [
  {
    id: "cleanup-orphan-oldchat",
    name: "OldChat",
    publisher: "OldChat Labs",
    version: "1.2.0",
    keyPath:
      "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\OldChat",
    scope: "所有用户",
    installLocation: "C:\\Program Files (x86)\\OldChat",
    reason: "卸载程序、安装目录与图标路径均已不存在",
  },
  {
    id: "cleanup-orphan-pixelworks",
    name: "PixelWorks",
    publisher: "PixelWorks Studio",
    version: "4.0.1",
    keyPath:
      "HKEY_CURRENT_USER\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PixelWorks",
    scope: "当前用户",
    installLocation: "C:\\Users\\you\\AppData\\Local\\Programs\\PixelWorks",
    reason: "卸载程序、安装目录与图标路径均已不存在",
  },
  {
    id: "cleanup-orphan-legacytool",
    name: "LegacyTool",
    publisher: "Legacy Inc.",
    version: "2.3.0",
    keyPath:
      "HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\LegacyTool",
    scope: "所有用户",
    installLocation: "C:\\ProgramData\\LegacyTool",
    reason: "卸载程序、安装目录与图标路径均已不存在",
  },
];

export function mockCleanupScanRegistry(): CleanupRegistryOrphan[] {
  return mockCleanupRegistryOrphans.map((item) => ({ ...item }));
}

export function mockCleanupDeleteRegistry(ids: string[]): CleanupRegistryDeleteReport {
  const report: CleanupRegistryDeleteReport = { removed: [], errors: [] };
  const removing = new Set(ids);
  for (const id of ids) {
    const item = mockCleanupRegistryOrphans.find((entry) => entry.id === id);
    if (!item) {
      report.errors.push("注册表项不存在或已被清理");
      continue;
    }
    report.removed.push(item.name);
  }
  mockCleanupRegistryOrphans = mockCleanupRegistryOrphans.filter(
    (item) => !removing.has(item.id),
  );
  return report;
}

export function mockCleanupExportApps(
  _measures?: Record<
    string,
    { sizeBytes: number; files: number; dataBytes?: number; dataFiles?: number }
  >,
): string {
  return "C:\\Users\\you\\Desktop\\qidian-apps-1735468800000.csv";
}

export function mockCleanupDelete(
  paths: string[],
  recycle: boolean,
): CleanupDeleteReport {
  const report: CleanupDeleteReport = {
    freedBytes: 0,
    files: 0,
    deleted: [],
    recycled: recycle,
    pendingReboot: [],
    errors: [],
    locked: [],
  };
  for (const path of paths) {
    const item = mockCleanupCandidates.find((candidate) => candidate.path === path);
    if (!item) {
      if (path.length > 2 && path[1] === ":" && (path[2] === "\\" || path[2] === "/")) {
        report.deleted.push(path);
        continue;
      }
      report.errors.push(`${path}：文件夹已不存在`);
      continue;
    }
    if (item.referenced) {
      report.errors.push(`${path}：仍被已安装应用、快捷方式或进程引用`);
      continue;
    }
    report.freedBytes += item.sizeBytes;
    report.files += item.files;
    report.deleted.push(path);
  }
  mockCleanupCandidates = mockCleanupCandidates.filter(
    (candidate) => !report.deleted.includes(candidate.path),
  );
  return report;
}

/** 按当前设置为浏览器预览生成快捷键注册状态。 */
export function mockHotkeyStatus(settings: Settings): HotkeyStatus {
  const entries: HotkeyStatus = [
    { id: "toggle", accelerator: settings.hotkeyToggle, ok: true, reason: null },
  ];
  for (const [appId, accelerator] of Object.entries(settings.appHotkeys)) {
    // 固定演示一个被占用的组合，便于查看冲突提示条与失败状态。
    const conflict = accelerator.toLowerCase() === "ctrl+alt+p";
    entries.push({
      id: `app:${appId}`,
      accelerator,
      ok: !conflict,
      reason: conflict ? "已被其他程序占用（预览示例）" : null,
    });
  }
  return entries;
}

let mockBrokenShortcutsList: BrokenShortcut[] = [
  {
    path: "C:\\Users\\you\\Desktop\\旧版工具箱.lnk",
    name: "旧版工具箱",
    target: "C:\\Program Files\\OldToolbox\\Toolbox.exe",
    reason: "目标文件不存在",
    kind: "lnk",
  },
  {
    path: "C:\\Users\\you\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\公司内网.url",
    name: "公司内网",
    target: "http://intranet.example.com",
    reason: "网址无效或无法解析",
    kind: "url",
  },
  {
    path: "C:\\Users\\you\\Desktop\\空目标.lnk",
    name: "空目标",
    target: null,
    reason: "快捷方式没有目标",
    kind: "lnk",
  },
];

export function mockScanBrokenShortcuts(): BrokenShortcut[] {
  return mockBrokenShortcutsList.map((item) => ({ ...item }));
}

export function mockRelocateShortcut(path: string, newTarget: string): void {
  const item = mockBrokenShortcutsList.find((entry) => entry.path === path);
  if (!item) throw new Error("快捷方式已不存在");
  item.target = newTarget;
  // 重新定位后不再算失效，从列表移除。
  mockBrokenShortcutsList = mockBrokenShortcutsList.filter((entry) => entry.path !== path);
}

export function mockDeleteShortcuts(paths: string[]): number {
  const removing = new Set(paths);
  const before = mockBrokenShortcutsList.length;
  mockBrokenShortcutsList = mockBrokenShortcutsList.filter(
    (entry) => !removing.has(entry.path),
  );
  return before - mockBrokenShortcutsList.length;
}

export function mockCreateShortcut(spec: CreateShortcutSpec): string {
  const safeName = (spec.name.trim() || "快捷方式").replace(/[\\/:*?"<>|]/g, "");
  if (spec.location === "startMenu") {
    return `C:\\Users\\you\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\${safeName}.lnk`;
  }
  if (spec.location === "sameFolder") {
    const dir = spec.target.replace(/[\\/][^\\/]*$/, "");
    return `${dir || "C:\\"}\\${safeName}.lnk`;
  }
  return `C:\\Users\\you\\Desktop\\${safeName}.lnk`;
}

const MOCK_PROCESS_CPU: Record<number, number> = {
  4212: 18,
  4236: 4,
  4310: 2,
  4440: 1,
  5620: 22,
  5712: 6,
  5876: 2,
  6120: 8,
  6204: 1,
  7180: 3,
  7244: 1,
  8256: 2,
  612: 1,
  788: 0,
  932: 0,
  1108: 0,
  1440: 4,
  1332: 3,
  3488: 12,
  3044: 3,
  2512: 2,
  3720: 5,
  3792: 1,
  4892: 1,
};

export function mockProcessItems(): ProcessItem[] {
  return mockProcesses.map((item) => ({
    ...item,
    cpuPercent: MOCK_PROCESS_CPU[item.pid] ?? 0,
  }));
}

export function mockTerminate(targets: ProcessTarget[]): TerminateReport {
  const failed: TerminateReport["failed"] = [];
  let terminated = 0;
  for (const target of targets) {
    const item = mockProcesses.find((process) => process.pid === target.pid);
    if (!item) {
      failed.push({ pid: target.pid, name: target.name, error: "进程已退出" });
      continue;
    }
    if (item.protected) {
      failed.push({ pid: target.pid, name: target.name, error: "系统或启点依赖的进程，已受保护" });
      continue;
    }
    mockProcesses = mockProcesses.filter((process) => process.pid !== target.pid);
    terminated += 1;
  }
  return { terminated, failed };
}

const POWER_SAVER = "a1841308-3541-4fab-bc81-f71556f20b4a";
const POWER_BALANCED = "381b4222-f694-41f0-9685-ff5bb260df2e";
const POWER_HIGH = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";
const POWER_ULTIMATE = "e9a42b02-d5df-448d-aa00-03f14749eb61";

interface ModuleSeed {
  id: ModuleId;
  name: string;
  version: string;
  description: string;
  features: string[];
  sizeBytes: number;
  dependencies: ModuleId[];
  permissions: string[];
  resident: boolean;
}

const MODULE_SEEDS: ModuleSeed[] = [
  {
    id: "background",
    name: "后台管理",
    version: "2.5.0",
    description:
      "管理注册表、启动文件夹、计划任务与自动服务里的自启动，按加权分类算法归类并说明每个进程的用途，支持搜索、筛选与排序；注册表 / 启动文件夹项、计划任务与第三方自动服务可直接启用 / 禁用并回读校验，服务禁用时保存原始配置并可恢复；进程页显示 CPU 采样占用并默认按 CPU 排序。",
    features: [
      "全量自启动扫描",
      "用途分类与建议原因",
      "发布者与路径解析",
      "搜索与筛选",
      "计划任务启停",
      "自动服务启停",
      "服务配置恢复",
      "启动项回读校验",
      "进程 CPU 占用",
      "进程 CPU 排序",
      "高占用提示",
      "进程分组与结束",
      "关键进程保护",
      "加权分类算法",
    ],
    sizeBytes: 1680,
    dependencies: [],
    permissions: ["读取启动项注册表", "结束进程", "修改所有用户启动项需要管理员权限"],
    resident: false,
  },
  {
    id: "performance",
    name: "系统体检",
    version: "1.9.0",
    description: "只做体检不插手优化：分段线性平滑评分、逐项体检清单、提交内存与电池状态、CPU 与多磁盘状态、物理磁盘健康、资源占用排行与评分趋势；重新体检后对比评分、内存、系统盘、启动项与问题项变化。",
    features: ["体检评分", "评分构成", "体检项清单", "提交内存", "电池状态", "CPU 采样", "多磁盘状态", "磁盘健康", "资源排行", "评分趋势", "清理记录", "平滑评分曲线", "复检对比", "问题项对比"],
    sizeBytes: 1680,
    dependencies: [],
    permissions: ["读取系统与磁盘信息", "需要管理员权限读取磁盘健康"],
    resident: false,
  },
  {
    id: "optimize",
    name: "系统优化",
    version: "2.8.0",
    description: "集中所有主动优化动作：可撤销的一键优化与效果审计、智能推荐、优化前后快照；36 处垃圾清理与清理后复扫、清理前后系统盘可用空间核对、磁盘空间分析（逐层子目录钻取、根目录文件与最大文件排行并定位）、休眠管理（关闭休眠释放 hiberfil.sys 并回读校验）、电源计划（含卓越性能）、公共 DNS 解析测速与切换回读校验、网络诊断、深层内存清理；创建还原点失败时不再乱码，并可一键开启系统保护重试。",
    features: ["一键优化", "实际效果审计", "智能推荐集合", "优化前后快照", "原值备份", "单项还原", "临时文件清理", "更新缓存清理", "预读取缓存清理", "回收站清理", "清理后复扫", "清理前后空间核对", "失败原因说明", "电源计划", "卓越性能", "刷新 DNS", "深度内存清理", "还原点修复", "DNS 切换校验", "DNS 解析测速", "最大文件排行", "目录钻取", "磁盘目录定位", "休眠管理", "关闭休眠释放空间"],
    sizeBytes: 1460,
    dependencies: ["performance"],
    permissions: ["修改注册表", "需要管理员权限", "重启资源管理器", "切换电源计划", "修改网络 DNS"],
    resident: false,
  },
  {
    id: "memory",
    name: "内存管理",
    version: "3.1.0",
    description: "综合阈值位置、绝对使用率、可用安全余量、提交内存与时间加权增长趋势计算内存压力指数，按 60 秒预测提前降档；自动模式采用系统通知 + 自适应巡检，前台应用整组进程自动跳过，阈值随内存连续插值并按电池电量分级下调；空闲冷却自适应，支持定时释放、候选优先级与预算内替换、逐次释放报告（自动与手动释放均记录前后可用内存并本地持久化）与系统缓存清理。",
    features: ["自动识别内存", "智能阈值", "多因子压力指数", "趋势预测", "自适应间隔", "自适应冷却", "工作集释放", "候选优先级评分", "释放力度", "释放预算与冷却", "释放报告", "释放报告持久化", "释放前后可用内存核对", "系统缓存清理", "待机列表清理", "深度释放", "空闲释放", "定时释放", "近 7 天历史", "候选多选释放", "进程级释放", "保护名单搜索", "提交内存", "提交压力", "采样趋势", "隐藏挂起", "调节记录", "时间加权趋势预测", "置信度加权", "预算内候选替换", "自适应巡检", "前台应用组保护", "时间加权平滑", "连续智能阈值", "电量分级阈值", "空闲冷却自适应"],
    sizeBytes: 1024,
    dependencies: [],
    permissions: ["常驻后台线程", "需要管理员权限", "修改进程工作集", "调整 WebView2 内存档位", "清理系统缓存"],
    resident: true,
  },
  {
    id: "cleanup",
    name: "应用管理",
    version: "4.3.0",
    description: "管理已安装应用：支持运行中进程检测与筛选、启动台真实图标复用、名称/发布者/路径/版本搜索与多条件筛选；便携版与未登记应用同样可查看详情与实测占用；关联数据目录采用加权评分匹配并可复制路径，导出 CSV 携带实测、数据占用与运行状态；注册表残留支持详细原因、搜索与复制路径；失效快捷方式支持搜索、复制目标与打开所在文件夹；卸载后自动复检并清理残留目录、失效快捷方式与卸载登记项，支持继续清理剩余残留；记录卸载历史摘要。",
    features: ["已安装应用列表", "搜索与多条件筛选", "多字段排序", "应用详情与数据目录", "实测占用统计", "导出应用列表", "调用自带卸载程序", "完全清除安装文件夹", "卸载历史记录", "安装目录两级扫描", "应用数据目录扫描", "疑似残留标记", "忽略名单", "引用保护", "确认后删除", "注册表残留扫描", "失效快捷方式", "便携版详情与占用统计", "关联数据占用统计", "目录缺失筛选", "导出实测占用", "加权数据目录匹配", "紧凑名称引用保护", "运行中进程检测", "应用真实图标复用", "注册表残留搜索", "失效快捷方式搜索", "快捷方式快捷操作", "卸载清理关联数据目录", "卸载后残留复检", "自动清理失效登记", "自动清理失效快捷方式", "继续清理剩余残留"],
    sizeBytes: 1320,
    dependencies: [],
    permissions: ["调用卸载程序", "删除安装目录", "需要管理员权限"],
    resident: false,
  },
  {
    id: "boot",
    name: "启动与托盘",
    version: "1.5.0",
    description: "自定义显示/隐藏快捷键，为常用应用设置全局启动快捷键（支持名称/拼音/发布者搜索，可从应用右键或命令中心 Ctrl+Shift+K 直达）；全屏或指定应用在前台时自动暂停全部快捷键；托盘右键可直接启动自选的常用应用，关闭窗口可隐藏或退出。",
    features: ["系统托盘", "自定义全局快捷键", "应用快捷键", "应用搜索选择", "右键/命令中心直达", "全屏/指定应用避让", "托盘快捷启动", "托盘应用自选", "关闭行为可选", "开机自启动", "单实例", "命令中心入口"],
    sizeBytes: 820,
    dependencies: [],
    permissions: ["注册全局热键", "创建系统托盘", "写入开机自启项"],
    resident: true,
  },
];

const MOCK_MODULES_KEY = "qidian.mock.modules";
const MOCK_MODULE_VERSIONS_KEY = "qidian.mock.module.versions";
type MockModuleInstalls = Partial<Record<ModuleId, number>>;
type MockModuleVersions = Partial<Record<ModuleId, string>>;

function loadMockModuleInstalls(): MockModuleInstalls {
  try {
    const raw = localStorage.getItem(MOCK_MODULES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const installs: MockModuleInstalls = {};
    for (const seed of MODULE_SEEDS) {
      const at = parsed[seed.id];
      if (typeof at === "number") installs[seed.id] = at;
    }
    return installs;
  } catch {
    return {};
  }
}

function loadMockModuleVersions(): MockModuleVersions {
  try {
    const raw = localStorage.getItem(MOCK_MODULE_VERSIONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const versions: MockModuleVersions = {};
    for (const seed of MODULE_SEEDS) {
      if (typeof parsed[seed.id] === "string") versions[seed.id] = parsed[seed.id] as string;
    }
    return versions;
  } catch {
    return {};
  }
}

/** 旧版本预览数据没有记录安装版本，用一组偏旧的版本号演示「可更新」状态。 */
const MOCK_LEGACY_VERSIONS: Partial<Record<ModuleId, string>> = {
  background: "1.0.0",
  performance: "1.3.0",
  optimize: "1.0.0",
  memory: "1.2.0",
  cleanup: "1.1.0",
  boot: "1.0.0",
};

const mockModuleInstalls = loadMockModuleInstalls();
const mockModuleVersions = loadMockModuleVersions();
let mockPerfInstalled = Boolean(mockModuleInstalls.performance);
let mockPerfInstalledAt: number | null = mockModuleInstalls.performance ?? null;
let mockOptimizeInstalled = Boolean(mockModuleInstalls.optimize);
let mockPowerGuid = POWER_BALANCED;
let mockPerfCleanTotal = Math.round(2.6 * 1024 ** 3);
let mockPerfCleanCount = 7;
let mockPerfCleanAt: number | null = Date.now() - 86_400_000;
let mockPerfCleanRecords: PerfCleanRecord[] = [
  { at: Date.now() - 86_400_000, freedBytes: Math.round(2.1 * 1024 ** 3), files: 3120 },
  { at: Date.now() - 3 * 86_400_000, freedBytes: Math.round(860 * 1024 ** 2), files: 940 },
];

function saveMockModuleInstalls(): void {
  try {
    localStorage.setItem(MOCK_MODULES_KEY, JSON.stringify(mockModuleInstalls));
    localStorage.setItem(MOCK_MODULE_VERSIONS_KEY, JSON.stringify(mockModuleVersions));
  } catch {
    // 存储不可用时保持内存态
  }
}

function toModuleStatus(seed: ModuleSeed): ModuleStatus {
  const installedAt = mockModuleInstalls[seed.id] ?? null;
  const recorded = mockModuleVersions[seed.id];
  const installedVersion =
    installedAt === null ? null : (recorded ?? MOCK_LEGACY_VERSIONS[seed.id] ?? seed.version);
  // 预览环境把「旧数据里没有版本记录」的清理插件标记为状态损坏，方便检查重新安装流程。
  const needsReinstall = installedAt !== null && recorded === undefined && seed.id === "cleanup";
  return {
    id: seed.id,
    name: seed.name,
    version: seed.version,
    description: seed.description,
    features: [...seed.features],
    installed: installedAt !== null,
    installedAt,
    sizeBytes: installedAt !== null ? seed.sizeBytes : 0,
    runtime: "in-app",
    installedVersion,
    updatable: installedVersion !== null && installedVersion !== seed.version,
    needsReinstall,
    dependencies: [...seed.dependencies],
    permissions: [...seed.permissions],
    resident: seed.resident,
  };
}

export function mockModules(): ModuleStatus[] {
  return MODULE_SEEDS.map(toModuleStatus);
}

/** 预览环境里判断某个插件是否已安装，与真实环境读取 install.json 等价。 */
export function mockModuleInstalled(id: ModuleId): boolean {
  return mockModuleInstalls[id] !== undefined;
}

export function mockInstallModule(id: ModuleId): ModuleStatus[] {
  const seed = MODULE_SEEDS.find((item) => item.id === id);
  if (!seed) throw new Error("未知插件");
  if (!mockModuleInstalls[id]) mockModuleInstalls[id] = Date.now();
  mockModuleVersions[id] = seed.version;
  if (id === "performance") {
    mockPerfInstalled = true;
    mockPerfInstalledAt = mockModuleInstalls[id] ?? Date.now();
  }
  if (id === "optimize") mockOptimizeInstalled = true;
  saveMockModuleInstalls();
  return mockModules();
}

export function mockUninstallModule(id: ModuleId): ModuleStatus[] {
  if (!MODULE_SEEDS.some((item) => item.id === id)) throw new Error("未知插件");
  delete mockModuleInstalls[id];
  delete mockModuleVersions[id];
  if (id === "performance") {
    mockPerfInstalled = false;
    mockPerfInstalledAt = null;
  }
  if (id === "optimize") mockOptimizeInstalled = false;
  saveMockModuleInstalls();
  return mockModules();
}

/** 更新插件：把已安装版本写成内置最新版本，并返回新的模块列表。 */
export function mockUpdateModule(id: ModuleId): ModuleStatus[] {
  const seed = MODULE_SEEDS.find((item) => item.id === id);
  if (!seed) throw new Error("未知插件");
  if (!mockModuleInstalls[id]) throw new Error("插件尚未安装");
  mockModuleVersions[id] = seed.version;
  saveMockModuleInstalls();
  return mockModules();
}

let mockTempCategories: PerfTempCategory[] = [
  {
    id: "userTemp",
    name: "用户临时文件",
    path: "C:\\Users\\you\\AppData\\Local\\Temp",
    bytes: Math.round(1.8 * 1024 ** 3),
    files: 2431,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "windowsTemp",
    name: "Windows 临时文件",
    path: "C:\\Windows\\Temp",
    bytes: Math.round(312 * 1024 ** 2),
    files: 96,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "updateCache",
    name: "Windows 更新下载缓存",
    path: "C:\\Windows\\SoftwareDistribution\\Download",
    bytes: Math.round(1.4 * 1024 ** 3),
    files: 183,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "logs",
    name: "系统日志文件",
    path: "C:\\Windows\\Logs",
    bytes: Math.round(96 * 1024 ** 2),
    files: 214,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "prefetch",
    name: "预读取缓存",
    path: "C:\\Windows\\Prefetch",
    bytes: Math.round(148 * 1024 ** 2),
    files: 42,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "d3dCache",
    name: "DirectX 着色器缓存",
    path: "C:\\Users\\you\\AppData\\Local\\D3DSCache",
    bytes: Math.round(460 * 1024 ** 2),
    files: 128,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "dxCache",
    name: "DXCache 缓存",
    path: "C:\\Users\\you\\AppData\\Local\\DXCache",
    bytes: Math.round(88 * 1024 ** 2),
    files: 26,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "glCache",
    name: "OpenGL 着色器缓存",
    path: "C:\\Users\\you\\AppData\\Local\\GLCache",
    bytes: Math.round(64 * 1024 ** 2),
    files: 19,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "inetCache",
    name: "IE/兼容性网络缓存",
    path: "C:\\Users\\you\\AppData\\Local\\Microsoft\\Windows\\INetCache",
    bytes: Math.round(142 * 1024 ** 2),
    files: 386,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "transferCache",
    name: "更新 P2P 传递缓存",
    path: "C:\\Windows\\ServiceProfiles\\NetworkService\\AppData\\Local\\Microsoft\\Windows\\DeliveryOptimization\\Cache",
    bytes: Math.round(2.4 * 1024 ** 3),
    files: 512,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "wer",
    name: "Windows 错误报告（用户）",
    path: "C:\\Users\\you\\AppData\\Local\\Microsoft\\Windows\\WER",
    bytes: Math.round(42 * 1024 ** 2),
    files: 67,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "werSystem",
    name: "Windows 错误报告（系统）",
    path: "C:\\ProgramData\\Microsoft\\Windows\\WER",
    bytes: Math.round(96 * 1024 ** 2),
    files: 41,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "crashDumps",
    name: "应用崩溃转储",
    path: "C:\\Users\\you\\AppData\\Local\\CrashDumps",
    bytes: Math.round(318 * 1024 ** 2),
    files: 12,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "minidump",
    name: "蓝屏小转储",
    path: "C:\\Windows\\Minidump",
    bytes: Math.round(156 * 1024 ** 2),
    files: 7,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "liveKernel",
    name: "内核实时转储",
    path: "C:\\Windows\\LiveKernelReports",
    bytes: Math.round(210 * 1024 ** 2),
    files: 9,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "eventLogs",
    name: "系统事件日志",
    path: "C:\\Windows\\System32\\winevt\\Logs",
    bytes: Math.round(128 * 1024 ** 2),
    files: 16,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "thumbnailCache",
    name: "缩略图与图标缓存",
    path: "C:\\Users\\you\\AppData\\Local\\Microsoft\\Windows\\Explorer",
    bytes: Math.round(624 * 1024 ** 2),
    files: 38,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "systemTemp32",
    name: "系统临时目录（32 位）",
    path: "C:\\Windows\\SystemTemp",
    bytes: Math.round(54 * 1024 ** 2),
    files: 11,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "chromeCache",
    name: "Chrome 浏览器缓存",
    path: "C:\\Users\\you\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cache 等 3 处",
    bytes: Math.round(1.6 * 1024 ** 3),
    files: 4820,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "edgeCache",
    name: "Edge 浏览器缓存",
    path: "C:\\Users\\you\\AppData\\Local\\Microsoft\\Edge\\User Data\\Default\\Cache 等 3 处",
    bytes: Math.round(890 * 1024 ** 2),
    files: 2611,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "braveCache",
    name: "Brave 浏览器缓存",
    path: "C:\\Users\\you\\AppData\\Local\\BraveSoftware\\Brave-Browser\\User Data\\Default\\Cache",
    bytes: 0,
    files: 0,
    accessible: false,
    errors: 0,
    error: "目录不存在",
  },
  {
    id: "firefoxCache",
    name: "Firefox 浏览器缓存",
    path: "C:\\Users\\you\\AppData\\Local\\Mozilla\\Firefox\\Profiles",
    bytes: Math.round(240 * 1024 ** 2),
    files: 1203,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "teamsCache",
    name: "Teams 应用缓存",
    path: "C:\\Users\\you\\AppData\\Roaming\\Microsoft\\Teams\\Cache 等 4 处",
    bytes: Math.round(1.1 * 1024 ** 3),
    files: 3390,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "discordCache",
    name: "Discord 应用缓存",
    path: "C:\\Users\\you\\AppData\\Roaming\\discord\\Cache 等 4 处",
    bytes: Math.round(620 * 1024 ** 2),
    files: 1874,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "slackCache",
    name: "Slack 应用缓存",
    path: "C:\\Users\\you\\AppData\\Roaming\\Slack\\Cache 等 4 处",
    bytes: Math.round(410 * 1024 ** 2),
    files: 962,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "windowsOld",
    name: "旧系统目录 Windows.old",
    path: "C:\\Windows.old",
    bytes: Math.round(18.4 * 1024 ** 3),
    files: 41209,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "recycleBin",
    name: "回收站",
    path: "回收站 · 所有磁盘",
    bytes: Math.round(1.12 * 1024 ** 3),
    files: 24,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "nvidiaCache",
    name: "NVIDIA 着色器缓存",
    path: "C:\\Users\\you\\AppData\\Local\\NVIDIA\\DXCache",
    bytes: Math.round(0.62 * 1024 ** 2),
    files: 84,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "amdCache",
    name: "AMD 着色器缓存",
    path: "C:\\Users\\you\\AppData\\Local\\AMD\\DxCache",
    bytes: Math.round(0.18 * 1024 ** 2),
    files: 31,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "intelCache",
    name: "Intel 着色器缓存",
    path: "C:\\Users\\you\\AppData\\Local\\Intel\\ShaderCache",
    bytes: Math.round(0.07 * 1024 ** 2),
    files: 12,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "vscodeCache",
    name: "VS Code 缓存",
    path: "C:\\Users\\you\\AppData\\Roaming\\Code\\Cache 等 7 处",
    bytes: Math.round(0.74 * 1024 ** 2),
    files: 1520,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "cursorCache",
    name: "Cursor 缓存",
    path: "C:\\Users\\you\\AppData\\Roaming\\Cursor\\Cache 等 7 处",
    bytes: Math.round(0.21 * 1024 ** 2),
    files: 430,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "webviewCache",
    name: "WebView2 缓存",
    path: "C:\\Users\\you\\AppData\\Local\\Microsoft\\EdgeWebView\\User Data\\Default\\Cache 等 12 处",
    bytes: Math.round(0.46 * 1024 ** 2),
    files: 880,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "steamCache",
    name: "Steam 缓存",
    path: "C:\\Users\\you\\AppData\\Local\\Steam\\htmlcache 等 3 处",
    bytes: Math.round(0.33 * 1024 ** 2),
    files: 610,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "wechatCache",
    name: "微信缓存",
    path: "C:\\Users\\you\\AppData\\Roaming\\Tencent\\WeChat\\All Users\\FileStorage\\Cache",
    bytes: Math.round(0.88 * 1024 ** 2),
    files: 1240,
    accessible: true,
    errors: 0,
    error: null,
  },
  {
    id: "windowsSetupLogs",
    name: "Windows 安装日志",
    path: "C:\\Windows\\Panther",
    bytes: Math.round(0.12 * 1024 ** 2),
    files: 56,
    accessible: true,
    errors: 0,
    error: null,
  },
];

function mockPerfStatus(): PerfModuleStatus {
  return {
    installed: mockPerfInstalled,
    installedVersion: mockPerfInstalled ? "1.9.0" : null,
    availableVersion: "1.9.0",
    installedAt: mockPerfInstalled ? mockPerfInstalledAt : null,
    sizeBytes: mockPerfInstalled ? 1536 : 0,
    path: mockPerfInstalled
      ? "C:\\Users\\you\\AppData\\Local\\com.qidian.launcher\\modules\\performance"
      : null,
    updateAvailable: false,
  };
}

function mockPowerInfo(): PerfPowerInfo {
  let name =
    mockPowerGuid === POWER_SAVER
      ? "省电"
      : mockPowerGuid === POWER_HIGH
        ? "高性能"
        : mockPowerGuid === POWER_ULTIMATE
          ? "卓越性能"
          : "均衡";
  return { guid: mockPowerGuid, name, error: null };
}

export function mockPerformanceStatus(): PerfModuleStatus {
  return mockPerfStatus();
}

export function mockPerformanceInstall(): PerfModuleStatus {
  if (!mockPerfInstalled) {
    mockPerfInstalled = true;
    mockPerfInstalledAt = Date.now();
  }
  return mockPerfStatus();
}

export function mockPerformanceUninstall(): PerfModuleStatus {
  mockPerfInstalled = false;
  mockPerfInstalledAt = null;
  return mockPerfStatus();
}

export function mockPerformanceSystemInfo(): PerfSystemInfo {
  if (!mockPerfInstalled) throw new Error("性能优化模块尚未安装");
  const total = MOCK_TOTAL_MEMORY;
  const free = MOCK_AVAIL_MEMORY;
  const diskTotal = 1024 * 1024 ** 3;
  const diskFree = Math.round(340 * 1024 ** 3);
  const disks = [
    {
      drive: "C:",
      totalBytes: diskTotal,
      freeBytes: diskFree,
      usedBytes: diskTotal - diskFree,
      system: true,
    },
    {
      drive: "D:",
      totalBytes: Math.round(1.8 * 1024 ** 4),
      freeBytes: Math.round(0.9 * 1024 ** 4),
      usedBytes: Math.round(0.9 * 1024 ** 4),
      system: false,
    },
  ];
  const history = [94, 92, 95, 90, 88, 93, 94].map((score, index, list) => ({
    at: Date.now() - (list.length - 1 - index) * 86_400_000,
    score,
  }));
  return {
    memory: {
      totalBytes: total,
      freeBytes: free,
      usedBytes: total - free,
      commitUsedBytes: Math.round(18.6 * 1024 ** 3),
      commitTotalBytes: Math.round(36 * 1024 ** 3),
    },
    cpu: { name: "AMD Ryzen 7 7840HS", logical: 16, usagePercent: 23 },
    disk: disks[0],
    disks,
    physicalDisks: [
      { name: "NVMe SSD 1TB", mediaType: "SSD", health: "Healthy", sizeBytes: Math.round(953 * 1024 ** 3) },
      { name: "SATA SSD 2TB", mediaType: "SSD", health: "Healthy", sizeBytes: Math.round(1.82 * 1024 ** 4) },
    ],
    hogs: [
      { pid: 4820, name: "chrome", cpuPercent: 18, memoryBytes: Math.round(1.6 * 1024 ** 3), protected: false },
      { pid: 9120, name: "trae", cpuPercent: 12, memoryBytes: Math.round(1.1 * 1024 ** 3), protected: false },
      { pid: 1332, name: "dwm", cpuPercent: 6, memoryBytes: Math.round(68 * 1024 ** 2), protected: true },
      { pid: 6120, name: "wechat", cpuPercent: 4, memoryBytes: Math.round(420 * 1024 ** 2), protected: false },
      { pid: 788, name: "svchost", cpuPercent: 2, memoryBytes: Math.round(24 * 1024 ** 2), protected: true },
    ],
    power: mockPowerInfo(),
    os: {
      caption: "Windows 11 专业版",
      version: "23H2",
      build: "22631",
      uptimeSeconds: 3 * 86400 + 4 * 3600 + 17 * 60,
    },
    startupTotal: 10,
    startupEnabled: 8,
    score: 87,
    scoreLabel: "状态不错",
    issues: [
      {
        id: "startup",
        title: "启动项偏多",
        detail: "8 / 10 项随登录启动，可按需关闭。",
        severity: "medium",
        points: 6,
      },
    ],
    scoreParts: [
      { id: "memory", label: "内存", points: 26, maxPoints: 30, detail: "已用 72%" },
      { id: "cpu", label: "CPU", points: 20, maxPoints: 20, detail: "占用 23%" },
      { id: "disk", label: "系统盘", points: 21, maxPoints: 25, detail: "C: 已用 67%" },
      { id: "disk_health", label: "磁盘健康", points: 10, maxPoints: 10, detail: "2 块正常" },
      { id: "startup", label: "启动项", points: 9, maxPoints: 15, detail: "8 / 10 启用" },
    ],
    checks: [
      { id: "memory", label: "内存使用", status: "ok", value: "72%", detail: "已用 11.5 GB / 16.0 GB，可用 4.5 GB", action: "background" },
      { id: "commit", label: "提交内存", status: "ok", value: "52%", detail: "已提交 18.6 GB / 36.0 GB（物理内存 + 页面文件）", action: "background" },
      { id: "cpu", label: "CPU 占用", status: "ok", value: "23%", detail: "16 线程 · AMD Ryzen 7 7840HS", action: "background" },
      { id: "disk", label: "系统盘空间", status: "ok", value: "67%", detail: "C: 可用 340.0 GB / 1.0 TB", action: "temp" },
      { id: "other_disks", label: "其他磁盘", status: "ok", value: "D: 50%", detail: "D: 已用 50%", action: "temp" },
      { id: "disk_health", label: "物理磁盘健康", status: "ok", value: "2 块正常", detail: "NVMe SSD 1TB、SATA SSD 2TB", action: "" },
      { id: "startup", label: "开机启动项", status: "warn", value: "8 / 10 启用", detail: "登录 Windows 时自动启动的应用数量", action: "background" },
      { id: "power", label: "电源计划", status: "ok", value: "均衡", detail: "均衡 / 高性能计划适合日常使用。", action: "optimize" },
      { id: "uptime", label: "系统运行时长", status: "ok", value: "3 天 4 小时", detail: "近期重启过，系统缓存处于较新状态。", action: "" },
      { id: "pending_reboot", label: "待重启生效", status: "ok", value: "无", detail: "没有等待重启的更新或文件重命名操作。", action: "" },
      { id: "os", label: "系统版本", status: "ok", value: "Windows 11 专业版 23H2", detail: "构建 22631，可继续接收系统更新。", action: "" },
      { id: "battery", label: "电池状态", status: "ok", value: "86%", detail: "已接通电源", action: "" },
    ],
    battery: {
      present: true,
      acOnline: true,
      percent: 86,
      charging: false,
      timeRemainingMin: null,
    },
    history,
    cleanupTotalBytes: mockPerfCleanTotal,
    cleanupCount: mockPerfCleanCount,
    lastCleanAt: mockPerfCleanAt,
    recentCleans: mockPerfCleanRecords.map((record) => ({ ...record })),
  };
}

function mockOptReady(): boolean {
  return mockPerfInstalled || mockOptimizeInstalled;
}

/** 磁盘占用分析：模拟 C 盘顶层目录、根目录文件与最大文件。 */
export function mockDiskUsage(path?: string): DiskUsageScan {
  const gb = 1024 ** 3;
  const requested = path?.trim().replace(/\//g, "\\").replace(/\\+$/, "");
  const filesBase = {
    totalBytes: 1024 * gb,
    usedBytes: Math.round(684 * gb),
  };
  if (requested && requested.toLowerCase() !== "c:" && requested.toLowerCase() !== "c:\\") {
    const lower = requested.toLowerCase();
    if (lower === "c:\\users") {
      return {
        drive: "C:",
        currentPath: requested,
        ...filesBase,
        entries: [
          { path: `${requested}\\you`, name: "you", bytes: Math.round(286 * gb), files: 386_204, isFile: false },
          { path: `${requested}\\Public`, name: "Public", bytes: Math.round(31 * gb), files: 25_910, isFile: false },
          { path: `${requested}\\Default`, name: "Default", bytes: Math.round(1.2 * gb), files: 1_190, isFile: false },
        ],
        largeFiles: [
          { path: `${requested}\\you\\AppData\\Local\\Docker\\wsl\\data\\ext4.vhdx`, name: "ext4.vhdx", bytes: Math.round(42.6 * gb) },
          { path: `${requested}\\you\\Downloads\\VisualStudioSetup.exe`, name: "VisualStudioSetup.exe", bytes: Math.round(1.9 * gb) },
          { path: `${requested}\\you\\AppData\\Local\\Temp\\d3dscache.bin`, name: "d3dscache.bin", bytes: Math.round(860 * 1024 ** 2) },
        ],
      };
    }
    if (lower === "c:\\windows") {
      return {
        drive: "C:",
        currentPath: requested,
        ...filesBase,
        entries: [
          { path: `${requested}\\WinSxS`, name: "WinSxS", bytes: Math.round(62 * gb), files: 94_210, isFile: false },
          { path: `${requested}\\System32`, name: "System32", bytes: Math.round(29 * gb), files: 66_310, isFile: false },
          { path: `${requested}\\Installer`, name: "Installer", bytes: Math.round(22 * gb), files: 18_402, isFile: false },
          { path: `${requested}\\SoftwareDistribution`, name: "SoftwareDistribution", bytes: Math.round(8.4 * gb), files: 5_201, isFile: false },
          { path: `${requested}\\Temp`, name: "Temp", bytes: Math.round(2.1 * gb), files: 12_004, isFile: false },
        ],
        largeFiles: [
          { path: `${requested}\\System32\\ntoskrnl.exe`, name: "ntoskrnl.exe", bytes: Math.round(12 * 1024 ** 2) },
          { path: `${requested}\\Installer\\cached.msi`, name: "cached.msi", bytes: Math.round(640 * 1024 ** 2) },
        ],
      };
    }
    if (lower.startsWith("c:\\users\\you")) {
      return {
        drive: "C:",
        currentPath: requested,
        ...filesBase,
        entries: [
          { path: `${requested}\\AppData`, name: "AppData", bytes: Math.round(164 * gb), files: 244_013, isFile: false },
          { path: `${requested}\\Downloads`, name: "Downloads", bytes: Math.round(48 * gb), files: 2_411, isFile: false },
          { path: `${requested}\\Documents`, name: "Documents", bytes: Math.round(24 * gb), files: 18_304, isFile: false },
          { path: `${requested}\\Videos`, name: "Videos", bytes: Math.round(18 * gb), files: 112, isFile: false },
        ],
        largeFiles: [
          { path: `${requested}\\AppData\\Local\\Docker\\wsl\\data\\ext4.vhdx`, name: "ext4.vhdx", bytes: Math.round(42.6 * gb) },
          { path: `${requested}\\Downloads\\VisualStudioSetup.exe`, name: "VisualStudioSetup.exe", bytes: Math.round(1.9 * gb) },
        ],
      };
    }
    return {
      drive: "C:",
      currentPath: requested,
      ...filesBase,
      entries: [],
      largeFiles: [],
    };
  }
  return {
    drive: "C:",
    currentPath: "C:\\",
    ...filesBase,
    entries: [
      { path: "C:\\Users", name: "Users", bytes: Math.round(318 * gb), files: 412_309, isFile: false },
      { path: "C:\\Windows", name: "Windows", bytes: Math.round(168 * gb), files: 203_118, isFile: false },
      { path: "C:\\Program Files", name: "Program Files", bytes: Math.round(94 * gb), files: 51_207, isFile: false },
      { path: "C:\\ProgramData", name: "ProgramData", bytes: Math.round(38 * gb), files: 22_601, isFile: false },
      { path: "C:\\Program Files (x86)", name: "Program Files (x86)", bytes: Math.round(26 * gb), files: 15_402, isFile: false },
      { path: "C:\\Windows.old", name: "Windows.old", bytes: Math.round(18.4 * gb), files: 41_209, isFile: false },
      { path: "C:\\pagefile.sys", name: "pagefile.sys", bytes: Math.round(12 * gb), files: 1, isFile: true },
      { path: "C:\\hiberfil.sys", name: "hiberfil.sys", bytes: Math.round(9.2 * gb), files: 1, isFile: true },
      { path: "C:\\swapfile.sys", name: "swapfile.sys", bytes: 0, files: 1, isFile: true },
    ],
    largeFiles: [
      { path: "C:\\Users\\you\\AppData\\Local\\Docker\\wsl\\data\\ext4.vhdx", name: "ext4.vhdx", bytes: Math.round(42.6 * gb) },
      { path: "C:\\pagefile.sys", name: "pagefile.sys", bytes: Math.round(12 * gb) },
      { path: "C:\\hiberfil.sys", name: "hiberfil.sys", bytes: Math.round(9.2 * gb) },
      { path: "C:\\Users\\you\\Downloads\\VisualStudioSetup.exe", name: "VisualStudioSetup.exe", bytes: Math.round(1.9 * gb) },
      { path: "C:\\Users\\you\\AppData\\Local\\Temp\\d3dscache.bin", name: "d3dscache.bin", bytes: Math.round(860 * 1024 ** 2) },
    ],
  };
}

export function mockPerformanceScanTemp(): PerfTempScan {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  const totalBytes = mockTempCategories.reduce((sum, item) => sum + item.bytes, 0);
  const totalFiles = mockTempCategories.reduce((sum, item) => sum + item.files, 0);
  return {
    categories: mockTempCategories.map((item) => ({ ...item })),
    totalBytes,
    totalFiles,
    days: 7,
  };
}

export function mockPerformanceClean(categories: string[]): PerfCleanResult {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  const diskFreeBefore = Math.round(340 * 1024 ** 3);
  const result: PerfCleanResult = {
    freedBytes: 0,
    files: 0,
    failed: 0,
    pendingReboot: 0,
    pendingBytes: 0,
    remainingBytes: 0,
    remainingFiles: 0,
    diskFreeBefore,
    diskFreeAfter: diskFreeBefore,
    categories: [],
  };
  for (const id of categories) {
    const item = mockTempCategories.find((category) => category.id === id);
    if (!item) continue;
    if (!item.accessible) {
      result.failed += 1;
      result.categories.push({
        id: item.id,
        name: item.name,
        freedBytes: 0,
        files: 0,
        failed: 1,
        pendingReboot: 0,
        pendingBytes: 0,
        remainingBytes: item.bytes,
        remainingFiles: item.files,
        error: item.error ?? "无法访问目录",
      });
      result.remainingBytes = (result.remainingBytes ?? 0) + item.bytes;
      result.remainingFiles = (result.remainingFiles ?? 0) + item.files;
      continue;
    }
    // 模拟 Windows 临时目录里少量文件被进程占用：强删后安排重启删除。
    const pending = id === "windowsTemp" ? 3 : 0;
    const bytes = item.bytes;
    const files = item.files;
    // 预览模式模拟三个被占用的临时文件：立即释放的字节数扣除少量待重启文件。
    const pendingBytes = pending > 0 ? Math.min(bytes, pending * 1024 * 1024) : 0;
    const freedBytes = Math.max(0, bytes - pendingBytes);
    result.freedBytes += freedBytes;
    result.pendingBytes = (result.pendingBytes ?? 0) + pendingBytes;
    result.remainingBytes = (result.remainingBytes ?? 0) + pendingBytes;
    result.remainingFiles = (result.remainingFiles ?? 0) + pending;
    result.files += files;
    result.pendingReboot += pending;
    result.categories.push({
      id: item.id,
      name: item.name,
      freedBytes,
      files: files,
      failed: 0,
      pendingReboot: pending,
      pendingBytes,
      remainingBytes: pendingBytes,
      remainingFiles: pending,
      error: null,
    });
    item.bytes = pendingBytes;
    item.files = pending;
  }
  if (result.freedBytes > 0 || result.files > 0) {
    mockPerfCleanTotal += result.freedBytes;
    mockPerfCleanCount += 1;
    mockPerfCleanAt = Date.now();
    mockPerfCleanRecords.unshift({
      at: mockPerfCleanAt,
      freedBytes: result.freedBytes,
      files: result.files,
    });
    mockPerfCleanRecords = mockPerfCleanRecords.slice(0, 10);
  }
  result.diskFreeAfter = diskFreeBefore + result.freedBytes;
  return result;
}

export function mockPerformanceSetPower(guid: string): PerfPowerInfo {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  if (![POWER_SAVER, POWER_BALANCED, POWER_HIGH, POWER_ULTIMATE].includes(guid)) {
    throw new Error("不支持的电源计划");
  }
  mockPowerGuid = guid;
  return mockPowerInfo();
}

export function mockPerformanceFlushDns(): string {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  return "DNS 缓存已刷新";
}

export function mockOptimizePowerStatus(): PerfPowerInfo {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  return mockPowerInfo();
}

let mockHibernateEnabled = true;
const MOCK_HIBERFIL_BYTES = Math.round(9.2 * 1024 ** 3);

export function mockHibernateStatus(): HibernateInfo {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  return {
    enabled: mockHibernateEnabled,
    hiberfilBytes: mockHibernateEnabled ? MOCK_HIBERFIL_BYTES : 0,
    diskFreeBytes: Math.round((mockHibernateEnabled ? 340 : 349.2) * 1024 ** 3),
    elevated: true,
  };
}

export function mockSetHibernate(enabled: boolean): HibernateResult {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  const before = mockHibernateStatus();
  mockHibernateEnabled = enabled;
  const info = mockHibernateStatus();
  const freedBytes = enabled ? 0 : before.hiberfilBytes;
  return {
    info,
    freedBytes,
    message: enabled
      ? "已开启休眠（powercfg /hibernate on）；需要时系统会重新创建 hiberfil.sys"
      : freedBytes > 0
        ? `已关闭休眠并删除 hiberfil.sys，释放约 ${(freedBytes / 1024 ** 3).toFixed(1)} GB；快速启动与混合睡眠也已关闭`
        : "已关闭休眠；快速启动与混合睡眠也已关闭",
  };
}

/* ── 网络优化（预览数据） ─────────────────────────────── */
const DNS_KEY = "qidian.mock.dns.v1";
const MOCK_DNS_PRESETS: Record<
  string,
  { name: string; primary: string; secondary: string }
> = {
  ali: { name: "阿里 DNS", primary: "223.5.5.5", secondary: "223.6.6.6" },
  tencent: { name: "腾讯 DNS", primary: "119.29.29.29", secondary: "119.28.28.28" },
  google: { name: "Google DNS", primary: "8.8.8.8", secondary: "8.8.4.4" },
  cloudflare: { name: "Cloudflare", primary: "1.1.1.1", secondary: "1.0.0.1" },
};
/** 模拟从路由器 DHCP 自动获取的原始 DNS。 */
const MOCK_DNS_ORIGINALS = [{ index: 12, alias: "以太网", servers: ["192.168.1.1"] }];

function mockDnsPreset(): string | null {
  try {
    const value = localStorage.getItem(DNS_KEY);
    return value && value in MOCK_DNS_PRESETS ? value : null;
  } catch {
    return null;
  }
}

export function mockDnsStatus(): DnsStatus {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  const preset = mockDnsPreset();
  if (!preset) {
    return {
      interfaces: MOCK_DNS_ORIGINALS.map((entry) => ({ ...entry, servers: [...entry.servers] })),
      backup: null,
      activePreset: null,
    };
  }
  const def = MOCK_DNS_PRESETS[preset];
  const interfaces = [{ index: 12, alias: "以太网", servers: [def.primary, def.secondary] }];
  return {
    interfaces,
    backup: {
      preset,
      at: Date.now(),
      interfaces: MOCK_DNS_ORIGINALS.map((entry) => ({ ...entry, servers: [...entry.servers] })),
    },
    activePreset: preset,
  };
}

export function mockDnsSet(preset: string): OptimizeOutcome {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  if (preset === "auto") {
    try {
      localStorage.removeItem(DNS_KEY);
    } catch {
      // 存储不可用时只在本次会话生效
    }
    return {
      changed: [],
      skipped: [],
      message: "已将网络适配器的 DNS 恢复为自动获取（DHCP），原配置已备份，随时可还原",
      elevated: true,
      cancelled: false,
    };
  }
  const def = MOCK_DNS_PRESETS[preset];
  if (!def) {
    return {
      changed: [],
      skipped: [],
      message: `未知的 DNS 预设：${preset}`,
      elevated: true,
      cancelled: true,
    };
  }
  try {
    localStorage.setItem(DNS_KEY, preset);
  } catch {
    // 存储不可用时只在本次会话生效
  }
  return {
    changed: [],
    skipped: [],
    message: `已将网络适配器的 DNS 切换到${def.name}（${def.primary} / ${def.secondary}），回读校验通过，原配置已备份，随时可还原`,
    elevated: true,
    cancelled: false,
  };
}

export function mockDnsRestore(): OptimizeOutcome {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  const preset = mockDnsPreset();
  if (!preset) {
    return {
      changed: [],
      skipped: [],
      message: "没有找到可还原的 DNS 备份（尚未切换过公共 DNS）",
      elevated: true,
      cancelled: true,
    };
  }
  try {
    localStorage.removeItem(DNS_KEY);
  } catch {
    // 忽略
  }
  return {
    changed: [],
    skipped: [],
    message: "已把网络适配器的 DNS 写回原配置（自动获取）；备份已清除",
    elevated: true,
    cancelled: false,
  };
}

export function mockNetworkDiag(): DiagReport {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  const ping = (target: string, label: string, base: number) => ({
    target,
    label,
    ok: true,
    ms: base + Math.floor(Math.random() * 14),
  });
  return {
    probes: [
      ping("223.5.5.5", "阿里 DNS", 26),
      ping("119.29.29.29", "腾讯 DNS", 32),
      ping("8.8.8.8", "Google DNS", 128),
      {
        target: "resolve",
        label: "域名解析 www.baidu.com",
        ok: true,
        ms: 12 + Math.floor(Math.random() * 18),
      },
    ],
  };
}

export function mockDnsBenchmark(): DnsBenchmarkReport {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  const bases: Record<string, number> = { ali: 24, tencent: 31, google: 132, cloudflare: 158 };
  const entries = Object.entries(MOCK_DNS_PRESETS).map(([id, def]) => {
    const ms = bases[id] + Math.floor(Math.random() * 12);
    return {
      id,
      name: def.name,
      primary: def.primary,
      secondary: def.secondary,
      ok: true,
      ms,
      success: 3,
      total: 3,
      error: null,
    };
  });
  return { entries };
}

/* ── 一键优化（预览数据） ─────────────────────────────── */
interface MockOptimizeRecord {
  applied: boolean;
  backedUp: boolean;
}

interface MockOptimizeDef {
  id: string;
  group: "safe" | "advanced";
  name: string;
  description: string;
  risk: "safe" | "caution";
  hive: string;
  path: string;
  valueName: string;
  target: number;
  requiresAdmin: boolean;
  applies: string;
  minBuild: number;
  /** 模拟“外部程序改过”的初始值 */
  preset?: number;
}

const OPTIMIZE_KEY = "qidian.mock.optimize.v1";
/** 预览环境模拟 Windows 11 23H2，用来展示“当前系统不适用”的项。 */
const MOCK_WINDOWS_BUILD = 22631;

const MOCK_OPTIMIZE_DEFS: MockOptimizeDef[] = [
  { id: "telemetry", group: "safe", name: "限制诊断数据上传", description: "把遥测级别设为当前版本允许的最低值：企业/教育版为「安全」，家庭/专业版系统只接受「必需」。", risk: "safe", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection", valueName: "AllowTelemetry", target: 0, requiresAdmin: true, applies: "重启后生效", minBuild: 10240, preset: 1 },
  { id: "activity-history", group: "safe", name: "关闭活动历史记录", description: "停止向云端上传时间线活动，同时关闭本机活动历史采集。", risk: "safe", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\System", valueName: "PublishUserActivities", target: 0, requiresAdmin: true, applies: "重新登录后生效", minBuild: 10240, preset: 1 },
  { id: "consumer-features", group: "safe", name: "阻止推荐应用自动安装", description: "关闭「消费者体验」自动推送与安装推广应用；已安装的应用不受影响。", risk: "safe", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent", valueName: "DisableWindowsConsumerFeatures", target: 1, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "copilot", group: "safe", name: "关闭任务栏 Copilot", description: "隐藏任务栏 Copilot 入口并关闭其侧边栏；Windows 11 23H2 及以上有效。", risk: "safe", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsCopilot", valueName: "TurnOffWindowsCopilot", target: 1, requiresAdmin: true, applies: "重启资源管理器后生效", minBuild: 22621 },
  { id: "search-suggestions", group: "safe", name: "关闭搜索框网络建议", description: "搜索不再向微软请求联网建议与热门内容，只搜索本机应用和文件。", risk: "safe", hive: "HKCU", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\Explorer", valueName: "DisableSearchBoxSuggestions", target: 1, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "advertising-id", group: "safe", name: "关闭广告 ID", description: "禁用用于个性化广告的用户标识，减少跨应用广告追踪。", risk: "safe", hive: "HKCU", path: "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo", valueName: "Enabled", target: 0, requiresAdmin: false, applies: "立即生效", minBuild: 10240 },
  { id: "start-recommendations", group: "safe", name: "关闭开始菜单推荐", description: "隐藏开始菜单「推荐」区域的个性化建议，已固定与最近使用的应用保留。", risk: "safe", hive: "HKCU", path: "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", valueName: "Start_IrisRecommendations", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 22000 },
  { id: "lock-screen-notifications", group: "safe", name: "关闭锁屏应用通知", description: "锁屏界面不再显示应用的通知与提醒；解锁后的通知中心不受影响。", risk: "safe", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\System", valueName: "DisableLockScreenAppNotifications", target: 1, requiresAdmin: true, applies: "重新登录后生效", minBuild: 10240 },
  { id: "recent-docs", group: "safe", name: "关闭最近文档与跳转列表", description: "开始菜单与任务栏不再显示最近打开的文档；「快速访问」里的最近文件也会清空。", risk: "safe", hive: "HKCU", path: "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", valueName: "ShowRecentDocuments", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "wifi-sense", group: "safe", name: "关闭 WiFi 感知共享", description: "不再把 WiFi 密码分享给联系人，也不自动连接公开热点；参考 Winhance 的 WiFi-Sense 项。", risk: "safe", hive: "HKLM", path: "Software\\Microsoft\\PolicyManager\\default\\WiFi\\AllowWiFiHotSpotReporting", valueName: "Value", target: 0, requiresAdmin: true, applies: "重新登录后生效", minBuild: 10240 },
  { id: "error-reporting", group: "safe", name: "关闭 Windows 错误报告", description: "崩溃与错误信息不再自动上报微软；不影响系统正常运行。", risk: "safe", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\Windows Error Reporting", valueName: "Disabled", target: 1, requiresAdmin: true, applies: "立即生效", minBuild: 10240 },
  { id: "remote-assistance", group: "safe", name: "关闭远程协助", description: "禁止他人通过远程协助连接本机提供支持，减少被远程入侵的入口。", risk: "safe", hive: "HKLM", path: "SYSTEM\\CurrentControlSet\\Control\\Remote Assistance", valueName: "fAllowToGetHelp", target: 0, requiresAdmin: true, applies: "立即生效", minBuild: 10240 },
  { id: "content-delivery", group: "safe", name: "关闭推广内容推送", description: "关闭“内容交付”，Windows 不再推送促销内容与建议安装的应用。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", valueName: "ContentDeliveryAllowed", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "subscribed-content", group: "safe", name: "关闭订阅推送", description: "关闭微软与合作伙伴的“订阅内容”推送，减少系统内的推广信息。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", valueName: "SubscribedContentEnabled", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "soft-landing", group: "safe", name: "关闭新功能引导弹窗", description: "关闭“软着陆”体验，系统不再在使用过程中弹窗介绍新功能。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", valueName: "SoftLandingEnabled", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "oem-preinstalled-apps", group: "safe", name: "关闭 OEM 预装应用", description: "防止厂商（OEM）自动向系统推送预装与捆绑应用。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", valueName: "OemPreInstalledAppsEnabled", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "preinstalled-apps", group: "safe", name: "关闭建议应用安装", description: "Windows 不再自动安装“建议应用”；已装应用不受影响。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", valueName: "PreInstalledAppsEnabled", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "silent-installed-apps", group: "safe", name: "关闭后台静默安装", description: "应用不能在后台被静默安装，需要安装时都会先经过你确认。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", valueName: "SilentInstalledAppsEnabled", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "rotating-lock-screen", group: "safe", name: "关闭锁屏轮播", description: "锁屏不再轮播 Windows 聚焦（Spotlight）图片，使用静态背景。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", valueName: "RotatingLockScreenEnabled", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "sound-startup", group: "safe", name: "关闭开机启动音", description: "Windows 开机时不再播放启动提示音；参考 Winhance 的 Sound 优化项。", risk: "safe", hive: "HKLM", path: "Software\\Microsoft\\Windows\\CurrentVersion\\Authentication\\LogonUI\\BootAnimation", valueName: "DisableStartupSound", target: 1, requiresAdmin: true, applies: "下次开机生效", minBuild: 17763 },
  { id: "notif-welcome", group: "safe", name: "关闭更新后欢迎体验", description: "系统更新完成或登录后不再弹出「欢迎体验」介绍页；参考 Winhance 的通知优化项。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", valueName: "SubscribedContent-310093Enabled", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "notif-setup-suggestions", group: "safe", name: "关闭完成设置建议", description: "不再提示「完成设备设置」之类的引导建议，减少通知打扰。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\UserProfileEngagement", valueName: "ScoobeSystemSettingEnabled", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "notif-tips", group: "safe", name: "关闭使用提示与建议通知", description: "不再推送「获取使用提示和建议」类通知，界面更安静。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", valueName: "SubscribedContent-338389Enabled", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "notif-pane-suggestions", group: "safe", name: "关闭通知中心建议", description: "通知中心不再显示系统给出的建议卡片，只保留真实通知。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", valueName: "SystemPaneSuggestionsEnabled", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "notif-capability-access", group: "safe", name: "关闭权限请求通知", description: "应用申请摄像头、麦克风等系统权限时不再弹系统级通知（权限本身不受影响）。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings\\Windows.SystemToast.CapabilityAccess", valueName: "Enabled", target: 0, requiresAdmin: false, applies: "立即生效", minBuild: 10240 },
  { id: "notif-startup-app", group: "safe", name: "关闭启动应用通知", description: "有应用被加入开机启动项时不再弹「已启动」通知，减少打扰。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings\\Windows.SystemToast.StartupApp", valueName: "Enabled", target: 0, requiresAdmin: false, applies: "立即生效", minBuild: 10240 },
  { id: "notif-sound", group: "safe", name: "关闭通知声音", description: "收到通知时不再播放提示音，静音场景更省心；桌面下方横幅仍正常显示。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings", valueName: "NOC_GLOBAL_SETTING_ALLOW_NOTIFICATION_SOUND", target: 0, requiresAdmin: false, applies: "立即生效", minBuild: 10240 },
  { id: "driver-coinstallers", group: "safe", name: "禁用驱动配套软件", description: "插入新设备时不再自动安装厂商捆绑软件（如打印机工具、外设驱动套件），只装标准驱动；参考 Winhance 的 Driver Co-Installers 项。", risk: "safe", hive: "HKLM", path: "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Device Installer", valueName: "DisableCoInstallers", target: 1, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "update-restart-asap", group: "safe", name: "关闭更新后尽快重启", description: "系统更新安装完成后不再「尽快重启」，避免自动重启打断工作。", risk: "safe", hive: "HKLM", path: "Software\\Microsoft\\WindowsUpdate\\UX\\Settings", valueName: "IsExpedited", target: 0, requiresAdmin: true, applies: "立即生效", minBuild: 10240 },
  { id: "update-autoreboot", group: "safe", name: "登录时禁止自动重启", description: "有用户登录时，Windows 更新不再自动重启电脑，重启前会先等你确认。", risk: "safe", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate\\AU", valueName: "NoAutoRebootWithLoggedOnUsers", target: 1, requiresAdmin: true, applies: "立即生效", minBuild: 10240 },
  { id: "delivery-optimization", group: "safe", name: "关闭更新 P2P 分发", description: "Windows 更新不再通过 P2P 从局域网或互联网其他电脑下载，节省带宽与磁盘写入；仍可正常从微软服务器更新。", risk: "safe", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization", valueName: "DODownloadMode", target: 99, requiresAdmin: true, applies: "立即生效", minBuild: 10240 },
  { id: "voice-activation", group: "safe", name: "关闭语音唤醒", description: "关闭「嘿 Cortana/语音唤醒」后台监听，应用无法通过语音命令唤醒；麦克风按需使用不受影响。", risk: "safe", hive: "HKLM", path: "Software\\Microsoft\\Windows\\CurrentVersion\\SpeechOneCore\\Settings", valueName: "AgentActivationEnabled", target: 0, requiresAdmin: true, applies: "重新登录后生效", minBuild: 10240 },
  { id: "whole-fs-search", group: "safe", name: "关闭全盘搜索", description: "文件搜索只查已建立索引的位置，不再实时遍历整个磁盘，显著减少磁盘活动；索引外文件仍可手动定位。", risk: "safe", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Search\\Preferences", valueName: "WholeFileSystem", target: 0, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "system-responsiveness", group: "advanced", name: "提高前台响应优先", description: "把系统后台线程可占用的 CPU 时间从 20% 降到 10%，游戏与前台应用响应更跟手；参考 Winhance 的 System Responsiveness 项。", risk: "caution", hive: "HKLM", path: "System\\CurrentControlSet\\Control\\PriorityControl", valueName: "SystemResponsiveness", target: 10, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "power-throttling", group: "advanced", name: "关闭后台电源节流", description: "禁止 Windows 对后台进程进行 CPU 节流，满载运行更稳定；笔记本续航会略有下降。", risk: "caution", hive: "HKLM", path: "SYSTEM\\CurrentControlSet\\Control\\Power\\PowerThrottling", valueName: "PowerThrottlingOff", target: 1, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "visual-effects", group: "advanced", name: "关闭动画特效", description: "把视觉效果切换为「最佳性能」：关闭窗口动画、淡入淡出与菜单动画，界面响应立刻变快；参考 WinUtil / Optimizer 的性能优化项。", risk: "caution", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects", valueName: "VisualFXSetting", target: 2, requiresAdmin: false, applies: "重启资源管理器后生效", minBuild: 10240 },
  { id: "transparency", group: "advanced", name: "关闭透明与毛玻璃效果", description: "关闭任务栏与窗口的透明/毛玻璃（Mica）效果，降低图形渲染负担；Win10/11 通用。", risk: "caution", hive: "HKCU", path: "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", valueName: "EnableTransparency", target: 0, requiresAdmin: false, applies: "立即生效", minBuild: 10240 },
  { id: "network-throttling", group: "safe", name: "调整 QoS 预留带宽策略", description: "关闭 QoS 策略里的后台预留带宽限制；仅在配置了 QoS 策略时可能有效，普通网络环境下提升有限，不建议作为首选优化项。", risk: "safe", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\Psched", valueName: "NonBestEffortLimit", target: 0, requiresAdmin: true, applies: "立即生效", minBuild: 10240 },
  { id: "svc-diagtrack", group: "advanced", name: "禁用诊断跟踪服务", description: "禁用 DiagTrack（Connected User Experiences and Telemetry）服务，彻底停止遥测后台进程；比策略限制更省资源。", risk: "caution", hive: "HKLM", path: "SYSTEM\\CurrentControlSet\\Services\\DiagTrack", valueName: "Start", target: 4, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "svc-pcasvc", group: "advanced", name: "禁用程序兼容性助手", description: "禁用 PcaSvc（Program Compatibility Assistant Service），减少程序启动时被它扫描的开销。", risk: "caution", hive: "HKLM", path: "SYSTEM\\CurrentControlSet\\Services\\PcaSvc", valueName: "Start", target: 4, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "svc-dmwappush", group: "advanced", name: "禁用设备管理推送服务", description: "禁用 dmwappushservice（Device Management WAP Push），停止常驻推送通道，减少后台进程与网络活动。", risk: "caution", hive: "HKLM", path: "SYSTEM\\CurrentControlSet\\Services\\dmwappushservice", valueName: "Start", target: 4, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "svc-retail-demo", group: "advanced", name: "禁用零售演示服务", description: "禁用 RetailDemo（零售演示）服务，普通家用电脑完全不需要。", risk: "caution", hive: "HKLM", path: "SYSTEM\\CurrentControlSet\\Services\\RetailDemo", valueName: "Start", target: 4, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "svc-fax", group: "advanced", name: "禁用传真服务", description: "禁用 Fax（传真）服务，不使用传真功能的机器可安全关闭。", risk: "caution", hive: "HKLM", path: "SYSTEM\\CurrentControlSet\\Services\\Fax", valueName: "Start", target: 4, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "svc-wmp-network", group: "advanced", name: "禁用媒体网络共享服务", description: "禁用 WMPNetworkSvc（Windows Media Player 网络共享），不使用家庭媒体共享可安全关闭。", risk: "caution", hive: "HKLM", path: "SYSTEM\\CurrentControlSet\\Services\\WMPNetworkSvc", valueName: "Start", target: 4, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "svc-maps-broker", group: "advanced", name: "禁用地图下载服务", description: "禁用 MapsBroker（地图下载）服务，不常用系统地图应用可安全关闭。", risk: "caution", hive: "HKLM", path: "SYSTEM\\CurrentControlSet\\Services\\MapsBroker", valueName: "Start", target: 4, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "svc-geolocation", group: "advanced", name: "禁用地理定位服务", description: "禁用 lfsvc（地理定位）服务，不依赖定位功能的应用可安全关闭。", risk: "caution", hive: "HKLM", path: "SYSTEM\\CurrentControlSet\\Services\\lfsvc", valueName: "Start", target: 4, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "svc-cdp", group: "advanced", name: "禁用连接设备平台", description: "禁用 CDPSvc（Connected Devices Platform），停止跨设备同步与周边设备发现；部分同步功能会失效。", risk: "caution", hive: "HKLM", path: "SYSTEM\\CurrentControlSet\\Services\\CDPSvc", valueName: "Start", target: 4, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
  { id: "widgets", group: "advanced", name: "关闭小组件资讯流", description: "关闭任务栏小组件与新闻推送；需要天气卡片时可随时还原。", risk: "caution", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Dsh", valueName: "AllowNewsAndInterests", target: 0, requiresAdmin: true, applies: "重新登录后生效", minBuild: 19041 },
  { id: "recall", group: "advanced", name: "关闭 Recall 截图索引", description: "禁止 Windows 定期截屏并建立可检索的本地索引，仅影响 Copilot+ PC。", risk: "caution", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI", valueName: "DisableAIDataAnalysis", target: 1, requiresAdmin: true, applies: "重启后生效", minBuild: 26100 },
  { id: "game-dvr", group: "advanced", name: "关闭游戏栏后台录制", description: "关闭 Xbox Game Bar 的后台录制与广播，减少少量 CPU 与磁盘写入；手动录屏仍可使用。", risk: "caution", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\GameDVR", valueName: "AllowGameDVR", target: 0, requiresAdmin: true, applies: "重启游戏栏后生效", minBuild: 10240 },
  { id: "driver-updates", group: "advanced", name: "禁止更新自动装驱动", description: "Windows 更新不再自动安装新驱动，避免驱动被偷偷覆盖；仍可手动安装厂商驱动。", risk: "caution", hive: "HKLM", path: "SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate", valueName: "ExcludeWUDriversInQualityUpdate", target: 1, requiresAdmin: true, applies: "重启后生效", minBuild: 10240 },
];

function loadOptimizeRecords(): Record<string, MockOptimizeRecord> {
  try {
    const raw = localStorage.getItem(OPTIMIZE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, MockOptimizeRecord>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveOptimizeRecords(records: Record<string, MockOptimizeRecord>): void {
  try {
    localStorage.setItem(OPTIMIZE_KEY, JSON.stringify(records));
  } catch {
    // 存储不可用时只在本次会话生效
  }
}

/* ── 优化批次与预设（预览数据） ───────────────────────── */
const OPTIMIZE_SESSIONS_KEY = "qidian.mock.optimize.sessions.v1";

/** 固定的演示批次，时间在模块加载时确定，避免每次读取都漂移。 */
const MOCK_DEMO_SESSIONS: OptimizeSession[] = [
  {
    sessionId: "s-demo-2",
    at: Date.now() - 2 * 3600_000,
    itemCount: 6,
    itemIds: ["telemetry", "advertising-id", "notif-sound", "content-delivery", "notif-tips"],
    restored: false,
  },
  {
    sessionId: "s-demo-1",
    at: Date.now() - 3 * 86_400_000,
    itemCount: 4,
    itemIds: ["visual-effects", "transparency", "system-responsiveness", "power-throttling"],
    restored: true,
  },
];

function defaultOptimizeSessions(): OptimizeSession[] {
  return MOCK_DEMO_SESSIONS.map((session) => ({ ...session, itemIds: [...session.itemIds] }));
}

function loadOptimizeSessions(): OptimizeSession[] {
  try {
    const raw = localStorage.getItem(OPTIMIZE_SESSIONS_KEY);
    if (!raw) return defaultOptimizeSessions();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return defaultOptimizeSessions();
    return parsed
      .filter(
        (entry): entry is OptimizeSession =>
          Boolean(entry) &&
          typeof entry === "object" &&
          typeof (entry as OptimizeSession).sessionId === "string",
      )
      .map((entry) => ({
        ...entry,
        itemIds: Array.isArray(entry.itemIds) ? [...entry.itemIds] : [],
      }));
  } catch {
    return defaultOptimizeSessions();
  }
}

function saveOptimizeSessions(sessions: OptimizeSession[]): void {
  try {
    localStorage.setItem(OPTIMIZE_SESSIONS_KEY, JSON.stringify(sessions));
  } catch {
    // 存储不可用时只在本次会话生效
  }
}

/** 预设方案：保守只含低风险项，推荐排除高风险，激进包含全部可用项。 */
export function mockOptimizePresets(): OptimizePreset[] {
  const available = MOCK_OPTIMIZE_DEFS.filter((def) => MOCK_WINDOWS_BUILD >= def.minBuild);
  const low = available.filter((def) => mockOptimizeRisk(def) === "low");
  const medium = available.filter((def) => mockOptimizeRisk(def) !== "high");
  return [
    {
      id: "safe",
      name: "保守",
      description: "只勾选不改系统功能的低风险项，随时可还原。",
      itemIds: low.map((def) => def.id),
      riskMax: "low",
    },
    {
      id: "standard",
      name: "推荐",
      description: "低风险项加少量中等风险项，兼顾隐私与性能。",
      itemIds: medium.map((def) => def.id),
      riskMax: "medium",
    },
    {
      id: "aggressive",
      name: "激进",
      description: "包含关闭系统服务等高风险项，建议先创建系统还原点。",
      itemIds: available.map((def) => def.id),
      riskMax: "high",
    },
  ];
}

export function mockOptimizeSessions(): OptimizeSession[] {
  return loadOptimizeSessions()
    .slice()
    .sort((a, b) => b.at - a.at)
    .map((session) => ({ ...session, itemIds: [...session.itemIds] }));
}

/** 撤销某一批次：还原该批次仍处于已备份状态的项目。 */
export function mockUndoSession(sessionId: string): OptimizeOutcome {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  const sessions = loadOptimizeSessions();
  const session = sessions.find((entry) => entry.sessionId === sessionId);
  if (!session) throw new Error("找不到该优化批次");
  const records = loadOptimizeRecords();
  const changed = session.itemIds.filter((id) => records[id]?.backedUp);
  for (const id of changed) delete records[id];
  saveOptimizeRecords(records);
  session.restored = true;
  saveOptimizeSessions(sessions);
  const items: OptimizeOutcomeItem[] = session.itemIds.map((id) => {
    const ok = changed.includes(id);
    return {
      id,
      ok,
      durationMs: 18 + Math.round(Math.random() * 140),
      reason: ok ? undefined : "该项已还原或没有可还原的备份",
    };
  });
  return {
    changed,
    skipped: [],
    message:
      changed.length > 0
        ? `已撤销该批次的 ${changed.length} 项改动`
        : "该批次没有需要撤销的项目",
    elevated: false,
    cancelled: changed.length === 0,
    items,
    totalMs: items.reduce((sum, entry) => sum + entry.durationMs, 0),
    sessionId,
  };
}

/** 预览环境模拟创建系统还原点。 */
export function mockCreateRestorePoint(): string {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  return `已创建系统还原点「启点优化前 ${new Date().toLocaleString("zh-CN")}」`;
}

export function mockEnableRestoreProtection(): string {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  return "已为本盘开启系统保护";
}

/** 优化项类别，与 Rust 端 `item_category` 保持一致。 */
function optimizeCategoryFor(id: string): "privacy" | "performance" | "services" | "updates" {
  if (
    [
      "telemetry",
      "activity-history",
      "copilot",
      "search-suggestions",
      "advertising-id",
      "start-recommendations",
      "lock-screen-notifications",
      "recent-docs",
      "wifi-sense",
      "error-reporting",
      "remote-assistance",
      "voice-activation",
      "recall",
      "sound-startup",
    ].includes(id) ||
    id.startsWith("notif-")
  ) {
    return "privacy";
  }
  if (id.startsWith("svc-")) return "services";
  if (
    [
      "system-responsiveness",
      "power-throttling",
      "visual-effects",
      "transparency",
      "network-throttling",
      "widgets",
      "game-dvr",
      "whole-fs-search",
    ].includes(id)
  ) {
    return "performance";
  }
  return "updates";
}

/** 把内置定义的 safe/caution 映射为界面使用的低/中/高风险。 */
function mockOptimizeRisk(def: MockOptimizeDef): "low" | "medium" | "high" {
  if (def.risk === "safe") return "low";
  // 关闭后台服务、改变调度优先级影响面更大，标记为高风险。
  return def.id.startsWith("svc-") || def.id === "power-throttling" ? "high" : "medium";
}

function optimizeBenefitFor(id: string): string {
  if (["update-restart-asap", "update-autoreboot", "driver-updates", "driver-coinstallers"].includes(id)) return "updates";
  if (["network-throttling", "delivery-optimization"].includes(id)) return "network";
  if (
    [
      "copilot",
      "search-suggestions",
      "start-recommendations",
      "lock-screen-notifications",
      "recent-docs",
      "content-delivery",
      "subscribed-content",
      "soft-landing",
      "oem-preinstalled-apps",
      "preinstalled-apps",
      "silent-installed-apps",
      "rotating-lock-screen",
      "sound-startup",
      "widgets",
    ].includes(id) ||
    id.startsWith("notif-")
  ) return "quiet";
  if (
    [
      "system-responsiveness",
      "power-throttling",
      "visual-effects",
      "transparency",
      "whole-fs-search",
      "game-dvr",
    ].includes(id) ||
    id.startsWith("svc-")
  ) return "performance";
  return "privacy";
}

function optimizeEffectivenessFor(id: string): string {
  if (
    [
      "visual-effects",
      "transparency",
      "power-throttling",
      "game-dvr",
      "whole-fs-search",
      "svc-diagtrack",
      "svc-dmwappush",
      "widgets",
    ].includes(id)
  ) return "high";
  if (
    [
      "wifi-sense",
      "sound-startup",
      "rotating-lock-screen",
      "soft-landing",
      "network-throttling",
      "oem-preinstalled-apps",
      "voice-activation",
      "recall",
    ].includes(id) ||
    id.startsWith("notif-")
  ) return "low";
  return "medium";
}

const MOCK_OPTIMIZE_RECOMMENDED = new Set([
  "visual-effects",
  "transparency",
  "system-responsiveness",
  "power-throttling",
  "game-dvr",
  "whole-fs-search",
  "widgets",
  "svc-diagtrack",
  "svc-dmwappush",
  "svc-retail-demo",
  "svc-fax",
  "svc-wmp-network",
  "svc-maps-broker",
  "svc-geolocation",
  "delivery-optimization",
  "telemetry",
  "advertising-id",
  "consumer-features",
  "start-recommendations",
  "search-suggestions",
]);

export function mockOptimizeItems(): OptimizeItem[] {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  const records = loadOptimizeRecords();
  return MOCK_OPTIMIZE_DEFS.map((def) => {
    const record = records[def.id];
    const current = record?.applied ? def.target : (def.preset ?? null);
    const state = record?.applied
      ? "applied"
      : current === null
        ? "default"
        : current === def.target
          ? "applied"
          : "custom";
    const available = MOCK_WINDOWS_BUILD >= def.minBuild;
    return {
      id: def.id,
      group: def.group,
      category: optimizeCategoryFor(def.id),
      name: def.name,
      description: def.description,
      risk: mockOptimizeRisk(def),
      impact: def.description,
      requiresRestart: def.applies.includes("重启") || def.applies.includes("开机"),
      requiresAdmin: def.requiresAdmin,
      state,
      backedUp: record?.backedUp ?? false,
      available,
      unavailableReason: available
        ? null
        : `需要 Windows Build ${def.minBuild} 及以上，当前为 ${MOCK_WINDOWS_BUILD}`,
      applies: def.applies,
      benefit: optimizeBenefitFor(def.id),
      effectiveness: optimizeEffectivenessFor(def.id),
      recommended: MOCK_OPTIMIZE_RECOMMENDED.has(def.id),
      values: [
        {
          hive: def.hive,
          path: def.path,
          name: def.valueName,
          target: def.target,
          current,
          error: null,
        },
      ],
    };
  });
}

function mockOptimizeEffectStats(items: OptimizeItem[]): OptimizeEffectStats {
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

export function mockOptimizeApply(ids: string[]): OptimizeOutcome {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  const records = loadOptimizeRecords();
  const items = mockOptimizeItems();
  const effectBefore = mockOptimizeEffectStats(items);
  const changed: string[] = [];
  const skipped: OptimizeOutcome["skipped"] = [];
  const outcomeItems: OptimizeOutcomeItem[] = [];
  const duration = () => 32 + Math.round(Math.random() * 226);
  for (const id of ids) {
    const item = items.find((entry) => entry.id === id);
    if (!item) {
      skipped.push({ id, reason: "未知优化项" });
      outcomeItems.push({ id, ok: false, durationMs: 4, reason: "未知优化项" });
      continue;
    }
    if (!item.available) {
      const reason = item.unavailableReason ?? "当前系统不适用";
      skipped.push({ id, reason });
      outcomeItems.push({ id, ok: false, durationMs: duration(), reason });
      continue;
    }
    if (item.state === "applied") {
      skipped.push({ id, reason: "已是目标值，无需改动" });
      outcomeItems.push({ id, ok: false, durationMs: duration(), reason: "已是目标值，无需改动" });
      continue;
    }
    records[id] = { applied: true, backedUp: true };
    changed.push(id);
    outcomeItems.push({ id, ok: true, durationMs: duration() });
  }
  saveOptimizeRecords(records);
  const sessionId = changed.length > 0 ? `s-${Date.now().toString(36)}` : undefined;
  if (sessionId) {
    const sessions = loadOptimizeSessions();
    sessions.unshift({
      sessionId,
      at: Date.now(),
      itemCount: changed.length,
      itemIds: [...changed],
      restored: false,
    });
    saveOptimizeSessions(sessions);
  }
  const message =
    changed.length > 0
      ? `已优化 ${changed.length} 项，已回读校验${skipped.length > 0 ? `；${skipped.length} 项未改动` : ""}`
      : `没有项目被改动：${skipped[0]?.reason ?? "没有需要变更的项目"}`;
  return {
    changed,
    skipped,
    message,
    elevated: changed.some((id) => MOCK_OPTIMIZE_DEFS.find((def) => def.id === id)?.requiresAdmin),
    cancelled: false,
    items: outcomeItems,
    totalMs: outcomeItems.reduce((sum, entry) => sum + entry.durationMs, 0),
    sessionId,
    effectBefore,
    effectAfter: mockOptimizeEffectStats(mockOptimizeItems()),
  };
}

export function mockOptimizeRestore(ids: string[], all: boolean): OptimizeOutcome {
  if (!mockOptReady()) throw new Error("系统优化模块尚未安装");
  const records = loadOptimizeRecords();
  const effectBefore = mockOptimizeEffectStats(mockOptimizeItems());
  const targets = all
    ? Object.keys(records).filter((id) => records[id].backedUp)
    : ids.filter((id) => records[id]?.backedUp);
  for (const id of targets) delete records[id];
  saveOptimizeRecords(records);
  // 按剩余已备份项刷新批次还原状态。
  const sessions = loadOptimizeSessions();
  for (const session of sessions) {
    session.restored = !session.itemIds.some((id) => records[id]?.backedUp);
  }
  saveOptimizeSessions(sessions);
  return {
    changed: targets,
    skipped: [],
    message: targets.length > 0 ? `已还原 ${targets.length} 项` : "没有可还原的项目",
    elevated: false,
    cancelled: false,
    effectBefore,
    effectAfter: mockOptimizeEffectStats(mockOptimizeItems()),
  };
}

/* ── 内存管理（预览数据） ─────────────────────────────── */
const MOCK_TOTAL_MEMORY = (() => {
  const value = Number(new URLSearchParams(location.search).get("mem"));
  const gb = Number.isFinite(value) && value >= 4 && value <= 512 ? value : 32;
  return Math.round(gb * 1024 ** 3);
})();
const MOCK_GB = 1024 ** 3;
const MOCK_MB = 1024 ** 2;
const MOCK_FOREGROUND_PID = 5620;
const MOCK_AVAIL_MEMORY = Math.round(MOCK_TOTAL_MEMORY * 0.42);
let mockAvailMemory = MOCK_AVAIL_MEMORY;

function mockSmartThresholds(total: number): [number, number] {
  const gb = total / MOCK_GB;
  if (gb <= 0) return [85, 60];
  const points: [number, number, number][] = [
    [8, 80, 50],
    [12, 82, 52],
    [16, 85, 55],
    [24, 87, 60],
    [32, 88, 62],
    [64, 90, 65],
    [128, 90, 70],
  ];
  if (gb <= points[0][0]) return [points[0][1], points[0][2]];
  const last = points[points.length - 1];
  if (gb >= last[0]) return [last[1], last[2]];
  for (let i = 0; i < points.length - 1; i += 1) {
    const [x0, low0, rec0] = points[i];
    const [x1, low1, rec1] = points[i + 1];
    if (gb <= x1) {
      const t = (gb - x0) / (x1 - x0);
      const low = Math.round(low0 + (low1 - low0) * t);
      const recover = Math.min(Math.round(rec0 + (rec1 - rec0) * t), low - 20);
      return [low, recover];
    }
  }
  return [last[1], last[2]];
}

let mockMemoryLow = false;
let mockWorkingSet = 132 * MOCK_MB;
let mockMemoryHistory: MemoryLastAction[] = [];
let mockMemoryTotalReleased = 184 * MOCK_MB;
let mockMemoryTodayReleased = 96 * MOCK_MB;
let mockMemoryAdjustCount = 7;
let mockSeries: MemorySeriesPoint[] = [];
let mockDecision: MemoryPolicyDecision | null = null;
let mockLastTrim: MemoryTrimReport | null = null;
let mockMemoryWeek: MemoryDayStat[] = [];
const mockTrimHistory = new Map<string, { lastAt: number; yield: number }>();

function mockLocalDayKey(at: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function mockEnsureWeek(now: number): MemoryDayStat[] {
  if (!mockMemoryWeek.length) {
    const releases = [420, 760, 0, 980, 310, 640, 0];
    const peaks = [76, 82, 71, 88, 79, 84, 72];
    const trims = [2, 4, 0, 6, 1, 3, 0];
    for (let index = 0; index < 7; index += 1) {
      const at = now - (6 - index) * 86_400_000;
      mockMemoryWeek.push({
        date: mockLocalDayKey(at),
        releasedBytes: Math.round(releases[index] * MOCK_MB),
        adjustCount: trims[index] + (index % 2),
        trimCount: trims[index],
        peakPercent: peaks[index],
        minAvailBytes: Math.round(MOCK_TOTAL_MEMORY * (0.12 + index * 0.01)),
        today: index === 6,
      });
    }
  }
  return mockMemoryWeek;
}

function mockNormalizeKey(raw: string): string {
  return raw.trim().replace(/\.exe$/i, "").toLowerCase();
}

function mockMemorySettings(): Settings {
  try {
    const raw = localStorage.getItem("qidian.settings.v1");
    if (!raw) return cloneSettings(DEFAULT_SETTINGS);
    const incoming = JSON.parse(raw) as Partial<Settings>;
    const merged = { ...cloneSettings(DEFAULT_SETTINGS), ...incoming };
    if (!["gentle", "balanced", "deep"].includes(merged.memoryTrimDepth)) {
      merged.memoryTrimDepth = "balanced";
    }
    if (![0, 30, 60, 120, 240].includes(Number(merged.memoryScheduledTrimMin))) {
      merged.memoryScheduledTrimMin = 0;
    } else {
      merged.memoryScheduledTrimMin = Number(merged.memoryScheduledTrimMin);
    }
    merged.memorySkipApps = Array.isArray(merged.memorySkipApps)
      ? [...new Set(merged.memorySkipApps.map((item) => mockNormalizeKey(String(item))).filter(Boolean))]
      : [];
    return merged;
  } catch {
    return cloneSettings(DEFAULT_SETTINGS);
  }
}

function mockClamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function mockRound1(value: number): number {
  return Math.round(value * 10) / 10;
}

function mockReserveBytes(total: number): number {
  if (total <= 0) return 0;
  return Math.round(mockClamp(total * 0.08, MOCK_GB, 3 * MOCK_GB));
}

interface MockTrend {
  slope: number;
  confidence: number;
  trend: "rising" | "falling" | "stable";
  forecast: number;
}

function mockAnalyzeTrend(now: number, usedNow: number): MockTrend {
  const cutoff = now - 5 * 60_000;
  const points = mockSeries
    .filter((sample) => sample.at >= cutoff && sample.at <= now)
    .map((sample) => ({
      x: sample.at / 1000,
      y: sample.used,
      weight: Math.pow(0.5, Math.max(0, now - sample.at) / 1000 / 120),
    }));
  if (points.length < 2) {
    return { slope: 0, confidence: 0, trend: "stable", forecast: Math.round(usedNow) };
  }
  const span = points[points.length - 1].x - points[0].x;
  if (span < 10) {
    return { slope: 0, confidence: 0, trend: "stable", forecast: Math.round(usedNow) };
  }
  const totalWeight = points.reduce((sum, point) => sum + point.weight, 0);
  if (totalWeight <= 1e-9) {
    return { slope: 0, confidence: 0, trend: "stable", forecast: Math.round(usedNow) };
  }
  const meanX = points.reduce((sum, point) => sum + point.x * point.weight, 0) / totalWeight;
  const meanY = points.reduce((sum, point) => sum + point.y * point.weight, 0) / totalWeight;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const point of points) {
    const dx = point.x - meanX;
    const dy = point.y - meanY;
    sxx += point.weight * dx * dx;
    sxy += point.weight * dx * dy;
    syy += point.weight * dy * dy;
  }
  if (sxx <= 1e-9) {
    return { slope: 0, confidence: 0, trend: "stable", forecast: Math.round(usedNow) };
  }
  const slope = mockClamp((sxy / sxx) * 60, -30, 30);
  const countFactor = mockClamp((points.length - 1) / 5, 0.35, 1);
  const confidence =
    points.length >= 3 && syy > 1e-9
      ? Math.round(mockClamp((sxy * sxy) / (sxx * syy), 0, 1) * countFactor * 100)
      : 0;
  const trend = slope > 0.6 ? "rising" : slope < -0.6 ? "falling" : "stable";
  const forecast = Math.round(mockClamp(usedNow + slope, 0, 100));
  return { slope, confidence, trend, forecast };
}

interface MockPressure {
  score: number;
  level: "ample" | "balanced" | "strained" | "critical";
  components: MemoryPressureComponents;
  forecastUsed: number;
  trendGuard: boolean;
  canRecover: boolean;
}

function mockEvaluatePressure(
  settings: Settings,
  used: number,
  low: number,
  recover: number,
  commitUsed: number,
  trend: MockTrend,
): MockPressure {
  const reserve = mockReserveBytes(MOCK_TOTAL_MEMORY);
  const span = Math.max(low - recover, 5);
  const thresholdRaw = mockClamp(((used - recover) / span) * 100, 0, 100);
  const absoluteRaw = low > 0 ? mockClamp((used / low) * 100, 0, 100) : 0;
  const headroomRaw =
    reserve > 0 ? mockClamp(((reserve - mockAvailMemory) / reserve) * 100, 0, 100) : 0;
  const commitRaw = mockClamp(((commitUsed - 55) / (92 - 55)) * 100, 0, 100);
  const predictive = settings.memoryPredictive;
  const risingReliable = predictive && trend.slope > 0 && trend.confidence >= 35;
  const trendRaw = risingReliable
    ? mockClamp(((mockClamp(used + trend.slope, 0, 100) - used) / span) * 12, 0, 12) *
      (trend.confidence / 100)
    : 0;
  let score = Math.round(
    mockClamp(
      0.62 * thresholdRaw + 0.14 * absoluteRaw + 0.12 * headroomRaw + 0.12 * commitRaw + trendRaw,
      0,
      100,
    ),
  );
  const emergency =
    MOCK_TOTAL_MEMORY > 0 && mockAvailMemory <= Math.max(MOCK_TOTAL_MEMORY / 20, MOCK_GB);
  if (used >= low) score = Math.max(score, 76);
  if (emergency) score = Math.max(score, 90);
  score = Math.min(score, 100);
  const level =
    score >= 75 ? "critical" : score >= 50 ? "strained" : score >= 25 ? "balanced" : "ample";
  const forecastUsed = Math.round(mockClamp(used + trend.slope, 0, 100));
  const trendGuard =
    predictive &&
    trend.trend === "rising" &&
    trend.confidence >= 35 &&
    used < low &&
    forecastUsed >= low &&
    used >= recover + span * 0.25;
  const recovered =
    !emergency &&
    mockAvailMemory >= Math.max(MOCK_TOTAL_MEMORY / 12, 1.5 * MOCK_GB) &&
    used <= recover &&
    score <= 30;
  return {
    score,
    level,
    components: {
      threshold: Math.round(thresholdRaw),
      absolute: Math.round(absoluteRaw),
      headroom: Math.round(headroomRaw),
      commit: Math.round(commitRaw),
      trend: Math.round(trendRaw),
    },
    forecastUsed,
    trendGuard,
    canRecover: recovered,
  };
}

function mockAdaptiveInterval(
  settings: Settings,
  pressure: MockPressure,
  trend: MockTrend,
): number {
  const base = mockClamp(settings.memoryIntervalSec, 15, 300);
  if (!settings.memoryAdaptiveInterval) return base;
  const confidentRising = trend.trend === "rising" && trend.confidence >= 35;
  if (pressure.score >= 75 || pressure.trendGuard) return 15;
  if (pressure.score >= 50) return 30;
  if (pressure.score >= 25) return confidentRising ? 30 : mockClamp(base, 30, 60);
  return confidentRising ? mockClamp(base, 30, 60) : mockClamp(base, 120, 300);
}

function mockEnsureSeries(now: number, used: number, score: number): void {
  if (!mockSeries.length) {
    const base = Math.max(0, Math.min(100, used));
    for (let index = 18; index >= 0; index -= 1) {
      const at = now - index * 12_000;
      const wave = Math.sin(index * 0.62) * 1.4 - (index === 0 ? 0 : 0.2 * Math.cos(index * 0.3));
      const value = Math.round(mockClamp(base + wave, 0, 100));
      mockSeries.push({ at, used: value, score: Math.max(0, score - (index > 8 ? 2 : 0)) });
    }
  }
  const last = mockSeries[mockSeries.length - 1];
  if (now - last.at >= 5_000) {
    mockSeries.push({ at: now, used: Math.round(used), score });
  } else {
    last.at = now;
    last.used = Math.round(used);
    last.score = score;
  }
  const cutoff = now - 5 * 60_000;
  mockSeries = mockSeries.filter((sample) => sample.at >= cutoff).slice(-96);
}

export function mockMemoryStatus(): MemoryStatus {
  const settings = mockMemorySettings();
  const now = Date.now();
  const total = MOCK_TOTAL_MEMORY;
  const used = Math.round(((total - mockAvailMemory) / total) * 100);
  const smart = settings.memorySmartThresholds;
  const [effectiveLow, effectiveRecover] = smart
    ? mockSmartThresholds(total)
    : [settings.memoryLowPercent, settings.memoryRecoverPercent];
  const commitTotal = Math.round(total * 1.6);
  const commitAvail = Math.round(total * 0.9);
  const commitUsed = Math.round(((commitTotal - commitAvail) / commitTotal) * 100);
  const pressure = mockEvaluatePressure(
    settings,
    used,
    effectiveLow,
    effectiveRecover,
    commitUsed,
    { slope: 0, confidence: 0, trend: "stable", forecast: used },
  );
  mockEnsureSeries(now, used, pressure.score);
  const trend = mockAnalyzeTrend(now, used);
  const evaluated = mockEvaluatePressure(settings, used, effectiveLow, effectiveRecover, commitUsed, trend);
  const reserve = mockReserveBytes(total);
  const level: "low" | "normal" =
    settings.memoryMode === "manual" ? settings.memoryLevel : mockMemoryLow ? "low" : "normal";
  const depth: MemoryTrimDepth = ["gentle", "balanced", "deep"].includes(settings.memoryTrimDepth)
    ? settings.memoryTrimDepth
    : "balanced";
  if (!mockDecision) {
    const trigger =
      used >= effectiveLow
        ? "threshold"
        : evaluated.trendGuard
          ? "predictive"
          : evaluated.canRecover && level === "low"
            ? "recovery"
            : "hold";
    mockDecision = {
      at: now,
      trigger,
      summary:
        trigger === "threshold"
          ? `内存使用率 ${used}% 达到降档阈值 ${effectiveLow}%`
          : trigger === "predictive"
            ? `趋势预测 ${60} 秒后使用率约 ${evaluated.forecastUsed}%，提前评估`
            : trigger === "recovery"
              ? `使用率 ${used}% 回落到恢复阈值 ${effectiveRecover}% 以内`
              : `压力指数 ${evaluated.score}，继续观察`,
      targetLevel: trigger === "threshold" || trigger === "predictive" ? "low" : level,
      changed: false,
      blockedByCooldown: false,
      cooldownRemainingSec: 0,
      nextIntervalSec: mockAdaptiveInterval(settings, evaluated, trend),
    };
  }
  return {
    mode: settings.memoryMode,
    level,
    monitor:
      settings.memoryMode === "manual" ? "off" : settings.memoryMode === "custom" ? "timer" : "event",
    trimWorkingSet: settings.memoryTrimWorkingSet,
    trimScope: settings.memoryTrimScope,
    trimDepth: depth,
    predictive: settings.memoryPredictive,
    idleTrim: settings.memoryIdleTrim,
    scheduledTrimMin: settings.memoryScheduledTrimMin,
    scheduledTrimNextSec:
      settings.memoryMode === "manual" || settings.memoryScheduledTrimMin === 0
        ? 0
        : settings.memoryScheduledTrimMin * 60,
    effectiveIntervalSec: mockAdaptiveInterval(settings, evaluated, trend),
    fullscreenPaused: false,
    powerSource: "ac",
    batteryPercent: null,
    powerAware: settings.memoryPowerAware,
    effectiveLowPercent: effectiveLow,
    effectiveRecoverPercent: effectiveRecover,
    smartThresholds: smart,
    emergencyLow: total > 0 && mockAvailMemory <= Math.max(total / 20, MOCK_GB),
    pressureScore: evaluated.score,
    pressureLevel: evaluated.level,
    pressureComponents: evaluated.components,
    smoothedUsedPercent: used,
    reserveBytes: reserve,
    trend: trend.trend,
    trendSlopePerMin: mockRound1(trend.slope),
    trendConfidence: trend.confidence,
    forecastUsedPercent: evaluated.forecastUsed,
    forecastHorizonSec: 60,
    trendGuard: evaluated.trendGuard,
    canRecover: evaluated.canRecover,
    systemTotalBytes: total,
    systemAvailBytes: mockAvailMemory,
    systemUsedPercent: used,
    systemCommitTotalBytes: commitTotal,
    systemCommitAvailBytes: commitAvail,
    systemCommitUsedPercent: commitUsed,
    commitPressure: false,
    userIdleSeconds: 42,
    selfWorkingSetBytes: mockWorkingSet,
    selfPrivateBytes: Math.round(mockWorkingSet * 1.32),
    series: mockSeries.map((sample) => ({ ...sample })),
    decision: mockDecision ? { ...mockDecision } : null,
    lastTrim: mockLastTrim,
    lastAction: mockMemoryHistory[0] ?? null,
    history: mockMemoryHistory,
    totalReleasedBytes: mockMemoryTotalReleased,
    todayReleasedBytes: mockMemoryTodayReleased,
    todayPeakPercent: Math.max(used, 82),
    todayMinAvailBytes: Math.round(mockAvailMemory * 0.72),
    todayAdjustCount: mockMemoryAdjustCount,
    adjustCount: mockMemoryAdjustCount,
    week: mockEnsureWeek(now).map((day) =>
      day.today
        ? {
            ...day,
            releasedBytes: mockMemoryTodayReleased,
            adjustCount: mockMemoryAdjustCount,
            peakPercent: Math.max(used, 82),
            minAvailBytes: Math.round(mockAvailMemory * 0.72),
          }
        : { ...day },
    ),
  };
}

function pushMockMemoryAction(
  reason: string,
  level: "low" | "normal",
  released: number,
  detail = "",
): void {
  mockMemoryHistory.unshift({
    reason,
    detail,
    at: Date.now(),
    releasedBytes: released,
    level,
  });
  mockMemoryHistory = mockMemoryHistory.slice(0, 8);
  mockMemoryTotalReleased += released;
  mockMemoryTodayReleased += released;
  mockMemoryAdjustCount += 1;
}

interface MockDepthProfile {
  maxApps: number;
  cooldownMs: number;
  minWorkingSet: number;
  targetBytes: number;
}

function mockDepthProfile(depth: MemoryTrimDepth, total: number): MockDepthProfile {
  const scaled = (fraction: number, min: number, max: number) =>
    Math.round(mockClamp(Math.max(total, MOCK_GB) * fraction, min, max));
  if (depth === "gentle") {
    return {
      maxApps: 2,
      cooldownMs: 15 * 60_000,
      minWorkingSet: 96 * MOCK_MB,
      targetBytes: scaled(0.025, 128 * MOCK_MB, 768 * MOCK_MB),
    };
  }
  if (depth === "deep") {
    return {
      maxApps: 8,
      cooldownMs: 5 * 60_000,
      minWorkingSet: 32 * MOCK_MB,
      targetBytes: scaled(0.1, 512 * MOCK_MB, 3 * MOCK_GB),
    };
  }
  return {
    maxApps: 4,
    cooldownMs: 10 * 60_000,
    minWorkingSet: 64 * MOCK_MB,
    targetBytes: scaled(0.05, 256 * MOCK_MB, 1.5 * MOCK_GB),
  };
}

interface MockCandidateInternal extends MemoryCandidate {
  pids: number[];
  eligible: boolean;
  workingSetBytes: number;
}

interface MockPlanInternal {
  depth: MemoryTrimDepth;
  profile: MockDepthProfile;
  candidates: MockCandidateInternal[];
  selected: MockCandidateInternal[];
  expected: number;
}

function mockBuildPlan(settings: Settings): MockPlanInternal {
  const now = Date.now();
  const depth: MemoryTrimDepth = ["gentle", "balanced", "deep"].includes(settings.memoryTrimDepth)
    ? settings.memoryTrimDepth
    : "balanced";
  const profile = mockDepthProfile(depth, MOCK_TOTAL_MEMORY);
  const skip = new Set(settings.memorySkipApps ?? []);
  const foregroundKey =
    mockProcesses
      .filter((process) => process.pid === MOCK_FOREGROUND_PID)
      .map((process) => mockNormalizeKey(process.name))
      .find(Boolean) ?? "";
  const grouped = new Map<string, { pids: number[]; workingSet: number }>();
  for (const process of mockProcesses) {
    if (process.protected || process.pid <= 4) continue;
    const key = mockNormalizeKey(process.name);
    if (!key || ["system", "idle", "registry"].includes(key)) continue;
    const entry = grouped.get(key) ?? { pids: [], workingSet: 0 };
    entry.workingSet += process.memoryBytes;
    if (!entry.pids.includes(process.pid)) entry.pids.push(process.pid);
    grouped.set(key, entry);
  }
  const scale = mockClamp(MOCK_TOTAL_MEMORY * 0.05, 256 * MOCK_MB, 2 * MOCK_GB);
  const candidates: MockCandidateInternal[] = [...grouped.entries()].map(([key, group]) => {
    const record = mockTrimHistory.get(key);
    const cooldownRemainingMs = record
      ? Math.max(0, profile.cooldownMs - (now - record.lastAt))
      : 0;
    const yieldValue = mockClamp(record?.yield ?? 0.45, 0.08, 0.85);
    const sizeNorm = Math.sqrt(mockClamp(group.workingSet / scale, 0, 1));
    const yieldNorm = mockClamp(yieldValue / 0.65, 0, 1);
    const freshness =
      profile.cooldownMs > 0 && cooldownRemainingMs > 0
        ? 0.2 + 0.8 * (1 - mockClamp(cooldownRemainingMs / profile.cooldownMs, 0, 1))
        : 1;
    const priority = Math.round(
      mockClamp((0.6 * sizeNorm + 0.3 * yieldNorm + 0.1 * freshness) * 100, 1, 100),
    );
    const reclaimable = Math.round(group.workingSet * yieldValue);
    const protectedByUser = skip.has(key);
    const inCooldown = cooldownRemainingMs > 0;
    const foreground =
      key === foregroundKey || group.pids.includes(MOCK_FOREGROUND_PID);
    return {
      key,
      pids: group.pids,
      processes: group.pids.length,
      workingSetBytes: group.workingSet,
      reclaimableBytes: reclaimable,
      priority,
      protected: protectedByUser,
      foreground,
      inCooldown,
      cooldownRemainingSec: inCooldown ? Math.ceil(cooldownRemainingMs / 1000) : 0,
      selected: false,
      predictedYieldPercent: Math.round(yieldValue * 100),
      eligible:
        !protectedByUser &&
        !foreground &&
        !inCooldown &&
        group.workingSet >= profile.minWorkingSet,
    };
  });
  candidates.sort(
    (left, right) =>
      right.priority - left.priority ||
      right.reclaimableBytes - left.reclaimableBytes ||
      left.key.localeCompare(right.key),
  );
  const selected: MockCandidateInternal[] = [];
  let expected = 0;
  for (const candidate of candidates) {
    if (!candidate.eligible) continue;
    if (selected.length >= profile.maxApps) break;
    if (selected.length > 0 && expected >= profile.targetBytes) break;
    candidate.selected = true;
    selected.push(candidate);
    expected += candidate.reclaimableBytes;
  }
  return { depth, profile, candidates, selected, expected };
}

export function mockMemoryCandidates(): MemoryCandidatePlan {
  const settings = mockMemorySettings();
  const plan = mockBuildPlan(settings);
  return {
    depth: plan.depth,
    maxApps: plan.profile.maxApps,
    cooldownSec: Math.ceil(plan.profile.cooldownMs / 1000),
    targetBytes: plan.profile.targetBytes,
    candidates: plan.candidates.slice(0, 12).map((candidate) => ({
      key: candidate.key,
      processes: candidate.processes,
      workingSetBytes: candidate.workingSetBytes,
      reclaimableBytes: candidate.reclaimableBytes,
      priority: candidate.priority,
      protected: candidate.protected,
      foreground: candidate.foreground,
      inCooldown: candidate.inCooldown,
      cooldownRemainingSec: candidate.cooldownRemainingSec,
      selected: candidate.selected,
      predictedYieldPercent: candidate.predictedYieldPercent,
    })),
    selectedCount: plan.selected.length,
    estimatedReclaimBytes: plan.expected,
  };
}

export function mockMemoryApply(): MemoryStatus {
  const settings = mockMemorySettings();
  const before = mockMemoryStatus();
  const low = before.effectiveLowPercent;
  const recover = before.effectiveRecoverPercent;
  const used = before.systemUsedPercent;
  let trigger = "hold";
  let target = mockMemoryLow;
  if (settings.memoryMode === "manual") {
    trigger = "manual";
    target = settings.memoryLevel === "low";
  } else if (before.emergencyLow) {
    trigger = "emergency";
    target = true;
  } else if (used >= low) {
    trigger = "threshold";
    target = true;
  } else if (before.trendGuard) {
    trigger = "predictive";
    target = true;
  } else if (before.canRecover) {
    trigger = "recovery";
    target = false;
  }
  const changed = target !== mockMemoryLow;
  mockMemoryLow = target;
  mockWorkingSet = mockMemoryLow ? 76 * MOCK_MB : 132 * MOCK_MB;
  const summary =
    trigger === "threshold"
      ? `内存使用率 ${used}% 达到降档阈值 ${low}%，${changed ? "切换到低占用" : "保持低占用"}`
      : trigger === "predictive"
        ? `趋势预测 ${before.forecastHorizonSec} 秒后使用率约 ${before.forecastUsedPercent}%，将越过降档阈值 ${low}%，提前${changed ? "切换到低占用" : "保持低占用"}`
        : trigger === "recovery"
          ? `使用率 ${used}% 回落到恢复阈值 ${recover}% 以内，安全余量达标，${changed ? "恢复正常档位" : "保持正常档位"}`
          : trigger === "emergency"
            ? "可用内存低于紧急安全线，立即切换到低占用"
            : trigger === "manual"
              ? `手动模式：${changed ? "切换" : "保持"}${mockMemoryLow ? "低占用" : "正常"}档位`
              : `压力指数 ${before.pressureScore}（${before.pressureLevel}），继续观察`;
  mockDecision = {
    at: Date.now(),
    trigger,
    summary,
    targetLevel: target ? "low" : "normal",
    changed,
    blockedByCooldown: false,
    cooldownRemainingSec: 0,
    nextIntervalSec: before.effectiveIntervalSec,
  };
  pushMockMemoryAction(
    "手动检查",
    mockMemoryLow ? "low" : "normal",
    0,
    `压力指数 ${before.pressureScore} · 使用率 ${used}% · 降档阈值 ${low}%`,
  );
  return mockMemoryStatus();
}

export function mockMemoryTrim(): MemoryStatus {
  const settings = mockMemorySettings();
  const now = Date.now();
  const started = performance.now();
  const availBefore = mockAvailMemory;
  const before = mockWorkingSet;
  const depth: MemoryTrimDepth = ["gentle", "balanced", "deep"].includes(settings.memoryTrimDepth)
    ? settings.memoryTrimDepth
    : "balanced";
  const systemRequested = settings.memoryTrimScope === "system";
  const plan = mockBuildPlan(settings);
  mockWorkingSet = Math.min(before, systemRequested ? 48 * MOCK_MB : 72 * MOCK_MB);
  const selfFreed = Math.max(0, before - mockWorkingSet);
  let systemBytes = 0;
  const items: MemoryTrimItem[] = [];
  let trimmedProcesses = 0;
  let trimmedApps = 0;
  if (systemRequested) {
    plan.selected.forEach((candidate, index) => {
      const ratio = mockClamp(
        ((candidate.predictedYieldPercent / 100) * (0.78 + ((index * 7) % 24) / 100)),
        0.05,
        0.85,
      );
      const freed = Math.round(candidate.workingSetBytes * ratio);
      const remaining = Math.max(0, candidate.workingSetBytes - freed);
      // 同步收缩预览进程的工作集，便于连续释放时看到真实变化。
      const perProcessRatio = candidate.workingSetBytes > 0 ? remaining / candidate.workingSetBytes : 1;
      for (const process of mockProcesses) {
        if (candidate.pids.includes(process.pid)) {
          process.memoryBytes = Math.round(process.memoryBytes * perProcessRatio);
        }
      }
      systemBytes += freed;
      trimmedProcesses += candidate.processes;
      trimmedApps += 1;
      const record = mockTrimHistory.get(candidate.key);
      const prior = record?.yield ?? 0.45;
      mockTrimHistory.set(candidate.key, {
        lastAt: now,
        yield: mockClamp(prior * 0.6 + ratio * 0.4, 0.08, 0.85),
      });
      items.push({
        app: candidate.key,
        processes: candidate.processes,
        beforeBytes: candidate.workingSetBytes,
        afterBytes: remaining,
        freedBytes: freed,
        priority: candidate.priority,
      });
    });
  }
  const reclaimed = selfFreed + systemBytes;
  if (reclaimed > 0) {
    mockAvailMemory = Math.min(MOCK_TOTAL_MEMORY, mockAvailMemory + reclaimed);
  }
  mockLastTrim = {
    at: now,
    availableBeforeBytes: availBefore,
    availableAfterBytes: mockAvailMemory,
    scope: systemRequested ? "system" : "self",
    source: "手动释放",
    depth,
    selfBytes: selfFreed,
    systemBytes,
    reclaimedBytes: reclaimed,
    expectedBytes: systemRequested ? plan.expected : 0,
    scannedApps: systemRequested ? plan.candidates.length : 0,
    eligibleApps: systemRequested ? plan.candidates.filter((candidate) => candidate.eligible).length : 0,
    skippedProtected: systemRequested
      ? plan.candidates.filter((candidate) => candidate.protected).length
      : 0,
    skippedForeground: systemRequested
      ? plan.candidates.filter((candidate) => !candidate.protected && candidate.foreground).length
      : 0,
    skippedCooldown: systemRequested
      ? plan.candidates.filter(
          (candidate) =>
            !candidate.protected && !candidate.foreground && candidate.inCooldown,
        ).length
      : 0,
    skippedSmall: systemRequested
      ? plan.candidates.filter(
          (candidate) =>
            !candidate.protected &&
            !candidate.foreground &&
            !candidate.inCooldown &&
            candidate.workingSetBytes < plan.profile.minWorkingSet,
        ).length
      : 0,
    selectedApps: systemRequested ? plan.selected.length : 0,
    trimmedApps,
    trimmedProcesses,
    failedProcesses: 0,
    budgetApps: plan.profile.maxApps,
    targetBytes: plan.profile.targetBytes,
    durationMs: Math.max(1, Math.round(performance.now() - started)),
    limitedReason: null,
    items,
  };
  pushMockMemoryAction(
    "手动释放",
    mockMemoryLow ? "low" : "normal",
    reclaimed,
    `释放力度 ${depth} · 选中 ${plan.selected.length} 个应用 · 释放 ${Math.round(reclaimed / MOCK_MB)} MB`,
  );
  return mockMemoryStatus();
}

/** 预览环境：按进程工作集模拟释放，并记录该应用的回收率。 */
export function mockMemoryTrimApp(name: string, pids: number[]): MemoryStatus {
  const settings = mockMemorySettings();
  const now = Date.now();
  const started = performance.now();
  const availBefore = mockAvailMemory;
  const targets = mockProcesses.filter((process) => pids.includes(process.pid));
  const before = targets.reduce((sum, process) => sum + process.memoryBytes, 0);
  const fallbackBefore = pids.length * 90 * MOCK_MB;
  const totalBefore = before > 0 ? before : fallbackBefore;
  const ratio = 0.42 + (pids.length % 3) * 0.08;
  const freed = Math.round(totalBefore * ratio);
  if (before > 0) {
    for (const process of targets) {
      process.memoryBytes = Math.round(process.memoryBytes * (1 - ratio));
    }
  }
  mockAvailMemory = Math.min(MOCK_TOTAL_MEMORY, mockAvailMemory + freed);
  if (name) {
    const key = mockNormalizeKey(name);
    const record = mockTrimHistory.get(key);
    const prior = record?.yield ?? 0.45;
    mockTrimHistory.set(key, {
      lastAt: now,
      yield: mockClamp(prior * 0.6 + ratio * 0.4, 0.08, 0.85),
    });
  }
  const depth: MemoryTrimDepth = ["gentle", "balanced", "deep"].includes(settings.memoryTrimDepth)
    ? settings.memoryTrimDepth
    : "balanced";
  mockLastTrim = {
    at: now,
    availableBeforeBytes: availBefore,
    availableAfterBytes: mockAvailMemory,
    scope: "app",
    source: "单应用释放",
    depth,
    selfBytes: 0,
    systemBytes: freed,
    reclaimedBytes: freed,
    expectedBytes: 0,
    scannedApps: 1,
    eligibleApps: 1,
    skippedProtected: 0,
    skippedForeground: 0,
    skippedCooldown: 0,
    skippedSmall: 0,
    selectedApps: 1,
    trimmedApps: 1,
    trimmedProcesses: pids.length,
    failedProcesses: 0,
    budgetApps: 1,
    targetBytes: 0,
    durationMs: Math.max(1, Math.round(performance.now() - started)),
    limitedReason: null,
    items: [
      {
        app: name,
        processes: pids.length,
        beforeBytes: totalBefore,
        afterBytes: Math.max(0, totalBefore - freed),
        freedBytes: freed,
        priority: 0,
      },
    ],
  };
  pushMockMemoryAction(
    `释放 ${name}`,
    mockMemoryLow ? "low" : "normal",
    freed,
    `收缩 ${pids.length} 个进程的工作集，应用不会退出`,
  );
  return mockMemoryStatus();
}

/** 预览环境：按候选 key 批量释放所选应用。 */
export function mockMemoryTrimSelected(keys: string[]): MemoryStatus {
  const settings = mockMemorySettings();
  const now = Date.now();
  const started = performance.now();
  const availBefore = mockAvailMemory;
  const plan = mockBuildPlan(settings);
  const wanted = new Set(keys.map((key) => mockNormalizeKey(key)).filter(Boolean));
  const picked = plan.candidates.filter(
    (candidate) => wanted.has(candidate.key) && !candidate.protected,
  );
  const items: MemoryTrimItem[] = [];
  let systemBytes = 0;
  let trimmedProcesses = 0;
  let trimmedApps = 0;
  for (const candidate of picked) {
    const ratio = mockClamp(candidate.predictedYieldPercent / 100, 0.05, 0.85);
    const freed = Math.round(candidate.workingSetBytes * ratio);
    const remaining = Math.max(0, candidate.workingSetBytes - freed);
    const perProcessRatio =
      candidate.workingSetBytes > 0 ? remaining / candidate.workingSetBytes : 1;
    for (const process of mockProcesses) {
      if (candidate.pids.includes(process.pid)) {
        process.memoryBytes = Math.round(process.memoryBytes * perProcessRatio);
      }
    }
    systemBytes += freed;
    trimmedProcesses += candidate.processes;
    trimmedApps += 1;
    const record = mockTrimHistory.get(candidate.key);
    const prior = record?.yield ?? 0.45;
    mockTrimHistory.set(candidate.key, {
      lastAt: now,
      yield: mockClamp(prior * 0.6 + ratio * 0.4, 0.08, 0.85),
    });
    items.push({
      app: candidate.key,
      processes: candidate.processes,
      beforeBytes: candidate.workingSetBytes,
      afterBytes: remaining,
      freedBytes: freed,
      priority: candidate.priority,
    });
  }
  if (systemBytes > 0) {
    mockAvailMemory = Math.min(MOCK_TOTAL_MEMORY, mockAvailMemory + systemBytes);
  }
  const depth: MemoryTrimDepth = ["gentle", "balanced", "deep"].includes(settings.memoryTrimDepth)
    ? settings.memoryTrimDepth
    : "balanced";
  mockLastTrim = {
    at: now,
    availableBeforeBytes: availBefore,
    availableAfterBytes: mockAvailMemory,
    scope: "selected",
    source: "手动选择",
    depth,
    selfBytes: 0,
    systemBytes,
    reclaimedBytes: systemBytes,
    expectedBytes: 0,
    scannedApps: plan.candidates.length,
    eligibleApps: picked.length,
    skippedProtected: plan.candidates.filter(
      (candidate) => wanted.has(candidate.key) && candidate.protected,
    ).length,
    skippedForeground: 0,
    skippedCooldown: 0,
    skippedSmall: 0,
    selectedApps: picked.length,
    trimmedApps,
    trimmedProcesses,
    failedProcesses: 0,
    budgetApps: plan.profile.maxApps,
    targetBytes: plan.profile.targetBytes,
    durationMs: Math.max(1, Math.round(performance.now() - started)),
    limitedReason: null,
    items,
  };
  pushMockMemoryAction(
    "释放所选应用",
    mockMemoryLow ? "low" : "normal",
    systemBytes,
    `手动选择 ${picked.length} 个应用 · 收缩 ${trimmedProcesses} 个进程 · 释放 ${Math.round(
      systemBytes / MOCK_MB,
    )} MB`,
  );
  return mockMemoryStatus();
}

use crate::store::now_millis;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const MODULE_ID: &str = "optimize";
const BACKUP_FILE: &str = "optimize-backup.json";
const REQUEST_FILE: &str = "optimize-request.json";
const RESULT_FILE: &str = "optimize-result.json";
const CLI_FLAG: &str = "--qidian-optimize";
const ELEVATE_TIMEOUT_MS: u64 = 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Hive {
    Hklm,
    Hkcu,
}

impl Hive {
    fn label(self) -> &'static str {
        match self {
            Hive::Hklm => "HKLM",
            Hive::Hkcu => "HKCU",
        }
    }

    fn tag(self) -> &'static str {
        match self {
            Hive::Hklm => "hklm",
            Hive::Hkcu => "hkcu",
        }
    }
}

struct ValueDef {
    hive: Hive,
    key: &'static str,
    name: &'static str,
    target: u32,
}

/// 风险分级：影响系统更新/安全组件/驱动/网络基础功能为 High，
/// 影响某类功能但可随时还原为 Medium，纯隐私开关与界面行为为 Low。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RiskLevel {
    Low,
    Medium,
    High,
}

impl RiskLevel {
    fn as_str(self) -> &'static str {
        match self {
            RiskLevel::Low => "low",
            RiskLevel::Medium => "medium",
            RiskLevel::High => "high",
        }
    }

    /// 数值越大风险越高，用于预设方案按上限筛选。
    fn rank(self) -> u8 {
        match self {
            RiskLevel::Low => 0,
            RiskLevel::Medium => 1,
            RiskLevel::High => 2,
        }
    }
}

struct ItemDef {
    id: &'static str,
    group: &'static str,
    name: &'static str,
    description: &'static str,
    risk: RiskLevel,
    /// 这项改动实际会造成什么影响，逐项贴合其真实作用。
    impact: &'static str,
    /// 该策略最早在哪个 Windows 版本构建号上存在；低于此版本写进去也不会被系统读取。
    min_build: u32,
    /// 写入后系统真正采用新策略的时机，展示给用户，避免误以为立刻见效。
    applies: &'static str,
    /// 消费者版本（家庭/专业）上系统允许的最低值；为空表示与 target 相同。
    consumer_target: Option<u32>,
    values: &'static [ValueDef],
}

/// 全部项目都是单个 DWORD 的策略值：写入前记录原值，写入后回读校验，还原时按原样写回或删除。
const ITEMS: &[ItemDef] = &[
    ItemDef {
        id: "telemetry",
        group: "safe",
        name: "限制诊断数据上传",
        description: "把遥测级别设为当前版本允许的最低值：企业/教育版为「安全」，家庭/专业版系统只接受「必需」。",
        risk: RiskLevel::Low,
        impact: "停止向微软上传诊断数据，遥测级别降到本版本允许的最低值；系统更新与安全补丁照常接收。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: Some(1),
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SOFTWARE\Policies\Microsoft\Windows\DataCollection",
            name: "AllowTelemetry",
            target: 0,
        }],
    },
    ItemDef {
        id: "activity-history",
        group: "safe",
        name: "关闭活动历史记录",
        description: "停止向云端上传时间线活动，同时关闭本机活动历史采集。",
        risk: RiskLevel::Low,
        impact: "不再记录或上传时间线活动，跨设备「继续上次操作」不可用；本地文件操作不受影响。",
        min_build: 10240,
        applies: "重新登录后生效",
        consumer_target: None,
        values: &[
            ValueDef {
                hive: Hive::Hklm,
                key: r"SOFTWARE\Policies\Microsoft\Windows\System",
                name: "PublishUserActivities",
                target: 0,
            },
            ValueDef {
                hive: Hive::Hklm,
                key: r"SOFTWARE\Policies\Microsoft\Windows\System",
                name: "UploadUserActivities",
                target: 0,
            },
        ],
    },
    ItemDef {
        id: "consumer-features",
        group: "safe",
        name: "阻止推荐应用自动安装",
        description: "关闭「消费者体验」自动推送与安装推广应用；已安装的应用不受影响。",
        risk: RiskLevel::Low,
        impact: "不再自动推送并安装微软推荐的应用；已安装应用与系统更新不受影响。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SOFTWARE\Policies\Microsoft\Windows\CloudContent",
            name: "DisableWindowsConsumerFeatures",
            target: 1,
        }],
    },
    ItemDef {
        id: "copilot",
        group: "safe",
        name: "关闭任务栏 Copilot",
        description: "隐藏任务栏 Copilot 入口并关闭其侧边栏；Windows 11 23H2 及以上有效。",
        risk: RiskLevel::Low,
        impact: "任务栏 Copilot 按钮与侧边栏消失，Windows 其它搜索与助手功能不变。",
        min_build: 22621,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SOFTWARE\Policies\Microsoft\Windows\WindowsCopilot",
            name: "TurnOffWindowsCopilot",
            target: 1,
        }],
    },
    ItemDef {
        id: "search-suggestions",
        group: "safe",
        name: "关闭搜索框网络建议",
        description: "搜索不再向微软请求联网建议与热门内容，只搜索本机应用和文件。",
        risk: RiskLevel::Low,
        impact: "搜索框只查本地应用和文件，不再出现必应网页建议与热门搜索。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"SOFTWARE\Policies\Microsoft\Windows\Explorer",
            name: "DisableSearchBoxSuggestions",
            target: 1,
        }],
    },
    ItemDef {
        id: "advertising-id",
        group: "safe",
        name: "关闭广告 ID",
        description: "禁用用于个性化广告的用户标识，减少跨应用广告追踪。",
        risk: RiskLevel::Low,
        impact: "停用用于个性化广告的用户标识，个性化广告减少；不影响应用正常功能。",
        min_build: 10240,
        applies: "立即生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"SOFTWARE\Microsoft\Windows\CurrentVersion\AdvertisingInfo",
            name: "Enabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "start-recommendations",
        group: "safe",
        name: "关闭开始菜单推荐",
        description: "隐藏开始菜单「推荐」区域的个性化建议，已固定与最近使用的应用保留。",
        risk: RiskLevel::Low,
        impact: "开始菜单不再显示个性化推荐应用与文件；固定项和最近使用仍在。",
        min_build: 22000,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
            name: "Start_IrisRecommendations",
            target: 0,
        }],
    },
    ItemDef {
        id: "lock-screen-notifications",
        group: "safe",
        name: "关闭锁屏应用通知",
        description: "锁屏界面不再显示应用的通知与提醒；解锁后的通知中心不受影响。",
        risk: RiskLevel::Low,
        impact: "锁屏时不显示应用通知；解锁后的通知中心照常收取。",
        min_build: 10240,
        applies: "重新登录后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SOFTWARE\Policies\Microsoft\Windows\System",
            name: "DisableLockScreenAppNotifications",
            target: 1,
        }],
    },
    ItemDef {
        id: "recent-docs",
        group: "safe",
        name: "关闭最近文档与跳转列表",
        description: "开始菜单与任务栏不再显示最近打开的文档；「快速访问」里的最近文件也会清空。",
        risk: RiskLevel::Low,
        impact: "开始菜单与任务栏不再列出最近文档，已经记录的最近文件会被清空。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[
            ValueDef {
                hive: Hive::Hkcu,
                key: r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
                name: "ShowRecentDocuments",
                target: 0,
            },
            ValueDef {
                hive: Hive::Hkcu,
                key: r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
                name: "ShowRecentInJumpLists",
                target: 0,
            },
        ],
    },
    ItemDef {
        id: "wifi-sense",
        group: "safe",
        name: "关闭 WiFi 感知共享",
        description: "不再把 WiFi 密码分享给联系人，也不自动连接公开热点；参考 Winhance 的 WiFi-Sense 项。",
        risk: RiskLevel::Low,
        impact: "不再向联系人分享 WiFi 密码，也不再自动连接公共场所的共享热点。",
        min_build: 10240,
        applies: "重新登录后生效",
        consumer_target: None,
        values: &[
            ValueDef {
                hive: Hive::Hklm,
                key: r"Software\Microsoft\PolicyManager\default\WiFi\AllowWiFiHotSpotReporting",
                name: "Value",
                target: 0,
            },
            ValueDef {
                hive: Hive::Hklm,
                key: r"Software\Microsoft\PolicyManager\default\WiFi\AllowAutoConnectToWiFiSenseHotspots",
                name: "Value",
                target: 0,
            },
        ],
    },
    ItemDef {
        id: "error-reporting",
        group: "safe",
        name: "关闭 Windows 错误报告",
        description: "崩溃与错误信息不再自动上报微软；不影响系统正常运行。",
        risk: RiskLevel::Low,
        impact: "崩溃信息不再上报微软，系统仍正常运行；不会再收到错误报告回执。",
        min_build: 10240,
        applies: "立即生效",
        consumer_target: None,
        values: &[
            ValueDef {
                hive: Hive::Hklm,
                key: r"SOFTWARE\Policies\Microsoft\Windows\Windows Error Reporting",
                name: "Disabled",
                target: 1,
            },
            ValueDef {
                hive: Hive::Hkcu,
                key: r"SOFTWARE\Policies\Microsoft\Windows\Windows Error Reporting",
                name: "Disabled",
                target: 1,
            },
        ],
    },
    ItemDef {
        id: "remote-assistance",
        group: "safe",
        name: "关闭远程协助",
        description: "禁止他人通过远程协助连接本机提供支持，减少被远程入侵的入口。",
        risk: RiskLevel::Low,
        impact: "他人无法主动发起远程协助连接，远程桌面功能不受影响。",
        min_build: 10240,
        applies: "立即生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SYSTEM\CurrentControlSet\Control\Remote Assistance",
            name: "fAllowToGetHelp",
            target: 0,
        }],
    },
    ItemDef {
        id: "content-delivery",
        group: "safe",
        name: "关闭推广内容推送",
        description: "关闭“内容交付”，Windows 不再推送促销内容与建议安装的应用。",
        risk: RiskLevel::Low,
        impact: "Windows 不再推送促销内容与推荐应用安装提示。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager",
            name: "ContentDeliveryAllowed",
            target: 0,
        }],
    },
    ItemDef {
        id: "subscribed-content",
        group: "safe",
        name: "关闭订阅推送",
        description: "关闭微软与合作伙伴的“订阅内容”推送，减少系统内的推广信息。",
        risk: RiskLevel::Low,
        impact: "关闭订阅内容推送，系统内不再出现微软与合作伙伴的推广信息。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager",
            name: "SubscribedContentEnabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "soft-landing",
        group: "safe",
        name: "关闭新功能引导弹窗",
        description: "关闭“软着陆”体验，系统不再在使用过程中弹窗介绍新功能。",
        risk: RiskLevel::Low,
        impact: "系统不再在使用过程中弹窗介绍新功能或引导操作。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager",
            name: "SoftLandingEnabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "oem-preinstalled-apps",
        group: "safe",
        name: "关闭 OEM 预装应用",
        description: "防止厂商（OEM）自动向系统推送预装与捆绑应用。",
        risk: RiskLevel::Low,
        impact: "厂商无法再自动推送预装应用；已安装的 OEM 软件保持不变。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager",
            name: "OemPreInstalledAppsEnabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "preinstalled-apps",
        group: "safe",
        name: "关闭建议应用安装",
        description: "Windows 不再自动安装“建议应用”；已装应用不受影响。",
        risk: RiskLevel::Low,
        impact: "Windows 不再自动安装「建议应用」，已安装应用不受影响。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager",
            name: "PreInstalledAppsEnabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "silent-installed-apps",
        group: "safe",
        name: "关闭后台静默安装",
        description: "应用不能在后台被静默安装，需要安装时都会先经过你确认。",
        risk: RiskLevel::Low,
        impact: "应用无法在后台静默安装，任何安装都会先征求确认。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager",
            name: "SilentInstalledAppsEnabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "rotating-lock-screen",
        group: "safe",
        name: "关闭锁屏轮播",
        description: "锁屏不再轮播 Windows 聚焦（Spotlight）图片，使用静态背景。",
        risk: RiskLevel::Low,
        impact: "锁屏使用静态图片，不再每天轮换 Windows 聚焦壁纸。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager",
            name: "RotatingLockScreenEnabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "sound-startup",
        group: "safe",
        name: "关闭开机启动音",
        description: "Windows 开机时不再播放启动提示音；参考 Winhance 的 Sound 优化项。",
        risk: RiskLevel::Low,
        impact: "开机时不再播放 Windows 启动音，其它系统提示音不变。",
        min_build: 17763,
        applies: "下次开机生效",
        consumer_target: None,
        values: &[
            ValueDef {
                hive: Hive::Hklm,
                key: r"Software\Microsoft\Windows\CurrentVersion\Authentication\LogonUI\BootAnimation",
                name: "DisableStartupSound",
                target: 1,
            },
            ValueDef {
                hive: Hive::Hklm,
                key: r"Software\Microsoft\Windows\CurrentVersion\EditionOverrides",
                name: "UserSetting_DisableStartupSound",
                target: 1,
            },
        ],
    },
    ItemDef {
        id: "notif-welcome",
        group: "safe",
        name: "关闭更新后欢迎体验",
        description: "系统更新完成或登录后不再弹出「欢迎体验」介绍页；参考 Winhance 的通知优化项。",
        risk: RiskLevel::Low,
        impact: "系统更新完成或首次登录后不再弹出欢迎体验介绍页。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager",
            name: "SubscribedContent-310093Enabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "notif-setup-suggestions",
        group: "safe",
        name: "关闭完成设置建议",
        description: "不再提示「完成设备设置」之类的引导建议，减少通知打扰。",
        risk: RiskLevel::Low,
        impact: "不再提示「完成设备设置」等引导建议，通知中心更干净。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\UserProfileEngagement",
            name: "ScoobeSystemSettingEnabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "notif-tips",
        group: "safe",
        name: "关闭使用提示与建议通知",
        description: "不再推送「获取使用提示和建议」类通知，界面更安静。",
        risk: RiskLevel::Low,
        impact: "不再接收「获取使用提示和建议」类通知，其它通知照常。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager",
            name: "SubscribedContent-338389Enabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "notif-pane-suggestions",
        group: "safe",
        name: "关闭通知中心建议",
        description: "通知中心不再显示系统给出的建议卡片，只保留真实通知。",
        risk: RiskLevel::Low,
        impact: "通知中心不再显示系统建议卡片，仅保留真实应用通知。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager",
            name: "SystemPaneSuggestionsEnabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "notif-capability-access",
        group: "safe",
        name: "关闭权限请求通知",
        description: "应用申请摄像头、麦克风等系统权限时不再弹系统级通知（权限本身不受影响）。",
        risk: RiskLevel::Low,
        impact: "应用请求摄像头或麦克风权限时不再弹系统通知，权限本身照常生效。",
        min_build: 10240,
        applies: "立即生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\Windows.SystemToast.CapabilityAccess",
            name: "Enabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "notif-startup-app",
        group: "safe",
        name: "关闭启动应用通知",
        description: "有应用被加入开机启动项时不再弹「已启动」通知，减少打扰。",
        risk: RiskLevel::Low,
        impact: "有新应用加入开机启动项时不再弹「已启动」通知，启动项本身不受影响。",
        min_build: 10240,
        applies: "立即生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\Windows.SystemToast.StartupApp",
            name: "Enabled",
            target: 0,
        }],
    },
    ItemDef {
        id: "notif-sound",
        group: "safe",
        name: "关闭通知声音",
        description: "收到通知时不再播放提示音，静音场景更省心；桌面下方横幅仍正常显示。",
        risk: RiskLevel::Low,
        impact: "通知到达时静音，桌面横幅与通知中心仍会显示内容。",
        min_build: 10240,
        applies: "立即生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings",
            name: "NOC_GLOBAL_SETTING_ALLOW_NOTIFICATION_SOUND",
            target: 0,
        }],
    },
    ItemDef {
        id: "driver-coinstallers",
        group: "safe",
        name: "禁用驱动配套软件",
        description: "插入新设备时不再自动安装厂商捆绑软件（如打印机工具、外设驱动套件），只装标准驱动；参考 Winhance 的 Driver Co-Installers 项。",
        risk: RiskLevel::High,
        impact: "插入设备时只安装标准驱动，厂商捆绑的工具软件不再自动安装；驱动基础功能仍由系统提供。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SOFTWARE\Microsoft\Windows\CurrentVersion\Device Installer",
            name: "DisableCoInstallers",
            target: 1,
        }],
    },
    ItemDef {
        id: "update-restart-asap",
        group: "safe",
        name: "关闭更新后尽快重启",
        description: "系统更新安装完成后不再「尽快重启」，避免自动重启打断工作。",
        risk: RiskLevel::Medium,
        impact: "更新安装后不强制尽快重启，可自行选择重启时间；更新仍会正常下载安装。",
        min_build: 10240,
        applies: "立即生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"Software\Microsoft\WindowsUpdate\UX\Settings",
            name: "IsExpedited",
            target: 0,
        }],
    },
    ItemDef {
        id: "update-autoreboot",
        group: "safe",
        name: "登录时禁止自动重启",
        description: "有用户登录时，Windows 更新不再自动重启电脑，重启前会先等你确认。",
        risk: RiskLevel::Medium,
        impact: "有用户登录时更新不会自动重启电脑，重启时间由你决定；更新仍会安装。",
        min_build: 10240,
        applies: "立即生效",
        consumer_target: None,
        values: &[
            ValueDef {
                hive: Hive::Hkcu,
                key: r"SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU",
                name: "NoAutoRebootWithLoggedOnUsers",
                target: 1,
            },
            ValueDef {
                hive: Hive::Hklm,
                key: r"SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU",
                name: "NoAutoRebootWithLoggedOnUsers",
                target: 1,
            },
        ],
    },
    ItemDef {
        id: "delivery-optimization",
        group: "safe",
        name: "关闭更新 P2P 分发",
        description: "Windows 更新不再通过 P2P 从局域网或互联网其他电脑下载，节省带宽与磁盘写入；仍可正常从微软服务器更新。",
        risk: RiskLevel::Medium,
        impact: "更新改从微软服务器直接下载，不再用 P2P 从其它电脑获取；更新功能正常。",
        min_build: 10240,
        applies: "立即生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SOFTWARE\Policies\Microsoft\Windows\DeliveryOptimization",
            name: "DODownloadMode",
            target: 99,
        }],
    },
    ItemDef {
        id: "voice-activation",
        group: "safe",
        name: "关闭语音唤醒",
        description: "关闭「嘿 Cortana/语音唤醒」后台监听，应用无法通过语音命令唤醒；麦克风按需使用不受影响。",
        risk: RiskLevel::Low,
        impact: "关闭语音唤醒后台监听，说唤醒词不会唤起助手；麦克风录音仍可用。",
        min_build: 10240,
        applies: "重新登录后生效",
        consumer_target: None,
        values: &[
            ValueDef {
                hive: Hive::Hklm,
                key: r"Software\Microsoft\Windows\CurrentVersion\SpeechOneCore\Settings",
                name: "AgentActivationEnabled",
                target: 0,
            },
            ValueDef {
                hive: Hive::Hklm,
                key: r"Software\Microsoft\Windows\CurrentVersion\SpeechOneCore\Settings",
                name: "AgentActivationLastUsed",
                target: 0,
            },
        ],
    },
    ItemDef {
        id: "whole-fs-search",
        group: "safe",
        name: "关闭全盘搜索",
        description: "文件搜索只查已建立索引的位置，不再实时遍历整个磁盘，显著减少磁盘活动；索引外文件仍可手动定位。",
        risk: RiskLevel::Medium,
        impact: "文件搜索只查索引位置，全盘搜索变慢或搜不到未索引文件；索引内搜索照常。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\Explorer\Search\Preferences",
            name: "WholeFileSystem",
            target: 0,
        }],
    },
    ItemDef {
        id: "system-responsiveness",
        group: "advanced",
        name: "提高前台响应优先",
        description: "把系统后台线程可占用的 CPU 时间从 20% 降到 10%，游戏与前台应用响应更跟手；参考 Winhance 的 System Responsiveness 项。",
        risk: RiskLevel::Medium,
        impact: "前台程序优先获得 CPU，后台任务可用时间从 20% 降到 10%；多媒体后台处理可能略慢。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"System\CurrentControlSet\Control\PriorityControl",
            name: "SystemResponsiveness",
            target: 10,
        }],
    },
    ItemDef {
        id: "power-throttling",
        group: "advanced",
        name: "关闭后台电源节流",
        description: "禁止 Windows 对后台进程进行 CPU 节流，满载运行更稳定；笔记本续航会略有下降。",
        risk: RiskLevel::Medium,
        impact: "后台进程不再被 CPU 节流，性能更稳；笔记本续航会下降。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SYSTEM\CurrentControlSet\Control\Power\PowerThrottling",
            name: "PowerThrottlingOff",
            target: 1,
        }],
    },
    ItemDef {
        id: "visual-effects",
        group: "advanced",
        name: "关闭动画特效",
        description: "把视觉效果切换为「最佳性能」：关闭窗口动画、淡入淡出与菜单动画，界面响应立刻变快；参考 WinUtil / Optimizer 的性能优化项。",
        risk: RiskLevel::Low,
        impact: "窗口动画、淡入淡出与菜单动画关闭，界面观感变朴素但响应更快。",
        min_build: 10240,
        applies: "重启资源管理器后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\Explorer\VisualEffects",
            name: "VisualFXSetting",
            target: 2,
        }],
    },
    ItemDef {
        id: "transparency",
        group: "advanced",
        name: "关闭透明与毛玻璃效果",
        description: "关闭任务栏与窗口的透明/毛玻璃（Mica）效果，降低图形渲染负担；Win10/11 通用。",
        risk: RiskLevel::Low,
        impact: "任务栏与窗口失去透明和毛玻璃效果，图形渲染负担降低。",
        min_build: 10240,
        applies: "立即生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hkcu,
            key: r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
            name: "EnableTransparency",
            target: 0,
        }],
    },
    ItemDef {
        id: "network-throttling",
        group: "safe",
        name: "调整 QoS 预留带宽策略",
        description: "关闭 QoS 策略里的后台预留带宽限制；仅在配置了 QoS 策略时可能有效，普通网络环境下提升有限，不建议作为首选优化项。",
        risk: RiskLevel::Medium,
        impact: "仅影响 QoS 策略下的预留带宽配置，普通家庭网络通常感知不明显；需重启或重新应用网络策略。",
        min_build: 10240,
        applies: "立即生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SOFTWARE\Policies\Microsoft\Windows\Psched",
            name: "NonBestEffortLimit",
            target: 0,
        }],
    },
    ItemDef {
        id: "svc-diagtrack",
        group: "advanced",
        name: "禁用诊断跟踪服务",
        description: "禁用 DiagTrack（Connected User Experiences and Telemetry）服务，彻底停止遥测后台进程；比策略限制更省资源。",
        risk: RiskLevel::Medium,
        impact: "诊断跟踪服务停止运行，遥测与部分体验反馈功能失效；系统更新仍可进行。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SYSTEM\CurrentControlSet\Services\DiagTrack",
            name: "Start",
            target: 4,
        }],
    },
    ItemDef {
        id: "svc-pcasvc",
        group: "advanced",
        name: "禁用程序兼容性助手",
        description: "禁用 PcaSvc（Program Compatibility Assistant Service），减少程序启动时被它扫描的开销。",
        risk: RiskLevel::Medium,
        impact: "程序兼容性助手不再运行，旧程序的兼容性提示消失；程序照常运行。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SYSTEM\CurrentControlSet\Services\PcaSvc",
            name: "Start",
            target: 4,
        }],
    },
    ItemDef {
        id: "svc-dmwappush",
        group: "advanced",
        name: "禁用设备管理推送服务",
        description: "禁用 dmwappushservice（Device Management WAP Push），停止常驻推送通道，减少后台进程与网络活动。",
        risk: RiskLevel::Medium,
        impact: "设备管理推送服务停止，企业设备管理类的即时推送不可用；普通家用不受影响。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SYSTEM\CurrentControlSet\Services\dmwappushservice",
            name: "Start",
            target: 4,
        }],
    },
    ItemDef {
        id: "svc-retail-demo",
        group: "advanced",
        name: "禁用零售演示服务",
        description: "禁用 RetailDemo（零售演示）服务，普通家用电脑完全不需要。",
        risk: RiskLevel::Medium,
        impact: "零售演示服务停止，零售店的展示模式不可用；家用电脑无影响。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SYSTEM\CurrentControlSet\Services\RetailDemo",
            name: "Start",
            target: 4,
        }],
    },
    ItemDef {
        id: "svc-fax",
        group: "advanced",
        name: "禁用传真服务",
        description: "禁用 Fax（传真）服务，不使用传真功能的机器可安全关闭。",
        risk: RiskLevel::Medium,
        impact: "传真服务停止，系统自带的收发传真功能不可用。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SYSTEM\CurrentControlSet\Services\Fax",
            name: "Start",
            target: 4,
        }],
    },
    ItemDef {
        id: "svc-wmp-network",
        group: "advanced",
        name: "禁用媒体网络共享服务",
        description: "禁用 WMPNetworkSvc（Windows Media Player 网络共享），不使用家庭媒体共享可安全关闭。",
        risk: RiskLevel::Medium,
        impact: "Windows Media Player 的局域网媒体共享停止，单机播放不受影响。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SYSTEM\CurrentControlSet\Services\WMPNetworkSvc",
            name: "Start",
            target: 4,
        }],
    },
    ItemDef {
        id: "svc-maps-broker",
        group: "advanced",
        name: "禁用地图下载服务",
        description: "禁用 MapsBroker（地图下载）服务，不常用系统地图应用可安全关闭。",
        risk: RiskLevel::Medium,
        impact: "地图下载服务停止，Windows 地图应用可能无法更新离线地图。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SYSTEM\CurrentControlSet\Services\MapsBroker",
            name: "Start",
            target: 4,
        }],
    },
    ItemDef {
        id: "svc-geolocation",
        group: "advanced",
        name: "禁用地理定位服务",
        description: "禁用 lfsvc（地理定位）服务，不依赖定位功能的应用可安全关闭。",
        risk: RiskLevel::Medium,
        impact: "系统定位服务停止，依赖定位的应用与「查找我的设备」可能无法获取位置。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SYSTEM\CurrentControlSet\Services\lfsvc",
            name: "Start",
            target: 4,
        }],
    },
    ItemDef {
        id: "svc-cdp",
        group: "advanced",
        name: "禁用连接设备平台",
        description: "禁用 CDPSvc（Connected Devices Platform），停止跨设备同步与周边设备发现；部分同步功能会失效。",
        risk: RiskLevel::Medium,
        impact: "连接设备平台停止，跨设备同步、就近共享等周边设备功能可能失效。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SYSTEM\CurrentControlSet\Services\CDPSvc",
            name: "Start",
            target: 4,
        }],
    },
    ItemDef {
        id: "widgets",
        group: "advanced",
        name: "关闭小组件资讯流",
        description: "关闭任务栏小组件与新闻推送；需要天气卡片时可随时还原。",
        risk: RiskLevel::Low,
        impact: "任务栏小组件与新闻推送关闭，天气等小组件卡片不再显示。",
        min_build: 19041,
        applies: "重新登录后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SOFTWARE\Policies\Microsoft\Dsh",
            name: "AllowNewsAndInterests",
            target: 0,
        }],
    },
    ItemDef {
        id: "recall",
        group: "advanced",
        name: "关闭 Recall 截图索引",
        description: "禁止 Windows 定期截屏并建立可检索的本地索引，仅影响 Copilot+ PC。",
        risk: RiskLevel::Low,
        impact: "关闭 Recall 的定期截屏与本地索引，历史快照不再生成；其它 AI 功能不受影响。",
        min_build: 26100,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SOFTWARE\Policies\Microsoft\Windows\WindowsAI",
            name: "DisableAIDataAnalysis",
            target: 1,
        }],
    },
    ItemDef {
        id: "game-dvr",
        group: "advanced",
        name: "关闭游戏栏后台录制",
        description: "关闭 Xbox Game Bar 的后台录制与广播，减少少量 CPU 与磁盘写入；手动录屏仍可使用。",
        risk: RiskLevel::Medium,
        impact: "关闭 Xbox 游戏栏后台录制与广播，手动录屏仍可用。",
        min_build: 10240,
        applies: "重启游戏栏后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SOFTWARE\Policies\Microsoft\Windows\GameDVR",
            name: "AllowGameDVR",
            target: 0,
        }],
    },
    ItemDef {
        id: "driver-updates",
        group: "advanced",
        name: "禁止更新自动装驱动",
        description: "Windows 更新不再自动安装新驱动，避免驱动被偷偷覆盖；仍可手动安装厂商驱动。",
        risk: RiskLevel::High,
        impact: "Windows 更新不再自动推送驱动，避免驱动被覆盖；需要时须手动安装厂商驱动，可能影响新硬件识别。",
        min_build: 10240,
        applies: "重启后生效",
        consumer_target: None,
        values: &[ValueDef {
            hive: Hive::Hklm,
            key: r"SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate",
            name: "ExcludeWUDriversInQualityUpdate",
            target: 1,
        }],
    },
];

/* ── system profile ──────────────────────────────────────────── */

#[derive(Debug, Clone, Default)]
struct SystemProfile {
    build: u32,
    edition: String,
}

#[cfg(windows)]
fn system_profile() -> &'static SystemProfile {
    use std::sync::OnceLock;
    static PROFILE: OnceLock<SystemProfile> = OnceLock::new();
    PROFILE.get_or_init(|| {
        use winreg::enums::HKEY_LOCAL_MACHINE;
        let key = winreg::RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
            .ok();
        let build = key
            .as_ref()
            .and_then(|key| key.get_value::<String, _>("CurrentBuildNumber").ok())
            .or_else(|| {
                key.as_ref()
                    .and_then(|key| key.get_value::<String, _>("CurrentBuild").ok())
            })
            .and_then(|text| text.trim().parse::<u32>().ok())
            .unwrap_or(0);
        let edition = key
            .as_ref()
            .and_then(|key| key.get_value::<String, _>("EditionID").ok())
            .unwrap_or_default();
        SystemProfile { build, edition }
    })
}

#[cfg(not(windows))]
fn system_profile() -> &'static SystemProfile {
    use std::sync::OnceLock;
    static PROFILE: OnceLock<SystemProfile> = OnceLock::new();
    PROFILE.get_or_init(SystemProfile::default)
}

fn is_enterprise_edition(profile: &SystemProfile) -> bool {
    let edition = profile.edition.to_ascii_lowercase();
    edition.contains("enterprise") || edition.contains("education") || edition.contains("server")
}

/// 系统实际采用的目标值；家庭/专业版会把「安全」级遥测强制抬到「必需」。
fn effective_target(item: &ItemDef, value: &ValueDef, profile: &SystemProfile) -> u32 {
    if is_enterprise_edition(profile) {
        return value.target;
    }
    match item.consumer_target {
        Some(consumer) => consumer,
        None => value.target,
    }
}

/// 不适用的项目不写入，并把原因如实返回，避免用户以为点了就一定有效。
fn availability(item: &ItemDef, profile: &SystemProfile) -> Option<String> {
    if !cfg!(windows) {
        return Some("一键优化目前只支持 Windows".to_string());
    }
    if profile.build > 0 && profile.build < item.min_build {
        return Some(format!(
            "需要 Windows Build {} 及以上，当前为 {}",
            item.min_build, profile.build
        ));
    }
    None
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeValueInfo {
    pub hive: String,
    pub path: String,
    pub name: String,
    pub target: u32,
    pub current: Option<u32>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeItem {
    pub id: String,
    pub group: String,
    /// 类别：privacy（隐私与通知）/ performance（性能）/ services（服务）/ updates（更新与安装）。
    pub category: String,
    pub name: String,
    pub description: String,
    /// low | medium | high
    pub risk: String,
    /// 这项改动实际会造成什么影响。
    pub impact: String,
    /// 是否需要重启或注销后才真正生效。
    pub requires_restart: bool,
    pub requires_admin: bool,
    /// applied（与目标值一致）| default（未设置）| custom（被其它程序改过）| unknown
    pub state: String,
    pub backed_up: bool,
    /// 当前系统/版本上是否真的会被系统读取；false 时 UI 应禁用该项。
    pub available: bool,
    pub unavailable_reason: Option<String>,
    /// 写入后真正生效的时机。
    pub applies: String,
    /// 实际收益方向：performance / quiet / privacy / updates / network。
    #[serde(default)]
    pub benefit: String,
    /// 实际效果评估：high（明显）/ medium（中等）/ low（有限）。
    #[serde(default)]
    pub effectiveness: String,
    /// 是否进入「智能优化」推荐集合：只选效果明确且低/中风险的项目。
    #[serde(default)]
    pub recommended: bool,
    pub values: Vec<OptimizeValueInfo>,
}

/// 优化前后的系统策略状态快照：用于展示真实变化，而不是只报「已优化 N 项」。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeEffectStats {
    pub applied: usize,
    pub available: usize,
    pub recommended_applied: usize,
    pub recommended_available: usize,
    pub high_effect_applied: usize,
    pub high_effect_available: usize,
    pub services_disabled: usize,
    pub services_available: usize,
    /// 已生效但系统要求重启/重新登录才能完全生效的项目数。
    pub pending_restart: usize,
    pub backed_up: usize,
    #[serde(default)]
    pub by_benefit: BTreeMap<String, usize>,
    #[serde(default)]
    pub by_benefit_available: BTreeMap<String, usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeSkip {
    pub id: String,
    pub reason: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeOutcome {
    pub changed: Vec<String>,
    pub skipped: Vec<OptimizeSkip>,
    pub message: String,
    pub elevated: bool,
    pub cancelled: bool,
    /// 本次批量执行中每一项的耗时与结果。
    #[serde(default)]
    pub items: Vec<OptimizeItemResult>,
    /// 本次批量执行总耗时（毫秒）。
    #[serde(default)]
    pub total_ms: u64,
    /// 本次批量执行的标识，用于整体撤销。
    #[serde(default)]
    pub session_id: String,
    /// 执行前后的策略状态快照；用于显示实际变化。
    #[serde(default)]
    pub effect_before: Option<OptimizeEffectStats>,
    #[serde(default)]
    pub effect_after: Option<OptimizeEffectStats>,
}

/// 单个优化项的执行结果，供前端展示逐项耗时与成败。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeItemResult {
    pub id: String,
    pub ok: bool,
    pub duration_ms: u64,
    /// 未成功时给出原因。
    #[serde(default)]
    pub reason: Option<String>,
}

/// 预设方案只是「一批 item id」，实际执行仍走现有的 apply 流程。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizePreset {
    pub id: String,
    pub name: String,
    pub description: String,
    pub item_ids: Vec<String>,
    /// 该方案允许的最高风险等级：low | medium | high
    pub risk_max: String,
}

/// 一次批量优化的历史批次，供前端展示与整体撤销。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeSessionInfo {
    pub session_id: String,
    pub at: u64,
    pub item_count: usize,
    pub item_ids: Vec<String>,
    /// 该批次涉及的项目是否都已还原。
    pub restored: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct BackupFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    values: BTreeMap<String, BackupValue>,
    /// 最近的操作批次元数据；只保留最近 20 个，备份值本身不受裁剪影响。
    #[serde(default)]
    sessions: Vec<SessionRecord>,
}

/// 操作批次：记录一次 apply 的标识、时间与项目列表。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionRecord {
    session_id: String,
    at: u64,
    item_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupValue {
    /// 变更前该注册表值是否存在。不存在时还原必须删除值，而不是写回空值。
    existed: bool,
    /// 变更前该注册表键是否存在。只有原本不存在的键才允许在还原时回收。
    ///
    /// 兼容取舍：升级前的备份没有这个字段，缺失时按 true 处理——宁可留下一个空键，
    /// 也不误删用户原有的键。
    #[serde(default = "default_true")]
    key_existed: bool,
    /// 旧备份只记录 DWORD 原值；新备份不再写入此字段，仅用于兼容读取。
    #[serde(default, skip_serializing)]
    value: u32,
    /// 原值的数据类型（Windows REG_* 编号），用于精确还原。
    /// 旧备份缺失时按 REG_DWORD 处理。
    #[serde(default = "default_dword_kind")]
    kind: u32,
    /// 原值的原始字节；旧备份为空时按 DWORD 的 value 还原。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    data: Vec<u8>,
}

/// REG_DWORD 的类型编号；写成常量便于非 Windows 测试也能校验兼容逻辑。
const REG_DWORD_KIND: u32 = 4;

fn default_true() -> bool {
    true
}

fn default_dword_kind() -> u32 {
    REG_DWORD_KIND
}

/// 变更前的值快照：值是否存在、键是否存在、原值类型与原始字节。
#[derive(Debug, Clone)]
struct ValueSnapshot {
    current: Option<u32>,
    key_existed: bool,
    kind: u32,
    data: Vec<u8>,
}

/// 还原动作只取决于变更前值是否存在：存在则精确写回，不存在则删除。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RestoreAction {
    Restore,
    Delete,
}

fn restore_action(previous: &BackupValue) -> RestoreAction {
    if previous.existed {
        RestoreAction::Restore
    } else {
        RestoreAction::Delete
    }
}

/// 只有明确记录「键原本不存在」时才允许回收本次新建的空键。
fn may_delete_created_key(previous: &BackupValue) -> bool {
    !previous.key_existed
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ElevatedRequest {
    nonce: String,
    base: String,
    mode: String,
    ids: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ElevatedResult {
    nonce: String,
    ok: bool,
    changed: Vec<String>,
    skipped: Vec<OptimizeSkip>,
    message: String,
    #[serde(default)]
    items: Vec<OptimizeItemResult>,
    #[serde(default)]
    total_ms: u64,
    #[serde(default)]
    session_id: String,
    #[serde(default)]
    effect_before: Option<OptimizeEffectStats>,
    #[serde(default)]
    effect_after: Option<OptimizeEffectStats>,
}

fn require_installed(base: &Path) -> Result<(), String> {
    if crate::modules::is_installed(base, MODULE_ID) {
        Ok(())
    } else {
        Err("性能优化模块尚未安装".to_string())
    }
}

/* ── backup file ─────────────────────────────────────────────── */

fn backup_path(base: &Path) -> PathBuf {
    base.join(BACKUP_FILE)
}

fn load_backup(base: &Path) -> BackupFile {
    fs::read_to_string(backup_path(base))
        .ok()
        .and_then(|text| serde_json::from_str::<BackupFile>(&text).ok())
        .unwrap_or_default()
}

fn save_backup(base: &Path, backup: &BackupFile) -> Result<(), String> {
    let data = serde_json::to_vec_pretty(backup).map_err(|error| error.to_string())?;
    fs::write(backup_path(base), data).map_err(|error| format!("无法保存优化备份：{error}"))
}

fn backup_key(value: &ValueDef) -> String {
    format!("{}|{}|{}", value.hive.tag(), value.key, value.name)
}

fn backed_up(item: &ItemDef, backup: &BackupFile) -> bool {
    item.values
        .iter()
        .any(|value| backup.values.contains_key(&backup_key(value)))
}

fn find_item(id: &str) -> Option<&'static ItemDef> {
    ITEMS.iter().find(|item| item.id == id)
}

fn normalize_ids(ids: Vec<String>) -> Vec<String> {
    let mut result: Vec<String> = ids
        .into_iter()
        .filter(|id| find_item(id).is_some())
        .collect();
    result.sort();
    result.dedup();
    result
}

fn item_requires_admin(item: &ItemDef) -> bool {
    item.values.iter().any(|value| value.hive == Hive::Hklm)
}

/// 是否需要重启或注销才生效；「重启资源管理器/游戏栏」不算系统重启。
fn item_requires_restart(item: &ItemDef) -> bool {
    let applies = item.applies;
    applies.contains("重新登录")
        || applies.contains("下次开机")
        || (applies.contains("重启")
            && !applies.contains("资源管理器")
            && !applies.contains("游戏栏"))
}

/// 实际收益方向：区分「真的影响资源/响应」与「只是隐私/通知开关」。
fn item_benefit(item: &ItemDef) -> &'static str {
    match item.id {
        "update-restart-asap" | "update-autoreboot" | "driver-updates" | "driver-coinstallers" => {
            "updates"
        }
        "network-throttling" | "delivery-optimization" => "network",
        "copilot" | "search-suggestions" | "start-recommendations" | "lock-screen-notifications"
        | "recent-docs" | "content-delivery" | "subscribed-content" | "soft-landing"
        | "oem-preinstalled-apps" | "preinstalled-apps" | "silent-installed-apps"
        | "rotating-lock-screen" | "sound-startup" | "widgets" => "quiet",
        id if id.starts_with("notif-") => "quiet",
        "system-responsiveness" | "power-throttling" | "visual-effects" | "transparency"
        | "whole-fs-search" | "game-dvr" => "performance",
        id if id.starts_with("svc-") => "performance",
        _ => "privacy",
    }
}

/// 实际效果评估：直接改善界面/响应/后台资源为高或中，纯通知/隐私开关不夸大。
fn item_effectiveness(item: &ItemDef) -> &'static str {
    match item.id {
        "visual-effects" | "transparency" | "power-throttling" | "game-dvr" | "whole-fs-search"
        | "svc-diagtrack" | "svc-dmwappush" | "widgets" => "high",
        "wifi-sense" | "sound-startup" | "rotating-lock-screen" | "soft-landing"
        | "network-throttling" | "oem-preinstalled-apps" | "voice-activation" | "recall" => "low",
        id if id.starts_with("notif-") => "low",
        _ => "medium",
    }
}

/// 「智能优化」只选真正值得动、风险不超过中等且可撤销的项目；
/// 高风险项、纯通知噪音与效果有限项留给用户按需手动勾选。
fn item_recommended(item: &ItemDef) -> bool {
    matches!(
        item.id,
        "visual-effects"
            | "transparency"
            | "system-responsiveness"
            | "power-throttling"
            | "game-dvr"
            | "whole-fs-search"
            | "widgets"
            | "svc-diagtrack"
            | "svc-dmwappush"
            | "svc-retail-demo"
            | "svc-fax"
            | "svc-wmp-network"
            | "svc-maps-broker"
            | "svc-geolocation"
            | "delivery-optimization"
            | "telemetry"
            | "advertising-id"
            | "consumer-features"
            | "start-recommendations"
            | "search-suggestions"
    )
}

fn item_applied(item: &ItemDef, profile: &SystemProfile) -> bool {
    if availability(item, profile).is_some() {
        return false;
    }
    item.values.iter().all(|value| {
        let target = effective_target(item, value, profile);
        matches!(read_value(value), Ok(Some(current)) if current == target)
    })
}

/// 统计当前注册表策略与备份状态；只统计当前系统可用的项目。
fn effect_stats(backup: &BackupFile, profile: &SystemProfile) -> OptimizeEffectStats {
    let mut stats = OptimizeEffectStats::default();
    for item in ITEMS {
        if availability(item, profile).is_some() {
            continue;
        }
        stats.available += 1;
        let benefit = item_benefit(item);
        *stats
            .by_benefit_available
            .entry(benefit.to_string())
            .or_insert(0) += 1;
        if item_recommended(item) {
            stats.recommended_available += 1;
        }
        if item_effectiveness(item) == "high" {
            stats.high_effect_available += 1;
        }
        if item.id.starts_with("svc-") {
            stats.services_available += 1;
        }
        if backed_up(item, backup) {
            stats.backed_up += 1;
        }
        if !item_applied(item, profile) {
            continue;
        }
        stats.applied += 1;
        *stats.by_benefit.entry(benefit.to_string()).or_insert(0) += 1;
        if item_recommended(item) {
            stats.recommended_applied += 1;
        }
        if item_effectiveness(item) == "high" {
            stats.high_effect_applied += 1;
        }
        if item.id.starts_with("svc-") {
            stats.services_disabled += 1;
        }
        if item_requires_restart(item) {
            stats.pending_restart += 1;
        }
    }
    stats
}

/* ── presets ─────────────────────────────────────────────────── */

fn ids_up_to(max: RiskLevel) -> Vec<String> {
    ITEMS
        .iter()
        .filter(|item| item.risk.rank() <= max.rank())
        .map(|item| item.id.to_string())
        .collect()
}

fn preset_list() -> Vec<OptimizePreset> {
    vec![
        OptimizePreset {
            id: "safe".to_string(),
            name: "保守".to_string(),
            description: "只关隐私与界面类开关，不动系统功能".to_string(),
            item_ids: ids_up_to(RiskLevel::Low),
            risk_max: RiskLevel::Low.as_str().to_string(),
        },
        OptimizePreset {
            id: "standard".to_string(),
            name: "推荐".to_string(),
            description: "常规精简，均可一键还原".to_string(),
            item_ids: ids_up_to(RiskLevel::Medium),
            risk_max: RiskLevel::Medium.as_str().to_string(),
        },
        OptimizePreset {
            id: "aggressive".to_string(),
            name: "激进".to_string(),
            description: "可能影响系统更新、休眠等功能，请先创建还原点".to_string(),
            item_ids: ids_up_to(RiskLevel::High),
            risk_max: RiskLevel::High.as_str().to_string(),
        },
    ]
}

/* ── sessions ────────────────────────────────────────────────── */

const MAX_SESSIONS: usize = 20;

/// 时间戳 + 进程内序列 + 纳秒后缀，足够区分批次，不需要加密强度。
fn new_session_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed) as u32;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.subsec_nanos())
        .unwrap_or(0);
    format!("{}-{:08x}{:04x}", now_millis(), nanos, seq & 0xffff)
}

/// 追加批次并裁剪到最近 20 条；只丢弃最旧的元数据，values 不受影响。
fn push_session(backup: &mut BackupFile, record: SessionRecord) {
    backup.sessions.push(record);
    let len = backup.sessions.len();
    if len > MAX_SESSIONS {
        backup.sessions.drain(0..len - MAX_SESSIONS);
    }
}

fn find_session<'a>(backup: &'a BackupFile, session_id: &str) -> Result<&'a SessionRecord, String> {
    backup
        .sessions
        .iter()
        .find(|record| record.session_id == session_id)
        .ok_or_else(|| format!("找不到操作批次「{session_id}」，可能已被清理"))
}

fn session_list(base: &Path) -> Vec<OptimizeSessionInfo> {
    let backup = load_backup(base);
    let mut list: Vec<OptimizeSessionInfo> = backup
        .sessions
        .iter()
        .map(|record| {
            let restored = record.item_ids.iter().all(|id| {
                find_item(id)
                    .map(|item| !backed_up(item, &backup))
                    .unwrap_or(true)
            });
            OptimizeSessionInfo {
                session_id: record.session_id.clone(),
                at: record.at,
                item_count: record.item_ids.len(),
                item_ids: record.item_ids.clone(),
                restored,
            }
        })
        .collect();
    // 最近的在最前面，便于前端展示「本次优化」。
    list.reverse();
    list
}

/// 优化项的类别，用于在界面按「隐私 / 性能 / 服务 / 更新」分组浏览。
/// 与前端 `optimizeCategoryFor`、mock 保持一致。
fn item_category(item: &ItemDef) -> &'static str {
    match item.id {
        "telemetry" | "activity-history" | "copilot" | "search-suggestions" | "advertising-id"
        | "start-recommendations" | "lock-screen-notifications" | "recent-docs" | "wifi-sense"
        | "error-reporting" | "remote-assistance" | "voice-activation" | "recall" | "sound-startup" => {
            "privacy"
        }
        id if id.starts_with("notif-") => "privacy",
        "system-responsiveness" | "power-throttling" | "visual-effects" | "transparency"
        | "network-throttling" | "widgets" | "game-dvr" | "whole-fs-search" => "performance",
        id if id.starts_with("svc-") => "services",
        _ => "updates",
    }
}

/* ── registry access ─────────────────────────────────────────── */

#[cfg(windows)]
fn root(hive: Hive) -> winreg::RegKey {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    match hive {
        Hive::Hklm => winreg::RegKey::predef(HKEY_LOCAL_MACHINE),
        Hive::Hkcu => winreg::RegKey::predef(HKEY_CURRENT_USER),
    }
}

#[cfg(windows)]
fn read_value(value: &ValueDef) -> Result<Option<u32>, String> {
    match root(value.hive).open_subkey(value.key) {
        Ok(key) => match key.get_value::<u32, _>(value.name) {
            Ok(current) => Ok(Some(current)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(format!("无法读取 {}：{error}", value.name)),
        },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("无法打开 {}：{error}", value.key)),
    }
}

#[cfg(not(windows))]
fn read_value(_value: &ValueDef) -> Result<Option<u32>, String> {
    Err("一键优化目前只支持 Windows".to_string())
}

#[cfg(windows)]
fn write_value(value: &ValueDef, target: u32) -> Result<(), String> {
    let (key, _) = root(value.hive)
        .create_subkey(value.key)
        .map_err(|error| format!("无法写入 {}：{}", value.key, reg_error_text(&error)))?;
    key.set_value(value.name, &target)
        .map_err(|error| format!("无法写入 {}：{}", value.name, reg_error_text(&error)))
}

#[cfg(windows)]
fn reg_type_from_u32(kind: u32) -> Option<winreg::enums::RegType> {
    use winreg::enums::*;
    Some(match kind {
        0 => REG_NONE,
        1 => REG_SZ,
        2 => REG_EXPAND_SZ,
        3 => REG_BINARY,
        4 => REG_DWORD,
        5 => REG_DWORD_BIG_ENDIAN,
        6 => REG_LINK,
        7 => REG_MULTI_SZ,
        8 => REG_RESOURCE_LIST,
        9 => REG_FULL_RESOURCE_DESCRIPTOR,
        10 => REG_RESOURCE_REQUIREMENTS_LIST,
        11 => REG_QWORD,
        _ => return None,
    })
}

/// 一次性读取变更前的完整快照：值/键是否存在、原值类型与原始字节。
#[cfg(windows)]
fn read_snapshot(value: &ValueDef) -> Result<ValueSnapshot, String> {
    use winreg::enums::REG_DWORD;

    let key = match root(value.hive).open_subkey(value.key) {
        Ok(key) => key,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(ValueSnapshot {
                current: None,
                key_existed: false,
                kind: REG_DWORD_KIND,
                data: Vec::new(),
            });
        }
        Err(error) => return Err(format!("无法打开 {}：{error}", value.key)),
    };
    match key.get_raw_value(value.name) {
        Ok(raw) => {
            // 与旧逻辑保持一致：只把 DWORD 视为可比较的值，其它类型不参与优化。
            if raw.vtype != REG_DWORD || raw.bytes.len() != 4 {
                return Err(format!("无法读取 {}：不是 DWORD 类型", value.name));
            }
            let bytes: [u8; 4] = raw.bytes[..4]
                .try_into()
                .map_err(|_| format!("无法读取 {}：数据长度异常", value.name))?;
            Ok(ValueSnapshot {
                current: Some(u32::from_le_bytes(bytes)),
                key_existed: true,
                kind: raw.vtype as u32,
                data: raw.bytes,
            })
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(ValueSnapshot {
            current: None,
            key_existed: true,
            kind: REG_DWORD_KIND,
            data: Vec::new(),
        }),
        Err(error) => Err(format!("无法读取 {}：{error}", value.name)),
    }
}

#[cfg(not(windows))]
fn read_snapshot(_value: &ValueDef) -> Result<ValueSnapshot, String> {
    Err("一键优化目前只支持 Windows".to_string())
}

#[cfg(windows)]
fn restore_value(value: &ValueDef, previous: &BackupValue) -> Result<(), String> {
    use winreg::enums::KEY_SET_VALUE;

    match restore_action(previous) {
        RestoreAction::Restore => {
            let (key, _) = root(value.hive)
                .create_subkey(value.key)
                .map_err(|error| format!("无法写入 {}：{}", value.key, reg_error_text(&error)))?;
            // 新备份带原始字节与类型，按原类型精确写回；旧备份退回 DWORD。
            if let (Some(vtype), false) =
                (reg_type_from_u32(previous.kind), previous.data.is_empty())
            {
                let raw = winreg::RegValue {
                    bytes: previous.data.clone(),
                    vtype,
                };
                return key.set_raw_value(value.name, &raw).map_err(|error| {
                    format!("无法还原 {}：{}", value.name, reg_error_text(&error))
                });
            }
            key.set_value(value.name, &previous.value)
                .map_err(|error| format!("无法还原 {}：{}", value.name, reg_error_text(&error)))
        }
        RestoreAction::Delete => {
            match root(value.hive).open_subkey_with_flags(value.key, KEY_SET_VALUE) {
                Ok(key) => match key.delete_value(value.name) {
                    Ok(()) => Ok(()),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                    Err(error) => Err(format!(
                        "无法删除 {}：{}",
                        value.name,
                        reg_error_text(&error)
                    )),
                },
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(error) => Err(format!(
                    "无法打开 {}：{}",
                    value.key,
                    reg_error_text(&error)
                )),
            }
        }
    }
}

/// 还原后回收本次优化新建、且已经空白的键；原有键一律保留。
#[cfg(windows)]
fn remove_created_key_if_empty(value: &ValueDef) {
    use winreg::enums::{KEY_READ, KEY_WRITE};

    // RegDeleteKey 需要 DELETE 权限，父键打开时一并申请。
    const DELETE_ACCESS: u32 = 0x0001_0000;
    let Some((parent, leaf)) = value.key.rsplit_once('\\') else {
        return;
    };
    let Ok(parent_key) =
        root(value.hive).open_subkey_with_flags(parent, KEY_READ | KEY_WRITE | DELETE_ACCESS)
    else {
        return;
    };
    let Ok(key) = parent_key.open_subkey_with_flags(leaf, KEY_READ) else {
        return;
    };
    // 键里还有子键或值说明不是空壳（可能被其它程序复用），不能删。
    // 枚举本身出错时也会产出条目，按「非空」处理更保守。
    let has_keys = key.enum_keys().next().is_some();
    let has_values = key.enum_values().next().is_some();
    if has_keys || has_values {
        return;
    }
    let _ = parent_key.delete_subkey(leaf);
}

#[cfg(not(windows))]
fn remove_created_key_if_empty(_value: &ValueDef) {}

/// 把注册表「拒绝访问」（ERROR_ACCESS_DENIED）翻译成可操作的中文提示，
/// 按当前进程是否已提权区分是「权限不够」还是「被系统/安全软件保护」。
#[cfg(windows)]
fn reg_error_text(error: &std::io::Error) -> String {
    if error.raw_os_error() == Some(5) {
        if is_elevated() {
            "拒绝访问：该项可能被系统策略或安全软件保护，管理员也无法写入；可忽略，或到 Windows 设置中手动调整".to_string()
        } else {
            "拒绝访问：缺少管理员权限，请以管理员身份运行启点后重试".to_string()
        }
    } else {
        error.to_string()
    }
}

#[cfg(not(windows))]
fn reg_error_text(error: &std::io::Error) -> String {
    error.to_string()
}

#[cfg(windows)]
pub fn is_elevated() -> bool {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::Security::{
        GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return false;
        }
        let mut elevation = TOKEN_ELEVATION::default();
        let mut size = 0u32;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            Some(&mut elevation as *mut _ as *mut std::ffi::c_void),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(token);
        ok && elevation.TokenIsElevated != 0
    }
}

#[cfg(not(windows))]
pub fn is_elevated() -> bool {
    false
}

/* ── describe ────────────────────────────────────────────────── */

fn describe(item: &ItemDef, backup: &BackupFile, profile: &SystemProfile) -> OptimizeItem {
    let mut values = Vec::new();
    let mut all_match = true;
    let mut all_missing = true;
    let mut unknown = false;
    for value in item.values {
        let target = effective_target(item, value, profile);
        match read_value(value) {
            Ok(current) => {
                if current != Some(target) {
                    all_match = false;
                }
                if current.is_some() {
                    all_missing = false;
                }
                values.push(OptimizeValueInfo {
                    hive: value.hive.label().to_string(),
                    path: value.key.to_string(),
                    name: value.name.to_string(),
                    target,
                    current,
                    error: None,
                });
            }
            Err(error) => {
                unknown = true;
                all_match = false;
                all_missing = false;
                values.push(OptimizeValueInfo {
                    hive: value.hive.label().to_string(),
                    path: value.key.to_string(),
                    name: value.name.to_string(),
                    target,
                    current: None,
                    error: Some(error),
                });
            }
        }
    }
    let state = if unknown {
        "unknown"
    } else if all_match {
        "applied"
    } else if all_missing {
        "default"
    } else {
        "custom"
    };
    let unavailable_reason = availability(item, profile);
    OptimizeItem {
        id: item.id.to_string(),
        group: item.group.to_string(),
        category: item_category(item).to_string(),
        name: item.name.to_string(),
        description: item.description.to_string(),
        risk: item.risk.as_str().to_string(),
        impact: item.impact.to_string(),
        requires_restart: item_requires_restart(item),
        requires_admin: item_requires_admin(item),
        state: state.to_string(),
        backed_up: backed_up(item, backup),
        available: unavailable_reason.is_none(),
        unavailable_reason,
        applies: item.applies.to_string(),
        benefit: item_benefit(item).to_string(),
        effectiveness: item_effectiveness(item).to_string(),
        recommended: item_recommended(item),
        values,
    }
}

pub fn list(base: &Path) -> Result<Vec<OptimizeItem>, String> {
    require_installed(base)?;
    let backup = load_backup(base);
    let profile = system_profile();
    Ok(ITEMS
        .iter()
        .map(|item| describe(item, &backup, profile))
        .collect())
}

/* ── apply / restore ─────────────────────────────────────────── */

#[cfg(windows)]
fn apply_local(base: &Path, ids: &[String]) -> Result<OptimizeOutcome, String> {
    let started = std::time::Instant::now();
    let at = now_millis();
    let session_id = new_session_id();
    let profile = system_profile();
    let mut backup = load_backup(base);
    let effect_before = Some(effect_stats(&backup, profile));
    let mut changed = Vec::new();
    let mut skipped = Vec::new();
    let mut results: Vec<OptimizeItemResult> = Vec::new();

    for id in ids {
        let item_started = std::time::Instant::now();
        // 统一记录本项结果：成功/跳过都带耗时，前端可展示逐项详情。
        macro_rules! record_skip {
            ($reason:expr) => {{
                let reason: String = $reason;
                skipped.push(OptimizeSkip {
                    id: id.clone(),
                    reason: reason.clone(),
                });
                results.push(OptimizeItemResult {
                    id: id.clone(),
                    ok: false,
                    duration_ms: item_started.elapsed().as_millis() as u64,
                    reason: Some(reason),
                });
                continue;
            }};
        }

        let Some(item) = find_item(id) else {
            record_skip!("未知优化项".to_string());
        };

        // 当前系统根本不会读取的策略，直接如实跳过。
        if let Some(reason) = availability(item, profile) {
            record_skip!(reason);
        }

        // 先完整读取，任一值读不到就不写入，避免留下半套配置。
        // 快照同时记录「值/键原本是否存在」与原始字节，供还原分支使用。
        let mut snapshots = Vec::with_capacity(item.values.len());
        let mut failure: Option<String> = None;
        for value in item.values {
            match read_snapshot(value) {
                Ok(snapshot) => snapshots.push(snapshot),
                Err(error) => {
                    failure = Some(error);
                    break;
                }
            }
        }
        if let Some(reason) = failure {
            record_skip!(reason);
        }
        let current: Vec<Option<u32>> = snapshots.iter().map(|snapshot| snapshot.current).collect();

        let targets: Vec<u32> = item
            .values
            .iter()
            .map(|value| effective_target(item, value, profile))
            .collect();

        // 已经等于目标值的项目不再写入，也不虚报“已优化”。
        if current
            .iter()
            .zip(&targets)
            .all(|(existing, target)| *existing == Some(*target))
        {
            record_skip!("已是目标值，无需改动".to_string());
        }

        // 记录将被改动值的原值；已备份过的保留最早那次的原值。
        let mut inserted = Vec::new();
        for (value, snapshot) in item.values.iter().zip(&snapshots) {
            let key = backup_key(value);
            if backup.values.contains_key(&key) {
                continue;
            }
            backup.values.insert(
                key.clone(),
                BackupValue {
                    existed: snapshot.current.is_some(),
                    key_existed: snapshot.key_existed,
                    value: snapshot.current.unwrap_or(0),
                    kind: snapshot.kind,
                    data: snapshot.data.clone(),
                },
            );
            inserted.push(key);
        }

        let mut written: Vec<&ValueDef> = Vec::new();
        let mut write_error: Option<String> = None;
        for ((value, target), existing) in item.values.iter().zip(&targets).zip(&current) {
            if *existing == Some(*target) {
                continue;
            }
            match write_value(value, *target) {
                Ok(()) => written.push(value),
                Err(error) => {
                    write_error = Some(error);
                    break;
                }
            }
        }

        // 写完立刻回读校验：策略值没有真正落到注册表就整项回滚，不报成功。
        if write_error.is_none() {
            for value in written.iter().copied() {
                let target = effective_target(item, value, profile);
                match read_value(value) {
                    Ok(Some(actual)) if actual == target => {}
                    Ok(actual) => {
                        write_error = Some(format!(
                            "{} 写入后校验不一致（期望 {}，读回 {}），已回滚该项",
                            value.name,
                            target,
                            actual
                                .map(|value| value.to_string())
                                .unwrap_or_else(|| "未设置".to_string())
                        ));
                        break;
                    }
                    Err(error) => {
                        write_error = Some(format!("{} 写入后无法回读校验：{error}", value.name));
                        break;
                    }
                }
            }
        }

        if let Some(reason) = write_error {
            // 回滚本项已写入的值，并清掉本次新增的备份记录。
            for value in written.iter().rev().copied() {
                if let Some(previous) = backup.values.get(&backup_key(value)) {
                    let _ = restore_value(value, previous);
                }
            }
            // 回滚同样要回收本次新建的空键，避免校验失败后残留空壳。
            for value in written.iter().copied() {
                if let Some(previous) = backup.values.get(&backup_key(value)) {
                    if may_delete_created_key(previous) {
                        remove_created_key_if_empty(value);
                    }
                }
            }
            for key in inserted {
                backup.values.remove(&key);
            }
            record_skip!(reason);
        }

        changed.push(id.clone());
        results.push(OptimizeItemResult {
            id: id.clone(),
            ok: true,
            duration_ms: item_started.elapsed().as_millis() as u64,
            reason: None,
        });
    }

    // 只记录真正有改动的批次，空批次不产生撤销入口。
    if !changed.is_empty() {
        push_session(
            &mut backup,
            SessionRecord {
                session_id: session_id.clone(),
                at,
                item_ids: changed.clone(),
            },
        );
    }

    // v2 增加 keyExisted / kind / data；旧 v1 备份仍可读取并按「原本存在」还原。
    backup.version = 2;
    save_backup(base, &backup)?;
    let effect_after = Some(effect_stats(&backup, profile));
    Ok(OptimizeOutcome {
        message: outcome_message("已优化", &changed, &skipped),
        changed,
        skipped,
        elevated: false,
        cancelled: false,
        items: results,
        total_ms: started.elapsed().as_millis() as u64,
        session_id,
        effect_before,
        effect_after,
    })
}

#[cfg(not(windows))]
fn apply_local(_base: &Path, _ids: &[String]) -> Result<OptimizeOutcome, String> {
    Err("一键优化目前只支持 Windows".to_string())
}

#[cfg(windows)]
fn restore_local(base: &Path, ids: &[String], all: bool) -> Result<OptimizeOutcome, String> {
    let started = std::time::Instant::now();
    let profile = system_profile();
    let mut backup = load_backup(base);
    let effect_before = Some(effect_stats(&backup, profile));
    let targets: Vec<String> = if all {
        ITEMS
            .iter()
            .filter(|item| backed_up(item, &backup))
            .map(|item| item.id.to_string())
            .collect()
    } else {
        ids.to_vec()
    };
    let mut changed = Vec::new();
    let mut skipped = Vec::new();
    let mut results: Vec<OptimizeItemResult> = Vec::new();

    for id in &targets {
        let item_started = std::time::Instant::now();
        let mut push_result = |ok: bool, reason: Option<String>| {
            results.push(OptimizeItemResult {
                id: id.clone(),
                ok,
                duration_ms: item_started.elapsed().as_millis() as u64,
                reason,
            });
        };
        let Some(item) = find_item(id) else {
            push_result(false, Some("未知优化项".to_string()));
            continue;
        };
        if !backed_up(item, &backup) {
            let reason = "这一项没有启点记录的原始值，未做改动".to_string();
            skipped.push(OptimizeSkip {
                id: id.clone(),
                reason: reason.clone(),
            });
            push_result(false, Some(reason));
            continue;
        }
        let mut failure: Option<String> = None;
        let mut restored = Vec::new();
        for value in item.values {
            let key = backup_key(value);
            let Some(previous) = backup.values.get(&key).cloned() else {
                continue;
            };
            if let Err(error) = restore_value(value, &previous) {
                failure = Some(error);
                break;
            }
            // 回读确认确实回到了原值（或原值本就不存在而被删除）。
            let verified = match read_value(value) {
                Ok(current) if previous.existed => current == Some(previous.value),
                Ok(current) => current.is_none(),
                Err(_) => false,
            };
            if !verified {
                failure = Some(format!("{} 还原后校验不一致，已保留原值备份", value.name));
                break;
            }
            restored.push(key);
        }
        // 值还原成功后再回收本次新建的空键；任一步失败都保留原状。
        if failure.is_none() {
            for value in item.values {
                if let Some(previous) = backup.values.get(&backup_key(value)) {
                    if may_delete_created_key(previous) {
                        remove_created_key_if_empty(value);
                    }
                }
            }
        }
        for key in restored {
            backup.values.remove(&key);
        }
        match failure {
            Some(reason) => {
                skipped.push(OptimizeSkip {
                    id: id.clone(),
                    reason: reason.clone(),
                });
                push_result(false, Some(reason));
            }
            None => {
                changed.push(id.clone());
                push_result(true, None);
            }
        }
    }

    save_backup(base, &backup)?;
    let effect_after = Some(effect_stats(&backup, profile));
    Ok(OptimizeOutcome {
        message: outcome_message("已还原", &changed, &skipped),
        changed,
        skipped,
        elevated: false,
        cancelled: false,
        items: results,
        total_ms: started.elapsed().as_millis() as u64,
        session_id: String::new(),
        effect_before,
        effect_after,
    })
}

#[cfg(not(windows))]
fn restore_local(_base: &Path, _ids: &[String], _all: bool) -> Result<OptimizeOutcome, String> {
    Err("一键优化目前只支持 Windows".to_string())
}

fn outcome_message(verb: &str, changed: &[String], skipped: &[OptimizeSkip]) -> String {
    if changed.is_empty() && skipped.is_empty() {
        return "没有需要变更的项目".to_string();
    }
    if changed.is_empty() {
        // 全部被跳过时，把第一个原因直接说出来，而不是含糊地报“跳过 N 项”。
        let reason = skipped
            .first()
            .map(|skip| skip.reason.as_str())
            .unwrap_or("没有项目被改动");
        return format!("没有项目被改动：{reason}");
    }
    let mut text = format!("{verb} {} 项，已回读校验", changed.len());
    if !skipped.is_empty() {
        text.push_str(&format!("；{} 项未改动", skipped.len()));
    }
    text
}

pub fn apply(base: &Path, ids: Vec<String>) -> Result<OptimizeOutcome, String> {
    require_installed(base)?;
    let ids = normalize_ids(ids);
    if ids.is_empty() {
        return Err("未选择任何优化项".to_string());
    }
    let needs_admin = ids
        .iter()
        .filter_map(|id| find_item(id))
        .any(item_requires_admin);
    if needs_admin && !is_elevated() {
        return elevate(base, "apply", &ids);
    }
    apply_local(base, &ids)
}

pub fn restore(base: &Path, ids: Vec<String>, all: bool) -> Result<OptimizeOutcome, String> {
    require_installed(base)?;
    let ids = normalize_ids(ids);
    if !all && ids.is_empty() {
        return Err("未选择需要还原的项目".to_string());
    }
    let needs_admin = ids
        .iter()
        .filter_map(|id| find_item(id))
        .any(item_requires_admin);
    if needs_admin && !is_elevated() {
        return elevate(base, "restore", &ids);
    }
    // 还原全部时，是否提权取决于仍有备份的系统级项目。
    if all && !is_elevated() {
        let backup = load_backup(base);
        let requires = ITEMS
            .iter()
            .filter(|item| backed_up(item, &backup))
            .any(item_requires_admin);
        if requires {
            return elevate(base, "restoreAll", &[]);
        }
    }
    restore_local(base, &ids, all)
}

/* ── sessions / presets / restore point ──────────────────────── */

fn app_base(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("无法定位数据目录：{error}"))?;
    fs::create_dir_all(&base).map_err(|error| format!("无法创建数据目录：{error}"))?;
    Ok(base)
}

/// 返回三套预设方案：保守（仅 Low）、推荐（Low + Medium）、激进（全部）。
#[tauri::command]
pub fn optimize_presets() -> Vec<OptimizePreset> {
    preset_list()
}

/// 返回最近的操作批次（新的在前），供前端展示「本次优化 × 项 / 撤销」。
#[tauri::command]
pub fn optimize_sessions(app: tauri::AppHandle) -> Vec<OptimizeSessionInfo> {
    match app_base(&app) {
        Ok(base) => session_list(&base),
        Err(_) => Vec::new(),
    }
}

/// 只还原指定批次涉及的项；已还原过的项由 restore_local 自动跳过。
fn undo_session_at(base: &Path, session_id: &str) -> Result<OptimizeOutcome, String> {
    let backup = load_backup(base);
    let record = find_session(&backup, session_id)?.clone();
    let pending: Vec<String> = record
        .item_ids
        .iter()
        .filter(|id| {
            find_item(id)
                .map(|item| backed_up(item, &backup))
                .unwrap_or(false)
        })
        .cloned()
        .collect();
    if pending.is_empty() {
        return Ok(OptimizeOutcome {
            message: "该批次的项目均已还原，无需重复操作".to_string(),
            session_id: session_id.to_string(),
            ..Default::default()
        });
    }
    let needs_admin = pending
        .iter()
        .filter_map(|id| find_item(id))
        .any(item_requires_admin);
    if needs_admin && !is_elevated() {
        return elevate(base, "undoSession", &[session_id.to_string()]);
    }
    let mut outcome = restore_local(base, &pending, false)?;
    outcome.session_id = session_id.to_string();
    Ok(outcome)
}

/// 整体撤销一次优化批次（按备份里记录的 itemIds 逐项还原）。
#[tauri::command]
pub fn undo_session(app: tauri::AppHandle, session_id: String) -> Result<OptimizeOutcome, String> {
    let base = app_base(&app)?;
    require_installed(&base)?;
    undo_session_at(&base, &session_id)
}

#[cfg(windows)]
fn restore_services_preamble() -> &'static str {
    // 卷影复制相关服务默认应为「手动」。部分优化工具会把它设为禁用，
    // 导致 Checkpoint-Computer 直接报 ServiceDisabled；这里恢复为默认并尝试启动。
    r#"foreach ($name in @('vss', 'swprv')) {
  try {
    $svc = Get-Service -Name $name -ErrorAction Stop
    if ([string]$svc.StartType -eq 'Disabled') {
      Set-Service -Name $name -StartupType Manual -ErrorAction Stop
      $svc = Get-Service -Name $name -ErrorAction Stop
      $script:qidianFixed += $name
    }
    if ($svc.Status -ne 'Running') {
      Start-Service -Name $name -ErrorAction Stop
    }
  } catch { }
}
"#
}

#[cfg(windows)]
fn create_restore_point_impl() -> Result<String, String> {
    // Checkpoint-Computer 需要管理员权限，先给出明确提示而不是等 PowerShell 报错。
    if !is_elevated() {
        return Err("创建还原点需要管理员权限，请以管理员身份运行启点后重试".to_string());
    }
    let script = format!(
        r#"$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$script:qidianFixed = @()
{}
try {{
  Checkpoint-Computer -Description 'QiDian 优化前' -RestorePointType MODIFY_SETTINGS
  if ($script:qidianFixed.Count -gt 0) {{
    Write-Output ('QIDIAN_RESTORE_OK:已恢复卷影复制服务 ' + ($script:qidianFixed -join '、') + ' 并创建还原点')
  }} else {{
    Write-Output 'QIDIAN_RESTORE_OK'
  }}
}} catch {{
  $ex = $_.Exception
  $raw = [string]$ex.Message
  if ($ex.InnerException -and $ex.InnerException.Message) {{
    $raw = $raw + ' ' + [string]$ex.InnerException.Message
  }}
  $fqid = [string]$_.FullyQualifiedErrorId
  if ($raw -match 'already been created|past 24 hours|1440|已经创建.*还原点|时间间隔|频率') {{
    Write-Output 'QIDIAN_RESTORE_FREQUENCY'
  }} elseif ($fqid -match 'ServiceDisabled' -or $raw -match 'disabled|已禁用|禁用|service cannot be started|无法启动.*服务') {{
    Write-Output 'QIDIAN_RESTORE_PROTECTION_DISABLED'
  }} else {{
    Write-Output ('QIDIAN_RESTORE_ERROR:' + $raw)
  }}
}}"#,
        restore_services_preamble()
    );
    let Some(bytes) = crate::powershell::run_encoded_with_timeout(&script, 90) else {
        return Err("无法启动 PowerShell 创建还原点".to_string());
    };
    let text = String::from_utf8_lossy(&bytes);
    if text.contains("QIDIAN_RESTORE_OK") {
        if let Some(note) = text.split("QIDIAN_RESTORE_OK:").nth(1) {
            let note = note.lines().next().unwrap_or("").trim();
            if !note.is_empty() {
                return Ok(format!("已创建系统还原点「QiDian 优化前」；{note}"));
            }
        }
        return Ok("已创建系统还原点「QiDian 优化前」".to_string());
    }
    if text.contains("QIDIAN_RESTORE_FREQUENCY") {
        return Err("无法创建还原点：24 小时内只能通过命令创建一次系统还原点，请稍后重试，或直接继续后手动创建".to_string());
    }
    if text.contains("QIDIAN_RESTORE_PROTECTION_DISABLED") {
        return Err("无法创建还原点：系统保护未开启或卷影复制服务异常，点击「开启系统保护并重试」会自动为本盘开启系统保护后重试".to_string());
    }
    if let Some(reason) = text.split("QIDIAN_RESTORE_ERROR:").nth(1) {
        let reason = reason.lines().next().unwrap_or("").trim();
        if reason.is_empty() {
            return Err("无法创建还原点：系统返回了空错误信息，请确认系统保护已开启后重试".to_string());
        }
        return Err(format!("无法创建还原点：{reason}"));
    }
    Err("创建还原点超时（90 秒）或未返回结果，请确认系统保护已开启后重试".to_string())
}

#[cfg(windows)]
fn enable_restore_protection_impl() -> Result<String, String> {
    if !is_elevated() {
        return Err("开启系统保护需要管理员权限，请以管理员身份运行启点后重试".to_string());
    }
    let script = format!(
        r#"$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$script:qidianFixed = @()
{}
try {{
  Enable-ComputerRestore -Drive ($env:SystemDrive + '\')
  Start-Sleep -Milliseconds 500
  Write-Output 'QIDIAN_RESTORE_ENABLE_OK'
}} catch {{
  $raw = [string]$_.Exception.Message
  if ($_.Exception.InnerException -and $_.Exception.InnerException.Message) {{
    $raw = $raw + ' ' + [string]$_.Exception.InnerException.Message
  }}
  Write-Output ('QIDIAN_RESTORE_ENABLE_ERROR:' + $raw)
}}"#,
        restore_services_preamble()
    );
    let Some(bytes) = crate::powershell::run_encoded_with_timeout(&script, 60) else {
        return Err("无法启动 PowerShell 开启系统保护".to_string());
    };
    let text = String::from_utf8_lossy(&bytes);
    if text.contains("QIDIAN_RESTORE_ENABLE_OK") {
        return Ok("已为本盘开启系统保护".to_string());
    }
    if let Some(reason) = text.split("QIDIAN_RESTORE_ENABLE_ERROR:").nth(1) {
        let reason = reason.lines().next().unwrap_or("").trim();
        if !reason.is_empty() {
            return Err(format!(
                "开启系统保护失败：{reason}。也可手动在「系统属性 → 系统保护」中为本盘开启后重试"
            ));
        }
    }
    Err("开启系统保护超时（60 秒）或未返回结果，请手动在「系统属性 → 系统保护」中开启后重试".to_string())
}

/// 创建系统还原点，不加入 apply 流程，由前端在激进预设前主动调用。
#[tauri::command]
pub fn create_restore_point(app: tauri::AppHandle) -> Result<String, String> {
    let _ = app;
    #[cfg(windows)]
    {
        create_restore_point_impl()
    }
    #[cfg(not(windows))]
    {
        Err("创建还原点目前只支持 Windows".to_string())
    }
}

/// 在用户确认后为本盘开启系统保护，供前端在创建还原点失败时一键重试。
#[tauri::command]
pub fn enable_restore_protection(app: tauri::AppHandle) -> Result<String, String> {
    let _ = app;
    #[cfg(windows)]
    {
        enable_restore_protection_impl()
    }
    #[cfg(not(windows))]
    {
        Err("开启系统保护目前只支持 Windows".to_string())
    }
}

/// 一键切换公共 DNS：把当前配置备份后写入指定预设（阿里/腾讯/Google/Cloudflare）。
/// 需要管理员权限的操作会走提权 CLI 分支，用户确认 UAC 后由子进程完成。
pub fn dns_set(base: &Path, preset: &str) -> Result<OptimizeOutcome, String> {
    require_installed(base)?;
    if !is_elevated() {
        return elevate(base, "dnsSet", &[preset.to_string()]);
    }
    crate::network::apply_dns(base, preset)
        .map(|message| OptimizeOutcome { message, ..Default::default() })
}

/// 还原为切换公共 DNS 前的原始配置（写回原地址或恢复自动获取），并清除备份。
pub fn dns_restore(base: &Path) -> Result<OptimizeOutcome, String> {
    require_installed(base)?;
    if !is_elevated() {
        return elevate(base, "dnsRestore", &[]);
    }
    crate::network::restore_dns(base)
        .map(|message| OptimizeOutcome { message, ..Default::default() })
}

/* ── elevation helper ────────────────────────────────────────── */

#[cfg(windows)]
fn elevate(base: &Path, mode: &str, ids: &[String]) -> Result<OptimizeOutcome, String> {
    use std::time::{Duration, Instant};
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let request_path = base.join(REQUEST_FILE);
    let result_path = base.join(RESULT_FILE);
    let nonce = format!("{}-{}", now_millis(), std::process::id());
    let request = ElevatedRequest {
        nonce: nonce.clone(),
        base: base.to_string_lossy().to_string(),
        mode: mode.to_string(),
        ids: ids.to_vec(),
    };
    fs::write(
        &request_path,
        serde_json::to_vec(&request).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("无法写入提权请求：{error}"))?;
    let _ = fs::remove_file(&result_path);

    let exe = std::env::current_exe().map_err(|error| format!("无法定位主程序：{error}"))?;
    let params = format!("{CLI_FLAG} \"{}\"", request_path.to_string_lossy());
    let outcome = unsafe {
        ShellExecuteW(
            HWND::default(),
            &HSTRING::from("runas"),
            &HSTRING::from(exe.to_string_lossy().to_string()),
            &HSTRING::from(params),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if outcome.0 as isize <= 32 {
        return Ok(OptimizeOutcome {
            changed: Vec::new(),
            skipped: Vec::new(),
            message: "已取消管理员授权，未做任何改动".to_string(),
            elevated: false,
            cancelled: true,
            ..Default::default()
        });
    }

    let deadline = Instant::now() + Duration::from_millis(ELEVATE_TIMEOUT_MS);
    while Instant::now() < deadline {
        if let Ok(text) = fs::read_to_string(&result_path) {
            if let Ok(result) = serde_json::from_str::<ElevatedResult>(&text) {
                if result.nonce == nonce {
                    let _ = fs::remove_file(&result_path);
                    let _ = fs::remove_file(&request_path);
                    if !result.ok {
                        return Err(result.message);
                    }
                    return Ok(OptimizeOutcome {
                        changed: result.changed,
                        skipped: result.skipped,
                        message: result.message,
                        elevated: true,
                        cancelled: false,
                        items: result.items,
                        total_ms: result.total_ms,
                        session_id: result.session_id,
                        effect_before: result.effect_before,
                        effect_after: result.effect_after,
                    });
                }
            }
        }
        std::thread::sleep(Duration::from_millis(120));
    }

    Ok(OptimizeOutcome {
        changed: Vec::new(),
        skipped: Vec::new(),
        message: "仍在等待管理员授权；如果稍后确认，刷新本页即可看到结果".to_string(),
        elevated: false,
        cancelled: true,
        ..Default::default()
    })
}

#[cfg(not(windows))]
fn elevate(_base: &Path, _mode: &str, _ids: &[String]) -> Result<OptimizeOutcome, String> {
    Err("一键优化目前只支持 Windows".to_string())
}

/* ── elevated CLI ────────────────────────────────────────────── */

fn handle_request(path: &Path) -> ElevatedResult {
    let text = fs::read_to_string(path).unwrap_or_default();
    let request = match serde_json::from_str::<ElevatedRequest>(&text) {
        Ok(request) => request,
        Err(error) => {
            return ElevatedResult {
                ok: false,
                message: format!("无法读取优化请求：{error}"),
                ..Default::default()
            }
        }
    };
    let base = PathBuf::from(&request.base);
    let outcome = match request.mode.as_str() {
        "apply" => apply_local(&base, &request.ids),
        "restore" => restore_local(&base, &request.ids, false),
        "restoreAll" => restore_local(&base, &[], true),
        "undoSession" => match request.ids.first() {
            Some(session) => undo_session_at(&base, session),
            None => Err("缺少批次标识".to_string()),
        },
        "dnsSet" => match request.ids.first() {
            Some(preset) => crate::network::apply_dns(&base, preset)
                .map(|message| OptimizeOutcome { message, ..Default::default() }),
            None => Err("缺少 DNS 预设".to_string()),
        },
        "dnsRestore" => crate::network::restore_dns(&base)
            .map(|message| OptimizeOutcome { message, ..Default::default() }),
        _ => Err("未知的优化操作".to_string()),
    };
    match outcome {
        Ok(result) => ElevatedResult {
            nonce: request.nonce,
            ok: true,
            changed: result.changed,
            skipped: result.skipped,
            message: result.message,
            items: result.items,
            total_ms: result.total_ms,
            session_id: result.session_id,
            effect_before: result.effect_before,
            effect_after: result.effect_after,
        },
        Err(error) => ElevatedResult {
            nonce: request.nonce,
            ok: false,
            message: error,
            ..Default::default()
        },
    }
}

/// 提权子进程入口：命中命令行标记时执行请求并退出，不启动窗口。
pub fn run_cli() -> Option<i32> {
    let mut args = std::env::args_os();
    let mut request: Option<PathBuf> = None;
    while let Some(arg) = args.next() {
        if arg == CLI_FLAG {
            request = args.next().map(PathBuf::from);
            break;
        }
    }
    let Some(request_path) = request else {
        return None;
    };
    let result = handle_request(&request_path);
    if let Ok(data) = serde_json::to_vec(&result) {
        let base = fs::read_to_string(&request_path)
            .ok()
            .and_then(|text| serde_json::from_str::<ElevatedRequest>(&text).ok())
            .map(|request| PathBuf::from(request.base));
        if let Some(base) = base {
            let _ = fs::write(base.join(RESULT_FILE), data);
        }
    }
    Some(if result.ok { 0 } else { 1 })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 旧备份只有 existed/value：新字段缺失时必须按「原本存在」处理，
    /// 保留旧行为（写回原值、不删键）。
    #[test]
    fn legacy_backup_defaults_to_existing() {
        let legacy: BackupValue = serde_json::from_str(r#"{"existed":true,"value":1}"#).unwrap();
        assert!(legacy.key_existed);
        assert_eq!(legacy.kind, REG_DWORD_KIND);
        assert!(legacy.data.is_empty());
        assert_eq!(restore_action(&legacy), RestoreAction::Restore);
        assert!(!may_delete_created_key(&legacy));

        let legacy_absent: BackupValue = serde_json::from_str(r#"{"existed":false}"#).unwrap();
        assert!(legacy_absent.key_existed);
        assert_eq!(restore_action(&legacy_absent), RestoreAction::Delete);
        // 旧备份无法证明键是本次新建，因此不回收键。
        assert!(!may_delete_created_key(&legacy_absent));
    }

    /// 新备份：原本不存在的值走删除分支，原本不存在的键才允许回收。
    #[test]
    fn newly_created_value_and_key_are_removed() {
        let created: BackupValue =
            serde_json::from_str(r#"{"existed":false,"keyExisted":false,"kind":4}"#).unwrap();
        assert_eq!(restore_action(&created), RestoreAction::Delete);
        assert!(may_delete_created_key(&created));

        let existing_key: BackupValue =
            serde_json::from_str(r#"{"existed":false,"keyExisted":true,"kind":4}"#).unwrap();
        assert_eq!(restore_action(&existing_key), RestoreAction::Delete);
        assert!(!may_delete_created_key(&existing_key));
    }

    /// 原本存在的值必须按原类型原字节写回，而不是只写回 u32。
    #[test]
    fn existing_value_keeps_type_and_bytes() {
        let previous = BackupValue {
            existed: true,
            key_existed: true,
            value: 0,
            kind: 1,
            data: b"custom".to_vec(),
        };
        let text = serde_json::to_string(&previous).unwrap();
        let parsed: BackupValue = serde_json::from_str(&text).unwrap();
        assert_eq!(parsed.kind, 1);
        assert_eq!(parsed.data, b"custom".to_vec());
        assert_eq!(restore_action(&parsed), RestoreAction::Restore);
    }

    /// 51 项必须全部补齐风险等级与非空影响说明，且 id 不重复。
    #[test]
    fn every_item_has_risk_and_impact() {
        assert_eq!(ITEMS.len(), 51);
        let mut ids = std::collections::BTreeSet::new();
        for item in ITEMS {
            assert!(ids.insert(item.id), "重复的优化项 id：{}", item.id);
            assert!(
                !item.impact.trim().is_empty(),
                "{} 缺少影响说明",
                item.id
            );
            assert!(
                matches!(
                    item.risk.as_str(),
                    "low" | "medium" | "high"
                ),
                "{} 风险等级非法",
                item.id
            );
            assert!(!item.description.trim().is_empty());
        }
    }

    /// 每个项目必须有明确的收益方向、实际效果评估，且推荐项不含高风险或低效果项。
    #[test]
    fn every_item_has_effect_metadata() {
        let mut recommended = 0usize;
        for item in ITEMS {
            assert!(
                matches!(
                    item_benefit(item),
                    "performance" | "quiet" | "privacy" | "updates" | "network"
                ),
                "{} 收益方向非法",
                item.id
            );
            assert!(
                matches!(item_effectiveness(item), "high" | "medium" | "low"),
                "{} 效果评估非法",
                item.id
            );
            if item_recommended(item) {
                recommended += 1;
                assert!(
                    item.risk.rank() <= RiskLevel::Medium.rank(),
                    "推荐项 {} 不应为高风险",
                    item.id
                );
                assert_ne!(item_effectiveness(item), "low", "推荐项 {} 不应是低效果", item.id);
            }
        }
        assert!(recommended >= 12, "推荐集合过少：{recommended}");
        assert!(item_recommended(find_item("visual-effects").unwrap()));
        assert!(!item_recommended(find_item("driver-coinstallers").unwrap()));
        assert!(!item_recommended(find_item("network-throttling").unwrap()));
        assert_eq!(item_effectiveness(find_item("network-throttling").unwrap()), "low");
    }

    /// 预设集合必须满足 safe ⊂ standard ⊂ aggressive。
    #[test]
    fn presets_are_nested() {
        let presets = preset_list();
        assert_eq!(presets.len(), 3);
        let safe: std::collections::BTreeSet<&String> =
            presets[0].item_ids.iter().collect();
        let standard: std::collections::BTreeSet<&String> =
            presets[1].item_ids.iter().collect();
        let aggressive: std::collections::BTreeSet<&String> =
            presets[2].item_ids.iter().collect();

        assert_eq!(presets[0].id, "safe");
        assert_eq!(presets[1].id, "standard");
        assert_eq!(presets[2].id, "aggressive");
        assert!(safe.is_subset(&standard));
        assert!(standard.is_subset(&aggressive));
        assert_eq!(aggressive.len(), ITEMS.len());
        // 保守方案只含 Low 风险项。
        for id in &safe {
            assert_eq!(find_item(id).unwrap().risk, RiskLevel::Low);
        }
        // 推荐方案不含 High 风险项。
        for id in &standard {
            assert!(find_item(id).unwrap().risk.rank() <= RiskLevel::Medium.rank());
        }
    }

    /// 批次元数据超过 20 条时丢弃最旧的，备份值本身保留。
    #[test]
    fn sessions_are_trimmed_to_twenty() {
        let mut backup = BackupFile::default();
        backup.values.insert(
            "hkcu|k|v".to_string(),
            BackupValue {
                existed: true,
                key_existed: true,
                value: 1,
                kind: REG_DWORD_KIND,
                data: Vec::new(),
            },
        );
        for index in 0..25 {
            push_session(
                &mut backup,
                SessionRecord {
                    session_id: format!("s{index}"),
                    at: index,
                    item_ids: vec!["telemetry".to_string()],
                },
            );
        }
        assert_eq!(backup.sessions.len(), MAX_SESSIONS);
        assert_eq!(backup.sessions.first().unwrap().session_id, "s5");
        assert_eq!(backup.sessions.last().unwrap().session_id, "s24");
        // 裁剪只丢元数据，备份值不受影响。
        assert!(backup.values.contains_key("hkcu|k|v"));
    }

    /// 撤销不存在的批次要返回明确错误，而不是静默成功。
    #[test]
    fn undo_unknown_session_reports_error() {
        let dir = std::env::temp_dir().join(format!("qidian-optimize-test-{}", new_session_id()));
        fs::create_dir_all(&dir).unwrap();
        let error = undo_session_at(&dir, "missing-session").unwrap_err();
        assert!(error.contains("找不到操作批次"));
        let _ = fs::remove_dir_all(&dir);
    }
}

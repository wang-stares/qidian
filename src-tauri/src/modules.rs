use serde::Serialize;
use serde_json::Value;
use std::cmp::Ordering;
use std::fs;
use std::path::{Path, PathBuf};

const MODULES: &[ModuleDef] = &[
    ModuleDef {
        id: "background",
        name: "后台管理",
        version: "2.5.0",
        description: "管理注册表、启动文件夹、计划任务与自动服务里的自启动：解析发布者与路径、按用途分类并给出建议原因；启动项与进程分类采用名称/路径/发布者/描述加权评分与单词边界匹配，更新器意图词优先；支持搜索、筛选与排序。注册表 / 启动文件夹项、计划任务与第三方自动服务均可直接启用 / 禁用，修改后回读校验实际状态；通过启点禁用的服务保留恢复记录与原始延迟启动配置，可随时恢复；一次性与组策略项只读。进程页合并 0.3 秒 CPU 采样，显示每个进程、每个应用分组和总览的 CPU 占用，默认按 CPU 排序并标出高占用项；计划任务与自动服务并行读取、进程路径缓冲复用，隐藏后释放缓存。",
        features: &[
            "全量自启动扫描",
            "发布者与路径解析",
            "用途分类与建议原因",
            "搜索与筛选",
            "启动影响评估",
            "影响总览",
            "启动项排序",
            "一键关闭建议项",
            "计划任务启停",
            "自动服务启停",
            "服务配置恢复",
            "启动项回读校验",
            "进程 CPU 占用",
            "进程 CPU 排序",
            "高占用提示",
            "进程分组与结束",
            "进程用途说明",
            "进程搜索与筛选",
            "关键进程保护",
            "启动项并行探测",
            "隐藏释放缓存",
            "加权分类算法",
        ],
        dependencies: &[],
        permissions: &["读取注册表", "写入注册表", "修改启动文件夹", "结束进程", "管理计划任务与系统服务"],
        resident: false,
        manifest: include_str!("../resources/modules/background/manifest.json"),
    },
    ModuleDef {
        id: "performance",
        name: "系统体检",
        version: "1.9.0",
        description: "只做体检不插手优化：评分构成（内存/CPU/系统盘/启动项/磁盘健康五维）采用分段线性平滑评分，保留关键阈值分值；逐项体检清单（内存、提交内存、CPU、磁盘、磁盘健康、启动项、电源计划、运行时长、待重启更新、系统版本与电池）、物理磁盘健康、资源排行与评分趋势；重新体检后对比上次快照的评分、内存占用、系统盘可用空间、启用启动项与问题项变化，并支持一键复制体检报告。",
        features: &[
            "体检评分",
            "评分构成",
            "体检项清单",
            "扣分明细",
            "提交内存",
            "电池状态",
            "一键复制报告",
            "复检对比",
            "问题项对比",
            "CPU 采样",
            "多磁盘状态",
            "磁盘健康",
            "资源排行",
            "评分趋势",
            "清理记录",
            "待重启检查",
            "平滑评分曲线",
        ],
        dependencies: &[],
        permissions: &["读取系统信息", "采集 CPU 与磁盘状态", "运行 PowerShell 查询", "写入本地体检记录"],
        resident: false,
        manifest: include_str!("../resources/performance/manifest.json"),
    },
    ModuleDef {
        id: "optimize",
        name: "系统优化",
        version: "2.8.0",
        description: "集中所有主动优化动作：可撤销的一键优化（51 项，按实际收益方向与效果评估分级，智能优化只选效果明确且风险不超过中等的推荐项，执行前后对比真实生效状态，支持保守/推荐/激进三套预设、系统还原点、整批撤销）、36 处垃圾清理（系统临时目录、更新与传递缓存、浏览器 / 开发工具 / 聊天软件 / 显卡缓存、转储、旧系统目录等，支持清理后复扫、清理前后系统盘可用空间核对与空目录清理、失败原因与重启后释放统计）、磁盘空间分析（顶层与逐层子目录钻取、根目录文件、最大文件排行与资源管理器定位）、休眠管理（查看 hiberfil.sys 占用、关闭休眠释放空间并回读校验）、电源计划（含卓越性能）、公共 DNS 解析测速与一键切换（阿里/腾讯/Google/Cloudflare，切换后回读校验、可还原）与网络诊断、深层内存清理；体检监控已拆分到「系统体检」插件。",
        features: &["一键优化", "风险分级", "影响说明", "实际效果审计", "智能推荐集合", "优化前后快照", "预设方案", "系统还原点", "还原点修复", "批次撤销", "原值备份", "单项还原", "类别筛选", "临时文件清理", "更新缓存清理", "预读取缓存清理", "回收站清理", "清理后复扫", "清理前后空间核对", "彻底清理空目录", "失败原因说明", "更多应用缓存", "磁盘空间分析", "目录钻取", "最大文件排行", "磁盘目录定位", "休眠管理", "关闭休眠释放空间", "电源计划", "卓越性能", "公共 DNS 切换", "DNS 快速切换", "DNS 切换校验", "DNS 解析测速", "DNS 还原", "网络诊断", "刷新 DNS", "深度内存清理"],
        dependencies: &[],
        permissions: &["修改注册表", "需要管理员权限", "修改系统服务与计划任务", "删除临时文件", "切换电源计划", "修改网络 DNS 配置"],
        resident: false,
        manifest: include_str!("../resources/modules/optimize/manifest.json"),
    },
    ModuleDef {
        id: "memory",
        name: "内存管理",
        version: "3.1.0",
        description: "综合阈值位置、绝对使用率、可用安全余量、提交内存与时间加权增长趋势计算内存压力指数，按 60 秒预测提前降档，趋势置信度按样本量与拟合度缩放；自动模式采用系统通知 + 自适应巡检（15–300 秒），前台应用整组进程自动跳过，窗口可见进入低占用时按需释放一次；阈值随物理内存连续插值、电池电量分级下调，EWMA 按实际经过时间平滑；空闲释放冷却按压力与上次回收自适应，支持定时释放、近 7 天历史、候选多选批量释放、进程级展开与单进程释放、保护名单、指数退避冷却、按规模/回收率/新鲜度评分的优先级与预算内候选替换、逐次释放报告（自动与手动释放均记录前后可用内存，报告与调节记录本地持久化），以及管理员级系统缓存与待机列表清理。",
        features: &["自动识别内存", "智能阈值", "多因子压力指数", "趋势预测", "自适应间隔", "自适应冷却", "工作集释放", "候选优先级评分", "释放力度", "释放预算与冷却", "释放报告", "释放报告持久化", "释放前后可用内存核对", "系统缓存清理", "待机列表清理", "深度释放", "空闲释放", "定时释放", "近 7 天历史", "候选多选释放", "进程级释放", "保护名单搜索", "提交内存", "提交压力", "采样趋势", "隐藏挂起", "调节记录", "时间加权趋势预测", "置信度加权", "预算内候选替换", "自适应巡检", "前台应用组保护", "时间加权平滑", "连续智能阈值", "电量分级阈值", "空闲冷却自适应"],
        dependencies: &[],
        permissions: &["常驻后台线程", "需要管理员权限", "修改进程工作集", "调整 WebView2 内存档位", "清理系统缓存"],
        resident: true,
        manifest: include_str!("../resources/modules/memory/manifest.json"),
    },
    ModuleDef {
        id: "cleanup",
        name: "应用管理",
        version: "4.3.0",
        description: "管理已安装应用：支持运行中进程检测与筛选、启动台真实图标复用、名称/发布者/路径/版本搜索、可卸载/便携版/运行中/用户范围/目录缺失筛选与多字段排序；便携版与未登记应用同样可查看详情与实测占用；「计算实际占用」同时统计安装目录、关联数据目录与文件数，关联数据目录采用加权评分匹配并规避短名误匹配，详情展示总占用构成并可复制数据目录，导出 CSV 可携带实测、数据占用与运行状态；残留引用保护支持紧凑名称；注册表残留支持详细失效原因、搜索与复制路径；失效快捷方式支持搜索、复制目标与打开所在文件夹；记录卸载后自动复检安装目录、关联数据目录、失效快捷方式与卸载登记项，自动清理失效快捷方式、失效登记并支持继续清理剩余残留；记录卸载摘要；支持调用自带卸载程序、清理安装目录，并可勾选同时清理匹配的关联数据目录（LocalAppData / Roaming / ProgramData）。",
        features: &[
            "已安装应用列表",
            "搜索与多条件筛选",
            "多字段排序",
            "应用详情与数据目录",
            "实测占用统计",
            "导出应用列表",
            "调用自带卸载程序",
            "完全清除安装文件夹",
            "卸载历史记录",
            "安装目录两级扫描",
            "应用数据目录扫描",
            "疑似残留标记",
            "忽略名单",
            "引用保护",
            "确认后删除",
            "注册表残留扫描",
            "失效快捷方式",
            "复制卸载命令",
            "详情并行统计",
            "便携版详情与占用统计",
            "关联数据占用统计",
            "目录缺失筛选",
            "导出实测占用",
            "加权数据目录匹配",
            "紧凑名称引用保护",
            "运行中进程检测",
            "应用真实图标复用",
            "注册表残留搜索",
            "失效快捷方式搜索",
            "快捷方式快捷操作",
            "卸载清理关联数据目录",
            "卸载后残留复检",
            "自动清理失效登记",
            "自动清理失效快捷方式",
            "继续清理剩余残留",
        ],
        dependencies: &[],
        permissions: &["需要管理员权限", "删除文件与文件夹", "修改注册表", "调用应用卸载程序"],
        resident: false,
        manifest: include_str!("../resources/modules/cleanup/manifest.json"),
    },
    ModuleDef {
        id: "boot",
        name: "启动与托盘",
        version: "1.5.0",
        description: "自定义显示/隐藏快捷键，为常用应用设置全局启动快捷键（支持名称/拼音/发布者搜索，可从应用右键或命令中心 Ctrl+Shift+K 直达）；全屏或指定应用在前台时自动暂停全部快捷键；托盘右键可直接启动自选的常用应用，关闭窗口可隐藏或退出。",
        features: &["系统托盘", "自定义全局快捷键", "应用快捷键", "应用搜索选择", "右键/命令中心直达", "全屏/指定应用避让", "托盘快捷启动", "托盘应用自选", "托盘按需刷新", "关闭行为可选", "开机自启动", "单实例", "命令中心入口"],
        dependencies: &[],
        permissions: &["读写系统托盘", "注册全局热键", "安装低级键盘钩子", "修改注册表（开机自启）"],
        resident: true,
        manifest: include_str!("../resources/modules/boot/manifest.json"),
    },
];

struct ModuleDef {
    id: &'static str,
    name: &'static str,
    version: &'static str,
    description: &'static str,
    features: &'static [&'static str],
    dependencies: &'static [&'static str],
    permissions: &'static [&'static str],
    resident: bool,
    manifest: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleStatus {
    pub id: String,
    pub name: String,
    /// 内置清单里的最新版本；已安装版本见 `installed_version`。
    pub version: String,
    pub description: String,
    pub features: Vec<String>,
    pub installed: bool,
    /// 从 install.json 的 moduleVersion 读取；旧记录缺该字段时为 None。
    pub installed_version: Option<String>,
    /// 已安装且已安装版本与内置版本不同（旧记录缺版本按可更新处理）。
    pub updatable: bool,
    /// 已安装但 install.json 缺失、损坏或不可读。
    pub needs_reinstall: bool,
    pub installed_at: Option<u64>,
    pub size_bytes: u64,
    pub runtime: String,
    pub dependencies: Vec<String>,
    pub permissions: Vec<String>,
    /// 是否在运行时常驻线程、钩子或托盘。
    pub resident: bool,
}

pub fn list(base: &Path) -> Vec<ModuleStatus> {
    MODULES
        .iter()
        .map(|module| status(base, module))
        .collect()
}

pub fn is_installed(base: &Path, id: &str) -> bool {
    present(&module_dir(base, id))
}

pub fn get(base: &Path, id: &str) -> Option<ModuleStatus> {
    find(id).map(|module| status(base, module))
}

pub fn install(app: &tauri::AppHandle, base: &Path, id: &str) -> Result<Vec<ModuleStatus>, String> {
    let module = find(id).ok_or_else(|| "未知插件".to_string())?;
    let dir = module_dir(base, id);
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建插件目录：{error}"))?;
    write_manifest(&dir, module)?;
    write_record(&dir, module, crate::store::now_millis(), None)?;
    if let Err(error) = crate::module_install_hook(app, id) {
        let _ = fs::remove_dir_all(&dir);
        return Err(error);
    }
    Ok(list(base))
}

/// 用最新内置清单覆盖插件文件并重跑安装钩子；保留原 installedAt，记录 updatedAt。
pub fn update(app: &tauri::AppHandle, base: &Path, id: &str) -> Result<Vec<ModuleStatus>, String> {
    let module = find(id).ok_or_else(|| "未知插件".to_string())?;
    if !is_installed(base, id) {
        return Err("插件尚未安装".to_string());
    }
    let dir = module_dir(base, id);
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建插件目录：{error}"))?;
    let record = read_record(&dir);
    let now = crate::store::now_millis();
    let installed_at = record.installed_at.unwrap_or(now);
    write_manifest(&dir, module)?;
    write_record(&dir, module, installed_at, Some(now))?;
    crate::module_install_hook(app, id)?;
    Ok(list(base))
}

/// 应用启动时自动升级已安装插件：内置版本高于已安装版本（或旧记录缺少版本、
/// 清单内容有变化）时覆盖清单并更新 install.json，保留 installedAt 并写入 updatedAt。
///
/// 这里只负责落盘，不重复调用安装钩子：启动流程随后会像往常一样初始化
/// boot / memory 等常驻模块，避免托盘与内存监视重复启动。
/// 应用降级时若已安装插件版本更高，则保持不变，不做降级覆盖。
pub fn auto_update(base: &Path) -> Vec<String> {
    let mut updated = Vec::new();
    for module in MODULES {
        let dir = module_dir(base, module.id);
        if !present(&dir) {
            continue;
        }
        let record = read_record(&dir);
        let manifest_outdated = fs::read_to_string(dir.join("manifest.json"))
            .map(|text| text != module.manifest)
            .unwrap_or(true);
        let should_update = match record.module_version.as_deref() {
            // 旧版本 install.json 没有 moduleVersion 或文件损坏：补全到当前版本。
            None => true,
            Some(installed) => match compare_versions(installed, module.version) {
                Ordering::Less => true,
                Ordering::Equal => manifest_outdated,
                // 应用降级时保留更新版本的插件文件，不在启动时悄悄降级。
                Ordering::Greater => false,
            },
        };
        if !should_update {
            continue;
        }
        let now = crate::store::now_millis();
        let installed_at = record.installed_at.unwrap_or(now);
        if fs::create_dir_all(&dir).is_err() {
            continue;
        }
        if write_manifest(&dir, module).is_err() {
            continue;
        }
        if write_record(&dir, module, installed_at, Some(now)).is_err() {
            continue;
        }
        updated.push(format!("{} v{}", module.name, module.version));
    }
    updated
}

pub fn uninstall(
    app: &tauri::AppHandle,
    base: &Path,
    id: &str,
) -> Result<Vec<ModuleStatus>, String> {
    if find(id).is_none() {
        return Err("未知插件".to_string());
    }
    crate::module_uninstall_hook(app, id);
    let dir = module_dir(base, id);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|error| format!("无法卸载插件：{error}"))?;
    }
    Ok(list(base))
}

pub fn name(id: &str) -> String {
    find(id)
        .map(|module| module.name.to_string())
        .unwrap_or_else(|| id.to_string())
}

fn find(id: &str) -> Option<&'static ModuleDef> {
    MODULES.iter().find(|module| module.id == id)
}

fn module_dir(base: &Path, id: &str) -> PathBuf {
    base.join("modules").join(id)
}

/// 插件目录里只要有清单或安装记录，就视为已安装；
/// 只有安装记录缺失/损坏时才标记 needsReinstall。
fn present(dir: &Path) -> bool {
    dir.join("manifest.json").is_file() || dir.join("install.json").is_file()
}

#[derive(Default)]
struct InstallRecord {
    /// install.json 存在且能解析为 JSON 对象。
    readable: bool,
    installed_at: Option<u64>,
    module_version: Option<String>,
}

fn read_record(dir: &Path) -> InstallRecord {
    let Ok(text) = fs::read_to_string(dir.join("install.json")) else {
        return InstallRecord::default();
    };
    let Ok(value) = serde_json::from_str::<Value>(&text) else {
        return InstallRecord::default();
    };
    if !value.is_object() {
        return InstallRecord::default();
    }
    InstallRecord {
        readable: true,
        installed_at: value.get("installedAt").and_then(Value::as_u64),
        module_version: value
            .get("moduleVersion")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|version| !version.is_empty())
            .map(str::to_string),
    }
}

fn write_manifest(dir: &Path, module: &ModuleDef) -> Result<(), String> {
    fs::write(dir.join("manifest.json"), module.manifest)
        .map_err(|error| format!("无法写入插件清单：{error}"))
}

fn write_record(
    dir: &Path,
    module: &ModuleDef,
    installed_at: u64,
    updated_at: Option<u64>,
) -> Result<(), String> {
    let mut install = serde_json::json!({
        "moduleId": module.id,
        "moduleVersion": module.version,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "installedAt": installed_at,
    });
    if let Some(updated_at) = updated_at {
        install["updatedAt"] = serde_json::json!(updated_at);
    }
    fs::write(
        dir.join("install.json"),
        serde_json::to_vec_pretty(&install).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("无法写入插件状态：{error}"))
}

fn status(base: &Path, module: &ModuleDef) -> ModuleStatus {
    let dir = module_dir(base, module.id);
    let installed = present(&dir);
    let record = read_record(&dir);
    let installed_version = if record.readable {
        record.module_version.clone()
    } else {
        None
    };
    let needs_reinstall = installed && !record.readable;
    // 旧 install.json 缺 moduleVersion 时无法比较，按可更新处理（保守）。
    let updatable = installed
        && !needs_reinstall
        && match installed_version.as_deref() {
            Some(version) => versions_differ(version, module.version),
            None => true,
        };
    ModuleStatus {
        id: module.id.to_string(),
        name: module.name.to_string(),
        version: module.version.to_string(),
        description: module.description.to_string(),
        features: module.features.iter().map(|item| item.to_string()).collect(),
        installed,
        installed_version,
        updatable,
        needs_reinstall,
        installed_at: record.installed_at,
        size_bytes: if installed { directory_size(&dir) } else { 0 },
        runtime: "in-app".to_string(),
        dependencies: module.dependencies.iter().map(|item| item.to_string()).collect(),
        permissions: module.permissions.iter().map(|item| item.to_string()).collect(),
        resident: module.resident,
    }
}

fn directory_size(dir: &Path) -> u64 {
    let mut total = 0u64;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    total += meta.len();
                }
            }
        }
    }
    total
}

/// 按点分数字段比较版本；缺省字段按 0 处理，非数字段退回字符串比较。
fn compare_versions(left: &str, right: &str) -> Ordering {
    let mut left = left.trim().trim_start_matches('v').split('.');
    let mut right = right.trim().trim_start_matches('v').split('.');
    loop {
        match (left.next(), right.next()) {
            (None, None) => return Ordering::Equal,
            (Some(left), Some(right)) => {
                let order = compare_segment(left, right);
                if order != Ordering::Equal {
                    return order;
                }
            }
            (Some(left), None) => {
                let order = compare_segment(left, "0");
                if order != Ordering::Equal {
                    return order;
                }
            }
            (None, Some(right)) => {
                let order = compare_segment("0", right);
                if order != Ordering::Equal {
                    return order;
                }
            }
        }
    }
}

fn compare_segment(left: &str, right: &str) -> Ordering {
    match (left.parse::<u64>(), right.parse::<u64>()) {
        (Ok(left), Ok(right)) => left.cmp(&right),
        _ => left.cmp(right),
    }
}

fn versions_differ(installed: &str, available: &str) -> bool {
    compare_versions(installed, available) != Ordering::Equal
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_base(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|time| time.as_nanos())
            .unwrap_or_default();
        let base = std::env::temp_dir().join(format!(
            "qidian-modules-{}-{}-{}",
            std::process::id(),
            name,
            nanos
        ));
        fs::create_dir_all(&base).expect("创建临时目录");
        base
    }

    fn write_install(base: &Path, value: &str) {
        let dir = base.join("modules").join("memory");
        fs::create_dir_all(&dir).expect("创建插件目录");
        fs::write(dir.join("manifest.json"), "{}").expect("写入清单");
        fs::write(dir.join("install.json"), value).expect("写入安装记录");
    }

    #[test]
    fn compares_versions_numerically() {
        assert_eq!(compare_versions("1.2.0", "1.3.0"), Ordering::Less);
        assert_eq!(compare_versions("1.3.0", "1.2.9"), Ordering::Greater);
        assert_eq!(compare_versions("1.3", "1.3.0"), Ordering::Equal);
        assert_eq!(compare_versions("v1.10.0", "1.9.9"), Ordering::Greater);
    }

    #[test]
    fn marks_outdated_install_as_updatable() {
        let base = temp_base("outdated");
        write_install(
            &base,
            r#"{"moduleId":"memory","moduleVersion":"1.2.0","installedAt":123}"#,
        );
        let status = get(&base, "memory").expect("插件存在");
        assert!(status.installed);
        assert_eq!(status.installed_version.as_deref(), Some("1.2.0"));
        assert!(status.updatable);
        assert!(!status.needs_reinstall);
        assert_eq!(status.installed_at, Some(123));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn legacy_install_record_without_version_is_updatable() {
        let base = temp_base("legacy");
        write_install(&base, r#"{"moduleId":"memory","installedAt":456}"#);
        let status = get(&base, "memory").expect("插件存在");
        assert!(status.installed);
        assert!(status.installed_version.is_none());
        assert!(status.updatable);
        assert!(!status.needs_reinstall);
        assert_eq!(status.installed_at, Some(456));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn auto_update_upgrades_installed_outdated_modules_only() {
        let base = temp_base("auto-update");
        write_install(
            &base,
            r#"{"moduleId":"memory","moduleVersion":"1.2.0","installedAt":123}"#,
        );
        let updated = auto_update(&base);
        assert!(updated.iter().any(|name| name.contains("内存管理")));
        let memory = get(&base, "memory").expect("插件存在");
        assert_eq!(memory.installed_version.as_deref(), Some("3.0.0"));
        assert!(!memory.updatable);
        assert_eq!(memory.installed_at, Some(123));
        let record = read_record(&module_dir(&base, "memory"));
        assert_eq!(record.module_version.as_deref(), Some("3.0.0"));
        let manifest = fs::read_to_string(module_dir(&base, "memory").join("manifest.json"))
            .expect("读取清单");
        assert_eq!(manifest, find("memory").unwrap().manifest);
        // 未安装的插件不会被自动安装。
        assert!(!module_dir(&base, "cleanup").exists());
        // 第二次启动已经是最新版本，不再重复写入或报告更新。
        assert!(auto_update(&base).is_empty());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn auto_update_does_not_downgrade_newer_plugin() {
        let base = temp_base("auto-downgrade");
        write_install(
            &base,
            r#"{"moduleId":"memory","moduleVersion":"9.9.9","installedAt":456}"#,
        );
        assert!(auto_update(&base).is_empty());
        let memory = get(&base, "memory").expect("插件存在");
        assert_eq!(memory.installed_version.as_deref(), Some("9.9.9"));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn broken_install_record_needs_reinstall() {
        let base = temp_base("broken");
        write_install(&base, "{not json");
        let status = get(&base, "memory").expect("插件存在");
        assert!(status.installed);
        assert!(status.installed_version.is_none());
        assert!(status.needs_reinstall);
        assert!(!status.updatable);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn missing_module_dir_is_not_installed() {
        let base = temp_base("absent");
        let status = get(&base, "memory").expect("插件存在");
        assert!(!status.installed);
        assert!(status.installed_version.is_none());
        assert!(!status.updatable);
        assert!(!status.needs_reinstall);
        assert_eq!(status.size_bytes, 0);
        let _ = fs::remove_dir_all(&base);
    }
}

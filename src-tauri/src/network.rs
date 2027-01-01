//! 网络优化：DNS 读取、公共 DNS 一键切换（可还原）、网络连通性诊断。
//!
//! 读取与诊断在普通进程即可完成；切换与还原需要管理员权限，
//! 由 optimize 模块的提权 CLI 分支执行（mode = dnsSet / dnsRestore），
//! 原 DNS 配置会先备份到 `network-dns-backup.json`，可随时还原。

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

const MODULE_ID: &str = "optimize";
const BACKUP_FILE: &str = "network-dns-backup.json";

/// 公共 DNS 预设：id 与前端 `OPT_DNS_PRESETS` 保持一致。
pub struct PresetDef {
    pub id: &'static str,
    pub name: &'static str,
    pub primary: &'static str,
    pub secondary: &'static str,
}

pub const DNS_PRESETS: [PresetDef; 4] = [
    PresetDef {
        id: "ali",
        name: "阿里 DNS",
        primary: "223.5.5.5",
        secondary: "223.6.6.6",
    },
    PresetDef {
        id: "tencent",
        name: "腾讯 DNS",
        primary: "119.29.29.29",
        secondary: "119.28.28.28",
    },
    PresetDef {
        id: "google",
        name: "Google DNS",
        primary: "8.8.8.8",
        secondary: "8.8.4.4",
    },
    PresetDef {
        id: "cloudflare",
        name: "Cloudflare",
        primary: "1.1.1.1",
        secondary: "1.0.0.1",
    },
];

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsInterfaceInfo {
    pub index: u32,
    pub alias: String,
    pub servers: Vec<String>,
}

/// 切换公共 DNS 前的原始配置快照。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsBackup {
    #[serde(default)]
    pub preset: Option<String>,
    #[serde(default)]
    pub at: u64,
    #[serde(default)]
    pub interfaces: Vec<DnsInterfaceInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsStatus {
    pub interfaces: Vec<DnsInterfaceInfo>,
    pub backup: Option<DnsBackup>,
    /// 当前所有接口实际配置的 DNS 与某个公共预设完全一致时返回该预设 id。
    pub active_preset: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagProbe {
    pub target: String,
    pub label: String,
    pub ok: bool,
    /// 往返延迟毫秒数；失败时为空。
    pub ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagReport {
    pub probes: Vec<DiagProbe>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsBenchmarkEntry {
    pub id: String,
    pub name: String,
    pub primary: String,
    pub secondary: String,
    /// 所有测试域名均解析成功时为 true。
    pub ok: bool,
    /// 成功查询的平均耗时毫秒数；全部失败时为空。
    pub ms: Option<u64>,
    pub success: u32,
    pub total: u32,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsBenchmarkReport {
    pub entries: Vec<DnsBenchmarkEntry>,
}

/// 测速使用的常见域名；DNS 查询直接发往公共 DNS，不依赖系统缓存。
const BENCHMARK_DOMAINS: [&str; 3] = ["www.baidu.com", "www.qq.com", "www.microsoft.com"];
const BENCHMARK_TIMEOUT_MS: u64 = 1500;

fn backup_path(base: &Path) -> PathBuf {
    base.join(BACKUP_FILE)
}

fn load_backup(base: &Path) -> Option<DnsBackup> {
    fs::read_to_string(backup_path(base))
        .ok()
        .and_then(|text| serde_json::from_str::<DnsBackup>(&text).ok())
        .filter(|backup| !backup.interfaces.is_empty())
}

#[cfg(windows)]
fn run_ps(script: &str) -> Result<String, String> {
    let Some(bytes) = crate::powershell::run_encoded(script) else {
        return Err("无法运行 PowerShell".to_string());
    };
    Ok(String::from_utf8_lossy(&bytes).to_string())
}

#[cfg(windows)]
fn ps_error(output: &str) -> Option<String> {
    output.lines().find_map(|line| {
        line.trim()
            .strip_prefix("[ERR]")
            .map(|message| message.trim().to_string())
    })
}

/// 读取当前各接口的 IPv4 DNS 配置（无需管理员权限）。
#[cfg(windows)]
fn read_interfaces() -> Result<Vec<DnsInterfaceInfo>, String> {
    let script = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; \
        $ProgressPreference='SilentlyContinue'; \
        $rows=@(); \
        try { \
            $rows = @(Get-DnsClientServerAddress -AddressFamily IPv4 -ErrorAction Stop | \
                Where-Object { $_.ServerAddresses -and $_.ServerAddresses.Count -gt 0 } | \
                ForEach-Object { [pscustomobject]@{ index=[int]$_.InterfaceIndex; \
                    alias=[string]$_.InterfaceAlias; \
                    servers=[string]($_.ServerAddresses -join ',') } }) \
        } catch {}; \
        $rows | ConvertTo-Json -Compress -Depth 2";
    let output = run_ps(script)?;
    let value: serde_json::Value =
        serde_json::from_str(output.trim()).unwrap_or(serde_json::Value::Null);
    let objects = match &value {
        serde_json::Value::Array(items) => items.clone(),
        serde_json::Value::Object(_) => vec![value.clone()],
        _ => Vec::new(),
    };
    let mut interfaces: Vec<DnsInterfaceInfo> = objects
        .into_iter()
        .filter_map(|object| {
            let index = object.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let alias = object
                .get("alias")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .trim()
                .to_string();
            let servers: Vec<String> = object
                .get("servers")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
            if index == 0 || servers.is_empty() {
                return None;
            }
            Some(DnsInterfaceInfo {
                index,
                alias,
                servers,
            })
        })
        .collect();
    interfaces.sort_by_key(|entry| entry.index);
    if interfaces.is_empty() {
        return Err("没有找到配置了 DNS 的网络接口".to_string());
    }
    Ok(interfaces)
}

/// 读取当前 DNS 状态与备份信息。
pub fn dns_status(base: &Path) -> Result<DnsStatus, String> {
    if !crate::modules::is_installed(base, MODULE_ID) {
        return Err("系统优化模块尚未安装".to_string());
    }
    #[cfg(windows)]
    {
        let interfaces = read_interfaces()?;
        let active_preset = detect_active_preset(&interfaces).map(str::to_string);
        Ok(DnsStatus {
            interfaces,
            backup: load_backup(base),
            active_preset,
        })
    }
    #[cfg(not(windows))]
    {
        let _ = base;
        Err("网络优化目前只支持 Windows".to_string())
    }
}

/// 把当前 DNS 配置以指定预设覆盖，`auto` 表示恢复为 DHCP 自动获取。
/// 需要管理员权限，由提权分支调用；应用前先把接口原始配置写入备份文件，
/// 供 `restore_dns` 还原。
pub fn apply_dns(base: &Path, preset: &str) -> Result<String, String> {
    let reset = preset == "auto";
    if !reset && !DNS_PRESETS.iter().any(|item| item.id == preset) {
        return Err(format!("未知的 DNS 预设：{preset}"));
    }
    #[cfg(windows)]
    {
        let interfaces = read_interfaces()?;
        let backup = DnsBackup {
            preset: Some(preset.to_string()),
            at: crate::store::now_millis(),
            interfaces: interfaces.clone(),
        };
        let data = serde_json::to_vec_pretty(&backup).map_err(|e| e.to_string())?;
        fs::write(backup_path(base), data).map_err(|e| format!("无法保存 DNS 备份：{e}"))?;

        let def = DNS_PRESETS.iter().find(|item| item.id == preset);
        // 所有网卡合并到同一个 PowerShell 进程里设置：未合并前每个接口都要启动一次
        // PowerShell（每个进程约占 30MB 内存），多网卡时既慢又吃内存。
        let mut script = String::from(
            "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; \
            $ProgressPreference='SilentlyContinue'; $failed=@(); ",
        );
        for iface in &interfaces {
            let action = match def {
                Some(item) => format!("-ServerAddresses ('{}','{}')", item.primary, item.secondary),
                None => "-ResetServerAddresses".to_string(),
            };
            script.push_str(&format!(
                "try {{ Set-DnsClientServerAddress -InterfaceIndex {} {action} -ErrorAction Stop }} \
                catch {{ $failed += '接口 {}：' + $_.Exception.Message }}; ",
                iface.index, iface.index
            ));
        }
        script.push_str(
            "if($failed.Count -gt 0){ $failed | ForEach-Object { '[ERR] ' + $_ } } else { '[OK]' }",
        );
        let output = run_ps(&script)?;
        let errors: Vec<String> = output
            .lines()
            .filter_map(|line| {
                line.trim()
                    .strip_prefix("[ERR]")
                    .map(|message| message.trim().to_string())
            })
            .filter(|message| !message.is_empty())
            .collect();
        if !errors.is_empty() {
            return Err(format!(
                "{} 个接口设置失败：{}（已改动的接口已备份，可用「还原 DNS」恢复）",
                errors.len(),
                errors.join("；")
            ));
        }
        if !output.lines().any(|line| line.trim() == "[OK]") {
            return Err(
                "DNS 设置未返回成功结果（已备份原配置，可用「还原 DNS」恢复）".to_string(),
            );
        }
        let changed = interfaces.len();
        match def {
            Some(item) => {
                let after = read_interfaces().map_err(|error| {
                    format!(
                        "DNS 已写入，但回读校验失败：{error}（原配置已备份，可用「还原 DNS」恢复）"
                    )
                })?;
                let mismatches = verify_dns_servers(&interfaces, &after, item);
                if !mismatches.is_empty() {
                    return Err(format!(
                        "DNS 写入后回读不一致：{}；预期 {}/{}。原配置已备份，可用「还原 DNS」恢复，部分系统还需刷新 DNS 缓存或重新连接网络",
                        mismatches.join("、"),
                        item.primary,
                        item.secondary
                    ));
                }
                Ok(format!(
                    "已将 {} 个接口的 DNS 切换到{}（{}/{}），回读校验通过，原配置已备份，随时可还原",
                    changed, item.name, item.primary, item.secondary
                ))
            }
            None => Ok(format!(
                "已将 {} 个接口的 DNS 恢复为自动获取（DHCP），原配置已备份，随时可还原",
                changed
            )),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (base, preset, reset);
        Err("网络优化目前只支持 Windows".to_string())
    }
}

/// 还原为切换前的 DNS 配置（写回原地址或恢复自动获取），并清除备份。需要管理员权限。
pub fn restore_dns(base: &Path) -> Result<String, String> {
    #[cfg(windows)]
    {
        let Some(backup) = load_backup(base) else {
            return Err("没有找到可还原的 DNS 备份（尚未切换过公共 DNS）".to_string());
        };
        let mut script = String::from(
            "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; \
            $ErrorActionPreference='Stop'; $failed=0; ",
        );
        for iface in &backup.interfaces {
            if iface.servers.is_empty() {
                script.push_str(&format!(
                    "try {{ Set-DnsClientServerAddress -InterfaceIndex {} -ResetServerAddresses -ErrorAction Stop }} catch {{ $failed++ }}; ",
                    iface.index
                ));
            } else {
                let list = iface
                    .servers
                    .iter()
                    .map(|s| format!("'{s}'"))
                    .collect::<Vec<_>>()
                    .join(",");
                script.push_str(&format!(
                    "try {{ Set-DnsClientServerAddress -InterfaceIndex {} -ServerAddresses ({list}) -ErrorAction Stop }} catch {{ $failed++ }}; ",
                    iface.index
                ));
            }
        }
        script.push_str("if($failed -gt 0){ '[ERR] 有 ' + $failed + ' 个接口还原失败' } else { '[OK]' }");
        let output = run_ps(&script)?;
        if let Some(message) = ps_error(&output) {
            return Err(format!("还原 DNS 失败：{message}（备份仍保留，可稍后重试）"));
        }
        let _ = fs::remove_file(backup_path(base));
        let total = backup.interfaces.len();
        let reset = backup
            .interfaces
            .iter()
            .filter(|iface| iface.servers.is_empty())
            .count();
        if reset > 0 {
            Ok(format!(
                "已还原 {} 个接口：{} 个写回原 DNS 配置，{} 个恢复为自动获取；备份已清除",
                total,
                total - reset,
                reset
            ))
        } else {
            Ok(format!(
                "已把 {} 个接口的 DNS 写回原配置；备份已清除",
                total
            ))
        }
    }
    #[cfg(not(windows))]
    {
        let _ = base;
        Err("网络优化目前只支持 Windows".to_string())
    }
}

fn servers_match_preset(servers: &[String], def: &PresetDef) -> bool {
    servers.iter().any(|server| server == def.primary)
        && servers.iter().any(|server| server == def.secondary)
}

/// 判断当前所有接口是否都实际使用同一个公共 DNS 预设。
fn detect_active_preset(interfaces: &[DnsInterfaceInfo]) -> Option<&'static str> {
    if interfaces.is_empty() {
        return None;
    }
    DNS_PRESETS
        .iter()
        .find(|def| {
            !interfaces.is_empty()
                && interfaces
                    .iter()
                    .all(|iface| servers_match_preset(&iface.servers, def))
        })
        .map(|def| def.id)
}

/// 回读校验：切换后每个原接口都必须出现目标主 / 备 DNS。
fn verify_dns_servers(
    before: &[DnsInterfaceInfo],
    after: &[DnsInterfaceInfo],
    def: &PresetDef,
) -> Vec<String> {
    let mut mismatches = Vec::new();
    for iface in before {
        let label = if iface.alias.trim().is_empty() {
            format!("接口 {}", iface.index)
        } else {
            format!("{}（接口 {}）", iface.alias.trim(), iface.index)
        };
        match after.iter().find(|entry| entry.index == iface.index) {
            Some(current) if servers_match_preset(&current.servers, def) => {}
            Some(current) => {
                let actual = if current.servers.is_empty() {
                    "未配置 DNS".to_string()
                } else {
                    current.servers.join("/")
                };
                mismatches.push(format!("{label} 当前为 {actual}"));
            }
            None => mismatches.push(format!("{label} 已不存在")),
        }
    }
    mismatches
}

fn next_dns_id() -> u16 {
    use std::sync::atomic::{AtomicU16, Ordering};
    static SEQUENCE: AtomicU16 = AtomicU16::new(0x514d);
    SEQUENCE.fetch_add(1, Ordering::Relaxed)
}

fn dns_query_packet(id: u16, domain: &str) -> Result<Vec<u8>, String> {
    let domain = domain.trim().trim_end_matches('.');
    if domain.is_empty() || domain.len() > 253 {
        return Err("测速域名无效".to_string());
    }
    let mut packet = Vec::with_capacity(12 + domain.len() + 6);
    packet.extend_from_slice(&id.to_be_bytes());
    packet.extend_from_slice(&0x0100u16.to_be_bytes()); // 标准查询，期望递归
    packet.extend_from_slice(&1u16.to_be_bytes()); // QDCOUNT
    packet.extend_from_slice(&0u16.to_be_bytes());
    packet.extend_from_slice(&0u16.to_be_bytes());
    packet.extend_from_slice(&0u16.to_be_bytes());
    for label in domain.split('.') {
        if label.is_empty() || label.len() > 63 || !label.is_ascii() {
            return Err("测速域名格式无效".to_string());
        }
        packet.push(label.len() as u8);
        packet.extend_from_slice(label.as_bytes());
    }
    packet.push(0);
    packet.extend_from_slice(&1u16.to_be_bytes()); // QTYPE A
    packet.extend_from_slice(&1u16.to_be_bytes()); // QCLASS IN
    Ok(packet)
}

fn dns_response_ok(packet: &[u8], expected_id: u16) -> Result<(), String> {
    if packet.len() < 12 {
        return Err("DNS 响应过短".to_string());
    }
    let id = u16::from_be_bytes([packet[0], packet[1]]);
    if id != expected_id {
        return Err("DNS 响应 ID 不匹配".to_string());
    }
    let flags = u16::from_be_bytes([packet[2], packet[3]]);
    if flags & 0x8000 == 0 {
        return Err("收到的不是 DNS 响应".to_string());
    }
    if flags & 0x0200 != 0 {
        return Err("DNS 响应被截断".to_string());
    }
    let rcode = flags & 0x000f;
    if rcode != 0 {
        return Err(format!("DNS 返回错误码 {rcode}"));
    }
    let answer_count = u16::from_be_bytes([packet[6], packet[7]]);
    if answer_count == 0 {
        return Err("DNS 未返回解析记录".to_string());
    }
    Ok(())
}

fn query_dns_server(server: &str, domain: &str, timeout_ms: u64) -> Result<u64, String> {
    use std::net::{SocketAddr, UdpSocket};
    use std::time::{Duration, Instant};

    let id = next_dns_id();
    let packet = dns_query_packet(id, domain)?;
    let address = format!("{server}:53")
        .parse::<SocketAddr>()
        .map_err(|_| format!("DNS 地址无效：{server}"))?;
    let socket = UdpSocket::bind(("0.0.0.0", 0))
        .map_err(|error| format!("无法创建测速套接字：{error}"))?;
    let _ = socket.set_read_timeout(Some(Duration::from_millis(timeout_ms)));
    let started = Instant::now();
    socket
        .send_to(&packet, address)
        .map_err(|error| format!("发送测速查询失败：{error}"))?;
    let mut buffer = [0u8; 1232];
    match socket.recv_from(&mut buffer) {
        Ok((length, _)) => {
            dns_response_ok(&buffer[..length], id)?;
            Ok(started.elapsed().as_millis().max(1) as u64)
        }
        Err(error)
            if matches!(
                error.kind(),
                std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
            ) =>
        {
            Err("查询超时".to_string())
        }
        Err(error) => Err(format!("接收测速响应失败：{error}")),
    }
}

fn benchmark_preset(def: &PresetDef) -> DnsBenchmarkEntry {
    let total = BENCHMARK_DOMAINS.len() as u32;
    let mut success = 0u32;
    let mut total_ms = 0u64;
    let mut first_error: Option<String> = None;
    for domain in BENCHMARK_DOMAINS {
        let mut result = query_dns_server(def.primary, domain, BENCHMARK_TIMEOUT_MS);
        if result.is_err() {
            if let Ok(ms) = query_dns_server(def.secondary, domain, BENCHMARK_TIMEOUT_MS) {
                result = Ok(ms);
            }
        }
        match result {
            Ok(ms) => {
                success += 1;
                total_ms += ms;
            }
            Err(error) => {
                if first_error.is_none() {
                    first_error = Some(error);
                }
            }
        }
    }
    let ok = success == total;
    let ms = if success > 0 {
        Some(total_ms / u64::from(success))
    } else {
        None
    };
    let error = if ok {
        None
    } else {
        Some(match first_error {
            Some(detail) => format!("{} 个域名解析失败：{detail}", total - success),
            None => format!("{} 个域名解析失败", total - success),
        })
    };
    DnsBenchmarkEntry {
        id: def.id.to_string(),
        name: def.name.to_string(),
        primary: def.primary.to_string(),
        secondary: def.secondary.to_string(),
        ok,
        ms,
        success,
        total,
        error,
    }
}

/// 公共 DNS 解析测速：直接向四家公共 DNS 并发查询常见域名并计时。
/// 只读网络探测，不修改系统配置。
pub fn benchmark() -> Result<DnsBenchmarkReport, String> {
    let entries = std::thread::scope(|scope| {
        let handles: Vec<_> = DNS_PRESETS
            .iter()
            .map(|def| scope.spawn(move || benchmark_preset(def)))
            .collect();
        handles
            .into_iter()
            .filter_map(|handle| handle.join().ok())
            .collect::<Vec<_>>()
    });
    if entries.is_empty() {
        return Err("DNS 解析测速未返回结果".to_string());
    }
    Ok(DnsBenchmarkReport { entries })
}

/// 连通性诊断：内网/公网可达性（阿里、腾讯、Google DNS）+ 域名解析测试。
/// 只读操作，不需要管理员权限。
pub fn diagnose() -> Result<DiagReport, String> {
    #[cfg(windows)]
    {
        let script = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; \
            $ProgressPreference='SilentlyContinue'; $r=@(); \
            foreach($t in @('223.5.5.5','119.29.29.29','8.8.8.8')){ \
                try { $p=New-Object System.Net.NetworkInformation.Ping; \
                    $res=$p.Send($t,1500); \
                    if($res.Status -eq 'Success'){ $r += \"OK|$t|$($res.RoundtripTime)\" } \
                    else { $r += \"FAIL|$t|\" } } catch { $r += \"FAIL|$t|\" } }; \
            try { $sw=[System.Diagnostics.Stopwatch]::StartNew(); \
                $names=[System.Net.Dns]::GetHostAddresses('www.baidu.com'); \
                $sw.Stop(); \
                $ips=($names | ForEach-Object { $_.IPAddressToString }) -join ','; \
                $r += \"OK|resolve|$($sw.ElapsedMilliseconds)|$ips\" } catch { $r += \"FAIL|resolve|\" }; \
            $r -join \"`n\"";
        let output = run_ps(script)?;
        let mut probes = Vec::new();
        for line in output.lines() {
            let parts: Vec<&str> = line.trim().split('|').collect();
            if parts.len() < 3 {
                continue;
            }
            let status = parts[0];
            let target = parts[1];
            let ms = parts[2].parse::<u64>().ok();
            let label = match target {
                "223.5.5.5" => "阿里 DNS",
                "119.29.29.29" => "腾讯 DNS",
                "8.8.8.8" => "Google DNS",
                "resolve" => "域名解析 www.baidu.com",
                _ => "网络节点",
            };
            probes.push(DiagProbe {
                target: target.to_string(),
                label: label.to_string(),
                ok: status == "OK",
                ms,
            });
        }
        if probes.is_empty() {
            return Err("诊断失败：没有返回任何结果".to_string());
        }
        Ok(DiagReport { probes })
    }
    #[cfg(not(windows))]
    {
        Err("网络优化目前只支持 Windows".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dns_reply(id: u16, rcode: u8, answers: u16) -> Vec<u8> {
        let mut packet = vec![0u8; 12];
        packet[0..2].copy_from_slice(&id.to_be_bytes());
        packet[2..4].copy_from_slice(&(0x8180u16 | u16::from(rcode)).to_be_bytes());
        packet[6..8].copy_from_slice(&answers.to_be_bytes());
        packet
    }

    #[test]
    fn dns_query_packet_is_well_formed() {
        let packet = dns_query_packet(0x1234, "www.baidu.com").unwrap();
        assert_eq!(&packet[0..2], &[0x12, 0x34]);
        assert_eq!(&packet[2..4], &[0x01, 0x00]);
        assert_eq!(&packet[4..6], &[0x00, 0x01]);
        assert_eq!(packet.last(), Some(&1));
        let qname = b"\x03www\x05baidu\x03com\x00";
        assert!(packet.windows(qname.len()).any(|window| window == qname));
        assert!(dns_query_packet(1, "").is_err());
        assert!(dns_query_packet(1, "a..b").is_err());
    }

    #[test]
    fn dns_response_validation_checks_id_and_answers() {
        assert!(dns_response_ok(&dns_reply(7, 0, 2), 7).is_ok());
        assert!(dns_response_ok(&dns_reply(8, 0, 2), 7).is_err());
        assert!(dns_response_ok(&dns_reply(7, 3, 0), 7).is_err());
        assert!(dns_response_ok(&dns_reply(7, 0, 0), 7).is_err());
        assert!(dns_response_ok(&[0u8; 4], 7).is_err());
    }

    #[test]
    fn dns_readback_detects_mismatched_interfaces() {
        let before = vec![
            DnsInterfaceInfo {
                index: 7,
                alias: "以太网".to_string(),
                servers: vec!["192.168.1.1".to_string()],
            },
            DnsInterfaceInfo {
                index: 9,
                alias: "WLAN".to_string(),
                servers: vec!["192.168.1.2".to_string()],
            },
        ];
        let after = vec![DnsInterfaceInfo {
            index: 7,
            alias: "以太网".to_string(),
            servers: vec!["223.5.5.5".to_string(), "223.6.6.6".to_string()],
        }];
        let mismatches = verify_dns_servers(&before, &after, &DNS_PRESETS[0]);
        assert_eq!(mismatches.len(), 1);
        assert!(mismatches[0].contains("WLAN"));
        let after_ok = vec![
            DnsInterfaceInfo {
                index: 7,
                alias: "以太网".to_string(),
                servers: vec!["223.5.5.5".to_string(), "223.6.6.6".to_string()],
            },
            DnsInterfaceInfo {
                index: 9,
                alias: "WLAN".to_string(),
                servers: vec!["223.5.5.5".to_string(), "223.6.6.6".to_string()],
            },
        ];
        assert!(verify_dns_servers(&before, &after_ok, &DNS_PRESETS[0]).is_empty());
        assert_eq!(detect_active_preset(&after_ok), Some("ali"));
        let mixed = vec![
            DnsInterfaceInfo {
                index: 7,
                alias: "以太网".to_string(),
                servers: vec!["223.5.5.5".to_string(), "223.6.6.6".to_string()],
            },
            DnsInterfaceInfo {
                index: 9,
                alias: "WLAN".to_string(),
                servers: vec!["192.168.1.1".to_string()],
            },
        ];
        assert_eq!(detect_active_preset(&mixed), None);
    }
}
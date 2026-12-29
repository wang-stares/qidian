const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const APPROVAL_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const STATE_KEY: &str = r"Software\QiDian";
const VALUE_NAME: &str = "QiDian";
const TASK_NAME: &str = "QiDian";
const STATE_TASK: &str = "AutostartTask";
const STATE_COMMAND: &str = "AutostartCommand";

pub fn is_enabled() -> bool {
    #[cfg(windows)]
    {
        // 先看注册表状态，避免没开过自启动的用户每次启动都拉起一次 schtasks。
        run_enabled() || (task_flag() && task_healthy())
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn set_enabled(enabled: bool) -> Result<bool, String> {
    #[cfg(windows)]
    {
        if enabled {
            if enable_task().is_err() {
                // 计划任务不可用时退回 HKCU Run，至少保留一个登录启动入口。
                let command = desired_command()?;
                write_run_value(&command)?;
                clear_state();
            }
        } else {
            disable_all();
        }
        Ok(is_enabled())
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Err("开机自启动目前只支持 Windows".to_string())
    }
}

/// 应用被移动后，保持自启动命令指向当前可执行文件。
/// 管理员权限下使用计划任务（最高权限、登录触发）静默启动；
/// 旧版本遗留的 HKCU Run 仍会被修复或清理。
pub fn repair_command() {
    #[cfg(windows)]
    {
        let Ok(command) = desired_command() else {
            return;
        };
        if task_flag() {
            if stored_command().as_deref() == Some(command.as_str()) && task_exists() && task_healthy()
            {
                return;
            }
            // 任务丢失、被禁用或命令失效时自动重建；单次失败保留状态，下次启动继续尝试，
            // 避免一次 schtasks 异常就把用户的自启动开关悄悄关掉。
            let _ = enable_task();
            return;
        }
        if run_enabled() {
            let current = read_command();
            if current.as_deref() != Some(command.as_str()) {
                let _ = write_run_value(&command);
            }
        }
    }
}

#[cfg(windows)]
fn enable_task() -> Result<(), String> {
    let command = desired_command()?;
    let executable = desired_executable()?;
    let user_id = current_user_id()?;
    let xml = task_xml(&executable.to_string_lossy(), &user_id);
    let path = std::env::temp_dir().join(format!("qidian-autostart-{}.xml", std::process::id()));
    write_utf16le(&path, &xml)?;
    let path_text = path.to_string_lossy().to_string();
    let result = run_hidden(
        "schtasks",
        &["/Create", "/TN", TASK_NAME, "/XML", path_text.as_str(), "/F"],
    );
    let _ = std::fs::remove_file(&path);
    let (ok, output) = result?;
    if !ok {
        return Err(if output.trim().is_empty() {
            "创建开机自启动任务失败，可能需要管理员权限".to_string()
        } else {
            output.trim().to_string()
        });
    }
    if !task_exists() {
        return Err("创建开机自启动任务后未找到对应任务".to_string());
    }
    set_state(&command);
    remove_run_value();
    Ok(())
}

/// 生成计划任务 XML：关闭电池限制、取消执行时长上限、允许错过触发后补跑，
/// 并设置登录后延迟 5 秒启动，避免开机早期托盘/网络尚未就绪导致失败。
#[cfg(windows)]
fn task_xml(executable: &str, user_id: &str) -> String {
    let exe = xml_escape(executable);
    let user = xml_escape(user_id);
    format!(
        r#"<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>{user}</UserId>
      <Delay>PT5S</Delay>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>{user}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>3</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>{exe}</Command>
      <Arguments>--autostart</Arguments>
    </Exec>
  </Actions>
</Task>
"#
    )
}

#[cfg(windows)]
fn xml_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[cfg(windows)]
fn write_utf16le(path: &std::path::Path, text: &str) -> Result<(), String> {
    let mut bytes = Vec::with_capacity(2 + text.len() * 2);
    bytes.extend_from_slice(&[0xFF, 0xFE]);
    for unit in text.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    std::fs::write(path, bytes).map_err(|error| format!("写入自启动任务配置失败：{error}"))
}

/// 当前登录用户的 SID；计划任务 XML 用 SID 绑定触发用户，避免中文用户名或域账户转义问题。
#[cfg(windows)]
fn current_user_id() -> Result<String, String> {
    if let Ok((true, output)) = run_hidden("whoami", &["/user", "/fo", "csv", "/nh"]) {
        if let Some(line) = output.lines().next() {
            if let Some(sid) = line.rsplit(',').next() {
                let sid = sid.trim().trim_matches('"');
                if sid.starts_with("S-1-") {
                    return Ok(sid.to_string());
                }
            }
        }
    }
    let username =
        std::env::var("USERNAME").map_err(|_| "无法获取当前用户名".to_string())?;
    let domain = std::env::var("USERDOMAIN").unwrap_or_else(|_| ".".to_string());
    Ok(format!("{domain}\\{username}"))
}

#[cfg(windows)]
fn disable_all() {
    let _ = run_hidden("schtasks", &["/Delete", "/TN", TASK_NAME, "/F"]);
    remove_run_value();
    clear_state();
}

#[cfg(windows)]
fn task_exists() -> bool {
    run_hidden("schtasks", &["/Query", "/TN", TASK_NAME])
        .map(|(ok, _)| ok)
        .unwrap_or(false)
}

/// 查询任务 XML，确认任务未被任务计划程序或启动项管理禁用。
#[cfg(windows)]
fn task_healthy() -> bool {
    match run_hidden("schtasks", &["/Query", "/TN", TASK_NAME, "/XML"]) {
        Ok((true, xml)) => !xml.contains("<Enabled>false</Enabled>"),
        _ => false,
    }
}

#[cfg(windows)]
fn set_state(command: &str) {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    if let Ok((key, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(STATE_KEY) {
        let _ = key.set_value(STATE_TASK, &1u32);
        let _ = key.set_value(STATE_COMMAND, &command);
    }
}

#[cfg(windows)]
fn clear_state() {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
    use winreg::RegKey;

    if let Ok(key) =
        RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(STATE_KEY, KEY_SET_VALUE)
    {
        let _ = key.delete_value(STATE_TASK);
        let _ = key.delete_value(STATE_COMMAND);
    }
}

#[cfg(windows)]
fn task_flag() -> bool {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
    use winreg::RegKey;

    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(STATE_KEY, KEY_READ)
        .ok()
        .and_then(|key| key.get_value::<u32, _>(STATE_TASK).ok())
        .map(|value| value == 1)
        .unwrap_or(false)
}

#[cfg(windows)]
fn stored_command() -> Option<String> {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
    use winreg::RegKey;

    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(STATE_KEY, KEY_READ)
        .ok()
        .and_then(|key| key.get_value::<String, _>(STATE_COMMAND).ok())
}

#[cfg(windows)]
fn run_enabled() -> bool {
    read_command().is_some() && !approval_disabled()
}

#[cfg(windows)]
fn write_run_value(command: &str) -> Result<(), String> {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
    use winreg::RegKey;

    let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey(RUN_KEY)
        .map_err(|error| format!("写入开机启动注册表失败：{error}"))?;
    key.set_value(VALUE_NAME, &command)
        .map_err(|error| format!("写入开机启动注册表失败：{error}"))?;
    // 清掉任务管理器里旧的「已禁用」标记，确保新写入的 Run 项能真正启动。
    if let Ok(approval) = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(APPROVAL_KEY, KEY_SET_VALUE)
    {
        let _ = approval.delete_value(VALUE_NAME);
    }
    Ok(())
}

#[cfg(windows)]
fn remove_run_value() {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE};
    use winreg::RegKey;

    if let Ok(key) =
        RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN_KEY, KEY_SET_VALUE)
    {
        let _ = key.delete_value(VALUE_NAME);
    }
    if let Ok(key) = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(APPROVAL_KEY, KEY_SET_VALUE | KEY_READ)
    {
        let _ = key.delete_value(VALUE_NAME);
    }
}

#[cfg(windows)]
fn read_command() -> Option<String> {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
    use winreg::RegKey;

    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(RUN_KEY, KEY_READ)
        .ok()
        .and_then(|key| key.get_value::<String, _>(VALUE_NAME).ok())
}

#[cfg(windows)]
fn approval_disabled() -> bool {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
    use winreg::RegKey;

    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(APPROVAL_KEY, KEY_READ)
        .ok()
        .and_then(|key| key.get_raw_value(VALUE_NAME).ok())
        .and_then(|value| value.bytes.first().copied())
        .map(|first| first & 1 == 1)
        .unwrap_or(false)
}

#[cfg(windows)]
fn desired_executable() -> Result<std::path::PathBuf, String> {
    std::env::current_exe().map_err(|error| format!("无法定位启点可执行文件：{error}"))
}

#[cfg(windows)]
fn desired_command() -> Result<String, String> {
    let executable = desired_executable()?;
    Ok(format!("\"{}\" --autostart", executable.display()))
}

#[cfg(windows)]
fn decode_windows_output(bytes: &[u8]) -> String {
    if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|chunk| u16::from_le_bytes([chunk[0], chunk[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    if bytes.iter().take(64).any(|byte| *byte == 0) {
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|chunk| u16::from_le_bytes([chunk[0], chunk[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    String::from_utf8_lossy(bytes).to_string()
}

#[cfg(windows)]
fn run_hidden(program: &str, args: &[&str]) -> Result<(bool, String), String> {
    use std::os::windows::process::CommandExt;

    let output = std::process::Command::new(program)
        .args(args)
        .creation_flags(0x0800_0000)
        .output()
        .map_err(|error| format!("无法运行系统命令：{error}"))?;
    let mut text = decode_windows_output(&output.stdout);
    if text.trim().is_empty() {
        text = decode_windows_output(&output.stderr);
    }
    Ok((output.status.success(), text))
}

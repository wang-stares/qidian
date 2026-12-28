//! 全局快捷键注册状态，以及「双击 Ctrl 唤出窗口」的低级键盘钩子。
//! 钩子只在 Windows 生效，其他平台保持空实现以便跨平台编译。

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::AppHandle;
use tauri_plugin_global_shortcut::Shortcut;

/// 双击判定的时间窗口：两次 Ctrl 按下之间的最大间隔。
#[cfg_attr(not(windows), allow(dead_code))]
pub const DOUBLE_CTRL_WINDOW: Duration = Duration::from_millis(400);

/// 一次热键注册的结果，供前端展示。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyStatus {
    /// `"toggle"` 或 `"app:<应用 id>"`。
    pub id: String,
    pub accelerator: String,
    pub ok: bool,
    /// 失败原因；成功时为 `None`。
    pub reason: Option<String>,
}

/// 快捷键避让状态：全屏或指定应用在前台时暂停全部全局快捷键，把按键交还给前台程序。
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyPauseState {
    pub paused: bool,
    /// 触发原因："fullscreen"（全屏）或 "app"（指定应用）。
    pub reason: Option<String>,
    /// 触发暂停的前台进程名（不含 .exe）。
    pub app: Option<String>,
}

/// 当前有可见窗口的应用，供前端选择「避让的应用」。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowApp {
    pub exe: String,
    pub title: String,
}

static PAUSE_STATE: Mutex<HotkeyPauseState> = Mutex::new(HotkeyPauseState {
    paused: false,
    reason: None,
    app: None,
});

/// (全屏时暂停, 指定应用列表)。
static PAUSE_CONFIG: Mutex<(bool, Vec<String>)> = Mutex::new((true, Vec::new()));

pub fn pause_state() -> HotkeyPauseState {
    PAUSE_STATE
        .lock()
        .map(|state| state.clone())
        .unwrap_or_default()
}

pub fn is_paused() -> bool {
    PAUSE_STATE.lock().map(|state| state.paused).unwrap_or(false)
}

/// 最近一次注册结果。
static STATUS: Mutex<Vec<HotkeyStatus>> = Mutex::new(Vec::new());

pub fn status() -> Vec<HotkeyStatus> {
    STATUS.lock().map(|items| items.clone()).unwrap_or_default()
}

pub fn set_status(items: Vec<HotkeyStatus>) {
    if let Ok(mut slot) = STATUS.lock() {
        *slot = items;
    }
}

/// 双击 Ctrl 的判定状态机；与平台无关，便于单测。
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug)]
struct DoubleCtrlTracker {
    ctrl_down: bool,
    /// 本次 Ctrl 按下期间没有夹带其他键，才算「干净」的单击。
    clean: bool,
    /// 上一次干净 Ctrl 抬起的时刻。
    last_up: Option<Instant>,
    /// 触发后忽略紧随其后的 Ctrl 抬起，避免第三次按下再次触发。
    suppress_up: bool,
}

#[cfg_attr(not(windows), allow(dead_code))]
impl DoubleCtrlTracker {
    const fn new() -> Self {
        Self {
            ctrl_down: false,
            clean: false,
            last_up: None,
            suppress_up: false,
        }
    }

    /// 返回 `true` 表示达成一次「干净的双击 Ctrl」。
    fn on_key(&mut self, is_ctrl: bool, down: bool, now: Instant) -> bool {
        if is_ctrl {
            if down {
                // 长按产生的自动重复不算新的一次按下。
                if self.ctrl_down {
                    return false;
                }
                self.ctrl_down = true;
                self.clean = true;
                if let Some(up) = self.last_up.take() {
                    if now.saturating_duration_since(up) <= DOUBLE_CTRL_WINDOW {
                        self.suppress_up = true;
                        return true;
                    }
                }
            } else if self.ctrl_down {
                self.ctrl_down = false;
                if self.suppress_up {
                    self.suppress_up = false;
                    self.last_up = None;
                } else if self.clean {
                    self.last_up = Some(now);
                } else {
                    self.last_up = None;
                }
            }
        } else if down {
            // 任何其他键按下都会打断候选；按住 Ctrl 时也说明不是干净单击。
            self.last_up = None;
            if self.ctrl_down {
                self.clean = false;
            }
        }
        false
    }
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::sync::mpsc;
    use std::sync::{Arc, Condvar};
    use std::thread::JoinHandle;
    use tauri::Emitter;
    use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers};
    use windows::Win32::Foundation::{HINSTANCE, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT,
        MOD_SHIFT, MOD_WIN, VK_CONTROL, VK_LCONTROL, VK_RCONTROL,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetMessageW, KBDLLHOOKSTRUCT, MSG, PM_NOREMOVE, PeekMessageW,
        PostThreadMessageW, SetWindowsHookExW, UnhookWindowsHookEx, HC_ACTION, WH_KEYBOARD_LL,
        WM_KEYDOWN, WM_KEYUP, WM_QUIT, WM_SYSKEYDOWN, WM_SYSKEYUP,
    };

    struct HookHandle {
        thread_id: u32,
        thread: JoinHandle<()>,
    }

    static HOOK: Mutex<Option<HookHandle>> = Mutex::new(None);
    static HOOK_APP: Mutex<Option<AppHandle>> = Mutex::new(None);
    static TRACKER: Mutex<DoubleCtrlTracker> = Mutex::new(DoubleCtrlTracker::new());

    struct GuardHandle {
        wake: Arc<(Mutex<bool>, Condvar)>,
        thread: JoinHandle<()>,
    }

    static GUARD: Mutex<Option<GuardHandle>> = Mutex::new(None);

    /// 更新避让配置并确保监视线程在运行；全屏与指定应用都关闭时线程阻塞等待，不再周期轮询。
    pub fn update_guard(app: &AppHandle, fullscreen: bool, apps: &[String]) {
        let changed = if let Ok(mut config) = PAUSE_CONFIG.lock() {
            let changed = config.0 != fullscreen || config.1.as_slice() != apps;
            if changed {
                *config = (fullscreen, apps.to_vec());
            }
            changed
        } else {
            false
        };
        let Ok(mut slot) = GUARD.lock() else {
            return;
        };
        if let Some(handle) = slot.as_ref() {
            if changed {
                if let Ok(mut running) = handle.wake.0.lock() {
                    *running = true;
                }
                handle.wake.1.notify_all();
            }
            return;
        }
        let wake = Arc::new((Mutex::new(true), Condvar::new()));
        let thread_wake = wake.clone();
        let thread_app = app.clone();
        if let Ok(thread) = std::thread::Builder::new()
            .name("qidian-hotkey-guard".to_string())
            .spawn(move || guard_loop(thread_app, thread_wake))
        {
            *slot = Some(GuardHandle { wake, thread });
        }
    }

    pub fn stop_guard() {
        let handle = GUARD.lock().ok().and_then(|mut slot| slot.take());
        if let Some(handle) = handle {
            if let Ok(mut running) = handle.wake.0.lock() {
                *running = false;
            }
            handle.wake.1.notify_all();
            let _ = handle.thread.join();
        }
        if let Ok(mut state) = PAUSE_STATE.lock() {
            *state = HotkeyPauseState::default();
        }
        if let Ok(mut config) = PAUSE_CONFIG.lock() {
            *config = (true, Vec::new());
        }
    }

    /// 启用避让时每 350ms 检查一次前台窗口：命中指定应用或处于全屏时注销全部全局快捷键，
    /// 离开后重新注册；全屏与指定应用都关闭时阻塞在条件变量上，不产生周期唤醒。
    fn guard_loop(app: AppHandle, wake: Arc<(Mutex<bool>, Condvar)>) {
        // 缓存「前台窗口句柄 → 进程名」：窗口不变时不再每 350ms 重复 OpenProcess 查询镜像路径。
        let mut fg_cache: Option<(isize, String)> = None;
        loop {
            let active = PAUSE_CONFIG
                .lock()
                .map(|config| config.0 || !config.1.is_empty())
                .unwrap_or(false);
            {
                let Ok(running) = wake.0.lock() else {
                    break;
                };
                if !*running {
                    break;
                }
                if active {
                    let _guard = wake.1.wait_timeout(running, Duration::from_millis(350));
                } else {
                    let _guard = wake.1.wait(running);
                }
            }
            if !wake.0.lock().map(|running| *running).unwrap_or(false) {
                break;
            }
            let (fullscreen, apps) = PAUSE_CONFIG
                .lock()
                .map(|config| config.clone())
                .unwrap_or((false, Vec::new()));
            let next = if fullscreen || !apps.is_empty() {
                detect_pause(fullscreen, &apps, &mut fg_cache)
            } else {
                fg_cache = None;
                HotkeyPauseState::default()
            };
            let changed = {
                let Ok(mut state) = PAUSE_STATE.lock() else {
                    break;
                };
                if *state == next {
                    false
                } else {
                    *state = next.clone();
                    true
                }
            };
            if changed {
                if next.paused {
                    let _ = app.global_shortcut().unregister_all();
                } else {
                    crate::reapply_hotkeys(&app);
                }
                let _ = app.emit("hotkeys://pause", &next);
            }
        }
    }

    fn detect_pause(
        fullscreen: bool,
        apps: &[String],
        cache: &mut Option<(isize, String)>,
    ) -> HotkeyPauseState {
        let Some((hwnd, pid)) = foreground_window() else {
            return HotkeyPauseState::default();
        };
        // 启点自身在前台时不暂停，否则在设置里点开窗口就会失去快捷键。
        if pid == std::process::id() {
            return HotkeyPauseState::default();
        }
        let exe = match cache {
            Some((cached_hwnd, exe)) if *cached_hwnd == hwnd => exe.clone(),
            _ => {
                let Some(exe) = process_exe(pid) else {
                    *cache = None;
                    return HotkeyPauseState::default();
                };
                *cache = Some((hwnd, exe.clone()));
                exe
            }
        };
        if apps.iter().any(|app| app == &exe) {
            return HotkeyPauseState {
                paused: true,
                reason: Some("app".to_string()),
                app: Some(exe),
            };
        }
        if fullscreen && crate::memory::fullscreen_active() {
            return HotkeyPauseState {
                paused: true,
                reason: Some("fullscreen".to_string()),
                app: Some(exe),
            };
        }
        HotkeyPauseState::default()
    }

    fn foreground_window() -> Option<(isize, u32)> {
        use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.0.is_null() {
            return None;
        }
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        if pid == 0 {
            return None;
        }
        Some((hwnd.0 as isize, pid))
    }

    fn process_exe(pid: u32) -> Option<String> {
        use windows::core::PWSTR;
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        };

        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
        let mut buffer = vec![0u16; 1024];
        let mut length = buffer.len() as u32;
        let ok = unsafe {
            QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buffer.as_mut_ptr()),
                &mut length,
            )
        }
        .is_ok();
        let _ = unsafe { CloseHandle(handle) };
        if !ok {
            return None;
        }
        let path = String::from_utf16_lossy(&buffer[..length as usize]);
        std::path::Path::new(&path)
            .file_stem()
            .and_then(|value| value.to_str())
            .map(|value| value.to_lowercase())
    }

    /// 枚举当前有可见窗口的应用（按进程名去重），供前端选择要避让的应用。
    pub fn window_apps() -> Vec<WindowApp> {
        use windows::Win32::Foundation::{BOOL, HWND, LPARAM, TRUE};
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetWindowTextLengthW, GetWindowTextW, IsWindowVisible,
        };

        struct Collector {
            own_pid: u32,
            seen: Vec<String>,
            items: Vec<WindowApp>,
        }

        unsafe extern "system" fn callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let collector = &mut *(lparam.0 as *mut Collector);
            if collector.items.len() >= 40 {
                return TRUE;
            }
            if !IsWindowVisible(hwnd).as_bool() {
                return TRUE;
            }
            let length = GetWindowTextLengthW(hwnd);
            if length <= 0 {
                return TRUE;
            }
            let mut buffer = vec![0u16; (length as usize).min(120) + 1];
            let copied = GetWindowTextW(hwnd, &mut buffer);
            if copied <= 0 {
                return TRUE;
            }
            let title = String::from_utf16_lossy(&buffer[..copied as usize])
                .trim()
                .to_string();
            if title.is_empty() {
                return TRUE;
            }
            let mut pid = 0u32;
            unsafe {
                windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(
                    hwnd,
                    Some(&mut pid),
                )
            };
            if pid == 0 || pid == collector.own_pid {
                return TRUE;
            }
            let Some(exe) = process_exe(pid) else {
                return TRUE;
            };
            if exe.is_empty() || collector.seen.iter().any(|item| item == &exe) {
                return TRUE;
            }
            collector.seen.push(exe.clone());
            collector.items.push(WindowApp { exe, title });
            TRUE
        }

        let mut collector = Collector {
            own_pid: std::process::id(),
            seen: Vec::new(),
            items: Vec::new(),
        };
        unsafe {
            let _ = EnumWindows(
                Some(callback),
                LPARAM(&mut collector as *mut Collector as isize),
            );
        }
        collector.items.sort_by(|a, b| a.exe.cmp(&b.exe));
        collector.items
    }

    /// 用一次临时注册探测组合键是否已被其他程序占用；注册成功立即注销。
    pub fn hotkey_occupied(shortcut: &Shortcut) -> bool {
        let Some(vk) = key_to_vk(&shortcut.key) else {
            return false;
        };
        let mut bits = MOD_NOREPEAT.0;
        if shortcut.mods.contains(Modifiers::SHIFT) {
            bits |= MOD_SHIFT.0;
        }
        if shortcut.mods.contains(Modifiers::CONTROL) {
            bits |= MOD_CONTROL.0;
        }
        if shortcut.mods.contains(Modifiers::ALT) {
            bits |= MOD_ALT.0;
        }
        if shortcut.mods.intersects(Modifiers::SUPER | Modifiers::META) {
            bits |= MOD_WIN.0;
        }
        let mods = HOT_KEY_MODIFIERS(bits);
        const PROBE_ID: i32 = 0x6D31;
        match unsafe { RegisterHotKey(None, PROBE_ID, mods, u32::from(vk.0)) } {
            Ok(()) => {
                let _ = unsafe { UnregisterHotKey(None, PROBE_ID) };
                false
            }
            Err(_) => true,
        }
    }

    pub fn install(app: &AppHandle) -> Result<(), String> {
        let mut slot = HOOK
            .lock()
            .map_err(|_| "双击 Ctrl 钩子状态不可用".to_string())?;
        if slot.is_some() {
            return Ok(());
        }
        if let Ok(mut tracker) = TRACKER.lock() {
            *tracker = DoubleCtrlTracker::new();
        }
        if let Ok(mut cached) = HOOK_APP.lock() {
            *cached = Some(app.clone());
        }

        let (tx, rx) = mpsc::channel::<Result<u32, String>>();
        let thread = std::thread::Builder::new()
            .name("qidian-double-ctrl".to_string())
            .spawn(move || hook_thread(tx))
            .map_err(|error| format!("无法启动双击 Ctrl 钩子线程: {error}"))?;

        match rx.recv_timeout(Duration::from_secs(2)) {
            Ok(Ok(thread_id)) => {
                *slot = Some(HookHandle { thread_id, thread });
                Ok(())
            }
            Ok(Err(error)) => {
                drop(slot);
                let _ = thread.join();
                if let Ok(mut cached) = HOOK_APP.lock() {
                    *cached = None;
                }
                Err(error)
            }
            Err(_) => {
                drop(slot);
                let _ = thread.join();
                if let Ok(mut cached) = HOOK_APP.lock() {
                    *cached = None;
                }
                Err("双击 Ctrl 钩子启动超时".to_string())
            }
        }
    }

    pub fn uninstall() {
        let handle = HOOK.lock().ok().and_then(|mut slot| slot.take());
        let Some(handle) = handle else {
            return;
        };
        let _ = unsafe {
            PostThreadMessageW(handle.thread_id, WM_QUIT, WPARAM(0), LPARAM(0))
        };
        let _ = handle.thread.join();
        if let Ok(mut cached) = HOOK_APP.lock() {
            *cached = None;
        }
    }

    /// 独立线程：安装钩子后跑消息循环，收到 WM_QUIT 时卸载钩子再退出。
    fn hook_thread(ready: mpsc::Sender<Result<u32, String>>) {
        unsafe {
            let module = match GetModuleHandleW(None) {
                Ok(module) => module,
                Err(error) => {
                    let _ = ready.send(Err(format!("获取模块句柄失败: {error}")));
                    return;
                }
            };
            let hook = match SetWindowsHookExW(
                WH_KEYBOARD_LL,
                Some(keyboard_proc),
                HINSTANCE(module.0),
                0,
            ) {
                Ok(hook) => hook,
                Err(error) => {
                    let _ = ready.send(Err(format!("安装键盘钩子失败: {error}")));
                    return;
                }
            };
            // 先创建消息队列，确保停止时 PostThreadMessageW 能命中该线程。
            let mut msg = MSG::default();
            let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
            if ready.send(Ok(GetCurrentThreadId())).is_err() {
                let _ = UnhookWindowsHookEx(hook);
                return;
            }
            loop {
                let result = GetMessageW(&mut msg, None, 0, 0);
                if result.0 <= 0 {
                    break;
                }
            }
            let _ = UnhookWindowsHookEx(hook);
        }
    }

    /// 钩子回调：只维护状态机，窗口操作交给主线程；始终把按键交给下一个钩子。
    unsafe extern "system" fn keyboard_proc(
        code: i32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if code == HC_ACTION as i32 {
            let message = wparam.0 as u32;
            if matches!(
                message,
                WM_KEYDOWN | WM_KEYUP | WM_SYSKEYDOWN | WM_SYSKEYUP
            ) {
                let info = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
                let vk = info.vkCode as u16;
                let is_ctrl =
                    vk == VK_CONTROL.0 || vk == VK_LCONTROL.0 || vk == VK_RCONTROL.0;
                let down = matches!(message, WM_KEYDOWN | WM_SYSKEYDOWN);
                let triggered = TRACKER
                    .lock()
                    .map(|mut tracker| tracker.on_key(is_ctrl, down, Instant::now()))
                    .unwrap_or(false);
                if triggered && !is_paused() {
                    let app = HOOK_APP.lock().ok().and_then(|slot| slot.clone());
                    if let Some(app) = app {
                        let handle = app.clone();
                        let _ = app.run_on_main_thread(move || crate::toggle_main(&handle));
                    }
                }
            }
        }
        CallNextHookEx(None, code, wparam, lparam)
    }

    /// 把快捷键里的按键映射为 Win32 虚拟键码，仅用于占用探测。
    fn key_to_vk(key: &Code) -> Option<windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY> {
        use windows::Win32::UI::Input::KeyboardAndMouse::*;
        Some(match key {
            Code::KeyA => VK_A,
            Code::KeyB => VK_B,
            Code::KeyC => VK_C,
            Code::KeyD => VK_D,
            Code::KeyE => VK_E,
            Code::KeyF => VK_F,
            Code::KeyG => VK_G,
            Code::KeyH => VK_H,
            Code::KeyI => VK_I,
            Code::KeyJ => VK_J,
            Code::KeyK => VK_K,
            Code::KeyL => VK_L,
            Code::KeyM => VK_M,
            Code::KeyN => VK_N,
            Code::KeyO => VK_O,
            Code::KeyP => VK_P,
            Code::KeyQ => VK_Q,
            Code::KeyR => VK_R,
            Code::KeyS => VK_S,
            Code::KeyT => VK_T,
            Code::KeyU => VK_U,
            Code::KeyV => VK_V,
            Code::KeyW => VK_W,
            Code::KeyX => VK_X,
            Code::KeyY => VK_Y,
            Code::KeyZ => VK_Z,
            Code::Digit0 => VK_0,
            Code::Digit1 => VK_1,
            Code::Digit2 => VK_2,
            Code::Digit3 => VK_3,
            Code::Digit4 => VK_4,
            Code::Digit5 => VK_5,
            Code::Digit6 => VK_6,
            Code::Digit7 => VK_7,
            Code::Digit8 => VK_8,
            Code::Digit9 => VK_9,
            Code::Equal => VK_OEM_PLUS,
            Code::Comma => VK_OEM_COMMA,
            Code::Minus => VK_OEM_MINUS,
            Code::Period => VK_OEM_PERIOD,
            Code::Semicolon => VK_OEM_1,
            Code::Slash => VK_OEM_2,
            Code::Backquote => VK_OEM_3,
            Code::BracketLeft => VK_OEM_4,
            Code::Backslash => VK_OEM_5,
            Code::BracketRight => VK_OEM_6,
            Code::Quote => VK_OEM_7,
            Code::Backspace => VK_BACK,
            Code::Tab => VK_TAB,
            Code::Space => VK_SPACE,
            Code::Enter => VK_RETURN,
            Code::CapsLock => VK_CAPITAL,
            Code::Escape => VK_ESCAPE,
            Code::PageUp => VK_PRIOR,
            Code::PageDown => VK_NEXT,
            Code::End => VK_END,
            Code::Home => VK_HOME,
            Code::ArrowLeft => VK_LEFT,
            Code::ArrowUp => VK_UP,
            Code::ArrowRight => VK_RIGHT,
            Code::ArrowDown => VK_DOWN,
            Code::PrintScreen => VK_SNAPSHOT,
            Code::Insert => VK_INSERT,
            Code::Delete => VK_DELETE,
            Code::F1 => VK_F1,
            Code::F2 => VK_F2,
            Code::F3 => VK_F3,
            Code::F4 => VK_F4,
            Code::F5 => VK_F5,
            Code::F6 => VK_F6,
            Code::F7 => VK_F7,
            Code::F8 => VK_F8,
            Code::F9 => VK_F9,
            Code::F10 => VK_F10,
            Code::F11 => VK_F11,
            Code::F12 => VK_F12,
            Code::F13 => VK_F13,
            Code::F14 => VK_F14,
            Code::F15 => VK_F15,
            Code::F16 => VK_F16,
            Code::F17 => VK_F17,
            Code::F18 => VK_F18,
            Code::F19 => VK_F19,
            Code::F20 => VK_F20,
            Code::F21 => VK_F21,
            Code::F22 => VK_F22,
            Code::F23 => VK_F23,
            Code::F24 => VK_F24,
            Code::NumLock => VK_NUMLOCK,
            Code::Numpad0 => VK_NUMPAD0,
            Code::Numpad1 => VK_NUMPAD1,
            Code::Numpad2 => VK_NUMPAD2,
            Code::Numpad3 => VK_NUMPAD3,
            Code::Numpad4 => VK_NUMPAD4,
            Code::Numpad5 => VK_NUMPAD5,
            Code::Numpad6 => VK_NUMPAD6,
            Code::Numpad7 => VK_NUMPAD7,
            Code::Numpad8 => VK_NUMPAD8,
            Code::Numpad9 => VK_NUMPAD9,
            Code::NumpadAdd => VK_ADD,
            Code::NumpadDecimal => VK_DECIMAL,
            Code::NumpadDivide => VK_DIVIDE,
            Code::NumpadEnter => VK_RETURN,
            Code::NumpadMultiply => VK_MULTIPLY,
            Code::NumpadSubtract => VK_SUBTRACT,
            Code::ScrollLock => VK_SCROLL,
            Code::AudioVolumeDown => VK_VOLUME_DOWN,
            Code::AudioVolumeUp => VK_VOLUME_UP,
            Code::AudioVolumeMute => VK_VOLUME_MUTE,
            Code::MediaPlay => VK_PLAY,
            Code::MediaPause => VK_PAUSE,
            Code::MediaPlayPause => VK_MEDIA_PLAY_PAUSE,
            Code::MediaStop => VK_MEDIA_STOP,
            Code::MediaTrackNext => VK_MEDIA_NEXT_TRACK,
            Code::MediaTrackPrevious => VK_MEDIA_PREV_TRACK,
            Code::Pause => VK_PAUSE,
            _ => return None,
        })
    }
}

#[cfg(windows)]
pub use win::{
    hotkey_occupied, install, stop_guard, uninstall, update_guard, window_apps,
};

#[cfg(not(windows))]
#[allow(dead_code)]
pub fn hotkey_occupied(_shortcut: &Shortcut) -> bool {
    false
}

#[cfg(not(windows))]
pub fn install(_app: &AppHandle) -> Result<(), String> {
    Ok(())
}

#[cfg(not(windows))]
pub fn uninstall() {}

#[cfg(not(windows))]
pub fn update_guard(_app: &AppHandle, _fullscreen: bool, _apps: &[String]) {}

#[cfg(not(windows))]
pub fn stop_guard() {}

#[cfg(not(windows))]
pub fn window_apps() -> Vec<WindowApp> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(base: Instant, millis: u64) -> Instant {
        base + Duration::from_millis(millis)
    }

    #[test]
    fn double_ctrl_triggers_once_then_resets() {
        let mut tracker = DoubleCtrlTracker::new();
        let t0 = Instant::now();
        assert!(!tracker.on_key(true, true, t0));
        assert!(!tracker.on_key(true, false, at(t0, 60)));
        assert!(tracker.on_key(true, true, at(t0, 120)));
        assert!(!tracker.on_key(true, false, at(t0, 160)));
        // 触发后立即第三次按下不应再触发。
        assert!(!tracker.on_key(true, true, at(t0, 200)));
    }

    #[test]
    fn other_key_between_presses_does_not_trigger() {
        let mut tracker = DoubleCtrlTracker::new();
        let t0 = Instant::now();
        assert!(!tracker.on_key(true, true, t0));
        assert!(!tracker.on_key(false, true, at(t0, 20)));
        assert!(!tracker.on_key(false, false, at(t0, 30)));
        assert!(!tracker.on_key(true, false, at(t0, 40)));
        assert!(!tracker.on_key(true, true, at(t0, 80)));
    }

    #[test]
    fn ctrl_combination_then_ctrl_does_not_trigger() {
        // Ctrl+C 之后再快速按一次 Ctrl 不应被视为双击。
        let mut tracker = DoubleCtrlTracker::new();
        let t0 = Instant::now();
        assert!(!tracker.on_key(true, true, t0));
        assert!(!tracker.on_key(false, true, at(t0, 30)));
        assert!(!tracker.on_key(false, false, at(t0, 50)));
        assert!(!tracker.on_key(true, false, at(t0, 60)));
        assert!(!tracker.on_key(true, true, at(t0, 100)));
    }

    #[test]
    fn slow_second_press_does_not_trigger() {
        let mut tracker = DoubleCtrlTracker::new();
        let t0 = Instant::now();
        assert!(!tracker.on_key(true, true, t0));
        assert!(!tracker.on_key(true, false, at(t0, 50)));
        assert!(!tracker.on_key(true, true, at(t0, 500)));
    }
}

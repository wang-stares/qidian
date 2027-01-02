use crate::memory_algo::{
    adaptive_interval, analyze_trend, apply_power_thresholds, auto_cooldown_ms, ceil_secs,
    depth_profile, duration_ms, evaluate_pressure, idle_cooldown_ms, normalize_depth,
    reserve_bytes, score_candidate, select_plan, smart_thresholds, smooth_used, update_yield,
    DepthProfile, PlanSlot,
    PressureComponents, PressureParams, TrendEstimate, TrendSample, DEFAULT_YIELD,
    FORECAST_HORIZON_SEC, IDLE_TRIM_AFTER_MS, IDLE_TRIM_MIN_PRESSURE, IDLE_TRIM_MIN_USED_PERCENT,
    MAX_TREND_SAMPLES, SAMPLE_INTERVAL_MS, TREND_WINDOW_MS,
};
use crate::models::Settings;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

const HISTORY_LIMIT: usize = 8;
const SERIES_OUTPUT_LIMIT: usize = 48;
/// 连续切换的计数在这么久没有新切换后清零。
const SWITCH_STREAK_RESET_MS: u64 = 10 * 60 * 1000;
const STATS_WRITE_INTERVAL_MS: u64 = 60_000;

static LOW_ACTIVE: AtomicBool = AtomicBool::new(false);
static LAST_IDLE_TRIM: AtomicU64 = AtomicU64::new(0);
static LAST_IDLE_TRIM_FREED: AtomicU64 = AtomicU64::new(0);
static HISTORY: Mutex<Vec<LastAction>> = Mutex::new(Vec::new());
static STATS: Mutex<PersistedStats> = Mutex::new(PersistedStats {
    released_bytes: 0,
    adjust_count: 0,
    today_at: 0,
    today_key: String::new(),
    today_released_bytes: 0,
    today_peak_percent: 0,
    today_min_avail_bytes: 0,
    today_adjust_count: 0,
    days: Vec::new(),
    last_trim: None,
    history: Vec::new(),
});
static STATS_FILE: Mutex<Option<PathBuf>> = Mutex::new(None);
/// 今日峰值 / 最低可用每分钟最多落盘一次，避免每次刷新都写文件。
static LAST_STATS_WRITE: AtomicU64 = AtomicU64::new(0);
static ENGINE: Mutex<EngineState> = Mutex::new(EngineState {
    ewma_used: 0.0,
    ewma_at: 0,
    samples: VecDeque::new(),
    decision: None,
    switch_streak: 0,
    last_switch_at: 0,
});
static LAST_TRIM: Mutex<Option<TrimReport>> = Mutex::new(None);
/// 最近一次定时释放与当前生效的定时间隔（毫秒）；间隔变化时重置基线。
static LAST_SCHEDULED_TRIM: AtomicU64 = AtomicU64::new(0);
static SCHEDULED_INTERVAL_MS: AtomicU64 = AtomicU64::new(0);
/// 每个应用名（小写、不含 .exe）的最近一次自动释放时间与回收率 EWMA。
/// 进程数量通常只有几百，用 Vec 线性查找足够，且可在常量初始化。
static TRIM_HISTORY: Mutex<Vec<(String, TrimRecord)>> = Mutex::new(Vec::new());

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastAction {
    pub reason: String,
    pub detail: String,
    pub at: u64,
    pub released_bytes: u64,
    pub level: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DailyMemoryRecord {
    date: String,
    #[serde(default)]
    released_bytes: u64,
    #[serde(default)]
    adjust_count: u32,
    #[serde(default)]
    trim_count: u32,
    #[serde(default)]
    peak_percent: u32,
    #[serde(default)]
    min_avail_bytes: u64,
}

/// 返回给前端的单日内存统计（近 7 天）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryDayStat {
    pub date: String,
    pub released_bytes: u64,
    pub adjust_count: u32,
    pub trim_count: u32,
    pub peak_percent: u32,
    pub min_avail_bytes: u64,
    pub today: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct PersistedStats {
    #[serde(default)]
    released_bytes: u64,
    #[serde(default)]
    adjust_count: u64,
    #[serde(default)]
    today_at: u64,
    #[serde(default)]
    today_key: String,
    #[serde(default)]
    today_released_bytes: u64,
    /// 今日内存使用率峰值与最低可用内存，用于「今日概览」。
    #[serde(default)]
    today_peak_percent: u32,
    #[serde(default)]
    today_min_avail_bytes: u64,
    #[serde(default)]
    today_adjust_count: u64,
    /// 近 7 天按本地日期聚合的历史统计。
    #[serde(default)]
    days: Vec<DailyMemoryRecord>,
    /// 最近一次释放报告与调节记录，重启后仍可查看。
    #[serde(default)]
    last_trim: Option<TrimReport>,
    #[serde(default)]
    history: Vec<LastAction>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemorySeriesPoint {
    pub at: u64,
    pub used: u32,
    pub score: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyDecision {
    pub at: u64,
    /// 触发代码：threshold / emergency / commit / predictive / event_low / event_high /
    /// recovery / hold / cooldown / manual / hidden / shown。
    pub trigger: String,
    pub summary: String,
    pub target_level: String,
    pub changed: bool,
    pub blocked_by_cooldown: bool,
    pub cooldown_remaining_sec: u32,
    pub next_interval_sec: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimItem {
    pub app: String,
    pub processes: u32,
    pub before_bytes: u64,
    pub after_bytes: u64,
    pub freed_bytes: u64,
    pub priority: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimReport {
    pub at: u64,
    /// 释放前后系统实际可用内存，包含自动释放与手动释放。
    #[serde(default)]
    pub available_before_bytes: u64,
    #[serde(default)]
    pub available_after_bytes: u64,
    /// self（仅启点）/ system（含其它应用）/ app（单应用手动释放）。
    pub scope: String,
    pub source: String,
    pub depth: String,
    pub self_bytes: u64,
    pub system_bytes: u64,
    pub reclaimed_bytes: u64,
    pub expected_bytes: u64,
    pub scanned_apps: u32,
    pub eligible_apps: u32,
    pub skipped_protected: u32,
    /// 前台应用（整组进程）被自动候选跳过；手动释放仍可选择。
    pub skipped_foreground: u32,
    pub skipped_cooldown: u32,
    pub skipped_small: u32,
    pub selected_apps: u32,
    pub trimmed_apps: u32,
    pub trimmed_processes: u32,
    pub failed_processes: u32,
    pub budget_apps: u32,
    pub target_bytes: u64,
    pub duration_ms: u64,
    pub limited_reason: Option<String>,
    pub items: Vec<TrimItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCandidate {
    pub key: String,
    pub processes: u32,
    pub working_set_bytes: u64,
    pub reclaimable_bytes: u64,
    pub priority: u32,
    pub protected: bool,
    /// 当前前台应用组：自动释放跳过，手动选择仍可释放。
    pub foreground: bool,
    pub in_cooldown: bool,
    pub cooldown_remaining_sec: u32,
    pub selected: bool,
    pub predicted_yield_percent: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCandidatePlan {
    pub depth: String,
    pub max_apps: u32,
    pub cooldown_sec: u32,
    pub target_bytes: u64,
    pub candidates: Vec<MemoryCandidate>,
    pub selected_count: u32,
    pub estimated_reclaim_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryStatus {
    pub mode: String,
    pub level: String,
    pub monitor: String,
    pub trim_working_set: bool,
    pub trim_scope: String,
    pub trim_depth: String,
    pub predictive: bool,
    pub idle_trim: bool,
    pub scheduled_trim_min: u32,
    pub scheduled_trim_next_sec: u32,
    pub effective_interval_sec: u32,
    pub fullscreen_paused: bool,
    pub power_source: String,
    pub battery_percent: Option<u32>,
    pub power_aware: bool,
    pub effective_low_percent: u32,
    pub effective_recover_percent: u32,
    pub smart_thresholds: bool,
    pub emergency_low: bool,
    pub pressure_score: u32,
    pub pressure_level: String,
    pub pressure_components: PressureComponents,
    pub smoothed_used_percent: u32,
    pub reserve_bytes: u64,
    pub trend: String,
    pub trend_slope_per_min: f64,
    pub trend_confidence: u32,
    pub forecast_used_percent: u32,
    pub forecast_horizon_sec: u32,
    pub trend_guard: bool,
    pub can_recover: bool,
    pub system_total_bytes: u64,
    pub system_avail_bytes: u64,
    pub system_used_percent: u32,
    pub system_commit_total_bytes: u64,
    pub system_commit_avail_bytes: u64,
    pub system_commit_used_percent: u32,
    pub commit_pressure: bool,
    pub user_idle_seconds: u64,
    pub self_working_set_bytes: u64,
    pub self_private_bytes: u64,
    pub series: Vec<MemorySeriesPoint>,
    pub decision: Option<PolicyDecision>,
    pub last_trim: Option<TrimReport>,
    pub last_action: Option<LastAction>,
    pub history: Vec<LastAction>,
    pub total_released_bytes: u64,
    pub today_released_bytes: u64,
    pub today_peak_percent: u32,
    pub today_min_avail_bytes: u64,
    pub today_adjust_count: u64,
    pub adjust_count: u64,
    pub week: Vec<MemoryDayStat>,
}

struct EngineState {
    ewma_used: f64,
    ewma_at: u64,
    samples: VecDeque<StoredSample>,
    decision: Option<PolicyDecision>,
    switch_streak: u32,
    last_switch_at: u64,
}

#[derive(Clone, Copy)]
struct StoredSample {
    at: u64,
    used: f64,
    score: u32,
}

#[derive(Clone, Copy)]
struct TrimRecord {
    last_at: u64,
    yield_ewma: f64,
}

#[derive(Clone)]
struct PressureAssessment {
    now: u64,
    total: u64,
    avail: u64,
    commit_total: u64,
    commit_avail: u64,
    used: u32,
    commit_used: u32,
    low: u32,
    recover: u32,
    emergency_low: bool,
    commit_pressure: bool,
    score: u32,
    level: &'static str,
    components: PressureComponents,
    smoothed_used: u32,
    trend: TrendEstimate,
    forecast_used: u32,
    trend_guard: bool,
    can_recover: bool,
    reserve_bytes: u64,
    interval_sec: u32,
}

struct TrimOutcome {
    freed: u64,
}

#[cfg(windows)]
struct PidTrimOutcome {
    before: u64,
    after: u64,
    trimmed: u32,
    failed: u32,
}

/// 本地日期键（YYYY-MM-DD）：用于今日统计跨天重置与近 7 天历史聚合。
#[cfg(windows)]
fn local_day_key(_now_ms: u64) -> String {
    use windows::Win32::System::SystemInformation::GetLocalTime;
    let time = unsafe { GetLocalTime() };
    format!("{:04}-{:02}-{:02}", time.wYear, time.wMonth, time.wDay)
}

#[cfg(not(windows))]
fn local_day_key(now_ms: u64) -> String {
    format!("UTC-{}", now_ms / 86_400_000)
}

/// 同步今日字段到近 7 天历史；跨天时清零今日统计。
fn sync_day_entry(stats: &mut PersistedStats, now: u64) {
    let key = local_day_key(now);
    if stats.today_key != key {
        stats.today_key = key.clone();
        stats.today_at = now;
        stats.today_released_bytes = 0;
        stats.today_peak_percent = 0;
        stats.today_min_avail_bytes = 0;
        stats.today_adjust_count = 0;
    }
    let released = stats.today_released_bytes;
    let adjust = stats.today_adjust_count.min(u64::from(u32::MAX)) as u32;
    let peak = stats.today_peak_percent;
    let min_avail = stats.today_min_avail_bytes;
    if let Some(day) = stats.days.iter_mut().find(|day| day.date == key) {
        day.released_bytes = released;
        day.adjust_count = adjust;
        day.peak_percent = peak;
        day.min_avail_bytes = min_avail;
    } else {
        stats.days.push(DailyMemoryRecord {
            date: key,
            released_bytes: released,
            adjust_count: adjust,
            trim_count: 0,
            peak_percent: peak,
            min_avail_bytes: min_avail,
        });
    }
    stats.days.sort_by(|left, right| left.date.cmp(&right.date));
    if stats.days.len() > 7 {
        let drop = stats.days.len() - 7;
        stats.days.drain(0..drop);
    }
}

/// 记录一次实际执行的工作集释放次数（按本地日期聚合）。
fn note_daily_trim(now: u64) {
    let snapshot = if let Ok(mut stats) = STATS.lock() {
        sync_day_entry(&mut stats, now);
        let key = stats.today_key.clone();
        if let Some(day) = stats.days.iter_mut().rev().find(|day| day.date == key) {
            day.trim_count = day.trim_count.saturating_add(1);
        }
        Some(stats.clone())
    } else {
        None
    };
    if let Some(stats) = snapshot {
        LAST_STATS_WRITE.store(now, Ordering::SeqCst);
        write_stats(&stats);
    }
}

/// 距离下一次定时释放的秒数；关闭或手动模式返回 0。
fn scheduled_trim_next_sec(settings: &Settings, now: u64) -> u32 {
    let minutes = settings.memory_scheduled_trim_min;
    if minutes == 0 || settings.memory_mode == "manual" {
        return 0;
    }
    let interval_ms = u64::from(minutes) * 60_000;
    let last = LAST_SCHEDULED_TRIM.load(Ordering::SeqCst);
    if last == 0 {
        return minutes.saturating_mul(60);
    }
    let elapsed = now.saturating_sub(last);
    ceil_secs(interval_ms.saturating_sub(elapsed))
}

/// 记录累计释放量与调节次数，数据写在应用数据目录，不联网。
pub fn init(base: &Path) {
    let file = base.join("memory-stats.json");
    let mut loaded_history: Vec<LastAction> = Vec::new();
    let mut loaded_last_trim: Option<TrimReport> = None;
    if let Ok(text) = fs::read_to_string(&file) {
        if let Ok(mut stats) = serde_json::from_str::<PersistedStats>(&text) {
            let now = now_millis();
            if stats.today_key.is_empty() {
                stats.today_key = if stats.today_at > 0 {
                    local_day_key(stats.today_at)
                } else {
                    local_day_key(now)
                };
            }
            if let Some(day) = stats
                .days
                .iter()
                .find(|day| day.date == stats.today_key)
                .cloned()
            {
                stats.today_released_bytes = stats.today_released_bytes.max(day.released_bytes);
                stats.today_adjust_count =
                    stats.today_adjust_count.max(u64::from(day.adjust_count));
                stats.today_peak_percent = stats.today_peak_percent.max(day.peak_percent);
                if stats.today_min_avail_bytes == 0
                    || (day.min_avail_bytes > 0
                        && day.min_avail_bytes < stats.today_min_avail_bytes)
                {
                    stats.today_min_avail_bytes = day.min_avail_bytes;
                }
            } else {
                stats.days.push(DailyMemoryRecord {
                    date: stats.today_key.clone(),
                    released_bytes: stats.today_released_bytes,
                    adjust_count: stats.today_adjust_count.min(u64::from(u32::MAX)) as u32,
                    trim_count: 0,
                    peak_percent: stats.today_peak_percent,
                    min_avail_bytes: stats.today_min_avail_bytes,
                });
            }
            stats.days.sort_by(|left, right| left.date.cmp(&right.date));
            if stats.days.len() > 7 {
                let drop = stats.days.len() - 7;
                stats.days.drain(0..drop);
            }
            loaded_history = stats.history.clone();
            loaded_history.truncate(HISTORY_LIMIT);
            loaded_last_trim = stats.last_trim.clone();
            stats.history = loaded_history.clone();
            if let Ok(mut current) = STATS.lock() {
                *current = stats;
            }
        }
    }
    LAST_SCHEDULED_TRIM.store(0, Ordering::SeqCst);
    SCHEDULED_INTERVAL_MS.store(0, Ordering::SeqCst);
    if let Ok(mut slot) = STATS_FILE.lock() {
        *slot = Some(file);
    }
    if let Ok(mut history) = HISTORY.lock() {
        *history = loaded_history;
    }
    if let Ok(mut engine) = ENGINE.lock() {
        engine.ewma_used = 0.0;
        engine.ewma_at = 0;
        engine.samples.clear();
        engine.decision = None;
        engine.switch_streak = 0;
        engine.last_switch_at = 0;
    }
    if let Ok(mut last) = LAST_TRIM.lock() {
        *last = loaded_last_trim;
    }
    if let Ok(mut trim) = TRIM_HISTORY.lock() {
        trim.clear();
    }
    LAST_IDLE_TRIM.store(0, Ordering::SeqCst);
    LAST_IDLE_TRIM_FREED.store(0, Ordering::SeqCst);
    LOW_ACTIVE.store(false, Ordering::SeqCst);
}

pub fn status(settings: &Settings) -> MemoryStatus {
    let assessment = observe(settings, now_millis());
    build_status(settings, &assessment)
}

/// 采样当前内存、更新 EWMA / 趋势 / 压力评分，并返回本次评估。
/// 不改变启点档位，也不写调节记录；供 status、apply_policy 与定时器共用。
fn observe(settings: &Settings, now: u64) -> PressureAssessment {
    let memory = system_memory();
    let used_pct = percent_used_f64(memory.total, memory.avail);
    let commit_pct = percent_used_f64(memory.commit_total, memory.commit_avail);
    let (low, recover) = effective_thresholds_for(settings, memory.total);
    let emergency_low = emergency_low(memory.total, memory.avail);
    let emergency_cleared = emergency_cleared(memory.total, memory.avail);
    let commit_low = commit_pressure(&memory);
    let commit_ok = commit_cleared(&memory);

    let mut engine = match ENGINE.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };

    if engine.ewma_used <= 0.0 && engine.samples.is_empty() {
        engine.ewma_used = used_pct;
        engine.ewma_at = now;
    } else if now > engine.ewma_at {
        engine.ewma_used = smooth_used(
            engine.ewma_used,
            used_pct,
            now.saturating_sub(engine.ewma_at),
        );
        engine.ewma_at = now;
    }

    let should_sample = match engine.samples.back() {
        None => now > 0,
        Some(last) => {
            now > last.at
                && (now.saturating_sub(last.at) >= SAMPLE_INTERVAL_MS
                    || (used_pct - last.used).abs() >= 5.0)
        }
    };
    if should_sample {
        engine.samples.push_back(StoredSample {
            at: now,
            used: used_pct,
            score: 0,
        });
    }
    let cutoff = now.saturating_sub(TREND_WINDOW_MS);
    while engine
        .samples
        .front()
        .map(|sample| sample.at < cutoff)
        .unwrap_or(false)
    {
        engine.samples.pop_front();
    }
    while engine.samples.len() > MAX_TREND_SAMPLES {
        engine.samples.pop_front();
    }

    let trend_samples: Vec<TrendSample> = engine
        .samples
        .iter()
        .map(|sample| TrendSample {
            at: sample.at,
            used: sample.used,
        })
        .collect();
    let trend = analyze_trend(&trend_samples, now, used_pct);

    let result = evaluate_pressure(
        PressureParams {
            total: memory.total,
            avail: memory.avail,
            commit_used_percent: commit_pct,
            used_percent: used_pct,
            low_percent: low,
            recover_percent: recover,
            emergency_low,
            emergency_cleared,
            commit_pressure: commit_low,
            commit_cleared: commit_ok,
            predictive: settings.memory_predictive,
        },
        &trend,
    );
    let interval = adaptive_interval(
        settings.memory_interval_sec,
        settings.memory_adaptive_interval,
        &result,
        &trend,
    );

    if let Some(last) = engine.samples.back_mut() {
        if last.at == now {
            last.score = result.score;
        }
    }

    PressureAssessment {
        now,
        total: memory.total,
        avail: memory.avail,
        commit_total: memory.commit_total,
        commit_avail: memory.commit_avail,
        used: used_pct.round() as u32,
        commit_used: commit_pct.round() as u32,
        low,
        recover,
        emergency_low,
        commit_pressure: commit_low,
        score: result.score,
        level: result.level,
        components: result.components,
        smoothed_used: engine.ewma_used.round() as u32,
        trend,
        forecast_used: result.forecast_used,
        trend_guard: result.trend_guard,
        can_recover: result.can_recover,
        reserve_bytes: reserve_bytes(memory.total),
        interval_sec: interval,
    }
}

fn build_status(settings: &Settings, assessment: &PressureAssessment) -> MemoryStatus {
    let now = assessment.now;
    let memory = MemorySnapshot {
        total: assessment.total,
        avail: assessment.avail,
        commit_total: assessment.commit_total,
        commit_avail: assessment.commit_avail,
    };
    let (working_set, private) = self_memory();
    let (power_source, battery_percent) = power_state();
    let monitor = match settings.memory_mode.as_str() {
        "manual" => "off",
        "custom" => "timer",
        _ => "event",
    };
    let history = HISTORY
        .lock()
        .map(|value| value.clone())
        .unwrap_or_default();
    let (today_peak, today_min, today_adjust) = observe_today(assessment, now);
    let stats = STATS.lock().map(|value| value.clone()).unwrap_or_default();
    let today_released = if stats.today_key == local_day_key(now) {
        stats.today_released_bytes
    } else {
        0
    };
    let (decision, series) = match ENGINE.lock() {
        Ok(engine) => {
            let series = engine
                .samples
                .iter()
                .rev()
                .take(SERIES_OUTPUT_LIMIT)
                .rev()
                .map(|sample| MemorySeriesPoint {
                    at: sample.at,
                    used: sample.used.round() as u32,
                    score: sample.score,
                })
                .collect();
            (engine.decision.clone(), series)
        }
        Err(_) => (None, Vec::new()),
    };
    let last_trim = LAST_TRIM.lock().ok().and_then(|value| value.clone());
    let week: Vec<MemoryDayStat> = stats
        .days
        .iter()
        .map(|day| MemoryDayStat {
            date: day.date.clone(),
            released_bytes: day.released_bytes,
            adjust_count: day.adjust_count,
            trim_count: day.trim_count,
            peak_percent: day.peak_percent,
            min_avail_bytes: day.min_avail_bytes,
            today: day.date == stats.today_key,
        })
        .collect();
    MemoryStatus {
        mode: settings.memory_mode.clone(),
        level: if LOW_ACTIVE.load(Ordering::SeqCst) {
            "low".to_string()
        } else {
            "normal".to_string()
        },
        monitor: monitor.to_string(),
        trim_working_set: settings.memory_trim_working_set,
        trim_scope: settings.memory_trim_scope.clone(),
        trim_depth: normalize_depth(&settings.memory_trim_depth).to_string(),
        predictive: settings.memory_predictive,
        idle_trim: settings.memory_idle_trim,
        scheduled_trim_min: settings.memory_scheduled_trim_min,
        scheduled_trim_next_sec: scheduled_trim_next_sec(settings, now),
        effective_interval_sec: assessment.interval_sec,
        fullscreen_paused: settings.memory_pause_fullscreen && fullscreen_active(),
        power_source,
        battery_percent,
        power_aware: settings.memory_power_aware,
        effective_low_percent: assessment.low,
        effective_recover_percent: assessment.recover,
        smart_thresholds: settings.memory_smart_thresholds,
        emergency_low: assessment.emergency_low,
        pressure_score: assessment.score,
        pressure_level: assessment.level.to_string(),
        pressure_components: assessment.components,
        smoothed_used_percent: assessment.smoothed_used,
        reserve_bytes: assessment.reserve_bytes,
        trend: assessment.trend.trend.to_string(),
        trend_slope_per_min: round1(assessment.trend.slope_per_min),
        trend_confidence: assessment.trend.confidence,
        forecast_used_percent: assessment.forecast_used,
        forecast_horizon_sec: FORECAST_HORIZON_SEC,
        trend_guard: assessment.trend_guard,
        can_recover: assessment.can_recover,
        system_total_bytes: memory.total,
        system_avail_bytes: memory.avail,
        system_used_percent: assessment.used,
        system_commit_total_bytes: memory.commit_total,
        system_commit_avail_bytes: memory.commit_avail,
        system_commit_used_percent: assessment.commit_used,
        commit_pressure: assessment.commit_pressure,
        user_idle_seconds: idle_seconds(),
        self_working_set_bytes: working_set,
        self_private_bytes: private,
        series,
        decision,
        last_trim,
        last_action: history.first().cloned(),
        history,
        total_released_bytes: stats.released_bytes,
        today_released_bytes: today_released,
        today_peak_percent: today_peak,
        today_min_avail_bytes: today_min,
        today_adjust_count: today_adjust,
        adjust_count: stats.adjust_count,
        week,
    }
}

fn round1(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

/// 采样今日峰值与最低可用内存；跨天时清零。落盘按分钟节流。
fn observe_today(assessment: &PressureAssessment, now: u64) -> (u32, u64, u64) {
    if assessment.total == 0 {
        return (0, 0, 0);
    }
    let used = assessment.used;
    let mut dirty = false;
    let mut values = (0, 0, 0);
    let mut snapshot: Option<PersistedStats> = None;
    if let Ok(mut stats) = STATS.lock() {
        let previous_key = stats.today_key.clone();
        sync_day_entry(&mut stats, now);
        if stats.today_key != previous_key {
            dirty = true;
        }
        if used > stats.today_peak_percent {
            stats.today_peak_percent = used;
            dirty = true;
        }
        if stats.today_min_avail_bytes == 0 || assessment.avail < stats.today_min_avail_bytes {
            stats.today_min_avail_bytes = assessment.avail;
            dirty = true;
        }
        sync_day_entry(&mut stats, now);
        values = (
            stats.today_peak_percent,
            stats.today_min_avail_bytes,
            stats.today_adjust_count,
        );
        if dirty {
            let last = LAST_STATS_WRITE.load(Ordering::SeqCst);
            if now.saturating_sub(last) >= STATS_WRITE_INTERVAL_MS {
                LAST_STATS_WRITE.store(now, Ordering::SeqCst);
                snapshot = Some(stats.clone());
            }
        }
    }
    if let Some(stats) = snapshot {
        write_stats(&stats);
    }
    values
}

/// 电池供电时按电量分级下调阈值，插电时按当前策略执行。
fn effective_thresholds_for(settings: &Settings, total: u64) -> (u32, u32) {
    let (low, recover) = if settings.memory_smart_thresholds {
        smart_thresholds(total)
    } else {
        (
            settings.memory_low_percent,
            settings.memory_recover_percent,
        )
    };
    let (source, battery_percent) = power_state();
    apply_power_thresholds(
        low,
        recover,
        settings.memory_power_aware,
        source == "battery",
        battery_percent,
    )
}

/// 可用内存低于物理内存的 5%（至少 1 GB）时视为紧急，直接降档。
fn emergency_low(total: u64, avail: u64) -> bool {
    if total == 0 {
        return false;
    }
    avail <= (total / 20).max(1024 * 1024 * 1024)
}

/// 紧急状态解除需要回到物理内存的 8%（至少 1.5 GB）以上，避免抖动。
fn emergency_cleared(total: u64, avail: u64) -> bool {
    if total == 0 {
        return true;
    }
    avail >= (total / 12).max(1536 * 1024 * 1024)
}

/// 提交内存接近上限（≥92% 或可用不足 1 GB）说明页面文件也快用满。
fn commit_pressure(memory: &MemorySnapshot) -> bool {
    if memory.commit_total == 0 {
        return false;
    }
    percent_used(memory.commit_total, memory.commit_avail) >= 92
        || memory.commit_avail <= 1024 * 1024 * 1024
}

/// 提交内存回落到 85% 以下且可用至少 1.5 GB 才视为解除，避免阈值附近抖动。
fn commit_cleared(memory: &MemorySnapshot) -> bool {
    if memory.commit_total == 0 {
        return true;
    }
    percent_used(memory.commit_total, memory.commit_avail) <= 85
        && memory.commit_avail >= 1536 * 1024 * 1024
}

/// 键鼠空闲秒数；读取失败时按 0 处理，不会误触发空闲释放。
fn idle_seconds() -> u64 {
    #[cfg(windows)]
    {
        idle_seconds_windows()
    }
    #[cfg(not(windows))]
    {
        0
    }
}

#[cfg(windows)]
fn idle_seconds_windows() -> u64 {
    use windows::Win32::System::SystemInformation::GetTickCount64;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    let mut info = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    if unsafe { GetLastInputInfo(&mut info) }.as_bool() {
        let tick = unsafe { GetTickCount64() };
        tick.saturating_sub(u64::from(info.dwTime)) / 1000
    } else {
        0
    }
}

/// 自定义模式的实际检查间隔：压力越高、上升越快，检查越密；关闭自适应时固定为配置值。
pub fn effective_interval(settings: &Settings) -> u32 {
    observe(settings, now_millis()).interval_sec
}

fn lock_engine() -> std::sync::MutexGuard<'static, EngineState> {
    match ENGINE.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    }
}

fn set_decision(decision: PolicyDecision) {
    lock_engine().decision = Some(decision);
}

fn timer_cooldown(now: u64) -> (bool, u32) {
    let engine = lock_engine();
    if engine.last_switch_at == 0 {
        return (false, 0);
    }
    if now.saturating_sub(engine.last_switch_at) >= SWITCH_STREAK_RESET_MS {
        return (false, 0);
    }
    let cooldown = auto_cooldown_ms(engine.switch_streak.max(1));
    let elapsed = now.saturating_sub(engine.last_switch_at);
    if elapsed < cooldown {
        (true, ceil_secs(cooldown - elapsed))
    } else {
        (false, 0)
    }
}

fn note_timer_switch(now: u64) {
    let mut engine = lock_engine();
    if engine.last_switch_at == 0
        || now.saturating_sub(engine.last_switch_at) >= SWITCH_STREAK_RESET_MS
    {
        engine.switch_streak = 1;
    } else {
        engine.switch_streak = engine.switch_streak.saturating_add(1).min(8);
    }
    engine.last_switch_at = now;
}

fn level_label(level: &str) -> &'static str {
    match level {
        "critical" => "紧张",
        "strained" => "偏高",
        "balanced" => "平稳",
        _ => "充裕",
    }
}

/// 按当前设置与多因子压力评分决定档位。
/// 系统通知事件立即生效；定时检查的切换带有指数退避冷却；紧急低内存、提交压力与
/// 系统低内存通知不受冷却限制。预测到一分钟内将越过降档阈值时可提前降档。
pub fn apply_policy(app: &tauri::AppHandle, settings: &Settings, reason: &str) -> MemoryStatus {
    let now = now_millis();
    let assessment = observe(settings, now);
    let current = LOW_ACTIVE.load(Ordering::SeqCst);
    let low_event = reason == "系统低内存";
    let recovered_event = reason == "系统内存恢复";
    let timer = reason == "定时检查" || reason == "自动巡检";

    let hidden = window_hidden(app);
    let mut trigger: &str;
    let mut target: bool;
    if settings.memory_mode == "manual" {
        target = settings.memory_level == "low";
        trigger = "manual";
    } else if assessment.emergency_low || low_event {
        target = true;
        trigger = if low_event { "event_low" } else { "emergency" };
    } else if assessment.commit_pressure {
        target = true;
        trigger = "commit";
    } else if assessment.total > 0 && assessment.used >= assessment.low {
        target = true;
        trigger = "threshold";
    } else if assessment.trend_guard {
        target = true;
        trigger = "predictive";
    } else if recovered_event {
        if assessment.can_recover {
            target = false;
            trigger = "event_high";
        } else {
            target = current;
            trigger = "hold";
        }
    } else if assessment.can_recover {
        target = false;
        trigger = "recovery";
    } else {
        target = current;
        trigger = "hold";
    }

    // 窗口隐藏期间始终维持低占用；压力恢复由窗口显示时重新评估，避免后台巡检
    // 或高内存通知把隐藏的启点悄悄恢复到正常档位。
    if hidden {
        target = true;
        if !matches!(
            trigger,
            "emergency" | "event_low" | "commit" | "threshold" | "predictive"
        ) {
            trigger = "hidden";
        }
    }

    let mut blocked = false;
    let mut cooldown_remaining = 0u32;
    if timer
        && !hidden
        && target != current
        && !assessment.emergency_low
        && !assessment.commit_pressure
        && !low_event
    {
        let (cooling, remaining) = timer_cooldown(now);
        if cooling {
            blocked = true;
            cooldown_remaining = remaining;
            target = current;
            trigger = "cooldown";
        }
    }

    let changed = target != current;
    if changed {
        apply_level(app, target);
        if timer {
            note_timer_switch(now);
        }
    }

    let paused = settings.memory_pause_fullscreen && fullscreen_active();
    let mut freed = 0u64;
    if target && !paused {
        let pressure_trigger = matches!(
            trigger,
            "threshold" | "predictive" | "emergency" | "commit" | "event_low"
        );
        let last_trim_at = LAST_TRIM
            .lock()
            .ok()
            .and_then(|slot| slot.as_ref().map(|report| report.at))
            .unwrap_or(0);
        let trim_recent = last_trim_at > 0 && now.saturating_sub(last_trim_at) < 60_000;
        // 隐藏时只在刚切换低占用或再次收到低内存压力且距上次释放超过 60 秒时释放，
        // 避免后台巡检重复扫描；窗口可见时只在本次真正进入低占用时释放一次。
        let hidden_release = hidden && (changed || (pressure_trigger && !trim_recent));
        let visible_pressure_release = !hidden
            && changed
            && settings.memory_trim_working_set
            && pressure_trigger;
        if hidden_release && settings.memory_drop_icons {
            let _ = app.emit("memory-squeeze", ());
        }
        if settings.memory_trim_working_set && (hidden_release || visible_pressure_release) {
            let source = if hidden { "隐藏释放" } else { "低内存释放" };
            let outcome = trim_by_scope(settings, source);
            freed = outcome.freed;
        }
    }

    let summary = decision_summary(
        trigger,
        &assessment,
        target,
        changed,
        blocked,
        cooldown_remaining,
        recovered_event,
    );
    set_decision(PolicyDecision {
        at: now,
        trigger: trigger.to_string(),
        summary,
        target_level: level_name(target).to_string(),
        changed,
        blocked_by_cooldown: blocked,
        cooldown_remaining_sec: cooldown_remaining,
        next_interval_sec: assessment.interval_sec,
    });

    if changed || freed > 0 {
        record(
            reason,
            freed,
            target,
            &action_detail(&assessment, freed),
        );
    }
    if freed > 0 {
        // 隐藏时释放了工作集，返回释放后的最新内存读数。
        let after = observe(settings, now_millis());
        build_status(settings, &after)
    } else {
        build_status(settings, &assessment)
    }
}

fn decision_summary(
    trigger: &str,
    a: &PressureAssessment,
    target: bool,
    changed: bool,
    blocked: bool,
    cooldown_remaining: u32,
    recovered_event: bool,
) -> String {
    match trigger {
        "manual" => {
            if changed {
                format!("手动模式：切换到{}档位", level_text(target))
            } else {
                format!("手动模式：保持{}档位", level_text(target))
            }
        }
        "emergency" => "可用内存低于紧急安全线，立即切换到低占用".to_string(),
        "event_low" => "收到系统低内存通知，立即切换到低占用".to_string(),
        "hidden" => {
            if changed {
                "窗口隐藏，切换到低占用".to_string()
            } else {
                "窗口隐藏，维持低占用".to_string()
            }
        }
        "commit" => format!(
            "提交内存已用 {}%{}，提前切换到低占用",
            a.commit_used,
            if a.commit_avail <= 1024 * 1024 * 1024 {
                "且余量不足 1 GB"
            } else {
                ""
            }
        ),
        "threshold" => format!(
            "内存使用率 {}% 达到降档阈值 {}%，{}",
            a.used,
            a.low,
            if changed {
                "切换到低占用"
            } else {
                "保持低占用"
            }
        ),
        "predictive" => format!(
            "趋势预测 {} 秒后使用率约 {}%，将越过降档阈值 {}%，提前{}",
            FORECAST_HORIZON_SEC,
            a.forecast_used,
            a.low,
            if changed { "切换到低占用" } else { "保持低占用" }
        ),
        "event_high" => {
            if changed {
                "收到系统内存恢复通知，且安全余量达标，恢复正常档位".to_string()
            } else {
                "系统内存已恢复，保持正常档位".to_string()
            }
        }
        "recovery" => {
            if changed {
                format!(
                    "使用率 {}% 回落到恢复阈值 {}% 以内，安全余量达标，恢复正常档位",
                    a.used, a.recover
                )
            } else {
                format!(
                    "压力指数 {}（{}），维持正常档位",
                    a.score,
                    level_label(a.level)
                )
            }
        }
        "cooldown" => format!(
            "距上次自动切换过近，冷却中，约 {} 秒后再次评估",
            cooldown_remaining
        ),
        _ => {
            if blocked {
                format!("切换冷却中，约 {} 秒后再次评估", cooldown_remaining)
            } else if recovered_event {
                "收到恢复通知，但使用率或安全余量尚未达标，继续保持当前档位".to_string()
            } else if target {
                format!(
                    "压力指数 {}（{}），继续低占用并等待恢复条件",
                    a.score,
                    level_label(a.level)
                )
            } else if a.used <= a.recover {
                format!(
                    "压力指数 {}（{}），继续观察",
                    a.score,
                    level_label(a.level)
                )
            } else {
                format!(
                    "使用率 {}% 位于恢复阈值 {}% 与降档阈值 {}% 之间，保持{}档位",
                    a.used,
                    a.recover,
                    a.low,
                    level_text(target)
                )
            }
        }
    }
}

fn action_detail(a: &PressureAssessment, freed: u64) -> String {
    let mut detail = format!(
        "压力指数 {}（{}）· 使用率 {}% · 降档阈值 {}%",
        a.score,
        level_label(a.level),
        a.used,
        a.low
    );
    if a.commit_pressure {
        detail.push_str(&format!(" · 提交内存 {}%", a.commit_used));
    } else if a.trend_guard {
        detail.push_str(&format!(" · 预计 1 分钟后 {}%", a.forecast_used));
    }
    if freed > 0 {
        detail.push_str(&format!(" · 释放 {}", format_bytes_short(freed)));
    }
    detail
}

fn level_name(low: bool) -> &'static str {
    if low {
        "low"
    } else {
        "normal"
    }
}

fn level_text(low: bool) -> &'static str {
    if low {
        "低占用"
    } else {
        "正常"
    }
}

/// 窗口隐藏：无条件降到低占用，并按释放力度与保护名单释放工作集。
pub fn on_hidden(app: &tauri::AppHandle, settings: &Settings) {
    let now = now_millis();
    let assessment = observe(settings, now);
    let current = LOW_ACTIVE.load(Ordering::SeqCst);
    let changed = !current;
    if changed {
        apply_level(app, true);
    }
    let paused = settings.memory_pause_fullscreen && fullscreen_active();
    if settings.memory_drop_icons && !paused {
        let _ = app.emit("memory-squeeze", ());
    }
    let freed = if settings.memory_trim_working_set && !paused {
        trim_by_scope(settings, "窗口隐藏").freed
    } else {
        0
    };
    let mut summary = if changed {
        "窗口隐藏，切换到低占用".to_string()
    } else {
        "窗口隐藏，维持低占用".to_string()
    };
    if paused {
        summary.push_str("（全屏中，已暂停释放）");
    }
    set_decision(PolicyDecision {
        at: now,
        trigger: "hidden".to_string(),
        summary,
        target_level: "low".to_string(),
        changed,
        blocked_by_cooldown: false,
        cooldown_remaining_sec: 0,
        next_interval_sec: assessment.interval_sec,
    });
    if changed || freed > 0 {
        record("窗口隐藏", freed, true, &action_detail(&assessment, freed));
    }
}

/// 窗口重新显示：先恢复被挂起的 WebView2，再按多因子压力与滞回条件决定档位。
pub fn on_shown(app: &tauri::AppHandle, settings: &Settings) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = crate::set_webview_suspended(&window, false);
    }
    let now = now_millis();
    let assessment = observe(settings, now);
    let current = LOW_ACTIVE.load(Ordering::SeqCst);
    let target = if settings.memory_mode == "manual" {
        settings.memory_level == "low"
    } else if assessment.emergency_low
        || assessment.commit_pressure
        || (assessment.total > 0 && assessment.used >= assessment.low)
        || assessment.trend_guard
    {
        true
    } else if assessment.can_recover {
        false
    } else {
        current
    };
    let changed = target != current;
    if changed {
        apply_level(app, target);
    }
    let summary = if changed {
        format!("窗口显示，按当前压力切换到{}档位", level_text(target))
    } else {
        format!("窗口显示，保持{}档位", level_text(target))
    };
    set_decision(PolicyDecision {
        at: now,
        trigger: "shown".to_string(),
        summary,
        target_level: level_name(target).to_string(),
        changed,
        blocked_by_cooldown: false,
        cooldown_remaining_sec: 0,
        next_interval_sec: assessment.interval_sec,
    });
    if changed {
        record("窗口显示", 0, target, &action_detail(&assessment, 0));
    }
}

/// 手动释放一次工作集，返回实际释放字节数与最新报告。
pub fn trim_now(app: &tauri::AppHandle, settings: &Settings) -> MemoryStatus {
    let _ = app;
    let now = now_millis();
    let assessment = observe(settings, now);
    let outcome = trim_by_scope(settings, "手动释放");
    let detail = action_detail(&assessment, outcome.freed);
    record(
        "手动释放",
        outcome.freed,
        LOW_ACTIVE.load(Ordering::SeqCst),
        &detail,
    );
    // 重新采样一次，让界面上的可用内存与压力指数立即反映释放后的状态。
    let after = observe(settings, now_millis());
    build_status(settings, &after)
}

/// 清理系统待机列表与已修改页面列表（参考 Mem Reduct 的 Native API 方式）。
/// 需要管理员权限；失败时返回可展示的原因。
pub fn purge_system(base: &Path) -> Result<u64, String> {
    if !crate::modules::is_installed(base, "optimize") {
        return Err("系统优化插件尚未安装".to_string());
    }
    #[cfg(windows)]
    {
        let freed = purge_system_windows()?;
        if freed > 0 {
            note_daily_trim(now_millis());
        }
        record(
            "系统缓存清理",
            freed,
            LOW_ACTIVE.load(Ordering::SeqCst),
            &format!("清理待机列表与已修改页面，可用内存增加 {}", format_bytes_short(freed)),
        );
        Ok(freed)
    }
    #[cfg(not(windows))]
    {
        let _ = base;
        Err("系统缓存清理目前只支持 Windows".to_string())
    }
}

/// 空闲自动释放：键鼠 5 分钟无操作，并且压力指数达到 35 以上或使用率不低于 60% 时，
/// 按释放力度与释放范围执行一次；最多每 10 分钟一次。全屏、隐藏时跳过。
pub fn maybe_idle_trim(app: &tauri::AppHandle, settings: &Settings) {
    if !settings.memory_idle_trim || settings.memory_mode == "manual" {
        return;
    }
    // 窗口隐藏时由 on_hidden 统一释放，避免重复执行。
    if window_hidden(app) {
        return;
    }
    if settings.memory_pause_fullscreen && fullscreen_active() {
        return;
    }
    if idle_seconds() * 1000 < IDLE_TRIM_AFTER_MS {
        return;
    }
    let now = now_millis();
    let assessment = observe(settings, now);
    let eligible = assessment.score >= IDLE_TRIM_MIN_PRESSURE
        || assessment.used >= IDLE_TRIM_MIN_USED_PERCENT
        || assessment.commit_pressure
        || assessment.emergency_low;
    if !eligible {
        return;
    }
    let last = LAST_IDLE_TRIM.load(Ordering::SeqCst);
    let cooldown = idle_cooldown_ms(assessment.score, LAST_IDLE_TRIM_FREED.load(Ordering::SeqCst));
    if last > 0 && now.saturating_sub(last) < cooldown {
        return;
    }
    LAST_IDLE_TRIM.store(now, Ordering::SeqCst);
    let outcome = trim_by_scope(settings, "空闲释放");
    LAST_IDLE_TRIM_FREED.store(outcome.freed, Ordering::SeqCst);
    if outcome.freed > 0 {
        let detail = action_detail(&assessment, outcome.freed);
        record(
            "空闲释放",
            outcome.freed,
            LOW_ACTIVE.load(Ordering::SeqCst),
            &detail,
        );
    }
}

/// 定时释放：按设置的间隔执行一次工作集释放，遵循当前释放范围、力度、保护名单与全屏避让。
/// 间隔变更时重置基线，确保开启后等待一个完整周期再首次执行。
pub fn maybe_scheduled_trim(app: &tauri::AppHandle, settings: &Settings) {
    if settings.memory_mode == "manual" || settings.memory_scheduled_trim_min == 0 {
        // 关闭或切到手动模式时重置基线，重新开启后等待完整周期再执行。
        SCHEDULED_INTERVAL_MS.store(0, Ordering::SeqCst);
        return;
    }
    // 窗口隐藏时由 on_hidden 统一释放，避免重复执行。
    if window_hidden(app) {
        return;
    }
    if settings.memory_pause_fullscreen && fullscreen_active() {
        return;
    }
    let now = now_millis();
    let interval_ms = u64::from(settings.memory_scheduled_trim_min) * 60_000;
    let previous = SCHEDULED_INTERVAL_MS.swap(interval_ms, Ordering::SeqCst);
    if previous != interval_ms {
        LAST_SCHEDULED_TRIM.store(now, Ordering::SeqCst);
        return;
    }
    let last = LAST_SCHEDULED_TRIM.load(Ordering::SeqCst);
    if last == 0 {
        LAST_SCHEDULED_TRIM.store(now, Ordering::SeqCst);
        return;
    }
    if now.saturating_sub(last) < interval_ms {
        return;
    }
    LAST_SCHEDULED_TRIM.store(now, Ordering::SeqCst);
    let assessment = observe(settings, now);
    let outcome = trim_by_scope(settings, "定时释放");
    if outcome.freed > 0 {
        let detail = action_detail(&assessment, outcome.freed);
        record(
            "定时释放",
            outcome.freed,
            LOW_ACTIVE.load(Ordering::SeqCst),
            &detail,
        );
    }
}

fn apply_level(app: &tauri::AppHandle, low: bool) {
    if let Some(window) = app.get_webview_window("main") {
        let hidden = !window.is_visible().unwrap_or(false);
        let _ = crate::set_memory_saver(window.clone(), low);
        // 窗口已隐藏时进一步挂起 WebView2，显示时会先恢复再按压力决定档位。
        let _ = crate::set_webview_suspended(&window, low && hidden);
    }
    LOW_ACTIVE.store(low, Ordering::SeqCst);
}

fn record(reason: &str, released: u64, low: bool, detail: &str) {
    let now = now_millis();
    let action = LastAction {
        reason: reason.to_string(),
        detail: detail.to_string(),
        at: now,
        released_bytes: released,
        level: if low { "low".to_string() } else { "normal".to_string() },
    };
    if let Ok(mut history) = HISTORY.lock() {
        history.insert(0, action);
        history.truncate(HISTORY_LIMIT);
    }
    let history_snapshot = HISTORY
        .lock()
        .ok()
        .map(|history| history.clone())
        .unwrap_or_default();
    let stats = if let Ok(mut stats) = STATS.lock() {
        sync_day_entry(&mut stats, now);
        stats.released_bytes = stats.released_bytes.saturating_add(released);
        stats.adjust_count = stats.adjust_count.saturating_add(1);
        stats.today_released_bytes = stats.today_released_bytes.saturating_add(released);
        stats.today_adjust_count = stats.today_adjust_count.saturating_add(1);
        stats.history = history_snapshot;
        sync_day_entry(&mut stats, now);
        Some(stats.clone())
    } else {
        None
    };
    if let Some(stats) = stats {
        LAST_STATS_WRITE.store(now, Ordering::SeqCst);
        write_stats(&stats);
    }
}

/// 将最近一次释放报告同步写入内存统计文件，重启后仍可在页面查看。
fn persist_last_trim(report: &TrimReport) {
    let snapshot = if let Ok(mut stats) = STATS.lock() {
        stats.last_trim = Some(report.clone());
        Some(stats.clone())
    } else {
        None
    };
    if let Some(stats) = snapshot {
        write_stats(&stats);
    }
}

fn store_last_trim(report: TrimReport) {
    if let Ok(mut slot) = LAST_TRIM.lock() {
        *slot = Some(report.clone());
    }
    persist_last_trim(&report);
}

/// 统计落盘；数据只写到应用数据目录，不联网。
fn write_stats(stats: &PersistedStats) {
    let Ok(file) = STATS_FILE.lock() else {
        return;
    };
    if let Some(path) = file.as_ref() {
        if let Ok(data) = serde_json::to_vec_pretty(stats) {
            let _ = fs::write(path, data);
        }
    }
}

fn percent_used_f64(total: u64, avail: u64) -> f64 {
    if total == 0 {
        return 0.0;
    }
    let used = total.saturating_sub(avail);
    ((used as f64) * 100.0 / (total as f64)).clamp(0.0, 100.0)
}

fn percent_used(total: u64, avail: u64) -> u32 {
    if total == 0 {
        return 0;
    }
    let used = total.saturating_sub(avail);
    ((u128::from(used) * 100 / u128::from(total)) as u32).min(100)
}

fn format_bytes_short(bytes: u64) -> String {
    const MB: u64 = 1024 * 1024;
    const GB: u64 = 1024 * MB;
    if bytes >= GB {
        format!("{:.1} GB", bytes as f64 / GB as f64)
    } else if bytes >= MB {
        format!("{} MB", bytes / MB)
    } else if bytes >= 1024 {
        format!("{} KB", bytes / 1024)
    } else {
        format!("{bytes} B")
    }
}

fn window_hidden(app: &tauri::AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|window| window.is_visible().ok())
        .map(|visible| !visible)
        .unwrap_or(false)
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Copy, Default)]
struct MemorySnapshot {
    total: u64,
    avail: u64,
    commit_total: u64,
    commit_avail: u64,
}

#[cfg(windows)]
fn system_memory() -> MemorySnapshot {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    let mut memory = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    if unsafe { GlobalMemoryStatusEx(&mut memory) }.is_err() {
        return MemorySnapshot::default();
    }
    MemorySnapshot {
        total: memory.ullTotalPhys,
        avail: memory.ullAvailPhys,
        commit_total: memory.ullTotalPageFile,
        commit_avail: memory.ullAvailPageFile,
    }
}

#[cfg(not(windows))]
fn system_memory() -> MemorySnapshot {
    MemorySnapshot::default()
}

#[cfg(windows)]
fn self_memory() -> (u64, u64) {
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Threading::GetCurrentProcess;

    let mut counters = PROCESS_MEMORY_COUNTERS {
        cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        ..Default::default()
    };
    let result = unsafe {
        GetProcessMemoryInfo(
            GetCurrentProcess(),
            &mut counters,
            std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        )
    };
    if result.is_err() {
        return (0, 0);
    }
    (
        counters.WorkingSetSize as u64,
        counters.PagefileUsage as u64,
    )
}

#[cfg(not(windows))]
fn self_memory() -> (u64, u64) {
    (0, 0)
}

#[cfg(windows)]
pub fn trim_self() -> u64 {
    use windows::Win32::System::ProcessStatus::EmptyWorkingSet;
    use windows::Win32::System::Threading::GetCurrentProcess;

    let before = self_memory().0;
    let _ = unsafe { EmptyWorkingSet(GetCurrentProcess()) };
    let after = self_memory().0;
    before.saturating_sub(after)
}

#[cfg(windows)]
#[link(name = "ntdll")]
extern "system" {
    fn NtSetSystemInformation(
        system_information_class: u32,
        system_information: *mut std::ffi::c_void,
        system_information_length: u32,
    ) -> i32;
}

/// 参考 Mem Reduct：清除已修改页面列表与待机列表（含低优先级待机页）。
/// 需要管理员权限与 SeProfileSingleProcessPrivilege。
#[cfg(windows)]
fn purge_system_windows() -> Result<u64, String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{BOOL, CloseHandle, HANDLE, LUID};
    use windows::Win32::Security::{
        AdjustTokenPrivileges, LUID_AND_ATTRIBUTES, LookupPrivilegeValueW, SE_PRIVILEGE_ENABLED,
        TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    fn enable_privilege(name: &str) -> bool {
        let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            let mut token = HANDLE::default();
            if OpenProcessToken(
                GetCurrentProcess(),
                TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
                &mut token,
            )
            .is_err()
            {
                return false;
            }
            let mut luid = LUID::default();
            let mut enabled =
                LookupPrivilegeValueW(PCWSTR::null(), PCWSTR(wide.as_ptr()), &mut luid).is_ok();
            if enabled {
                let privileges = TOKEN_PRIVILEGES {
                    PrivilegeCount: 1,
                    Privileges: [LUID_AND_ATTRIBUTES {
                        Luid: luid,
                        Attributes: SE_PRIVILEGE_ENABLED,
                    }],
                };
                enabled = AdjustTokenPrivileges(
                    token,
                    BOOL(0),
                    Some(&privileges),
                    0,
                    None,
                    None,
                )
                .is_ok();
            }
            let _ = CloseHandle(token);
            enabled
        }
    }

    if !enable_privilege("SeProfileSingleProcessPrivilege") {
        return Err("需要管理员权限：请右键以管理员身份运行启点后再清理系统缓存".to_string());
    }

    let before = system_memory().avail;
    let mut applied = false;
    let mut last_status = 0i32;
    // 3 = 已修改页面列表，4 = 待机列表，5 = 低优先级待机列表。
    for command in [3u32, 4u32, 5u32] {
        let mut value = command;
        let status = unsafe {
            NtSetSystemInformation(
                80,
                &mut value as *mut u32 as *mut std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            )
        };
        if status >= 0 {
            applied = true;
        } else {
            last_status = status;
        }
    }
    if !applied {
        return Err(format!(
            "系统未授予内存清理权限（NTSTATUS 0x{:08X}），请以管理员身份运行启点",
            last_status
        ));
    }
    let after = system_memory().avail;
    Ok(after.saturating_sub(before))
}

#[cfg(not(windows))]
pub fn trim_self() -> u64 {
    0
}

fn normalized_key(raw: &str) -> String {
    let lower = raw.trim().to_lowercase();
    lower.strip_suffix(".exe").unwrap_or(&lower).to_string()
}

fn trim_by_scope(settings: &Settings, source: &str) -> TrimOutcome {
    let started = Instant::now();
    let available_before = system_memory().avail;
    let self_freed = trim_self();
    let depth = normalize_depth(&settings.memory_trim_depth).to_string();
    let total = system_memory().total;
    let profile = depth_profile(&depth, total);

    let mut limited_reason: Option<String> = None;
    let mut system_requested = settings.memory_trim_scope == "system";
    if system_requested {
        let battery = settings.memory_power_aware && power_state().0 == "battery";
        let paused = settings.memory_pause_fullscreen && fullscreen_active();
        if battery {
            system_requested = false;
            limited_reason = Some("电池供电，本次只释放启点自身".to_string());
        } else if paused {
            system_requested = false;
            limited_reason = Some("全屏或游戏进行中，本次只释放启点自身".to_string());
        }
    }

    let mut report = if system_requested {
        execute_system_plan(
            settings,
            source,
            &depth,
            &profile,
            self_freed,
            started,
        )
    } else {
        let at = now_millis();
        TrimReport {
            at,
            available_before_bytes: 0,
            available_after_bytes: 0,
            scope: "self".to_string(),
            source: source.to_string(),
            depth: depth.clone(),
            self_bytes: self_freed,
            system_bytes: 0,
            reclaimed_bytes: self_freed,
            expected_bytes: 0,
            scanned_apps: 0,
            eligible_apps: 0,
            skipped_protected: 0,
            skipped_foreground: 0,
            skipped_cooldown: 0,
            skipped_small: 0,
            selected_apps: 0,
            trimmed_apps: 0,
            trimmed_processes: 0,
            failed_processes: 0,
            budget_apps: profile.max_apps,
            target_bytes: profile.target_bytes,
            duration_ms: duration_ms(started.elapsed()),
            limited_reason,
            items: Vec::new(),
        }
    };
    // 枚举进程、评分与写入记录本身也会让启点工作集上涨；收尾再收缩一次自身，
    // 让报告里的 selfBytes / reclaimedBytes 包含这部分回收，常驻占用更低。
    let self_extra = trim_self();
    if self_extra > 0 {
        report.self_bytes = report.self_bytes.saturating_add(self_extra);
        report.reclaimed_bytes = report.reclaimed_bytes.saturating_add(self_extra);
    }
    report.available_before_bytes = available_before;
    report.available_after_bytes = system_memory().avail;
    let freed = report.reclaimed_bytes;
    if freed > 0 || report.trimmed_apps > 0 {
        note_daily_trim(report.at);
    }
    crate::processes::invalidate_cache();
    store_last_trim(report);
    TrimOutcome { freed }
}

fn trim_record_for(key: &str) -> Option<TrimRecord> {
    TRIM_HISTORY
        .lock()
        .ok()
        .and_then(|records| records.iter().find(|(name, _)| name == key).map(|(_, record)| *record))
}

fn update_trim_record(key: &str, now: u64, observed_ratio: Option<f64>) {
    let Ok(mut records) = TRIM_HISTORY.lock() else {
        return;
    };
    if let Some((_, record)) = records.iter_mut().find(|(name, _)| name == key) {
        record.last_at = now;
        if let Some(ratio) = observed_ratio {
            record.yield_ewma = update_yield(record.yield_ewma, ratio);
        }
    } else {
        let yield_ewma = match observed_ratio {
            Some(ratio) => update_yield(DEFAULT_YIELD, ratio),
            None => DEFAULT_YIELD,
        };
        records.push((
            key.to_string(),
            TrimRecord {
                last_at: now,
                yield_ewma,
            },
        ));
    }
}

/// 供自动/手动批量释放与优先级列表共用的候选构建。
/// 系统保护进程、当前进程与前台进程不进入候选；用户保护名单保留在列表中但标记为受保护。
fn build_candidates(settings: &Settings, total: u64) -> (Vec<CandidateBuild>, DepthProfile) {
    let depth = normalize_depth(&settings.memory_trim_depth);
    let profile = depth_profile(depth, total);
    let now = now_millis();
    let skip: Vec<String> = settings
        .memory_skip_apps
        .iter()
        .map(|item| normalized_key(item))
        .filter(|item| !item.is_empty())
        .collect();
    let foreground = foreground_pid();
    let items = crate::processes::list_processes().unwrap_or_default();
    // 前台应用往往由多个同名进程组成（浏览器、Electron 编辑器等），
    // 自动候选必须整组排除，不能只排除持有前台窗口的那一个 PID。
    let foreground_key = items
        .iter()
        .find(|item| item.pid == foreground)
        .map(|item| normalized_key(&item.name))
        .filter(|key| !key.is_empty());

    let mut grouped: HashMap<String, (u64, Vec<u32>)> = HashMap::new();
    for item in items {
        if item.protected || item.pid <= 4 {
            continue;
        }
        let key = normalized_key(&item.name);
        if key.is_empty() || key == "system" || key == "idle" || key == "registry" {
            continue;
        }
        let entry = grouped
            .entry(key)
            .or_insert_with(|| (0u64, Vec::<u32>::new()));
        entry.0 = entry.0.saturating_add(item.memory_bytes);
        if !entry.1.contains(&item.pid) {
            entry.1.push(item.pid);
        }
    }

    let mut candidates: Vec<CandidateBuild> = grouped
        .into_iter()
        .filter(|(_, (working_set, pids))| *working_set > 0 && !pids.is_empty())
        .map(|(key, (working_set, pids))| {
            let protected = skip.iter().any(|item| item == &key);
            let is_foreground = foreground_key.as_deref() == Some(key.as_str())
                || (foreground != 0 && pids.contains(&foreground));
            let record = trim_record_for(&key);
            let cooldown_remaining_ms = record
                .map(|record| {
                    profile
                        .cooldown_ms
                        .saturating_sub(now.saturating_sub(record.last_at))
                })
                .unwrap_or(0);
            let yield_ewma = record.map(|record| record.yield_ewma).unwrap_or(DEFAULT_YIELD);
            let (priority, reclaimable, yield_percent) = score_candidate(
                working_set,
                total,
                yield_ewma,
                cooldown_remaining_ms,
                profile.cooldown_ms,
            );
            let in_cooldown = cooldown_remaining_ms > 0;
            let eligible = !protected
                && !in_cooldown
                && !is_foreground
                && working_set >= profile.min_working_set;
            CandidateBuild {
                key,
                pids,
                working_set,
                reclaimable,
                priority,
                protected,
                foreground: is_foreground,
                in_cooldown,
                cooldown_remaining_sec: ceil_secs(cooldown_remaining_ms),
                selected: false,
                predicted_yield_percent: yield_percent,
                eligible,
            }
        })
        .collect();
    candidates.sort_by(|left, right| {
        right
            .priority
            .cmp(&left.priority)
            .then_with(|| right.reclaimable.cmp(&left.reclaimable))
            .then_with(|| left.key.cmp(&right.key))
    });
    (candidates, profile)
}

struct CandidateBuild {
    key: String,
    pids: Vec<u32>,
    working_set: u64,
    reclaimable: u64,
    priority: u32,
    protected: bool,
    foreground: bool,
    in_cooldown: bool,
    cooldown_remaining_sec: u32,
    selected: bool,
    predicted_yield_percent: u32,
    eligible: bool,
}

fn mark_selected(candidates: &mut [CandidateBuild], profile: &DepthProfile) -> (Vec<usize>, u64) {
    let slots: Vec<PlanSlot> = candidates
        .iter()
        .map(|candidate| PlanSlot {
            eligible: candidate.eligible,
            priority: candidate.priority,
            expected_reclaim: candidate.reclaimable,
        })
        .collect();
    let selected = select_plan(&slots, profile);
    let mut expected = 0u64;
    for index in &selected {
        candidates[*index].selected = true;
        expected = expected.saturating_add(candidates[*index].reclaimable);
    }
    (selected, expected)
}

/// 供前端展示的释放优先级计划：按规模、历史回收率与冷却状态打分后的候选应用。
pub fn candidate_plan(settings: &Settings) -> MemoryCandidatePlan {
    let total = system_memory().total;
    let depth = normalize_depth(&settings.memory_trim_depth).to_string();
    let (mut candidates, profile) = build_candidates(settings, total);
    let (selected, expected) = mark_selected(&mut candidates, &profile);
    let selected_count = selected.len() as u32;
    let out = candidates
        .iter()
        .take(12)
        .map(|candidate| MemoryCandidate {
            key: candidate.key.clone(),
            processes: candidate.pids.len() as u32,
            working_set_bytes: candidate.working_set,
            reclaimable_bytes: candidate.reclaimable,
            priority: candidate.priority,
            protected: candidate.protected,
            foreground: candidate.foreground,
            in_cooldown: candidate.in_cooldown,
            cooldown_remaining_sec: candidate.cooldown_remaining_sec,
            selected: candidate.selected,
            predicted_yield_percent: candidate.predicted_yield_percent,
        })
        .collect();
    MemoryCandidatePlan {
        depth,
        max_apps: profile.max_apps,
        cooldown_sec: ceil_secs(profile.cooldown_ms),
        target_bytes: profile.target_bytes,
        candidates: out,
        selected_count,
        estimated_reclaim_bytes: expected,
    }
}

fn execute_system_plan(
    settings: &Settings,
    source: &str,
    depth: &str,
    profile: &DepthProfile,
    self_bytes: u64,
    started: Instant,
) -> TrimReport {
    let at = now_millis();
    let total = system_memory().total;
    let (mut candidates, _) = build_candidates(settings, total);
    let scanned_apps = candidates.len() as u32;
    let skipped_protected = candidates.iter().filter(|item| item.protected).count() as u32;
    let skipped_foreground = candidates
        .iter()
        .filter(|item| !item.protected && item.foreground)
        .count() as u32;
    let skipped_cooldown = candidates
        .iter()
        .filter(|item| !item.protected && !item.foreground && item.in_cooldown)
        .count() as u32;
    let skipped_small = candidates
        .iter()
        .filter(|item| {
            !item.protected
                && !item.foreground
                && !item.in_cooldown
                && item.working_set < profile.min_working_set
        })
        .count() as u32;
    let eligible_apps = candidates.iter().filter(|item| item.eligible).count() as u32;
    let (selected, expected_bytes) = mark_selected(&mut candidates, profile);
    let selected_apps = selected.len() as u32;

    let mut items = Vec::new();
    let mut system_bytes = 0u64;
    let mut trimmed_apps = 0u32;
    let mut trimmed_processes = 0u32;
    let mut failed_processes = 0u32;

    for index in selected {
        let candidate = &candidates[index];
        let outcome = trim_pids_detail(&candidate.pids);
        let freed = outcome.before.saturating_sub(outcome.after);
        system_bytes = system_bytes.saturating_add(freed);
        trimmed_processes = trimmed_processes.saturating_add(outcome.trimmed);
        failed_processes = failed_processes.saturating_add(outcome.failed);
        if outcome.trimmed > 0 {
            trimmed_apps = trimmed_apps.saturating_add(1);
            let observed = if outcome.before > 0 {
                Some(freed as f64 / outcome.before as f64)
            } else {
                None
            };
            update_trim_record(&candidate.key, at, observed);
        } else {
            // 即使本次全部失败也记一次时间，避免短时间反复尝试同一应用。
            update_trim_record(&candidate.key, at, None);
        }
        if outcome.before > 0 {
            items.push(TrimItem {
                app: candidate.key.clone(),
                processes: outcome.trimmed,
                before_bytes: outcome.before,
                after_bytes: outcome.after,
                freed_bytes: freed,
                priority: candidate.priority,
            });
        }
    }
    // 保持与已排序候选一致的展示顺序，而不是执行顺序带来的偶然顺序。
    items.sort_by(|left, right| right.priority.cmp(&left.priority));

    TrimReport {
        at,
        available_before_bytes: 0,
        available_after_bytes: 0,
        scope: "system".to_string(),
        source: source.to_string(),
        depth: depth.to_string(),
        self_bytes,
        system_bytes,
        reclaimed_bytes: self_bytes.saturating_add(system_bytes),
        expected_bytes,
        scanned_apps,
        eligible_apps,
        skipped_protected,
        skipped_foreground,
        skipped_cooldown,
        skipped_small,
        selected_apps,
        trimmed_apps,
        trimmed_processes,
        failed_processes,
        budget_apps: profile.max_apps,
        target_bytes: profile.target_bytes,
        duration_ms: duration_ms(started.elapsed()),
        limited_reason: None,
        items,
    }
}

/// 手动释放单个应用的工作集（用户在「内存占用最高的应用」里点释放）。
/// 只收缩常驻内存，不结束进程；跳过当前进程与 pid ≤ 4 的系统空闲进程。
/// 手动操作不受自动冷却限制，但结果会写入历史回收率与冷却状态。
pub fn trim_app(settings: &Settings, label: &str, pids: &[u32]) -> MemoryStatus {
    let started = Instant::now();
    let available_before = system_memory().avail;
    let now = now_millis();
    let keys: HashMap<u32, String> = crate::processes::list_processes()
        .unwrap_or_default()
        .into_iter()
        .filter(|item| pids.contains(&item.pid))
        .map(|item| (item.pid, normalized_key(&item.name)))
        .collect();
    let outcome = trim_pids_detail(pids);
    crate::processes::invalidate_cache();
    let freed = outcome.before.saturating_sub(outcome.after);
    if outcome.before > 0 {
        let observed = Some(freed as f64 / outcome.before as f64);
        for key in keys.values() {
            update_trim_record(key, now, observed);
        }
    }
    if outcome.trimmed > 0 {
        note_daily_trim(now);
    }
    let depth = normalize_depth(&settings.memory_trim_depth).to_string();
    let mut report = TrimReport {
        at: now,
        available_before_bytes: 0,
        available_after_bytes: 0,
        scope: "app".to_string(),
        source: "单应用释放".to_string(),
        depth,
        self_bytes: 0,
        system_bytes: freed,
        reclaimed_bytes: freed,
        expected_bytes: 0,
        scanned_apps: 1,
        eligible_apps: 1,
        skipped_protected: 0,
        skipped_foreground: 0,
        skipped_cooldown: 0,
        skipped_small: 0,
        selected_apps: 1,
        trimmed_apps: if outcome.trimmed > 0 { 1 } else { 0 },
        trimmed_processes: outcome.trimmed,
        failed_processes: outcome.failed,
        budget_apps: 1,
        target_bytes: 0,
        duration_ms: duration_ms(started.elapsed()),
        limited_reason: None,
        items: if outcome.before > 0 {
            vec![TrimItem {
                app: label.to_string(),
                processes: outcome.trimmed,
                before_bytes: outcome.before,
                after_bytes: outcome.after,
                freed_bytes: freed,
                priority: 0,
            }]
        } else {
            Vec::new()
        },
    };
    report.available_before_bytes = available_before;
    report.available_after_bytes = system_memory().avail;
    store_last_trim(report);
    let assessment = observe(settings, now);
    let detail = format!(
        "{} · {} 个进程 · 释放 {}",
        if outcome.trimmed > 0 { "已收缩工作集" } else { "未能释放" },
        outcome.trimmed,
        format_bytes_short(freed)
    );
    record(
        &format!("释放 {label}"),
        freed,
        LOW_ACTIVE.load(Ordering::SeqCst),
        &detail,
    );
    build_status(settings, &assessment)
}

/// 手动释放用户勾选的多个应用：只收缩工作集，不结束进程；保护名单内的应用会被跳过。
pub fn trim_selected(settings: &Settings, keys: &[String]) -> MemoryStatus {
    let started = Instant::now();
    let available_before = system_memory().avail;
    let now = now_millis();
    let total = system_memory().total;
    let depth = normalize_depth(&settings.memory_trim_depth).to_string();
    let (mut candidates, profile) = build_candidates(settings, total);
    let wanted: Vec<String> = keys
        .iter()
        .map(|key| normalized_key(key))
        .filter(|key| !key.is_empty())
        .collect();
    let mut items = Vec::new();
    let mut system_bytes = 0u64;
    let mut selected_apps = 0u32;
    let mut skipped_protected = 0u32;
    let mut trimmed_apps = 0u32;
    let mut trimmed_processes = 0u32;
    let mut failed_processes = 0u32;

    for candidate in candidates.iter_mut() {
        if !wanted.iter().any(|key| key == &candidate.key) {
            continue;
        }
        if candidate.protected {
            skipped_protected = skipped_protected.saturating_add(1);
            continue;
        }
        selected_apps = selected_apps.saturating_add(1);
        let outcome = trim_pids_detail(&candidate.pids);
        let freed = outcome.before.saturating_sub(outcome.after);
        system_bytes = system_bytes.saturating_add(freed);
        trimmed_processes = trimmed_processes.saturating_add(outcome.trimmed);
        failed_processes = failed_processes.saturating_add(outcome.failed);
        if outcome.trimmed > 0 {
            trimmed_apps = trimmed_apps.saturating_add(1);
            let observed = if outcome.before > 0 {
                Some(freed as f64 / outcome.before as f64)
            } else {
                None
            };
            update_trim_record(&candidate.key, now, observed);
        } else {
            update_trim_record(&candidate.key, now, None);
        }
        if outcome.before > 0 {
            items.push(TrimItem {
                app: candidate.key.clone(),
                processes: outcome.trimmed,
                before_bytes: outcome.before,
                after_bytes: outcome.after,
                freed_bytes: freed,
                priority: candidate.priority,
            });
        }
    }
    items.sort_by(|left, right| right.priority.cmp(&left.priority));

    let mut report = TrimReport {
        at: now,
        available_before_bytes: 0,
        available_after_bytes: 0,
        scope: "selected".to_string(),
        source: "手动选择".to_string(),
        depth,
        self_bytes: 0,
        system_bytes,
        reclaimed_bytes: system_bytes,
        expected_bytes: 0,
        scanned_apps: candidates.len() as u32,
        eligible_apps: selected_apps,
        skipped_protected,
        skipped_foreground: 0,
        skipped_cooldown: 0,
        skipped_small: 0,
        selected_apps,
        trimmed_apps,
        trimmed_processes,
        failed_processes,
        budget_apps: profile.max_apps,
        target_bytes: profile.target_bytes,
        duration_ms: duration_ms(started.elapsed()),
        limited_reason: None,
        items,
    };
    if system_bytes > 0 || trimmed_apps > 0 {
        note_daily_trim(now);
    }
    crate::processes::invalidate_cache();
    report.available_before_bytes = available_before;
    report.available_after_bytes = system_memory().avail;
    store_last_trim(report);
    let assessment = observe(settings, now);
    let detail = format!(
        "手动选择 {} 个应用 · 收缩 {} 个进程 · 释放 {}",
        selected_apps,
        trimmed_processes,
        format_bytes_short(system_bytes)
    );
    record(
        "释放所选应用",
        system_bytes,
        LOW_ACTIVE.load(Ordering::SeqCst),
        &detail,
    );
    build_status(settings, &assessment)
}

#[cfg(windows)]
fn trim_pids_detail(pids: &[u32]) -> PidTrimOutcome {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::ProcessStatus::{
        EmptyWorkingSet, GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcessId, OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_SET_QUOTA,
    };

    let current = unsafe { GetCurrentProcessId() };
    let mut outcome = PidTrimOutcome {
        before: 0,
        after: 0,
        trimmed: 0,
        failed: 0,
    };
    for pid in pids {
        if *pid <= 4 || *pid == current {
            continue;
        }
        let Ok(handle) = (unsafe {
            OpenProcess(
                PROCESS_QUERY_INFORMATION | PROCESS_SET_QUOTA,
                false,
                *pid,
            )
        }) else {
            outcome.failed = outcome.failed.saturating_add(1);
            continue;
        };
        let mut before = PROCESS_MEMORY_COUNTERS {
            cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            ..Default::default()
        };
        if unsafe {
            GetProcessMemoryInfo(
                handle,
                &mut before,
                std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            )
        }
        .is_err()
        {
            outcome.failed = outcome.failed.saturating_add(1);
            let _ = unsafe { CloseHandle(handle) };
            continue;
        }
        let before_bytes = before.WorkingSetSize as u64;
        outcome.before = outcome.before.saturating_add(before_bytes);
        if unsafe { EmptyWorkingSet(handle) }.is_err() {
            outcome.failed = outcome.failed.saturating_add(1);
            outcome.after = outcome.after.saturating_add(before_bytes);
        } else {
            outcome.trimmed = outcome.trimmed.saturating_add(1);
            let mut after = PROCESS_MEMORY_COUNTERS {
                cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
                ..Default::default()
            };
            let after_bytes = if unsafe {
                GetProcessMemoryInfo(
                    handle,
                    &mut after,
                    std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
                )
            }
            .is_ok()
            {
                (after.WorkingSetSize as u64).min(before_bytes)
            } else {
                before_bytes
            };
            outcome.after = outcome.after.saturating_add(after_bytes);
        }
        let _ = unsafe { CloseHandle(handle) };
    }
    outcome
}

#[cfg(not(windows))]
struct PidTrimOutcome {
    before: u64,
    after: u64,
    trimmed: u32,
    failed: u32,
}

#[cfg(not(windows))]
fn trim_pids_detail(_pids: &[u32]) -> PidTrimOutcome {
    PidTrimOutcome {
        before: 0,
        after: 0,
        trimmed: 0,
        failed: 0,
    }
}

/// 当前前台窗口所属进程；自动候选会排除该进程，手动释放仍可选择整个应用。
#[cfg(windows)]
fn foreground_pid() -> u32 {
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    let mut pid = 0u32;
    unsafe {
        let hwnd = GetForegroundWindow();
        if !hwnd.0.is_null() {
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
        }
    }
    pid
}

#[cfg(not(windows))]
fn foreground_pid() -> u32 {
    0
}

/// 当前电源状态：ac / battery / unknown，以及电池百分比。
pub fn power_state() -> (String, Option<u32>) {
    #[cfg(windows)]
    {
        power_state_windows()
    }
    #[cfg(not(windows))]
    {
        ("unknown".to_string(), None)
    }
}

#[cfg(windows)]
fn power_state_windows() -> (String, Option<u32>) {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

    let mut status = SYSTEM_POWER_STATUS::default();
    if unsafe { GetSystemPowerStatus(&mut status) }.is_err() {
        return ("unknown".to_string(), None);
    }
    let source = match status.ACLineStatus {
        0 => "battery",
        1 => "ac",
        _ => "unknown",
    };
    let percent = if status.BatteryLifePercent <= 100 {
        Some(u32::from(status.BatteryLifePercent))
    } else {
        None
    };
    (source.to_string(), percent)
}

/// 检测前台是否全屏运行（游戏、播放器、演示），避免在其前面释放工作集。
pub fn fullscreen_active() -> bool {
    #[cfg(windows)]
    {
        fullscreen_active_windows()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[cfg(windows)]
fn fullscreen_active_windows() -> bool {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetForegroundWindow, GetWindowRect, IsWindowVisible,
    };

    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.0.is_null() {
        return false;
    }
    if !unsafe { IsWindowVisible(hwnd).as_bool() } {
        return false;
    }
    let mut class = [0u16; 64];
    let length = unsafe { GetClassNameW(hwnd, &mut class) };
    if length > 0 {
        let name = String::from_utf16_lossy(&class[..length as usize]);
        if matches!(name.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd") {
            return false;
        }
    }
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut rect) }.is_err() {
        return false;
    }
    let monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
        return false;
    }
    let screen = info.rcMonitor;
    rect.left <= screen.left + 2
        && rect.top <= screen.top + 2
        && rect.right >= screen.right - 2
        && rect.bottom >= screen.bottom - 2
}

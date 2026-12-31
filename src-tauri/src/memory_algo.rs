//! 内存管理的纯算法内核：压力评分、趋势预测、滞回恢复、自适应采样间隔与释放优先级。
//!
//! 这里不调用任何 Windows API，也不读写全局状态，方便单独做单元测试；
//! 具体的系统采样、进程操作与持久化由 `memory.rs` 负责。

use serde::Serialize;
use std::time::Duration;

/// 趋势预测的时间窗口（秒）。
pub const FORECAST_HORIZON_SEC: u32 = 60;
/// 采样序列只保留最近 5 分钟用于回归。
pub const TREND_WINDOW_MS: u64 = 5 * 60 * 1000;
/// 采样序列最多保留的点数；前端趋势图只读取最近一部分。
pub const MAX_TREND_SAMPLES: usize = 96;
/// 采样最短间隔：避免每次刷新都写一个几乎重复的点。
pub const SAMPLE_INTERVAL_MS: u64 = 5_000;

/// 压力等级分界：充裕 / 平稳 / 偏高 / 紧张。
pub const PRESSURE_BALANCED_MIN: u32 = 25;
pub const PRESSURE_STRAINED_MIN: u32 = 50;
pub const PRESSURE_CRITICAL_MIN: u32 = 75;
/// 恢复时除阈值外还要求压力指数回落到该值以下，避免刚过阈值就来回切换。
pub const RECOVER_SCORE_MAX: u32 = 30;

/// 趋势回归至少要有 3 个点、且拟合优度达到该值才用于提前降档。
pub const TREND_GUARD_MIN_CONFIDENCE: u32 = 35;
/// 趋势回归的时间衰减半衰期：越近期的采样权重越高，旧波动更快淡出。
pub const TREND_HALF_LIFE_SEC: f64 = 120.0;
/// 平滑使用率（EWMA）的时间半衰期；按实际经过时间计算权重，适配不同采样间隔。
pub const EWMA_HALF_LIFE_MS: u64 = 30_000;
pub const TREND_RISING_SLOPE: f64 = 0.6;
pub const TREND_FALLING_SLOPE: f64 = -0.6;

/// 定时检查档位切换的基础冷却；连续切换时按指数退避。
pub const AUTO_COOLDOWN_BASE_MS: u64 = 15_000;
pub const AUTO_COOLDOWN_MAX_MS: u64 = 4 * 60 * 1000;

/// 空闲释放的默认触发条件。
pub const IDLE_TRIM_AFTER_MS: u64 = 5 * 60 * 1000;
pub const IDLE_TRIM_COOLDOWN_MS: u64 = 10 * 60 * 1000;
pub const IDLE_TRIM_MIN_PRESSURE: u32 = 35;
pub const IDLE_TRIM_MIN_USED_PERCENT: u32 = 60;

/// 新应用在尚未观测到真实释放收益前使用的先验回收率。
pub const DEFAULT_YIELD: f64 = 0.45;
const MIN_YIELD: f64 = 0.08;
const MAX_YIELD: f64 = 0.85;

const MB: u64 = 1024 * 1024;
const GB: u64 = 1024 * MB;

/// 压力评分的四项原始分与趋势加分；总和经上限约束后即压力指数。
#[derive(Debug, Clone, Copy, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PressureComponents {
    /// 使用率在「恢复阈值 → 降档阈值」区间内的位置，占 62%。
    pub threshold: u32,
    /// 使用率相对本机降档阈值的绝对比例，占 14%。
    pub absolute: u32,
    /// 可用内存低于安全余量的程度，占 12%。
    pub headroom: u32,
    /// 提交内存接近上限的程度，占 12%。
    pub commit: u32,
    /// 上升趋势带来的提前降档加分，最多 12 分。
    pub trend: u32,
}

#[derive(Debug, Clone, Copy)]
pub struct TrendSample {
    pub at: u64,
    pub used: f64,
}

#[derive(Debug, Clone)]
pub struct TrendEstimate {
    /// 每分钟使用率变化，正数为上升。
    pub slope_per_min: f64,
    /// 线性回归拟合优度（0–100），样本不足时为 0。
    pub confidence: u32,
    /// 参与回归的样本数。
    #[allow(dead_code)]
    pub samples: usize,
    /// 按当前斜率外推 60 秒后的使用率（0–100）。
    #[allow(dead_code)]
    pub forecast_used: f64,
    /// rising / falling / stable。
    pub trend: &'static str,
}

impl TrendEstimate {
    pub fn flat(used: f64) -> Self {
        Self {
            slope_per_min: 0.0,
            confidence: 0,
            samples: 0,
            forecast_used: used.clamp(0.0, 100.0),
            trend: "stable",
        }
    }

    pub fn rising(&self) -> bool {
        self.trend == "rising"
    }
}

#[derive(Debug, Clone, Copy)]
pub struct PressureParams {
    pub total: u64,
    pub avail: u64,
    pub commit_used_percent: f64,
    pub used_percent: f64,
    pub low_percent: u32,
    pub recover_percent: u32,
    pub emergency_low: bool,
    pub emergency_cleared: bool,
    pub commit_pressure: bool,
    pub commit_cleared: bool,
    pub predictive: bool,
}

#[derive(Debug, Clone)]
pub struct PressureResult {
    pub score: u32,
    pub level: &'static str,
    pub components: PressureComponents,
    pub forecast_used: u32,
    pub trend_guard: bool,
    pub can_recover: bool,
    #[allow(dead_code)]
    pub reserve_bytes: u64,
}

/// 低内存安全余量：物理内存的 8%，限制在 1–3 GB。
/// 它高于系统紧急线（5% 或 1 GB），让评分能在真正告急前先给出偏高信号。
pub fn reserve_bytes(total: u64) -> u64 {
    if total == 0 {
        return 0;
    }
    ((total as f64 * 0.08) as u64).clamp(GB, 3 * GB)
}

/// 指数平滑权重：经过 `elapsed_ms` 后旧值保留 `0.5^(elapsed / half_life)`。
/// 0 毫秒返回 0，避免同一时刻重复观察时把平滑值反复向瞬时值靠拢；
/// 对极短 / 极长间隔做上下限约束，保持响应灵敏又不至于一次跳满。
pub fn ewma_alpha(elapsed_ms: u64, half_life_ms: u64) -> f64 {
    if elapsed_ms == 0 || half_life_ms == 0 {
        return 0.0;
    }
    let decay = 0.5_f64.powf(elapsed_ms as f64 / half_life_ms as f64);
    (1.0 - decay).clamp(0.02, 0.9)
}

/// 按时间常数平滑内存使用率；首次没有历史值时直接采用当前读数。
pub fn smooth_used(previous: f64, current: f64, elapsed_ms: u64) -> f64 {
    if previous <= 0.0 {
        return current.clamp(0.0, 100.0);
    }
    let current = current.clamp(0.0, 100.0);
    let alpha = ewma_alpha(elapsed_ms, EWMA_HALF_LIFE_MS);
    previous + alpha * (current - previous)
}

/// 按物理内存总量平滑插值给出降档 / 恢复阈值：
/// 内存越大，系统缓存与页面文件缓冲越充足，阈值可以略高；关键容量点保留固定分值，
/// 之间线性过渡，避免在 16.1 GB / 16.5 GB 之间跳档。
pub fn smart_thresholds(total: u64) -> (u32, u32) {
    const GB: f64 = 1024.0 * 1024.0 * 1024.0;
    const POINTS: &[(f64, f64, f64)] = &[
        (8.0, 80.0, 50.0),
        (12.0, 82.0, 52.0),
        (16.0, 85.0, 55.0),
        (24.0, 87.0, 60.0),
        (32.0, 88.0, 62.0),
        (64.0, 90.0, 65.0),
        (128.0, 90.0, 70.0),
    ];
    let gb = total as f64 / GB;
    if gb <= 0.0 {
        return (85, 60);
    }
    if gb <= POINTS[0].0 {
        return (POINTS[0].1 as u32, POINTS[0].2 as u32);
    }
    let last = POINTS[POINTS.len() - 1];
    if gb >= last.0 {
        return (last.1 as u32, last.2 as u32);
    }
    for pair in POINTS.windows(2) {
        let (x0, low0, rec0) = pair[0];
        let (x1, low1, rec1) = pair[1];
        if gb <= x1 {
            let t = (gb - x0) / (x1 - x0);
            let low = (low0 + (low1 - low0) * t).round() as u32;
            let recover = (rec0 + (rec1 - rec0) * t).round() as u32;
            return (low, recover.min(low.saturating_sub(20)));
        }
    }
    (last.1 as u32, last.2 as u32)
}

/// 电池供电时按电量分级下调阈值：电量越低越积极，最低保留 60% / 20% 安全边界，
/// 且恢复阈值始终与降档阈值保持至少 5 个百分点间隔。
pub fn apply_power_thresholds(
    low: u32,
    recover: u32,
    power_aware: bool,
    on_battery: bool,
    battery_percent: Option<u32>,
) -> (u32, u32) {
    if !power_aware || !on_battery {
        return (low, recover.min(low.saturating_sub(5)));
    }
    let penalty = match battery_percent {
        Some(percent) if percent <= 20 => 8,
        Some(percent) if percent <= 40 => 6,
        _ => 5,
    };
    let low = low.saturating_sub(penalty).max(60);
    let recover = recover.saturating_sub(penalty).max(20);
    (low, recover.min(low.saturating_sub(5)))
}

/// 对最近一段时间的采样做时间加权一元线性回归，得到斜率、拟合优度与 60 秒预测值。
///
/// 权重按 `0.5^(采样年龄 / TREND_HALF_LIFE_SEC)` 指数衰减：近期变化主导预测，
/// 旧尖峰的影响会随时间快速衰减；对严格线性序列仍保持零偏差。
/// 拟合优度再乘以样本量置信因子（3 个点约 40%，6 个点以上达到完整置信度），
/// 避免只有两三个点恰好共线就触发提前降档。
pub fn analyze_trend(samples: &[TrendSample], now: u64, used_now: f64) -> TrendEstimate {
    let cutoff = now.saturating_sub(TREND_WINDOW_MS);
    let points: Vec<(f64, f64, f64)> = samples
        .iter()
        .filter(|sample| sample.at <= now && sample.at >= cutoff)
        .filter_map(|sample| {
            let age_sec = now.saturating_sub(sample.at) as f64 / 1000.0;
            let weight = 0.5_f64.powf(age_sec / TREND_HALF_LIFE_SEC);
            (weight > 0.0).then_some((
                sample.at as f64 / 1000.0,
                sample.used.clamp(0.0, 100.0),
                weight,
            ))
        })
        .collect();

    if points.len() < 2 {
        return TrendEstimate::flat(used_now);
    }
    let span = points[points.len() - 1].0 - points[0].0;
    if span < 10.0 {
        return TrendEstimate::flat(used_now);
    }

    let total_weight: f64 = points.iter().map(|point| point.2).sum();
    if total_weight <= f64::EPSILON {
        return TrendEstimate::flat(used_now);
    }
    let mean_x = points.iter().map(|point| point.0 * point.2).sum::<f64>() / total_weight;
    let mean_y = points.iter().map(|point| point.1 * point.2).sum::<f64>() / total_weight;
    let mut sxx = 0.0;
    let mut sxy = 0.0;
    let mut syy = 0.0;
    for (x, y, weight) in &points {
        let dx = *x - mean_x;
        let dy = *y - mean_y;
        sxx += *weight * dx * dx;
        sxy += *weight * dx * dy;
        syy += *weight * dy * dy;
    }
    if sxx <= f64::EPSILON {
        return TrendEstimate::flat(used_now);
    }
    let slope_per_sec = sxy / sxx;
    // 对外展示与预测统一按分钟计；限制极端斜率，避免一两个尖峰把预测拉飞。
    let slope_per_min = (slope_per_sec * 60.0).clamp(-30.0, 30.0);
    let count_factor = ((points.len() as f64 - 1.0) / 5.0).clamp(0.35, 1.0);
    let confidence = if points.len() >= 3 && syy > 1e-9 {
        let r2 = (sxy * sxy) / (sxx * syy);
        ((r2.clamp(0.0, 1.0) * count_factor * 100.0).round()) as u32
    } else {
        0
    };
    let trend = if slope_per_min > TREND_RISING_SLOPE {
        "rising"
    } else if slope_per_min < TREND_FALLING_SLOPE {
        "falling"
    } else {
        "stable"
    };
    let forecast_used = (used_now + slope_per_min).clamp(0.0, 100.0);
    TrendEstimate {
        slope_per_min,
        confidence,
        samples: points.len(),
        forecast_used,
        trend,
    }
}

fn round1(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

/// 综合物理内存、阈值位置、可用余量、提交内存与趋势，计算 0–100 的压力指数。
///
/// 权重：阈值位置 62% + 绝对使用率 14% + 安全余量 12% + 提交内存 12%，
/// 趋势最多再加 12 分。发生紧急低内存、提交压力或越过降档阈值时设置分数下限，
/// 保证「压力等级」与调节动作始终一致。
pub fn evaluate_pressure(params: PressureParams, trend: &TrendEstimate) -> PressureResult {
    let reserve = reserve_bytes(params.total);
    let used = params.used_percent.clamp(0.0, 100.0);
    let low = params.low_percent as f64;
    let recover = params.recover_percent as f64;
    let span = (low - recover).max(5.0);

    let mut threshold_raw = ((used - recover) / span * 100.0).clamp(0.0, 100.0);
    let mut absolute_raw = if params.low_percent > 0 {
        (used / low * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };
    let mut headroom_raw = if reserve > 0 {
        ((reserve.saturating_sub(params.avail) as f64) / reserve as f64 * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };
    let mut commit_raw = if params.commit_pressure {
        100.0
    } else {
        ((params.commit_used_percent - 55.0) / (92.0 - 55.0) * 100.0).clamp(0.0, 100.0)
    };

    let slope = round1(trend.slope_per_min);
    let forecast_used = (used + slope).clamp(0.0, 100.0);
    let rising_with_confidence = params.predictive
        && trend.slope_per_min > 0.0
        && trend.confidence >= TREND_GUARD_MIN_CONFIDENCE;
    // 趋势分按置信度缩放：刚过门槛的低置信趋势只贡献部分分数，
    // 避免偶发波动和明确上升趋势拿到同样高的提前降档加分。
    let trend_confidence = (trend.confidence.min(100) as f64 / 100.0).clamp(0.0, 1.0);
    let trend_raw = if rising_with_confidence {
        (((forecast_used - used).max(0.0) / span * 12.0).clamp(0.0, 12.0)) * trend_confidence
    } else {
        0.0
    };

    if params.total == 0 {
        threshold_raw = 0.0;
        absolute_raw = 0.0;
        headroom_raw = 0.0;
        commit_raw = 0.0;
    }

    let weighted = 0.62 * threshold_raw
        + 0.14 * absolute_raw
        + 0.12 * headroom_raw
        + 0.12 * commit_raw
        + trend_raw;
    let mut score = weighted.round().clamp(0.0, 100.0) as u32;

    if params.total > 0 {
        if used >= low {
            score = score.max(76);
        }
        if params.commit_pressure {
            score = score.max(82);
        }
        if params.emergency_low {
            score = score.max(90);
        }
    }
    score = score.min(100);

    let level = if score >= PRESSURE_CRITICAL_MIN {
        "critical"
    } else if score >= PRESSURE_STRAINED_MIN {
        "strained"
    } else if score >= PRESSURE_BALANCED_MIN {
        "balanced"
    } else {
        "ample"
    };

    let trend_guard = params.total > 0
        && params.predictive
        && trend.trend == "rising"
        && trend.confidence >= TREND_GUARD_MIN_CONFIDENCE
        && used < low
        && forecast_used >= low
        && used >= recover + span * 0.25;

    let can_recover = params.total == 0
        || (!params.emergency_low
            && params.emergency_cleared
            && params.commit_cleared
            && used <= recover
            && score <= RECOVER_SCORE_MAX);

    PressureResult {
        score,
        level,
        components: PressureComponents {
            threshold: threshold_raw.round() as u32,
            absolute: absolute_raw.round() as u32,
            headroom: headroom_raw.round() as u32,
            commit: commit_raw.round() as u32,
            trend: trend_raw.round() as u32,
        },
        forecast_used: forecast_used.round() as u32,
        trend_guard,
        can_recover,
        reserve_bytes: reserve,
    }
}

/// 自定义模式下的自适应检查间隔。
/// 压力越高、上升越快，检查越密；压力充裕且未上升时放宽到 2–5 分钟。
pub fn adaptive_interval(configured_sec: u32, adaptive: bool, result: &PressureResult, trend: &TrendEstimate) -> u32 {
    let base = configured_sec.clamp(15, 300);
    if !adaptive {
        return base;
    }
    let confident_rising = trend.rising() && trend.confidence >= TREND_GUARD_MIN_CONFIDENCE;
    if result.score >= PRESSURE_CRITICAL_MIN || result.trend_guard {
        15
    } else if result.score >= PRESSURE_STRAINED_MIN {
        30
    } else if result.score >= PRESSURE_BALANCED_MIN {
        if confident_rising {
            30
        } else {
            base.clamp(30, 60)
        }
    } else if confident_rising {
        base.clamp(30, 60)
    } else {
        base.clamp(120, 300)
    }
}

/// 定时切换的冷却时间：连续来回切换时以 15s 为底指数退避，上限 4 分钟。
pub fn auto_cooldown_ms(streak: u32) -> u64 {
    let shift = streak.saturating_sub(1).min(4);
    (AUTO_COOLDOWN_BASE_MS << shift).min(AUTO_COOLDOWN_MAX_MS)
}

#[derive(Debug, Clone, Copy)]
pub struct DepthProfile {
    pub max_apps: u32,
    pub cooldown_ms: u64,
    pub min_working_set: u64,
    pub target_bytes: u64,
}

/// 释放力度档位：控制单次最多处理几个应用、同一应用多快能再次自动释放、
/// 最小工作集门槛与期望回收目标。返回的档位未知时回落到均衡。
pub fn depth_profile(depth: &str, total_bytes: u64) -> DepthProfile {
    let target = |fraction: f64, min: u64, max: u64| -> u64 {
        (((total_bytes.max(GB) as f64) * fraction) as u64).clamp(min, max)
    };
    match depth {
        "gentle" => DepthProfile {
            max_apps: 2,
            cooldown_ms: 15 * 60 * 1000,
            min_working_set: 96 * MB,
            target_bytes: target(0.025, 128 * MB, 768 * MB),
        },
        "deep" => DepthProfile {
            max_apps: 8,
            cooldown_ms: 5 * 60 * 1000,
            min_working_set: 32 * MB,
            target_bytes: target(0.10, 512 * MB, 3 * GB),
        },
        _ => DepthProfile {
            max_apps: 4,
            cooldown_ms: 10 * 60 * 1000,
            min_working_set: 64 * MB,
            target_bytes: target(0.05, 256 * MB, 3 * GB / 2),
        },
    }
}

pub fn normalize_depth(depth: &str) -> &'static str {
    match depth {
        "gentle" => "gentle",
        "deep" => "deep",
        _ => "balanced",
    }
}

/// 单应用释放优先级（0–100）与预计可回收字节。
/// 60% 看占用规模（相对物理内存 5% 的规模做平方根归一），
/// 30% 看该应用的历史回收率，10% 看距上次自动释放的新鲜度。
pub fn score_candidate(
    working_set: u64,
    total_bytes: u64,
    yield_ewma: f64,
    cooldown_remaining_ms: u64,
    cooldown_ms: u64,
) -> (u32, u64, u32) {
    let yield_value = yield_ewma.clamp(0.05, MAX_YIELD);
    let scale = ((total_bytes.max(GB) as f64) * 0.05).clamp((256 * MB) as f64, (2 * GB) as f64);
    let size_norm = ((working_set as f64) / scale).clamp(0.0, 1.0).sqrt();
    let yield_norm = (yield_value / 0.65).clamp(0.0, 1.0);
    let freshness = if cooldown_ms > 0 && cooldown_remaining_ms > 0 {
        let ratio = (cooldown_remaining_ms as f64 / cooldown_ms as f64).clamp(0.0, 1.0);
        0.2 + 0.8 * (1.0 - ratio)
    } else {
        1.0
    };
    let priority = ((0.60 * size_norm + 0.30 * yield_norm + 0.10 * freshness) * 100.0)
        .round()
        .clamp(1.0, 100.0) as u32;
    let reclaimable = (working_set as f64 * yield_value).round() as u64;
    let yield_percent = (yield_value * 100.0).round() as u32;
    (priority, reclaimable, yield_percent)
}

/// 根据实际释放结果更新应用的回收率 EWMA（0.08–0.85）。
pub fn update_yield(previous: f64, observed_ratio: f64) -> f64 {
    let prior = if previous <= 0.0 { DEFAULT_YIELD } else { previous };
    let observed = observed_ratio.clamp(0.0, MAX_YIELD);
    (prior * 0.6 + observed * 0.4).clamp(MIN_YIELD, MAX_YIELD)
}

#[derive(Debug, Clone, Copy, Default)]
pub struct PlanSlot {
    pub eligible: bool,
    pub priority: u32,
    pub expected_reclaim: u64,
}

/// 按优先级选取本次要释放的应用；达到数量上限或预计回收目标后停止。
/// 只要存在合格候选，至少选择一个，避免极小目标导致永远不动作。
pub fn select_plan(slots: &[PlanSlot], profile: &DepthProfile) -> Vec<usize> {
    let mut indices: Vec<usize> = (0..slots.len()).filter(|index| slots[*index].eligible).collect();
    indices.sort_by(|left, right| {
        let a = &slots[*left];
        let b = &slots[*right];
        b.priority
            .cmp(&a.priority)
            .then_with(|| b.expected_reclaim.cmp(&a.expected_reclaim))
            .then_with(|| left.cmp(right))
    });
    let mut selected = Vec::new();
    let mut expected = 0u64;
    for &index in &indices {
        if selected.len() >= profile.max_apps as usize {
            break;
        }
        if !selected.is_empty() && expected >= profile.target_bytes {
            break;
        }
        expected = expected.saturating_add(slots[index].expected_reclaim);
        selected.push(index);
    }
    // 受应用数量上限限制仍未达到目标时，用未选中的更大回收项替换已选中的最小回收项。
    // 只有优先级不明显下降（差值不超过 20）且预计回收确实增加时才替换，
    // 既避免高优先级的小应用占满名额却达不到目标，也不为了凑数牺牲安全性。
    while expected < profile.target_bytes
        && !selected.is_empty()
        && selected.len() >= profile.max_apps as usize
    {
        let Some((selected_pos, &weakest)) = selected
            .iter()
            .enumerate()
            .min_by_key(|(_, index)| (slots[**index].expected_reclaim, slots[**index].priority))
        else {
            break;
        };
        let Some(replacement) = indices
            .iter()
            .copied()
            .filter(|index| !selected.contains(index))
            .max_by_key(|index| (slots[*index].expected_reclaim, slots[*index].priority))
        else {
            break;
        };
        let current = slots[weakest];
        let candidate = slots[replacement];
        if candidate.expected_reclaim <= current.expected_reclaim
            || candidate.priority + 20 < current.priority
        {
            break;
        }
        let next_expected = expected
            .saturating_sub(current.expected_reclaim)
            .saturating_add(candidate.expected_reclaim);
        if next_expected <= expected {
            break;
        }
        selected[selected_pos] = replacement;
        expected = next_expected;
    }
    selected
}

/// 空闲释放的自适应冷却：压力紧张时缩短到 5 分钟，上次几乎没回收时延长到 20 分钟，
/// 回收较少时 15 分钟，正常回收保持默认 10 分钟。
pub fn idle_cooldown_ms(pressure_score: u32, last_freed: u64) -> u64 {
    if pressure_score >= PRESSURE_CRITICAL_MIN {
        5 * 60 * 1000
    } else if last_freed == 0 {
        20 * 60 * 1000
    } else if last_freed < 64 * MB {
        15 * 60 * 1000
    } else {
        IDLE_TRIM_COOLDOWN_MS
    }
}

/// 把毫秒转换成向上取整的秒数，供状态展示冷却剩余时间。
pub fn ceil_secs(ms: u64) -> u32 {
    if ms == 0 {
        0
    } else {
        ((ms + 999) / 1000).min(u32::MAX as u64) as u32
    }
}

/// 把 Duration 转成毫秒，饱和处理避免溢出。
pub fn duration_ms(duration: Duration) -> u64 {
    duration.as_millis().min(u64::MAX as u128) as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_params() -> PressureParams {
        PressureParams {
            total: 16 * GB,
            avail: 7 * GB,
            commit_used_percent: 45.0,
            used_percent: 56.25,
            low_percent: 85,
            recover_percent: 60,
            emergency_low: false,
            emergency_cleared: true,
            commit_pressure: false,
            commit_cleared: true,
            predictive: true,
        }
    }

    #[test]
    fn smart_pressure_levels_follow_thresholds() {
        let trend = TrendEstimate::flat(56.25);
        let calm = evaluate_pressure(base_params(), &trend);
        assert_eq!(calm.level, "ample", "score={}", calm.score);

        let mut params = base_params();
        params.used_percent = 72.5;
        params.avail = 4_500 * MB;
        let mid = evaluate_pressure(params, &TrendEstimate::flat(72.5));
        assert_eq!(mid.level, "balanced", "score={}", mid.score);

        let mut params = base_params();
        params.used_percent = 85.0;
        params.avail = 2_500 * MB;
        let high = evaluate_pressure(params, &TrendEstimate::flat(85.0));
        assert!(high.score >= 75, "score={}", high.score);
        assert_eq!(high.level, "critical");
    }

    #[test]
    fn emergency_and_commit_force_critical() {
        let mut params = base_params();
        params.emergency_low = true;
        params.emergency_cleared = false;
        params.avail = 900 * MB;
        params.used_percent = 94.0;
        let emergency = evaluate_pressure(params, &TrendEstimate::flat(94.0));
        assert!(emergency.score >= 90);
        assert_eq!(emergency.level, "critical");
        assert!(!emergency.can_recover);

        let mut params = base_params();
        params.commit_pressure = true;
        params.commit_cleared = false;
        params.commit_used_percent = 95.0;
        let commit = evaluate_pressure(params, &TrendEstimate::flat(56.25));
        assert!(commit.score >= 82);
        assert_eq!(commit.level, "critical");
    }

    #[test]
    fn recovery_needs_threshold_headroom_and_score() {
        let trend = TrendEstimate::flat(55.0);
        let mut params = base_params();
        params.used_percent = 55.0;
        params.avail = 7 * GB;
        let ok = evaluate_pressure(params, &trend);
        assert!(ok.can_recover);

        let mut params = base_params();
        params.used_percent = 55.0;
        params.avail = 7 * GB;
        params.emergency_cleared = false;
        assert!(!evaluate_pressure(params, &trend).can_recover);

        let mut params = base_params();
        params.used_percent = 70.0;
        params.avail = 4_500 * MB;
        assert!(!evaluate_pressure(params, &TrendEstimate::flat(70.0)).can_recover);
    }

    #[test]
    fn trend_regression_finds_rising_usage_and_forecasts() {
        let samples: Vec<TrendSample> = (0..6)
            .map(|index| TrendSample {
                at: 1_000_000 + index * 10_000,
                used: 60.0 + index as f64 * 1.5,
            })
            .collect();
        let trend = analyze_trend(&samples, 1_050_000, 67.5);
        assert_eq!(trend.trend, "rising");
        assert!((trend.slope_per_min - 9.0).abs() < 0.01);
        assert_eq!(trend.confidence, 100);
        assert!((trend.forecast_used - 76.5).abs() < 0.01);
    }

    #[test]
    fn trend_guard_triggers_early_when_crossing_soon() {
        let samples: Vec<TrendSample> = (0..6)
            .map(|index| TrendSample {
                at: 1_000_000 + index * 10_000,
                used: 72.0 + index as f64 * 1.0,
            })
            .collect();
        let trend = analyze_trend(&samples, 1_050_000, 77.0);
        // 每分钟 +6%，当前 77%，外推 83% 还没到 85%。
        let mut params = base_params();
        params.used_percent = 77.0;
        params.avail = 3_700 * MB;
        let before = evaluate_pressure(params, &trend);
        assert!(!before.trend_guard);

        let trend = analyze_trend(&samples, 1_050_000, 82.0);
        params.used_percent = 82.0;
        params.avail = 2_900 * MB;
        let near = evaluate_pressure(params, &trend);
        assert!(near.trend_guard, "forecast={} score={}", trend.forecast_used, near.score);
        assert!(near.components.trend > 0);

        // 关闭预测后不再提前触发，也不加趋势分。
        params.predictive = false;
        let off = evaluate_pressure(params, &trend);
        assert!(!off.trend_guard);
        assert_eq!(off.components.trend, 0);
    }

    #[test]
    fn trend_guard_requires_confidence_and_floor() {
        let samples = vec![
            TrendSample { at: 1_000_000, used: 40.0 },
            TrendSample { at: 1_005_000, used: 80.0 },
            TrendSample { at: 1_010_000, used: 40.0 },
            TrendSample { at: 1_015_000, used: 80.0 },
            TrendSample { at: 1_020_000, used: 80.0 },
        ];
        let noisy = analyze_trend(&samples, 1_020_000, 80.0);
        let mut params = base_params();
        params.used_percent = 80.0;
        params.avail = 3_200 * MB;
        let low_confidence = evaluate_pressure(params, &noisy);
        assert!(!low_confidence.trend_guard);
    }

    #[test]
    fn adaptive_interval_scales_with_pressure_and_trend() {
        let flat = TrendEstimate::flat(85.0);
        let critical = evaluate_pressure(
            PressureParams {
                used_percent: 85.0,
                avail: 2_400 * MB,
                ..base_params()
            },
            &flat,
        );
        assert_eq!(adaptive_interval(120, true, &critical, &flat), 15);
        assert_eq!(adaptive_interval(120, false, &critical, &flat), 120);

        let calm = evaluate_pressure(base_params(), &flat);
        assert_eq!(adaptive_interval(60, true, &calm, &flat), 120);
        assert_eq!(adaptive_interval(60, false, &calm, &flat), 60);

        let rising = TrendEstimate {
            slope_per_min: 2.0,
            confidence: 80,
            samples: 5,
            forecast_used: 60.0,
            trend: "rising",
        };
        assert_eq!(adaptive_interval(300, true, &calm, &rising), 60);
    }

    #[test]
    fn cooldown_backs_off_exponentially_and_caps() {
        assert_eq!(auto_cooldown_ms(0), 15_000);
        assert_eq!(auto_cooldown_ms(1), 15_000);
        assert_eq!(auto_cooldown_ms(2), 30_000);
        assert_eq!(auto_cooldown_ms(3), 60_000);
        assert_eq!(auto_cooldown_ms(4), 120_000);
        assert_eq!(auto_cooldown_ms(5), 240_000);
        assert_eq!(auto_cooldown_ms(99), 240_000);
    }

    #[test]
    fn reserve_scales_between_one_and_three_gigabytes() {
        assert_eq!(reserve_bytes(8 * GB), GB);
        assert_eq!(reserve_bytes(16 * GB), 16 * GB * 8 / 100);
        assert_eq!(reserve_bytes(64 * GB), 3 * GB);
        assert_eq!(reserve_bytes(0), 0);
    }

    #[test]
    fn candidate_score_rewards_size_yield_and_freshness() {
        let (big, reclaim_big, _) = score_candidate(900 * MB, 16 * GB, 0.5, 0, 600_000);
        let (small, reclaim_small, _) = score_candidate(80 * MB, 16 * GB, 0.5, 0, 600_000);
        assert!(big > small);
        assert!(reclaim_big > reclaim_small);

        let (fresh, _, _) = score_candidate(500 * MB, 16 * GB, 0.5, 0, 600_000);
        let (cooling, _, _) = score_candidate(500 * MB, 16 * GB, 0.5, 500_000, 600_000);
        assert!(fresh > cooling);

        let (_, _, percent) = score_candidate(500 * MB, 16 * GB, 0.45, 0, 600_000);
        assert_eq!(percent, 45);
    }

    #[test]
    fn yield_ewma_moves_toward_observations_and_stays_bounded() {
        let first = update_yield(0.45, 0.8);
        assert!(first > 0.45 && first < 0.8);
        let after_bad = update_yield(first, 0.0);
        assert!(after_bad < first);
        assert!(update_yield(0.8, 10.0) <= MAX_YIELD);
        assert!(update_yield(0.1, 0.0) >= MIN_YIELD);
    }

    #[test]
    fn depth_profile_targets_scale_with_ram() {
        let gentle_16 = depth_profile("gentle", 16 * GB);
        let balanced_16 = depth_profile("balanced", 16 * GB);
        let deep_16 = depth_profile("deep", 16 * GB);
        assert_eq!(gentle_16.max_apps, 2);
        assert_eq!(balanced_16.max_apps, 4);
        assert_eq!(deep_16.max_apps, 8);
        assert!(gentle_16.target_bytes < balanced_16.target_bytes);
        assert!(balanced_16.target_bytes < deep_16.target_bytes);
        assert!(deep_16.cooldown_ms < balanced_16.cooldown_ms);
        assert!(balanced_16.cooldown_ms < gentle_16.cooldown_ms);
        // 未知档位回落到均衡。
        assert_eq!(normalize_depth("weird"), "balanced");
        assert_eq!(normalize_depth("deep"), "deep");
    }

    #[test]
    fn plan_selection_respects_priority_count_budget_and_minimum_one() {
        let profile = DepthProfile {
            max_apps: 2,
            cooldown_ms: 60_000,
            min_working_set: 0,
            target_bytes: 300,
        };
        let slots = vec![
            PlanSlot { eligible: true, priority: 90, expected_reclaim: 200 },
            PlanSlot { eligible: true, priority: 80, expected_reclaim: 200 },
            PlanSlot { eligible: true, priority: 70, expected_reclaim: 500 },
            PlanSlot { eligible: false, priority: 99, expected_reclaim: 999 },
        ];
        let selected = select_plan(&slots, &profile);
        assert_eq!(selected, vec![0, 1], "达到 300 目标后应在第二个后停止");

        let tiny = DepthProfile { max_apps: 4, target_bytes: 1, ..profile };
        let selected = select_plan(&slots, &tiny);
        assert_eq!(selected, vec![0]);

        let none: Vec<PlanSlot> = slots.iter().map(|slot| PlanSlot { eligible: false, ..*slot }).collect();
        assert!(select_plan(&none, &profile).is_empty());
    }
    #[test]
    fn trend_confidence_scales_with_sample_count() {
        let three = vec![
            TrendSample { at: 1_000_000, used: 50.0 },
            TrendSample { at: 1_010_000, used: 52.0 },
            TrendSample { at: 1_020_000, used: 54.0 },
        ];
        let trend = analyze_trend(&three, 1_020_000, 54.0);
        assert!((trend.slope_per_min - 12.0).abs() < 0.01);
        assert_eq!(trend.confidence, 40, "3 个点的置信度应打折");
        assert_eq!(trend.samples, 3);

        let six: Vec<TrendSample> = (0..6)
            .map(|index| TrendSample {
                at: 1_000_000 + index * 4_000,
                used: 50.0 + index as f64,
            })
            .collect();
        let full = analyze_trend(&six, 1_020_000, 55.0);
        assert_eq!(full.confidence, 100);
    }

    #[test]
    fn trend_score_is_weighted_by_confidence() {
        let params = PressureParams {
            used_percent: 70.0,
            avail: 4_600 * MB,
            ..base_params()
        };
        let make = |confidence: u32| TrendEstimate {
            slope_per_min: 10.0,
            confidence,
            samples: 6,
            forecast_used: 80.0,
            trend: "rising",
        };
        let low = evaluate_pressure(params, &make(40));
        let high = evaluate_pressure(params, &make(100));
        assert!(low.components.trend > 0);
        assert!(
            low.components.trend < high.components.trend,
            "低置信趋势应只占部分趋势分：low={} high={}",
            low.components.trend,
            high.components.trend
        );
    }

    #[test]
    fn adaptive_interval_ignores_low_confidence_rising_trend() {
        let calm = evaluate_pressure(base_params(), &TrendEstimate::flat(56.25));
        let noisy = TrendEstimate {
            slope_per_min: 2.0,
            confidence: 20,
            samples: 4,
            forecast_used: 60.0,
            trend: "rising",
        };
        assert_eq!(adaptive_interval(300, true, &calm, &noisy), 300);
        let confident = TrendEstimate {
            confidence: 80,
            ..noisy
        };
        assert_eq!(adaptive_interval(300, true, &calm, &confident), 60);
    }

    #[test]
    fn plan_swaps_in_larger_reclaim_when_budget_would_miss_target() {
        let profile = DepthProfile {
            max_apps: 2,
            cooldown_ms: 60_000,
            min_working_set: 0,
            target_bytes: 300,
        };
        let slots = vec![
            PlanSlot { eligible: true, priority: 90, expected_reclaim: 20 },
            PlanSlot { eligible: true, priority: 80, expected_reclaim: 20 },
            PlanSlot { eligible: true, priority: 70, expected_reclaim: 500 },
        ];
        let selected = select_plan(&slots, &profile);
        assert_eq!(selected, vec![0, 2], "应换入回收更多的应用以接近目标");

        // 回收大但优先级低太多时不替换，保持高优先级安全策略。
        let slots = vec![
            PlanSlot { eligible: true, priority: 95, expected_reclaim: 20 },
            PlanSlot { eligible: true, priority: 90, expected_reclaim: 20 },
            PlanSlot { eligible: true, priority: 30, expected_reclaim: 500 },
        ];
        assert_eq!(select_plan(&slots, &profile), vec![0, 1]);
    }

    #[test]
    fn ewma_follows_elapsed_time_and_half_life() {
        assert_eq!(ewma_alpha(0, 30_000), 0.0);
        assert!((ewma_alpha(30_000, 30_000) - 0.5).abs() < 1e-9);
        assert!(ewma_alpha(1_000, 30_000) < ewma_alpha(60_000, 30_000));
        assert!(ewma_alpha(u64::MAX / 2, 1) <= 0.9);
        assert_eq!(smooth_used(0.0, 73.0, 5_000), 73.0);
        let mid = smooth_used(40.0, 80.0, 30_000);
        assert!((mid - 60.0).abs() < 1e-9);
        let fast = smooth_used(40.0, 80.0, 120_000);
        assert!(fast > mid && fast < 80.0);
    }

    #[test]
    fn smart_thresholds_interpolate_between_key_capacities() {
        assert_eq!(smart_thresholds(8 * GB), (80, 50));
        assert_eq!(smart_thresholds(16 * GB), (85, 55));
        assert_eq!(smart_thresholds(32 * GB), (88, 62));
        assert_eq!(smart_thresholds(128 * GB), (90, 70));
        assert_eq!(smart_thresholds(256 * GB), (90, 70));
        let (low20, rec20) = smart_thresholds(20 * GB);
        assert_eq!(low20, 86);
        assert!(rec20 > 55 && rec20 < 60);
        let mut last = (0, 0);
        for gb in [4u64, 8, 12, 16, 24, 32, 64, 128] {
            let current = smart_thresholds(gb * GB);
            assert!(current.0 >= last.0 && current.1 >= last.1);
            assert!(current.0 >= current.1 + 20);
            last = current;
        }
    }

    #[test]
    fn power_thresholds_scale_with_battery_level() {
        assert_eq!(apply_power_thresholds(85, 60, false, true, Some(10)), (85, 60));
        assert_eq!(apply_power_thresholds(85, 60, true, false, Some(10)), (85, 60));
        assert_eq!(apply_power_thresholds(85, 60, true, true, Some(80)), (80, 55));
        assert_eq!(apply_power_thresholds(85, 60, true, true, Some(35)), (79, 54));
        assert_eq!(apply_power_thresholds(85, 60, true, true, Some(15)), (77, 52));
        // 极低阈值时保持安全下限与间隔。
        assert_eq!(apply_power_thresholds(65, 20, true, true, Some(10)), (60, 20));
    }

    #[test]
    fn idle_cooldown_adapts_to_pressure_and_last_yield() {
        assert_eq!(idle_cooldown_ms(80, 0), 5 * 60 * 1000);
        assert_eq!(idle_cooldown_ms(20, 0), 20 * 60 * 1000);
        assert_eq!(idle_cooldown_ms(20, 32 * MB), 15 * 60 * 1000);
        assert_eq!(idle_cooldown_ms(20, 128 * MB), IDLE_TRIM_COOLDOWN_MS);
    }

}

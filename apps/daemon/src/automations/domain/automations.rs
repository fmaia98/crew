use anyhow::{bail, Context, Result};
use chrono::{Datelike, NaiveDateTime, NaiveTime, TimeZone};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const MAX_RUN_PROMPT: usize = 200_000;

const MAX_RUN_TITLE: usize = 80;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Schedule {
    Interval { every: u32, unit: String },
    Daily { time: String },
    Weekly { day: u8, time: String },
    Manual,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Window {
    pub start: String,
    pub end: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub days: Option<Vec<u8>>,
}

impl Window {
    pub(in crate::automations) fn validate(&self, schedule: &Schedule) -> Result<()> {
        if !matches!(schedule, Schedule::Interval { .. }) {
            bail!("an active window requires an interval schedule");
        }
        if parse_time(&self.start)? == parse_time(&self.end)? {
            bail!("the window start and end must differ");
        }
        if let Some(days) = &self.days {
            if days.is_empty() || days.iter().any(|d| *d > 6) {
                bail!("window days must contain at least one day from 0 (Sunday) to 6 (Saturday)");
            }
            let mut unique = days.clone();
            unique.sort_unstable();
            unique.dedup();
            if unique.len() != days.len() {
                bail!("window days must be unique");
            }
        }
        Ok(())
    }

    fn spans<Tz: TimeZone>(&self, from: u64, tz: &Tz) -> Option<Vec<(NaiveDateTime, NaiveDateTime)>> {
        let today = tz.timestamp_millis_opt(i64::try_from(from).ok()?).single()?.date_naive();
        let start = parse_time(&self.start).ok()?;
        let end = parse_time(&self.end).ok()?;
        let mut spans = Vec::new();
        for offset in -1..=8 {
            let date = today + chrono::Duration::days(offset);
            if self.days.as_ref().is_some_and(|days| !days.contains(&(date.weekday().num_days_from_sunday() as u8))) {
                continue;
            }
            let end_date = if start > end { date.succ_opt()? } else { date };
            spans.push((date.and_time(start), end_date.and_time(end)));
        }
        Some(spans)
    }

    pub(in crate::automations) fn contains<Tz: TimeZone>(&self, now: u64, tz: &Tz) -> bool {
        self.spans(now, tz)
            .is_some_and(|spans| spans.into_iter().any(|(start, end)| local_ms(start, tz).zip(local_ms(end, tz)).is_some_and(|(s, e)| s <= now && now < e)))
    }
}

fn parse_time(time: &str) -> Result<NaiveTime> {
    let bad = || anyhow::anyhow!("`{time}` is not a valid time (HH:MM)");
    let (h, m) = time.split_once(':').ok_or_else(bad)?;
    if h.len() != 2 || m.len() != 2 || !h.bytes().chain(m.bytes()).all(|b| b.is_ascii_digit()) {
        return Err(bad());
    }
    NaiveTime::from_hms_opt(h.parse().map_err(|_| bad())?, m.parse().map_err(|_| bad())?, 0).ok_or_else(bad)
}

impl Schedule {
    pub fn validate(&self) -> Result<()> {
        match self {
            Schedule::Interval { every, unit } => {
                if *every < 1 {
                    bail!("the interval must be at least 1");
                }
                if unit != "minutes" && unit != "hours" {
                    bail!("the interval unit must be minutes or hours");
                }
            }
            Schedule::Daily { time } => {
                parse_time(time)?;
            }
            Schedule::Weekly { day, time } => {
                if *day > 6 {
                    bail!("the day must be 0 (Sunday) to 6 (Saturday)");
                }
                parse_time(time)?;
            }
            Schedule::Manual => {}
        }
        Ok(())
    }
}

pub fn next_after<Tz: TimeZone>(schedule: &Schedule, window: Option<&Window>, from: u64, tz: &Tz) -> Option<u64> {
    if let Some(window) = window {
        window.validate(schedule).ok()?;
        let Schedule::Interval { every, unit } = schedule else {
            return None;
        };
        let minutes = i64::from(*every) * if unit == "hours" { 60 } else { 1 };
        if minutes == 0 {
            return None;
        }
        let mut next = None;
        for (start, end) in window.spans(from, tz)? {
            let (Some(lo), Some(hi)) = (local_ms(start, tz), local_ms(end, tz)) else {
                continue;
            };
            let mut slot = start;
            while slot < end {
                if let Some(ms) = local_ms(slot, tz) {
                    if ms > from && ms >= lo && ms < hi {
                        next = Some(next.map_or(ms, |n: u64| n.min(ms)));
                    }
                }
                if minutes >= (end - slot).num_minutes() {
                    break;
                }
                slot += chrono::Duration::minutes(minutes);
            }
        }
        return next;
    }
    match schedule {
        Schedule::Interval { every, unit } => {
            let step = if unit == "hours" { 3_600_000 } else { 60_000 };
            Some(from + u64::from(*every) * step)
        }
        Schedule::Daily { time } => next_at(from, tz, parse_time(time).ok()?, None),
        Schedule::Weekly { day, time } => next_at(from, tz, parse_time(time).ok()?, Some(*day)),
        Schedule::Manual => None,
    }
}

fn next_at<Tz: TimeZone>(from: u64, tz: &Tz, time: NaiveTime, day: Option<u8>) -> Option<u64> {
    let today = tz.timestamp_millis_opt(i64::try_from(from).ok()?).single()?.date_naive();
    for offset in 0..=8 {
        let date = today + chrono::Days::new(offset);
        if day.is_some_and(|d| date.weekday().num_days_from_sunday() != u32::from(d)) {
            continue;
        }
        if let Some(ms) = local_ms(date.and_time(time), tz) {
            if ms > from {
                return Some(ms);
            }
        }
    }
    None
}

fn local_ms<Tz: TimeZone>(naive: NaiveDateTime, tz: &Tz) -> Option<u64> {
    let local = tz.from_local_datetime(&naive).earliest().or_else(|| tz.from_local_datetime(&(naive + chrono::Duration::hours(1))).earliest())?;
    u64::try_from(local.timestamp_millis()).ok()
}

pub fn usage_reason(usage: &Value, engine: &str, five: Option<f64>, week: Option<f64>, now_secs: u64) -> Option<String> {
    let live = |reset: &Value| reset.as_f64().is_none_or(|r| now_secs as f64 <= r);
    let mut long = "weekly";
    let (name, five_used, week_used) = match engine {
        "codex" => {
            let u = &usage["codex"];
            let windows = [&u["primary"], &u["secondary"]];
            let length = |w: &Value| w["windowDurationMins"].as_u64();
            let is_week = |w: &Value, i: usize| length(w).map_or(i == 1, |m| m >= 7 * 24 * 60);
            let used = |want_week: bool| {
                windows.iter().enumerate().find_map(|(i, w)| {
                    (w.is_object() && is_week(w, i) == want_week).then(|| w["usedPercent"].as_f64().filter(|_| live(&w["resetsAt"]))).flatten()
                })
            };
            ("Codex", used(false), used(true))
        }
        "claude" => {
            let u = &usage["claude"];
            let window = |name: &str, flat: Option<f64>| {
                let w = &u["windows"][name];
                match w["utilization"].as_f64() {
                    Some(f) => live(&w["resetsAt"]).then_some(f),
                    None => flat,
                }
                .map(|f| f * 100.0)
            };
            let five = window("five_hour", u["fiveHour"].as_f64().filter(|_| live(&u["resetsAt"])));
            ("Claude", five, window("seven_day", u["sevenDay"].as_f64()))
        }
        "grok" => {
            let windows = &usage["grok"]["windows"];
            let found = [("week", "weekly"), ("month", "monthly"), ("period", "billing-period")]
                .into_iter()
                .find_map(|(key, word)| windows[key]["utilization"].as_f64().map(|f| (word, f, &windows[key]["resetsAt"])));
            let used = found.and_then(|(word, f, reset)| {
                long = word;
                live(reset).then_some(f * 100.0)
            });
            ("Grok", None, used)
        }
        _ => return None,
    };
    if let (Some(used), Some(max)) = (five_used, five) {
        if used > max {
            return Some(format!("{name} 5-hour usage {used:.0}% is above {max:.0}%"));
        }
    }
    if let (Some(used), Some(max)) = (week_used, week) {
        if used > max {
            return Some(format!("{name} {long} usage {used:.0}% is above {max:.0}%"));
        }
    }
    None
}

#[derive(Default)]
pub struct RunOverride {
    pub(in crate::automations) prompt: Option<String>,
    pub(in crate::automations) title: Option<String>,
}

impl RunOverride {
    pub(in crate::automations) fn from_msg(msg: &Value) -> Result<Self> {
        let prompt = match msg.get("prompt").filter(|v| !v.is_null()) {
            None => None,
            Some(v) => {
                let p = v.as_str().context("`prompt` is not text")?.trim();
                if p.is_empty() {
                    bail!("the prompt is empty");
                }
                if p.len() > MAX_RUN_PROMPT {
                    bail!("the prompt is too long ({} KB at most)", MAX_RUN_PROMPT / 1000);
                }
                Some(p.to_string())
            }
        };
        let title = match msg.get("title").filter(|v| !v.is_null()) {
            None => None,
            Some(v) => {
                let t = v.as_str().context("`title` is not text")?.trim();
                if t.contains(['\n', '\r']) {
                    bail!("the title must be one line");
                }
                if t.chars().count() > MAX_RUN_TITLE {
                    bail!("the title is too long ({MAX_RUN_TITLE} characters at most)");
                }
                (!t.is_empty()).then(|| t.to_string())
            }
        };
        Ok(RunOverride { prompt, title })
    }
}

#[cfg(test)]
mod tests {
    use chrono::{FixedOffset, Local, Utc};
    use serde_json::json;

    use super::*;

    fn at(tz: &impl TimeZone, y: i32, mo: u32, d: u32, h: u32, mi: u32) -> u64 {
        tz.with_ymd_and_hms(y, mo, d, h, mi, 0).unwrap().timestamp_millis() as u64
    }

    fn daily(t: &str) -> Schedule {
        Schedule::Daily { time: t.into() }
    }

    #[test]
    fn intervals_count_from_the_given_moment() {
        let s = Schedule::Interval { every: 90, unit: "minutes".into() };
        assert_eq!(next_after(&s, None, 1_000, &Utc), Some(1_000 + 90 * 60_000));
        let s = Schedule::Interval { every: 2, unit: "hours".into() };
        assert_eq!(next_after(&s, None, 0, &Utc), Some(2 * 3_600_000));
    }

    #[test]
    fn daily_is_the_next_time_strictly_after_now() {
        let utc = Utc;
        assert_eq!(next_after(&daily("09:30"), None, at(&utc, 2026, 11, 16, 8, 0), &utc), Some(at(&utc, 2026, 11, 16, 9, 30)));
        assert_eq!(next_after(&daily("09:30"), None, at(&utc, 2026, 11, 16, 9, 30), &utc), Some(at(&utc, 2026, 11, 17, 9, 30)));
        assert_eq!(next_after(&daily("09:30"), None, at(&utc, 2026, 11, 16, 23, 59), &utc), Some(at(&utc, 2026, 11, 17, 9, 30)));
        assert_eq!(next_after(&daily("00:00"), None, at(&utc, 2026, 12, 31, 12, 0), &utc), Some(at(&utc, 2027, 1, 1, 0, 0)));
    }

    #[test]
    fn the_time_zone_decides_what_9_30_means() {
        let tz = FixedOffset::west_opt(3 * 3600).unwrap();
        let from = at(&Utc, 2026, 11, 16, 11, 0);
        assert_eq!(next_after(&daily("09:30"), None, from, &tz), Some(at(&Utc, 2026, 11, 16, 12, 30)));
        let after = at(&Utc, 2026, 11, 16, 13, 0);
        assert_eq!(next_after(&daily("09:30"), None, after, &tz), Some(at(&Utc, 2026, 11, 17, 12, 30)));
        let east = FixedOffset::east_opt(9 * 3600).unwrap();
        let from = at(&Utc, 2026, 11, 16, 20, 0);
        assert_eq!(next_after(&daily("09:30"), None, from, &east), Some(at(&east, 2026, 11, 17, 9, 30)));
    }

    #[test]
    fn weekly_waits_for_its_day() {
        let utc = Utc;
        let monday = |d| Schedule::Weekly { day: d, time: "08:00".into() };
        let from = at(&utc, 2026, 11, 16, 9, 0);
        assert_eq!(next_after(&monday(1), None, from, &utc), Some(at(&utc, 2026, 11, 23, 8, 0)), "this Monday's slot is past");
        assert_eq!(next_after(&monday(1), None, at(&utc, 2026, 11, 16, 7, 0), &utc), Some(at(&utc, 2026, 11, 16, 8, 0)));
        assert_eq!(next_after(&monday(0), None, from, &utc), Some(at(&utc, 2026, 11, 22, 8, 0)), "Sunday");
        assert_eq!(next_after(&monday(6), None, from, &utc), Some(at(&utc, 2026, 11, 21, 8, 0)), "Saturday");
    }

    #[test]
    fn schedules_are_validated() {
        assert!(Schedule::Interval { every: 0, unit: "minutes".into() }.validate().is_err());
        assert!(Schedule::Interval { every: 5, unit: "days".into() }.validate().is_err());
        assert!(daily("25:00").validate().is_err());
        assert!(daily("9:30").validate().is_err());
        assert!(daily("09:60").validate().is_err());
        assert!(Schedule::Weekly { day: 7, time: "09:00".into() }.validate().is_err());
        assert!(daily("23:59").validate().is_ok());
        assert!(Schedule::Manual.validate().is_ok());
    }

    #[test]
    fn a_manual_schedule_has_no_next_run() {
        assert_eq!(next_after(&Schedule::Manual, None, 1_000, &Utc), None);
        let s: Schedule = serde_json::from_value(json!({ "kind": "manual" })).unwrap();
        assert_eq!(s, Schedule::Manual);
        assert_eq!(serde_json::to_value(&s).unwrap(), json!({ "kind": "manual" }));
    }

    fn window(start: &str, end: &str, days: Option<Vec<u8>>) -> Window {
        Window { start: start.into(), end: end.into(), days }
    }

    #[test]
    fn windows_align_slots_inside_and_outside_and_exclude_the_end() {
        let hourly = Schedule::Interval { every: 1, unit: "hours".into() };
        let night = window("21:00", "09:00", None);
        let next = |d, h, m| next_after(&hourly, Some(&night), at(&Utc, 2026, 11, d, h, m), &Utc);
        assert_eq!(next(16, 14, 0), Some(at(&Utc, 2026, 11, 16, 21, 0)));
        assert_eq!(next(16, 23, 10), Some(at(&Utc, 2026, 11, 17, 0, 0)));
        assert_eq!(next(16, 20, 59), Some(at(&Utc, 2026, 11, 16, 21, 0)));
        assert_eq!(next(16, 21, 0), Some(at(&Utc, 2026, 11, 16, 22, 0)));
        assert_eq!(next(17, 7, 59), Some(at(&Utc, 2026, 11, 17, 8, 0)));
        assert_eq!(next(17, 8, 0), Some(at(&Utc, 2026, 11, 17, 21, 0)));
        assert_eq!(next(17, 9, 0), Some(at(&Utc, 2026, 11, 17, 21, 0)));
        let huge = Schedule::Interval { every: u32::MAX, unit: "hours".into() };
        assert_eq!(next_after(&huge, Some(&night), at(&Utc, 2026, 11, 16, 22, 0), &Utc), Some(at(&Utc, 2026, 11, 17, 21, 0)));
        let day = window("09:00", "17:00", None);
        assert_eq!(next_after(&hourly, Some(&day), at(&Utc, 2026, 11, 16, 8, 0), &Utc), Some(at(&Utc, 2026, 11, 16, 9, 0)));
        assert_eq!(next_after(&hourly, Some(&day), at(&Utc, 2026, 11, 16, 10, 10), &Utc), Some(at(&Utc, 2026, 11, 16, 11, 0)));
        assert_eq!(next_after(&hourly, Some(&day), at(&Utc, 2026, 11, 16, 16, 0), &Utc), Some(at(&Utc, 2026, 11, 17, 9, 0)));
    }

    #[test]
    fn friday_owns_its_saturday_morning_and_ninety_minutes_stay_aligned() {
        let night = window("21:00", "09:00", Some(vec![5]));
        let s = Schedule::Interval { every: 90, unit: "minutes".into() };
        let mut from = at(&Utc, 2026, 11, 20, 14, 0);
        for (d, h, m) in [(20, 21, 0), (20, 22, 30), (21, 0, 0), (21, 1, 30), (21, 3, 0), (21, 4, 30), (21, 6, 0), (21, 7, 30), (27, 21, 0)] {
            let next = next_after(&s, Some(&night), from, &Utc).unwrap();
            assert_eq!(next, at(&Utc, 2026, 11, d, h, m));
            from = next;
        }
        assert!(night.contains(at(&Utc, 2026, 11, 21, 8, 59), &Utc));
        assert!(!night.contains(at(&Utc, 2026, 11, 21, 9, 0), &Utc));
        assert!(!night.contains(at(&Utc, 2026, 11, 22, 1, 0), &Utc));
    }

    #[test]
    fn window_dst_uses_local_gap_and_fold_policy() {
        const CHILD: &str = "YARD_WINDOW_DST_CHILD";
        if std::env::var_os(CHILD).is_none() {
            let status = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "automations::tests::window_dst_uses_local_gap_and_fold_policy"])
                .env("TZ", "America/New_York")
                .env(CHILD, "1")
                .status()
                .unwrap();
            assert!(status.success());
            return;
        }
        let s = Schedule::Interval { every: 1, unit: "hours".into() };
        let night = window("21:00", "09:00", None);
        let spring = at(&Utc, 2026, 3, 8, 6, 0);
        assert_eq!(next_after(&s, Some(&night), spring, &Local), Some(at(&Utc, 2026, 3, 8, 7, 0)));
        let before_fold = at(&Utc, 2026, 11, 1, 4, 0);
        let fold_slot = next_after(&daily("01:00"), None, before_fold, &Local).unwrap();
        assert_eq!(next_after(&s, Some(&night), before_fold, &Local), Some(fold_slot));
        assert_eq!(next_after(&s, Some(&night), fold_slot, &Local), Some(at(&Utc, 2026, 11, 1, 7, 0)));
        let gap_start = window("02:30", "05:00", None);
        assert_eq!(next_after(&s, Some(&gap_start), at(&Utc, 2026, 3, 8, 6, 0), &Local), Some(at(&Utc, 2026, 3, 8, 7, 30)));
    }

    #[test]
    fn usage_limits_read_each_engines_figures() {
        let usage = json!({
            "codex": { "primary": { "usedPercent": 62, "resetsAt": 2000 }, "secondary": { "usedPercent": 40, "resetsAt": 9000 } },
            "claude": { "fiveHour": 0.71, "sevenDay": 0.2, "resetsAt": 2000 },
        });
        assert!(usage_reason(&usage, "codex", Some(60.0), None, 1000).unwrap().contains("5-hour usage 62%"));
        assert!(usage_reason(&usage, "codex", Some(70.0), Some(30.0), 1000).unwrap().contains("weekly usage 40%"));
        assert_eq!(usage_reason(&usage, "codex", Some(70.0), Some(50.0), 1000), None);
        assert_eq!(usage_reason(&usage, "codex", None, None, 1000), None, "no limit, no skip");
        assert!(usage_reason(&usage, "claude", Some(70.0), None, 1000).unwrap().contains("Claude 5-hour usage 71%"));
        assert_eq!(usage_reason(&usage, "claude", Some(70.0), None, 3000), None);
        assert_eq!(usage_reason(&usage, "codex", Some(60.0), None, 3000), None);
        assert_eq!(usage_reason(&json!({}), "codex", Some(1.0), Some(1.0), 1000), None, "unknown usage does not skip");
    }

    #[test]
    fn claude_limits_read_the_sidecars_windows() {
        let usage = json!({
            "claude": { "status": "allowed", "windows": {
                "five_hour": { "utilization": 0.47, "resetsAt": 2000 },
                "seven_day": { "utilization": 0.81, "resetsAt": 9000 },
            } },
        });
        assert!(usage_reason(&usage, "claude", Some(10.0), None, 1000).unwrap().contains("Claude 5-hour usage 47%"));
        assert!(usage_reason(&usage, "claude", Some(50.0), Some(80.0), 1000).unwrap().contains("Claude weekly usage 81%"));
        assert_eq!(usage_reason(&usage, "claude", Some(50.0), Some(90.0), 1000), None);
        assert_eq!(usage_reason(&usage, "claude", Some(10.0), None, 3000), None);
        assert_eq!(usage_reason(&usage, "claude", None, Some(80.0), 9500), None);
        assert!(usage_reason(&usage, "claude", None, Some(80.0), 3000).is_some(), "the week has not reset yet");
    }

    #[test]
    fn grok_limits_read_its_credit_allowance() {
        let usage = json!({
            "claude": { "windows": { "five_hour": { "utilization": 0.9, "resetsAt": 9000 }, "seven_day": { "utilization": 0.9, "resetsAt": 9000 } } },
            "grok": { "windows": { "week": { "utilization": 0.23, "resetsAt": 5000, "label": "Week" } } },
        });
        assert_eq!(usage_reason(&usage, "grok", Some(50.0), Some(50.0), 1000), None);
        assert_eq!(usage_reason(&usage, "grok", None, Some(20.0), 1000).as_deref(), Some("Grok weekly usage 23% is above 20%"));
        assert_eq!(usage_reason(&usage, "grok", Some(1.0), None, 1000), None);
        assert_eq!(usage_reason(&usage, "grok", None, Some(20.0), 6000), None);
        let fraction = json!({ "grok": { "windows": { "week": { "utilization": 0.23, "resetsAt": 5000.08, "label": "Week" } } } });
        assert!(usage_reason(&fraction, "grok", None, Some(20.0), 5000).is_some());
        assert_eq!(usage_reason(&fraction, "grok", None, Some(20.0), 5001), None);
        let monthly = json!({ "grok": { "windows": { "month": { "utilization": 0.6, "resetsAt": 5000, "label": "Month" } } } });
        assert_eq!(usage_reason(&monthly, "grok", None, Some(50.0), 1000).as_deref(), Some("Grok monthly usage 60% is above 50%"));
        let period = json!({ "grok": { "windows": { "period": { "utilization": 0.6, "resetsAt": null, "label": "Billing period" } } } });
        assert_eq!(usage_reason(&period, "grok", None, Some(50.0), 1000).as_deref(), Some("Grok billing-period usage 60% is above 50%"));
        assert_eq!(usage_reason(&json!({}), "grok", Some(1.0), Some(1.0), 1000), None, "unknown usage does not skip");
    }

    #[test]
    fn engines_without_limits_never_skip_on_usage() {
        let usage = json!({
            "claude": { "windows": { "five_hour": { "utilization": 0.9, "resetsAt": 9000 }, "seven_day": { "utilization": 0.9, "resetsAt": 9000 } } },
            "codex": { "primary": { "usedPercent": 90, "resetsAt": 9000 }, "secondary": { "usedPercent": 90, "resetsAt": 9000 } },
        });
        for engine in ["opencode", "gemini", "antigravity"] {
            assert_eq!(usage_reason(&usage, engine, Some(1.0), Some(1.0), 1000), None, "{engine}");
        }
    }

    #[test]
    fn a_codex_window_counts_by_its_length() {
        let usage = json!({ "codex": { "primary": { "usedPercent": 52, "windowDurationMins": 10080, "resetsAt": 9000 }, "secondary": null } });
        assert_eq!(usage_reason(&usage, "codex", Some(10.0), None, 1000), None);
        assert_eq!(usage_reason(&usage, "codex", None, Some(50.0), 1000).as_deref(), Some("Codex weekly usage 52% is above 50%"));
        let both = json!({ "codex": {
            "primary": { "usedPercent": 30, "windowDurationMins": 300, "resetsAt": 9000 },
            "secondary": { "usedPercent": 70, "windowDurationMins": 10080, "resetsAt": 9000 },
        } });
        assert_eq!(usage_reason(&both, "codex", Some(20.0), None, 1000).as_deref(), Some("Codex 5-hour usage 30% is above 20%"));
        assert_eq!(usage_reason(&both, "codex", Some(40.0), Some(60.0), 1000).as_deref(), Some("Codex weekly usage 70% is above 60%"));
    }
}

use std::path::PathBuf;
use std::sync::Mutex;

use chrono::TimeZone;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::automations::domain::automations::{next_after, Schedule, Window};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastRun {
    pub at: u64,
    pub outcome: String,
    pub session_id: Option<String>,
    pub reason: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Automation {
    pub id: String,
    pub name: String,
    pub prompt: String,
    pub cwd: String,
    pub engine: String,
    pub model: String,
    pub effort: String,
    #[serde(default = "default_permission")]
    pub permission: String,
    #[serde(default)]
    pub base: String,
    pub schedule: Schedule,
    #[serde(default)]
    pub window: Option<Window>,
    #[serde(default = "yes")]
    pub skip_while_running: bool,
    #[serde(default)]
    pub max_five_hour: Option<f64>,
    #[serde(default)]
    pub max_week: Option<f64>,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub next_run: Option<u64>,
    #[serde(default)]
    pub last_run: Option<LastRun>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp: Option<Vec<String>>,
}

fn yes() -> bool {
    true
}

fn default_permission() -> String {
    "ask".to_string()
}

pub struct Automations {
    file: PathBuf,
    pub(in crate::automations) list: Mutex<Vec<Automation>>,
}

impl Automations {
    pub fn load(dir: PathBuf) -> Self {
        let file = dir.join("automations.json");
        let list = match std::fs::read_to_string(&file) {
            Ok(text) => serde_json::from_str(&text).unwrap_or_else(|e| {
                eprintln!("yardd: {} is unreadable ({e}); starting with no automations", file.display());
                let _ = std::fs::rename(&file, file.with_extension("json.bad"));
                Vec::new()
            }),
            Err(_) => Vec::new(),
        };
        Automations { file, list: Mutex::new(list) }
    }

    pub fn list(&self) -> Value {
        json!(*self.list.lock().unwrap())
    }

    pub fn get(&self, id: &str) -> Option<Automation> {
        self.list.lock().unwrap().iter().find(|a| a.id == id).cloned()
    }

    pub(in crate::automations) fn persist(&self, list: &[Automation]) {
        let tmp = self.file.with_extension("json.tmp");
        let write = || -> std::io::Result<()> {
            if let Some(dir) = self.file.parent() {
                std::fs::create_dir_all(dir)?;
            }
            std::fs::write(&tmp, serde_json::to_vec_pretty(list)?)?;
            std::fs::rename(&tmp, &self.file)
        };
        if let Err(e) = write() {
            eprintln!("yardd: cannot save {}: {e}", self.file.display());
        }
    }

    pub(in crate::automations) fn update<R>(&self, id: &str, f: impl FnOnce(&mut Automation) -> R) -> Option<R> {
        let mut list = self.list.lock().unwrap();
        let out = f(list.iter_mut().find(|a| a.id == id)?);
        self.persist(&list);
        Some(out)
    }

    pub(in crate::automations) fn take_due<Tz: TimeZone>(&self, now: u64, tz: &Tz) -> (Vec<String>, bool) {
        let mut list = self.list.lock().unwrap();
        let mut due = Vec::new();
        let mut changed = false;
        for a in list.iter_mut() {
            if a.enabled && a.next_run.is_some_and(|n| n <= now) {
                a.next_run = next_after(&a.schedule, a.window.as_ref(), now, tz);
                changed = true;
                if a.window.as_ref().is_none_or(|w| w.contains(now, tz)) {
                    due.push(a.id.clone());
                }
            }
        }
        if changed {
            self.persist(&list);
        }
        (due, changed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use chrono::Utc;

    use crate::platform::clock::now_ms;

    fn at(tz: &impl TimeZone, y: i32, mo: u32, d: u32, h: u32, mi: u32) -> u64 {
        tz.with_ymd_and_hms(y, mo, d, h, mi, 0).unwrap().timestamp_millis() as u64
    }

    fn daily(t: &str) -> Schedule {
        Schedule::Daily { time: t.into() }
    }

    fn sample(next_run: Option<u64>, every: u32) -> Automation {
        Automation {
            id: "a1".into(),
            name: "n".into(),
            prompt: "p".into(),
            cwd: "/".into(),
            engine: "codex".into(),
            model: "m".into(),
            effort: "low".into(),
            permission: "ask".into(),
            base: String::new(),
            schedule: Schedule::Interval { every, unit: "minutes".into() },
            window: None,
            skip_while_running: true,
            max_five_hour: None,
            max_week: None,
            enabled: true,
            created_at: 0,
            next_run,
            last_run: None,
            mcp: None,
        }
    }

    #[test]
    fn a_backlog_fires_once_and_moves_past_now() {
        let dir = std::env::temp_dir().join(format!("yardd-auto-unit-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Automations::load(dir.clone());
        let now = now_ms();
        *store.list.lock().unwrap() = vec![sample(Some(now - 10 * 60 * 60_000), 60), {
            let mut off = sample(Some(now - 1000), 1);
            off.id = "off".into();
            off.enabled = false;
            off
        }];
        assert_eq!(store.take_due(now, &Utc).0, ["a1"], "once, and not the disabled one");
        let next = store.get("a1").unwrap().next_run.unwrap();
        assert!(next > now && next <= now + 60 * 60_000 + 1000, "{next}");
        assert!(store.take_due(now + 1000, &Utc).0.is_empty(), "not again on the next tick");
        assert_eq!(Automations::load(dir.clone()).get("a1").unwrap().next_run, Some(next));
        std::fs::remove_dir_all(dir).ok();
    }

    fn window(start: &str, end: &str, days: Option<Vec<u8>>) -> Window {
        Window { start: start.into(), end: end.into(), days }
    }

    #[test]
    fn windows_validate_times_days_and_schedule() {
        let s = Schedule::Interval { every: 1, unit: "hours".into() };
        for w in [
            window("9:00", "17:00", None),
            window("09:60", "17:00", None),
            window("25:00", "17:00", None),
            window("+1:00", "17:00", None),
            window("09:00", "09:00", None),
            window("09:00", "17:00", Some(vec![7])),
            window("09:00", "17:00", Some(vec![1, 1])),
            window("09:00", "17:00", Some(vec![])),
        ] {
            assert!(w.validate(&s).is_err(), "{w:?}");
        }
        let w = window("21:00", "09:00", Some(vec![0, 6]));
        assert!(w.validate(&s).is_ok());
        for s in [daily("09:00"), Schedule::Weekly { day: 1, time: "09:00".into() }, Schedule::Manual] {
            assert!(w.validate(&s).unwrap_err().to_string().contains("interval"));
        }
        let mut legacy = serde_json::to_value(sample(None, 60)).unwrap();
        legacy.as_object_mut().unwrap().remove("window");
        assert!(serde_json::from_value::<Automation>(legacy).unwrap().window.is_none());
    }

    #[test]
    fn missed_window_runs_fire_once_inside_but_only_reschedule_outside() {
        let dir = std::env::temp_dir().join(format!("yardd-window-unit-{}", std::process::id()));
        let store = Automations::load(dir.clone());
        let mut a = sample(Some(at(&Utc, 2026, 11, 16, 21, 0)), 60);
        a.window = Some(window("21:00", "09:00", None));
        *store.list.lock().unwrap() = vec![a.clone()];
        let now = at(&Utc, 2026, 11, 17, 1, 10);
        assert_eq!(store.take_due(now, &Utc), (vec!["a1".into()], true));
        assert_eq!(store.get("a1").unwrap().next_run, Some(at(&Utc, 2026, 11, 17, 2, 0)));
        assert_eq!(store.take_due(now + 1000, &Utc), (vec![], false));
        *store.list.lock().unwrap() = vec![a];
        let now = at(&Utc, 2026, 11, 17, 14, 0);
        assert_eq!(store.take_due(now, &Utc), (vec![], true));
        let expected = Some(at(&Utc, 2026, 11, 17, 21, 0));
        assert_eq!(store.get("a1").unwrap().next_run, expected);
        assert_eq!(Automations::load(dir.clone()).get("a1").unwrap().next_run, expected);
        std::fs::remove_dir_all(dir).ok();
    }
}

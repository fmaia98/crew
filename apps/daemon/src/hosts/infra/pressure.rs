use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::hosts::domain::pressure::{prune, Episode};
use crate::platform::clock::now_ms;

#[derive(Clone, Copy, Deserialize)]
pub struct Use {
    #[serde(default)]
    pub cpu: f32,
    #[serde(default)]
    pub mem: u64,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Injected {
    pub cpu: Option<f32>,
    pub load: Option<f64>,
    pub mem_free: Option<u64>,
    pub swap_used: Option<u64>,
    pub swap_total: Option<u64>,
    #[serde(default)]
    pub sessions: HashMap<String, Use>,
    #[serde(default)]
    pub procs: HashMap<String, Use>,
}

#[derive(Default, Serialize, Deserialize)]
pub(in crate::hosts) struct Saved {
    episodes: Vec<Episode>,
}

#[derive(Default)]
pub(in crate::hosts) struct Log {
    pub(in crate::hosts) closed: Vec<Episode>,
    pub(in crate::hosts) open: Option<Episode>,
    pub(in crate::hosts) calm_since: Option<u64>,
    pub(in crate::hosts) saved_at: u64,
}

pub struct Pressure {
    file: PathBuf,
    readings: Option<PathBuf>,
    pub(in crate::hosts) calm_ms: u64,
    pub(in crate::hosts) stall_ms: u64,
    pub(in crate::hosts) notify_ms: u64,
    pub(in crate::hosts) log: Mutex<Log>,
}

fn secs_env(key: &str, default: u64) -> u64 {
    std::env::var(key).ok().and_then(|v| v.trim().parse::<u64>().ok()).unwrap_or(default) * 1000
}

impl Pressure {
    pub fn load(dir: &Path) -> Pressure {
        let file = dir.join("pressure.json");
        let saved: Saved = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let mut closed = saved.episodes;
        for e in &mut closed {
            if e.end.is_none() {
                e.end = Some(e.last_seen);
            }
        }
        closed.sort_by_key(|e| e.start);
        prune(&mut closed, now_ms());
        Pressure {
            file,
            readings: std::env::var("YARD_TEST_READINGS").ok().filter(|p| !p.is_empty()).map(PathBuf::from),
            calm_ms: secs_env("YARD_TEST_PRESSURE_CALM_SECS", 60),
            stall_ms: secs_env("YARD_TEST_STALL_SECS", 300),
            notify_ms: secs_env("YARD_TEST_PRESSURE_NOTIFY_SECS", 120),
            log: Mutex::new(Log { closed, ..Log::default() }),
        }
    }

    pub fn injected(&self) -> Injected {
        let Some(path) = &self.readings else { return Injected::default() };
        std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub(in crate::hosts) fn save(&self, log: &mut Log) {
        let mut episodes = log.closed.clone();
        episodes.extend(log.open.clone());
        let tmp = self.file.with_extension("json.tmp");
        if std::fs::write(&tmp, json!({ "episodes": episodes }).to_string()).is_ok() {
            let _ = std::fs::rename(&tmp, &self.file);
        }
        log.saved_at = now_ms();
    }

    pub fn page(&self, before: Option<u64>, limit: usize) -> (Vec<Episode>, bool) {
        let log = self.log.lock().unwrap();
        let older: Vec<&Episode> = log.closed.iter().rev().filter(|e| before.is_none_or(|b| e.start < b)).collect();
        let more = older.len() > limit;
        (older.into_iter().take(limit).cloned().collect(), more)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hosts::domain::pressure::{Peak, Top, KEEP, KEEP_MS};

    fn episode(start: u64, end: Option<u64>) -> Episode {
        Episode {
            id: start.to_string(),
            start,
            end,
            last_seen: start + 5,
            reasons: vec!["load".into()],
            peak: Peak::default(),
            top: Top::default(),
            notified: false,
        }
    }

    #[test]
    fn a_week_and_a_hundred_at_most_and_an_open_one_ends_at_its_last_sample() {
        let dir = std::env::temp_dir().join(format!("yard-pressure-{}-{}", std::process::id(), now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let now = now_ms();
        let mut episodes = vec![episode(now - KEEP_MS - 10_000, Some(now - KEEP_MS - 5_000))];
        episodes.extend((0..120).map(|i| episode(now - 600_000 + i * 1000, Some(now - 600_000 + i * 1000 + 500))));
        episodes.push(episode(now - 1000, None));
        std::fs::write(dir.join("pressure.json"), json!({ "episodes": episodes }).to_string()).unwrap();
        let p = Pressure::load(&dir);
        let (page, more) = p.page(None, 1000);
        assert!(!more);
        assert_eq!(page.len(), KEEP, "the oldest go first");
        assert_eq!(page[0].start, now - 1000, "newest first");
        assert_eq!(page[0].end, Some(now - 1000 + 5), "closed at its last sample");
        assert!(page.iter().all(|e| e.start >= now - 600_000));
        let (first, more) = p.page(Some(page[0].start), 2);
        assert!(more);
        assert_eq!(first.len(), 2);
        assert!(first.iter().all(|e| e.start < page[0].start));
        let _ = std::fs::remove_dir_all(&dir);
    }
}

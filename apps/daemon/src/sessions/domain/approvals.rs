use serde_json::Value;

pub const TEXT_MAX: usize = 2_000;

pub fn clip(text: &str) -> String {
    if text.chars().count() <= TEXT_MAX {
        return text.to_string();
    }
    format!("{}…", text.chars().take(TEXT_MAX).collect::<String>())
}

pub struct Wait {
    pub sid: String,
    pub agent: Option<String>,
    pub who: String,
    pub place: Option<String>,
    pub place_label: String,
    pub answering: Vec<Value>,
    pub entry: Value,
}

pub fn ago(ms: u64) -> String {
    let mins = (ms + 30_000) / 60_000;
    match (mins / 60, mins % 60) {
        (0, 0) => "under a minute".into(),
        (0, m) => format!("{m} min"),
        (h, 0) => format!("{h} h"),
        (h, m) => format!("{h} h {m} min"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_read_in_minutes_and_hours() {
        assert_eq!(ago(10_000), "under a minute");
        assert_eq!(ago(15 * 60_000), "15 min");
        assert_eq!(ago(60 * 60_000), "1 h");
        assert_eq!(ago(90 * 60_000), "1 h 30 min");
    }
}

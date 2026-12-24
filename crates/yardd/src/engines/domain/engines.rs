pub const ALL: [&str; 6] = ["claude", "codex", "opencode", "grok", "gemini", "antigravity"];

pub fn is_engine(engine: &str) -> bool {
    ALL.contains(&engine)
}

pub fn name(engine: &str) -> &'static str {
    match engine {
        "codex" => "Codex",
        "claude" => "Claude",
        "opencode" => "OpenCode",
        "grok" => "Grok",
        "gemini" => "Gemini",
        "antigravity" => "Antigravity",
        _ => "an unknown engine",
    }
}

pub fn can_steer(engine: &str) -> bool {
    is_engine(engine)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_engine_has_a_name() {
        for engine in ALL {
            assert!(is_engine(engine));
            assert!(can_steer(engine), "{engine}");
            assert_ne!(name(engine), "an unknown engine", "{engine}");
        }
        assert!(!is_engine("gpt"));
        assert!(!can_steer("gpt"));
    }
}

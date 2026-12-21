//! The engines Crew drives, in one place, so the rest of yardd asks
//! "is this an engine, what is it called, what can it do" instead of
//! assuming there are two.

/// Every engine, in the order the UI lists them.
pub const ALL: [&str; 6] = ["claude", "codex", "opencode", "grok", "gemini", "antigravity"];

pub fn is_engine(engine: &str) -> bool {
    ALL.contains(&engine)
}

/// The name a person reads: "Handed off to Codex".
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

/// Whether a message sent mid-turn can steer the running turn. Every engine
/// supports steering: Claude, Codex, OpenCode (`_session/steering`),
/// Antigravity (mid-turn `session/prompt`), Grok (`_x.ai/interject`), and
/// any ACP engine without native mid-turn injection via interrupt-and-send
/// when the user explicitly clicks Steer.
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

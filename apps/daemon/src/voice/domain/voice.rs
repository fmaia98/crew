const FRAMES_PER_SECOND: f64 = 50.0;

const MIN_AUDIO_CTX: u32 = 384;

const MAX_AUDIO_CTX: u32 = 1500;

pub fn valid_model_name(name: &str) -> bool {
    name.starts_with("ggml-")
        && name.ends_with(".bin")
        && name.len() <= 80
        && !name.contains("..")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

pub fn audio_ctx(seconds: f64) -> u32 {
    let frames = (seconds * FRAMES_PER_SECOND).ceil() as u32 + 128;
    frames.div_ceil(64).saturating_mul(64).clamp(MIN_AUDIO_CTX, MAX_AUDIO_CTX)
}

pub fn clean(raw: &str) -> String {
    let mut text = raw.lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" ");
    for (open, close) in [('[', ']'), ('(', ')'), ('*', '*')] {
        while let Some(start) = text.find(open) {
            let Some(len) = text[start + open.len_utf8()..].find(close) else { break };
            text.replace_range(start..start + open.len_utf8() + len + close.len_utf8(), " ");
        }
    }
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let bare = text.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
    const INVENTED: [&str; 6] = ["thank you", "thanks for watching", "thank you for watching", "you", "bye", "obrigado"];
    if INVENTED.contains(&bare.as_str()) {
        return String::new();
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_context_fits_the_clip_with_room_and_stays_in_whispers_range() {
        assert_eq!(audio_ctx(0.5), 384);
        assert_eq!(audio_ctx(3.0), 384);
        assert_eq!(audio_ctx(10.0), 640);
        assert_eq!(audio_ctx(29.0), 1500);
        assert_eq!(audio_ctx(120.0), 1500);
    }

    #[test]
    fn markers_and_invented_phrases_are_not_words() {
        assert_eq!(clean(" [BLANK_AUDIO]\n"), "");
        assert_eq!(clean(" Thank you.\n"), "");
        assert_eq!(clean("(music) And so, my fellow Americans\n ask not\n"), "And so, my fellow Americans ask not");
        assert_eq!(clean("Fix the build, thank you."), "Fix the build, thank you.");
    }
}

pub fn one_line(text: &str, max: usize) -> String {
    clip(&text.split_whitespace().collect::<Vec<_>>().join(" ").chars().filter(|c| !c.is_control()).collect::<String>(), max)
}

pub fn clip(s: &str, limit: usize) -> String {
    if s.len() <= limit {
        return s.to_string();
    }
    let mut end = limit.saturating_sub(24).min(s.len());
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n[truncated]", &s[..end])
}

pub fn line(text: &str, limit: usize) -> String {
    text.split_whitespace().flat_map(|word| word.chars().chain([' '])).filter(|c| !c.is_control()).take(limit).collect::<String>().trim_end().to_owned()
}

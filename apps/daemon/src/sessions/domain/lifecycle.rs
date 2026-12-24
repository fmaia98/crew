pub const SESSION_TITLE_LIMIT: usize = 60;

pub fn title_from(first: &str) -> String {
    let first = first.trim();
    if first.chars().count() <= SESSION_TITLE_LIMIT {
        return first.to_string();
    }
    let head: String = first.chars().take(SESSION_TITLE_LIMIT - 1).collect();
    let next = first.chars().nth(SESSION_TITLE_LIMIT - 1);
    let at_word = head.rsplit_once(char::is_whitespace).map(|(h, _)| h).filter(|h| h.trim_end().chars().count() >= SESSION_TITLE_LIMIT / 2);
    let cut = if next.is_some_and(char::is_whitespace) { head.as_str() } else { at_word.unwrap_or(head.as_str()) };
    format!("{}…", cut.trim_end())
}

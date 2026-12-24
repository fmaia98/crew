pub fn allowed_origins() -> Vec<String> {
    parse_origins(&std::env::var("YARD_ALLOW_ORIGIN").unwrap_or_default())
}

fn parse_origins(list: &str) -> Vec<String> {
    list.split(',').map(|o| o.trim().trim_end_matches('/')).filter(|o| !o.is_empty()).map(str::to_string).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allow_origin_is_a_trimmed_comma_list() {
        assert_eq!(
            parse_origins(" https://yard.example.com/ ,http://100.64.0.1:47717,, https://b.example//"),
            ["https://yard.example.com", "http://100.64.0.1:47717", "https://b.example"]
        );
        assert!(parse_origins("").is_empty());
        assert!(parse_origins(" , ").is_empty());
    }
}

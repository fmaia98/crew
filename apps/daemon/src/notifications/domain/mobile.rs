const TESTFLIGHT: &str = "https://testflight.apple.com/join/BygX29JY";

pub fn testflight_url(var: Option<String>) -> Option<String> {
    match var.as_deref().map(str::trim) {
        None | Some("") => Some(TESTFLIGHT.into()),
        Some("none") => None,
        Some(v) => Some(v.into()),
    }
}

pub fn phone_origins(allowed: &[String]) -> Vec<String> {
    allowed
        .iter()
        .filter(|o| {
            let Some(host) = o.strip_prefix("https://") else { return false };
            let host = host.split(':').next().unwrap_or("").to_ascii_lowercase();
            !(host.is_empty() || host == "localhost" || host.ends_with(".localhost") || host == "0.0.0.0" || host.starts_with("127.") || host.starts_with('['))
                && !o["https://".len()..].contains('/')
        })
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_public_beta_is_offered_unless_replaced_or_turned_off() {
        assert_eq!(testflight_url(None).as_deref(), Some(TESTFLIGHT));
        assert_eq!(testflight_url(Some(" ".into())).as_deref(), Some(TESTFLIGHT));
        assert_eq!(testflight_url(Some("https://testflight.apple.com/join/AbCd1234".into())).as_deref(), Some("https://testflight.apple.com/join/AbCd1234"));
        assert_eq!(testflight_url(Some("none".into())), None);
    }

    #[test]
    fn only_https_addresses_a_phone_can_reach_are_offered() {
        let allowed: Vec<String> = [
            "https://crew.example.ts.net",
            "http://100.64.0.1:47717",
            "https://localhost:8443",
            "https://127.0.0.1",
            "https://yard.test:8443",
            "https://[::1]",
        ]
        .into_iter()
        .map(String::from)
        .collect();
        assert_eq!(phone_origins(&allowed), ["https://crew.example.ts.net", "https://yard.test:8443"]);
    }
}

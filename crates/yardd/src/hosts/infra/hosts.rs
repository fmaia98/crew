use std::sync::OnceLock;

use sysinfo::System;

pub fn local_name() -> &'static str {
    static NAME: OnceLock<String> = OnceLock::new();
    NAME.get_or_init(|| {
        if let Some(name) = std::env::var("YARD_HOST_NAME").ok().map(|n| n.trim().to_string()).filter(|n| !n.is_empty()) {
            return name;
        }
        if cfg!(target_os = "macos") {
            return "This Mac".to_string();
        }
        System::host_name().filter(|n| !n.is_empty()).unwrap_or_else(|| "This machine".to_string())
    })
}

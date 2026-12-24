use std::path::{Path, PathBuf};

pub fn data_dir() -> PathBuf {
    match std::env::var("YARD_DATA_DIR") {
        Ok(dir) if !dir.is_empty() => PathBuf::from(dir),
        _ => PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".yard"),
    }
}

pub fn web_dist(root: &Path) -> PathBuf {
    let checkout = root.join("apps/web");
    if checkout.is_dir() {
        checkout.join("dist")
    } else {
        root.join("ui/dist")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_checkout_serves_its_own_build_and_an_installed_package_serves_the_bundled_one() {
        let root = std::env::temp_dir().join(format!("crew-web-dist-{}", std::process::id()));
        std::fs::create_dir_all(root.join("ui/dist")).unwrap();
        assert_eq!(web_dist(&root), root.join("ui/dist"));
        std::fs::create_dir_all(root.join("apps/web")).unwrap();
        assert_eq!(web_dist(&root), root.join("apps/web/dist"));
        std::fs::remove_dir_all(&root).unwrap();
    }
}

pub const PREFIX: &str = "private-";

pub fn internal(sid: &str) -> bool {
    sid.starts_with(PREFIX) || sid.starts_with("switchy-")
}

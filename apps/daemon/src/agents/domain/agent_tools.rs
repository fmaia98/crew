use serde_json::{json, Value};

pub const SERVER: &str = "crew";

pub const CONNECTOR_TOOL: &str = "request_connector";

#[derive(Default)]
pub struct Done {
    pub(in crate::agents) text: String,
    pub(in crate::agents) needs_you: Option<Value>,
    pub(in crate::agents) memory: Option<String>,
}

impl From<String> for Done {
    fn from(text: String) -> Done {
        Done { text, ..Default::default() }
    }
}

pub fn connector_definition() -> Value {
    let text = |d: &str| json!({ "type": "string", "description": d });
    json!({
        "name": CONNECTOR_TOOL,
        "description": "Ask the user to connect a service you need and cannot reach: an MCP connector such as Linear, Sentry, Notion or Datadog that is missing or says it needs sign-in. A card appears in this conversation for them to sign in. It connects nothing by itself and you cannot sign in for them. After calling it, say in one line what you are waiting for and end your turn: a message tells you when the service is connected or that they skipped it. Do not call it for a service whose tools already work.",
        "inputSchema": { "type": "object", "properties": { "service": text("The service's name, as people say it: \"Linear\", \"Sentry\"."), "reason": text("One line the user reads on the card: what you need it for.") }, "required": ["service", "reason"] },
        "annotations": { "title": "Ask to connect a service", "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false },
    })
}

fn listed(names: &[String]) -> String {
    match names {
        [] => String::new(),
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

pub fn answered_text(connected: &[String], skipped: &[String]) -> String {
    let mut text = String::new();
    if !connected.is_empty() {
        let (is, its) = if connected.len() == 1 { ("is", "Its tools are") } else { ("are", "Their tools are") };
        text = format!("{} {is} connected now. {its} available: continue with what you were doing.", listed(connected));
    }
    if !skipped.is_empty() {
        if !text.is_empty() {
            text.push(' ');
        }
        text.push_str(&format!("The user chose not to connect {} for now.", listed(skipped)));
        if connected.is_empty() {
            text.push_str(" Continue without it, or say what you cannot do.");
        }
    }
    text
}

pub fn dechunk(body: &str) -> String {
    let mut out = String::new();
    let mut rest = body;
    while let Some((size, after)) = rest.split_once("\r\n") {
        let n = usize::from_str_radix(size.trim(), 16).unwrap_or(0);
        if n == 0 || after.len() < n {
            break;
        }
        out.push_str(&after[..n]);
        rest = after[n..].trim_start_matches("\r\n");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chunked_body_is_joined() {
        assert_eq!(dechunk("4\r\n{\"a\"\r\n3\r\n:1}\r\n0\r\n\r\n"), "{\"a\":1}");
    }
}

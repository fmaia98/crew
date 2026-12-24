use crate::slack::infra::slack::AgentApp;

pub fn place_link(key: &str) -> Option<String> {
    let mut parts = key.split('/');
    let (_team, channel, thread) = (parts.next()?, parts.next()?, parts.next().unwrap_or(""));
    if channel.is_empty() {
        return None;
    }
    Some(if thread.contains('.') {
        format!("https://slack.com/archives/{channel}/p{}", thread.replace('.', ""))
    } else {
        format!("https://slack.com/archives/{channel}")
    })
}

impl AgentApp {
    pub(in crate::slack) fn handle_or_name(&self) -> String {
        if self.handle.is_empty() {
            "The mate".into()
        } else {
            format!("@{}", self.handle)
        }
    }
}

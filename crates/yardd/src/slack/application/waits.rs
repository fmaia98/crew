use std::sync::Arc;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};

use crate::app::App;
use crate::sessions::approvals::Wait;
use crate::slack::domain::slack::{escape, Me};
use crate::slack::infra::slack::AgentApp;
use crate::slack::infra::waits::place_link;

const ACTIONS: [(&str, &str); 3] = [("crew_approval_allow", "allow"), ("crew_approval_allow_always", "allow_always"), ("crew_approval_deny", "deny")];

fn app_for(app: &App, wait: &Wait) -> Option<AgentApp> {
    if wait.entry["kind"] == "slackAccess" {
        return None;
    }
    let rec = app.slack.app_of(wait.agent.as_deref()?)?;
    if rec.bot_token.is_empty() || rec.owner.is_empty() {
        return None;
    }
    let in_his_dm = wait.answering.iter().any(|o| {
        o["kind"] == "slack" && o["app"] == rec.agent.as_str() && o["user"] == rec.owner.as_str() && o["channel"].as_str().is_some_and(|c| c.starts_with('D'))
    });
    (!in_his_dm).then_some(rec)
}

fn text_of(wait: &Wait, reminder: Option<&str>) -> String {
    let e = &wait.entry;
    let question = e["kind"] == "question" || e["questions"].as_array().is_some_and(|q| !q.is_empty());
    let mut out = match (reminder, question) {
        (None, false) => format!("*{} needs your approval*", escape(&wait.who)),
        (None, true) => format!("*{} has a question for you*", escape(&wait.who)),
        (Some(ago), _) => format!("*{} is still waiting for you* ({})", escape(&wait.who), escape(ago)),
    };
    let title = e["title"].as_str().unwrap_or("").trim();
    if question {
        let asked: Vec<String> =
            e["questions"].as_array().into_iter().flatten().filter_map(|q| q["question"].as_str()).map(|q| format!("• {}", escape(q))).collect();
        if asked.is_empty() && !title.is_empty() {
            out.push_str(&format!("\n{}", escape(title)));
        } else if !asked.is_empty() {
            out.push_str(&format!("\n{}", asked.join("\n")));
        }
    } else if !title.is_empty() {
        out.push_str(&format!("\n```{}```", title.replace("```", "'''")));
    }
    if let Some(detail) = e["detail"].as_str().map(str::trim).filter(|d| !d.is_empty()) {
        out.push_str(&format!("\n{}", escape(detail)));
    }
    if let Some(place) = &wait.place {
        let label = escape(&wait.place_label.chars().take(80).collect::<String>());
        match place_link(place) {
            Some(link) => out.push_str(&format!("\nFrom <{link}|{label}>")),
            None => out.push_str(&format!("\nFrom {label}")),
        }
    }
    out
}

pub async fn tell(app: &Arc<App>, wait: &Wait, reminder: Option<&str>) -> Option<Value> {
    let rec = app_for(app, wait)?;
    match post(app, &rec, wait, reminder).await {
        Ok(dm) => Some(dm),
        Err(e) => {
            eprintln!("yardd: could not tell the owner in Slack that {} waits: {e:#}", wait.who);
            None
        }
    }
}

async fn post(app: &Arc<App>, rec: &AgentApp, wait: &Wait, reminder: Option<&str>) -> Result<Value> {
    let slack = &app.slack;
    let opened = slack.api(&rec.bot_token, "conversations.open", &[("users", &rec.owner)]).await?;
    let channel = opened["channel"]["id"].as_str().context("Slack did not return the owner's DM channel")?.to_string();
    let text = text_of(wait, reminder);
    let id = wait.entry["requestId"].as_str().unwrap_or("");
    let mut blocks = vec![json!({ "type": "section", "text": { "type": "mrkdwn", "text": text } })];
    let answerable = matches!(wait.entry["kind"].as_str(), Some("command") | Some("edit") | Some("other") | Some("plan")) && wait.entry["questions"].is_null();
    if answerable && rec.events_url.is_empty() && !id.is_empty() {
        let value = format!("{}\n{id}", wait.sid);
        let button =
            |label: &str, action: &str| json!({ "type": "button", "text": { "type": "plain_text", "text": label }, "action_id": action, "value": value });
        blocks.push(json!({ "type": "actions", "elements": [
            button("Allow once", ACTIONS[0].0),
            button("Always allow", ACTIONS[1].0),
            button("Deny", ACTIONS[2].0),
        ] }));
    }
    let footer = match (crate::sessions::approvals::crew_link(), answerable && rec.events_url.is_empty()) {
        (Some(link), true) => format!("Or answer it in <{link}|Crew>."),
        (Some(link), false) => format!("Answer it in <{link}|Crew>."),
        (None, true) => "Or answer it in Crew, on the Approvals page.".into(),
        (None, false) => "Answer it in Crew, on the Approvals page.".into(),
    };
    blocks.push(json!({ "type": "context", "elements": [{ "type": "mrkdwn", "text": footer }] }));
    let blocks = json!(blocks).to_string();
    let posted = slack.api(&rec.bot_token, "chat.postMessage", &[("channel", &channel), ("text", &text), ("blocks", &blocks)]).await?;
    let ts = posted["ts"].as_str().context("Slack did not return the message id")?;
    Ok(json!({ "channel": channel, "ts": ts }))
}

pub async fn settle(app: &Arc<App>, agent: Option<&str>, dms: &[Value], outcome: &str) {
    let Some(rec) = agent.and_then(|a| app.slack.app_of(a)).filter(|r| !r.bot_token.is_empty()) else { return };
    for dm in dms {
        let (Some(channel), Some(ts)) = (dm["channel"].as_str(), dm["ts"].as_str()) else { continue };
        let text = format!("{outcome}: {} no longer waits on this.", rec.handle_or_name());
        let blocks = json!([{ "type": "context", "elements": [{ "type": "mrkdwn", "text": escape(&text) }] }]).to_string();
        if let Err(e) = app.slack.api(&rec.bot_token, "chat.update", &[("channel", channel), ("ts", ts), ("text", &text), ("blocks", &blocks)]).await {
            eprintln!("yardd: could not update the Slack approval DM: {e:#}");
        }
    }
}

pub async fn on_action(app: &Arc<App>, me: &Me, payload: &Value) -> Result<bool> {
    let action = &payload["actions"][0];
    let Some(decision) = ACTIONS.iter().find(|(id, _)| action["action_id"] == *id).map(|(_, d)| *d) else { return Ok(false) };
    let Some(agent) = me.agent.as_deref() else { return Ok(true) };
    let Some(rec) = app.slack.app_of(agent) else { return Ok(true) };
    if payload["user"]["id"] != rec.owner.as_str() || payload["api_app_id"] != rec.app_id.as_str() || payload["team"]["id"] != rec.team_id.as_str() {
        return Ok(true);
    }
    let value = action["value"].as_str().unwrap_or("");
    let Some((sid, id)) = value.split_once('\n') else { return Ok(true) };
    let Some(meta) = app.meta(sid) else { return Ok(true) };
    if meta.agent.as_deref() != Some(agent) {
        return Ok(true);
    }
    let (channel, ts) = (&payload["channel"]["id"], &payload["message"]["ts"]);
    let Some(entry) = meta.waiting.iter().find(|w| w["requestId"] == id) else {
        bail!("that request no longer waits");
    };
    let ours = entry["dms"].as_array().is_some_and(|dms| dms.iter().any(|d| d["channel"] == *channel && d["ts"] == *ts));
    if !ours {
        return Ok(true);
    }
    crate::sessions::approve(app, sid, id, decision, None).await?;
    Ok(true)
}

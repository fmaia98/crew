use std::path::PathBuf;
use std::sync::Mutex;

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::shared::account::DEFAULT;

#[derive(Clone, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub engine: String,
    pub name: String,
}

pub struct Accounts {
    dir: PathBuf,
    file: PathBuf,
    list: Mutex<Vec<Account>>,
}

impl Accounts {
    pub fn load(data: PathBuf) -> Self {
        let file = data.join("accounts.json");
        let list = match std::fs::read_to_string(&file) {
            Ok(text) => serde_json::from_str(&text).unwrap_or_else(|e| {
                eprintln!("yardd: ignoring unreadable {}: {e}", file.display());
                Vec::new()
            }),
            Err(_) => Vec::new(),
        };
        Accounts { dir: data.join("accounts"), file, list: Mutex::new(list) }
    }

    pub fn list(&self) -> Value {
        json!(*self.list.lock().unwrap())
    }

    pub fn all(&self) -> Vec<Account> {
        self.list.lock().unwrap().clone()
    }

    pub fn check(&self, engine: &str, account: &str) -> Result<()> {
        if account == DEFAULT || self.list.lock().unwrap().iter().any(|a| a.id == account && a.engine == engine) {
            return Ok(());
        }
        bail!("no such {engine} account `{account}` on this host")
    }

    pub fn config_dir(&self, engine: &str, account: &str) -> Result<Option<PathBuf>> {
        if account == DEFAULT {
            return Ok(None);
        }
        self.check(engine, account)?;
        Ok(Some(self.dir.join(account)))
    }

    pub fn add(&self, id: String, engine: &str, name: &str) -> Result<Account> {
        let name = name.trim();
        if !crate::engines::domain::engines::is_engine(engine) {
            bail!("unknown engine {engine}");
        }
        if name.is_empty() {
            bail!("the account needs a name");
        }
        if name.chars().count() > 40 || name.chars().any(char::is_control) {
            bail!("the account name must be at most 40 plain characters");
        }
        let mut list = self.list.lock().unwrap();
        if name.eq_ignore_ascii_case("default") || list.iter().any(|a| a.engine == engine && a.name.eq_ignore_ascii_case(name)) {
            bail!("a {engine} account named {name} already exists");
        }
        let account = Account { id, engine: engine.to_string(), name: name.to_string() };
        let folder = self.dir.join(&account.id);
        std::fs::create_dir_all(&folder).with_context(|| format!("could not create {}", folder.display()))?;
        list.push(account.clone());
        self.save(&list)?;
        Ok(account)
    }

    pub fn remove(&self, id: &str) -> Result<Account> {
        let mut list = self.list.lock().unwrap();
        let i = list.iter().position(|a| a.id == id).context("no such account")?;
        let account = list.remove(i);
        self.save(&list)?;
        let _ = std::fs::remove_dir_all(self.dir.join(&account.id));
        Ok(account)
    }

    fn save(&self, list: &[Account]) -> Result<()> {
        let tmp = self.file.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_string_pretty(list)?).with_context(|| format!("could not write {}", tmp.display()))?;
        std::fs::rename(&tmp, &self.file).with_context(|| format!("could not write {}", self.file.display()))?;
        Ok(())
    }
}

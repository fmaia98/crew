//! Speech to text for dictation and voice mode, on this host.
//!
//! The page records the microphone itself and sends each spoken stretch here
//! (`voice.transcribe`), so voice works wherever the page can record: the Mac
//! app's window, Safari and Chrome alike. The browsers' own recognition is
//! not used: the Mac app's web view has none, and Chrome's ends every few
//! seconds when it cannot reach Google, which read as "keeps stopping".
//!
//! The audio goes through `ffmpeg` (whatever the browser recorded, to 16 kHz
//! mono WAV) and `whisper-cli` from whisper.cpp, with a local model: nothing
//! leaves the host and no account is needed. `scripts/install-whisper.sh`
//! puts both under `~/.local/share/crew/whisper`, where this looks first.
//!
//! Which model and which spoken language are the owner's choice, per host,
//! kept in `voice.json` in the data folder (Settings, Voice). Every model is
//! a free local whisper.cpp file; the catalogue below can be downloaded from
//! whisper.cpp's own Hugging Face repository into the models folder. The
//! `YARD_WHISPER_MODEL` and `YARD_VOICE_LANGUAGE` variables still win.

use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Mutex, OnceLock},
    time::Duration,
};

use anyhow::{bail, Context, Result};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::{process::Command, sync::Semaphore};

/// Largest recording accepted: a stretch of speech is seconds long, and the
/// page cuts a long one at `MAX_SEGMENT_MS` (useVoice), so this is generous.
pub const MAX_BYTES: usize = 8 * 1024 * 1024;
/// A transcription that takes longer than this is given up.
const TIMEOUT: Duration = Duration::from_secs(90);
/// whisper.cpp sizes its encoder to the audio: 50 frames a second, rounded
/// up, with room so the end of a short clip is not cut (a context barely
/// longer than the audio makes whisper repeat itself).
const FRAMES_PER_SECOND: f64 = 50.0;
const MIN_AUDIO_CTX: u32 = 384;
const MAX_AUDIO_CTX: u32 = 1500;

/// Why there is nothing to transcribe with here. The page tries another host
/// when it sees this code.
pub const NO_TRANSCRIBER: &str = "no-transcriber";

fn home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/"))
}

fn whisper_dir() -> PathBuf {
    std::env::var_os("YARD_WHISPER_DIR").map(PathBuf::from).unwrap_or_else(|| home().join(".local/share/crew/whisper"))
}

/// `whisper-cli`: `YARD_WHISPER`, else the installed one, else `PATH`.
fn whisper_bin() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("YARD_WHISPER").map(PathBuf::from) {
        return p.is_file().then_some(p);
    }
    let installed = whisper_dir().join("whisper-cli");
    if installed.is_file() {
        return Some(installed);
    }
    which("whisper-cli")
}

fn models_dir() -> PathBuf {
    whisper_dir().join("models")
}

/// The model: `YARD_WHISPER_MODEL`, else the one chosen in Settings, else
/// the installed small model, then the base one, then any other model in the
/// folder. An English-only model is skipped unless the language is English:
/// it would hear every other language as English.
fn model() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("YARD_WHISPER_MODEL").map(PathBuf::from) {
        return (p.is_file() && p.file_name().and_then(|n| n.to_str()).is_none_or(|n| fits_language(n, &language()))).then_some(p);
    }
    effective_model(&models_dir(), load().model.as_deref(), &language())
}

fn effective_model(dir: &Path, chosen: Option<&str>, language: &str) -> Option<PathBuf> {
    let fits = |name: &str| fits_language(name, language);
    if let Some(name) = chosen.filter(|n| valid_model_name(n) && fits(n)) {
        let p = dir.join(name);
        if p.is_file() {
            return Some(p);
        }
    }
    let preferred = ["ggml-small-q5_1.bin", "ggml-small.bin", "ggml-base-q5_1.bin", "ggml-base.bin"].iter().map(|name| dir.join(name)).find(|p| p.is_file());
    preferred.or_else(|| {
        let installed = installed(dir);
        installed.iter().find(|n| fits(n)).map(|n| dir.join(n))
    })
}

/// The model files in the folder, by name (a download still running ends in
/// `.part`, so it is not one).
fn installed(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_file())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| valid_model_name(n))
        .collect();
    names.sort();
    names
}

/// `ggml-base.en.bin`, `ggml-small.en-q5_1.bin`: trained on English alone.
pub fn english_only(name: &str) -> bool {
    name.contains(".en.") || name.contains(".en-")
}

/// Whether a model can hear `language`: only English for an English-only one.
fn fits_language(name: &str, language: &str) -> bool {
    !english_only(name) || language == "en"
}

/// A model file name, never a path: it is joined to the models folder.
fn valid_model_name(name: &str) -> bool {
    name.starts_with("ggml-")
        && name.ends_with(".bin")
        && name.len() <= 80
        && !name.contains("..")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// `auto` or a code whisper knows the shape of (`pt`, `en`, `haw`).
fn valid_language(language: &str) -> bool {
    language == "auto" || ((2..=3).contains(&language.len()) && language.chars().all(|c| c.is_ascii_lowercase()))
}

/// What can be downloaded: whisper.cpp's quantized models, small enough to
/// fetch and fast enough on a CPU. `(file, name, MB, hint)`.
const CATALOGUE: [(&str, &str, u32, &str); 13] = [
    ("ggml-tiny-q5_1.bin", "Tiny", 32, "Fastest, rough"),
    ("ggml-tiny.en-q5_1.bin", "Tiny (English)", 32, "Fastest, rough"),
    ("ggml-base-q5_1.bin", "Base", 60, "Fast"),
    ("ggml-base.en-q5_1.bin", "Base (English)", 60, "Fast"),
    ("ggml-small-q5_1.bin", "Small", 190, "Balanced"),
    ("ggml-small.en-q5_1.bin", "Small (English)", 190, "Balanced"),
    ("ggml-medium-q5_0.bin", "Medium", 539, "Accurate, slower"),
    ("ggml-medium.en-q5_0.bin", "Medium (English)", 539, "Accurate, slower"),
    ("ggml-large-v3-turbo-q5_0.bin", "Large v3 Turbo", 574, "Most accurate for most languages"),
    ("ggml-large-v3-turbo-q8_0.bin", "Large v3 Turbo (q8)", 874, "Most accurate for most languages, larger"),
    ("ggml-large-v3-q5_0.bin", "Large v3", 1081, "Most accurate, slowest"),
    ("ggml-small.bin", "Small (full)", 488, "Balanced, unquantized"),
    ("ggml-base.bin", "Base (full)", 148, "Fast, unquantized"),
];

/// The catalogue and whatever else is in the folder, each with whether it is
/// there to use.
fn model_list(dir: &Path) -> Vec<Value> {
    let have = installed(dir);
    let mut list: Vec<Value> = CATALOGUE
        .iter()
        .map(|(file, name, mb, hint)| json!({ "file": file, "name": name, "sizeMb": mb, "hint": hint, "englishOnly": english_only(file), "installed": have.iter().any(|h| h == file) }))
        .collect();
    for file in have.iter().filter(|h| !CATALOGUE.iter().any(|(f, ..)| f == h)) {
        let mb = std::fs::metadata(dir.join(file)).map(|m| (m.len() / 1_000_000) as u32).unwrap_or(0);
        let name = file.trim_start_matches("ggml-").trim_end_matches(".bin");
        list.push(json!({ "file": file, "name": name, "sizeMb": mb, "englishOnly": english_only(file), "installed": true }));
    }
    list
}

/// What the owner chose in Settings, Voice (`voice.json`).
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
struct Settings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    language: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    model: Option<String>,
}

fn settings_path() -> PathBuf {
    crate::store::data_dir().join("voice.json")
}

fn load() -> Settings {
    std::fs::read_to_string(settings_path()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn save(settings: &Settings) -> Result<()> {
    let path = settings_path();
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(settings)?)?;
    std::fs::rename(&tmp, &path).context("could not save the voice settings")
}

/// `voice.configure { language?, model? }`: a new spoken language or model.
/// A language an English-only chosen model cannot hear drops that model, so
/// the next transcription falls back to one that can.
pub fn configure(msg: &Value) -> Result<()> {
    let mut settings = load();
    if let Some(language) = msg.get("language").and_then(Value::as_str) {
        let language = language.trim().to_lowercase();
        if !valid_language(&language) {
            bail!("{language:?} is not a language whisper knows.");
        }
        settings.language = Some(language);
    }
    if let Some(model) = msg.get("model").and_then(Value::as_str) {
        if !valid_model_name(model) {
            bail!("{model:?} is not a whisper model file.");
        }
        if !models_dir().join(model).is_file() {
            bail!("{model} is not installed on this host.");
        }
        settings.model = Some(model.to_string());
    }
    let language = pick_language(std::env::var("YARD_VOICE_LANGUAGE").ok(), settings.language.clone());
    if settings.model.as_deref().is_some_and(|m| !fits_language(m, &language)) {
        if msg.get("model").is_some() {
            bail!("That model hears English only; choose English or another model.");
        }
        settings.model = None;
    }
    save(&settings)
}

/// A model being fetched, or the last one that failed.
struct Download {
    file: String,
    received: u64,
    total: Option<u64>,
    error: Option<String>,
    running: bool,
}

fn download_state() -> &'static Mutex<Option<Download>> {
    static STATE: Mutex<Option<Download>> = Mutex::new(None);
    &STATE
}

fn models_url() -> String {
    std::env::var("YARD_WHISPER_MODELS_URL").ok().filter(|u| !u.is_empty()).unwrap_or_else(|| "https://huggingface.co/ggerganov/whisper.cpp/resolve/main".into())
}

/// `voice.model.get { model }`: fetch a catalogue model into the models
/// folder, one at a time. Runs on its own task; `voice.status` reports how
/// far it got, and the model becomes the chosen one when it is in.
pub fn download(msg: &Value) -> Result<()> {
    let file = msg["model"].as_str().unwrap_or("").to_string();
    if !CATALOGUE.iter().any(|(f, ..)| *f == file) {
        bail!("{file:?} is not a model that can be downloaded.");
    }
    {
        let mut state = download_state().lock().unwrap();
        if let Some(d) = state.as_ref().filter(|d| d.running) {
            bail!("{} is still downloading.", d.file);
        }
        *state = Some(Download { file: file.clone(), received: 0, total: None, error: None, running: true });
    }
    tokio::spawn(async move {
        let result = fetch(&file).await.and_then(|()| {
            let mut settings = load();
            let language = pick_language(std::env::var("YARD_VOICE_LANGUAGE").ok(), settings.language.clone());
            if fits_language(&file, &language) {
                settings.model = Some(file.clone());
                save(&settings)?;
            }
            Ok(())
        });
        let mut state = download_state().lock().unwrap();
        if let Some(d) = state.as_mut() {
            d.running = false;
            d.error = result.err().map(|e| format!("{e:#}"));
        }
        if state.as_ref().is_some_and(|d| d.error.is_none()) {
            *state = None;
        }
    });
    Ok(())
}

async fn fetch(file: &str) -> Result<()> {
    use tokio::io::AsyncWriteExt;
    let dir = models_dir();
    tokio::fs::create_dir_all(&dir).await.context("could not make the models folder")?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .build()
        .context("no HTTP client")?;
    let url = format!("{}/{file}", models_url().trim_end_matches('/'));
    let mut res = client.get(&url).send().await.with_context(|| format!("could not reach {url}"))?;
    if !res.status().is_success() {
        bail!("the download answered {}", res.status());
    }
    let total = res.content_length();
    if let Some(d) = download_state().lock().unwrap().as_mut() {
        d.total = total;
    }
    let part = dir.join(format!("{file}.part"));
    let mut out = tokio::fs::File::create(&part).await.context("could not write the model")?;
    let mut received = 0u64;
    let written: Result<()> = async {
        while let Some(chunk) = res.chunk().await.context("the download broke off")? {
            out.write_all(&chunk).await.context("could not write the model")?;
            received += chunk.len() as u64;
            if let Some(d) = download_state().lock().unwrap().as_mut() {
                d.received = received;
            }
        }
        out.flush().await?;
        if total.is_some_and(|t| t != received) {
            bail!("the download ended early");
        }
        Ok(())
    }
    .await;
    drop(out);
    // A broken download stays as its `.part` file, never listed as a model;
    // fetching it again starts the file over.
    written?;
    tokio::fs::rename(&part, dir.join(file)).await.context("could not put the model in place")
}

fn ffmpeg() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("YARD_FFMPEG").map(PathBuf::from) {
        return p.is_file().then_some(p);
    }
    which("ffmpeg")
}

fn which(name: &str) -> Option<PathBuf> {
    std::env::var_os("PATH")?.to_str()?.split(':').map(|d| Path::new(d).join(name)).find(|p| p.is_file())
}

/// The spoken language whisper is told, or `auto` to detect it:
/// `YARD_VOICE_LANGUAGE`, else the one chosen in Settings, else English.
/// Detecting runs the encoder twice, which doubles the wait on a busy host,
/// so it is never the default.
fn language() -> String {
    pick_language(std::env::var("YARD_VOICE_LANGUAGE").ok(), load().language)
}

fn pick_language(env: Option<String>, chosen: Option<String>) -> String {
    [env, chosen].into_iter().flatten().map(|l| l.trim().to_lowercase()).find(|l| !l.is_empty()).unwrap_or_else(|| "en".into())
}

fn threads() -> usize {
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    std::env::var("YARD_WHISPER_THREADS").ok().and_then(|t| t.parse().ok()).unwrap_or_else(|| cores.clamp(1, 16))
}

/// Two transcriptions at a time: each already uses most of the cores.
fn slots() -> &'static Semaphore {
    static SLOTS: OnceLock<Semaphore> = OnceLock::new();
    SLOTS.get_or_init(|| Semaphore::new(2))
}

/// What the page is told about voice on this host: whether it can
/// transcribe, and with what; the models there are and can be fetched; a
/// download in progress or the last one that failed; and which settings a
/// variable fixes (Settings cannot change those).
pub fn status() -> Value {
    let mut out = match (whisper_bin(), model(), ffmpeg()) {
        (Some(_), Some(m), Some(_)) => json!({ "available": true, "model": m.file_name().and_then(|n| n.to_str()) }),
        (bin, m, ff) => json!({ "available": false, "missing": missing(bin.is_none(), m.is_none(), ff.is_none()) }),
    };
    out["language"] = json!(language());
    out["models"] = json!(model_list(&models_dir()));
    out["fixed"] = json!({
        "language": std::env::var("YARD_VOICE_LANGUAGE").is_ok_and(|l| !l.trim().is_empty()),
        "model": std::env::var_os("YARD_WHISPER_MODEL").is_some(),
    });
    if let Some(d) = download_state().lock().unwrap().as_ref() {
        if d.running {
            out["download"] = json!({ "file": d.file, "received": d.received, "total": d.total });
        } else if let Some(error) = &d.error {
            out["downloadError"] = json!({ "file": d.file, "error": error });
        }
    }
    out
}

fn missing(bin: bool, model: bool, ffmpeg: bool) -> Vec<&'static str> {
    [(bin, "whisper-cli"), (model, "a whisper model"), (ffmpeg, "ffmpeg")].into_iter().filter(|(gone, _)| *gone).map(|(_, what)| what).collect()
}

/// `voice.transcribe { data (base64), mime, ref }` → `voice.text { text }`
/// or `{ error, code? }`, always with the client's `ref`. Runs on its own
/// task: a transcription takes seconds and must not hold up other ops.
pub fn handle(msg: &Value, reply: impl FnOnce(Value) + Send + 'static) {
    let data = msg["data"].as_str().unwrap_or("").to_string();
    let r = msg["ref"].clone();
    tokio::spawn(async move {
        let mut out = match transcribe_base64(&data).await {
            Ok(text) => json!({ "op": "voice.text", "text": text }),
            Err(e) => {
                let error = format!("{e:#}");
                let mut out = json!({ "op": "voice.text", "error": error });
                if error.starts_with("This host has no speech-to-text") {
                    out["code"] = json!(NO_TRANSCRIBER);
                }
                out
            }
        };
        out["ref"] = r;
        reply(out);
    });
}

async fn transcribe_base64(data: &str) -> Result<String> {
    if data.is_empty() {
        bail!("No audio was sent.");
    }
    if data.len() > MAX_BYTES * 4 / 3 + 4 {
        bail!("That recording is too long to transcribe.");
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).context("the audio is not valid base64")?;
    transcribe(&bytes).await
}

/// The words in `audio` (any format ffmpeg reads), or "" for silence.
pub async fn transcribe(audio: &[u8]) -> Result<String> {
    let (Some(bin), Some(model), Some(ffmpeg)) = (whisper_bin(), model(), ffmpeg()) else {
        let s = status();
        let gone: Vec<&str> = s["missing"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        bail!("This host has no speech-to-text ({} missing). Run scripts/install-whisper.sh on it.", gone.join(", "));
    };
    let _slot = slots().acquire().await.context("voice is shutting down")?;
    let dir = Scratch::new().context("no temporary folder for the audio")?;
    let input = dir.0.join("in");
    let wav = dir.0.join("in.wav");
    tokio::fs::write(&input, audio).await.context("could not keep the audio")?;

    let convert = Command::new(&ffmpeg)
        .args(["-nostdin", "-loglevel", "error", "-y", "-i"])
        .arg(&input)
        .args(["-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le"])
        .arg(&wav)
        .stdin(Stdio::null())
        .output();
    let converted = tokio::time::timeout(TIMEOUT, convert).await.context("converting the audio took too long")?.context("could not run ffmpeg")?;
    if !converted.status.success() {
        bail!("The recording could not be read ({}).", String::from_utf8_lossy(&converted.stderr).trim());
    }
    let seconds = wav_seconds(&wav).await.unwrap_or(30.0);
    if seconds < 0.2 {
        return Ok(String::new());
    }

    let run = Command::new(&bin)
        .arg("-m")
        .arg(&model)
        .arg("-f")
        .arg(&wav)
        .args(["-nt", "-np", "-fa", "-sns"])
        .args(["-l", &language()])
        .args(["-t", &threads().to_string()])
        .args(["-ac", &audio_ctx(seconds).to_string()])
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(TIMEOUT, run).await.context("transcribing took too long")?.context("could not run whisper-cli")?;
    if !out.status.success() {
        bail!("Transcription failed ({}).", String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("").trim());
    }
    Ok(clean(&String::from_utf8_lossy(&out.stdout)))
}

/// A folder for one transcription's files, gone when it is dropped.
struct Scratch(PathBuf);

impl Scratch {
    fn new() -> std::io::Result<Self> {
        static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("yard-voice-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir)?;
        Ok(Self(dir))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The encoder context for a clip this long (see `FRAMES_PER_SECOND`).
pub fn audio_ctx(seconds: f64) -> u32 {
    let frames = (seconds * FRAMES_PER_SECOND).ceil() as u32 + 128;
    frames.div_ceil(64).saturating_mul(64).clamp(MIN_AUDIO_CTX, MAX_AUDIO_CTX)
}

/// A 16-bit mono 16 kHz WAV's length, from its size.
async fn wav_seconds(wav: &Path) -> Option<f64> {
    let len = tokio::fs::metadata(wav).await.ok()?.len();
    Some(len.saturating_sub(44) as f64 / (16_000.0 * 2.0))
}

/// whisper's text as words for the box: lines joined, markers for sounds and
/// silence dropped (`[BLANK_AUDIO]`, `(music)`), and the stock phrases it
/// invents for near silence dropped when they are all there is.
pub fn clean(raw: &str) -> String {
    let mut text = raw.lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" ");
    for (open, close) in [('[', ']'), ('(', ')'), ('*', '*')] {
        while let Some(start) = text.find(open) {
            let Some(len) = text[start + open.len_utf8()..].find(close) else { break };
            text.replace_range(start..start + open.len_utf8() + len + close.len_utf8(), " ");
        }
    }
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let bare = text.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
    const INVENTED: [&str; 6] = ["thank you", "thanks for watching", "thank you for watching", "you", "bye", "obrigado"];
    if INVENTED.contains(&bare.as_str()) {
        return String::new();
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_context_fits_the_clip_with_room_and_stays_in_whispers_range() {
        assert_eq!(audio_ctx(0.5), 384);
        assert_eq!(audio_ctx(3.0), 384);
        assert_eq!(audio_ctx(10.0), 640);
        assert_eq!(audio_ctx(29.0), 1500);
        assert_eq!(audio_ctx(120.0), 1500);
    }

    #[test]
    fn markers_and_invented_phrases_are_not_words() {
        assert_eq!(clean(" [BLANK_AUDIO]\n"), "");
        assert_eq!(clean(" Thank you.\n"), "");
        assert_eq!(clean("(music) And so, my fellow Americans\n ask not\n"), "And so, my fellow Americans ask not");
        assert_eq!(clean("Fix the build, thank you."), "Fix the build, thank you.");
    }

    /// Runs only where whisper is installed (not on CI): a known recording
    /// in, its words out.
    #[tokio::test]
    async fn a_recording_comes_back_as_its_words_where_whisper_is_installed() {
        let Ok(sample) = std::env::var("YARD_TEST_VOICE_SAMPLE") else { return };
        if !status()["available"].as_bool().unwrap_or(false) {
            return;
        }
        let audio = std::fs::read(sample).unwrap();
        let text = transcribe(&audio).await.unwrap().to_lowercase();
        assert!(text.contains("fellow americans"), "{text}");
    }

    fn folder(files: &[&str]) -> PathBuf {
        static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!("yard-voice-test-{}-{}", std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
        std::fs::create_dir_all(&dir).unwrap();
        for f in files {
            std::fs::write(dir.join(f), b"model").unwrap();
        }
        dir
    }

    #[test]
    fn the_chosen_model_is_used_when_it_is_there_and_hears_the_language() {
        let dir = folder(&["ggml-base-q5_1.bin", "ggml-large-v3-turbo-q5_0.bin", "ggml-small.en-q5_1.bin"]);
        let name = |p: Option<PathBuf>| p.unwrap().file_name().unwrap().to_str().unwrap().to_string();
        assert_eq!(name(effective_model(&dir, Some("ggml-large-v3-turbo-q5_0.bin"), "pt")), "ggml-large-v3-turbo-q5_0.bin");
        // Not installed, or English-only for Portuguese: the usual preference.
        assert_eq!(name(effective_model(&dir, Some("ggml-medium-q5_0.bin"), "pt")), "ggml-base-q5_1.bin");
        assert_eq!(name(effective_model(&dir, Some("ggml-small.en-q5_1.bin"), "pt")), "ggml-base-q5_1.bin");
        assert_eq!(name(effective_model(&dir, Some("ggml-small.en-q5_1.bin"), "en")), "ggml-small.en-q5_1.bin");
        // Never a path out of the folder.
        assert_eq!(name(effective_model(&dir, Some("../ggml-x.bin"), "en")), "ggml-base-q5_1.bin");
        let only_english = folder(&["ggml-tiny.en-q5_1.bin", "ggml-tiny-q5_1.bin"]);
        assert_eq!(name(effective_model(&only_english, None, "pt")), "ggml-tiny-q5_1.bin");
        assert!(effective_model(&folder(&[]), None, "en").is_none());
        let english = folder(&["ggml-base.en.bin"]);
        for language in ["pt", "auto"] {
            assert!(effective_model(&english, Some("ggml-base.en.bin"), language).is_none());
        }
    }

    #[test]
    fn english_only_models_are_told_apart() {
        assert!(english_only("ggml-base.en.bin"));
        assert!(english_only("ggml-small.en-q5_1.bin"));
        assert!(!english_only("ggml-large-v3-turbo-q5_0.bin"));
        assert!(fits_language("ggml-base.en.bin", "en"));
        assert!(!fits_language("ggml-base.en.bin", "pt"));
        assert!(!fits_language("ggml-base.en.bin", "auto"));
    }

    #[test]
    fn the_variable_beats_the_setting_which_beats_english() {
        assert_eq!(pick_language(Some("PT ".into()), Some("es".into())), "pt");
        assert_eq!(pick_language(Some("".into()), Some("es".into())), "es");
        assert_eq!(pick_language(None, None), "en");
    }

    #[test]
    fn names_and_languages_from_the_page_are_checked() {
        assert!(valid_model_name("ggml-large-v3-turbo-q5_0.bin"));
        assert!(!valid_model_name("../../etc/ggml-x.bin"));
        assert!(!valid_model_name("ggml-x/../y.bin"));
        assert!(!valid_model_name("model.bin"));
        assert!(valid_language("pt") && valid_language("auto") && valid_language("haw"));
        assert!(!valid_language("pt-BR") && !valid_language("") && !valid_language("english"));
    }

    #[test]
    fn the_list_has_the_catalogue_and_what_else_is_installed() {
        let dir = folder(&["ggml-small-q5_1.bin", "ggml-custom.bin", "other.bin", "ggml-tiny-q5_1.bin.part"]);
        let list = model_list(&dir);
        let get = |f: &str| list.iter().find(|m| m["file"] == f).cloned();
        assert_eq!(get("ggml-small-q5_1.bin").unwrap()["installed"], true);
        assert_eq!(get("ggml-tiny-q5_1.bin").unwrap()["installed"], false);
        assert_eq!(get("ggml-base.en-q5_1.bin").unwrap()["englishOnly"], true);
        assert_eq!(get("ggml-custom.bin").unwrap()["name"], "custom");
        assert!(get("ggml-tiny-q5_1.bin.part").is_none());
        assert!(get("other.bin").is_none());
    }

    #[test]
    fn a_host_without_whisper_says_what_is_missing() {
        assert_eq!(missing(true, false, true), vec!["whisper-cli", "ffmpeg"]);
        assert!(missing(false, false, false).is_empty());
    }
}

// Settings, Voice: per host, the language you speak and the whisper model
// that turns it into words (yardd's voice.rs keeps both in voice.json); per
// browser, the voice that reads answers aloud (readingVoice.ts).

import { useEffect, useRef, useState } from "react";
import type { VoiceInfo, VoiceModel } from "./protocol";
import { hostName, hostOnline, type Actions, type State, type VoiceChange } from "./store";
import { HostPicker } from "./App";
import { SelectPicker } from "./SelectPicker";
import { loadReading, saveReading, voicesFor, type ReadingChoice, type VoiceLike } from "./readingVoice";

/** whisper's codes, Auto first, then the languages most asked for. */
export const LANGUAGES: readonly { value: string; label: string }[] = [
  { value: "auto", label: "Detect automatically (slower)" },
  { value: "en", label: "English" },
  { value: "pt", label: "Português" },
  { value: "es", label: "Español" },
  { value: "fr", label: "Français" },
  { value: "de", label: "Deutsch" },
  { value: "it", label: "Italiano" },
  { value: "nl", label: "Nederlands" },
  { value: "pl", label: "Polski" },
  { value: "ru", label: "Русский" },
  { value: "uk", label: "Українська" },
  { value: "tr", label: "Türkçe" },
  { value: "ar", label: "العربية" },
  { value: "hi", label: "हिन्दी" },
  { value: "ja", label: "日本語" },
  { value: "ko", label: "한국어" },
  { value: "zh", label: "中文" },
];

/** The models worth showing for a language: English-only ones only for
 *  English (they hear every other language as English). */
export function modelsFor(models: readonly VoiceModel[], language: string): VoiceModel[] {
  return models.filter((m) => !m.englishOnly || language === "en");
}

function size(mb: number): string {
  return mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${mb} MB`;
}

/** The browser's voices, kept up to date: most browsers fill the list late. */
function useBrowserVoices(): VoiceLike[] {
  const synth = (window as any).speechSynthesis as SpeechSynthesis | undefined;
  const read = (): VoiceLike[] => {
    try {
      return synth?.getVoices?.() ?? [];
    } catch {
      return [];
    }
  };
  const [voices, setVoices] = useState(read);
  useEffect(() => {
    if (!synth?.addEventListener) return;
    const changed = () => setVoices(read());
    synth.addEventListener("voiceschanged", changed);
    return () => synth.removeEventListener("voiceschanged", changed);
  }, [synth]);
  return voices;
}

export function VoiceSettings({ state, actions }: { state: State; actions: Actions }) {
  const [host, setHost] = useState("local");
  const [voice, setVoice] = useState<VoiceInfo | null>(null);
  const [problem, setProblem] = useState("");
  const [reading, setReading] = useState<ReadingChoice>(loadReading);
  const voices = useBrowserVoices();
  const chosenHost = useRef(false);
  const asked = useRef(0);

  const load = async (target: string, change?: VoiceChange) => {
    const n = ++asked.current;
    try {
      const reply = await actions.voiceSettings(target, change);
      if (n !== asked.current) return;
      setVoice(reply.voice);
      setProblem(reply.error ?? "");
    } catch (e) {
      if (n !== asked.current) return;
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };

  // The first host that can transcribe, so a Mac whose own yardd has no
  // whisper opens on the server that does the work.
  useEffect(() => {
    if (!state.connected || chosenHost.current) return;
    chosenHost.current = true;
    const first = ++asked.current;
    void (async () => {
      const hosts = ["local", ...state.hosts.filter((h) => hostOnline(state, h.id)).map((h) => h.id)];
      for (const id of hosts) {
        try {
          const reply = await actions.voiceSettings(id);
          if (first !== asked.current) return;
          if (reply.voice.available) {
            setHost(id);
            setVoice(reply.voice);
            return;
          }
        } catch {
          // Try the next host.
        }
      }
      if (first === asked.current) void load("local");
    })();
  }, [state.connected]);

  // A download reports its progress through the status.
  const downloading = voice?.download?.file;
  useEffect(() => {
    if (!downloading) return;
    const timer = setInterval(() => void load(host), 1000);
    return () => clearInterval(timer);
  }, [downloading, host]);

  const changeHost = (next: string) => {
    setHost(next);
    setVoice(null);
    setProblem("");
    void load(next);
  };
  const changeReading = (next: ReadingChoice) => {
    setReading(next);
    if (!saveReading(next)) setProblem("Could not save the reading voice in this browser.");
  };
  const language = voice?.language ?? "en";
  const changeLanguage = (next: string) => {
    // The reading voice follows the language you speak.
    const keep = reading.voice && voicesFor(voices, next).some((v) => v.voiceURI === reading.voice);
    changeReading({ lang: next, ...(keep ? { voice: reading.voice } : {}) });
    void load(host, { language: next });
  };

  // An older Crew on that host answers without the lists.
  const knowsSettings = !!voice && Array.isArray(voice.models);
  const languages = LANGUAGES.some((l) => l.value === language) ? LANGUAGES : [...LANGUAGES, { value: language, label: language }];
  const models = knowsSettings ? modelsFor(voice.models, language) : [];
  const hidden = knowsSettings ? voice.models.length - models.length : 0;
  const inUse = voice?.available ? voice.model : null;
  const speaking = voicesFor(voices, language);
  const voiceOptions = [
    { value: "", label: "Browser default" },
    ...speaking.map((v) => ({ value: v.voiceURI, label: `${v.name} (${v.lang})${v.localService === false ? " · online" : ""}` })),
  ];
  const missing = voice && !voice.available ? voice.missing.filter((m) => m !== "a whisper model") : [];

  return (
    <section className="host-card voice-settings" aria-labelledby="settings-voice">
      <div className="settings-text">
        <h2 id="settings-voice">Voice</h2>
        <span className="muted small">
          Dictation and voice mode turn speech into words on the host, with a free whisper model that runs there:
          nothing goes to a cloud service. Choose the language you speak and the model per host; the reading voice is
          kept in this browser.
        </span>
      </div>
      <div className="row" role="group" aria-label="Voice host and language">
        <HostPicker state={state} value={host} onChange={changeHost} onAddHost={() => actions.go({ page: "hosts" })} />
        {knowsSettings && voice.fixed.language && <span>{languages.find((l) => l.value === language)?.label}</span>}
        {knowsSettings && !voice.fixed.language && (
          <SelectPicker label="Spoken language" value={language} options={languages} onChange={changeLanguage} />
        )}
      </div>
      {!voice && !problem && <span className="muted small">Asking {hostName(state, host)}…</span>}
      {voice && !knowsSettings && (
        <span className="muted small">{hostName(state, host)} runs an older Crew: update it to choose its voice model and language.</span>
      )}
      {knowsSettings && voice.fixed.language && (
        <span className="muted small">YARD_VOICE_LANGUAGE sets the language on this host.</span>
      )}
      {missing.length > 0 && (
        <span className="muted small">
          This host is missing {missing.join(" and ")}: run scripts/install-whisper.sh on it.
        </span>
      )}
      {knowsSettings && (
        <div className="settings-list voice-models" role="list" aria-label="Speech-to-text models">
          {models.map((m) => {
            const active = m.file === inUse;
            const fetching = voice.download?.file === m.file ? voice.download : null;
            const pct = fetching?.total ? Math.floor((fetching.received / fetching.total) * 100) : null;
            const failed = voice.downloadError?.file === m.file ? voice.downloadError.error : "";
            return (
              <div key={m.file} role="listitem" className={`settings-row voice-model${active ? " active" : ""}`}>
                <span className="settings-text">
                  <span className="voice-model-name">{m.name}</span>
                  <span className="muted small">
                    {[size(m.sizeMb), m.hint, m.englishOnly ? "English only" : null].filter(Boolean).join(" · ")}
                  </span>
                  {failed && <span className="voice-model-error small" role="alert">Download failed: {failed}</span>}
                </span>
                {fetching ? (
                  <span className="voice-progress" role="progressbar" aria-label={`Downloading ${m.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}>
                    <span className="voice-progress-bar" style={{ width: `${pct ?? 0}%` }} />
                    <span className="muted small">{pct === null ? "Starting…" : `${pct}%`}</span>
                  </span>
                ) : active ? (
                  <span className="muted small voice-in-use">In use</span>
                ) : m.installed ? (
                  <button className="btn" disabled={voice.fixed.model} aria-label={`Use ${m.name}`} onClick={() => void load(host, { model: m.file })}>
                    Use
                  </button>
                ) : (
                  <button className="btn" disabled={!!voice.download} aria-label={`Download ${m.name}`} onClick={() => void load(host, { download: m.file })}>
                    Download
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {hidden > 0 && <span className="muted small">English-only models are hidden while the language is not English.</span>}
      {knowsSettings && voice.fixed.model && <span className="muted small">YARD_WHISPER_MODEL sets the model on this host.</span>}
      <div className="settings-row">
        <span className="settings-text">
          <span className="voice-model-name">Reading voice</span>
          <span className="muted small">
            {speaking.length ? "Reads answers aloud in voice mode." : "This browser has no voices for this language; it reads with its default."}
          </span>
        </span>
        <SelectPicker
          label="Reading voice"
          value={reading.voice && speaking.some((v) => v.voiceURI === reading.voice) ? reading.voice : ""}
          options={voiceOptions}
          onChange={(uri) => changeReading({ ...(reading.lang ? { lang: reading.lang } : {}), ...(uri ? { voice: uri } : {}) })}
        />
      </div>
      {problem && <span className="muted small" role="status">{problem}</span>}
    </section>
  );
}

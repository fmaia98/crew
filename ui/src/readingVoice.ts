// The voice that reads answers aloud in voice mode, and the language it
// reads in: kept per browser, since the voices are the browser's own
// (`speechSynthesis.getVoices()`), unlike the host's speech-to-text model.

const KEY = "yard.voice.reading";

export interface ReadingChoice {
  /** A voice's `voiceURI`; none means the browser's default for `lang`. */
  voice?: string;
  /** The spoken language chosen in Settings (`pt`, `en`), so a default voice
   *  still reads Portuguese as Portuguese. Absent or `auto`: the browser's. */
  lang?: string;
}

/** The part of `SpeechSynthesisVoice` this uses. */
export interface VoiceLike {
  voiceURI: string;
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

export function loadReading(): ReadingChoice {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      ...(typeof saved.voice === "string" && saved.voice ? { voice: saved.voice } : {}),
      ...(typeof saved.lang === "string" && saved.lang ? { lang: saved.lang } : {}),
    };
  } catch {
    return {};
  }
}

export function saveReading(next: ReadingChoice): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

/** A voice's language code (`pt` for `pt-BR` or `pt_PT`). */
export function voiceLanguage(voice: VoiceLike): string {
  return voice.lang.toLowerCase().split(/[-_]/)[0] ?? "";
}

/** `pt-BR` and `pt_BR` alike, so the order does not hang on the spelling. */
const region = (voice: VoiceLike) => voice.lang.replace("_", "-").toLowerCase();

/** The voices that speak `language` (all of them for `auto`): on-device ones
 *  first, then by region and name, so the list reads the same each time. */
export function voicesFor<V extends VoiceLike>(voices: readonly V[], language: string): V[] {
  const wanted = !language || language === "auto" ? voices : voices.filter((v) => voiceLanguage(v) === language);
  return [...wanted].sort((a, b) =>
    Number(b.localService !== false) - Number(a.localService !== false)
    || region(a).localeCompare(region(b))
    || a.name.localeCompare(b.name));
}

/** What an utterance should be given: the chosen voice when the browser
 *  still has it (and its language), else just the chosen language. */
export function readingFor<V extends VoiceLike>(voices: readonly V[], choice: ReadingChoice): { voice?: V; lang?: string } {
  const voice = choice.voice ? voices.find((v) => v.voiceURI === choice.voice) : undefined;
  if (voice) return { voice, lang: voice.lang };
  return choice.lang && choice.lang !== "auto" ? { lang: choice.lang } : {};
}

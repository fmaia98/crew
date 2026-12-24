const KEY = "yard.voice.reading";

export interface ReadingChoice {
  voice?: string;
  lang?: string;
}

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

export function voiceLanguage(voice: VoiceLike): string {
  return voice.lang.toLowerCase().split(/[-_]/)[0] ?? "";
}

const region = (voice: VoiceLike) => voice.lang.replace("_", "-").toLowerCase();

export function voicesFor<V extends VoiceLike>(voices: readonly V[], language: string): V[] {
  const wanted = !language || language === "auto" ? voices : voices.filter((v) => voiceLanguage(v) === language);
  return [...wanted].sort(
    (a, b) => Number(b.localService !== false) - Number(a.localService !== false) || region(a).localeCompare(region(b)) || a.name.localeCompare(b.name),
  );
}

export function readingFor<V extends VoiceLike>(voices: readonly V[], choice: ReadingChoice): { voice?: V; lang?: string } {
  const voice = choice.voice ? voices.find((v) => v.voiceURI === choice.voice) : undefined;
  if (voice) return { voice, lang: voice.lang };
  return choice.lang && choice.lang !== "auto" ? { lang: choice.lang } : {};
}

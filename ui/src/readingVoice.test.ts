import { describe, expect, test } from "bun:test";
import { readingFor, voiceLanguage, voicesFor, type VoiceLike } from "./readingVoice";
import { LANGUAGES, modelsFor } from "./VoiceSettings";
import type { VoiceModel } from "./protocol";

const v = (name: string, lang: string, localService = true): VoiceLike => ({ voiceURI: `uri:${name}`, name, lang, localService });
const voices = [v("Samantha", "en-US"), v("Google português do Brasil", "pt-BR", false), v("Luciana", "pt-BR"), v("Joana", "pt_PT"), v("Monica", "es-ES")];

describe("reading voices", () => {
  test("a voice's language is its code without the region", () => {
    expect(voiceLanguage(v("x", "pt-BR"))).toBe("pt");
    expect(voiceLanguage(v("x", "pt_PT"))).toBe("pt");
    expect(voiceLanguage(v("x", "EN-gb"))).toBe("en");
  });

  test("Portuguese lists the Portuguese voices, on-device ones first", () => {
    expect(voicesFor(voices, "pt").map((x) => x.name)).toEqual(["Luciana", "Joana", "Google português do Brasil"]);
    expect(voicesFor(voices, "auto")).toHaveLength(voices.length);
    expect(voicesFor(voices, "ja")).toEqual([]);
  });

  test("the chosen voice reads in its own language, else the chosen language does", () => {
    expect(readingFor(voices, { voice: "uri:Luciana", lang: "pt" })).toEqual({ voice: voices[2], lang: "pt-BR" });
    // A voice the browser no longer has: the language still holds.
    expect(readingFor(voices, { voice: "uri:Gone", lang: "pt" })).toEqual({ lang: "pt" });
    expect(readingFor(voices, { lang: "auto" })).toEqual({});
    expect(readingFor(voices, {})).toEqual({});
  });
});

describe("voice settings", () => {
  const model = (file: string, englishOnly: boolean): VoiceModel => ({ file, name: file, sizeMb: 1, englishOnly, installed: false });
  const models = [model("ggml-small-q5_1.bin", false), model("ggml-small.en-q5_1.bin", true)];

  test("English-only models are offered for English alone", () => {
    expect(modelsFor(models, "en")).toHaveLength(2);
    expect(modelsFor(models, "pt").map((m) => m.file)).toEqual(["ggml-small-q5_1.bin"]);
    expect(modelsFor(models, "auto").map((m) => m.file)).toEqual(["ggml-small-q5_1.bin"]);
  });

  test("Portuguese is among the first languages, after Auto and English", () => {
    expect(LANGUAGES.slice(0, 3).map((l) => l.value)).toEqual(["auto", "en", "pt"]);
  });
});

import type { VoiceModel } from "@/shared/api";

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

export function modelsFor(models: readonly VoiceModel[], language: string): VoiceModel[] {
  return models.filter((m) => !m.englishOnly || language === "en");
}

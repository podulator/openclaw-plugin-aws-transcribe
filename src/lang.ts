/**
 * Map ISO 639-1 codes to Transcribe/BCP-47 language codes.
 */
const MAP: Record<string, string> = {
  en: "en-US",
  de: "de-DE",
  fr: "fr-FR",
  es: "es-ES",
  ja: "ja-JP",
  zh: "zh-CN",
  ar: "ar-SA",
  pt: "pt-BR",
  ru: "ru-RU",
  hi: "hi-IN",
};

export function mapIso6391ToBcp47(code?: string): { languageCode?: string; identifyLanguage: boolean } {
  if (!code) return { identifyLanguage: true };
  const lower = code.toLowerCase();
  const mapped = MAP[lower];
  if (mapped) return { languageCode: mapped, identifyLanguage: false };
  return { languageCode: undefined, identifyLanguage: true };
}

export default mapIso6391ToBcp47;

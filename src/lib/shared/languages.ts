export interface LanguageOption {
  /** Value stored in settings. */
  code: string;
  /** Endonym shown in the picker. */
  label: string;
  /** ISO 639-2/B, 639-2/T, and 639-1 forms found in media metadata. */
  aliases: string[];
}

export const COMMON_LANGUAGES: LanguageOption[] = [
  { code: "en", label: "English", aliases: ["eng"] },
  { code: "ja", label: "日本語", aliases: ["jpn"] },
  { code: "fr", label: "Français", aliases: ["fra", "fre"] },
  { code: "de", label: "Deutsch", aliases: ["deu", "ger"] },
  { code: "es", label: "Español", aliases: ["spa"] },
  { code: "it", label: "Italiano", aliases: ["ita"] },
  { code: "pt", label: "Português", aliases: ["por"] },
  { code: "ru", label: "Русский", aliases: ["rus"] },
  { code: "zh", label: "中文", aliases: ["zho", "chi"] },
  { code: "ko", label: "한국어", aliases: ["kor"] },
  { code: "hi", label: "हिन्दी", aliases: ["hin"] },
  { code: "ar", label: "العربية", aliases: ["ara"] },
  { code: "nl", label: "Nederlands", aliases: ["nld", "dut"] },
  { code: "pl", label: "Polski", aliases: ["pol"] },
  { code: "tr", label: "Türkçe", aliases: ["tur"] },
  { code: "sv", label: "Svenska", aliases: ["swe"] },
  { code: "da", label: "Dansk", aliases: ["dan"] },
  { code: "no", label: "Norsk", aliases: ["nor"] },
  { code: "fi", label: "Suomi", aliases: ["fin"] },
  { code: "cs", label: "Čeština", aliases: ["ces", "cze"] },
  { code: "el", label: "Ελληνικά", aliases: ["ell", "gre"] },
  { code: "he", label: "עברית", aliases: ["heb"] },
  { code: "th", label: "ไทย", aliases: ["tha"] },
  { code: "vi", label: "Tiếng Việt", aliases: ["vie"] },
  { code: "uk", label: "Українська", aliases: ["ukr"] },
  { code: "ro", label: "Română", aliases: ["ron", "rum"] },
  { code: "hu", label: "Magyar", aliases: ["hun"] },
];

/** True when a track's metadata language matches the stored preference. */
export function languageMatchesPreference(
  trackLanguage: string | null,
  preferred: string,
): boolean {
  if (!preferred) return false;
  const language = (trackLanguage ?? "").trim().toLowerCase();
  if (!language) return false;
  const option = COMMON_LANGUAGES.find((item) => item.code === preferred);
  if (!option) return false;
  if (language === option.code || language.startsWith(`${option.code}-`)) {
    return true;
  }
  if (language.startsWith(`${option.code}_`)) return true;
  return option.aliases.some(
    (alias) =>
      language === alias ||
      language.startsWith(`${alias}-`) ||
      language.startsWith(`${alias}_`),
  );
}

/** Matches a sidecar suffix such as `en`, `eng`, or `english`. */
export function languageTokenMatches(
  token: string,
  preferred: string,
): boolean {
  if (!preferred) return false;
  const value = token.trim().toLowerCase();
  if (!value) return false;
  const option = COMMON_LANGUAGES.find((item) => item.code === preferred);
  if (!option) return false;
  if (value === option.code || value.startsWith(option.code)) return true;
  if (value === option.label.toLowerCase()) return true;
  return option.aliases.some(
    (alias) => value === alias || value.startsWith(alias),
  );
}

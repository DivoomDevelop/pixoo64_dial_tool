import { astro, requestHelp } from "./astro.js";
import { pixoo } from "./pixoo.js";
import { common } from "./shared.js";
import {
  LANGUAGE_OPTIONS, LANGUAGE_STORAGE_KEY, DEFAULT_LANGUAGE_ENUM,
  normalizeLanguageEnum, getLocaleByLanguageEnum, detectLanguageByNavigator
} from "./languages.js";

export { LANGUAGE_OPTIONS };
let language = DEFAULT_LANGUAGE_ENUM;

export function resolveInitialLanguage(storage, systemLanguage) {
  try {
    const saved = normalizeLanguageEnum(storage?.getItem(LANGUAGE_STORAGE_KEY));
    if (saved) return saved;
    const previous = storage?.getItem("pixoo64-language");
    if (previous === "en" || previous === "zh") return detectLanguageByNavigator(previous);
  } catch {
    // Language selection is still usable if browser storage is disabled.
  }
  return detectLanguageByNavigator(systemLanguage);
}

export function setLanguage(value, storage) {
  language = normalizeLanguageEnum(value) || DEFAULT_LANGUAGE_ENUM;
  try {
    storage?.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // The chosen language applies immediately even without storage.
  }
  return language;
}

export function getLanguage() {
  return language;
}

export function getLocaleCode() {
  return getLocaleByLanguageEnum(language);
}

export function lookup(locale, key) {
  if (key.startsWith("help.")) {
    const field = key.slice(5);
    return requestHelp[locale]?.[field] ?? requestHelp["en-US"][field];
  }
  const catalogs = key.startsWith("pixoo.") ? pixoo : astro;
  const english = catalogs["en-US"][key];
  const selected = catalogs[locale]?.[key];
  if ((!selected || selected === english) && common[locale]?.[key]) return common[locale][key];
  return selected ?? english ?? catalogs["zh-CN"][key];
}

export function t(key, params = {}) {
  const message = lookup(getLocaleCode(), key) ?? key;
  return message.replace(/\{(\w+)\}/g, (token, name) => String(params[name] ?? token));
}

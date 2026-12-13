export const languageNames = { fr: 'Français', en: 'English', de: 'Deutsch' } as const
export type Lang = keyof typeof languageNames
export type Copy = Record<Lang, string>
export function tr(language: Lang, fr: string, en: string, de: string): string {
  return language === 'de' ? de : language === 'en' ? en : fr
}
export function chooseLanguage(...choices: (string | null | undefined)[]): Lang {
  for (const candidate of choices) {
    const code = candidate?.toLowerCase().split('-')[0]
    if (code === 'en' || code === 'fr' || code === 'de') return code
  }
  return 'fr'
}
const preference = 'lausanne-live-language'
export function initialLanguage(): Lang {
  let saved: string | null = null
  try {
    saved = localStorage.getItem(preference)
  } catch {
    /* storage restricted */
  }
  return chooseLanguage(new URLSearchParams(location.search).get('lang'), saved, ...navigator.languages)
}
export function saveLanguage(language: Lang) {
  try {
    localStorage.setItem(preference, language)
  } catch {
    /* URL still persists this choice */
  }
  const url = new URL(location.href)
  url.searchParams.set('lang', language)
  history.replaceState(history.state, '', url)
}
const bookmarks: Record<string, Copy> = {
  Gare: { fr: 'Gare', en: 'Station', de: 'Bahnhof' },
  'Gare de Lausanne': { fr: 'Gare de Lausanne', en: 'Lausanne station', de: 'Bahnhof Lausanne' },
  'Port d’Ouchy': { fr: 'Port d’Ouchy', en: 'Ouchy harbour', de: 'Hafen Ouchy' },
  Cathédrale: { fr: 'Cathédrale', en: 'Cathedral', de: 'Kathedrale' },
  'Musée Olympique': { fr: 'Musée Olympique', en: 'Olympic Museum', de: 'Olympisches Museum' },
  'Lac Léman': { fr: 'Lac Léman', en: 'Lake Geneva', de: 'Genfersee' },
  Léman: { fr: 'Léman', en: 'Lake Geneva', de: 'Genfersee' },
  'Pont Bessières': { fr: 'Pont Bessières', en: 'Bessières Bridge', de: 'Bessières-Brücke' },
}
export function bookmarkLabel(name: string, language: Lang) {
  return bookmarks[name]?.[language] ?? name
}
const errors: Record<string, Copy> = {
  forest: { fr: 'Arbres', en: 'Trees', de: 'Bäume' },
  terrain: { fr: 'Relief', en: 'Terrain', de: 'Gelände' },
  webgl: { fr: 'WebGL 2', en: 'WebGL 2', de: 'WebGL 2' },
  buildings: { fr: 'Bâtiments', en: 'Buildings', de: 'Gebäude' },
  roads: { fr: 'Routes', en: 'Roads', de: 'Strassen' },
  routes: { fr: 'Lignes', en: 'Routes', de: 'Linien' },
  radar: { fr: 'Radar', en: 'Radar', de: 'Radar' },
  clouds: { fr: 'Nuages', en: 'Clouds', de: 'Wolken' },
}
export function errorLabel(id: string, language: Lang) {
  return errors[id]?.[language] ?? tr(language, 'Données 3D', '3D data', '3D-Daten')
}
export function numberText(value: number, lang: Lang, digits?: number) {
  return value.toLocaleString(lang + '-CH', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}
export function sourceCount(n: number, language: Lang) {
  const singular = new Intl.PluralRules(language + '-CH').select(n) === 'one'
  return (
    numberText(n, language) +
    ' ' +
    (singular
      ? tr(language, 'source active', 'active source', 'aktive Quelle')
      : tr(language, 'sources actives', 'active sources', 'aktive Quellen'))
  )
}
export function provider(name: string, language: Lang) {
  return name
    .replace('MétéoSuisse', tr(language, 'MétéoSuisse', 'MeteoSwiss', 'MeteoSchweiz'))
    .replace('OFEV', tr(language, 'OFEV', 'FOEN', 'BAFU'))
}

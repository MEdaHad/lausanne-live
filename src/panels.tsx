import { tr, provider, numberText, bookmarkLabel, type Lang, type Copy } from './i18n'
import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  BusFront,
  Waves,
  CloudSun,
  Bike,
  CarFront,
  Trees,
  ChevronRight,
  LocateFixed,
  Play,
  Pause,
  Radio,
  ArrowRight,
  X,
  MapPin,
  CalendarClock,
} from 'lucide-react'
import {
  age,
  feedKey,
  time,
  visible,
  movement,
  type Sources,
  type Key,
  type Feed,
  type Layers,
  type Layer,
  type Vehicle,
  type Bike as Cycle,
} from './data'
import { modes, type Picked } from './overlay'
import type { City } from './map'

export const systems = {
  transport: {
    icon: BusFront,
    label: { fr: 'Transports', en: 'Transport', de: 'ÖV' },
    layers: ['train', 'bus', 'metro', 'boat', 'air', 'lines', 'estimated', 'scheduled'],
  },
  lake: { icon: Waves, label: { fr: 'Lac', en: 'Lake', de: 'See' }, layers: ['lake', 'lexplore', 'boat'] },
  weather: {
    icon: CloudSun,
    label: { fr: 'Météo', en: 'Weather', de: 'Wetter' },
    layers: ['station', 'radar', 'clouds'],
  },
  bikes: { icon: Bike, label: { fr: 'Vélos', en: 'Bikes', de: 'Velos' }, layers: ['lime', 'bikes'] },
  traffic: { icon: CarFront, label: { fr: 'Trafic', en: 'Traffic', de: 'Verkehr' }, layers: ['traffic'] },
  forest: { icon: Trees, label: { fr: 'Arbres', en: 'Trees', de: 'Bäume' }, layers: ['forest'] },
} as const
export type Group = keyof typeof systems
export const groups = Object.keys(systems) as Group[]
const labels: Record<Layer, Copy & { color: string }> = {
  bus: {
    fr: 'Bus et trolleybus',
    en: 'Buses and trolleybuses',
    de: 'Busse und Trolleybusse',
    color: '#0a77c5',
  },
  train: {
    fr: 'Trains · CFF et LEB',
    en: 'Trains · SBB and LEB',
    de: 'Züge · SBB und LEB',
    color: '#dc3844',
  },
  metro: { fr: 'Métros m1 et m2', en: 'Metro m1 and m2', de: 'Metro m1 und m2', color: '#a33398' },
  air: { fr: 'Avions · ADS-B', en: 'Aircraft · ADS-B', de: 'Flugzeuge · ADS-B', color: '#e08e1e' },
  boat: { fr: 'Bateaux CGN', en: 'CGN ferries', de: 'CGN-Schiffe', color: '#047d91' },
  lines: { fr: 'Tracés schématiques', en: 'Schematic routes', de: 'Schematische Linien', color: '#c64487' },
  estimated: {
    fr: 'Positions estimées',
    en: 'Estimated positions',
    de: 'Geschätzte Positionen',
    color: '#377aac',
  },
  scheduled: { fr: 'Horaire théorique', en: 'Scheduled only', de: 'Nur Fahrplan', color: '#ab804b' },
  station: { fr: 'Station de Pully', en: 'Pully station', de: 'Station Pully', color: '#e99b21' },
  radar: { fr: 'Radar · carte', en: 'Rain radar · map', de: 'Regenradar · Karte', color: '#266dd9' },
  clouds: {
    fr: 'Nuages bas · prévision',
    en: 'Low cloud forecast',
    de: 'Tiefe Wolken · Prognose',
    color: '#9aabbf',
  },
  lake: { fr: 'Niveau · St-Prex', en: 'Level · St-Prex', de: 'Pegel · St-Prex', color: '#1086ab' },
  lexplore: {
    fr: 'Température · LéXPLORE',
    en: 'Temperature · LéXPLORE',
    de: 'Temperatur · LéXPLORE',
    color: '#047590',
  },
  lime: {
    fr: 'Lime · Lausanne Région',
    en: 'Lime · Lausanne Région',
    de: 'Lime · Lausanne Région',
    color: '#60a224',
  },
  bikes: {
    fr: 'Donkey Republic · EPFL',
    en: 'Donkey Republic · EPFL',
    de: 'Donkey Republic · EPFL',
    color: '#e78429',
  },
  traffic: {
    fr: 'Circulation · TomTom',
    en: 'Traffic flow · TomTom',
    de: 'Verkehrsfluss · TomTom',
    color: '#bc6726',
  },
  forest: { fr: 'Couronnes LiDAR', en: 'LiDAR crowns', de: 'LiDAR-Baumkronen', color: '#508355' },
}
const messages: Record<string, Copy> = {
  loading: { fr: 'Connexion…', en: 'Connecting…', de: 'Verbindungsaufbau…' },
  unavailable: { fr: 'Indisponible', en: 'Unavailable', de: 'Nicht verfügbar' },
  key: { fr: 'Accès requis', en: 'Access required', de: 'Zugang erforderlich' },
  timeout: { fr: 'Délai dépassé', en: 'Timed out', de: 'Zeitüberschreitung' },
  network: { fr: 'Hors ligne', en: 'Offline', de: 'Offline' },
  invalid: { fr: 'Données invalides', en: 'Invalid data', de: 'Ungültige Daten' },
  stale: { fr: 'Données anciennes', en: 'Stale data', de: 'Veraltete Daten' },
  coverage: { fr: 'Aucune couverture', en: 'No coverage', de: 'Keine Abdeckung' },
  measured: { fr: 'Mesure', en: 'Measured', de: 'Messung' },
  estimated: { fr: 'Position estimée', en: 'Estimated position', de: 'Geschätzte Position' },
  scheduled: { fr: 'Horaire théorique', en: 'Scheduled only', de: 'Nur Fahrplan' },
  forecast: { fr: 'Prévision', en: 'Forecast', de: 'Prognose' },
  historical: { fr: 'Historique', en: 'Historical', de: 'Archiv' },
  ok: { fr: 'Disponible', en: 'Available', de: 'Verfügbar' },
}
export const msg = (key: string, lang: Lang) =>
  messages[key]?.[lang] ??
  (/^HTTP \d{3}$/.test(key) ? messages.unavailable[lang] + ' · ' + key : messages.unavailable[lang])
export function Ext({ url, children }: { url: string; children: ReactNode }) {
  return (
    <a className="ext" href={url} target="_blank" rel="noopener noreferrer">
      {children}
      <ArrowUpRight size={14} />
    </a>
  )
}
export function Head({ title, close, lang }: { title: string; close: () => void; lang: Lang }) {
  return (
    <div className="panel-head">
      <h2>{title}</h2>
      <button className="icon" aria-label={tr(lang, 'Fermer', 'Close', 'Schliessen')} onClick={close}>
        <X size={19} />
      </button>
    </div>
  )
}
function DataRow({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="data-row">
      <span>{name}</span>
      <strong>{children}</strong>
    </div>
  )
}
function Mini({ feed, lang, t }: { feed?: Feed; lang: Lang; t: number }) {
  if (!feed) return <>…</>
  return (
    <>
      {feed.status !== 'ok' && msg(feed.status, lang)}
      {feed.status !== 'ok' && feed.data ? ' · ' : ''}
      {feed.data && age(feed.data.at, t, lang)}
    </>
  )
}
function Level({ s, lang, t }: { s: Sources; lang: Lang; t: number }) {
  const data = s.lake?.data
  if (!data) return <p>{msg('unavailable', lang)}</p>
  const { level, change, history } = data,
    low = Math.min(...history),
    high = Math.max(...history)
  const points = history
    .map((v, i) =>
      [(i / (history.length - 1)) * 270, 48 - (42 * (v - low)) / Math.max(0.005, high - low)].join(','),
    )
    .join(' ')
  return (
    <div className="water-card">
      <small>
        {provider('OFEV', lang)} · ST-PREX 2027 · {time(data.at, lang)}
      </small>
      <div className="level">
        <b>{numberText(level, lang, 3)} m</b>
        <span>
          {change == null
            ? '—'
            : (data.changeReference === 'mean10min' ? '≈ ' : '') +
              (change > 0 ? '+' : '') +
              numberText(change, lang, 1) +
              ' cm'}{' '}
          / 24 h
        </span>
      </div>
      {history.length > 1 && (
        <svg
          viewBox="0 0 270 55"
          role="img"
          aria-label={tr(lang, 'Dernières 24 heures', 'Last 24 hours', 'Letzte 24 Stunden')}
        >
          <polygon fill="#1377ad20" points={'0,55 ' + points + ' 270,55'} />
          <polyline fill="none" stroke="#1377ad" strokeLinejoin="round" strokeWidth="1.8" points={points} />
        </svg>
      )}
      <small>
        {tr(
          lang,
          'Référence régionale pour Ouchy · surface fixe',
          'Regional reference for Ouchy · fixed surface',
          'Regionaler Referenzwert für Ouchy · feste Oberfläche',
        )}{' '}
        · <Mini feed={s.lake} lang={lang} t={t} />
      </small>
    </div>
  )
}
type Shared = { s: Sources; lang: Lang; t: number }
export function SourcesPanel({ s, lang, t }: { s: Sources; lang: Lang; t: number }) {
  return (
    <>
      {Object.entries(s).map(([k, f]) => (
        <details key={k} className="provider">
          <summary>
            <i className={'dot ' + (f.live ? 'green' : f.status === 'ok' ? 'blue' : 'grey')} />
            <span>
              {provider(f.info.provider, lang)}
              <small>
                {f.live
                  ? tr(lang, 'À jour', 'Current', 'Aktuell')
                  : f.status === 'ok'
                    ? msg(f.info.kind === 'forecast' ? 'forecast' : 'ok', lang)
                    : msg(f.status, lang)}{' '}
                {f.data && ' · ' + age(f.data.at, t, lang)}
              </small>
            </span>
            <ChevronRight size={15} />
          </summary>
          <div className="metadata">
            <DataRow name={tr(lang, 'Couverture', 'Coverage', 'Abdeckung')}>
              {bookmarkLabel(f.info.area, lang)}
            </DataRow>
            <DataRow name={tr(lang, 'Dernier succès', 'Last success', 'Letzter Erfolg')}>
              {f.success ? time(f.success, lang) : '—'}
            </DataRow>
            <DataRow name={tr(lang, 'Observation / calcul', 'Observation / run', 'Messung / Berechnung')}>
              {f.data ? time(f.data.at, lang) : '—'}
            </DataRow>
            {k === 'transit' && s.transit?.data && (
              <>
                <DataRow name={tr(lang, 'Tableaux en ligne', 'Live boards', 'Aktuelle Abfahrtstafeln')}>
                  {11 - s.transit.data.missing.length} / 11
                </DataRow>
                {s.transit.data.feedVersion && (
                  <DataRow name={tr(lang, 'Horaire', 'Timetable', 'Fahrplan')}>
                    {s.transit.data.feedVersion}
                  </DataRow>
                )}
                <DataRow name="GTFS-RT direct">
                  {s.transit.data.direct === 'disabled' ? msg('key', lang) : msg(s.transit.data.direct, lang)}
                </DataRow>
              </>
            )}
            <DataRow name={tr(lang, 'Intervalle / validité', 'Refresh / expiry', 'Intervall / Gültigkeit')}>
              {f.info.interval} s / {f.info.limit} s
            </DataRow>
            <DataRow name={tr(lang, 'Accès', 'Access', 'Zugang')}>
              {f.info.auth === 'key'
                ? 'TomTom API'
                : f.info.auth === 'optional'
                  ? tr(lang, 'Clé facultative', 'Optional key', 'Optionaler Schlüssel')
                  : tr(lang, 'Public', 'Public', 'Öffentlich')}
            </DataRow>
            <p>
              {f.info.parser} · {provider(f.info.license, lang)}
            </p>
            <Ext url={f.info.docs}>{tr(lang, 'Documentation', 'Documentation', 'Dokumentation')}</Ext>
          </div>
        </details>
      ))}
      <p>
        {tr(
          lang,
          'Seules les mesures locales récentes et les prévisions temps réel des transports sont comptées. Modèles météo, liens et relevés statiques sont exclus.',
          'Only fresh, independent local observations and real-time predictions count. Model forecasts, links and surveys are excluded.',
          'Nur neue, unabhängige lokale Messungen und Echtzeitprognosen zählen. Modellprognosen und Vermessungen sind ausgeschlossen.',
        )}
      </p>
      <Ext url={'/credits.html?lang=' + lang}>
        {tr(lang, 'Crédits et licences', 'Credits and licences', 'Quellen und Lizenzen')}
      </Ext>
    </>
  )
}
export type PanelProps = Shared & {
  group: Group
  l: Layers
  toggle: (k: Layer, n: number) => void
  city: City
  pick: (p: Picked) => void
  vehicles: Vehicle[]
  index: number
  setIndex: (n: number) => void
}
export function GroupPanel({
  s,
  lang,
  t,
  group,
  l,
  toggle,
  city,
  pick,
  vehicles,
  index,
  setIndex,
}: PanelProps) {
  const weather = s.station?.data,
    water = s.lexplore?.data,
    boards = s.transit?.data?.boards ?? []
  const frames = s.radar?.data?.frames ?? []
  const [play, setPlay] = useState(false)
  const i = index < 0 ? frames.length - 1 : Math.min(index, frames.length - 1)
  const frame = frames[i]
  useEffect(() => {
    if (!play || !l.radar || !frames.length) return
    const timer = setTimeout(() => setIndex((i + 1) % frames.length), 700)
    return () => clearTimeout(timer)
  }, [play, i, l.radar, frames.length, setIndex])
  const active = vehicles.filter((v) => visible(v, l) && movement(v, t))
  const headTo = (item: Cycle) => {
    city.locate(item.lon, item.lat, 470)
    pick({ type: 'bike', item })
  }
  return (
    <>
      {group === 'transport' && s.transit?.data?.static && (
        <p>
          {tr(
            lang,
            'Service des départs indisponible. Horaires théoriques locaux, perturbations potentiellement absentes.',
            'Station service unavailable. Scheduled departures from the local timetable. Disruptions may be missing.',
            'Abfahrtsdienst nicht verfügbar. Die Zeiten stammen aus dem lokalen Fahrplan. Störungen können fehlen.',
          )}{' '}
          · GTFS {s.transit.data.feedVersion}
        </p>
      )}
      {group === 'lake' && <Level s={s} lang={lang} t={t} />}
      {group === 'weather' && weather && (
        <div className="conditions">
          <b>{numberText(weather.temperature, lang, 1)} °C</b>
          <small>
            Pully · {time(weather.at, lang)} · <Mini feed={s.station} t={t} lang={lang} />
          </small>
          <DataRow name={tr(lang, 'Pluie · 10 min', 'Rain · 10 min', 'Regen · 10 Min.')}>
            {weather.rain == null ? '—' : numberText(weather.rain, lang)} mm
          </DataRow>
          <DataRow name={tr(lang, 'Vent', 'Wind', 'Wind')}>
            {weather.wind == null ? '—' : numberText(weather.wind, lang)} km/h
          </DataRow>
          <DataRow name={tr(lang, 'Humidité', 'Humidity', 'Luftfeuchtigkeit')}>
            {weather.humidity ?? '—'} %
          </DataRow>
        </div>
      )}
      {systems[group].layers.map((k) => {
        const f = feedKey(k),
          feed = f ? s[f] : undefined
        const title = labels[k][lang]
        return (
          <div key={k} className="layer">
            <div className="layer-row">
              <i className="dot" style={{ background: labels[k].color }} />
              <div>
                {title}
                <small>{f ? <Mini feed={feed} lang={lang} t={t} /> : 'swissSURFACE3D · 2025'}</small>
              </div>
              {k !== 'clouds' && (
                <button
                  className="switch"
                  role="switch"
                  aria-checked={!!l[k]}
                  aria-label={title}
                  data-layer={k}
                  onClick={() => toggle(k, l[k] ? 0 : k === 'radar' ? 78 : 100)}
                />
              )}
            </div>
            {k !== 'clouds' && !!l[k] && k !== 'scheduled' && k !== 'estimated' && (
              <input
                type="range"
                min="1"
                max="100"
                aria-label={tr(lang, 'Opacité ', 'Opacity ', 'Deckkraft ') + title}
                value={l[k]}
                onChange={(e) => toggle(k, +e.target.value)}
              />
            )}
            {k === 'radar' && (
              <small>
                {tr(
                  lang,
                  'Visible uniquement en mode Carte',
                  'Shown only in Map mode',
                  'Nur im Kartenmodus sichtbar',
                )}
              </small>
            )}
            {k === 'radar' && !!l[k] && frame && (
              <div className="radar-controls">
                <div className="inline">
                  <button
                    aria-label={tr(lang, 'Animer', 'Animate', 'Abspielen')}
                    onClick={() => setPlay(!play)}
                  >
                    {play ? <Pause size={16} /> : <Play size={16} />}
                  </button>
                  <b>{time(frame.at, lang)}</b>
                  <input
                    type="range"
                    aria-label={tr(lang, 'Heure du radar', 'Radar time', 'Radarzeit')}
                    min="0"
                    max={frames.length - 1}
                    value={i}
                    onChange={(e) => {
                      setPlay(false)
                      setIndex(+e.target.value)
                    }}
                  />
                  <button
                    onClick={() => {
                      setPlay(false)
                      setIndex(-1)
                    }}
                  >
                    {tr(lang, 'Actuel', 'Now', 'Jetzt')}
                  </button>
                </div>
                <div className="gradient" />
                <div className="scale">
                  <span>0</span>
                  <span>1</span>
                  <span>3</span>
                  <span>10</span>
                  <span>30+</span>
                  <span>mm/h</span>
                </div>
                <small>
                  {index >= 0 && i < frames.length - 1 ? msg('historical', lang) + ' · ' : ''}Lausanne ·{' '}
                  {frame.rate == null ? '—' : numberText(frame.rate, lang, 2)} mm/h
                </small>
              </div>
            )}
            {k === 'clouds' && s.clouds?.data && (
              <small>
                {numberText(s.clouds.data.cover, lang)}% ·{' '}
                {tr(lang, 'Modèle valable à', 'Model valid at', 'Modell gültig um')}{' '}
                {time(s.clouds.data.validAt, lang)}
              </small>
            )}
            {k === 'air' && !!l.air && (
              <small>
                {tr(lang, 'Instantané toutes les', 'Snapshot every', 'Aufnahme alle')}{' '}
                {s.air?.info.interval ?? 190} s ·{' '}
                {tr(lang, 'visible 45 s', 'shown for 45 s', '45 s sichtbar')}
              </small>
            )}
            {k === 'lexplore' && water && (
              <button
                className="row-link"
                onClick={() => {
                  toggle('lexplore', 100)
                  pick({ type: 'lexplore' })
                }}
              >
                {numberText(water.temperature, lang, 1)} °C · Pully · {water.depth} m{' '}
                <ChevronRight size={16} />
              </button>
            )}
            {k === 'lake' && (
              <button
                className="row-link"
                onClick={() => {
                  toggle('lake', 100)
                  pick({ type: 'lake' })
                }}
              >
                <MapPin size={15} />
                {tr(lang, 'Localiser la station', 'Locate gauge', 'Messstation anzeigen')}
                <ChevronRight size={16} />
              </button>
            )}
          </div>
        )
      })}
      {group === 'forest' && (
        <>
          <h3>
            {numberText(57377, lang)}{' '}
            {tr(lang, 'couronnes déduites', 'inferred crowns', 'geschätzte Baumkronen')}
          </h3>
          <p>
            {tr(
              lang,
              'Échantillon régional de 26 km². Hauteurs et rayons déduits des relevés laser aériens de 2025. Plusieurs couronnes peuvent former une seule zone.',
              'Regional sample covering 26 km². Heights and radii inferred from 2025 airborne laser scans. Several crowns can merge into a single patch.',
              'Die regionale Stichprobe umfasst 26 km². Höhe und Radius basieren auf Laserscans von 2025. Mehrere Kronen können als eine einzige Fläche erscheinen.',
            )}
          </p>
          <small>© swisstopo · swissSURFACE3D</small>
        </>
      )}
      {group === 'traffic' && (
        <>
          <p>
            {tr(
              lang,
              'Vitesse rapportée à la vitesse fluide. Les axes sans mesure restent neutres.',
              'Speed relative to free flow. Unsampled streets stay neutral.',
              'Geschwindigkeit im Vergleich zu freiem Verkehr. Strassen ohne Messwerte bleiben neutral.',
            )}
          </p>
          <div className="flow-key">
            {['≥75%', '45–75%', '<45%', tr(lang, 'Fermé', 'Closed', 'Gesperrt')].map((k, i) => (
              <span key={k} style={{ borderColor: ['#008996', '#e99509', '#d34613', '#ad3586'][i] }}>
                {k}
              </span>
            ))}
          </div>
          {s.traffic?.status !== 'ok' && (
            <p>
              {tr(
                lang,
                'Le flux TomTom requiert une clé sous licence. Aucune vitesse affichée.',
                'TomTom flow requires a licensed API key. No speeds are displayed.',
                'Für TomTom braucht es einen lizenzierten API-Schlüssel. Es werden keine Geschwindigkeiten angezeigt.',
              )}
            </p>
          )}
        </>
      )}
      {group === 'bikes' && (
        <>
          <p>
            {tr(
              lang,
              'Lime utilise des zones de stationnement. Le réseau du campus EPFL est distinct. Un tiret indique une disponibilité inconnue. Les chiffres gris sont anciens.',
              'Lime uses designated parking areas. EPFL is a separate campus network. A dash indicates unknown availability. Grey counts are stale.',
              'Lime nutzt markierte Abstellflächen. Der EPFL-Campus hat ein eigenes Netz. Ein Strich steht für unbekannte Verfügbarkeit, graue Zahlen sind veraltet.',
            )}
          </p>
          {(['lime', 'bikes'] as const).map((key) => {
            const d = s[key]?.data
            return (
              d && (
                <div key={key}>
                  <h3>
                    {d.network} · {d.items.length}
                  </h3>
                  {d.items.map((b) => (
                    <button
                      key={b.id}
                      className="list-item"
                      onClick={() => {
                        toggle(key, 100)
                        headTo(b)
                      }}
                    >
                      <Bike size={16} />
                      {b.name}
                      <span>
                        {b.available ?? '—'} · {age(b.at, t, lang)}
                      </span>
                    </button>
                  ))}
                </div>
              )
            )
          })}
        </>
      )}
      {group === 'transport' && (
        <>
          <h3>
            {tr(lang, 'Sur la carte', 'On the map', 'Auf der Karte')} · {active.length}
          </h3>
          <div className="trip-list">
            {active.map((v) => {
              const Icon = modes[v.kind]
              return (
                <button
                  key={v.id}
                  className="list-item trip"
                  onClick={() => pick({ type: 'vehicle', item: v })}
                >
                  <Icon size={16} />
                  <b>{v.name}</b>
                  <span>{v.direction ?? v.altitude + ' m'}</span>
                  <ChevronRight size={16} />
                </button>
              )
            })}
          </div>
        </>
      )}
      {(group === 'transport' || group === 'lake') && (
        <>
          <h3>{tr(lang, 'Départs', 'Departures', 'Abfahrten')}</h3>
          {boards
            .filter((b) => group === 'transport' || b.kind === 'boat')
            .map((b) => (
              <button key={b.id} className="list-item" onClick={() => pick({ type: 'board', item: b })}>
                <CalendarClock size={16} />
                {b.name}
                <ChevronRight size={16} />
              </button>
            ))}
        </>
      )}
    </>
  )
}
export function title(p: Picked, lang: Lang) {
  return 'item' in p
    ? bookmarkLabel(p.item.name, lang)
    : p.type === 'lake'
      ? bookmarkLabel('Lac Léman', lang) + ' · St-Prex'
      : p.type === 'station'
        ? 'Pully'
        : tr(lang, 'LéXPLORE · Eau', 'LéXPLORE · Water', 'LéXPLORE · Wasser')
}
export function Inspector({
  s,
  lang,
  t,
  p,
  close,
  follow,
  setFollow,
  canRide = false,
  onDeparture,
  onAlternate,
}: {
  p: Picked
  close: () => void
  follow: boolean
  setFollow: () => void
  onDeparture?: (id: string) => void
  canRide?: boolean
  onAlternate?: () => void
} & Shared) {
  const k: Key =
    p.type === 'vehicle' && p.item.kind === 'air'
      ? 'air'
      : p.type === 'vehicle' || p.type === 'board'
        ? 'transit'
        : p.type === 'segment'
          ? 'traffic'
          : p.type === 'bike'
            ? s.lime?.data?.items.some((i) => i.id === p.item.id)
              ? 'lime'
              : 'bikes'
            : p.type
  const f = s[k]
  const at = 'item' in p ? p.item.at : f?.data?.at
  return (
    <>
      {p.type === 'lake' && <Level s={s} lang={lang} t={t} />}
      {p.type === 'vehicle' && (
        <>
          <div className="status-tag">
            {!movement(p.item, t) ? msg('stale', lang) : msg(p.item.status, lang)}
          </div>
          {p.item.direction && (
            <DataRow name={tr(lang, 'Direction', 'To', 'Ziel')}>{p.item.direction}</DataRow>
          )}
          {p.item.next && (
            <DataRow name={tr(lang, 'Prochain arrêt', 'Next stop', 'Nächster Halt')}>
              {p.item.calls?.find(([a]) => a >= t)?.[1] ?? p.item.next}
            </DataRow>
          )}
          {p.item.altitude != null && (
            <>
              <DataRow name="WGS84">{p.item.altitude} m</DataRow>
              <DataRow name={tr(lang, 'Vitesse', 'Speed', 'Geschwindigkeit')}>{p.item.speed} m/s</DataRow>
              <DataRow name={tr(lang, 'Cap vrai', 'True heading', 'Rechtweisender Kurs')}>
                {p.item.heading ?? '—'}°
              </DataRow>
              <DataRow name={tr(lang, 'Route', 'Track', 'Flugrichtung')}>{p.item.track}°</DataRow>
            </>
          )}
          {!canRide && (
            <>
              <p>
                {tr(
                  lang,
                  'Aucun tracé vérifié pour ce service.',
                  'No verified route for this service.',
                  'Für diese Fahrt liegt keine geprüfte Strecke vor.',
                )}
              </p>
              {onAlternate && (
                <button className="action" onClick={onAlternate}>
                  {tr(lang, 'Choisir une simulation', 'Choose a simulated ride', 'Simulierte Fahrt wählen')}
                </button>
              )}
            </>
          )}
          {canRide && movement(p.item, t) && (
            <button className="action" onClick={setFollow}>
              <LocateFixed size={16} />
              {follow
                ? tr(lang, 'Arrêter le suivi', 'Stop following', 'Folgen beenden')
                : tr(lang, 'Suivre', 'Follow', 'Folgen')}
            </button>
          )}
        </>
      )}
      {p.type === 'bike' && (
        <>
          <p>
            {p.item.virtual == null
              ? tr(lang, 'Vélo signalé', 'Reported bike', 'Gemeldetes Velo')
              : p.item.virtual
                ? tr(lang, 'Zone de stationnement', 'Designated parking area', 'Markierte Abstellfläche')
                : tr(lang, 'Station avec bornes', 'Docking station', 'Station mit Halterungen')}
          </p>
          <DataRow name={tr(lang, 'Disponibles', 'Available', 'Verfügbar')}>
            {p.item.available ?? '—'}
          </DataRow>
          <DataRow name={tr(lang, 'Électriques', 'Electric', 'E-Bikes')}>{p.item.ebikes ?? '—'}</DataRow>
          <DataRow name={tr(lang, 'Retours', 'Returns', 'Rückgabe')}>
            {p.item.returning === false
              ? tr(lang, 'Fermés', 'Closed', 'Geschlossen')
              : (p.item.returns ?? '—')}
          </DataRow>
          {p.item.closed && <p>{tr(lang, 'Location fermée', 'Rentals closed', 'Ausleihe geschlossen')}</p>}
          {(!at || t - at > 900) && <p>{msg(at ? 'stale' : 'unavailable', lang)}</p>}
        </>
      )}
      {p.type === 'board' && (
        <>
          {p.item.departures
            .filter((d) => d.at >= t)
            .slice(0, 12)
            .map((d, i) => (
              <div className="departure" key={i}>
                <b>{time(d.at, lang)}</b>
                <div>
                  {d.name} <ArrowRight size={11} /> {d.direction}
                  <small>
                    {d.cancelled
                      ? tr(lang, 'Supprimé', 'Cancelled', 'Fällt aus')
                      : d.status === 'scheduled'
                        ? msg('scheduled', lang)
                        : tr(lang, 'Prévu', 'Predicted', 'Prognose') +
                          (d.delay ? ' · ' + (d.delay > 0 ? '+' : '') + d.delay + ' min' : '')}
                    {d.platform ? ' · ' + tr(lang, 'Voie ', 'Platform ', 'Gleis ') + d.platform : ''}
                  </small>
                </div>
                {d.matched && !d.cancelled && onDeparture && (
                  <button
                    className="boardRide"
                    aria-label={tr(lang, 'Voir le trajet', 'View journey', 'Fahrt ansehen') + ' ' + d.name}
                    onClick={() => onDeparture(d.id)}
                  >
                    <ArrowRight size={17} />
                  </button>
                )}
              </div>
            ))}
          {!p.item.departures.some((d) => d.at >= t) && (
            <p>
              {tr(
                lang,
                'Aucun départ publié sur cette période.',
                'No published departures in this window.',
                'Keine veröffentlichten Abfahrten in diesem Zeitraum.',
              )}
            </p>
          )}
        </>
      )}
      {p.type === 'lexplore' && s.lexplore?.data && (
        <>
          <DataRow name={tr(lang, 'Température de l’eau', 'Water temperature', 'Wassertemperatur')}>
            {numberText(s.lexplore.data.temperature, lang, 2)} °C
          </DataRow>
          <DataRow name={tr(lang, 'Profondeur', 'Depth', 'Tiefe')}>{s.lexplore.data.depth} m</DataRow>
          <p>
            {tr(
              lang,
              'Au large de Pully · mesures traitées',
              'Off Pully · processed observations',
              'Vor Pully · verarbeitete Messwerte',
            )}
          </p>
        </>
      )}
      {p.type === 'station' && s.station?.data && (
        <DataRow name={tr(lang, 'Température de l’air', 'Air temperature', 'Lufttemperatur')}>
          {numberText(s.station.data.temperature, lang)} °C
        </DataRow>
      )}
      {p.type === 'segment' && (
        <>
          <DataRow name={tr(lang, 'Vitesse / fluide', 'Speed / free flow', 'Tempo / freier Verkehr')}>
            {p.item.closed ? '×' : p.item.speed + ' / ' + p.item.free + ' km/h'}
          </DataRow>
          <DataRow name={tr(lang, 'Confiance', 'Confidence', 'Zuverlässigkeit')}>{p.item.confidence}</DataRow>
        </>
      )}
      <div className="source-foot">
        <div>
          <Radio size={13} />{' '}
          {k === 'transit' && s.transit?.data?.static
            ? tr(lang, 'Calculé', 'Calculated', 'Berechnet')
            : p.type === 'board' || (p.type === 'vehicle' && k === 'transit') || p.type === 'segment'
              ? tr(lang, 'Reçu', 'Retrieved', 'Abgerufen')
              : tr(lang, 'Mesuré', 'Observed', 'Gemessen')}{' '}
          {at ? time(at, lang) : '—'} · {age(at, t, lang)}
        </div>
        {f?.stale && <p>{msg('stale', lang)}</p>}
        {f && <Ext url={f.info.docs}>{provider(f.info.provider, lang)}</Ext>}
      </div>
    </>
  )
}

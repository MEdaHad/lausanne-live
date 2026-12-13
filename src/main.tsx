import { subscribe } from './feed'
import { walk } from './walk'
import { Ride, type Trip, type Lens, fleet } from './transport'
import { useService, Picker, LineView, ServiceStrip } from './live'
import { dictionaries } from './kit/labels.mjs'
import {
  BusFront,
  TramFront,
  TrainFrontTunnel,
  Footprints,
  Map as MapIcon,
  Compass,
  ShipWheel,
  ArrowRight,
  CloudSun,
  CloudRain,
  Radar,
  CarFront,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  Anchor,
  Building2,
  Check,
  ChevronDown,
  Church,
  Clock3,
  Cross,
  Flag,
  GraduationCap,
  Layers3,
  MapPin,
  Maximize,
  Minimize,
  Minus,
  Moon,
  Mountain,
  Plane,
  Play,
  Plus,
  Search,
  Share2,
  Square,
  Sun,
  SunMoon,
  Thermometer,
  TrainFront,
  TreePine,
  Video,
  X,
} from 'lucide-react'
import '@fontsource-variable/inter'
import { City } from './map'
import { views, anchor, opening } from './geo'
import {
  defaults,
  distance,
  movement,
  time,
  visible,
  type Layers,
  type Layer,
  type Sources,
  type Vehicle,
  type Route,
} from './data'
import { Overlay, type Picked } from './overlay'
import { GroupPanel, Head, Inspector, SourcesPanel, systems, groups, title, type Group } from './panels'
import {
  initialLanguage,
  saveLanguage,
  tr,
  bookmarkLabel,
  numberText,
  languageNames,
  sourceCount,
  errorLabel,
  type Lang,
} from './i18n'
import './style.css'
import './experience.css'

const names = Object.keys(views)
const icons = [Anchor, TrainFront, Building2, Church, Cross, TreePine, Plane, GraduationCap]
const query = new URLSearchParams(location.search)
const places: [string, number, number][] = [
  ['Lausanne', ...(anchor as [number, number])],
  ['Place de la Palud', 6.6328, 46.52214],
  ['Pont Bessières', 6.63693, 46.52106],
  ['Saint-François', 6.6326, 46.5194],
  ['Parc de Mon Repos', 6.643, 46.5188],
  ['Musée Olympique', 6.6346, 46.50845],
  ['St-Prex', 6.461675, 46.48365],
  ['Pully', 6.6612, 46.5104],
  ['Vidy', 6.5984, 46.5114],
  ['Évian-les-Bains', 6.5948, 46.4016],
  ['UNIL', 6.578, 46.522],
  ['Renens', 6.5789, 46.537],
  ['Maladière', 6.6, 46.5157],
  ['Chauderon', 6.625, 46.5227],
]
const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
function Button({
  label,
  children,
  click,
  css = '',
}: {
  label: string
  children: ReactNode
  click: () => void
  css?: string
}) {
  return (
    <button className={'tool ' + css} title={label} aria-label={label} onClick={click}>
      {children}
    </button>
  )
}

function App() {
  const map = useRef<HTMLDivElement>(null)
  const [city, setCity] = useState<City>()
  const [s, setSources] = useState<Sources>({})
  const [connected, setConnected] = useState(false)
  const [routes, setRoutes] = useState<Route[]>([])
  const [lang, setLang] = useState(initialLanguage)
  const [l, setLayers] = useState<Layers>({ ...defaults, scheduled: query.get('schedule') === '1' ? 100 : 0 })
  const [panel, open] = useState<Group | 'sources' | null>(null)
  const [selected, select] = useState<Picked>()
  const [all, setAll] = useState<Route[]>([])
  const [ride, setRide] = useState<Ride>()
  const service = useService(ride)
  const [mode, modeTo] = useState<'explore' | 'street' | 'map'>(query.has('v') ? 'map' : 'explore')
  const [layers, showLayers] = useState(false)
  const [cars, setCars] = useState(true)
  const [offer, setOffer] = useState<Trip>()
  const [, refreshRide] = useState(0)
  const [solar, solarTo] = useState(1)
  const riding = !!ride?.active
  const lex = dictionaries[lang]
  const [follow, track] = useState(false)
  const [view, bookmark] = useState(query.has('v') ? '' : names[0])
  const [tour, setTour] = useState(-1)
  const [light, illuminate] = useState<'day' | 'night' | 'auto'>(
    query.get('light') === 'night' ? 'night' : query.get('light') === 'day' ? 'day' : 'auto',
  )
  const [index, setIndex] = useState(-1)
  const [recording, clean] = useState(false)
  const [shared, share] = useState('')
  const [errors, error] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [focused, focus] = useState(false)
  const [expanded, expand] = useState(false)
  const [topDown, setFlat] = useState(false)
  const [full, setFull] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const offset = useRef(0)
  const now = useCallback(() => Date.now() / 1000 + offset.current, [])
  const [t, tick] = useState(Math.floor(now()))
  const [sunUp, setSunUp] = useState(true)
  const night = light === 'night' || (light === 'auto' && !sunUp)
  const txt = (fr: string, en: string, de: string) => tr(lang, fr, en, de)
  const toggle = (k: Layer, v: number) => setLayers((old) => ({ ...old, [k]: v }))
  const vehicles = [...(s.transit?.data?.items ?? []), ...(s.air?.data?.items ?? [])]
  const active = connected
    ? Object.values(s).filter((f) => f.live && f.data && t - f.data.at <= f.info.limit).length
    : 0
  const weather = s.station?.data
  const frames = s.radar?.data?.frames
  const radar = frames?.[index] ?? frames?.at(-1)
  const toast = (v: string) => {
    share(v)
    setTimeout(() => share(''), 3700)
  }
  function close() {
    service.clear()
    setOffer(undefined)
    open(null)
    select(undefined)
    track(false)
    focus(false)
  }
  function cancel() {
    setTour(-1)
    track(false)
  }
  function go(name: string) {
    close()
    cancel()
    bookmark(name)
    modeTo('map')
    city?.go(views[name])
  }
  function pick(p: Picked) {
    close()
    cancel()
    select(p)
    if (!city) return
    modeTo('map')
    if (p.type === 'vehicle') {
      const loc = movement(p.item, now()) ?? p.item
      city.locate(loc.lon, loc.lat, p.item.kind === 'air' ? 5500 : 510, p.item.altitude)
      track(false)
      bookmark('')
    } else if (p.type === 'board' || p.type === 'segment') {
      city.locate(p.item.lon, p.item.lat, 720)
      bookmark('')
    } else if (p.type !== 'bike') {
      const data = s[p.type]?.data
      if (data) {
        city.locate(data.lon, data.lat, p.type === 'lake' ? 1400 : 1050, undefined, 0)
        bookmark('')
      }
    }
  }
  function menu(k: Group | 'sources') {
    close()
    cancel()
    if (k === panel) return
    modeTo('map')
    open(k)
    if (k === 'bikes' && !l.bikes && !l.lime) {
      toggle('bikes', 100)
      toggle('lime', 100)
      city?.go(views.EPFL)
      bookmark('EPFL')
    }
  }
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  useEffect(() => {
    let renderer: City
    try {
      renderer = new City(map.current!, (id) => error((old) => (old.includes(id) ? old : [...old, id])))
    } catch (e) {
      console.error(e)
      error(['webgl'])
      return
    }
    setCity(renderer)
    const cameraUpdate = () => {
      const [, , , heading, pitch] = renderer.read()
      document.documentElement.style.setProperty('--bearing', -heading + 'deg')
      setFlat(pitch < -86)
    }
    renderer.camera.changed.addEventListener(cameraUpdate)
    renderer.camera.percentageChanged = 0.007
    cameraUpdate()
    const manual = () => {
      if (!renderer.scene.screenSpaceCameraController.enableInputs) return
      cancel()
      bookmark('')
      renderer.camera.cancelFlight()
      focus(false)
    }
    const canvas = renderer.scene.canvas
    canvas.addEventListener('pointerdown', manual)
    canvas.addEventListener('wheel', manual, { passive: true })
    const change = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', change)
    const keyboard = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close()
        cancel()
        clean(false)
        input.current?.blur()
      }
      if (
        renderer.scene.screenSpaceCameraController.enableInputs &&
        e.key === '/' &&
        e.target !== input.current
      ) {
        e.preventDefault()
        input.current?.focus()
      }
    }
    window.addEventListener('keydown', keyboard)
    const updateSun = () => {
      renderer.widget.clock.currentTime = Cesium.JulianDate.now()
      const sun = Cesium.Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(
        renderer.widget.clock.currentTime,
      )
      // EOP tables load asynchronously. Use the sidereal approximation on cold starts.
      const rotation =
        Cesium.Transforms.computeIcrfToFixedMatrix(renderer.widget.clock.currentTime) ??
        Cesium.Transforms.computeTemeToPseudoFixedMatrix(renderer.widget.clock.currentTime)
      if (rotation) {
        const alt = Cesium.Cartesian3.dot(
          Cesium.Cartesian3.normalize(
            Cesium.Matrix3.multiplyByVector(rotation, sun, new Cesium.Cartesian3()),
            new Cesium.Cartesian3(),
          ),
          Cesium.Cartesian3.normalize(Cesium.Cartesian3.fromDegrees(6.63, 46.52), new Cesium.Cartesian3()),
        )
        solarTo(Math.max(0, Math.min(1, (alt + 0.12) / 0.2)))
      }
      if (rotation)
        setSunUp(
          Cesium.Cartesian3.dot(
            Cesium.Matrix3.multiplyByVector(rotation, sun, new Cesium.Cartesian3()),
            Cesium.Cartesian3.fromDegrees(...(anchor as [number, number])),
          ) > 0,
        )
    }
    updateSun()
    const minute = setInterval(updateSun, 60000)
    const timer = setInterval(() => tick(Math.floor(now())), 1000)
    const unsubscribe = subscribe(
      ({ sources }, clock) => {
        if (clock !== undefined) {
          const drift = clock - Date.now() / 1000
          if (Math.abs(drift - offset.current) > 2) offset.current = drift
          setConnected(true)
        }
        if (Object.keys(sources).length) setSources((old) => ({ ...old, ...sources }))
      },
      () => setConnected(false),
    )
    fetch(import.meta.env.MODE === 'hosted' ? '/routes.json' : '/api/routes')
      .then((r) => r.json())
      .then((d) => {
        setAll(d.routes)
        setRoutes(d.routes.filter((r: Route) => [79743, 79742, 391342].includes(r.relation)))
      })
      .catch(() => error((old) => [...old, 'routes']))
    return () => {
      unsubscribe()
      clearInterval(timer)
      clearInterval(minute)
      renderer.close()
      document.removeEventListener('fullscreenchange', change)
      window.removeEventListener('keydown', keyboard)
    }
  }, [now])
  useEffect(() => {
    city?.light(night, l.forest / 100)
  }, [night, l.forest, city])
  useEffect(() => {
    city?.raster('radar', mode === 'map' && !riding ? l.radar / 100 : 0, s.radar?.data?.bounds, radar?.url)
  }, [city, l.radar, s.radar, radar, mode, riding])
  useEffect(() => {
    city?.sky.set(s, t, light === 'auto' ? solar : light === 'day' ? 1 : 0)
  }, [city, s, t, light, solar])
  useEffect(() => {
    if (!city || !all.length) return
    const r = new Ride(city, all, now)
    setRide(r)
    r.onChange = () => refreshRide((n) => n + 1)
    r.onSelect = (trip) => {
      modeTo('explore')
      close()
      cancel()
      setOffer(trip)
    }
    r.onEnd = () => {
      service.clear()
      modeTo('explore')
      refreshRide((n) => n + 1)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (r.active) r.exit()
        else modeTo((m) => (m === 'street' ? 'explore' : m))
        showLayers(false)
      }
    }
    window.addEventListener('keydown', escape)
    if (import.meta.env.DEV) Object.assign(window, { ride: r, city })
    return () => {
      window.removeEventListener('keydown', escape)
      r.destroy()
    }
  }, [city, all, now])
  useEffect(() => {
    if (ride) ride.traffic = cars
  }, [ride, cars])
  function openBoard(network: 'bus' | 'train' | 'metro' | 'all') {
    close()
    cancel()
    showLayers(false)
    service.board(network)
  }
  function openJourney(id: string, start = false) {
    close()
    cancel()
    showLayers(false)
    modeTo('explore')
    service.select(id, start)
  }
  const startRide = (trip: Trip) => {
    close()
    cancel()
    showLayers(false)
    modeTo('explore')
    ride?.begin(trip)
  }
  function explore(m: typeof mode) {
    close()
    cancel()
    showLayers(false)
    modeTo(m)
    if (m === 'map') city?.go(views.Ouchy)
    if (m === 'explore') city?.go(opening)
  }
  useEffect(() => {
    if (city && mode === 'street' && !riding) return walk(city)
  }, [city, mode, riding])
  const subject = riding ? ride.trip : offer
  function preview(trip?: Trip) {
    modeTo('explore')
    close()
    cancel()
    showLayers(false)
    setOffer(trip)
  }

  useEffect(() => {
    if (!selected) return
    const p = selected
    if (p.type === 'vehicle') {
      const v = vehicles.find((a) => p.item.id === a.id)
      if (!v || !visible(v, l) || !movement(v, now())) {
        track(false)
        select(undefined)
      } else if (v !== p.item) select({ type: 'vehicle', item: v })
    } else if (p.type === 'board') {
      const item = s.transit?.data?.boards.find((b) => b.id === p.item.id)
      if (item && item !== p.item) select({ type: 'board', item })
    } else if (p.type === 'bike') {
      const item = [...(s.bikes?.data?.items ?? []), ...(s.lime?.data?.items ?? [])].find(
        (b) => b.id === p.item.id,
      )
      if (item && item !== p.item) select({ type: 'bike', item })
    }
  }, [t, s, l, selected])
  const tourStops = useRef<{ name: string; v?: Vehicle }[]>([])
  function startTour() {
    modeTo('map')
    if (tour >= 0) {
      cancel()
      city?.camera.cancelFlight()
      return
    }
    close()
    const coords = [
      [6.6276, 46.506],
      [6.6291, 46.5168],
      [6.63, 46.5206],
      [6.635, 46.5226],
    ]
    tourStops.current = coords.map(([lon, lat], i) => {
      const dist = (v: Vehicle) => distance(movement(v, now()) ?? v, { lon, lat })
      const v = vehicles
        .filter((v) => v.status !== 'scheduled' && visible(v, l) && movement(v, now()) && dist(v) < 480)
        .sort((a, b) => dist(a) - dist(b))[0]
      return { name: names[i], v }
    })
    setTour(0)
  }
  useEffect(() => {
    if (!city || tour < 0) return
    const step = tourStops.current[tour]
    bookmark(step.name)
    city.go(views[step.name], false, 3.6)
    const timer = setTimeout(() => setTour(tour === 3 ? -1 : tour + 1), 11250)
    return () => clearTimeout(timer)
  }, [tour, city])
  const currentHighlight =
    tour >= 0 ? vehicles.find((v) => v.id === tourStops.current[tour].v?.id && movement(v, t)) : null
  const entries = [
    ...names.map((name) => ({ name, select: () => go(name) })),
    ...places.map(([name, x, y]) => ({
      name,
      select: () => {
        cancel()
        close()
        bookmark('')
        city?.locate(x, y, 900)
      },
    })),
    ...routes.flatMap((r) =>
      r.stops.map((stop) => ({
        name: stop.name,
        select: () => {
          close()
          cancel()
          bookmark('')
          city?.locate(...r.line[stop.index], 500)
        },
      })),
    ),
  ]
  const results = entries
    .filter(
      (r, i) =>
        (fold(r.name).includes(fold(search)) || fold(bookmarkLabel(r.name, lang)).includes(fold(search))) &&
        entries.findIndex((e) => e.name === r.name) === i,
    )
    .slice(0, 7)
  const choose = (r: (typeof results)[number]) => {
    modeTo('map')
    r.select()
    setSearch('')
    focus(false)
    input.current?.blur()
  }
  const orbit = (action: string) => {
    cancel()
    city?.orbit(action)
    bookmark('')
  }
  const copy = async () => {
    if (!city) return
    const url = new URL(location.pathname, location.origin)
    url.searchParams.set(
      'v',
      city
        .read()
        .map((n, i) => n.toFixed(i < 2 ? 6 : 2))
        .join(','),
    )
    url.searchParams.set('lang', lang)
    if (light !== 'auto') url.searchParams.set('light', light)
    if (l.scheduled) url.searchParams.set('schedule', '1')
    history.replaceState(null, '', url)
    try {
      await navigator.clipboard.writeText(url.href)
      toast(txt('Lien copié', 'Link copied', 'Link kopiert'))
    } catch {
      toast(txt('Lien dans la barre d’adresse', 'View URL in address bar', 'Link in der Adresszeile'))
    }
  }
  const count = sourceCount(active, lang)
  return (
    <div
      className={
        'app ' +
        mode +
        (riding ? ' riding' : '') +
        (layers ? ' layers' : '') +
        (night ? ' night' : '') +
        (recording ? ' recording' : '') +
        (panel || selected ? ' panel-open' : '')
      }
    >
      <div id="map" ref={map} />
      <div className="vignette" />
      <Picker state={service} city={city} lang={lang} now={t} />
      {ride?.journey && !ride.trip && <LineView journey={ride.journey} now={t} lang={lang} />}
      {city && !riding && mode === 'map' && (
        <Overlay
          {...{
            city,
            sources: s,
            layers: l,
            vehicles,
            routes,
            lang,
            now,
            selected,
            follow,
            pick,
            recording,
          }}
        />
      )}
      {!recording && (
        <>
          <header>
            <div className="brand glass">
              <button
                onClick={() => {
                  ride?.exit(false)
                  explore('explore')
                }}
                className="home"
                aria-label="Lausanne Live"
              >
                <img src="/cross.svg" width="29" alt="" />
                Lausanne<span>Live</span>
              </button>
              <div className="search">
                <Search size={17} />
                <input
                  ref={input}
                  placeholder={txt('Rechercher un lieu', 'Search places', 'Ort suchen')}
                  aria-label={txt('Rechercher un lieu', 'Search places', 'Ort suchen')}
                  value={search}
                  onFocus={() => {
                    close()
                    focus(true)
                  }}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    focus(true)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && results[0]) choose(results[0])
                  }}
                />
                <kbd>/</kbd>
              </div>
              {focused && (
                <div className="search-results glass">
                  {results.length ? (
                    results.map((r) => (
                      <button key={r.name} onClick={() => choose(r)}>
                        <MapPin size={16} />
                        {bookmarkLabel(r.name, lang)}
                      </button>
                    ))
                  ) : (
                    <p>{txt('Aucun résultat', 'No results', 'Keine Treffer')}</p>
                  )}
                </div>
              )}
            </div>
            <div className="utilities glass">
              <div className="clock">
                <Clock3 size={16} />
                {time(t, lang)}
              </div>
              <button
                disabled={riding}
                onClick={() => menu('weather')}
                className="temperature"
                title={txt('MétéoSuisse · Pully', 'MeteoSwiss · Pully', 'MeteoSchweiz · Pully')}
              >
                {weather && s.station && t - weather.at < s.station.info.limit && (weather.rain ?? 0) > 0 ? (
                  <CloudRain size={18} />
                ) : (
                  <CloudSun size={18} />
                )}
                {weather && s.station && t - weather.at < s.station.info.limit
                  ? numberText(weather.temperature, lang, 1) + '°'
                  : '—'}
              </button>
              <button onClick={() => menu('sources')} className="live" title={count} aria-label={count}>
                <i className={'dot ' + (active ? 'green' : 'grey')} />
                <span>
                  {connected
                    ? txt('Sources', 'Sources', 'Quellen')
                    : txt('Connexion', 'Connecting', 'Verbindung wird hergestellt')}
                </span>
                <ChevronDown size={14} />
              </button>
              <select
                className="lang"
                aria-label={txt('Langue', 'Language', 'Sprache')}
                value={lang}
                onChange={(e) => {
                  const value = e.target.value as Lang
                  setLang(value)
                  saveLanguage(value)
                  share('')
                }}
              >
                {Object.entries(languageNames).map(([value, label]) => (
                  <option key={value} value={value} lang={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </header>
          {!riding && !panel && !selected && (
            <div className="discover">
              <button
                className="layerToggle glass"
                aria-expanded={layers}
                onClick={() => showLayers(!layers)}
              >
                <Layers3 size={18} />
                {txt('Couches', 'Layers', 'Ebenen')}
              </button>
              {mode === 'explore' && !layers && !service.choice && !offer && (
                <>
                  <button className="tourStart" onClick={startTour} data-tour-start>
                    <Play size={14} fill="currentColor" />
                    {txt('Visite guidée', 'City tour', 'Stadtrundgang')}
                    <small>45 s</small>
                  </button>
                  <button
                    className="radarStart glass"
                    aria-label={txt('Radar de pluie', 'Rain radar', 'Regenradar')}
                    onClick={() => {
                      menu('weather')
                      setIndex(-1)
                      toggle('radar', l.radar || 78)
                      city?.go([6.624, 46.475, 11300, 0, -68])
                      bookmark('')
                    }}
                  >
                    <Radar size={18} />
                    <span>{txt('Radar de pluie', 'Rain radar', 'Regenradar')}</span>
                  </button>
                </>
              )}
            </div>
          )}
          <nav className="rail glass" aria-label={txt('Couches', 'Layers', 'Ebenen')}>
            {groups.map((k) => {
              const Icon = systems[k].icon
              return (
                <button
                  key={k}
                  data-group={k}
                  className={panel === k ? 'active' : ''}
                  aria-pressed={panel === k}
                  onClick={() => menu(k)}
                >
                  <Icon size={22} strokeWidth={1.8} />
                  {systems[k].label[lang]}
                </button>
              )
            })}
          </nav>
          {city && (panel || selected) && (
            <aside
              className={'glass panel ' + (panel === 'sources' || selected ? 'right' : '')}
              key={panel ?? (selected && title(selected, lang))}
            >
              <Head
                title={
                  panel === 'sources' ? count : panel ? systems[panel].label[lang] : title(selected!, lang)
                }
                close={close}
                lang={lang}
              />
              <div className="panel-body">
                {panel === 'sources' ? (
                  <SourcesPanel {...{ s, lang, t }} />
                ) : panel ? (
                  <GroupPanel
                    {...{ s, lang, t, group: panel, l, toggle, city, pick, vehicles, index, setIndex }}
                  />
                ) : selected ? (
                  <Inspector
                    {...{
                      s,
                      lang,
                      t,
                      p: selected,
                      close,
                      follow,
                      onDeparture: (id: string) => openJourney(id),
                      canRide:
                        (selected.type === 'vehicle' && !!selected.item.matched) ||
                        (selected.type === 'vehicle' && ['air', 'boat'].includes(selected.item.kind)),
                      onAlternate: () =>
                        preview(
                          ride?.trips.find(
                            (a) => a.rail === (selected.type === 'vehicle' && selected.item.kind !== 'bus'),
                          ),
                        ),
                      setFollow: () => {
                        if (follow) track(false)
                        else if (selected.type === 'vehicle' && selected.item.matched)
                          openJourney(selected.item.id, true)
                        else track(true)
                      },
                    }}
                  />
                ) : null}
              </div>
            </aside>
          )}
          <div className="map-tools">
            <div className="glass compass">
              <Button label={txt('Nord', 'North', 'Norden')} click={() => orbit('north')}>
                <div className="needle">
                  <b>N</b>
                  <i />
                </div>
              </Button>
            </div>
            <div className="glass">
              <Button label={txt('Zoom avant', 'Zoom in', 'Vergrössern')} click={() => orbit('in')}>
                <Plus />
              </Button>
              <Button label={txt('Zoom arrière', 'Zoom out', 'Verkleinern')} click={() => orbit('out')}>
                <Minus />
              </Button>
              <Button label={topDown ? '3D' : '2D'} click={() => orbit('flat')}>
                {topDown ? '3D' : '2D'}
              </Button>
              <Button label={txt('Inclinaison', 'Tilt', 'Neigen')} click={() => orbit('tilt')}>
                <Layers3 />
              </Button>
            </div>
            <div className="glass">
              <Button
                label={
                  txt('Éclairage', 'Lighting', 'Beleuchtung') +
                  ' · ' +
                  (light === 'day'
                    ? txt('Jour', 'Day', 'Tag')
                    : light === 'night'
                      ? txt('Nuit', 'Night', 'Nacht')
                      : 'Auto')
                }
                click={() => illuminate(light === 'day' ? 'night' : light === 'night' ? 'auto' : 'day')}
              >
                {light === 'day' ? <Sun /> : light === 'night' ? <Moon /> : <SunMoon />}
              </Button>
              <Button label={txt('Partager la vue', 'Share view', 'Ansicht teilen')} click={copy}>
                <Share2 />
              </Button>
              <Button
                label={txt('Mode enregistrement', 'Recording mode', 'Aufnahmemodus')}
                click={() => {
                  close()
                  cancel()
                  clean(true)
                }}
              >
                <Video />
              </Button>
              <Button
                label={txt('Plein écran', 'Fullscreen', 'Vollbild')}
                click={() => {
                  if (full) document.exitFullscreen()
                  else
                    document.documentElement
                      .requestFullscreen?.()
                      .catch(() => toast(txt('Indisponible', 'Unavailable', 'Nicht verfügbar')))
                }}
              >
                {full ? <Minimize /> : <Maximize />}
              </Button>
            </div>
          </div>
          <div className="mobile-extra glass">
            <Button label={txt('Outils', 'Tools', 'Werkzeuge')} click={() => expand(!expanded)}>
              <Mountain />
            </Button>
            {expanded && (
              <>
                <Button label={txt('Nord', 'North', 'Norden')} click={() => orbit('north')}>
                  N
                </Button>
                <Button label={txt('Inclinaison', 'Tilt', 'Neigen')} click={() => orbit('tilt')}>
                  <Layers3 />
                </Button>
                <Button label={txt('Partager', 'Share', 'Teilen')} click={copy}>
                  <Share2 />
                </Button>
                <Button
                  label={txt('Éclairage', 'Lighting', 'Beleuchtung')}
                  click={() => illuminate(light === 'day' ? 'night' : light === 'night' ? 'auto' : 'day')}
                >
                  <Sun />
                </Button>
                <Button
                  label={txt('Mode enregistrement', 'Recording mode', 'Aufnahmemodus')}
                  click={() => {
                    close()
                    cancel()
                    clean(true)
                  }}
                >
                  <Video />
                </Button>
              </>
            )}
          </div>
          {!panel && !selected && tour < 0 && s.transit?.data?.static && !s.transit.live && !l.scheduled && (
            <button className="fallback glass" onClick={() => toggle('scheduled', 100)}>
              <Clock3 size={15} />
              {txt(
                'Transports hors ligne · Voir les horaires théoriques',
                'Live transit offline · Show scheduled vehicles',
                'Echtzeitdaten fehlen · Fahrplan anzeigen',
              )}
            </button>
          )}
          {riding && ride.tunnel && (
            <div className="tunnelView">
              <TramFront aria-hidden="true" size={58} />
              <strong>m2 · {lex.underground}</strong>
              <progress aria-label={lex.underground} value={ride.progress} max="1" />
              <div>
                {ride.tunnel.from} <ArrowRight size={16} /> {ride.tunnel.to}
              </div>
            </div>
          )}
          {!panel && !selected && tour < 0 && (
            <div className="experience">
              {service.choice ? (
                <ServiceStrip state={service} ride={ride} now={t} lang={lang} />
              ) : subject ? (
                <div className="tripstrip">
                  <div className="routeTitle">
                    <b>{subject.ref}</b>
                    <strong>{subject.to}</strong>
                    <span>{lex.simulation}</span>
                  </div>
                  {!riding && (
                    <small>
                      {txt('Modèle indicatif', 'Representative model', 'Beispielfahrzeug')} ·{' '}
                      {fleet[subject.model].name}
                    </small>
                  )}
                  <div className="call">
                    {lex.next} ·{' '}
                    {(subject === ride?.trip ? ride?.next : subject.stops[0]?.name) ?? subject.to}
                  </div>
                  <div className="lenses">
                    {riding ? (
                      <>
                        {!ride.tunnel &&
                          (['chase', 'left', 'right'] as Lens[]).map((v) => (
                            <button
                              key={v}
                              data-view={v}
                              aria-pressed={ride.lens === v}
                              onClick={() => ride.look(v)}
                            >
                              {lex[v]}
                            </button>
                          ))}
                        <button data-view="exit" onClick={() => ride.exit()}>
                          {lex.exit}
                        </button>
                      </>
                    ) : (
                      <>
                        <button onClick={() => preview()}>{txt('Retour', 'Back', 'Zurück')}</button>
                        <button className="board" onClick={() => startRide(subject)}>
                          {lex.ride}
                          <ArrowRight size={17} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {mode === 'explore' && ride?.trips.length ? (
                    <div className="journeys">
                      <button data-trip="bus" onClick={() => openBoard('bus')}>
                        <BusFront />
                        {lex.rideBus}
                      </button>
                      <button data-trip="metro" onClick={() => openBoard('metro')}>
                        <TrainFrontTunnel />
                        {txt('Métro', 'Metro', 'Metro')}
                      </button>
                      <button data-trip="train" onClick={() => openBoard('train')}>
                        <TramFront />
                        {lex.rideTrain}
                      </button>
                      <button
                        data-trip="lake"
                        onClick={() => {
                          modeTo('street')
                          city?.go([6.62624, 46.50693, 377, 200, -3], true)
                        }}
                      >
                        <Anchor />
                        {txt('Les quais', 'Waterfront', 'Seeufer')}
                      </button>
                    </div>
                  ) : null}
                  <div className="modes">
                    {mode === 'map' && ride && (
                      <button data-departures onClick={() => openBoard('all')}>
                        <Clock3 />
                        {txt('Départs', 'Departures', 'Abfahrten')}
                      </button>
                    )}
                    {(['explore', 'street', 'map'] as const).map((m, i) => {
                      const Icon = [Compass, Footprints, MapIcon][i]
                      return (
                        <button data-mode={m} key={m} aria-pressed={mode === m} onClick={() => explore(m)}>
                          <Icon />
                          {lex[m]}
                        </button>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          )}
          {!riding && !panel && !selected && layers && (
            <div className="rideList glass">
              <button className="allRuns" onClick={() => openBoard('all')}>
                <Clock3 size={16} />
                {txt('Départs', 'Departures', 'Abfahrten')}
              </button>
              <small>{lex.simulation}</small>
              {ride?.trips.map((trip) => (
                <button key={trip.key} data-route={trip.ref} onClick={() => preview(trip)}>
                  <b>{trip.ref}</b>
                  {trip.to}
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
          )}
          {!riding && tour < 0 && (
            <button className="trafficSwitch" aria-pressed={cars} onClick={() => setCars(!cars)}>
              <CarFront size={15} />
              {lex.cars}
              <i />
            </button>
          )}
          <div className="dock">
            <div className="bookmarks glass">
              {names.map((name, i) => {
                const Icon = icons[i]
                return (
                  <button
                    key={name}
                    className={view === name ? 'active' : ''}
                    aria-pressed={view === name}
                    onClick={() => go(name)}
                  >
                    <Icon size={16} />
                    {bookmarkLabel(name, lang)}
                  </button>
                )
              })}
            </div>
            <button
              className="tour"
              onClick={startTour}
              aria-label={txt('Visite guidée', 'Guided tour', 'Geführter Rundgang')}
            >
              {tour < 0 ? <Play size={15} fill="currentColor" /> : <Square size={14} fill="currentColor" />}
              {tour < 0 ? txt('Visite', 'Tour', 'Rundgang') : tour + 1 + ' / 4'}
            </button>
          </div>
          {tour >= 0 && (
            <div className="tour-caption glass">
              <Flag size={16} />
              {bookmarkLabel(names[tour], lang)} ·{' '}
              {currentHighlight?.name ?? txt('Visite de 45 s', '45 s tour', 'Rundgang in 45 s')}
            </div>
          )}
          {shared && (
            <div className="toast glass">
              <Check size={16} />
              {shared}
            </div>
          )}
        </>
      )}
      {recording && (
        <Button css="return" label={txt('Quitter', 'Exit', 'Beenden')} click={() => clean(false)}>
          <X />
        </Button>
      )}
      <div className="legend">
        <span>
          <i />
          {txt('Mesure', 'Measured', 'Gemessen')}
        </span>
        {!!l.estimated && (
          <span>
            <i />
            {txt('Position estimée', 'Estimated position', 'Geschätzte Position')}
          </span>
        )}
        {!!l.scheduled && (
          <span>
            <i />
            {txt('Horaire théorique', 'Scheduled only', 'Nur Fahrplan')}
          </span>
        )}
        {!!l.radar && radar && (
          <span>
            {index >= 0 && radar !== frames?.at(-1) ? txt('Historique', 'Historical', 'Archiv') : 'Radar'} ·{' '}
            {time(radar.at, lang)}
          </span>
        )}
        {!!l.clouds && s.clouds?.data && (
          <span>
            {txt('Nuages · prévision', 'Cloud forecast', 'Wolkenprognose')} ·{' '}
            {time(s.clouds.data.validAt, lang)}
          </span>
        )}
      </div>
      <a className="credits" href={'/credits.html?lang=' + lang} target="_blank" rel="noopener noreferrer">
        © swisstopo · © OpenStreetMap · opentransportdata.swiss · {txt('Crédits', 'Credits', 'Quellen')} ↗
      </a>
      {!!errors.length && (
        <button className="error" onClick={() => error([])}>
          <Activity size={15} />
          {txt('Indisponible', 'Unavailable', 'Nicht verfügbar')} ·{' '}
          {errors.map((id) => errorLabel(id, lang)).join(', ')} <X size={15} />
        </button>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)

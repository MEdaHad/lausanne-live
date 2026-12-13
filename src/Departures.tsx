import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Box,
  BusFront,
  ChevronDown,
  ChevronRight,
  Clock3,
  Search,
  TrainFront,
  TrainFrontTunnel,
  X,
} from 'lucide-react'
import { tr, type Lang } from './i18n'
import type { Run } from './run'
import './departures.css'

type Props = {
  items: Run[]
  lang: Lang
  now: number
  initial: Network
  canView?: (run: Run) => boolean
  select: (run: Run) => void
  close: () => void
  failed: boolean
  loading: boolean
}
type Network = 'all' | Run['kind']
type Source = 'all' | Run['status']
type When = 'now' | 'soon'
const networkIcons = { bus: BusFront, metro: TrainFrontTunnel, train: TrainFront }
const pageSize = 24
const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9:]+/g, ' ')
    .trim()
const localTime = {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Europe/Zurich',
} as const
const clock = new Intl.DateTimeFormat('en-GB', localTime)
const precise = new Intl.DateTimeFormat('en-GB', { ...localTime, second: '2-digit' })
const strength = { measured: 2, estimated: 1, scheduled: 0 }

function staleSource(run: Run, now: number) {
  if (run.status === 'scheduled') return false
  const gps = run.status === 'measured'
  const age = now - (gps ? (run.gps?.at ?? 0) : run.at)
  return age < -30 || age > (gps ? 45 : 130)
}

function formatDelay(seconds: number) {
  const whole = Math.round(Math.abs(seconds))
  if (!whole) return ''
  const min = Math.floor(whole / 60)
  const sec = whole % 60
  return (seconds > 0 ? '+' : '-') + [min && min + ' min', sec && sec + ' s'].filter(Boolean).join(' ')
}

function findStop(run: Run, terms: string[]) {
  const start = { station: run.origin, at: run.departure, planned: run.scheduled, matched: false }
  if (!terms.length) return start
  const ref = fold(run.ref).replaceAll(' ', '')
  const headsign = fold(run.direction)
  const stopWords = terms.filter((word) => {
    if (word === ref || (word === 'leb' && ref === 'r20')) return false
    if (word === 'tl' && run.kind !== 'train') return false
    return /^\d+$/.test(word) || !headsign.includes(word)
  })
  if (!stopWords.length) return start
  if (stopWords.some((word) => /^\d+$/.test(word))) return
  // A stop and a time entered together must belong to the same call.
  const matches = (station: string, at: number, planned?: number) => {
    const name = fold(station)
    return stopWords.every((word) => {
      if (word.includes(':')) {
        const display = word.length === 8 ? precise : clock
        return (
          display.format(at * 1000) === word ||
          (planned !== undefined && display.format(planned * 1000) === word)
        )
      }
      return name.includes(word)
    })
  }
  if (matches(start.station, start.at, start.planned)) return { ...start, matched: true }
  for (const [i, [station, at]] of run.stops.entries()) {
    const planned = run.scheduledStops?.[i]?.[1]
    if (matches(station, at, planned)) return { station, at, planned, matched: true }
  }
}

export function Departures({ items, lang, now, initial, select, close, failed, loading, canView }: Props) {
  const text = (fr: string, en: string, de: string) => tr(lang, fr, en, de)
  const ref = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [network, setNetwork] = useState<Network>(initial)
  const [source, setSource] = useState<Source>('all')
  const [only3d, setOnly3d] = useState(false)
  const [query, setQuery] = useState('')
  const [when, setWhen] = useState<When>()
  const [limit, setLimit] = useState(pageSize)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0
    setLimit(pageSize)
  }, [query, network, source, when, only3d])
  const networks = {
    all: text('Tout', 'All', 'Alle'),
    bus: 'Bus',
    metro: text('Métro', 'Metro', 'Metro'),
    train: text('Train', 'Train', 'Zug'),
  }
  const labels = {
    all: text('Toutes les sources', 'All sources', 'Alle Quellen'),
    scheduled: text('Horaire', 'Timetable', 'Fahrplan'),
    estimated: text('Prévision', 'Prediction', 'Prognose'),
    measured: 'GPS',
  }
  const matches = useMemo(() => {
    const words = fold(
      query.replace(/\b(\d{1,2})[:h.](\d{2})\b/g, (_, hh, mm) => hh.padStart(2, '0') + ':' + mm),
    )
      .replace(/\b(m|ic|ir|re|r|s) (\d+)\b(?!:)/g, '$1$2')
      .split(' ')
      .filter(Boolean)
    return items.flatMap((run) => {
      if (network !== 'all' && run.kind !== network) return []
      if (source !== 'all' && run.status !== source) return []
      const stop = findStop(run, words)
      if (!stop) return []
      const visible = !run.cancelled && !!canView?.(run)
      return only3d && canView && !visible ? [] : [{ run, stop, visible }]
    })
  }, [items, query, network, source, only3d, canView])
  const available = matches
    .filter(({ run }) => now < run.arrival)
    .map((row) => ({ ...row, expired: staleSource(row.run, now) }))
    .filter((row) => !only3d || !row.expired)
  const groups = {
    // Use scheduled departures as a stable tie-breaker across prediction refreshes.
    now: available
      .filter(({ run }) => run.departure <= now)
      .sort(
        (a, b) =>
          Number(a.expired || a.run.cancelled) - Number(b.expired || b.run.cancelled) ||
          Number(b.visible) - Number(a.visible) ||
          strength[b.run.status] - strength[a.run.status] ||
          Number(b.run.arrival > now + 90) - Number(a.run.arrival > now + 90) ||
          a.run.scheduled - b.run.scheduled ||
          a.run.id.localeCompare(b.run.id),
      ),
    soon: available
      .filter(({ run }) => run.departure > now)
      .sort((a, b) => a.stop.at - b.stop.at || a.run.id.localeCompare(b.run.id)),
  }
  const tab = when ?? (groups.now.length || !groups.soon.length ? 'now' : 'soon')
  const rows = groups[tab]
  const closeLabel = text('Fermer', 'Close', 'Schliessen')
  const clearLabel = text('Effacer la recherche', 'Clear search', 'Suche löschen')
  const searchLabel = text(
    'Ligne, arrêt, destination ou heure',
    'Line, stop, destination or time',
    'Linie, Halt, Ziel oder Uhrzeit',
  )
  const sceneLabel = text('Uniquement dans la zone 3D', 'Only in the 3D area', 'Nur im 3D-Gebiet')
  const inScene = text('Dans la zone 3D', 'In the 3D area', 'Im 3D-Gebiet')
  const cancelled = text('Supprimé', 'Cancelled', 'Ausfall')
  const upcoming = text('À venir', 'Upcoming', 'Demnächst')
  const current = text('En cours', 'Under way', 'Unterwegs')
  const stale = text('Périmé', 'Out of date', 'Veraltet')
  const empty = text('Aucun départ trouvé', 'No matching departures', 'Keine passenden Abfahrten')
  const m3 = text(
    'Le m3 est en projet. Aucun départ prévu.',
    'The m3 is planned. No departures are scheduled.',
    'Die m3 ist geplant. Es gibt noch keine Abfahrten.',
  )
  return (
    <dialog
      className="departures"
      ref={ref}
      aria-labelledby="departure-title"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="dep-body">
        <div className="dep-top">
          <h2 id="departure-title">{text('Départs', 'Departures', 'Abfahrten')}</h2>
          <span>
            <Clock3 size={15} />
            Lausanne · {clock.format(now * 1000)}
          </span>
          <button type="button" onClick={close} aria-label={closeLabel}>
            <X size={19} />
          </button>
        </div>
        <div className="dep-mode" role="group" aria-label={text('Transport', 'Transport', 'Verkehrsmittel')}>
          {(Object.keys(networks) as Network[]).map((k) => {
            const Icon = k === 'all' ? null : networkIcons[k]
            return (
              <button
                key={k}
                data-network={k}
                aria-pressed={network === k}
                onClick={() => {
                  setNetwork(k)
                  setWhen(undefined)
                }}
              >
                {Icon && <Icon size={16} />} {networks[k]}
              </button>
            )
          })}
        </div>
        <div className="dep-query">
          <div className="dep-search">
            <Search size={17} />
            <input
              type="text"
              inputMode="search"
              autoComplete="off"
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setWhen(undefined)
              }}
            />
            {query && (
              <button
                onClick={() => {
                  setQuery('')
                  setWhen(undefined)
                }}
                aria-label={clearLabel}
              >
                <X size={16} />
              </button>
            )}
          </div>
          {canView && (
            <button
              className="dep-scene"
              aria-label={sceneLabel}
              title={sceneLabel}
              aria-pressed={only3d}
              onClick={() => {
                setOnly3d((show) => !show)
                setWhen(undefined)
              }}
            >
              <Box size={16} />
              3D
            </button>
          )}
        </div>
        <div className="dep-control">
          {(['now', 'soon'] as const).map((k) => (
            <button key={k} data-when={k} aria-pressed={tab === k} onClick={() => setWhen(k)}>
              {k === 'now' ? current : upcoming}
              <span>{groups[k].length}</span>
            </button>
          ))}
          <label className="dep-filter">
            <select
              value={source}
              aria-label={text('Source', 'Source', 'Quelle')}
              onChange={(e) => {
                setSource(e.target.value as Source)
                setWhen(undefined)
              }}
            >
              {(Object.keys(labels) as Source[]).map((key) =>
                key === 'measured' &&
                source !== key &&
                !items.some((run) => !!run.gps && run.status === key) ? null : (
                  <option key={key} value={key}>
                    {labels[key]}
                  </option>
                ),
              )}
            </select>
            <ChevronDown size={14} />
          </label>
        </div>
        {failed && items.length > 0 && (
          <div className="dep-notice" role="status">
            {text(
              'Actualisation impossible. Dernières données reçues.',
              'Refresh failed. Showing the last update.',
              'Aktualisierung fehlgeschlagen. Letzter Stand wird angezeigt.',
            )}
          </div>
        )}
        <div className="dep-list" ref={list} aria-busy={loading}>
          {rows
            .slice(0, limit)
            .map(({ run: r, stop: { station, at, planned, matched }, visible, expired }) => {
              const status = r.cancelled ? cancelled : expired ? stale : labels[r.status]
              const changed = matched && planned !== undefined && at !== planned && !r.cancelled && !expired
              const late = formatDelay(matched && planned !== undefined ? at - planned : (r.delay ?? 0))
              const lineTime = (matched && at % 60 ? precise : clock).format(at * 1000)
              const origin = at === r.departure && station === r.origin
              const next = r.next && r.next !== station && tab === 'now'
              return (
                <button
                  key={r.id}
                  className="dep-row"
                  data-run={r.id}
                  data-line={r.ref}
                  data-source={r.status}
                  disabled={r.cancelled || expired}
                  onClick={() => select(r)}
                >
                  <span className="dep-line">
                    <span className={'dep-badge dep-' + r.kind} aria-label={networks[r.kind] + ' ' + r.ref}>
                      {r.ref}
                    </span>
                    {visible && !expired && (
                      <span className="dep-in-scene" title={inScene} aria-label={inScene}>
                        <Box size={12} />
                        3D
                      </span>
                    )}
                  </span>
                  <span className="dep-place">
                    <strong>
                      {r.ref === 'R20' ? 'LEB · ' : ''}
                      {r.direction}
                    </strong>
                    {changed ? (
                      <>
                        <span>{station}</span>
                        <span>
                          <s>{(planned % 60 ? precise : clock).format(planned * 1000)}</s> → <b>{lineTime}</b>
                        </span>
                      </>
                    ) : (
                      <span>
                        <b>{lineTime}</b> · {origin ? text('de', 'from', 'ab') : text('à', 'at', 'in')}{' '}
                        {station}
                      </span>
                    )}
                    {next && (
                      <span>
                        {text('Prochain arrêt', 'Next stop', 'Nächster Halt')} · {r.next}
                      </span>
                    )}
                  </span>
                  <span className="dep-detail">
                    <span className="dep-status">{status}</span>
                    {late && !r.cancelled && !expired && <span className="dep-delay">{late}</span>}
                  </span>
                  <ChevronRight size={16} />
                </button>
              )
            })}
          {rows.length > limit && (
            <button className="dep-more" onClick={() => setLimit((n) => n + pageSize)}>
              {text('Voir plus', 'Show more', 'Mehr anzeigen')}
              <ChevronDown size={16} />
            </button>
          )}
          {!rows.length && (
            <div className="dep-empty" role="status">
              <Clock3 size={25} />
              {loading
                ? text('Recherche des départs…', 'Loading departures…', 'Abfahrten werden geladen…')
                : failed && !items.length
                  ? text('Départs indisponibles', 'Departures unavailable', 'Abfahrten nicht verfügbar')
                  : /^m\s?3$/.test(fold(query))
                    ? m3
                    : empty}
              {!loading && (query || network !== 'all' || source !== 'all' || !!when || only3d) && (
                <button
                  onClick={() => {
                    setQuery('')
                    setSource('all')
                    setNetwork('all')
                    setWhen(undefined)
                    setOnly3d(false)
                  }}
                >
                  {text('Réinitialiser les filtres', 'Clear filters', 'Filter zurücksetzen')}
                </button>
              )}
            </div>
          )}
        </div>
        <div className="dep-note">
          {network === 'metro' && rows.length > 0 && <span>{m3} </span>}
          {text(
            'Les positions sont calculées selon les horaires ou les prévisions, sauf mention GPS.',
            'Positions use timetables or predictions unless marked GPS.',
            'Positionen basieren auf Fahrplänen oder Prognosen, ausser bei GPS-Kennzeichnung.',
          )}
        </div>
      </div>
    </dialog>
  )
}

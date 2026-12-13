import { useEffect, useState, useCallback } from 'react'
import { ArrowRight, TrainFront, BusFront, Radio, Clock3, MapPin, X } from 'lucide-react'
import { time, age } from './data'
import { tr, type Lang } from './i18n'
import { dictionaries } from './kit/labels.mjs'
import { fleet, type Ride } from './transport'
import { type Run, type Journey } from './run'
import { currentStop, sampleJourney, vehicleType } from './timetable'
import { inScene } from './serviceTrack'
import { Departures } from './Departures'
import type { City } from './map'
import './live.css'

type Network = 'all' | Run['kind']
type Choice = { id: string; start: boolean }
export function useService(ride?: Ride) {
  const [network, show] = useState<Network>()
  const [last, setLast] = useState<Network>('all')
  const [runs, list] = useState<Run[]>()
  const [choice, choose] = useState<Choice>()
  const [failed, fail] = useState(false)
  const [detail, set] = useState<Journey>()
  const id = choice?.id
  const clear = useCallback(() => {
    show(undefined)
    choose(undefined)
    set(undefined)
    fail(false)
  }, [])
  function board(n: Network) {
    clear()
    show(n)
    setLast(n)
    list(undefined)
  }
  function select(id: string, start = false) {
    clear()
    choose({ id, start })
  }
  useEffect(() => {
    if (!network && !id) return
    const signal = new AbortController()
    let timer = 0
    async function update() {
      try {
        const url = id ? '/api/journey?id=' + encodeURIComponent(id) : '/api/departures'
        const r = await fetch(url, {
          cache: 'no-store',
          signal: AbortSignal.any([signal.signal, AbortSignal.timeout(12000)]),
        })
        if (!r.ok) throw Error('service')
        const data = await r.json()
        if (signal.signal.aborted) return
        if (id) {
          if (data.id !== id || !Array.isArray(data.calls) || data.calls.length < 2) throw Error('journey')
          set(data)
          if (ride?.journey?.id === id) ride.refreshJourney(data)
          else if (choice?.start && !data.cancelled && data.arrival > data.now) ride?.beginJourney(data)
          else ride?.previewJourney(data)
        } else {
          if (!Array.isArray(data.items)) throw Error('list')
          list(data.items)
        }
        fail(false)
      } catch {
        if (!signal.signal.aborted) fail(true)
      }
      if (!signal.signal.aborted) timer = window.setTimeout(update, id ? 15000 : 30000)
    }
    update()
    return () => {
      if (id && ride?.journey?.id === id) ride.releasePreview()
      signal.abort()
      window.clearTimeout(timer)
    }
  }, [network, choice, ride, id])
  return { board, select, clear, network, last, runs, choice, detail, failed }
}
type State = ReturnType<typeof useService>
type Props = { state: State; now: number; lang: Lang }
export function Picker({ state, city, now, lang }: { city?: City } & Props) {
  const canView = useCallback((r: Run) => !!city && inScene(city, r), [city])
  if (!state.network) return null
  return (
    <Departures
      items={state.runs ?? []}
      initial={state.network}
      lang={lang}
      now={now}
      close={state.clear}
      select={(r) => state.select(r.id)}
      failed={state.failed}
      loading={!state.failed && !state.runs}
      canView={canView}
    />
  )
}
const short = (v: string) => v.replace(/^Lausanne, /, '')
export function LineView({ journey: j, now, lang }: { journey: Journey; now: number; lang: Lang }) {
  const txt = (fr: string, en: string, de: string) => tr(lang, fr, en, de)
  const s = sampleJourney(j, now),
    start = Math.max(0, Math.min(s.index - 1, j.calls.length - 4))
  const Icon = j.kind === 'bus' ? BusFront : TrainFront
  const stops = j.calls.slice(start, start + 4)
  return (
    <div className="lineBackdrop" data-diagram>
      <section>
        <div className="lineHeading">
          <Icon size={23} />
          <b>{j.ref}</b>
          <ArrowRight size={17} />
          {short(j.direction)}
        </div>
        <div className="lineStations">
          {stops.map((c, i) => (
            <div key={i} className={i + start < s.index + s.fraction ? 'past' : ''}>
              <time>{time(c.adjustedDeparture, lang)}</time>
              <i />
              <strong>{short(c.name)}</strong>
            </div>
          ))}
          {!j.cancelled && (
            <span style={{ top: ((s.index + s.fraction - start) / (stops.length - 1)) * 100 + '%' }} />
          )}
        </div>
        <p>
          {j.cancelled
            ? txt('Course supprimée', 'Service cancelled', 'Fahrt fällt aus')
            : txt(
                'Suivi des arrêts · La vue 3D reprend sur les tronçons couverts.',
                'Stop progress · 3D resumes on mapped surface sections.',
                'Fahrtverlauf · 3D startet wieder auf erfassten oberirdischen Abschnitten.',
              )}
        </p>
      </section>
    </div>
  )
}
export function ServiceStrip({ state, ride, now, lang }: { ride?: Ride } & Props) {
  const { detail: j, failed } = state,
    lex = dictionaries[lang]
  const txt = (fr: string, en: string, de: string) => tr(lang, fr, en, de)
  const back = () => state.board(state.last)
  const retry = txt('Retour aux départs', 'Back to departures', 'Zurück zu Abfahrten')
  if (!j)
    return (
      <div className="tripstrip serviceStrip" role="status">
        <span>
          {failed
            ? txt('Trajet indisponible', 'Journey unavailable', 'Fahrt nicht verfügbar')
            : txt('Chargement du trajet…', 'Loading journey…', 'Fahrt wird geladen…')}
        </span>
        <div className="lenses">
          <button onClick={back}>{retry}</button>
          <button onClick={state.clear}>
            <X size={16} />
            {lex.exit}
          </button>
        </div>
      </div>
    )
  const active = ride?.active && ride.journey?.id === j.id,
    model = vehicleType(j)
  const s = sampleJourney(j, now),
    stop = currentStop(j.calls, s)
  const atStop = s.phase === 'waiting' || s.phase === 'stop'
  const eta = atStop ? stop.departure : stop.arrival
  const diff = Math.ceil(eta - now)
  const phase = {
    waiting: txt('Départ', 'Departs', 'Abfahrt'),
    stop: txt('À l’arrêt', 'Stopped', 'Halt'),
    arrived:
      j.kind === 'train'
        ? txt('Fin du suivi local', 'End of local coverage', 'Ende des erfassten Abschnitts')
        : txt('Arrivée', 'Arrived', 'Angekommen'),
    moving: lex.next,
    reported: lex.next,
    cancelled: txt('Supprimé', 'Cancelled', 'Fällt aus'),
  }[s.phase]
  const source =
    s.stale && s.source !== 'measured'
      ? lex.stale
      : s.source === 'measured'
        ? 'GPS · ' + age(j.gps!.at, now, lang)
        : s.source === 'estimated'
          ? txt('Prévision', 'Prediction', 'Prognose')
          : lex.scheduled
  const delaySeconds = stop.delay
  const delay =
    delaySeconds == null || s.stale
      ? ''
      : delaySeconds === 0
        ? txt('À l’heure', 'On time', 'Pünktlich')
        : (delaySeconds > 0 ? '+' : '−') +
          (Math.abs(delaySeconds) % 60 ? Math.abs(delaySeconds) + ' s' : Math.abs(delaySeconds) / 60 + ' min')
  const Icon = s.source === 'measured' ? MapPin : s.source === 'estimated' ? Radio : Clock3
  const timed = s.phase !== 'arrived' && !j.cancelled
  const name =
    s.source === 'measured' && s.phase === 'stop' && s.fraction > 0.06 && s.fraction < 0.94
      ? txt('En ligne', 'En route', 'Unterwegs')
      : short(stop.name)
  return (
    <section
      className="tripstrip serviceStrip"
      data-service={j.id}
      data-phase={s.phase}
      data-status={s.source}
      data-surface={!!(ride?.journey?.id === j.id && ride.trip)}
      data-leg={s.index}
      data-progress={s.fraction.toFixed(4)}
    >
      <div className="routeTitle">
        <b>{j.ref}</b>
        <strong title={j.direction}>{short(j.direction)}</strong>
        <span>
          <Icon size={14} />
          {source}
        </span>
      </div>
      <details
        key={active ? 'ride' : 'preview'}
        className="stopList"
        onToggle={(e) => {
          if (e.currentTarget.open) {
            const item = e.currentTarget.querySelector<HTMLElement>('[aria-current="step"]')
            if (item && item.parentElement) item.parentElement.scrollTop = Math.max(0, item.offsetTop - 43)
          }
        }}
      >
        <summary>
          {txt('Horaires et arrêts', 'Stops and times', 'Halte und Zeiten')} · {j.calls.length}
        </summary>
        <ol>
          {j.calls.map((c, i) => {
            const end = i === j.calls.length - 1,
              planned = end ? c.scheduledArrival : c.scheduledDeparture,
              adjusted = end ? c.adjustedArrival : c.adjustedDeparture
            return (
              <li key={i} aria-current={stop === c ? 'step' : undefined}>
                <span>{short(c.name)}</span>
                {planned !== adjusted && <s>{time(planned, lang)}</s>}
                <time>{time(adjusted, lang)}</time>
              </li>
            )
          })}
        </ol>
      </details>
      <div className="liveOrigin">
        <span>
          {time(j.scheduled, lang)} · {short(j.origin)}
        </span>
        <b className={delaySeconds && delaySeconds > 0 ? 'late' : ''}>{delay}</b>
      </div>
      <div className="serviceBar">
        <i style={{ width: ((s.index + s.fraction) * 100) / (j.calls.length - 1) + '%' }} />
      </div>
      <div className="liveStop">
        <span>{phase}</span>
        <strong>{j.cancelled ? '' : name}</strong>
        {timed && <time>{diff > 0 && diff < 60 ? diff + ' s' : time(eta, lang)}</time>}
      </div>
      {failed && (
        <small role="alert">
          {txt(
            'Actualisation interrompue · dernières données',
            'Refresh failed · last known times',
            'Aktualisierung fehlgeschlagen · letzter Stand',
          )}
        </small>
      )}
      {!active && (
        <small>
          {model && ride?.trip
            ? txt('Modèle indicatif', 'Representative model', 'Beispielfahrzeug') + ' · ' + fleet[model].name
            : txt('Suivi des arrêts', 'Stop progress', 'Fahrtverlauf')}
        </small>
      )}
      <div className="lenses">
        {active ? (
          <>
            {ride.trip &&
              (['chase', 'left', 'right'] as const).map((v) => (
                <button key={v} data-view={v} aria-pressed={ride.lens === v} onClick={() => ride.look(v)}>
                  {lex[v]}
                </button>
              ))}
            <button data-view="exit" onClick={() => ride.exit()}>
              {lex.exit}
            </button>
          </>
        ) : (
          <>
            <button onClick={back}>{txt('Départs', 'Departures', 'Abfahrten')}</button>
            {timed && (
              <button className="board" data-follow disabled={!ride} onClick={() => ride?.beginJourney(j)}>
                {lex.ride}
                <ArrowRight size={17} />
              </button>
            )}
            <button className="dismissRun" onClick={state.clear} aria-label={lex.exit}>
              <X />
            </button>
          </>
        )}
      </div>
    </section>
  )
}

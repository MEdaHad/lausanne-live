import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Clock3, EyeOff, Flag, MapPin, X } from 'lucide-react'
import './webcam.css'

export type Webcam = {
  id: string
  name: string
  lon: number
  lat: number
  fr: string
  en: string
  provider: string
  mode: 'link' | 'embedded' | 'disabled'
  timing: 'unknown' | 'live' | 'updated' | 'still' | 'delayed'
  attribution?: string
  expires?: number
  player?: string
  capture?: number
  maxAge?: number
}

type Props = { camera: Webcam; english: boolean; close: () => void }
type View = '3d' | 'webcam' | 'compare'
const hiddenKey = 'lausanne.hiddenCameras'
const hidden = new Set<string>()

export function getHiddenCameras(): string[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(hiddenKey) ?? '[]')
    if (Array.isArray(ids))
      ids.forEach((id) => {
        if (typeof id === 'string') hidden.add(id)
      })
  } catch {
    /* Keep the in-memory preference when storage is disabled. */
  }
  return [...hidden]
}

function allowedHost(player?: string) {
  if (!player) return null
  try {
    const url = new URL(player)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.hostname
  } catch {
    /* Hide untrusted URLs. */
  }
  return null
}

// Changing a listing or licence must revoke the previous playback consent.
export function WebcamCard(props: Props) {
  const { id, mode, player, expires } = props.camera
  if (mode !== 'embedded' || !allowedHost(player) || getHiddenCameras().includes(id)) return null
  return <CameraDetails key={[id, mode, player, expires].join('|')} {...props} />
}

function CameraDetails({ camera, english, close }: Props) {
  const t = (fr: string, en: string) => (english ? en : fr)
  const [report, setReport] = useState(false)
  const [view, setView] = useState<View>('3d')
  const [consent, setConsent] = useState(false)
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(false)
  const [now, setNow] = useState(() => Date.now() / 1000)
  const host = allowedHost(camera.player)
  const staleAt = camera.capture && camera.maxAge ? camera.capture + camera.maxAge : Infinity
  const stale = now >= staleAt
  const mayPlay = camera.mode === 'embedded' && !!host && (camera.expires ?? 0) > now && !stale && !failed
  const playing = mayPlay && consent && view !== '3d'
  const credit = camera.attribution || camera.provider
  const unknown = t('Actualisation inconnue', 'Update timing unknown')
  const freshness = stale
    ? t('Image périmée', 'Stale image')
    : !mayPlay
      ? unknown
      : ({
          live: t('En direct', 'Live'),
          updated: t('Image actualisée', 'Updated image'),
          still: t('Image actualisée', 'Updated image'),
          delayed: t('Différé', 'Delayed'),
          unknown,
        }[camera.timing] ?? unknown)

  useEffect(() => {
    if (!mayPlay) return
    const remaining = Math.min(staleAt, camera.expires!) * 1000 - Date.now()
    const check = () => setNow(Date.now() / 1000)
    const timer = window.setTimeout(check, Math.min(60000, Math.max(0, remaining + 1)))
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [camera.expires, mayPlay, now, staleAt])

  useEffect(() => {
    if (!playing) return
    const blocked = (event: SecurityPolicyViolationEvent) => {
      if (event.effectiveDirective === 'frame-src') setFailed(true)
    }
    const stop = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setConsent(false)
        setView('3d')
      }
    }
    document.body.classList.toggle('webcam-compare', view === 'compare')
    document.addEventListener('securitypolicyviolation', blocked)
    window.addEventListener('keydown', stop)
    const timer = !ready ? window.setTimeout(() => setFailed(true), 12000) : undefined
    return () => {
      window.clearTimeout(timer)
      document.body.classList.remove('webcam-compare')
      document.removeEventListener('securitypolicyviolation', blocked)
      window.removeEventListener('keydown', stop)
    }
  }, [playing, ready, view])

  function select(next: View) {
    // No iframe survives switching to another view.
    setView(next)
    setConsent(false)
    setReady(false)
    setReport(false)
  }
  function hide() {
    hidden.add(camera.id)
    try {
      sessionStorage.setItem(hiddenKey, JSON.stringify([...hidden]))
    } catch {
      /* private mode */
    }
    window.dispatchEvent(new CustomEvent('camerahide', { detail: camera.id }))
    close()
  }
  return (
    <div className="ll-cam">
      <div className="ll-cam-meta">
        <Camera size={16} aria-hidden />
        <strong>{credit}</strong>
        <span>{mayPlay ? t('Lecteur intégré', 'Embedded') : t('Indisponible', 'Unavailable')}</span>
      </div>
      <div className="ll-cam-row">
        <MapPin size={15} aria-hidden />
        <span>
          {t('Lieu filmé', 'Scene shown')} · {camera.name}
        </span>
      </div>
      <div className="ll-cam-row">
        <Clock3 size={15} aria-hidden />
        <span>
          {freshness}
          {camera.capture && Number.isFinite(camera.capture)
            ? ' · ' +
              new Date(camera.capture * 1000).toLocaleString(english ? 'en-GB' : 'fr-CH', {
                timeZone: 'Europe/Zurich',
                day: '2-digit',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              })
            : ''}
        </span>
      </div>
      {mayPlay && (
        <div className="ll-cam-modes" role="group" aria-label={t('Mode de vue', 'View mode')}>
          {(['3d', 'webcam', 'compare'] as const).map((v, i) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => select(v)}>
              {['3D', 'Webcam', t('Comparer', 'Compare')][i]}
            </button>
          ))}
        </div>
      )}
      {mayPlay && view !== '3d' && !consent && (
        <div className="ll-cam-consent">
          <p>
            {t('Le lecteur contacte', 'The player connects to')} <strong>{host}</strong>.{' '}
            {t(
              'Ce site recevra votre adresse IP et pourra utiliser des cookies.',
              'The site will receive your IP address and may use cookies.',
            )}
          </p>
          <button
            type="button"
            onClick={() => {
              setNow(Date.now() / 1000)
              setConsent(true)
            }}
          >
            {t('Charger le lecteur', 'Load player')}
          </button>
        </div>
      )}
      {failed && <p role="status">{t('Lecteur indisponible.', 'Player unavailable.')}</p>}
      <button
        type="button"
        className="ll-cam-report"
        aria-expanded={report}
        onClick={() => setReport(!report)}
      >
        <Flag size={13} aria-hidden />
        {t('Signaler un problème', 'Report an issue')}
      </button>
      {report && (
        <div className="ll-cam-help">
          <button type="button" onClick={hide}>
            <EyeOff size={15} aria-hidden />
            {t('Masquer ce repère', 'Hide this pin')}
          </button>
        </div>
      )}
      {playing &&
        createPortal(
          <section className={'ll-cam-player ' + view} aria-label={camera.name}>
            <header>
              <strong>{camera.name}</strong>
              <span>{freshness}</span>
              <button
                autoFocus
                type="button"
                onClick={() => select('3d')}
                aria-label={t('Fermer le lecteur', 'Close player')}
              >
                <X size={19} />
              </button>
            </header>
            <iframe
              title={camera.name}
              src={camera.player}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              onError={() => setFailed(true)}
              onLoad={() => setReady(true)}
            />
            <footer>
              <span>{credit}</span>
            </footer>
          </section>,
          document.body,
        )}
    </div>
  )
}

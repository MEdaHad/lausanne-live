import type { Sources } from './data'

type Snapshot = { now: number; sources: Sources }

// The regular backend streams changes. On Vercel use finite, non-overlapping
// requests so an idle tab never needs to hold a function open.
export function subscribe(receive: (data: Snapshot, clock?: number) => void, offline: () => void) {
  if (import.meta.env.MODE !== 'hosted') {
    const stream = new EventSource('/api/stream')
    stream.onmessage = (event) => {
      const data = JSON.parse(event.data)
      receive(data, data.now)
    }
    stream.onerror = offline
    return () => stream.close()
  }

  const stop = new AbortController()
  const timers = new Map<string, number>()
  async function read(source: 'snapshot' | 'weather', period: number) {
    if (stop.signal.aborted || document.hidden || pending.has(source)) return
    pending.add(source)
    let next = period
    try {
      const response = await fetch('/api/' + source, {
        signal: AbortSignal.any([stop.signal, AbortSignal.timeout(24000)]),
      })
      if (!response.ok) throw Error('feed')
      const data: Snapshot = await response.json()
      if (!data.sources || !Number.isFinite(data.now)) throw Error('format')
      // A cached response contains an older generation time. Never reset the
      // simulation clock to that timestamp or to the slower radar refresh.
      const age = Number(response.headers.get('age') ?? 0)
      if (!stop.signal.aborted)
        receive(data, source === 'snapshot' && Number.isFinite(age) ? data.now + age : undefined)
    } catch {
      if (stop.signal.aborted) return
      if (source === 'snapshot') offline()
      next = Math.min(period, 15000)
    }
    pending.delete(source)
    if (!stop.signal.aborted)
      timers.set(
        source,
        window.setTimeout(() => read(source, period), next),
      )
  }
  function start() {
    if (document.hidden) return
    for (const [name, ms] of [
      ['snapshot', 30000],
      ['weather', 300000],
    ] as const) {
      if (timers.has(name)) {
        clearTimeout(timers.get(name))
        timers.delete(name)
      }
      void read(name, ms)
    }
  }
  const pending = new Set<string>()
  document.addEventListener('visibilitychange', start)
  start()
  return () => {
    stop.abort()
    timers.forEach((id) => clearTimeout(id))
    document.removeEventListener('visibilitychange', start)
  }
}

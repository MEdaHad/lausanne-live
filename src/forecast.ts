import type { Sources } from './data'
import { conditions } from './kit/conditions.mjs'
export function atmosphere(s: Sources, t: number, daylight: number) {
  const c = s.clouds?.data,
    p = s.station?.data
  const fresh =
    !!p && !s.station?.stale && t >= p.at - 60 && t - p.at <= Math.min(1800, s.station!.info.limit)
  const valid =
    c &&
    !s.clouds?.stale &&
    t - c.validAt >= -60 &&
    t - c.validAt < 3600 &&
    t - c.at < 86400 &&
    t - c.at >= -60
  // Pully reports a ten-minute accumulation. Use its mean intensity only for visualization.
  return conditions({
    cloudPct: valid ? c.cover : null,
    rainRate: fresh && p.rain != null ? p.rain * 6 : null,
    windMs: fresh && p.wind != null ? p.wind / 3.6 : null,
    daylight,
  })
}

// A diagram covers gaps in the Grancy profile. Distances from the source
// alignment are plan lengths only. No tunnel heights or live times are inferred.
export type Tunnel = { from: string; to: string; metres: number }
export function leg(
  line: number[][],
  from: { name: string; index: number },
  to: { name: string; index: number },
): Tunnel {
  let metres = 0
  for (let i = from.index + 1; i <= to.index; i++)
    metres += Math.hypot((line[i][0] - line[i - 1][0]) * 76720, (line[i][1] - line[i - 1][1]) * 111170)
  return { from: from.name, to: to.name, metres }
}
export function advanceTunnel(distance: number, dt: number, section: Tunnel) {
  const metres = Math.min(distance + Math.max(0, dt) * 11, section.metres)
  return {
    distance: metres,
    progress: section.metres ? metres / section.metres : 1,
    finished: metres >= section.metres,
  }
}

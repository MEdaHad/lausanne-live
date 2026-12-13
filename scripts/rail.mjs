// Run with Node 24. All geometry is built in metres. x lateral, y up, z aft.
import { writeFileSync, mkdirSync } from 'node:fs'
import { rail } from '../src/rail.ts'

// Palette v1.0. sRGB, estimated under daylight. No certified operator paints.
const colors = {
  ivory: 'F1F2F0',
  pearl: 'DEDFE4',
  red: 'D71831',
  redDoor: 'CD1B30',
  burgundy: '962239',
  canary: 'FFC936',
  midnight: '26375F',
  navy: '202E49',
  tlBlue: '253F99',
  metroBlue: '233D8E',
  mint: '7CC35F',
  green: '3A8466',
  glass: '293B4B',
  skyGlass: '40576D',
  ceramic: '161E2A',
  rubber: '151B23',
  black: '0F1217',
  shadow: '303842',
  steel: '6D7681',
  inox: 'AEB6BC',
  white: 'FFFAE8',
  marker: 'FF2834',
  amber: 'FFB54F',
  matrix: '050506',
}
const display = {
  matrix: [0.01, 0.001, 0.001],
  white: [0.85, 0.77, 0.53],
  marker: [0.84, 0.03, 0.04],
  amber: [0.94, 0.51, 0.13],
}
const linear = (c) => (c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const materials = Object.entries(colors).map(([name, hex]) => ({
  name,
  pbrMetallicRoughness: {
    baseColorFactor: [...hex.match(/../g).map((x) => linear(parseInt(x, 16) / 255)), 1],
    roughnessFactor: /[gG]lass/.test(name)
      ? 0.14
      : ['steel', 'inox'].includes(name)
        ? 0.35
        : ['rubber', 'black'].includes(name)
          ? 0.82
          : 0.38,
    metallicFactor: ['steel', 'inox'].includes(name) ? 0.71 : /[gG]lass/.test(name) ? 0.23 : 0.08,
  },
  ...(display[name] ? { emissiveFactor: display[name] } : {}),
}))
let groups
const add = (a, b) => a.map((v, i) => v + b[i])
const sub = (a, b) => a.map((v, i) => v - b[i])
const mul = (a, f) => a.map((v) => v * f)
const unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1))
const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x]
const dot = (a, b) => a.reduce((n, t, i) => n + t * b[i], 0)
function face(mat, normal, ...pts) {
  const g = (groups[mat] ??= { pos: [], norm: [], idx: [] })
  const offset = g.pos.length / 3
  let n = unit(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])))
  if (dot(n, normal) < 0) {
    pts.reverse()
    n = mul(n, -1)
  }
  for (const pt of pts) {
    g.pos.push(...pt)
    g.norm.push(...n)
  }
  for (let i = 2; i < pts.length; i++) g.idx.push(offset, offset + i - 1, offset + i)
}
function box(m, x, y, z, w, h, d) {
  for (let i = 0; i < 3; i++)
    for (const s of [-1, 1]) {
      const n = [0, 0, 0]
      n[i] = s
      face(
        m,
        n,
        ...[
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([a, b]) => [x, y, z].map((v, j) => v + ([w, h, d][j] * [s, a, b][(j - i + 3) % 3]) / 2)),
      )
    }
}
function tube(m, p, q, r, N = 10) {
  const n = unit(sub(q, p)),
    u = unit(cross(n, Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1])),
    v = cross(n, u)
  const pts = Array.from({ length: N }, (_, i) =>
    add(mul(u, r * Math.sin((i * Math.PI * 2) / N)), mul(v, r * Math.cos((i * Math.PI * 2) / N))),
  )
  for (let i = 0; i < N; i++) {
    const x = pts[i],
      y = pts[(i + 1) % N]
    face(m, x, add(p, x), add(p, y), add(q, y), add(q, x))
  }
  face(m, mul(n, -1), ...pts.map((t) => add(p, t)))
  face(m, n, ...pts.map((t) => add(q, t)))
}
const glyphs = {
  1: [2, 6, 2, 2, 7],
  2: [7, 1, 7, 4, 7],
  S: [7, 4, 7, 1, 7],
  B: [6, 5, 6, 5, 6],
  F: [7, 4, 6, 4, 4],
  C: [7, 4, 4, 4, 7],
  L: [4, 4, 4, 4, 7],
  E: [7, 4, 6, 4, 7],
}
function lettering(word, m, s, x, y, z, h) {
  const unit = h / 5
  for (let i = 0; i < word.length; i++) {
    const glyph = glyphs[word[i]]
    if (!glyph) continue
    for (let j = 0; j < 5; j++)
      for (let k = 0; k < 3; k++)
        if (glyph[j] & (4 >> k)) {
          let d = z - s * (i * 4 + k - word.length * 2) * unit,
            b = y - j * unit
          face(m, [s, 0, 0], [x, b, d], [x, b, d + unit], [x, b + unit, d + unit], [x, b + unit, d])
        }
  }
}
function exportMesh(name) {
  let buff = [],
    length = 0
  const doc = {
    asset: { version: '2.0', generator: 'Lausanne Live / rail 1.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives: [] }],
    materials,
    buffers: [{ byteLength: 0 }],
    bufferViews: [],
    accessors: [],
  }
  function attr(a, index = false) {
    const b = Buffer.from(new (index ? Uint16Array : Float32Array)(a).buffer)
    if (b.byteLength === 0 || a.some((x) => !Number.isFinite(x)) || (index && a.some((x) => x > 65535)))
      throw Error(name)
    const view =
      doc.bufferViews.push({
        buffer: 0,
        byteOffset: length,
        byteLength: b.length,
        target: index ? 34963 : 34962,
      }) - 1
    const pad = Buffer.alloc((4 - (b.length % 4)) % 4)
    buff.push(b, pad)
    length += b.length + pad.length
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < a.length; i++) {
      const j = i % 3
      min[j] = Math.min(min[j], Math.fround(a[i]))
      max[j] = Math.max(max[j], Math.fround(a[i]))
    }
    return (
      doc.accessors.push({
        bufferView: view,
        componentType: index ? 5123 : 5126,
        count: index ? a.length : a.length / 3,
        type: index ? 'SCALAR' : 'VEC3',
        ...(index ? {} : { min, max }),
      }) - 1
    )
  }
  for (const [m, g] of Object.entries(groups)) {
    if (!colors[m]) throw Error(m)
    doc.meshes[0].primitives.push({
      attributes: { POSITION: attr(g.pos), NORMAL: attr(g.norm) },
      indices: attr(g.idx, true),
      material: Object.keys(colors).indexOf(m),
    })
  }
  doc.buffers[0].byteLength = length
  const json = Buffer.from(JSON.stringify(doc)),
    p = Buffer.alloc((4 - (json.length % 4)) % 4, 32)
  const size = json.length + p.length
  const header = Buffer.from(new Uint32Array([0x46546c67, 2, 28 + size + length, size, 0x4e4f534a]).buffer)
  const data = Buffer.concat([
    header,
    json,
    p,
    Buffer.from(new Uint32Array([length, 0x004e4942]).buffer),
    ...buff,
  ])
  writeFileSync('public/fleet/' + name + '.glb', data)
  console.log(name, data.length, 'bytes', doc.meshes[0].primitives.length, 'batches')
}

// Profile entries are height fraction, nose setback in metres and half-width multiplier.
// Wedge, wrap-around and flat-profile cabs have independent contours.
const types = {
  flirt: [
    1.44,
    3.94,
    0.55,
    0.17,
    'navy',
    'redDoor',
    [
      [0, 0.32, 0.92],
      [0.19, 0.04, 0.97],
      [0.31, 0, 1],
      [0.52, 0.36, 1],
      [0.86, 1.1, 0.98],
      [0.94, 1.48, 0.95],
      [1, 1.93, 0.82],
    ],
  ],
  duplex: [
    1.4,
    4.56,
    0.52,
    0.15,
    'midnight',
    'redDoor',
    [
      [0, 0.57, 0.92],
      [0.2, 0.06, 0.99],
      [0.3, 0, 1],
      [0.57, 0.51, 1],
      [0.82, 1.4, 0.97],
      [0.93, 1.95, 0.9],
      [1, 2.6, 0.76],
    ],
  ],
  icn: [
    1.415,
    3.89,
    0.56,
    0.17,
    'steel',
    'ivory',
    [
      [0, 0.67, 0.8],
      [0.12, 0.1, 0.91],
      [0.23, 0, 0.95],
      [0.33, 0.09, 0.99],
      [0.48, 0.48, 1],
      [0.77, 1.87, 0.998],
      [0.87, 2.57, 0.96],
      [0.95, 3.59, 0.88],
      [1, 4.72, 0.7],
    ],
  ],
  m1: [
    1.325,
    3.57,
    0.62,
    0.07,
    'pearl',
    'tlBlue',
    [
      [0, 0.09, 0.97],
      [0.1, 0, 1],
      [0.54, 0.025, 1],
      [0.93, 0.14, 0.997],
      [1, 0.21, 0.94],
    ],
  ],
  m2: [
    1.225,
    3.48,
    0.81,
    0.105,
    'steel',
    'pearl',
    [
      [0, 0.09, 0.96],
      [0.07, 0, 1],
      [0.31, 0.1, 1],
      [0.9, 0.64, 0.99],
      [0.97, 0.83, 0.96],
      [1, 1.12, 0.83],
    ],
  ],
  leb: [
    1.325,
    3.72,
    0.52,
    0.15,
    'navy',
    'mint',
    [
      [0, 0.35, 0.85],
      [0.2, 0.05, 0.94],
      [0.27, 0, 0.98],
      [0.52, 0.22, 1],
      [0.81, 0.98, 0.985],
      [0.96, 1.5, 0.94],
      [1, 2.02, 0.83],
    ],
  ],
}
function model(key, L, cab) {
  groups = {}
  const [W, H, bottom, curve, skirt, door, profile] = types[key]
  const m1 = key === 'm1',
    m2 = key === 'm2',
    leb = key === 'leb',
    duplex = key === 'duplex',
    icn = key === 'icn',
    flirt = key === 'flirt'
  const local = m1 || m2 || leb,
    front = -L / 2 + 0.28,
    tail = L / 2 - 0.14
  const nose = profile.at(-1)[1]
  const body = m2 ? 'pearl' : 'ivory',
    depth = H - bottom
  const skew = (t) => {
    const i = Math.max(
        1,
        profile.findIndex((a) => a[0] >= Math.min(1, t)),
      ),
      [a, b, c] = profile[i - 1],
      [d, e, f] = profile[i]
    return [b + ((t - a) * (e - b)) / (d - a), W * (c + ((t - a) * (f - c)) / (d - a))]
  }
  const pt = (t, x, z = 0) => {
    const [back, w] = skew(t)
    return [x * w, bottom + t * depth, front + (cab ? back + curve * x * x + 0.09 * x ** 10 : 0) + z]
  }
  function panel(m, t0, t1, w0, w1 = w0, d = 0.015, mid = 0) {
    for (let i = 0; i < 12; i++) {
      const points = (t, w, j) => pt(t, mid + w * (j / 6 - 1), -d)
      face(
        m,
        [0, 0, -1],
        points(t0, w0, i),
        points(t0, w0, i + 1),
        points(t1, w1, i + 1),
        points(t1, w1, i),
      )
    }
  }
  const mask = (t, v) => {
    if (!cab) return []
    if (icn)
      return [
        [0.24, 1.001, 0.76 + t * 0.22, 'red'],
        [0.47, 0.95, 0.52 + t * 0.2, 'ceramic'],
        [0.55, 0.87, 0.45 + t * 0.21, 'glass'],
      ]
    if (m1)
      return [
        [0.32, 0.94, 0.92, 'rubber'],
        [0.348, 0.918, 0.89, 'glass'],
      ]
    if (m2)
      return [
        [0.91, 1.001, 0.68, 'metroBlue'],
        [0.34, 0.925, 0.93, 'rubber'],
        [0.38, 0.888, 0.86, 'glass'],
        [0.17, 0.29, 0.73, 'ceramic'],
      ]
    if (leb)
      return [
        [0.76, 1.001, 0.83, 'mint'],
        [0.275, 0.961, 0.86, 'ceramic'],
        [0.42, 0.865, 0.79, 'glass'],
      ]
    return [
      [0.285, 1.001, 0.6 + Math.min(1, (t + v) / 2) * 0.38, 'red'],
      [0.415, 1.001, 0.46 + Math.min(1, (t + v) / 2) * 0.365, 'ceramic'],
      [0.463, 0.81, 0.39 + (t + v) * 0.176, 'glass'],
    ]
  }
  const cuts = [
    ...new Set([
      0,
      1,
      0.147,
      0.305,
      0.925,
      ...profile.map((a) => a[0]),
      ...mask(0, 0).flatMap(([a, b]) => [a, Math.min(1, b)]),
    ]),
  ].sort((a, b) => a - b)
  for (let j = 1; j < cuts.length; j++) {
    const a = cuts[j - 1],
      b = cuts[j]
    const paint = a < 0.147 && !m2 ? skirt : body
    panel(paint, a, b, 1, 1, 0)
    mask(a, a).forEach(([lo, hi, w, m], i) => {
      if (a >= lo && b <= hi) panel(m, a, b, w, mask(b, b)[i][2], 0.012 + i * 0.006)
    })
    for (const s of [-1, 1]) {
      const p = pt(a, s),
        q = pt(b, s)
      const joint = front + (cab ? nose + 0.44 : 0.1)
      const arch = (t) => W * (1 - Math.max(0, t - 0.925) * (m1 ? 0.59 : 1.64))
      const r = [s * arch(a), p[1], joint],
        u = [s * arch(b), q[1], joint]
      face(m1 && a >= 0.147 && b <= 0.305 ? 'tlBlue' : paint, [s, 0, 0], p, q, u, r)
      face(paint, [s, 0, 0], r, u, [s * arch(b), q[1], tail], [s * arch(a), p[1], tail])
    }
  }
  for (let i = 0; i < 12; i++) {
    let a = pt(1, i / 6 - 1),
      b = pt(1, (i + 1) / 6 - 1)
    const crown = W * (1 - 0.075 * (m1 ? 0.59 : 1.64))
    const joint = front + (cab ? nose + 0.44 : 0.1)
    const ends = (z) => [
      [crown * ((i + 1) / 6 - 1), H, z],
      [crown * (i / 6 - 1), H, z],
    ]
    face('steel', [0, 1, 0], a, b, ...ends(joint))
    face('steel', [0, 1, 0], ...ends(joint), ...ends(tail).reverse())
  }
  box('rubber', 0, bottom, 0, 2 * W - 0.16, 0.09, L - 1.36)
  box('shadow', 0, H * 0.5, tail - 0.012, 2 * W - 0.2, H - 0.2, 0.03)
  for (const z of cab ? [tail] : [tail, front]) {
    box('rubber', 0, H * 0.52, z, 1.75, H * 0.77, 0.26)
    for (let i = -1; i <= 1; i++) box('shadow', 0, H * 0.52, z + i * 0.086, 1.89, H * 0.8, 0.043)
  }
  if (cab) {
    for (const s of [-1, 1]) {
      if (m1) panel('tlBlue', 0.11, 0.316, 0.089, 0.089, 0.03, 0.894 * s)
      if (m2) panel('metroBlue', 0.05, 0.298, 0.129, 0.094, 0.026, 0.818 * s)
      const t = m1 ? 0.078 : m2 ? 0.224 : icn ? 0.37 : leb ? 0.28 : 0.355,
        r = m2 ? 0.06 : m1 ? 0.09 : 0.122,
        x = m2 ? 0.546 : m1 ? 0.848 : icn ? 0.664 : 0.739
      if (!m1 && !m2) panel('ceramic', t - 0.05, t + 0.05, 0.164, 0.154, 0.038, s * x)
      const lamp = pt(t, x * s, -0.064)
      for (const [mat, shift, size] of [
        ['steel', 0, r],
        ['white', 0, r * 0.73],
        ['marker', -s * 0.18, 0.073],
      ]) {
        const [X, Y, Z] = lamp
        tube(mat, [X + shift, Y, Z + 0.09], [X + shift, Y, Z - (mat === 'steel' ? 0 : 0.023)], size, 16)
      }
    }
    if (!icn) {
      const t = m2 ? 0.825 : m1 ? 0.856 : 0.86
      panel('matrix', t - 0.039, t + 0.039, 0.515, 0.515, 0.075)
    }
    if (duplex || flirt) {
      for (const s of [-1, 1]) {
        box('steel', s * 0.957, 0.94, front + 0.04, 0.322, 0.435, 0.334)
        box('rubber', s * 0.957, 0.94, front - 0.138, 0.307, 0.379, 0.141)
        for (let i = 0; i < 4; i++)
          box('shadow', s * 0.957, 0.824 + i * 0.076, front - 0.215, 0.273, 0.033, 0.029)
      }
    }
    if (!icn && !m1) box('rubber', 0, 0.83, front - 0.048, 1.1, 0.4, 0.26)
    if (!icn) {
      box('steel', 0, 0.77, front - 0.153, 0.45, 0.24, 0.204)
      tube('rubber', [0, 0.77, front - 0.12], [0, 0.77, front - 0.268], 0.097)
    }
    for (const s of [-1, 1]) {
      const w = icn ? 0.57 : m1 ? 0.4 : m2 ? 0.4 : 0.504
      tube('black', pt(w, 0.33 * s, -0.061), pt(w + 0.18, 0.16 * s, -0.061), 0.019, 6)
    }
  }

  const start = front + (cab ? nose + 1.28 : 0.45),
    end = tail - 0.48
  const bs = duplex ? 0.8 : m1 ? 1.06 : m2 ? 1.2 : icn ? 1.93 : 1.33
  const wh = duplex ? 1.05 : m1 ? 1.45 : m2 ? 1.32 : icn ? 0.93 : 1.21
  const doors = icn
    ? [...(cab ? [start + 1.05] : [start + 1.1, end - 1.1])]
    : m2
      ? [start + 1, (start + end) / 2, end - 1]
      : m1
        ? [start + 0.91, end - 1.95]
        : duplex
          ? [start + 1.9, end - 3.66]
          : [start + (end - start) * 0.242, start + (end - start) * 0.75]
  const dw = icn ? 0.96 : m2 ? 1.6 : 1.47
  for (const s of [-1, 1]) {
    const side = (m, y, z, h, d, offset = 0.012) => box(m, s * (W + offset), y, z, 0.014, h, d)
    function window(y, h, z, w) {
      const edge = local ? 0.085 : 0.051
      side('rubber', y, z, h, w, 0.028)
      side('glass', y, z, h - 2 * edge, w - 2 * edge, 0.052)
      side('skyGlass', y + h * 0.31, z, h * 0.125, w - 2 * edge, 0.073)
      if (w > 2.3) side('ceramic', y, z, h, 0.065, 0.081)
      side('inox', y - h / 2 - 0.021, z, 0.031, w, 0.033)
    }
    if (!local || leb) {
      side(
        leb ? 'mint' : icn ? 'red' : duplex ? 'midnight' : 'red',
        H - 0.296,
        (start + end) / 2,
        0.149,
        end - start + 0.7,
      )
      if (!duplex && !leb) side('ceramic', bs + wh / 2, (start + end) / 2, wh + 0.025, end - start)
      if (duplex) side('midnight', 2.69, (start + end) / 2, 0.106, end - start + 0.5)
    }
    if (m1) side('tlBlue', 1.246, (start + end) / 2, 0.13, end - start + 0.5)
    if (cab) {
      const z = front + (icn ? 3.3 : m1 ? 0.52 : m2 ? 1.11 : leb ? 1.49 : 1.59)
      const poly = (mat, x, points) => face(mat, [s, 0, 0], ...points.map(([Z, y]) => [s * x, y, Z]))
      const low = m1 ? 1.67 : m2 ? 1.76 : icn ? 2.08 : 1.82,
        high = H - (icn ? 0.72 : duplex ? 1.44 : 0.69)
      poly('ceramic', W + 0.022, [
        [z - 0.37, low + 0.07],
        [z + (m1 ? -0.32 : 0.28), high],
        [start - 0.33, high],
        [start - 0.33, low],
      ])
      poly('glass', W + 0.039, [
        [z - 0.19, low + 0.15],
        [z + (m1 ? -0.24 : 0.36), high - 0.085],
        [start - 0.415, high - 0.085],
        [start - 0.415, low + 0.13],
      ])
      if (duplex || flirt) side('rubber', 2.05, z + 0.14, 0.28, 0.128, 0.112)
    }
    let last = start
    for (const d of [...doors, end + dw / 2]) {
      const extent = d - dw / 2 - last
      if (extent > 0.59) {
        const count = icn
          ? Math.max(1, Math.round(extent / 1.93))
          : Math.max(1, Math.round(extent / (local ? 3.84 : 2.25)))
        for (let i = 0; i < count; i++) {
          const center = last + (extent * (i + 0.5)) / count
          if (duplex && ((last === start && cab) || d > end)) {
            window(2.21, 0.88, center, extent / count - 0.33)
          } else window(bs + wh / 2, wh, center, extent / count - (local ? 0.26 : duplex ? 0.24 : 0.064))
          if (duplex) window(3.65, 1.13, center, extent / count - 0.06)
        }
      }
      if (d > end) break
      const low = icn ? 1.14 : duplex ? 0.59 : m1 ? 0.83 : m2 ? 0.92 : 0.73
      const top = icn ? 3.11 : duplex ? 3.3 : m1 ? 3.01 : m2 ? 3.16 : 2.89
      if (icn) side('burgundy', 2.335, d + 0.85, 0.91, 0.76, 0.04)
      side('rubber', (top + low) / 2, d, top - low + 0.053, dw + 0.065, 0.06)
      side(door, (top + low) / 2, d, top - low, dw, 0.08)
      if (!icn) side('rubber', (top + low) / 2, d, top - low, 0.026, 0.115)
      for (const offset of icn ? [0] : [-dw * 0.236, dw * 0.236]) {
        side('rubber', top - 0.715, d + offset, 1.06, dw * 0.353, 0.111)
        side('glass', top - 0.715, d + offset, 0.95, dw * 0.308, 0.127)
      }
      side('inox', low, d, 0.066, dw + 0.04, 0.123)
      side('canary', low + 0.85, d + dw * 0.39, 0.114, 0.069, 0.131)
      if (!local) {
        lettering(
          cab && d === doors[0] ? '1' : '2',
          icn ? 'rubber' : 'ivory',
          s,
          s * (W + 0.144),
          top - 0.119,
          d + 0.176,
          0.171,
        )
        if (cab && d === doors[0]) side('canary', top + 0.08, d, 0.101, dw, 0.108)
      }
      last = d + dw / 2
    }
    if (!local) {
      lettering(
        'SBB CFF FFS',
        'rubber',
        s,
        s * (W + 0.069),
        duplex ? 2.989 : icn ? 1.668 : 1.237,
        duplex ? end - 1.74 : icn ? start + 4.9 : start + 1.24,
        0.195,
      )
    } else if (leb) lettering('LEB', 'green', s, s * (W + 0.069), 1.239, start + 1.24, 0.25)
    if (m1) side('tlBlue', 1.49, front + 0.9, 0.43, 1.34)
    if (m2) side('metroBlue', 1.365, front + 0.46, 0.52, 0.75)
    if (!local || leb)
      side(
        leb ? 'mint' : duplex ? 'midnight' : 'red',
        H - 0.296,
        front + (cab ? nose + 0.668 : 0.1),
        0.149,
        cab ? 0.514 : 0.31,
      )
  }
  // bogies and brake discs
  for (const z of [front + (cab ? (icn ? 4.58 : 2.47) : 1.31), tail - 1.36]) {
    box('shadow', 0, 0.52, z, 1.67, 0.45, 2.58)
    for (const s of [-1, 1]) {
      const x = m2 ? 0.98 : leb ? 0.523 : 0.758
      for (const k of [-0.885, 0.885]) {
        tube(
          m2 ? 'rubber' : 'steel',
          [s * (x - 0.104), 0.362, z + k],
          [s * (x + 0.104), 0.362, z + k],
          0.362,
          20,
        )
        tube('shadow', [s * (x + 0.105), 0.362, z + k], [s * (x + 0.204), 0.362, z + k], 0.25, 12)
        tube('inox', [s * (x + 0.204), 0.362, z + k], [s * (x + 0.238), 0.362, z + k], 0.112, 10)
      }
      box('shadow', s * (x + 0.2), 0.42, z, 0.145, 0.161, 1.7)
    }
  }
  for (const z of [-L * 0.19, L * 0.29]) {
    box('steel', 0, H + 0.052, z, W * 1.47, 0.157, L * 0.19)
    for (const s of [-1, 1])
      for (let j = 0; j < 11; j++)
        box('shadow', s * 0.45, H + 0.14, z + j * 0.126 - 0.61, 0.55, 0.03, 0.051)
  }
  if (!m2 && cab) {
    let z = L * 0.11
    box('shadow', 0, H + 0.084, z, 1.63, 0.19, 1.71)
    for (const s of [-1, 1]) {
      tube('rubber', [s * 0.4, H + 0.208, z - 0.51], [s * 0.3, H + 0.705, z + 0.74], 0.043)
      tube('steel', [s * 0.3, H + 0.705, z + 0.74], [s * 0.4, H + 1.07, z - 0.54], 0.029)
    }
    tube('shadow', [-0.9, H + 1.07, z - 0.54], [0.9, H + 1.07, z - 0.54], 0.045)
  }
  exportMesh(key + '-' + (cab ? 'cab' : 'coach'))
}
mkdirSync('public/fleet', { recursive: true })
for (const [id, train] of Object.entries(rail)) {
  model(id, train.lengths[0], true)
  model(id, train.lengths[1], false)
}

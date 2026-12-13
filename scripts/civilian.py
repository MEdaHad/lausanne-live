"""Build lightweight Swiss city traffic props. Coordinates are metres, -Z forward.

The body and rotating wheels have separate nodes. Each uses one primitive and
TEXCOORD_0.x stores a material ID, so paint and lamps never require draw splits.
"""

import itertools
import json
import math
import struct
from pathlib import Path

import numpy as np

# length, width, height, wheelbase, tyre radius, belt, glass limits, roof limits
VEHICLES = {
    "compact": (4.03, 1.78, 1.485, 2.55, 0.307, 0.89, -1.18, 1.91, -0.48, 1.46),
    "saloon": (4.72, 1.855, 1.435, 2.84, 0.335, 0.85, -1.26, 1.87, -0.39, 0.88),
    "van": (5.04, 1.96, 1.984, 3.18, 0.358, 1.04, -1.90, 2.47, -1.24, 2.33),
    "estate": (4.79, 1.885, 1.522, 2.83, 0.338, 0.90, -1.18, 2.32, -0.39, 1.83),
    "crossover": (4.36, 1.89, 1.674, 2.65, 0.351, 0.966, -1.18, 2.08, -0.55, 1.54),
}
(
    PAINT,
    GLASS,
    TRIM,
    RUBBER,
    CHROME,
    DARK,
    STOP,
    BEAM,
    TURN,
    PLATE,
    GRILLE,
    RED,
    SILVER,
) = range(13)


class Mesh:
    def __init__(self):
        self.points, self.normals, self.indices, self.uv = [], [], [], []

    def grid(self, rows, kind):
        pts = np.asarray(rows)
        h, w = pts.shape[:2]
        dv, du = np.gradient(pts, axis=(0, 1))
        n = np.cross(du, dv)
        n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-9)
        n[np.linalg.norm(n, axis=2) < 0.5] = [0, 1, 0]
        first = len(self.points)
        self.points.extend(pts.reshape(-1, 3))
        self.normals.extend(n.reshape(-1, 3))
        self.uv.extend([(kind, 0)] * (w * h))
        for i in range(h - 1):
            for j in range(w - 1):
                k = first + i * w + j
                self.indices.extend([k, k + 1, k + w, k + 1, k + w + 1, k + w])

    def box(self, x, y, z, w, h, d, kind):
        a, b, c = np.array([x, y, z]) - np.array([w, h, d]) * 0.5
        u, v, t = a + w, b + h, c + d
        for i in (c, t):
            self.grid([[(a, b, i), (u, b, i)], [(a, v, i), (u, v, i)]], kind)
        for i in (b, v):
            self.grid([[(a, i, c), (u, i, c)], [(a, i, t), (u, i, t)]], kind)
        for i in (a, u):
            self.grid([[(i, b, c), (i, b, t)], [(i, v, c), (i, v, t)]], kind)

    def oval(self, center, radii, kind):
        self.grid(
            [
                [
                    np.array(center)
                    + np.array(radii)
                    * [
                        math.cos(a) * math.cos(b),
                        math.sin(b),
                        math.sin(a) * math.cos(b),
                    ]
                    for a in np.linspace(0, math.tau, 13)
                ]
                for b in np.linspace(-1.56, 1.56, 7)
            ],
            kind,
        )


def tyre(radius):
    tyre = Mesh()

    def ring(profile, kind):
        tyre.grid(
            [
                [
                    (x, r * radius * math.cos(t), r * radius * math.sin(t))
                    for t in np.linspace(0, math.tau, 29)
                ]
                for x, r in profile
            ],
            kind,
        )

    ring(
        [
            (-0.102, 0.68),
            (-0.113, 0.87),
            (-0.089, 0.99),
            (-0.063, 1),
            (0.064, 1),
            (0.09, 0.99),
            (0.113, 0.87),
            (0.11, 0.68),
        ],
        RUBBER,
    )
    ring([(-0.109, 0.7), (0.11, 0.7), (0.113, 0.64)], CHROME)
    ring([(0.044, 0.65), (0.045, 0.001)], DARK)
    ring([(0.054, 0.49), (0.055, 0.13)], SILVER)
    ring([(0.116, 0.176), (0.117, 0.001)], TRIM)
    ring([(0.117, 0.181), (0.117, 0.153)], CHROME)
    for t in np.linspace(0, math.tau, 6)[:-1]:
        for side in (-1, 1):
            tyre.grid(
                [
                    [
                        (
                            x,
                            radius * r * math.cos(angle + q),
                            radius * r * math.sin(angle + q),
                        )
                        for q in (-w, w)
                    ]
                    for x, r, angle, w in (
                        (0.113, 0.14, t, 0.2),
                        (0.096, 0.41, t + side * 0.112, 0.093),
                        (0.112, 0.65, t + side * 0.245, 0.064),
                    )
                ],
                CHROME,
            )
    return tyre


def body(model):
    L, W, H, B, R, waist, front, back, roof1, roof2 = VEHICLES[model]
    m = Mesh()
    w, h = W / 2, L / 2
    tall = model == "van"
    suv = model in ("crossover", "estate")
    axles = [-B / 2 - 0.044, B / 2 - 0.044]
    rad = R + 0.055

    def side(z):
        edge = max(0, (abs(z) - h + 0.37) / 0.37)
        return w - 0.13 * edge**2 - 0.013 * (1 - (z / h) ** 2)

    def belt(z):
        return waist - 0.105 * max(0, (-z - h + 0.99) / 0.99) ** 1.45 + 0.039 * z / h

    def opening(z):
        d = min(abs(z - q) for q in axles)
        return R + math.sqrt(max(0, rad * rad - d * d)) if d <= rad + 0.00001 else 0.171

    knots = sorted(
        set(
            list(np.linspace(-h, h, 23))
            + [
                q + rad * math.cos(a)
                for a in np.linspace(0, math.pi, 15)
                for q in axles
            ]
            + [q + i * (rad + 0.009) for q in axles for i in (-1, 1)]
            + [front, back]
        )
    )

    # Flared wheel arches and rolled shoulders.
    def cross_section(z, sign):
        t = opening(z)
        a, b = side(z), belt(z)
        return [
            (sign * (a + dx), y, z)
            for dx, y in (
                (-0.041, t),
                (-0.004, t + 0.022),
                (0.003, t + (b - t) * 0.39),
                (0.005, t + (b - t) * 0.64),
                (-0.002, b - 0.096),
                (-0.015, b - 0.045),
                (-0.044, b - 0.012),
                (-0.09, b),
                (-0.168, b + 0.008),
            )
        ]

    for sign in (-1, 1):
        m.grid([cross_section(z, sign) for z in knots], PAINT)
        m.grid(
            [
                [(sign * (side(z) - 0.041), opening(z), z), (sign * 0.56, 0.145, z)]
                for z in knots
            ],
            TRIM,
        )
        for axle in axles:
            m.grid(
                [
                    [
                        (
                            sign * (side(axle + rad * math.cos(a)) + 0.013),
                            R + (rad + dr) * math.sin(a),
                            axle + (rad + dr) * math.cos(a),
                        )
                        for dr in (-0.01, 0.026 if suv else 0.009)
                    ]
                    for a in np.linspace(0, math.pi, 17)
                ],
                TRIM if suv else PAINT,
            )
        m.box(
            sign * (w - 0.022), 0.191, -0.044, 0.055, 0.078, B - 2 * rad - 0.042, TRIM
        )
        m.box(
            sign * (w + 0.007), 0.226, -0.044, 0.009, 0.012, B - 2 * rad - 0.1, SILVER
        )
    m.grid(
        [
            [
                (-side(z) + 0.165, belt(z) + 0.005, z),
                (0, belt(z) + 0.034, z),
                (side(z) - 0.165, belt(z) + 0.005, z),
            ]
            for z in knots
        ],
        PAINT,
    )
    m.box(0, 0.17, 0, 1.33, 0.06, L - 0.33, TRIM)

    # Wrap independently sloped glazing around a rounded roof.
    def cabin(l, t, sign):
        y0 = belt(l) + 0.008
        z = (
            l
            + (
                roof1
                - front
                + ((l - front) / (back - front)) * (roof2 - back - roof1 + front)
            )
            * t
        )
        x = (
            side(l)
            - 0.081
            - (0.065 if tall else 0.137) * t
            + 0.018 * math.sin(t * math.pi)
        )
        return np.array([sign * x, y0 + (H - 0.062 - y0) * t, z])

    for sign in (-1, 1):
        middle = -0.34 if tall else 0.17
        lines = [front, front + 0.118, middle - 0.048, middle + 0.053]
        if tall or model == "estate":
            lines.extend([1.12, 1.194])
        lines.extend([back - (0.24 if tall else 0.26), back])
        for i, (a, b) in enumerate(itertools.pairwise(lines)):
            skin = (
                GLASS if i % 2 else (TRIM if i == 2 or i == 4 and not tall else PAINT)
            )

            def panel(t0, t1, kind, a=a, b=b, sign=sign):
                m.grid(
                    [
                        [cabin(z, t, sign) for z in np.linspace(a, b, 6)]
                        for t in (t0, (t0 + t1) / 2, t1)
                    ],
                    kind,
                )

            panel(0, 0.048, SILVER if not tall else TRIM)
            panel(0.048, 0.092, TRIM)
            panel(0.092, 0.932, skin)
            panel(0.932, 0.988, TRIM)
            panel(0.988, 1, PAINT)
        for z in (
            max(front + 0.125, axles[0] + rad + 0.04),
            middle,
            min(1.24, back - 0.24),
        ):
            pts = cross_section(z, sign)
            m.grid(
                [
                    [(sign * (abs(x) + 0.008), y, z + t) for t in (-0.006, 0.006)]
                    for x, y, _ in pts[1:-1]
                ],
                DARK,
            )
        for z in (middle - 0.14, 1.034):
            m.box(
                sign * (side(z) - 0.005), belt(z) - 0.128, z, 0.044, 0.037, 0.169, TRIM
            )
            m.box(
                sign * (side(z) + 0.022),
                belt(z) - 0.121,
                z,
                0.012,
                0.019,
                0.144,
                SILVER,
            )
        # Hinged mirror with a separate glass back and indicator repeater.
        z = front + 0.32
        m.box(sign * (w - 0.002), waist + 0.077, z, 0.214, 0.052, 0.07, TRIM)
        m.oval((sign * (w + 0.097), waist + 0.121, z), (0.112, 0.066, 0.072), PAINT)
        m.oval(
            (sign * (w + 0.1), waist + 0.119, z + 0.043), (0.097, 0.051, 0.035), GLASS
        )
        m.box(sign * (w + 0.102), waist + 0.108, z - 0.064, 0.138, 0.013, 0.012, TURN)
    for l, sign in ((front, -1), (back, 1)):
        for lo, hi, mat in [(0, 0.065, TRIM), (0.065, 0.922, GLASS), (0.922, 1, TRIM)]:

            def screen(t, q, l=l, sign=sign):
                x, y, z = cabin(l, t, 1)
                return (
                    x * q,
                    y + 0.039 * (1 - q * q),
                    z + sign * (0.083 - 0.067 * t) * (1 - q * q),
                )

            m.grid(
                [
                    [screen(t, q) for q in np.linspace(-1, 1, 9)]
                    for t in (lo, (lo + hi) * 0.5, hi)
                ],
                mat,
            )
        if l == front:
            for place in (-0.41, 0.39):
                m.grid(
                    [
                        [
                            np.array(screen(t + dy, place + dx)) + [0, 0, -0.008]
                            for dx, t in (
                                (-0.42, 0.136),
                                (-0.18, 0.112),
                                (0.08, 0.10),
                                (0.36, 0.105),
                            )
                        ]
                        for dy in (0, 0.014)
                    ],
                    TRIM,
                )
        if l == back and model != "saloon":
            m.box(0, H - 0.052, roof2 + 0.042, 1.30, 0.057, 0.129, PAINT)
            m.box(0, H - 0.079, roof2 + 0.107, 0.39, 0.022, 0.014, STOP)

    def roof(l, q):
        x, y, z = cabin(l, 1, 1)
        return (x * q, y + 0.062 * (1 - q**4), z)

    m.grid(
        [
            [roof(l, q) for q in np.linspace(-1, 1, 13)]
            for l in np.linspace(front, back, 11)
        ],
        PAINT,
    )
    if suv:
        for sign in (-1, 1):
            m.box(
                sign * 0.624,
                H + 0.012,
                (roof1 + roof2) / 2,
                0.041,
                0.052,
                roof2 - roof1 - 0.17,
                SILVER,
            )
    for sign in (-1, 1):
        # Front and tailgate panels taper into the wheel shoulders.
        depth = sign * h
        sec = cross_section(depth, 1)
        m.grid(
            [
                [
                    (x * f, y, depth + sign * 0.038 * (1 - f * f))
                    for f in np.linspace(-1.0, 1.0, 11)
                ]
                for x, y, z in sec[:-1]
            ],
            PAINT,
        )
        m.grid(
            [
                [
                    (x * f, y + pad * (1 - f * f), depth + sign * extent * (1 - f * f))
                    for f in np.linspace(-1.0, 1.0, 11)
                ]
                for x, y, extent, pad in [
                    (sec[-2][0], sec[-2][1], 0.038, 0),
                    (sec[-1][0], sec[-1][1], 0, 0.022),
                ]
            ],
            PAINT,
        )

        def badge(x, y, wid, ht, offset, kind, sign=sign, depth=depth):
            m.box(x, y, depth + sign * offset, wid, ht, 0.022, kind)

        def band(x0, x1, y0, y1, lo, hi, offset, kind, sign=sign):
            # Roll the lamp edges around each corner to the fenders.
            def point(t, flip, top):
                x = x0 + (x1 - x0) * t
                arc = max(0, x - (w - 0.14))
                return (
                    x * flip,
                    y0 + (y1 - y0) * t + top * (lo + (hi - lo) * t),
                    sign
                    * (h + 0.038 * (1 - (x / (w - 0.13)) ** 2) - arc * 1.38 + offset),
                )

            for flip in (-1, 1):
                m.grid(
                    [
                        [point(t, flip, top) for t in np.linspace(0, 1, 12)]
                        for top in (-0.5, 0.5)
                    ],
                    kind,
                )

        badge(0, 0.204, 1.388, 0.086, 0.036, TRIM)
        badge(0, 0.225, 1.14, 0.012, 0.051, SILVER)
        light = belt(depth) - 0.126
        if sign == -1:
            # Air intake, dark radiator slats and LED running lights.
            badge(0, 0.355, 0.914, 0.176, 0.044, GRILLE)
            for z in range(4):
                badge(0, 0.29 + z * 0.042, 0.903, 0.009, 0.058, DARK)
            badge(0, light - 0.027, 0.741, 0.152, 0.042, TRIM)
            for z in range(3):
                badge(
                    0,
                    light - 0.085 + z * 0.048,
                    0.722,
                    0.013,
                    0.055,
                    SILVER if z == 2 else DARK,
                )
            band(
                0.366,
                w - 0.032,
                light - 0.006,
                light + 0.065,
                0.131,
                0.116,
                0.029,
                TRIM,
            )
            band(0.397, w - 0.088, light - 0.03, light + 0.02, 0.04, 0.06, 0.044, PLATE)
            band(
                0.368, w - 0.039, light + 0.039, light + 0.11, 0.019, 0.023, 0.048, BEAM
            )
            band(
                0.672,
                w - 0.088,
                light - 0.046,
                light + 0.009,
                0.017,
                0.016,
                0.055,
                TURN,
            )
            band(0.518, w - 0.148, 0.327, 0.362, 0.10, 0.16, 0.042, GRILLE)
            band(0.54, w - 0.172, 0.335, 0.366, 0.018, 0.02, 0.053, BEAM)
            badge(0, light + 0.018, 0.066, 0.043, 0.078, CHROME)
        else:
            badge(0, 0.301, 1.251, 0.105, 0.05, TRIM)
            if model != "van":
                badge(0, light - 0.007, 1.269, 0.071, 0.044, TRIM)
                badge(0, light + 0.009, 1.14, 0.014, 0.057, RED)
            band(
                0.307, w - 0.04, light - 0.008, light + 0.048, 0.069, 0.145, 0.036, RED
            )
            band(
                0.349,
                w - 0.038,
                light + 0.012,
                light + 0.102,
                0.022,
                0.025,
                0.051,
                STOP,
            )
            band(
                0.534, w - 0.076, light - 0.023, light + 0.02, 0.021, 0.022, 0.052, TURN
            )
            band(0.586, w - 0.131, 0.321, 0.336, 0.024, 0.022, 0.059, RED)
            badge(0, light - 0.09, 0.097, 0.024, 0.056, CHROME)
            for flip in (-1, 1):
                badge(flip * 0.522, 0.259, 0.151, 0.043, 0.06, SILVER)
                badge(flip * 0.522, 0.259, 0.125, 0.026, 0.074, TRIM)
            if tall:
                m.box(0, 1.39, h - 0.043, 0.035, 0.889, 0.085, TRIM)
                for flip in (-1, 1):
                    badge(flip * 0.762, 1.064, 0.066, 0.508, 0.013, RED)
                    badge(flip * 0.762, 1.085, 0.021, 0.42, 0.025, STOP)
        plate = 0.449 if sign < 0 else 0.51
        badge(0, plate, 0.422, 0.12, 0.069, TRIM)
        badge(0, plate, 0.402, 0.104, 0.081, PLATE)
        # Fictional graphic strokes in place of a real registration.
        for i in range(7):
            x = -0.118 + 0.039 * i
            badge(x, plate, 0.015 if i % 3 == 0 else 0.022, 0.042, 0.094, DARK)
        badge(-0.166, plate, 0.025, 0.042, 0.094, RED)
        badge(0.162, plate, 0.025, 0.042, 0.094, DARK)
    return m, axles


def pack(model):
    data = bytearray()
    views, acc = [], []

    def field(values, index=False):
        data.extend(bytes(-len(data) % 4))
        a = np.asarray(values, dtype="<u2" if index else "<f4")
        views.append(
            {
                "buffer": 0,
                "byteOffset": len(data),
                "byteLength": a.nbytes,
                "target": 34963 if index else 34962,
            }
        )
        data.extend(a.tobytes())
        acc.append(
            {
                "bufferView": len(views) - 1,
                "componentType": 5123 if index else 5126,
                "count": len(a),
                "type": "SCALAR" if index else "VEC" + str(a.shape[1]),
                "min": np.atleast_1d(a.min(axis=0)).tolist(),
                "max": np.atleast_1d(a.max(axis=0)).tolist(),
            }
        )
        return len(acc) - 1

    def mesh(m):
        return {
            "primitives": [
                {
                    "attributes": {
                        "POSITION": field(m.points),
                        "NORMAL": field(m.normals),
                        "TEXCOORD_0": field(m.uv),
                    },
                    "indices": field(m.indices, True),
                    "material": 0,
                }
            ]
        }

    hull, axles = body(model)
    _, width, _, _, radius, *_ = VEHICLES[model]
    nodes = [{"name": "shell", "mesh": 0}]
    for i, z in enumerate(axles):
        for sign, name in [(-1, "L"), (1, "R")]:
            nodes.append(
                {
                    "mesh": 1,
                    "name": ("front" if i == 0 else "rear") + name,
                    "translation": [sign * (width * 0.5 - 0.109), radius, z],
                    "rotation": [0, 1, 0, 0] if sign < 0 else [0, 0, 0, 1],
                }
            )
    meshes = [mesh(hull), mesh(tyre(radius))]
    data.extend(bytes(-len(data) % 4))
    obj = {
        "asset": {"version": "2.0", "generator": "Lausanne Live / civilian.py"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": meshes,
        "materials": [{"name": "traffic", "doubleSided": True}],
        "accessors": acc,
        "bufferViews": views,
        "buffers": [{"byteLength": len(data)}],
    }
    payload = json.dumps(obj, separators=(",", ":")).encode()
    payload += b" " * (-len(payload) % 4)
    header = struct.pack(
        "<4sIII4s", b"glTF", 2, 28 + len(payload) + len(data), len(payload), b"JSON"
    )
    path = Path("public/models") / (model + ".glb")
    path.write_bytes(header + payload + struct.pack("<I4s", len(data), b"BIN\0") + data)
    print(path, len(hull.indices) // 3, "body triangles", path.stat().st_size, "bytes")


if __name__ == "__main__":
    for model in VEHICLES:
        pack(model)

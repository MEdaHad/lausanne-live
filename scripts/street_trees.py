# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy", "scipy", "pyproj"]
# ///
"""Regenerate street-safe GLB instances from the unchanged forest survey."""

import json
import math
from pathlib import Path

import numpy as np
from forest_model import write_glb
from scipy.spatial import cKDTree


def branching(detail):
    positions, colors, indices, uv = [], [], [], []

    def tube(a, b, width, tip, sides=4):
        delta = np.subtract(b, a)
        u = np.cross(delta, [1, 0, 0])
        u = u / np.linalg.norm(u)
        v = np.cross(delta, u)
        v = v / np.linalg.norm(v)
        for j in range(sides):
            angle = math.tau * j / sides
            p = len(positions)
            q = p + 2 if j < sides - 1 else p - 2 * j
            for center, radius in ((a, width), (b, tip)):
                positions.append(
                    center + radius * (u * math.cos(angle) + v * math.sin(angle))
                )
                colors.append([0.109, 0.074, 0.047])
                uv.append((-1, 0))
            indices.extend([p, q, p + 1, q, q + 1, p + 1])

    def spray(base, peak, along, size, tone):
        # Intersecting, inclined branch sprays, with UVs local to one atlas cell.
        start = len(positions)
        side = np.array([math.cos(along), 0, math.sin(along)]) * size
        for v, center in enumerate((np.array(base), np.array(peak))):
            for x in range(2):
                positions.append(center + side * (2 * x - 1))
                colors.append(np.array([0.17, 0.29, 0.086]) * tone * (0.52 + v * 0.6))
                uv.append((x, v))
        indices.extend(start + n for n in (0, 1, 2, 1, 3, 2))

    if detail < 2:
        tube((0, -0.29, 0), (0.016, 0.32, 0.02), 0.073, 0.046, 6 if not detail else 4)
        tube((0.016, 0.32, 0.02), (-0.035, 0.75, 0.05), 0.046, 0.009)
    if detail == 2:
        for j in range(3):
            spray((0, 0.10, 0), (0, 1, 0), j * math.pi / 3, 1.05, 0.96)
        spray((-0.91, 0.53, 0), (0.91, 0.76, 0), math.pi / 2, 0.99, 0.94)
    elif detail == 1:
        for j in range(7):
            a = j * 2.39996
            c, s = math.cos(a), math.sin(a)
            h = 0.27 + j * 0.043
            spray(
                (0, h, 0),
                (0.89 * c, h + 0.40, 0.89 * s),
                a + 1.57,
                0.67,
                0.72 + h * 0.50,
            )
        for j in range(2):
            spray((0, 0.39, 0), (0.01, 1, 0), j * 1.57, 0.81, 1.03)
    else:
        for j in range(11):
            a = j * 2.39996
            c, s = math.cos(a), math.sin(a)
            h = 0.26 + j * 0.04
            r = 0.82 - 0.0048 * (j - 2) ** 2
            base = (0.01, h, 0.02)
            fork = (0.50 * r * c, h + 0.094, 0.50 * r * s)
            tip = (0.87 * r * c, h + 0.194, 0.87 * r * s)
            tube(base, fork, 0.032 - j * 0.0015, 0.014, 4)
            tube(fork, tip, 0.015, 0.004, 3)
            for k in (-1, 1):
                angle = a + k * 0.46
                x, z = math.cos(angle), math.sin(angle)
                off = (r * x * 0.88, h + 0.174, r * z * 0.88)
                tube(fork, off, 0.011, 0.003, 3)
                spray(
                    fork,
                    (1.2 * r * x, h + 0.255 + 0.025 * k, 1.2 * r * z),
                    angle + 1.57,
                    0.36,
                    0.62 + h * 0.55,
                )
            spray(
                fork,
                (0.97 * r * c, h + 0.334, 0.97 * r * s),
                a + 0.28,
                0.34,
                0.68 + h * 0.72,
            )
            if j < 8:
                spray(
                    fork,
                    (1.25 * r * c, h + 0.116, 1.25 * r * s),
                    a + 1.57,
                    0.38,
                    0.68 + h * 0.71,
                )
        for j in range(3):
            spray((-0.02, 0.63, 0), (0.04, 1, 0.08), j * 1.047, 0.42, 1.11)
    return positions, colors, indices, uv


def regenerate():
    out = Path("public/trees")
    out.mkdir(exist_ok=True)
    index = json.loads(Path("public/forest/index.json").read_text())
    streets = json.loads(Path("public/streets.json").read_text(encoding="utf8"))
    road = np.array(
        [[x, y, z, w["width"] * 0.5] for w in streets for x, y, z in w["points"]]
    )
    scale = [76720, 111170]
    tree = cKDTree(road[:, :2] * scale)
    excluded = 0
    for tile in index["tiles"]:
        crowns = np.array(json.loads(Path("public" + tile["url"]).read_text()))
        distance, i = tree.query(crowns[:, :2] * scale, k=5)
        dz = np.abs(road[i, 2] - crowns[:, 2, None])
        clearance = np.min(np.where(dz < 6, distance - road[i, 3], 100), axis=1)
        excluded += int(np.sum(clearance < 0.46))
        # Retain survey coordinates and heights. Narrow only the inferred lateral
        # extent near a carriageway, and exclude misclassified on-lane clusters.
        crowns[:, 4] = np.minimum(crowns[:, 4], np.maximum(clearance + 0.52, 0.8))
        crowns = crowns[clearance >= 0.46]
        crowns = crowns[np.argsort(-crowns[:, 4])]
        write_glb(
            out / Path(tile["model"]).name,
            crowns,
            tile["origin"],
            mesh_factory=branching,
            varied=True,
        )
    print(
        index["count"] - excluded, "rendered,", excluded, "on-lane patches suppressed"
    )


if __name__ == "__main__":
    regenerate()

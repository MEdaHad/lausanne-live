# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy", "scipy", "pyproj"]
# ///
"""Regenerate street-safe GLB instances from the unchanged forest survey."""

import json
import math
from pathlib import Path

import numpy as np
from forest_model import mesh, write_glb
from scipy.spatial import cKDTree


def branching(detail):
    if detail != 0:
        return mesh(detail)
    positions, colors, indices = [], [], []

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
                colors.append([0.117, 0.081, 0.052])
            indices.extend([p, q, p + 1, q, q + 1, p + 1])

    def leaves(center, radius, height):
        n = 6
        for j, (level, w) in enumerate(
            [(-1.0, 0.01), (-0.38, 0.86), (0.37, 1), (0.95, 0.03)]
        ):
            offset = len(positions)
            for k in range(n):
                a = math.tau * (k + j * 0.27) / n
                r = radius * w * (1 + 0.19 * math.sin(a * 4 + center[0] * 34))
                positions.append(
                    [
                        center[0] + r * math.cos(a),
                        center[1] + level * height,
                        center[2] - r * math.sin(a),
                    ]
                )
                colors.append(
                    np.array([0.127, 0.237, 0.089])
                    * (1 + 0.45 * level + 0.13 * math.sin(a * 2))
                )
                if j:
                    i, t = offset + k, offset + (k + 1) % n
                    indices.extend([i - n, t - n, i, i, t - n, t])

    tube((0, -0.29, 0), (0.016, 0.31, 0.02), 0.091, 0.043, 7)
    tube((0.016, 0.31, 0.02), (-0.05, 0.78, 0.05), 0.043, 0.021, 6)
    for j in range(8):
        angle = j * 2.39996
        r = 0.73 - j * 0.059
        c, s = math.cos(angle), math.sin(angle)
        h = 0.375 + j * 0.058
        base = (0.01, 0.26 + j * 0.039, 0.02)
        fork = (r * 0.57 * c, h, r * 0.57 * s)
        tip = (r * c, h + 0.1, r * s)
        side = (r * (0.83 * c - 0.33 * s), h + 0.155, r * (0.83 * s + 0.33 * c))
        tube(base, fork, 0.032, 0.021)
        tube(fork, tip, 0.021, 0.008, 3)
        tube(fork, side, 0.017, 0.005, 3)
        tube(tip, (r * c + 0.21 * s, h + 0.169, r * s - 0.21 * c), 0.009, 0.002, 3)
        tube(tip, (r * c - 0.106 * s, h + 0.19, r * s + 0.106 * c), 0.009, 0.002, 3)
        tube(
            side, (side[0] + 0.126 * c, h + 0.205, side[2] + 0.126 * s), 0.006, 0.001, 3
        )
        leaves(tip, 0.36 + j * 0.012, 0.137)
    return positions, colors, indices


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
        )
    print(
        index["count"] - excluded, "rendered,", excluded, "on-lane patches suppressed"
    )


if __name__ == "__main__":
    regenerate()

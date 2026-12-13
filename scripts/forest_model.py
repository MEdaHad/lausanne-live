"""Offline GLB packing for a tile of airborne LiDAR canopy segments."""

import json
import math
import struct

import numpy as np
from pyproj import Transformer

TO_ECEF = Transformer.from_crs(4979, 4978, always_xy=True)


def translations(trees, origin):
    """Mirror Cesium's eastNorthUpToFixedFrame. The federal scene uses raw NF02."""
    lon, lat = np.radians(origin[:2])
    s, c = np.sin(lon), np.cos(lon)
    a, b = np.sin(lat), np.cos(lat)
    # glTF +X east, +Y up, +Z south. Cesium forwardAxis=X avoids a yaw rotation.
    basis = np.array([[-s, c, 0], [b * c, b * s, a], [a * c, a * s, -b]])
    xyz = np.column_stack(TO_ECEF.transform(*trees[:, :3].T))
    return (xyz - TO_ECEF.transform(*origin)) @ basis.T


def mesh(detail):
    """Indexed lathed crowns. The vertex colors bake in self-shading at the base."""
    vertices, colors, indices = [], [], []

    def shell(segments, rings, trunk=False):
        for row, (height, radius, brightness) in enumerate(rings):
            start = len(vertices)
            for i in range(segments):
                angle = 2 * math.pi * (i + 0.23 * (row % 2)) / segments
                variance = 1 if trunk else 1 + 0.08 * math.sin(3 * angle + row)
                r = radius * variance
                vertices.append((r * math.cos(angle), height, -r * math.sin(angle)))
                pigment = (0.14, 0.092, 0.055) if trunk else (0.162, 0.274, 0.111)
                colors.append(tuple(c * brightness / variance for c in pigment))
                if not row:
                    continue
                u = start + i
                v = start + (i + 1) % segments
                if rings[row - 1][1]:
                    indices.extend([u - segments, v - segments, u])
                if radius:
                    indices.extend([u, v - segments, v])

    if detail == 0:
        # The trunk extends below the terrain to absorb sub-metre differences
        # between terrain LODs. Crown top remains at measured LiDAR elevation.
        shell(6, [(-0.32, 0.065, 0.52), (0.21, 0.043, 0.68), (0.50, 0.026, 0.54)], True)
        shell(
            10,
            [
                (0.24, 0, 0.33),
                (0.31, 0.65, 0.53),
                (0.46, 0.91, 0.77),
                (0.64, 1, 1),
                (0.81, 0.81, 1.13),
                (0.94, 0.53, 1.24),
                (1, 0, 1.27),
            ],
        )
    elif detail == 1:
        shell(4, [(-0.34, 0.068, 0.48), (0.56, 0.046, 0.57)], True)
        shell(6, [(0.17, 0, 0.29), (0.49, 0.98, 0.79), (0.8, 0.90, 1.14), (1, 0, 1.27)])
    else:
        # Distant canopy patches omit stems and cull the smallest crowns.
        shell(5, [(0.05, 0, 0.32), (0.63, 1, 0.93), (1, 0, 1.24)])
    return vertices, colors, indices


def write_glb(path, trees, origin, mesh_factory=mesh, varied=False):
    data = bytearray()
    views, accessors, nodes, meshes = [], [], [], []
    extension = "EXT_mesh_gpu_instancing"

    def accessor(values, index=False):
        data.extend(bytes(-len(data) % 4))
        array = np.asarray(values, dtype="<u2" if index else "<f4")
        views.append(
            {
                "buffer": 0,
                "byteOffset": len(data),
                "byteLength": array.nbytes,
                "target": 34963 if index else 34962,
            }
        )
        data.extend(array.tobytes())
        accessors.append(
            {
                "bufferView": len(views) - 1,
                "componentType": 5123 if index else 5126,
                "count": len(array),
                "type": "SCALAR" if index else f"VEC{array.shape[1]}",
                "min": np.atleast_1d(array.min(axis=0)).tolist(),
                "max": np.atleast_1d(array.max(axis=0)).tolist(),
            }
        )
        return len(accessors) - 1

    offsets = translations(trees, origin)
    scales = trees[:, [4, 3, 4]]
    if varied:
        # A stable orientation around the local vertical, shared by all LODs.
        theta = np.arange(len(scales)) * 2.399963
        zero = np.zeros_like(theta)
        yaw = np.column_stack((zero, np.sin(theta), zero, np.cos(theta)))
        scales[:, 2] *= 0.9 + 0.1 * np.cos(theta * 3.0)
    for detail in range(3):
        if detail == 0 or detail == 2:
            count = len(trees) if detail == 0 else max(1, int((trees[:, 4] >= 5).sum()))
            attrs = {
                "TRANSLATION": accessor(offsets[:count]),
                "SCALE": accessor(scales[:count]),
            }
            if varied:
                attrs["ROTATION"] = accessor(yaw[:count])
        vertices, colors, indices, *uv = mesh_factory(detail)
        vertex_data = {"POSITION": accessor(vertices), "COLOR_0": accessor(colors)}
        if uv:
            vertex_data["TEXCOORD_0"] = accessor(uv[0])
        meshes.append(
            {
                "primitives": [
                    {
                        "attributes": vertex_data,
                        "indices": accessor(indices, True),
                        "material": 0,
                    }
                ]
            }
        )
        nodes.append(
            {
                "name": f"canopy{detail}",
                "mesh": detail,
                "extensions": {extension: {"attributes": attrs}},
            }
        )
    data.extend(bytes(-len(data) % 4))
    doc = {
        "asset": {
            "version": "2.0",
            "generator": "Lausanne Live",
            "copyright": "©swisstopo",
        },
        "extensionsUsed": [extension, "KHR_materials_unlit"],
        "extensionsRequired": [extension],
        "scene": 0,
        "scenes": [{"nodes": [0, 1, 2]}],
        "nodes": nodes,
        "meshes": meshes,
        "materials": [
            {"doubleSided": varied, "extensions": {"KHR_materials_unlit": {}}}
        ],
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{"byteLength": len(data)}],
    }
    payload = json.dumps(doc, separators=(",", ":")).encode()
    payload += b" " * (-len(payload) % 4)
    with path.open("wb") as target:
        target.write(
            struct.pack(
                "<4sIII4s",
                b"glTF",
                2,
                28 + len(payload) + len(data),
                len(payload),
                b"JSON",
            )
        )
        target.write(payload)
        target.write(struct.pack("<I4s", len(data), b"BIN\0"))
        target.write(data)

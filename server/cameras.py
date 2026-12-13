"""Link-only catalogue. Private permission and review records never leave this module."""

import math
import os
import time
from urllib.parse import urlsplit

PAGE = "https://www.lausanne-tourisme.ch/{lang}/webcams/"
CAMERAS = [
    {"id": "palud", "name": "Place de la Palud", "lon": 6.6328, "lat": 46.52214},
    {"id": "bessieres", "name": "Pont Bessières", "lon": 6.63693, "lat": 46.52106},
]
# Keep this empty until licence, deployment domain and privacy review pass.
APPROVED_ORIGINS: frozenset[str] = frozenset()
RECORDS = {
    camera["id"]: {
        "mode": "link",
        "operator": "Lausanne Tourisme",
        "precision": "scene",
        "attribution": "Lausanne Tourisme",
        "review": "2026-12-13",
        "privacy": "links-only",
        "evidence": PAGE.format(lang="en"),
        "use": "external link",
        "media": "unknown",
        "expires": None,
    }
    for camera in CAMERAS
}


def _allowed(url, origins):
    if not isinstance(url, str) or "\\" in url or any(char.isspace() for char in url):
        return False
    try:
        parsed = urlsplit(url)
        return (
            parsed.scheme == "https"
            and parsed.username is None
            and parsed.hostname
            and f"https://{parsed.netloc}" in origins
        )
    except ValueError:
        return False


def _timestamp(value):
    return (
        value
        if type(value) in (float, int) and math.isfinite(value) and value > 0
        else None
    )


def resolve(camera, record, now, origins):
    if record["mode"] == "disabled" or record["privacy"] == "blocked":
        return None
    public = {
        **camera,
        "provider": record["operator"],
        "attribution": record["attribution"],
        "precision": record["precision"],
        "mode": "link",
        "timing": "unknown",
        "fr": PAGE.format(lang="fr"),
        "en": PAGE.format(lang="en"),
    }
    expires = _timestamp(record.get("expires"))
    url = record.get("player")
    if (
        record["mode"] == "embedded"
        and record["privacy"] == "passed"
        and record.get("permission")
        and record["use"] == "embed"
        and expires
        and expires > now
        and _allowed(url, origins)
    ):
        capture = _timestamp(record.get("capture"))
        if capture and capture <= now:
            public["capture"] = capture
            max_age = _timestamp(record.get("maxAge"))
            if max_age:
                public["maxAge"] = max_age
                if now >= capture + max_age:
                    return public
        media = record["media"]
        if media in ("live", "updated", "still", "delayed"):
            public["timing"] = media
        public.update(mode="embedded", player=url, expires=expires)
    return public


def listings():
    disabled = {value.strip() for value in os.getenv("DISABLED_WEBCAMS", "").split(",")}
    return [
        item
        for camera in CAMERAS
        if camera["id"] not in disabled
        and (
            item := resolve(
                camera, RECORDS[camera["id"]], time.time(), APPROVED_ORIGINS
            )
        )
    ]

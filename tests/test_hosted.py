import base64
import time

from fastapi.testclient import TestClient

from api import city
from server import radar


def test_cached_ingestion(monkeypatch):
    calls = []

    async def save(client):
        calls.append(True)
        return {"at": int(time.time()), "ttl": 620, "temperature": 15.2}

    monkeypatch.setattr(
        city.main,
        "hub",
        city.main.Hub(
            {"station": city.main.Feed(save, "demo", "", "", 600, 1800, "", "", "")}
        ),
    )
    monkeypatch.setattr(city, "refresh_at", {})
    with TestClient(city.app) as client:
        for url in ("/api/snapshot", "/api/city?op=snapshot"):
            r = client.get(url)
            assert r.status_code == 200 and r.json()["active"] == 1
            assert "max-age=25" in r.headers["vercel-cdn-cache-control"]
        assert client.get("/api/city?op=bad").status_code == 404
        assert client.get("/api/journey").status_code == 422
        assert len(calls) == 1


def test_stateless_weather():
    data = b"sample"
    item = {"url": radar._store(data), "at": 42}
    embedded = radar.portable(item)
    assert embedded["url"] == "data:image/png;base64," + base64.b64encode(data).decode()
    assert radar.portable({"frames": [item]}) == {"frames": [embedded]}
    assert item["url"].startswith("/api/weather/")


def test_route_geometry():
    with TestClient(city.app) as client:
        assert len(client.get("/api/routes").json()["routes"]) > 1

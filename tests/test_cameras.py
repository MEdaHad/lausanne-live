import pytest

from server import cameras


def approved(**changes):
    return {
        **cameras.RECORDS["palud"],
        "mode": "embedded",
        "player": "https://fixture.invalid/view",
        "privacy": "passed",
        "permission": "synthetic-test-reference",
        "expires": 1200,
        "use": "embed",
        "media": "live",
        **changes,
    }


def resolve(**changes):
    return cameras.resolve(
        cameras.CAMERAS[0], approved(**changes), 1000, {"https://fixture.invalid"}
    )


def test_only_verified_official_links_by_default(monkeypatch):
    monkeypatch.delenv("DISABLED_WEBCAMS", raising=False)
    pins = cameras.listings()
    assert [p["name"] for p in pins] == ["Place de la Palud", "Pont Bessières"]
    for pin in pins:
        assert pin["mode"] == "link" and pin["timing"] == "unknown"
        assert pin["precision"] == "scene"
        assert pin["fr"] == "https://www.lausanne-tourisme.ch/fr/webcams/"
        assert pin["en"] == "https://www.lausanne-tourisme.ch/en/webcams/"
        assert (
            not {"player", "capture", "permission", "review", "privacy", "evidence"}
            & pin.keys()
        )


@pytest.mark.parametrize(
    "changes",
    [
        {"expires": 1000},
        {"expires": None},
        {"privacy": "pending"},
        {"permission": ""},
        {"use": "external link"},
        {"player": "http://fixture.invalid/player"},
        {"player": "https://fixture.invalid.other.invalid/"},
        {"player": "https://user@fixture.invalid/view"},
        {"player": "https://fixture.invalid:8080/view"},
        {"player": "data:text/html,nothing"},
        {"player": "https://[invalid"},
    ],
)
def test_unapproved_or_expired_player_is_never_exposed(changes):
    pin = resolve(**changes)
    assert pin["mode"] == "link" and "player" not in pin and "expires" not in pin


def test_private_or_disabled_listings_removed(monkeypatch):
    assert resolve(privacy="blocked") is None
    assert resolve(mode="disabled") is None
    monkeypatch.setenv("DISABLED_WEBCAMS", " palud ")
    assert [camera["id"] for camera in cameras.listings()] == ["bessieres"]


def test_stale_image_reverts_to_link_and_keeps_original_time():
    stale = resolve(media="still", capture=950, maxAge=50)
    assert stale["mode"] == "link" and stale["capture"] == 950
    assert "player" not in stale
    allowed = resolve(media="still", capture=999, maxAge=50)
    assert allowed["mode"] == "embedded" and allowed["capture"] == 999
    assert allowed["timing"] == "still" and "permission" not in allowed
    assert "capture" not in resolve(media="unknown")

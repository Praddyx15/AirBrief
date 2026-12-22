"""``/api/datapacks/build/``: a data pack built from the web app.

The builder runs as a child process; here it is a stand-in ``seed/datapack.py`` that prints what
the real one prints, so the whole path (command line, progress, end state) is exercised offline.
"""

from __future__ import annotations

import json
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from api import packbuild
from api.config import Settings

FAKE_BUILDER = '''
import argparse, json, os, sys, time
from pathlib import Path

p = argparse.ArgumentParser()
for flag in ("--bbox", "--name", "--dest", "--iso3", "--skip"):
    p.add_argument(flag)
p.add_argument("--lite", action="store_true")
a = p.parse_args()
dest = Path(a.dest)
(dest / "argv.json").write_text(json.dumps(sys.argv[1:]))
(dest / "overpass.json").write_text(json.dumps(os.environ.get("OVERPASS_URL")))
print("[aerodromes] ...")
print("[aerodromes] done (3 features)")
if a.name == "slow":
    (dest / ".slow.partial").mkdir()
    (dest / ".slow.partial" / "dem.tif").write_bytes(b"half")
    time.sleep(60)
print("[dem] ...")
print("[dem] reading 1 Copernicus tile(s) windowed over HTTPS")
print("[dem] done")
print("[power] skipped")
print("[water] ...")
print("[water] FAILED: Overpass did not answer")
print("[labels] 1033 font and sprite files from somewhere")
print(f"Location: {(dest / a.name).resolve().as_posix()}")
(dest / a.name).mkdir()
(dest / a.name / "manifest.json").write_text("{}")
sys.exit(1)
'''


@pytest.fixture
def builds(make_client: Callable[..., TestClient], tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[TestClient, Path]:
    root = tmp_path / "repo"
    (root / "seed").mkdir(parents=True)
    (root / "seed" / "__init__.py").write_text("")
    (root / "seed" / "datapack.py").write_text(FAKE_BUILDER)
    monkeypatch.setattr(packbuild, "ROOT", root)
    packs = tmp_path / "packs"
    packs.mkdir()
    return make_client(datapack_dir=packs, default_datapack=None), packs


def _wait(client: TestClient, timeout: float = 30.0) -> dict[str, Any]:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        build = client.get("/api/datapacks/build/").json()
        if build["state"] != "running":
            return build
        time.sleep(0.05)
    raise AssertionError("the build did not finish")


def test_a_pack_is_built_from_the_app(builds: tuple[TestClient, Path]) -> None:
    client, packs = builds
    assert client.get("/api/meta/").json()["pack_builds"] is True
    assert client.get("/api/datapacks/build/").json() is None

    started = client.post("/api/datapacks/build/", json={
        "name": "kathmandu", "bbox": [85.1, 27.5, 85.6, 27.9], "iso3": "npl", "skip": ["power", "basemap"], "lite": True,
    })
    assert started.status_code == 202, started.text
    assert started.json()["state"] == "running"

    build = _wait(client)
    # exit code 1 with a pack written: done, with the failed layer shown
    assert build["state"] == "done"
    assert build["layers"] == {"aerodromes": "done", "dem": "done", "power": "skipped", "water": "failed", "labels": "failed"}
    assert "[dem] reading 1 Copernicus tile(s) windowed over HTTPS" in build["log"]
    assert build["finished_at"] is not None
    assert "Location: DATAPACK_DIR/kathmandu" in build["log"]
    assert not any(str(packs) in line or packs.as_posix() in line for line in build["log"])
    assert json.loads((packs / "argv.json").read_text()) == [
        "--bbox=85.1,27.5,85.6,27.9", "--name", "kathmandu", "--dest", str(packs),
        "--iso3", "NPL", "--skip", "power,basemap", "--lite",
    ]

    again = client.post("/api/datapacks/build/", json={"name": "kathmandu", "bbox": [85.1, 27.5, 85.6, 27.9]})
    assert again.status_code == 409 and again.json()["error"]["code"] == "pack_exists"


def test_overpass_url_reaches_the_build_but_not_its_command_line(
    builds: tuple[TestClient, Path], make_client: Callable[..., TestClient]
) -> None:
    _, packs = builds
    own = "https://overpass.example.net/secret-key/api/interpreter"
    client = make_client(datapack_dir=packs, default_datapack=None, overpass_url=own)
    assert client.post("/api/datapacks/build/", json={"name": "lake", "bbox": [8.4, 47.3, 8.6, 47.4]}).status_code == 202
    _wait(client)
    assert json.loads((packs / "overpass.json").read_text()) == own
    assert not any("secret" in arg for arg in json.loads((packs / "argv.json").read_text()))
    with pytest.raises(ValueError, match="OVERPASS_URL"):
        Settings(_env_file=None, overpass_url="http://overpass.example.net/api/interpreter")  # type: ignore[call-arg]


def test_one_build_at_a_time_and_it_can_be_stopped(builds: tuple[TestClient, Path]) -> None:
    client, packs = builds
    assert client.post("/api/datapacks/build/", json={"name": "slow", "bbox": [8.4, 47.3, 8.6, 47.4]}).status_code == 202
    second = client.post("/api/datapacks/build/", json={"name": "other", "bbox": [8.4, 47.3, 8.6, 47.4]})
    assert second.status_code == 409 and second.json()["error"]["code"] == "build_running"

    end = time.monotonic() + 20
    while not (packs / ".slow.partial").exists() and time.monotonic() < end:
        time.sleep(0.05)
    assert (packs / ".slow.partial").exists()
    assert client.delete("/api/datapacks/build/").status_code == 200
    build = _wait(client)
    assert build["state"] == "cancelled"
    assert not (packs / "slow").exists() and not (packs / ".slow.partial").exists()
    late = client.delete("/api/datapacks/build/")
    assert late.status_code == 409 and late.json()["error"]["code"] == "no_build_running"


@pytest.mark.parametrize(
    ("body", "says"),
    [
        ({"name": "wide", "bbox": [80.0, 10.0, 83.0, 11.0]}, "Split the area"),
        ({"name": "odd", "bbox": [8.4, 47.3, 8.6, 47.4], "skip": ["zones"]}, "Cannot leave out zones"),
        ({"name": "../up", "bbox": [8.4, 47.3, 8.6, 47.4]}, "name"),
        ({"name": "x", "bbox": [8.4, 47.3, 8.6, 47.4], "iso3": "India"}, "iso3"),
    ],
)
def test_requests_it_refuses(builds: tuple[TestClient, Path], body: dict[str, Any], says: str) -> None:
    client, _ = builds
    resp = client.post("/api/datapacks/build/", json=body)
    assert resp.status_code == 422
    assert says in resp.json()["error"]["message"]
    assert client.get("/api/datapacks/build/").json() is None


def test_off_unless_allowed(make_client: Callable[..., TestClient]) -> None:
    client = make_client(allow_pack_builds=False)
    assert client.get("/api/meta/").json()["pack_builds"] is False
    for method in ("GET", "POST", "DELETE"):
        resp = client.request(method, "/api/datapacks/build/", json={"name": "x", "bbox": [8.4, 47.3, 8.6, 47.4]})
        assert resp.status_code == 403 and resp.json()["error"]["code"] == "pack_builds_off"
    assert Settings(_env_file=None, app_env="production", cors_origins="https://airbrief.example").pack_builds_enabled is False  # type: ignore[call-arg]
    assert Settings(_env_file=None, app_env="production", cors_origins="https://airbrief.example", allow_pack_builds=True).pack_builds_enabled is True  # type: ignore[call-arg]

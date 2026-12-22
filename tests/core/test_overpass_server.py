"""An Overpass server of your own (``OVERPASS_URL``, ``--overpass``): asked before the public
ones, and named by its host only wherever the builder writes it, since a paid instance carries
its key in the path.

covers: LLR-BLD-003
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import pytest

from airbrief_core.data import fetch
from airbrief_core.data.datapack import DataPackManifest
from airbrief_core.data.sources import (
    OVERPASS_ENDPOINTS,
    REGIONS,
    check_overpass_url,
    overpass_endpoints,
    overpass_label,
)
from airbrief_core.errors import DataPackError
from seed import datapack as seed

OWN = "https://overpass.example.net/secret-key-123/api/interpreter"


@pytest.fixture(autouse=True)
def no_own_server(monkeypatch: pytest.MonkeyPatch) -> None:
    # "" rather than delenv: seed.main sets it, and monkeypatch then puts it back
    monkeypatch.setenv("OVERPASS_URL", "")


def test_it_goes_before_the_public_servers(monkeypatch: pytest.MonkeyPatch) -> None:
    assert overpass_endpoints() == OVERPASS_ENDPOINTS
    monkeypatch.setenv("OVERPASS_URL", OWN)
    assert overpass_endpoints() == (OWN, *OVERPASS_ENDPOINTS)
    # a public one named again moves to the front, once
    monkeypatch.setenv("OVERPASS_URL", OVERPASS_ENDPOINTS[2])
    assert overpass_endpoints() == (OVERPASS_ENDPOINTS[2], OVERPASS_ENDPOINTS[0], OVERPASS_ENDPOINTS[1])


def test_only_its_host_is_named() -> None:
    assert overpass_label(OWN) == "https://overpass.example.net"
    assert overpass_label("http://localhost:12345/api/interpreter") == "http://localhost:12345"
    assert overpass_label(OVERPASS_ENDPOINTS[1]) == OVERPASS_ENDPOINTS[1]


@pytest.mark.parametrize("url", [
    "http://overpass.example.net/api/interpreter",
    "ftp://overpass.example.net/api/interpreter",
    "https://user:pw@overpass.example.net/api/interpreter",
    "https://overpass.example.net/api/interpreter#here",
    "/api/interpreter",
])
def test_addresses_it_refuses(url: str) -> None:
    with pytest.raises(ValueError):
        check_overpass_url(url)


def test_a_local_instance_over_http() -> None:
    assert check_overpass_url(" http://127.0.0.1:12345/api/interpreter ") == "http://127.0.0.1:12345/api/interpreter"
    assert fetch._https_request("http://localhost:12345/api/interpreter").full_url.startswith("http://localhost")
    with pytest.raises(DataPackError, match="Only https"):
        fetch._https_request("http://overpass.example.net/api/interpreter")


def test_it_is_asked_first_and_its_key_stays_out_of_the_log(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    asked: list[str] = []

    def post_form(url: str, data: dict[str, str], **_: Any) -> bytes:
        asked.append(url)
        if url == OWN:
            raise DataPackError("fetch_failed", "Request failed: HTTP 504")
        return b'{"elements": []}'

    monkeypatch.setenv("OVERPASS_URL", OWN)
    monkeypatch.setattr(fetch, "post_form", post_form)
    with caplog.at_level(logging.WARNING, logger=fetch.log.name):
        _, endpoint = fetch.overpass_query("[out:json];", rounds=1)
    assert asked == [OWN, OVERPASS_ENDPOINTS[0]] and endpoint == OVERPASS_ENDPOINTS[0]
    assert "overpass.example.net failed" in caplog.text and "secret-key" not in caplog.text

    def down(url: str, data: dict[str, str], **_: Any) -> bytes:
        raise DataPackError("fetch_failed", "Request failed: HTTP 502")

    monkeypatch.setattr(fetch, "post_form", down)
    with pytest.raises(DataPackError) as err:
        fetch.overpass_query("[out:json];", rounds=1)
    assert "secret-key" not in str(err.value.details)


def test_a_pack_names_it_by_its_host(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def offline(*_: Any, **__: Any) -> Any:
        raise DataPackError("fetch_failed", "offline")

    monkeypatch.setenv("OVERPASS_URL", OWN)
    monkeypatch.setattr(fetch, "download", offline)
    monkeypatch.setattr(fetch, "read_remote_mosaic", offline)
    monkeypatch.setattr(fetch, "overpass_query", lambda query, **_: ({"elements": []}, OWN))
    said: list[str] = []
    root, _ = seed.build_region_pack(REGIONS["bengaluru"], tmp_path, lite=True, say=said.append)
    text = (root / "manifest.json").read_text(encoding="utf-8")
    manifest = DataPackManifest.model_validate_json(text)
    assert manifest.layers["power"].source_url == "https://overpass.example.net"
    assert "secret-key" not in text and not any("served by" in line for line in said)


def test_the_command_line(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    with pytest.raises(SystemExit):
        seed.main(["--synthetic", "--dest", str(tmp_path), "--overpass", OWN])
    with pytest.raises(SystemExit):
        seed.main(["--bbox=85.1,27.5,85.6,27.9", "--name", "x", "--overpass", "http://overpass.example.net/api"])
    monkeypatch.setenv("OVERPASS_URL", "ftp://overpass.example.net/api")
    with pytest.raises(SystemExit):
        seed.main(["--refetch", str(tmp_path / "none")])

    monkeypatch.setenv("OVERPASS_URL", "")
    # the pack doesn't exist, but by then the run asks the named server first
    with pytest.raises(SystemExit, match="does not exist"):
        seed.main(["--refetch", str(tmp_path / "none"), "--overpass", OWN])
    assert overpass_endpoints()[0] == OWN

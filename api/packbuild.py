"""Data packs built from the web app, one at a time.

A build is ``python -m seed.datapack --bbox …`` in a child process, as from a shell. The builder
already prints a line per layer (``[dem] ...``, ``[dem] done``, ``[water] FAILED: …``,
``[power] skipped``), which is all the progress the web app shows; a child process also keeps the
build's memory (DEM mosaics, Overpass answers) out of the API and can be stopped.
"""

from __future__ import annotations

import logging
import os
import re
import shutil
import subprocess
import sys
import threading
from collections import deque
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

from airbrief_core.data.datapack import MANIFEST_NAME
from airbrief_core.data.sources import SKIPPABLE, check_region_bbox

from .errors import ApiError
from .schemas import PackBuildInfo, PackBuildRequest

log = logging.getLogger("airbrief.api.packbuild")

ROOT = Path(__file__).resolve().parents[1]
LOG_LINES = 200
_LAYER_LINE = re.compile(r"^\[([a-z_]+)\] (.*)$")


@dataclass
class _Build:
    name: str
    bbox: tuple[float, float, float, float]
    started_at: datetime
    state: str = "running"
    layers: dict[str, str] = field(default_factory=dict)
    lines: deque[str] = field(default_factory=lambda: deque(maxlen=LOG_LINES))
    finished_at: datetime | None = None
    cancelled: bool = False

    def read(self, line: str) -> None:
        self.lines.append(line)
        m = _LAYER_LINE.match(line)
        if m is None:
            return
        key, rest = m.groups()
        if rest.startswith("skipped"):
            self.layers[key] = "skipped"
        elif rest.startswith("done"):
            self.layers[key] = "done"
        elif rest.startswith("FAILED"):
            self.layers[key] = "failed"
        elif key not in self.layers:
            # "[dem] ..." and the label fonts' first line
            self.layers[key] = "running"


class PackBuilder:
    """Runs at most one build into ``dest`` and remembers the last one."""

    def __init__(self, dest: Path, overpass_url: str | None = None) -> None:
        self.dest = Path(dest)
        self.overpass_url = overpass_url
        self._lock = threading.Lock()
        self._build: _Build | None = None
        self._proc: subprocess.Popen[str] | None = None
        # the log goes to the browser: no folder names of this server (SECURITY.md)
        masks = {self.dest.resolve(): "DATAPACK_DIR", self.dest: "DATAPACK_DIR", ROOT: ".", Path(sys.prefix): "<python>"}
        self._masks = sorted(
            {form: label for path, label in masks.items() for form in (str(path), path.as_posix())}.items(),
            key=lambda m: -len(m[0]),
        )

    @property
    def available(self) -> bool:
        # seed/ ships with the repository, not with the airbrief_core wheel
        return (ROOT / "seed" / "datapack.py").is_file()

    def current(self) -> PackBuildInfo | None:
        with self._lock:
            return None if self._build is None else self._info(self._build)

    def start(self, req: PackBuildRequest) -> PackBuildInfo:
        try:
            bbox = check_region_bbox(req.bbox)
        except ValueError as exc:
            msg = str(exc)
            raise ApiError("invalid_params", msg[:1].upper() + msg[1:]) from exc
        unknown = sorted(set(req.skip) - set(SKIPPABLE))
        if unknown:
            raise ApiError("invalid_params", f"Cannot leave out {', '.join(unknown)}: choose from {', '.join(SKIPPABLE)}.")
        if not self.available:
            raise ApiError("service_unavailable", "This server has no seed/ folder to build packs with.")
        cmd = [sys.executable, "-u", "-m", "seed.datapack", "--bbox=" + ",".join(str(v) for v in bbox),
               "--name", req.name, "--dest", str(self.dest)]
        if req.iso3:
            cmd += ["--iso3", req.iso3.upper()]
        if req.skip:
            cmd += ["--skip", ",".join(req.skip)]
        if req.lite:
            cmd.append("--lite")
        with self._lock:
            if self._build is not None and self._build.state == "running":
                raise ApiError("build_running", f"Pack {self._build.name} is still being built; one build at a time.")
            if (self.dest / req.name).exists():
                raise ApiError("pack_exists", f"There is already a pack named {req.name}: choose another name.")
            self.dest.mkdir(parents=True, exist_ok=True)
            build = _Build(name=req.name, bbox=bbox, started_at=datetime.now(UTC))
            env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUNBUFFERED="1")
            if self.overpass_url:
                # in the environment, not the command line: a paid server's key is in its URL
                env["OVERPASS_URL"] = self.overpass_url
            # no time limit (PR-014, an owner decision): Stop is the way out of a build stuck on a slow mirror
            proc = subprocess.Popen(
                cmd, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                text=True, encoding="utf-8", errors="replace", env=env,
            )
            self._build, self._proc = build, proc
            log.info("building pack %s over %s (pid %s)", req.name, bbox, proc.pid)
            threading.Thread(target=self._follow, args=(build, proc), name="pack-build", daemon=True).start()
            return self._info(build)

    def cancel(self) -> PackBuildInfo:
        with self._lock:
            build, proc = self._build, self._proc
            if build is None or proc is None or build.state != "running":
                raise ApiError("no_build_running", "No pack is being built.")
            build.cancelled = True
            proc.terminate()
            return self._info(build)

    def stop(self) -> None:
        """At shutdown: a build still running is stopped, not left behind without its API."""
        with self._lock:
            if self._proc is not None and self._proc.poll() is None:
                if self._build is not None:
                    self._build.cancelled = True
                self._proc.terminate()

    def _follow(self, build: _Build, proc: subprocess.Popen[str]) -> None:
        assert proc.stdout is not None
        for line in proc.stdout:
            line = line.rstrip()
            for path, label in self._masks:
                line = line.replace(path, label)
            with self._lock:
                build.read(line)
        code = proc.wait()
        with self._lock:
            if build.cancelled:
                build.state = "cancelled"
                # the builder writes into .<name>.partial and was stopped before moving it in
                shutil.rmtree(self.dest / f".{build.name}.partial", ignore_errors=True)
            else:
                # exit code 1 still writes the pack, with a layer missing
                build.state = "done" if (self.dest / build.name / MANIFEST_NAME).is_file() else "failed"
            for key, state in build.layers.items():
                if state == "running":
                    build.layers[key] = "failed"
            build.finished_at = datetime.now(UTC)
        log.info("pack build %s %s (exit code %s)", build.name, build.state, code)

    @staticmethod
    def _info(build: _Build) -> PackBuildInfo:
        return PackBuildInfo.model_validate({
            "name": build.name,
            "bbox": build.bbox,
            "state": build.state,
            "layers": dict(build.layers),
            "log": list(build.lines),
            "started_at": build.started_at,
            "finished_at": build.finished_at,
        })

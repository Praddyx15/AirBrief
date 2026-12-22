"""Ready-made packs: a data pack as one zip to attach to a release, and back again.

``export_pack`` checks that every layer's licence lets the pack be passed on, adds the notices
those licences ask for (``NOTICE.md``) and writes ``airbrief-pack-<name>.zip`` with a
``.sha256`` beside it. ``install_pack`` takes such a zip, from a file or an https URL, checks it
against that hash, unpacks it into a hidden folder and moves it in only when every layer matches
the manifest. ``python -m seed.datapack --export`` / ``--install`` run them.
"""

from __future__ import annotations

import hashlib
import re
import shutil
import stat
import zipfile
from collections.abc import Callable
from pathlib import Path, PurePosixPath
from typing import Any

from airbrief_core.data.datapack import MANIFEST_NAME, DataPackManifest, verify_pack

PREFIX = "airbrief-pack-"
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")
MAX_FILES = 200
# a dense 2° × 2° pack is about 500 MB
MAX_UNPACKED = 4 * 1024**3
# already compressed: deflating them again only costs time
STORED = {".tif", ".tiff", ".pmtiles", ".zip", ".gz"}

# Sources whose terms allow passing the data on (with their credit, below). Zones are decided by
# the flag their import recorded, a WorldPop layer by its key.
PASSABLE = {
    "ourairports", "ourairports_runways", "copernicus_glo30", "copernicus_glo90", "osm_overpass",
    "egm2008", "protomaps", "faa_dof", "faa_uasfm", "synthetic",
}

# Article 6 (b) and (c) of the Copernicus WorldDEM-30 licence, word for word
COPERNICUS_NOTICE = (
    "Terrain: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and "
    "Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. "
    "The organisations in charge of the Copernicus programme by law or by delegation do not incur any "
    "liability for any use of the Copernicus WorldDEM-30."
)
ODBL_NOTICE = (
    "OpenStreetMap layers ({layers}): © OpenStreetMap contributors. They are a derivative of the "
    "OpenStreetMap database and are made available under the Open Database License (ODbL) 1.0, "
    "https://opendatacommons.org/licenses/odbl/1-0/. The data they were made from is at "
    "https://www.openstreetmap.org."
)

Say = Callable[[str], None]


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _passable(key: str, entry: dict[str, Any]) -> str | None:
    """Why the layer may not be passed on, or None when it may."""
    source = entry.get("source") or ""
    if key == "zones":
        if not entry.get("feature_count") or source == "synthetic" or entry.get("redistributable"):
            return None
        if source == "nats_uas":
            return ("zones: UK AIP ENR 5.1 (NATS), whose terms don't allow passing the dataset on. "
                    "Whoever needs the pack builds it themselves with --iso3 GBR")
        return (f"zones: {entry.get('licence') or source or 'no terms recorded'}, not recorded as passable. "
                "If its publisher allows it, import it again with --zones ... --zones-redistributable")
    if source in PASSABLE or source.startswith("worldpop_"):
        return None
    return f"{key}: source {source or '?'} ({entry.get('licence') or 'no licence recorded'}), not known to be passable"


def notice(manifest: DataPackManifest) -> str:
    layers = {k: e.model_dump() for k, e in manifest.layers.items()}
    lines = [
        f"# Data pack {manifest.name}: sources and licences",
        "",
        "AirBrief data pack (https://github.com/Praddyx15/AirBrief). Results computed with it are",
        "indicative pre-flight evidence, not an authorisation to fly.",
        "",
        "| Layer | Source | Licence |",
        "|---|---|---|",
    ]
    lines += [f"| {k} | {e.get('source') or '–'} | {e.get('licence') or '–'} |" for k, e in sorted(layers.items())]
    lines += ["", "## Credits", ""]
    lines += [f"- {a}" for a in manifest.attribution]
    if any(e.get("source", "").startswith("copernicus") for e in layers.values()):
        lines += ["", COPERNICUS_NOTICE]
    osm = sorted(k for k, e in layers.items() if e.get("source") == "osm_overpass")
    if osm:
        lines += ["", ODBL_NOTICE.format(layers=", ".join(osm))]
    return "\n".join(lines) + "\n"


# @relation(LLR-BLD-004, scope=function)
def export_pack(root: Path, out_dir: Path) -> tuple[Path, str]:
    """Zip the pack at ``root`` into ``out_dir``; returns the zip and its SHA-256. Raises
    ``ValueError`` when a layer may not be passed on or the files don't match the manifest."""
    root = Path(root)
    manifest = DataPackManifest.model_validate_json((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    integrity, problems = verify_pack(root, manifest)
    if integrity != "verified":
        raise ValueError("its files don't match the manifest (" + "; ".join(problems or ["no hashes"])
                         + "): seal it first with --seal")
    refused = [why for k, e in manifest.layers.items() if (why := _passable(k, e.model_dump()))]
    if refused:
        raise ValueError("not every layer may be passed on:\n  " + "\n  ".join(refused))

    out_dir.mkdir(parents=True, exist_ok=True)
    target = out_dir / f"{PREFIX}{manifest.name}.zip"
    partial = target.with_name(target.name + ".partial")
    top = manifest.name
    with zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(root / MANIFEST_NAME, f"{top}/{MANIFEST_NAME}")
        z.writestr(f"{top}/NOTICE.md", notice(manifest))
        for entry in manifest.layers.values():
            path = root / entry.file
            kind = zipfile.ZIP_STORED if path.suffix.lower() in STORED else zipfile.ZIP_DEFLATED
            z.write(path, f"{top}/{PurePosixPath(entry.file.replace(chr(92), '/'))}", compress_type=kind)
    partial.replace(target)
    digest = _sha256(target)
    target.with_name(target.name + ".sha256").write_text(f"{digest}  {target.name}\n", encoding="utf-8", newline="\n")
    return target, digest


def _members(z: zipfile.ZipFile) -> tuple[str, list[zipfile.ZipInfo]]:
    """The one top folder and the files under it, refusing anything that could land elsewhere."""
    infos = [i for i in z.infolist() if not i.is_dir()]
    if not infos or len(infos) > MAX_FILES:
        raise ValueError(f"the zip holds {len(infos)} files; a pack has 1 to {MAX_FILES}")
    tops = set()
    for i in infos:
        p = PurePosixPath(i.filename)
        if "\\" in i.filename or p.is_absolute() or ".." in p.parts or len(p.parts) < 2 or ":" in p.parts[0]:
            raise ValueError(f"unsafe path in the zip: {i.filename!r}")
        if stat.S_ISLNK(i.external_attr >> 16):
            raise ValueError(f"the zip holds a link: {i.filename!r}")
        tops.add(p.parts[0])
    if len(tops) != 1:
        raise ValueError("a pack zip has one top folder, the pack")
    top = tops.pop()
    if not NAME.fullmatch(top):
        raise ValueError(f"{top!r} is not a pack name")
    if sum(i.file_size for i in infos) > MAX_UNPACKED:
        raise ValueError(f"the zip unpacks to more than {MAX_UNPACKED // 1024**3} GB")
    return top, infos


# @relation(LLR-BLD-004, scope=function)
def install_pack(src: str, dest: Path, sha256: str | None = None, say: Say = print) -> tuple[Path, DataPackManifest]:
    """Install the pack zip ``src`` (a path or an https URL) into ``dest``. ``sha256`` is the zip's
    hash; without it the ``.sha256`` beside the zip is used when there is one."""
    from airbrief_core.data import fetch
    from airbrief_core.errors import DataPackError

    dest = Path(dest)
    if re.match(r"^https?://", src, re.I):
        if not src.lower().startswith("https://"):
            raise ValueError("a pack is fetched over https only")
        name = PurePosixPath(src.split("?", 1)[0]).name or "pack.zip"
        if sha256 is None:
            try:
                sha256 = fetch.fetch_bytes(src + ".sha256", timeout=30, retries=2, max_bytes=4096).decode().split()[0]
            except (DataPackError, UnicodeDecodeError, IndexError):
                say("no .sha256 beside it: the layers are still checked against the manifest")
        say(f"downloading {name}")
        zpath = fetch.download(src, dest / ".cache" / name, timeout=120, retries=4, overwrite=True)
    else:
        zpath = Path(src)
        side = zpath.with_name(zpath.name + ".sha256")
        if sha256 is None and side.is_file():
            sha256 = side.read_text(encoding="utf-8").split()[0]
    if sha256 is not None:
        actual = _sha256(zpath)
        if actual != sha256.strip().lower():
            raise ValueError(f"the zip's SHA-256 is {actual}, not {sha256}: a different or damaged file")

    with zipfile.ZipFile(zpath) as z:
        top, infos = _members(z)
        final = dest / top
        if final.exists():
            raise ValueError(f"a pack named {top} is installed already: move {final} away first")
        work = dest / f".{top}.partial"
        shutil.rmtree(work, ignore_errors=True)
        work.mkdir(parents=True)
        try:
            budget = MAX_UNPACKED
            for i in infos:
                out = work.joinpath(*PurePosixPath(i.filename).parts[1:])
                out.parent.mkdir(parents=True, exist_ok=True)
                # the sizes in the zip's directory can lie: count what comes out
                with z.open(i) as fin, out.open("wb") as fout:
                    while chunk := fin.read(1 << 20):
                        budget -= len(chunk)
                        if budget < 0:
                            raise ValueError(f"the zip unpacks to more than {MAX_UNPACKED // 1024**3} GB")
                        fout.write(chunk)
            manifest = DataPackManifest.model_validate_json((work / MANIFEST_NAME).read_text(encoding="utf-8"))
            if manifest.name != top:
                raise ValueError(f"the folder is {top} but the manifest names the pack {manifest.name}")
            integrity, problems = verify_pack(work, manifest)
            if integrity != "verified":
                raise ValueError("the files don't match the manifest: " + "; ".join(problems or ["no hashes"]))
        except BaseException:
            shutil.rmtree(work, ignore_errors=True)
            raise
    work.replace(final)
    return final, manifest

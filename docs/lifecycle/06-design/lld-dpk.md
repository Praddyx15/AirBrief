# Low-level design: data packs

AB-LLD-DPK, issue 1, 2026-11-22. `airbrief_core/data/datapack.py`, as built
(about 670 lines; all read). Requirements: `../05-requirements/llr-dpk.sdoc`.
Method and reasons: `docs/SPEC.md` section 5, `docs/features/evidence-integrity.md`.

## 1. Purpose

Open a data pack folder, prove its files are the ones the manifest names,
hand the analyses its layers, and choose the pack for an analysis area.

## 2. Data

| Name | Kind | Content |
|---|---|---|
| `LayerEntry` | model | `file` (relative path inside the pack), `source`, `licence`, `sha256`, `source_url`; extra keys kept |
| `DataPackManifest` | model | `name`, `version`, `created_utc`, `synthetic`, `bbox`, `layers`, `attribution`, `description`, `region`, `content_sha256`, `rule_profile`; extra keys ignored |
| `LAYER_KEYS`, `DEFAULT_FILES` | constants | The 14 known layers in display order and their default file names |
| `Integrity` | literal | `verified`, `unverified`, `mismatch` |
| `_hashes` | module cache | SHA-256 per (resolved path, size, mtime ns), behind a lock |
| `DataPack` | object | Root, manifest, integrity and problems, the size and mtime stamp taken when opened, a per-layer cache behind a re-entrant lock |
| `DataPackRegistry` | object | Directory, packs by folder with their manifest mtime |

## 3. Main functions, step by step

**Opening (`DataPack.__init__`).**
1. Read `manifest.json` (missing: `datapack_missing`; not JSON or not UTF-8: `datapack_invalid`).
2. Validate it (`datapack_invalid` with the errors).
3. Take the size and mtime of every listed file.
4. `verify_pack`; on `mismatch`, log a warning. The pack opens either way, so
   the problem is reported at the first layer read, not hidden.

**Integrity (`verify_pack`).** For each layer in key order: without a hash,
a problem only when the pack is sealed; else the file must exist, be
readable and hash to the listed value. With no problem and a content hash,
recompute it from the listed pairs (`content_sha256`: sorted
`"<sha>  <file>\n"` lines, `/` separators) and compare. Any problem gives
`mismatch`; else `verified` when sealed, `unverified` when not.

**Layer reads.** `path` gives a file only when listed and present. Every
loader goes through `_cached`, which calls `ensure_usable` first, so a
`mismatch` pack raises `datapack_integrity` (HTTP 503) on the first real read.
A layer the pack does not have returns None or an empty index before the
check.

**Pack zones (`_read_zones`).** Polygons only; each feature through
`zone_from_properties`; a refused value is `datapack_invalid` naming the
feature number.

**Registry (`list`, `select`).** `list` scans the directory and its
non-hidden sub-folders, reuses an opened pack while its manifest mtime and
layer stamp are unchanged, skips folders that fail to open, keeps the first
pack of a name. `select` prefers containing packs (the preferred one, else
real before synthetic, then the smallest), else the largest overlap that
holds the area's centre, else None.

**Writing (`write_manifest`, `seal_manifest`).** Validate, write to a hidden
temporary file, replace in one step. Sealing fills every layer hash and the
content hash from the files.

## 4. Safe direction

| Situation | What the code does |
|---|---|
| A layer file changed, missing or unlisted in a sealed pack | `mismatch`; every layer read refused; the pack is still selected so the analysis fails loudly |
| An older pack without hashes | `unverified`; usable; the analyses add `datapack_unverified` (REQ-DPK-003) |
| A layer path that would leave the pack | Manifest refused |
| Unknown rule profile name | None: the default profile applies |
| Non-polygon pack zone | Skipped, logged only |

## 5. Errors and limits

`datapack_missing`, `datapack_invalid`, `datapack_integrity`. Name 1 to 64
characters; `rule_profile` at most 40; hashes 64 lower-case hex digits; at
most 3 problems in the message and 20 in the details.

## 6. Notes

The hash cache trusts size and mtime: a same-size rewrite with the same mtime
is not seen until restart. A non-polygon pack zone vanishes without a result
issue. Two folders with the same pack name: the first in scan order wins,
silently.

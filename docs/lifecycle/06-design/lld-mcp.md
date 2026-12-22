# Low-level design: MCP server

AB-LLD-MCP, issue 1, 2026-11-22. `airbrief_core/mcp_server.py`, as built
(about 330 lines, read in full). Requirements:
`../05-requirements/llr-mcp.sdoc`.

## 1. Purpose

Run the analyses the API runs, with the same validation, limits and choice of
data pack, for an assistant over stdio. Local and read-only: no network, no
keys, no database; runs of the session are held in memory for `get_brief`.

## 2. Data

| Name | Kind | Content |
|---|---|---|
| `_State` | session | pack registry, the `--files` roots (resolved), the timeout, the kept runs (ordered) |
| `_Run` | value | envelope (JSON), bounding box, dataset reference |
| `MAX_RUNS` | constant | 50 runs kept |
| `MAX_REPORT_BYTES` | constant | 10 MiB, largest flight report file |
| `SUMMARY_ITEMS` | constant | 20 list items in a summary |
| `READ_ONLY` | annotation | `read_only_hint` true, `open_world_hint` false on every tool |

## 3. Main functions

**`_State.path`.** Expand `~`; a relative path is joined to the first root;
resolve (links followed); refuse when outside every root, then when not a
file. Called before any file is read.

**`run`** (behind `run_analysis` and `audit_flight`):

1. Refuse an unknown kind.
2. Copy params; `check_json_limits` (100,000 vertices); refuse
   `zone_dataset_ids`; drop `dataset_zones`.
3. With a file: check the path, hash it (SHA-256, 1 MiB chunks) into a
   dataset reference. `flight_audit`: refuse over 10 MiB, parse JSON
   (`utf-8-sig`) into `report`. Area kinds: ingest, filter by
   `feature_indices`, set `geometry` (corridor centreline for a corridor
   survey, else the union). Other kinds: refuse.
4. `validate_params`, `input_bbox`.
5. Pack: the named one (refused if absent) or `registry.select(bbox)`.
   Zone kinds: `zone_profile` defaults to `custom` with `zone_rules`, else the
   pack's `rule_profile`, else `dgca_2021`.
6. Start a daemon timer that sets the cancel event after the timeout; run
   `run_analysis`; map `AnalysisCancelled` to `job_timeout` and
   `AirBriefError` to "<code>: <message>"; cancel the timer.
7. Keep the run (`keep`: 12 hex digits, drop the oldest past 50) and return
   it whole or summarised (`_summary`).

**`get_brief`.** Refuse empty or unknown ids; de-duplicate in order; validate
the operation; `build_brief` with the installed packs' manifests.

## 4. Errors and limits

Every refusal is a tool error (`ToolError`) whose text starts with the core
error code where there is one. Limits: 50 runs, 10 MiB reports, 100,000
vertices in params, the default ingest limits, the run timeout (600 s by
default, 0 for none).

# ICD: MCP tool server

AB-ICD-MCP, issue 1, 2026-11-21. Between an automated client and the `mcp`
item (`airbrief_core/mcp_server.py`). Guide: `docs/MCP.md`.

## 1. Transport

Model Context Protocol over standard input and output; the client starts the
process. Options: `--datapacks DIR` (default `DATAPACK_DIR`, else
`data/datapacks`), `--files DIR` (repeatable; the only folders files may be
read from; a path outside them is refused, `..` and links included),
`--timeout SECONDS` (600; 0 for none).

## 2. Tools

| Tool | Does |
|---|---|
| `list_analyses`, `describe_analysis` | The analysis kinds, their data layers and parameter schema |
| `list_datapacks` | Installed packs: area, layers, sources, integrity, zone file and rules |
| `ingest_file` | Read and measure a file |
| `run_analysis` | Run one kind on parameters or on a file |
| `audit_flight` | Flight audit of a report file |
| `get_run`, `get_brief` | An earlier run of the session; the brief of the session's runs with its SHA-256 |

## 3. Rules that matter for safety

- The server calls the same core functions as the API, so the same evidence
  wording, issues, watermark and integrity checks apply (to confirm for each
  tool by test: `tests/core/test_mcp_server.py`).
- Runs live for the session only; nothing is stored.
- A client may present the result to a person in its own words. The
  disclaimer travels in the result; that the client shows it cannot be
  enforced from this side (hazard assessment FC-14).

# MCP server

AirBrief speaks the Model Context Protocol, so an AI assistant can ask it what a pilot asks the
web app (what airspace is this area in, what is under the flight, can the pilot see it) and get
the same evidence back. FlightMD has one too (its `docs/MCP.md`): an assistant can read a flight
log with FlightMD and check the same flight's airspace with AirBrief.

## Run it

```
pip install -e ".[mcp]"
python -m airbrief_core.mcp_server --datapacks data/datapacks --files C:\path\to\your\files
```

It talks over stdin and stdout, so the assistant starts it. Most MCP clients take a JSON entry
like this one (the file and its place depend on the client):

```json
{
  "mcpServers": {
    "airbrief": {
      "command": "C:\\path\\to\\AirBrief\\.venv\\Scripts\\python.exe",
      "args": ["-m", "airbrief_core.mcp_server",
               "--datapacks", "C:\\path\\to\\AirBrief\\data\\datapacks",
               "--files", "C:\\path\\to\\your\\files"]
    }
  }
}
```

| Option | Default | |
|---|---|---|
| `--datapacks DIR` | `DATAPACK_DIR`, else `data/datapacks` | The data packs it reads |
| `--files DIR` | the folder it starts in | A folder it may read files from; repeat it for more. A path outside them is refused, `..` and links included |
| `--timeout SECONDS` | 600 | How long one analysis may run (0: no limit) |

## Tools

| Tool | Does |
|---|---|
| `list_analyses` | The analysis kinds, with the data-pack layers each needs or can use |
| `describe_analysis` | One kind with the JSON schema of its params |
| `list_datapacks` | The installed packs: area, layers, sources, integrity, zone file and rules |
| `ingest_file` | Read and measure a file (Shapefile zip, KML/KMZ, GeoJSON, GPX, CSV track): features, areas, lengths, CRS, issues |
| `run_analysis` | Run one kind on `params` (a pin or an area as GeoJSON, and the rest of its inputs), or on a `file` |
| `audit_flight` | The flight audit of a FlightMD report file: the flown track against the zones, the limits and the terrain |
| `get_run` | The whole result of an earlier run of the session |
| `get_brief` | The one-page evidence brief of runs of the session, with its SHA-256 |

`run_analysis` does what the API does with the same request:

- A `file` gives the area of `airspace`, `ground_risk`, `survey`, `evtol_siting` and
  `environment` (the union of its features, or of those `feature_indices` picks; polygons only
  for a survey or eVTOL siting, the centreline for a corridor survey), or is the FlightMD report
  of a `flight_audit`. Every other input goes in `params`.
- The data pack is the one covering the inputs (`DataPackRegistry.select`), unless `datapack`
  names one, and a run without `zone_profile` takes that pack's rules.
- The result is the analysis envelope (`AnalysisEnvelope`, with `schema_version`). By default
  long lists are cut to their first 20 items and geometries to their type (`detail: "summary"`),
  so a result fits an assistant's context; `detail: "full"` or `get_run` give all of it.

## What it keeps to

- Facts and margins only, as in the app: no go or no-go, no permission, no waypoints.
- Local: no network, no keys, nothing sent anywhere. It reads the packs and the files under
  `--files`, and writes nothing. Runs live in memory for the session (the last 50).
- The API's limits: the upload limits for files (`IngestLimits`: 50 MB, 50,000 features), 100,000
  vertices in `params`, 10 MB for a FlightMD report, and the timeout.
- Zones from datasets uploaded to the API (`zone_dataset_ids`) aren't here; pass such zones as
  `user_zones`.

# Running with FlightMD

FlightMD reads the flight log after the flight. The two link to each other by URL, so each one
runs as it is: two APIs and two web apps, on their own ports or hosts. They can't share one Python
process, because both name their package `api`.

On one machine:

|          | API   | Web app |
|----------|-------|---------|
| AirBrief | :8000 | :3000   |
| FlightMD | :8001 | :3001   |

AirBrief, in `.env` at the repo root:

```bash
FLIGHTMD_API_URL=http://localhost:8001
```

FlightMD, from its repo root:

```bash
python -m uvicorn api.main:app --port 8001
cd frontend
NEXT_PUBLIC_API_URL=http://localhost:8001 NEXT_PUBLIC_AIRBRIEF_URL=http://localhost:3000 npm run dev -- -p 3001
```

Then, in AirBrief's Settings, set the FlightMD address to `http://localhost:3001` (the web app).

What each setting does:

- `NEXT_PUBLIC_AIRBRIEF_URL` (FlightMD): a report with a GPS track gets **Audit airspace in
  AirBrief**, and a report planned with a brief gets **Open in AirBrief**, which opens
  `/w/report?brief=<hash>`. Briefs are kept only in the browser that made them, so that link finds
  the brief in that browser only.
- `FLIGHTMD_API_URL` (AirBrief): AirBrief's API fetches the report itself. A share link
  `…/report/<id>` is rewritten to `{FLIGHTMD_API_URL}/report/<id>`, so FlightMD's `CORS_ORIGINS`
  doesn't need AirBrief.
- The FlightMD address in AirBrief's Settings: the flight audit links back to the report's page.
  Each user sets it in their own browser.

`NEXT_PUBLIC_*` values are built into the web app, so after changing one, rebuild it
(`npm run build`).

Behind a proxy, give each app its own hostname (`airbrief.example.org`, `flightmd.example.org`)
and use those in the settings above. Neither web app runs under a path prefix.

# ICD: storage

AB-ICD-STO, issue 1, 2026-11-21. Between the `api` item and what it keeps.
Contract: `docs/SPEC.md` section 4 (database, tables, jobs, sweeper);
reasons: ADR-0003; operation: `RUNBOOK.md`, `DEPLOYMENT.md`.

## 1. Database

SQLAlchemy 2, SQLite by default (`sqlite:///./data/airbrief.db`, every
connection with `PRAGMA secure_delete=ON`), PostgreSQL through
`DATABASE_URL`. Schema by Alembic migrations `0001_initial` to
`0006_fill_analysis_summary`, run at start when `AUTO_MIGRATE=true`.

| Table | Holds |
|---|---|
| `datasets` | One upload: file name, type, size, SHA-256, status, error, CRS and its source, counts, bounding box, layers, totals, issues |
| `features` | One feature: geometry as read and in WGS84, properties, measurement, bounds |
| `analyses` | One job: kind, status, progress, stage, parameters, result, error, data pack name, synthetic flag and content hash, heartbeat, and `summary`: a versioned copy of the few values listings show, rebuilt from parameters and result |

## 2. Files

Uploads and extraction scratch under the data directory, bounded by
`STORAGE_QUOTA_MB`; removed by the sweeper after `UPLOAD_TTL_HOURS` when set.
Data packs under `data/datapacks/` are read-only to the API except through
the pack-build endpoints (`api/packbuild.py`, `api/routers/datapacks.py`).

## 3. Jobs

A job is claimed by a compare-and-set update on its status; the process
running it refreshes a heartbeat every 10 s; rows without a heartbeat for
60 s are marked failed (`interrupted`); a standalone worker
(`python -m api.worker`) uses the same claim.

## 4. Rules that matter for safety

- A stored analysis keeps the content hash of the pack it used, so a later
  brief can tell that the pack changed (`datapack_changed`).
- Briefs are not stored: a brief is always rebuilt from stored analyses.
- Backup and restore: `tests/api/test_backup_restore.py` and `DEPLOYMENT.md`.

## 5. Open points

- Two database files are present in the working `data/` folder; which one a
  deployment uses is set by `DATABASE_URL` (a configuration-management note,
  not a defect).

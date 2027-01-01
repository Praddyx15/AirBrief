"""What listing and polling analyses costs: neither follows the size of the stored results."""

from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, text, update

from api.db import ALEMBIC_DIR, run_migrations
from api.models import Analysis, Dataset
from api.services.summaries import SUMMARY_VERSION, fill_summaries, summarize

BIG_COLUMNS = ("analyses.result", "analyses.params", "analyses.feature_indices")
RUNS = 30


def _big_result(points: int) -> dict[str, Any]:
    path = [[77.5 + i * 1e-6, 12.9, 900.0 + i % 50] for i in range(points)]
    return {"drone_count": 40, "verdict": "pass", "layers": {"paths": {"type": "LineString", "coordinates": path}}}


def _seed(client: TestClient, points: int, dataset_id: str = "d1") -> list[str]:
    """``RUNS`` finished shows on one dataset, each with ``points`` path points in params and result."""
    big = _big_result(points)
    params = {"min_separation_m": 2.0, "tracks": [{"id": "a"}, {"id": "b"}], "show_box": big["layers"]["paths"]}
    start = datetime(2026, 12, 1, tzinfo=UTC)
    ids = [f"{dataset_id}-run{i:02d}" for i in range(RUNS)]
    with client.app.state.db.session() as session:
        session.add(Dataset(id=dataset_id, filename="show.kml", size_bytes=1, status="COMPLETED"))
        session.flush()
        for i, analysis_id in enumerate(ids):
            session.add(
                Analysis(
                    id=analysis_id, kind="show", status="COMPLETED", progress=1.0, stage="done", dataset_id=dataset_id,
                    feature_indices=[0, 1, 2], params=params, result=big, summary=summarize(params, big, [0, 1, 2]),
                    created_at=start + timedelta(minutes=i), finished_at=start + timedelta(minutes=i + 1), duration_ms=60_000,
                )
            )
        session.commit()
    return ids


@contextmanager
def _statements(client: TestClient) -> Iterator[list[str]]:
    seen: list[str] = []

    def record(_conn: Any, _cursor: Any, statement: str, *_rest: Any) -> None:
        seen.append(statement)

    engine = client.app.state.db.engine
    event.listen(engine, "before_cursor_execute", record)
    try:
        yield seen
    finally:
        event.remove(engine, "before_cursor_execute", record)


def _reads_big_columns(statements: list[str]) -> bool:
    return any(column in s for s in statements for column in BIG_COLUMNS)


# covers: LLR-API-029
def test_the_list_stays_small_whatever_the_results_hold(make_client: Any) -> None:
    client = make_client(job_mode="external")
    _seed(client, points=8_000)
    stored = client.get("/api/analyses/d1-run00/")
    assert len(stored.content) > 300_000

    with _statements(client) as statements:
        response = client.get("/api/analyses/", params={"dataset_id": "d1"})
    page = response.json()
    assert page["total"] == len(page["items"]) == RUNS
    assert len(response.content) < RUNS * 1_000
    assert any("FROM analyses" in s for s in statements)
    assert not _reads_big_columns(statements)
    assert all("params" not in item and "result" not in item for item in page["items"])
    assert page["items"][0]["summary"] == {
        "version": SUMMARY_VERSION, "min_separation_m": 2.0, "drone_count": 2, "feature_count": 3, "verdict": "pass",
    }

    _seed(client, points=10, dataset_id="d2")
    small = client.get("/api/analyses/", params={"dataset_id": "d2"})
    assert len(small.content) == len(response.content)


# covers: LLR-API-029
def test_sqlite_keeps_the_big_columns_last(make_client: Any) -> None:
    client = make_client(job_mode="external")
    engine = client.app.state.db.engine
    if engine.dialect.name != "sqlite":
        pytest.skip("PostgreSQL stores big values outside the row")
    with engine.connect() as conn:
        names = [row[1] for row in conn.execute(text("PRAGMA table_info(analyses)"))]
    assert names[-3:] == ["feature_indices", "params", "result"]
    assert set(names) == {c.name for c in Analysis.__table__.columns}


# covers: LLR-API-029
def test_full_items_only_on_request_and_a_few_at_a_time(make_client: Any) -> None:
    client = make_client(job_mode="external")
    _seed(client, points=10)
    refused = client.get("/api/analyses/", params={"dataset_id": "d1", "full": True})
    assert refused.status_code == 422
    assert refused.json()["error"]["details"] == {"limit": 100, "maximum": 10}

    full = client.get("/api/analyses/", params={"dataset_id": "d1", "full": True, "limit": 10}).json()
    assert full["total"] == RUNS and len(full["items"]) == 10
    assert all(item["result"]["drone_count"] == 40 and item["params"]["min_separation_m"] == 2.0 for item in full["items"])


# covers: LLR-API-029
def test_a_poll_by_id_sees_every_end_of_a_job(make_client: Any) -> None:
    client = make_client(job_mode="external")
    ids = _seed(client, points=10)[:3]
    ends = {ids[0]: ("RUNNING", None), ids[1]: ("FAILED", "job_timeout"), ids[2]: ("CANCELLED", "cancelled")}
    with client.app.state.db.session() as session:
        for analysis_id, (status, code) in ends.items():
            session.execute(
                update(Analysis).where(Analysis.id == analysis_id)
                .values(status=status, error_code=code, error_message=code and f"Ended: {code}", result=None)
            )
        session.commit()
    with _statements(client) as statements:
        items = client.get("/api/analyses/", params={"ids": ",".join(ids)}).json()["items"]
    assert {a["id"]: (a["status"], a["error"] and a["error"]["code"]) for a in items} == ends
    assert not _reads_big_columns(statements)


# covers: LLR-API-029
def test_an_unchanged_analysis_answers_304_without_reading_its_result(make_client: Any) -> None:
    client = make_client(job_mode="external")
    _seed(client, points=10)
    url = "/api/analyses/d1-run00/"
    tag = client.get(url).headers["etag"]
    assert client.get("/api/analyses/d1-run01/").headers["etag"] != tag

    with _statements(client) as statements:
        again = client.get(url, headers={"If-None-Match": f'"other", {tag}'})
    assert again.status_code == 304
    assert again.content == b"" and again.headers["etag"] == tag
    assert not _reads_big_columns(statements)

    with client.app.state.db.session() as session:
        session.execute(update(Analysis).where(Analysis.id == "d1-run00").values(status="RUNNING", progress=0.5))
        session.commit()
    changed = client.get(url, headers={"If-None-Match": tag})
    assert changed.status_code == 200
    assert changed.json()["progress"] == 0.5 and changed.headers["etag"] != tag

    assert client.delete(url).status_code == 204
    assert client.get(url, headers={"If-None-Match": tag}).status_code == 404


# covers: LLR-API-029
def test_the_summary_follows_the_run(api_client: TestClient, helpers: SimpleNamespace) -> None:
    dataset = helpers.load_sample(api_client, "bengaluru_survey")
    created = api_client.post(
        "/api/analyses/", json={"kind": "survey", "dataset_id": dataset["id"], "feature_indices": [0], "params": {"target_gsd_cm": 2.5}}
    ).json()
    assert created["summary"]["target_gsd_cm"] == 2.5 and created["summary"]["feature_count"] == 1
    assert created["summary"]["altitude_agl_m"] is None
    info = helpers.wait_for_analysis(api_client, created["id"])
    assert info["status"] == "COMPLETED", info["error"]
    # the height was worked out by the run
    assert info["summary"]["altitude_agl_m"] == info["result"]["altitude_agl_m"] is not None
    item = api_client.get("/api/analyses/", params={"ids": info["id"]}).json()["items"][0]
    assert item["summary"] == {k: v for k, v in info["summary"].items() if v is not None}


# covers: LLR-API-029
def test_summarize_takes_what_listings_show_and_ignores_malformed_values() -> None:
    audit = summarize(
        {"ceiling_agl_m": None, "zone_rules": {"rules": []}, "track": {"name": "track name"}, "report": {"x": [0] * 1000}},
        {"ceiling_agl_m": 120.0, "verdict": "caution", "flight": {"file_name": None, "track_name": " Lap 1 ", "source": "track"}},
        None,
    )
    assert audit == {
        "version": SUMMARY_VERSION, "ceiling_agl_m": 120.0, "custom_zone_rules": True, "flight_name": "Lap 1",
        "flight_source": "track", "verdict": "caution",
    }
    batch = summarize({"grid": False, "batch": {"features": {"features": [{}, {}]}}, "camera": {"name": "Own"}}, None, [4])
    assert batch == {
        "version": SUMMARY_VERSION, "grid": False, "camera": "Own", "per_feature": True, "batch_feature_count": 2, "feature_count": 1,
    }
    odd = {"altitude_agl_m": "60", "top_n": True, "grid": "yes", "tracks": {}, "origin_name": "x" * 5_000, "max_speed_ms": float("inf")}
    assert summarize(odd, None, None) == {"version": SUMMARY_VERSION, "origin_name": "x" * 200}


def _alembic(url: str) -> Config:
    config = Config()
    config.set_main_option("script_location", str(ALEMBIC_DIR))
    config.set_main_option("sqlalchemy.url", url)
    config.attributes["configure_logger"] = False
    return config


# covers: LLR-API-029
def test_the_migration_fills_the_summaries_of_stored_analyses(tmp_path: Path) -> None:
    url = f"sqlite:///{(tmp_path / 'old.db').as_posix()}"
    run_migrations(url, "0004_analysis_datapack_sha256")
    engine = create_engine(url)
    result = json.dumps(_big_result(50))
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO datasets (id, filename, created_at) VALUES ('d1', 'a.kml', '2026-10-01 00:00:00')"))
        for i in range(5):
            conn.execute(
                text("INSERT INTO analyses (id, kind, status, dataset_id, params, result, created_at, owner_token_hash) "
                     "VALUES (:id, 'show', 'COMPLETED', 'd1', :p, :r, '2026-10-01 00:00:00', 'h')"),
                {"id": f"a{i}", "p": json.dumps({"min_separation_m": i + 1}), "r": result},
            )
        conn.execute(text("INSERT INTO analyses (id, kind, created_at) VALUES ('queued', 'survey', '2026-10-02 00:00:00')"))
        # what an upgrade killed while it copied the table leaves behind
        conn.execute(text("CREATE TABLE _alembic_tmp_analyses (id VARCHAR(36))"))

    run_migrations(url)
    with engine.begin() as conn:
        rows = {r.id: r for r in conn.execute(text("SELECT * FROM analyses"))}
        assert len(rows) == 6
        for i in range(5):
            assert json.loads(rows[f"a{i}"].summary) == {
                "version": SUMMARY_VERSION, "min_separation_m": i + 1, "drone_count": 40, "verdict": "pass",
            }
            assert rows[f"a{i}"].result == result and rows[f"a{i}"].owner_token_hash == "h"
        assert json.loads(rows["queued"].summary) == {"version": SUMMARY_VERSION}
        indexes = {row[1] for row in conn.execute(text("PRAGMA index_list(analyses)"))}
        assert {"ix_analyses_status", "ix_analyses_dataset_id", "ix_analyses_kind", "ix_analyses_created_at"} <= indexes
        assert len(conn.execute(text("PRAGMA foreign_key_list(analyses)")).all()) == 1

        # a copy from an older version is built again, across batches; the rest is left alone
        conn.execute(text("UPDATE analyses SET summary = '{\"version\": 0}' WHERE id != 'a0'"))
        assert fill_summaries(conn, batch_size=2) == 5
        assert fill_summaries(conn, batch_size=2) == 0

    command.downgrade(_alembic(url), "0004_analysis_datapack_sha256")
    with engine.connect() as conn:
        names = {row[1] for row in conn.execute(text("PRAGMA table_info(analyses)"))}
        assert "summary" not in names and {"params", "result"} <= names
        assert conn.execute(text("SELECT count(*) FROM analyses")).scalar() == 6
    engine.dispose()


def test_the_summary_column_on_postgresql(capsys: pytest.CaptureFixture[str]) -> None:
    command.upgrade(_alembic("postgresql://u@localhost/airbrief"), "0004_analysis_datapack_sha256:head", sql=True)
    sql = capsys.readouterr().out
    assert "ALTER TABLE analyses ADD COLUMN summary JSONB" in sql
    assert "DROP TABLE" not in sql

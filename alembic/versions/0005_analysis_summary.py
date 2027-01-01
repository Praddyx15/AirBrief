"""Summary column of analyses, for listings: ``analyses.summary``.

On SQLite the table is rebuilt with the three big JSON columns last. SQLite stores a row's columns
in order and has to walk through a megabyte of ``result`` to reach a column behind it, even for a
query that doesn't select ``result``. PostgreSQL keeps big values outside the row, so there it is
a plain ``ADD COLUMN``.

``0006_fill_analysis_summary`` fills the column in a transaction of its own, so this one holds its
table lock only briefly.

Revision ID: 0005_analysis_summary
Revises: 0004_analysis_datapack_sha256
Create Date: 2027-01-01
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op
from api.models import JSONType

revision: str = "0005_analysis_summary"
down_revision: str | None = "0004_analysis_datapack_sha256"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

BIG_COLUMNS = ("feature_indices", "params", "result")


def upgrade() -> None:
    """Add the column; on SQLite also move the big columns to the end of the row."""
    column = sa.Column("summary", JSONType, nullable=True)
    bind = op.get_bind()
    if op.get_context().as_sql or bind.dialect.name != "sqlite":
        op.add_column("analyses", column)
        return
    # the old table's pages are zeroed, as the app does for everything it deletes
    op.execute("PRAGMA secure_delete=ON")
    op.execute("DROP TABLE IF EXISTS _alembic_tmp_analyses")  # left by an upgrade that was killed while copying
    names = [c["name"] for c in sa.inspect(bind).get_columns("analyses") if c["name"] not in BIG_COLUMNS]
    order = (*names, "summary", *BIG_COLUMNS)
    with op.batch_alter_table("analyses", recreate="always", partial_reordering=[order]) as batch:
        batch.add_column(column)


def downgrade() -> None:
    """Drop the column. The order of the others doesn't matter to older versions."""
    with op.batch_alter_table("analyses") as batch:
        batch.drop_column("summary")

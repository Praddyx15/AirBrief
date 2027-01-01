"""Fill ``analyses.summary`` for the analyses that were already there.

Row by row, ids in batches (:func:`api.services.summaries.fill_summaries`), so a database full of
large results doesn't have to fit in memory. Only rows without a summary are touched.

Revision ID: 0006_fill_analysis_summary
Revises: 0005_analysis_summary
Create Date: 2027-01-01
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import context, op

revision: str = "0006_fill_analysis_summary"
down_revision: str | None = "0005_analysis_summary"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Summarize every stored analysis."""
    if context.is_offline_mode():
        return  # nothing to read; listings show those runs without their details
    from api.services.summaries import fill_summaries

    fill_summaries(op.get_bind())


def downgrade() -> None:
    """Nothing to undo: 0005 drops the column."""

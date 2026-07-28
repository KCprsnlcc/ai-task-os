"""Postgres checkpointer for LangGraph durability (foundation).

Architecture
------------
Single concern: construct a ``PostgresSaver`` checkpointer from a Postgres
connection string. LangGraph checkpoints preserve the full graph state between
turns/runs so an agent conversation can be resumed after a restart, a crash, or
a page refresh — the durable equivalent of the TS in-memory dispatcher state.

``langgraph-checkpoint-postgres``'s ``PostgresSaver.from_conn_string`` is a
context manager (it opens and closes a connection around a ``with`` block).
For a long-lived application process we want a checkpointer that stays open for
the process lifetime, so ``build_checkpointer`` opens the connection directly
(mirroring ``from_conn_string``'s internal setup: ``autocommit=True``,
``prepare_threshold=0``, ``dict_row`` row factory) and returns the saver
unwrapped. The caller is responsible for calling ``.setup()`` once and closing
the connection at shutdown.
"""

from __future__ import annotations

from langgraph.checkpoint.postgres import PostgresSaver
from psycopg import Connection
from psycopg.rows import dict_row


def build_checkpointer(dsn: str) -> PostgresSaver:
    """Return a long-lived ``PostgresSaver`` backed by a single connection.

    Args:
        dsn: Postgres connection info string (e.g.
            ``postgresql://user:pass@host:5432/db``).

    Returns:
        A ``PostgresSaver`` instance. Call ``.setup()`` once before first use
        to create the checkpoint tables, and close the underlying connection at
        process shutdown.
    """
    conn = Connection.connect(
        dsn,
        autocommit=True,
        prepare_threshold=0,
        row_factory=dict_row,
    )
    return PostgresSaver(conn)

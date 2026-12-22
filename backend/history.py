"""Durable chat content, kept separate from instrumentation query logs."""

import json
from uuid import UUID, uuid4

from .db import pool


async def save(*, question: str, answer: str, sources: list[dict],
               unverified: list[dict], scope_doc_ids=None, error: str | None = None,
               turn_id: UUID | None = None) -> str:
    turn_id = turn_id or uuid4()
    p = await pool()
    async with p.acquire() as conn:
        await conn.execute(
            """INSERT INTO chat_turns
               (id, question, answer, sources, unverified, scope_doc_ids, error)
               VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING""",
            turn_id, question, answer, json.dumps(sources), json.dumps(unverified),
            scope_doc_ids, error,
        )
    return str(turn_id)


async def page(limit: int = 50, before=None) -> dict:
    p = await pool()
    async with p.acquire() as conn:
        rows = await conn.fetch(
            """SELECT id, question, answer, sources, unverified, scope_doc_ids,
                      error, created_at
               FROM chat_turns
               WHERE ($2::uuid IS NULL OR (created_at, id) < (
                   SELECT created_at, id FROM chat_turns WHERE id=$2))
               ORDER BY created_at DESC, id DESC LIMIT $1""",
            limit + 1, before,
        )
    more = len(rows) > limit
    rows = rows[:limit]
    return {
        "turns": [
            {**dict(row), "sources": json.loads(row["sources"]),
             "unverified": json.loads(row["unverified"])}
            for row in reversed(rows)
        ],
        "next_before": str(rows[-1]["id"]) if more else None,
    }

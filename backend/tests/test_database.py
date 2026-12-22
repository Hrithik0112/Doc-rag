"""Run against a disposable pgvector database with TEST_DATABASE_URL set."""

import asyncio
import os
import unittest
from unittest.mock import AsyncMock, patch
from uuid import UUID

import httpx
import pymupdf
from fastapi import BackgroundTasks, FastAPI, HTTPException

from backend import db, gemini, history, ingest, ratelimit, routes, stats


@unittest.skipUnless(os.environ.get("TEST_DATABASE_URL"), "requires disposable TEST_DATABASE_URL")
class DatabaseIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_upload_resume_query_delete(self):
        # Use a disposable database with no vector extension. This also
        # exercises schema bootstrap and pgvector codec registration for real.
        with patch.object(db, "DATABASE_URL", os.environ["TEST_DATABASE_URL"]), \
                patch.object(db, "_pool", None), patch.object(db, "_pool_lock", asyncio.Lock()):
            p = await db.pool()
            doc_id = None
            try:
                with pymupdf.open() as pdf:
                    pdf.new_page().insert_text((72, 72), "The project budget is 42 dollars.")
                    pdf.new_page().insert_text((72, 72), "The project starts in January.")
                    data = pdf.tobytes()
                vector = [1.0] + [0.0] * 767
                embed = AsyncMock(side_effect=lambda texts, *args: [vector for _ in texts])
                app = FastAPI()
                app.include_router(routes.router, prefix="/api")
                ratelimit._hits.clear()
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                             base_url="http://test") as client:
                    # Simulate quota interruption, then race two resume requests.
                    with patch.object(gemini, "embed", AsyncMock(side_effect=gemini.QuotaExceeded("quota"))):
                        response = await client.post("/api/upload", files={"file": ("integration.pdf", data)})
                    self.assertEqual(response.status_code, 202)
                    doc_id = response.json()["doc_id"]
                    doc = (await client.get(f"/api/documents/{doc_id}")).json()
                    self.assertEqual(doc["status"], "failed")
                    # Seed one completed chunk. Resume must never re-embed it.
                    async with p.acquire() as conn:
                        await conn.execute("UPDATE chunks SET embedding=$2 WHERE document_id=$1 AND chunk_idx=0",
                                           doc_id, vector)
                        await conn.execute("UPDATE documents SET n_embedded=1 WHERE id=$1", doc_id)

                    async def resume_once():
                        bg = BackgroundTasks()
                        try:
                            result = await routes.resume(UUID(doc_id), bg)
                            return result, bg
                        except HTTPException as e:
                            return e.status_code, bg

                    results = await asyncio.gather(resume_once(), resume_once())
                    accepted = [bg for result, bg in results if isinstance(result, dict)]
                    self.assertEqual(len(accepted), 1)
                    self.assertIn(409, [result for result, _ in results])
                    with patch.object(gemini, "embed", embed):
                        await asyncio.gather(accepted[0](), ingest.embed_pending(doc_id))
                    self.assertEqual(embed.await_count, 1)
                    self.assertEqual(len(embed.call_args.args[0]), 1)
                    doc = (await client.get(f"/api/documents/{doc_id}")).json()
                    self.assertEqual(doc["status"], "ready")
                    self.assertEqual(doc["n_embedded"], 2)

                    async def answer(*args):
                        yield "The budget is 42 dollars [integration.pdf, Page 1]."

                    with patch.object(gemini, "embed", embed), patch.object(gemini, "stream_answer", answer):
                        response = await client.post("/api/query", json={
                            "question": "What is the project budget?", "doc_ids": [doc_id]})
                    self.assertEqual(response.status_code, 200)
                    self.assertIn('"unverified_citations": []', response.text)
                    self.assertIn("event: done", response.text)
                    # A new HTTP client restores the exact answer and passages.
                    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                                 base_url="http://reloaded") as reloaded:
                        page = (await reloaded.get("/api/chat/history")).json()
                    turn = next(t for t in page["turns"] if t["scope_doc_ids"] == [doc_id])
                    self.assertEqual(turn["answer"], "The budget is 42 dollars [integration.pdf, Page 1].")
                    self.assertEqual(turn["question"], "What is the project budget?")
                    self.assertTrue(turn["sources"][0]["excerpt"])
                    self.assertEqual(turn["unverified"], [])
                    # Exercise every dashboard SQL query against the real schema.
                    await stats._sql_check()
                    response = await client.delete(f"/api/documents/{doc_id}")
                    self.assertEqual(response.status_code, 204)
                    # Removing a PDF does not erase past questions and sources.
                    page = (await client.get("/api/chat/history")).json()
                    self.assertTrue(any(t["id"] == turn["id"] for t in page["turns"]))
                    async with p.acquire() as conn:
                        self.assertEqual(await conn.fetchval(
                            "SELECT count(*) FROM chunks WHERE document_id=$1", doc_id), 0)
            finally:
                if doc_id:
                    async with p.acquire() as conn:
                        await conn.execute("DELETE FROM documents WHERE id=$1", doc_id)
                        await conn.execute("DELETE FROM queries WHERE scope_doc_ids=ARRAY[$1::uuid]", doc_id)
                        await conn.execute("DELETE FROM chat_turns WHERE scope_doc_ids=ARRAY[$1::uuid]", doc_id)
                await db.close()

    async def test_history_pagination_survives_reconnect(self):
        with patch.object(db, "DATABASE_URL", os.environ["TEST_DATABASE_URL"]), \
                patch.object(db, "_pool", None), patch.object(db, "_pool_lock", asyncio.Lock()):
            ids = []
            try:
                for number in range(3):
                    ids.append(await history.save(question=f"History {number}", answer=f"Answer {number}",
                                                  sources=[], unverified=[]))
                # A retry after an uncertain commit must not duplicate or
                # overwrite an already completed answer.
                await history.save(question="duplicate", answer="wrong", sources=[],
                                   unverified=[], turn_id=UUID(ids[0]))
                p = await db.pool()
                async with p.acquire() as conn:
                    # Equal timestamps must still produce stable pagination.
                    await conn.execute("UPDATE chat_turns SET created_at='2100-01-01' WHERE id=ANY($1::uuid[])", ids)
                await db.close()
                newest = await history.page(2)
                older = await history.page(2, newest["next_before"])
                restored = [str(t["id"]) for t in older["turns"] + newest["turns"]]
                self.assertEqual(set(restored), set(ids))
                self.assertEqual(len(restored), 3)
                self.assertIsNone(older["next_before"])
                first = next(t for t in older["turns"] + newest["turns"] if str(t["id"]) == ids[0])
                self.assertEqual(first["answer"], "Answer 0")
            finally:
                p = await db.pool()
                async with p.acquire() as conn:
                    await conn.execute("DELETE FROM chat_turns WHERE id=ANY($1::uuid[])", ids)
                await db.close()

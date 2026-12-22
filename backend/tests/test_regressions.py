import asyncio
import io
import json
import unittest
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import httpx
from fastapi import BackgroundTasks, FastAPI, HTTPException, UploadFile

from backend import db, history, ingest, ratelimit, routes
from backend.eval import run_eval


def fake_pool(conn):
    p = MagicMock()
    p.acquire.return_value.__aenter__ = AsyncMock(return_value=conn)
    p.acquire.return_value.__aexit__ = AsyncMock(return_value=False)
    return p


class ApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        ratelimit._hits.clear()
        app = FastAPI()
        app.include_router(routes.router, prefix="/api")
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                        base_url="http://test")
        self.save_history = patch.object(history, "save", AsyncMock(return_value=str(uuid4())))
        self.history_save = self.save_history.start()
        self.addCleanup(self.save_history.stop)

    async def asyncTearDown(self):
        await self.client.aclose()

    async def test_invalid_query_inputs_never_reach_retrieval(self):
        invalid = [
            {"top_k": 0}, {"top_k": -1}, {"top_k": 21},
            {"doc_ids": ["not-a-uuid"]}, {"doc_ids": []},
            {"question": ""}, {"question": "x" * 10001},
        ]
        with patch.object(routes.retrieval, "search", new_callable=AsyncMock) as search:
            for extra in invalid:
                with self.subTest(extra=extra):
                    res = await self.client.post("/api/query", json={"question": "hello", **extra})
                    self.assertEqual(res.status_code, 422)
            search.assert_not_awaited()

    async def test_invalid_document_ids_and_query_limit(self):
        for method, path in [("GET", "/documents/nope"), ("DELETE", "/documents/nope"),
                             ("POST", "/documents/nope/resume"),
                             ("GET", "/stats/queries?limit=-1"),
                             ("GET", "/chat/history?limit=0"),
                             ("GET", "/chat/history?before=invalid")]:
            with self.subTest(path=path):
                res = await self.client.request(method, "/api" + path)
                self.assertEqual(res.status_code, 422)

    async def test_unreadable_pdf_returns_client_error(self):
        for data in (b"", b"this is not a PDF"):
            res = await self.client.post("/api/upload", files={"file": ("bad.pdf", data)})
            self.assertEqual(res.status_code, 422)

    async def test_upload_stops_reading_at_size_limit(self):
        file = UploadFile(filename="large.pdf", file=io.BytesIO(b"x" * (2 * 1024 * 1024)))
        file.read = AsyncMock(wraps=file.read)
        with patch.object(routes, "MAX_UPLOAD_MB", 1), \
                patch.object(ingest, "create_document", new_callable=AsyncMock) as create:
            with self.assertRaises(HTTPException) as raised:
                await routes.upload(BackgroundTasks(), file)
            self.assertEqual(raised.exception.status_code, 413)
            self.assertEqual(file.read.await_count, 17)
            self.assertTrue(file.file.closed)
            create.assert_not_awaited()

    async def test_retrieval_failure_is_logged_and_returned_as_503(self):
        with patch.object(routes.retrieval, "search", AsyncMock(side_effect=RuntimeError("offline"))), \
                patch.object(routes.stats, "log_query", new_callable=AsyncMock) as log:
            res = await self.client.post("/api/query", json={"question": "hello"})
            self.assertEqual(res.status_code, 503)
            self.assertEqual(log.call_args.kwargs["status"], "error")
            self.assertEqual(self.history_save.call_args.kwargs["question"], "hello")
            self.assertIn("Retrieval failed", self.history_save.call_args.kwargs["error"])

    async def test_no_hits_is_persisted_before_done(self):
        with patch.object(routes.retrieval, "search", AsyncMock(return_value=[])), \
                patch.object(routes.stats, "log_query", new_callable=AsyncMock):
            response = await routes.query(routes.Query(question="missing?"))
            frames = []
            async for frame in response.body_iterator:
                if "event: done" in frame:
                    self.history_save.assert_awaited_once()
                frames.append(frame)
        self.assertIn("event: done", "".join(frames))
        self.assertIn("no indexed passages", self.history_save.call_args.kwargs["answer"])

    async def test_citation_and_save_stages_precede_completion(self):
        hit = {"page_num": 1, "filename": "doc.pdf", "document_id": uuid4(),
               "content": "Source text", "score": 0.02, "vec_rank": 1, "kw_rank": None}

        async def generate(*args):
            yield "Answer [Page 1]"

        events = []
        with patch.object(routes.retrieval, "search", AsyncMock(return_value=[hit])), \
                patch.object(routes.gemini, "stream_answer", generate), \
                patch.object(routes.stats, "log_query", new_callable=AsyncMock):
            response = await routes.query(routes.Query(question="hello"))
            async for frame in response.body_iterator:
                event = frame.splitlines()[0].removeprefix("event: ")
                data = json.loads(frame.splitlines()[1].removeprefix("data: "))
                if event == "status":
                    self.history_save.assert_not_awaited()
                    events.append(data["stage"])
                elif event == "done":
                    self.history_save.assert_awaited_once()
                    events.append("done")
        self.assertEqual(events, ["verifying", "saving", "done"])

    async def test_saving_failure_never_reports_success(self):
        self.history_save.side_effect = RuntimeError("database offline")
        with patch.object(routes.retrieval, "search", AsyncMock(return_value=[])):
            response = await routes.query(routes.Query(question="hello"))
            frames = [frame async for frame in response.body_iterator]
        text = "".join(frames)
        self.assertIn("could not be saved", text)
        self.assertNotIn("event: done", text)

    async def test_interrupted_stream_preserves_partial_answer_and_sources(self):
        hit = {"page_num": 1, "filename": "doc.pdf", "document_id": uuid4(),
               "content": "Source text", "score": 0.02, "vec_rank": 1, "kw_rank": None}

        async def generate(*args):
            yield "A partial answer"
            yield " that was never sent"

        with patch.object(routes.retrieval, "search", AsyncMock(return_value=[hit])), \
                patch.object(routes.gemini, "stream_answer", generate):
            response = await routes.query(routes.Query(question="hello"))
            await anext(response.body_iterator)  # sources
            await anext(response.body_iterator)  # first token
            await response.body_iterator.aclose()
        saved = self.history_save.call_args.kwargs
        self.assertEqual(saved["answer"], "A partial answer")
        self.assertEqual(saved["sources"][0]["excerpt"], "Source text")
        self.assertIn("interrupted", saved["error"])

    async def test_generation_error_preserves_partial_answer(self):
        hit = {"page_num": 1, "filename": "doc.pdf", "document_id": uuid4(),
               "content": "Source text", "score": 0.02, "vec_rank": 1, "kw_rank": None}

        async def generate(*args):
            yield "A partial answer"
            raise RuntimeError("upstream unavailable")

        with patch.object(routes.retrieval, "search", AsyncMock(return_value=[hit])), \
                patch.object(routes.gemini, "stream_answer", generate), \
                patch.object(routes.stats, "log_query", new_callable=AsyncMock):
            response = await routes.query(routes.Query(question="hello"))
            frames = [frame async for frame in response.body_iterator]
        self.assertIn("event: error", "".join(frames))
        saved = self.history_save.call_args.kwargs
        self.assertEqual(saved["answer"], "A partial answer")
        self.assertIn("upstream unavailable", saved["error"])

    async def test_resume_rejects_unclaimable_document_without_scheduling(self):
        conn = AsyncMock()
        conn.fetchrow.return_value = None
        conn.fetchval.return_value = 1
        bg = BackgroundTasks()
        with patch.object(routes, "pool", AsyncMock(return_value=fake_pool(conn))):
            with self.assertRaises(HTTPException) as raised:
                await routes.resume(uuid4(), bg)
        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual(bg.tasks, [])


class DatabaseTests(unittest.IsolatedAsyncioTestCase):
    async def test_fresh_database_schema_precedes_codec_registration(self):
        conn = AsyncMock()
        p = MagicMock()
        created = []

        async def create_pool(*args, **kwargs):
            conn.execute.assert_awaited_once()
            conn.close.assert_awaited_once()
            await kwargs["init"](conn)
            created.append(p)
            return p

        with patch.object(db, "_pool", None), patch.object(db, "_pool_lock", asyncio.Lock()), \
                patch.object(db.asyncpg, "connect", AsyncMock(return_value=conn)), \
                patch.object(db.asyncpg, "create_pool", side_effect=create_pool), \
                patch.object(db, "register_vector", new_callable=AsyncMock) as register:
            pools = await asyncio.gather(db.pool(), db.pool())
            self.assertEqual(pools, [p, p])
            self.assertEqual(len(created), 1)
            register.assert_awaited_once()

    async def test_failed_schema_setup_is_not_cached(self):
        conn = AsyncMock()
        conn.execute.side_effect = RuntimeError("schema failed")
        with patch.object(db, "_pool", None), patch.object(db, "_pool_lock", asyncio.Lock()), \
                patch.object(db.asyncpg, "connect", AsyncMock(return_value=conn)):
            with self.assertRaises(RuntimeError):
                await db.pool()
            self.assertIsNone(db._pool)
            conn.close.assert_awaited_once()

    async def test_unclaimed_worker_does_not_embed(self):
        conn = AsyncMock()
        conn.fetchval.return_value = None
        with patch.object(ingest, "pool", AsyncMock(return_value=fake_pool(conn))), \
                patch.object(ingest.gemini, "embed", new_callable=AsyncMock) as embed:
            await ingest.embed_pending(str(uuid4()))
            embed.assert_not_awaited()
            conn.fetch.assert_not_awaited()


class EvalTests(unittest.IsolatedAsyncioTestCase):
    async def test_evaluation_search_is_scoped_to_corpus(self):
        docs = {"attention.pdf": str(uuid4()), "bert.pdf": str(uuid4())}
        with patch.object(run_eval.retrieval, "search", AsyncMock(return_value=[])) as search:
            result = await run_eval.score(True, False, docs)
            self.assertEqual(result["n"], len(run_eval.QUESTIONS))
            for call in search.call_args_list:
                self.assertEqual(call.args[1], list(docs.values()))

    async def test_missing_corpus_fails_before_scoring(self):
        conn = AsyncMock()
        conn.fetch.return_value = []
        with patch.object(run_eval, "pool", AsyncMock(return_value=fake_pool(conn))), \
                patch.object(run_eval, "CORPUS") as corpus:
            corpus.glob.return_value = []
            with self.assertRaisesRegex(RuntimeError, "Missing evaluation PDFs"):
                await run_eval.ensure_corpus()


if __name__ == "__main__":
    unittest.main()

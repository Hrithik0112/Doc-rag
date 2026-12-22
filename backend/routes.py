import json
import logging
import time
from uuid import UUID, uuid4

import anyio
from fastapi import (
    APIRouter, BackgroundTasks, Depends, File, HTTPException,
    Query as QueryParam, UploadFile,
)
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from . import citations, gemini, history, ingest, obs, retrieval, stats

_log = obs.log("papertrail.query")
from .db import pool
from .ratelimit import limit

router = APIRouter()

MAX_UPLOAD_MB = 25


@router.post("/upload", status_code=202, dependencies=[Depends(limit("upload", 10, 60))])
async def upload(bg: BackgroundTasks, file: UploadFile = File(...)):
    if not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(400, "Only PDF files are supported.")
    data = bytearray()
    try:
        while chunk := await file.read(64 * 1024):
            if len(data) + len(chunk) > MAX_UPLOAD_MB * 1024 * 1024:
                raise HTTPException(413, f"File exceeds {MAX_UPLOAD_MB}MB.")
            data.extend(chunk)
    finally:
        await file.close()
    try:
        doc_id = await ingest.create_document(file.filename, bytes(data))
    except ValueError as e:
        raise HTTPException(422, str(e))
    bg.add_task(ingest.embed_pending, doc_id)
    return {"doc_id": doc_id, "status": "pending"}


@router.get("/documents")
async def list_documents():
    p = await pool()
    async with p.acquire() as conn:
        rows = await conn.fetch(
            "SELECT id, filename, status, error, n_pages, n_chunks, n_embedded, created_at "
            "FROM documents ORDER BY created_at DESC")
    return [dict(r) for r in rows]


@router.get("/documents/{doc_id}")
async def get_document(doc_id: UUID):
    p = await pool()
    async with p.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT id, filename, status, error, n_pages, n_chunks, n_embedded, created_at "
            "FROM documents WHERE id=$1", doc_id)
    if not row:
        raise HTTPException(404, "No such document.")
    return dict(row)


@router.post("/documents/{doc_id}/resume")
async def resume(doc_id: UUID, bg: BackgroundTasks):
    """Pick up a document that stopped partway, typically on a free-tier quota
    cap. Already-embedded chunks are never redone."""
    p = await pool()
    async with p.acquire() as conn:
        doc = await conn.fetchrow(
            "UPDATE documents SET status='pending', error=NULL, error_kind=NULL "
            "WHERE id=$1 AND status='failed' RETURNING n_embedded, n_chunks", doc_id
        )
        if doc is None:
            exists = await conn.fetchval("SELECT 1 FROM documents WHERE id=$1", doc_id)
            raise HTTPException(409 if exists else 404,
                                "Only stopped documents can be resumed." if exists
                                else "No such document.")
    bg.add_task(ingest.embed_pending, str(doc_id))
    return {"doc_id": doc_id, "resumed_from": doc["n_embedded"], "of": doc["n_chunks"]}


@router.delete("/documents/{doc_id}", status_code=204)
async def delete_document(doc_id: UUID):
    p = await pool()
    async with p.acquire() as conn:
        r = await conn.execute("DELETE FROM documents WHERE id=$1", doc_id)
    if r.endswith(" 0"):
        raise HTTPException(404, "No such document.")


class Query(BaseModel):
    question: str = Field(min_length=1, max_length=10000)
    doc_ids: list[UUID] | None = Field(default=None, min_length=1, max_length=100)
    top_k: int = Field(default=retrieval.TOP_K, ge=1, le=20)


@router.get("/chat/history")
async def chat_history(limit: int = QueryParam(default=50, ge=1, le=100),
                       before: UUID | None = None):
    return await history.page(limit, before)


async def _save_query_error(q: Query, message: str):
    try:
        await history.save(question=q.question, answer="", sources=[], unverified=[],
                           scope_doc_ids=q.doc_ids, error=message)
    except Exception as e:
        obs.event(_log, logging.ERROR, "chat history write failed",
                  error_kind=obs.classify(e), error=str(e)[:300])


@router.post("/query", dependencies=[Depends(limit("query", 20, 60))])
async def query(q: Query):
    if not q.question.strip():
        raise HTTPException(400, "Question is empty.")

    usage: dict = {}
    t0 = time.monotonic()
    try:
        with obs.span("retrieval", corpus_wide=q.doc_ids is None) as retrieval_took:
            hits = await retrieval.search(
                q.question, q.doc_ids, q.top_k, usage=usage
            )
    except gemini.QuotaExceeded as e:
        kind = obs.classify(e)
        obs.QUERIES.labels(status="quota").inc()
        obs.event(_log, logging.ERROR, "query failed before retrieval",
                  error_kind=kind, error=str(e)[:300])
        await stats.log_query(question=q.question, scope_doc_ids=q.doc_ids,
                              status="quota", error=str(e), error_kind=kind, **usage)
        message = f"Gemini quota exceeded while embedding the question: {e}"
        await _save_query_error(q, message)
        raise HTTPException(429, message)
    except Exception as e:
        kind = obs.classify(e)
        obs.QUERIES.labels(status="error").inc()
        obs.event(_log, logging.ERROR, "retrieval failed", error_kind=kind,
                  error=str(e)[:300])
        await stats.log_query(question=q.question, scope_doc_ids=q.doc_ids,
                              status="error", error=str(e), error_kind=kind, **usage)
        message = "Retrieval failed. Please try again."
        await _save_query_error(q, message)
        raise HTTPException(503, message) from e
    retrieval_ms = retrieval_took["ms"]
    obs.QUERY_SECONDS.labels(stage="retrieval").observe(retrieval_ms / 1000)

    parts: list[str] = []
    sources: list[dict] = []
    unverified: list[dict] = []
    saved = False
    history_id = uuid4()

    def sse(event, data):
        return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"

    async def persist(error=None):
        nonlocal saved
        turn_id = await history.save(
            question=q.question, answer="".join(parts), sources=sources,
            unverified=unverified, scope_doc_ids=q.doc_ids, error=error, turn_id=history_id,
        )
        saved = True
        return turn_id

    async def events():
        nonlocal sources, unverified
        summary = stats.summarize_hits(hits)

        if not hits:
            yield sse("sources", [])
            parts.append("I have no indexed passages to answer from. "
                         "Upload a document, or wait for processing to finish.")
            yield sse("token", parts[0])
            yield sse("status", {"stage": "saving"})
            turn_id = await persist()
            yield sse("done", {"unverified_citations": [], "turn_id": turn_id})
            obs.QUERIES.labels(status="no_hits").inc()
            obs.event(_log, logging.WARNING, "no passages matched", question=q.question[:120])
            await stats.log_query(question=q.question, scope_doc_ids=q.doc_ids,
                                  status="no_hits", retrieval_ms=retrieval_ms,
                                  **summary, **usage)
            return

        multi = len({h["document_id"] for h in hits}) > 1 or q.doc_ids is None
        # sources first so citation cards render while the answer is still typing
        sources = [
            {"page": h["page_num"], "filename": h["filename"],
             "document_id": str(h["document_id"]), "excerpt": h["content"],
             "score": float(h["score"]),
             "matched": [k for k in ("vector", "keyword")
                         if h["vec_rank" if k == "vector" else "kw_rank"] is not None]}
            for h in hits]
        yield sse("sources", sources)

        g0 = time.monotonic()
        try:
            async for tok in gemini.stream_answer(
                retrieval.build_prompt(q.question, hits, multi), usage
            ):
                parts.append(tok)
                yield sse("token", tok)
        except (gemini.QuotaExceeded, Exception) as e:  # noqa: BLE001 -- stream is open
            quota = isinstance(e, gemini.QuotaExceeded)
            kind = obs.classify(e)
            status = "quota" if quota else "error"
            message = f"Gemini free-tier quota exceeded: {e}" if quota else f"Generation failed: {e}"
            unverified = citations.verify("".join(parts), hits)
            yield sse("status", {"stage": "saving"})
            await persist(message)
            yield sse("error", message)
            obs.QUERIES.labels(status=status).inc()
            obs.event(_log, logging.ERROR, "generation failed",
                      error_kind=kind, error=str(e)[:300])
            await stats.log_query(question=q.question, scope_doc_ids=q.doc_ids,
                                  status=status, error=str(e), error_kind=kind,
                                  retrieval_ms=retrieval_ms,
                                  generation_ms=int((time.monotonic() - g0) * 1000),
                                  **summary, **usage)
            return

        answer = "".join(parts)
        generation_ms = int((time.monotonic() - g0) * 1000)
        yield sse("status", {"stage": "verifying"})
        with obs.span("verify") as verify_took:
            unverified = citations.verify(answer, hits)
            n_cites = len(citations.parse(answer))
        yield sse("status", {"stage": "saving"})
        turn_id = await persist()
        yield sse("done", {"unverified_citations": unverified, "turn_id": turn_id})

        obs.QUERIES.labels(status="ok").inc()
        obs.QUERY_SECONDS.labels(stage="generation").observe(generation_ms / 1000)
        obs.QUERY_SECONDS.labels(stage="total").observe((time.monotonic() - t0))
        obs.CITATIONS.labels(verified="true").inc(n_cites - len(unverified))
        obs.CITATIONS.labels(verified="false").inc(len(unverified))
        obs.event(_log, logging.INFO, "answered",
                  hits=len(hits), citations=n_cites, unverified=len(unverified),
                  retrieval_ms=retrieval_ms, generation_ms=generation_ms,
                  prompt_tokens=usage.get("prompt_tokens", 0),
                  completion_tokens=usage.get("completion_tokens", 0),
                  retries=usage.get("retries", 0),
                  throttle_ms=usage.get("throttle_ms", 0))

        await stats.log_query(
            question=q.question, scope_doc_ids=q.doc_ids, status="ok",
            retrieval_ms=retrieval_ms, generation_ms=generation_ms,
            verify_ms=verify_took["ms"],
            n_citations=n_cites, n_unverified=len(unverified),
            **summary, **usage,
        )

    async def stream():
        try:
            async for event in events():
                yield event
        except Exception as e:
            obs.event(_log, logging.ERROR, "chat stream failed",
                      error_kind=obs.classify(e), error=str(e)[:300])
            yield sse("error", "This answer could not be saved to chat history. Please try again.")
        finally:
            if not saved:
                # Client disconnects cancel the response task. Finish the write
                # outside that cancellation so partial answers remain visible.
                with anyio.CancelScope(shield=True):
                    try:
                        await persist("Answer interrupted before completion. Please ask again.")
                    except Exception as e:
                        obs.event(_log, logging.ERROR, "chat history write failed",
                                  error_kind=obs.classify(e), error=str(e)[:300])

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# ── dashboard ────────────────────────────────────────────────────────────

@router.get("/stats/overview")
async def stats_overview():
    return await stats.overview()


@router.get("/stats/timeseries")
async def stats_timeseries(days: int = 14):
    # the activity grid asks for a year; generate_series zero-fills the gaps
    return await stats.timeseries(max(1, min(days, 400)))


@router.get("/stats/queries")
async def stats_queries(limit: int = QueryParam(default=25, ge=1, le=200)):
    return await stats.recent_queries(limit)


@router.get("/stats/scores")
async def stats_scores():
    return await stats.score_buckets()


@router.get("/stats/errors")
async def stats_errors():
    return await stats.error_breakdown()


@router.get("/stats/evals")
async def stats_evals():
    return await stats.eval_runs()

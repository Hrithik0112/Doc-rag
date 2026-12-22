"""Parse -> chunk -> insert (embedding NULL) -> embed in batches.

Chunks are written to the DB BEFORE any API call. That single ordering choice is
what makes ingestion resumable: a chunk with a NULL embedding is unfinished work,
so a quota failure mid-document costs nothing and never redoes work.
"""

import asyncio
import logging
import re
import time

import pymupdf
import tiktoken

from . import gemini, obs
from .db import pool

_log = obs.log("papertrail.ingest")

_enc = tiktoken.get_encoding("cl100k_base")

CHUNK_TOKENS = 500
OVERLAP = 50
EMBED_BATCH = 64


# PDFs hyphenate across line breaks, so "tokens" is extracted as "to-\nkens".
# Left alone it breaks keyword search on exactly the technical terms people ask
# about, and splits the word for the embedder too.
_HYPHEN = re.compile(r"(\w)-\n(\w)")


def extract_pages(pdf_bytes: bytes) -> list[str]:
    try:
        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as doc:
            if doc.needs_pass:
                raise ValueError("Password-protected PDFs are not supported.")
            return [_HYPHEN.sub(r"\1\2", p.get_text()) for p in doc]
    except (pymupdf.FileDataError, pymupdf.EmptyFileError) as e:
        raise ValueError("The file is not a readable PDF.") from e


def chunk_pages(pages: list[str]) -> list[tuple[int, str]]:
    """Page-scoped chunks. A chunk never straddles two pages, which is the whole
    reason a [Page N] citation can be trusted."""
    out: list[tuple[int, str]] = []
    step = CHUNK_TOKENS - OVERLAP
    for page_num, text in enumerate(pages, start=1):
        text = text.strip()
        if not text:
            continue
        toks = _enc.encode(text)
        for i in range(0, len(toks), step):
            piece = _enc.decode(toks[i : i + CHUNK_TOKENS]).strip()
            if piece:
                out.append((page_num, piece))
            if i + CHUNK_TOKENS >= len(toks):
                break
    return out


async def create_document(filename: str, pdf_bytes: bytes) -> str:
    with obs.span("parse", filename=filename) as parse_took:
        pages = extract_pages(pdf_bytes)
    with obs.span("chunk") as chunk_took:
        chunks = chunk_pages(pages)
    obs.INGEST_SECONDS.labels(stage="parse").observe(parse_took["ms"] / 1000)
    obs.INGEST_SECONDS.labels(stage="chunk").observe(chunk_took["ms"] / 1000)
    if not chunks:
        raise ValueError("No extractable text. Scanned PDFs need OCR, which is not built.")

    p = await pool()
    async with p.acquire() as conn, conn.transaction():
        doc_id = await conn.fetchval(
            "INSERT INTO documents (filename, status, n_pages, n_chunks, parse_ms, chunk_ms) "
            "VALUES ($1,'pending',$2,$3,$4,$5) RETURNING id",
            filename, len(pages), len(chunks), parse_took["ms"], chunk_took["ms"],
        )
        await conn.executemany(
            "INSERT INTO chunks (document_id, chunk_idx, page_num, content) "
            "VALUES ($1,$2,$3,$4)",
            [(doc_id, i, pg, txt) for i, (pg, txt) in enumerate(chunks)],
        )
    obs.event(_log, logging.INFO, "document accepted", document_id=str(doc_id),
              filename=filename, pages=len(pages), chunks=len(chunks),
              parse_ms=parse_took["ms"], chunk_ms=chunk_took["ms"])
    return str(doc_id)


async def reconcile_interrupted() -> int:
    """Ingestion runs in an in-process background task, so a restart abandons
    anything mid-flight: the row stays 'processing' and nothing can ever move
    it, leaving a progress bar that never finishes and no way out.

    Runs at startup and hands those rows to the existing resume path rather
    than auto-restarting them, because a crash loop would otherwise re-embed
    the same document on every boot."""
    p = await pool()
    async with p.acquire() as conn:
        rows = await conn.fetch(
            """UPDATE documents SET status='failed', error_kind='interrupted',
                      error='Indexing stopped when the server restarted. '
                            'Resume to continue; finished passages are kept.'
               WHERE status IN ('processing','pending')
               RETURNING id, filename, n_embedded, n_chunks"""
        )
    for r in rows:
        obs.event(_log, logging.WARNING, "recovered interrupted ingestion",
                  document_id=str(r["id"]), filename=r["filename"],
                  embedded=r["n_embedded"], of=r["n_chunks"])
    return len(rows)


async def embed_pending(doc_id: str):
    """Embed every chunk of a document that has no embedding yet. Safe to call
    repeatedly; each call picks up exactly where the last one stopped."""
    p = await pool()
    async with p.acquire() as conn:
        claimed = await conn.fetchval(
            "UPDATE documents SET status='processing', error=NULL, error_kind=NULL "
            "WHERE id=$1 AND status='pending' RETURNING id", doc_id
        )
    if claimed is None:
        return
    usage: dict = {}
    spent = 0.0  # accumulated across batches; usage is drained each round
    started = time.monotonic()
    try:
        while True:
            async with p.acquire() as conn:
                rows = await conn.fetch(
                    "SELECT id, content FROM chunks "
                    "WHERE document_id=$1 AND embedding IS NULL "
                    "ORDER BY chunk_idx LIMIT $2",
                    doc_id, EMBED_BATCH,
                )
            if not rows:
                break

            with obs.span("embed_batch", chunks=len(rows)) as batch_took:
                vectors = await gemini.embed(
                    [r["content"] for r in rows], gemini.DOCUMENT, usage
                )
            obs.INGEST_SECONDS.labels(stage="embed").observe(batch_took["ms"] / 1000)
            batch_tokens = usage.pop("embed_tokens_est", 0)
            spent += obs.estimate_cost(embed=batch_tokens)

            async with p.acquire() as conn, conn.transaction():
                await conn.executemany(
                    "UPDATE chunks SET embedding=$2 WHERE id=$1",
                    [(r["id"], v) for r, v in zip(rows, vectors)],
                )
                await conn.execute(
                    "UPDATE documents SET n_embedded = ("
                    "  SELECT count(*) FROM chunks "
                    "  WHERE document_id=$1 AND embedding IS NOT NULL), "
                    "  embed_tokens_est = embed_tokens_est + $2, "
                    "  indexed_ms = indexed_ms + $3 "
                    "WHERE id=$1",
                    doc_id,
                    batch_tokens,
                    int((time.monotonic() - started) * 1000),
                )
                started = time.monotonic()

        async with p.acquire() as conn:
            await conn.execute(
                "UPDATE documents SET status='ready', error=NULL, error_kind=NULL, "
                "embed_retries=$2, throttle_ms=$3, "
                "est_cost_usd = est_cost_usd + $4 WHERE id=$1",
                doc_id, usage.get("retries", 0), usage.get("throttle_ms", 0), spent,
            )
        obs.event(_log, logging.INFO, "document indexed", document_id=doc_id,
                  retries=usage.get("retries", 0),
                  throttle_ms=usage.get("throttle_ms", 0))

    except Exception as e:
        kind = obs.classify(e)
        obs.event(_log, logging.ERROR, "ingestion stopped", document_id=doc_id,
                  error_kind=kind, error=str(e)[:300],
                  retries=usage.get("retries", 0))
        async with p.acquire() as conn:
            await conn.execute(
                "UPDATE documents SET status='failed', error=$2, error_kind=$3 WHERE id=$1",
                doc_id, str(e)[:2000], kind,
            )


def _self_check():
    # distinct words so overlap is actually observable in the decoded text
    long_page = " ".join(f"w{i}" for i in range(2000))
    cs = chunk_pages([long_page, "", "beta gamma"])
    assert cs, "produced no chunks"
    assert {pg for pg, _ in cs} == {1, 3}, "empty page 2 should be skipped"
    assert sum(1 for pg, _ in cs if pg == 1) > 1, "long page should split"
    assert all(len(_enc.encode(t)) <= CHUNK_TOKENS for _, t in cs), "chunk over budget"

    # the tail of one chunk must reappear inside the next one, so a sentence
    # straddling a chunk boundary survives intact in at least one chunk
    p1 = [t for pg, t in cs if pg == 1]
    tail = p1[0].split()[-5:]
    assert set(tail) <= set(p1[1].split()), f"overlap lost: {tail} not in next chunk"

    # no words dropped between chunks (the failure overlap is meant to prevent)
    seen = []
    for t in p1:
        for w in t.split():
            if not seen or seen[-1] != w:
                seen.append(w)
    assert "w1999" in seen and "w0" in seen, "lost content at the edges"
    print(f"ok  chunker: {len(cs)} chunks, pages {sorted({pg for pg, _ in cs})}, overlap intact")


if __name__ == "__main__":
    _self_check()

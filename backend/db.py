import asyncio
import asyncpg
from pgvector.asyncpg import register_vector
from pathlib import Path

from .config import DATABASE_URL

_pool: asyncpg.Pool | None = None
_pool_lock = asyncio.Lock()


async def _init(conn):
    await register_vector(conn)


async def pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        async with _pool_lock:
            if _pool is None:
                # A fresh database has no vector type yet. Bootstrap without
                # codecs, then register them on the application's connections.
                conn = await asyncpg.connect(DATABASE_URL)
                try:
                    await conn.execute((Path(__file__).parent / "schema.sql").read_text())
                finally:
                    await conn.close()
                _pool = await asyncpg.create_pool(
                    DATABASE_URL, init=_init, min_size=1, max_size=10
                )
    return _pool


async def close():
    global _pool
    if _pool:
        await _pool.close()
        _pool = None

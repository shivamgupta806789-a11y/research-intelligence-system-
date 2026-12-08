from contextlib import asynccontextmanager
import logging
import time
from typing import AsyncIterator

from pgvector.psycopg import register_vector_async
from psycopg import AsyncConnection
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from app.config import Settings

logger = logging.getLogger("document_copilot.db")


async def _configure_connection(conn: AsyncConnection) -> None:
    await register_vector_async(conn)


class DatabaseManager:
    """Manages the async PostgreSQL connection pool and pgvector registration."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._pool: AsyncConnectionPool | None = None

    @property
    def is_initialized(self) -> bool:
        return self._pool is not None

    async def open(self) -> None:
        dsn = self._settings.require_database_url()
        self._pool = AsyncConnectionPool(
            conninfo=dsn,
            min_size=self._settings.db_pool_min_size,
            max_size=self._settings.db_pool_max_size,
            open=False,
            configure=_configure_connection,
            check=AsyncConnectionPool.check_connection,
            max_idle=300.0,
            kwargs={
                "connect_timeout": self._settings.db_connect_timeout_seconds,
                "row_factory": dict_row,
            },
        )
        await self._pool.open(wait=True, timeout=self._settings.db_connect_timeout_seconds)
        logger.info("PostgreSQL connection pool opened")

    async def close(self) -> None:
        if self._pool is not None:
            await self._pool.close()
            self._pool = None
            logger.info("PostgreSQL connection pool closed")

    @asynccontextmanager
    async def connection(self) -> AsyncIterator[AsyncConnection]:
        if self._pool is None:
            raise RuntimeError("Database connection pool is not initialized.")
        async with self._pool.connection() as conn:
            yield conn

    async def check_health(self) -> dict[str, object]:
        """Verify PostgreSQL connectivity and pgvector extension availability."""
        if self._pool is None:
            return {
                "database": "unconfigured",
                "pgvector": False,
                "latency_ms": None,
            }

        started = time.perf_counter()
        try:
            async with self.connection() as conn:
                async with conn.cursor() as cur:
                    await cur.execute(
                        "SELECT 1 AS ok, EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS has_vector"
                    )
                    row = await cur.fetchone()
            latency_ms = round((time.perf_counter() - started) * 1000, 2)
            has_vector = bool(row and row.get("has_vector"))
            return {
                "database": "ok",
                "pgvector": has_vector,
                "latency_ms": latency_ms,
            }
        except Exception as exc:
            logger.error("Database health check failed: %s", type(exc).__name__)
            return {
                "database": "error",
                "pgvector": False,
                "latency_ms": round((time.perf_counter() - started) * 1000, 2),
            }

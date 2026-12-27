"""Async SQLAlchemy engine and session factory."""

from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from uuid import uuid4

from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import NullPool

from shackles.config import settings


def _unique_prepared_statement_name() -> str:
    """Generate unique prepared statement names for transaction poolers."""
    return f"__asyncpg_{uuid4()}__"


def is_transaction_pooler_url(url: str) -> bool:
    """Return True when the URL targets a transaction-mode pooler (e.g. Supavisor :6543)."""
    parts = urlsplit(url)
    try:
        if parts.port == 6543:
            return True
    except ValueError:
        pass
    for key, value in parse_qsl(parts.query, keep_blank_values=True):
        if key.lower() == "pgbouncer" and value.lower() in ("true", "1", "yes"):
            return True
    return False


def build_asyncpg_connect_args(url: str) -> dict[str, Any]:
    """Return asyncpg/SQLAlchemy connect_args tailored to the target PostgreSQL endpoint."""
    if is_transaction_pooler_url(url):
        # Transaction-mode poolers (Supavisor/PgBouncer :6543) multiplex backend
        # connections across transactions, so prepared statement caches must be disabled.
        return {
            "statement_cache_size": 0,
            "prepared_statement_cache_size": 0,
            "prepared_statement_name_func": _unique_prepared_statement_name,
        }
    return {}


def normalize_database_url(url: str) -> str:
    """Normalize PostgreSQL URLs (including Supabase) for SQLAlchemy + asyncpg.

    - Converts ``postgres://`` or ``postgresql://`` to ``postgresql+asyncpg://``.
    - Converts libpq ``sslmode=`` query param to asyncpg's ``ssl=``.
    - Strips ``channel_binding`` and ``pgbouncer`` (unsupported by asyncpg).
    """
    parts = urlsplit(url)
    scheme = parts.scheme
    if scheme in ("postgres", "postgresql"):
        scheme = "postgresql+asyncpg"

    query_items = parse_qsl(parts.query, keep_blank_values=True)
    normalized_query: list[tuple[str, str]] = []
    for key, value in query_items:
        lowered = key.lower()
        if lowered == "sslmode":
            normalized_query.append(("ssl", value))
        elif lowered in ("channel_binding", "pgbouncer"):
            continue
        else:
            normalized_query.append((key, value))

    return urlunsplit(
        (scheme, parts.netloc, parts.path, urlencode(normalized_query), parts.fragment)
    )


def create_engine(url: str | None = None, *, use_null_pool: bool = False) -> AsyncEngine:
    """Create a configured async engine suitable for local Postgres and Supabase."""
    raw_url = url or settings.database_url
    kwargs: dict[str, Any] = {
        "echo": settings.database_echo,
        "connect_args": build_asyncpg_connect_args(raw_url),
    }
    if use_null_pool:
        kwargs["poolclass"] = NullPool
    else:
        kwargs.update(
            {
                "pool_size": 5,
                "max_overflow": 10,
                "pool_pre_ping": True,
                "pool_recycle": 300,
            }
        )
    return create_async_engine(normalize_database_url(raw_url), **kwargs)


engine: AsyncEngine = create_engine()


SessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)

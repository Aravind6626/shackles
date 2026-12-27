"""Unit tests for Supabase/PostgreSQL URL normalization and engine connect_args."""

from shackles.config import Settings
from shackles.db.engine import (
    build_asyncpg_connect_args,
    is_transaction_pooler_url,
    normalize_database_url,
)


def test_normalize_database_url_converts_scheme_and_sslmode() -> None:
    raw = "postgres://user:p%40ss@db.example.com:5432/postgres?sslmode=require&channel_binding=require"
    assert (
        normalize_database_url(raw)
        == "postgresql+asyncpg://user:p%40ss@db.example.com:5432/postgres?ssl=require"
    )


def test_normalize_database_url_strips_pgbouncer_param() -> None:
    raw = (
        "postgresql://postgres.ref:secret@aws-0-ap-south-1.pooler.supabase.com:6543"
        "/postgres?sslmode=require&pgbouncer=true"
    )
    assert (
        normalize_database_url(raw)
        == "postgresql+asyncpg://postgres.ref:secret@aws-0-ap-south-1.pooler.supabase.com:6543"
        "/postgres?ssl=require"
    )


def test_is_transaction_pooler_url_detection() -> None:
    assert is_transaction_pooler_url(
        "postgresql+asyncpg://postgres.ref:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?ssl=require"
    )
    assert is_transaction_pooler_url(
        "postgresql://user:pw@host:5432/postgres?pgbouncer=true"
    )
    assert not is_transaction_pooler_url(
        "postgresql+asyncpg://postgres.ref:pw@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?ssl=require"
    )
    assert not is_transaction_pooler_url(
        "postgresql+asyncpg://shackles:shackles_dev@localhost:5432/shackles"
    )


def test_build_asyncpg_connect_args_for_transaction_pooler() -> None:
    pooler_args = build_asyncpg_connect_args(
        "postgresql+asyncpg://postgres.ref:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?ssl=require"
    )
    assert pooler_args["statement_cache_size"] == 0
    assert pooler_args["prepared_statement_cache_size"] == 0
    name_fn = pooler_args["prepared_statement_name_func"]
    assert callable(name_fn)
    first = name_fn()
    second = name_fn()
    assert first.startswith("__asyncpg_")
    assert first != second


def test_build_asyncpg_connect_args_empty_for_session_and_local() -> None:
    assert (
        build_asyncpg_connect_args(
            "postgresql+asyncpg://postgres.ref:pw@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?ssl=require"
        )
        == {}
    )
    assert (
        build_asyncpg_connect_args(
            "postgresql+asyncpg://shackles:shackles_dev@localhost:5432/shackles"
        )
        == {}
    )


def test_settings_effective_direct_database_url() -> None:
    s_default = Settings(
        _env_file=None,
        database_url="postgresql+asyncpg://u:p@pooler:6543/postgres?ssl=require",
        direct_database_url=None,
    )
    assert s_default.effective_direct_database_url == s_default.database_url

    s_split = Settings(
        _env_file=None,
        database_url="postgresql+asyncpg://u:p@pooler:6543/postgres?ssl=require",
        direct_database_url="postgresql+asyncpg://u:p@pooler:5432/postgres?ssl=require",
    )
    assert (
        s_split.effective_direct_database_url
        == "postgresql+asyncpg://u:p@pooler:5432/postgres?ssl=require"
    )

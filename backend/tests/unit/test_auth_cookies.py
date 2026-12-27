"""Unit tests for HttpOnly auth cookie attributes."""

from fastapi import Response

from shackles.config import settings
from shackles.services.tokens import (
    ACCESS_COOKIE_NAME,
    REFRESH_COOKIE_NAME,
    clear_auth_cookies,
    set_auth_cookies,
)


def test_set_and_clear_auth_cookies_cross_site_partitioned(monkeypatch) -> None:
    monkeypatch.setattr(settings, "cookie_samesite", "none")
    monkeypatch.setattr(settings, "cookie_secure", True)
    monkeypatch.setattr(settings, "cookie_domain", None)

    resp = Response()
    set_auth_cookies(resp, "access-tok", "refresh-tok")
    headers = resp.headers.getlist("set-cookie")
    assert len(headers) == 2

    access_header = next(h for h in headers if h.startswith(f"{ACCESS_COOKIE_NAME}="))
    refresh_header = next(h for h in headers if h.startswith(f"{REFRESH_COOKIE_NAME}="))
    for hdr in (access_header, refresh_header):
        lower = hdr.lower()
        assert "httponly" in lower
        assert "secure" in lower
        assert "samesite=none" in lower
        assert "partitioned" in lower
    assert "path=/api;" in access_header.lower()
    assert "path=/api/auth;" in refresh_header.lower()

    clear_resp = Response()
    clear_auth_cookies(clear_resp)
    clear_headers = clear_resp.headers.getlist("set-cookie")
    assert len(clear_headers) == 2
    for hdr in clear_headers:
        lower = hdr.lower()
        assert "max-age=0" in lower
        assert "partitioned" in lower
        assert "samesite=none" in lower
        assert "secure" in lower


def test_set_auth_cookies_same_site_lax_not_partitioned(monkeypatch) -> None:
    monkeypatch.setattr(settings, "cookie_samesite", "lax")
    monkeypatch.setattr(settings, "cookie_secure", False)
    monkeypatch.setattr(settings, "cookie_domain", None)

    resp = Response()
    set_auth_cookies(resp, "access-tok", "refresh-tok")
    headers = resp.headers.getlist("set-cookie")
    assert len(headers) == 2
    for hdr in headers:
        lower = hdr.lower()
        assert "httponly" in lower
        assert "samesite=lax" in lower
        assert "partitioned" not in lower

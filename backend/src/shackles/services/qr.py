"""QR token generation, HMAC-signed payload encoding, and image rendering."""

import base64
import hashlib
import hmac
import json
import secrets
from io import BytesIO
from typing import Any

import qrcode
from qrcode.constants import ERROR_CORRECT_H

from shackles.config import settings


# ============================================================
# Token generation & HMAC signing
# ============================================================

def generate_qr_token() -> str:
    """Generate a cryptographically random QR token (64 hex chars / 32 bytes)."""
    return secrets.token_hex(32)


def _get_qr_signing_key() -> bytes:
    """Derive a domain-separated HMAC key so QR signatures never reuse JWT key bytes."""
    return hmac.new(
        settings.secret_key.encode("utf-8"),
        b"shackles:qr-payload:v1",
        hashlib.sha256,
    ).digest()


def _sign_body(body_b64: str) -> str:
    sig = hmac.new(
        _get_qr_signing_key(),
        body_b64.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return base64.urlsafe_b64encode(sig).decode("ascii").rstrip("=")


# ============================================================
# Payload encoding / decoding
# ============================================================

def encode_qr_payload(
    qr_token: str,
    shackles_id: str | None,
    year: int,
) -> str:
    """Encode a signed USER QR payload as `<base64url(json)>.<base64url(hmac-sha256)>`."""
    payload = {
        "v": 1,
        "type": "USER",
        "uid": qr_token,
        "sid": shackles_id,
        "y": year,
    }
    raw = json.dumps(payload, separators=(",", ":"))
    body_b64 = base64.urlsafe_b64encode(raw.encode("utf-8")).decode("ascii").rstrip("=")
    sig = _sign_body(body_b64)
    return f"{body_b64}.{sig}"


def decode_qr_payload(data: str) -> dict[str, Any]:
    """Decode and verify a QR payload string back into a dict.

    Supports HMAC-signed `<body_b64>.<sig>` payloads (verifying the signature
    in constant time) and legacy unsigned `<body_b64>` payloads issued prior
    to signing so existing participant passes continue to work.

    Raises:
        ValueError: if the signature is invalid, payload is malformed, has an
            unsupported version, or is missing required fields.
    """
    if not data or not isinstance(data, str):
        raise ValueError("QR payload is empty.")

    stripped = data.strip()
    if not stripped:
        raise ValueError("QR payload is empty.")

    if "." in stripped:
        parts = stripped.split(".")
        if len(parts) != 2 or not parts[0] or not parts[1]:
            raise ValueError("Invalid or malformed signed QR code.")
        body_b64, provided_sig = parts
        expected_sig = _sign_body(body_b64)
        if not hmac.compare_digest(provided_sig.encode("utf-8"), expected_sig.encode("utf-8")):
            raise ValueError("QR signature verification failed.")
    else:
        body_b64 = stripped

    padding = (4 - len(body_b64) % 4) % 4
    padded = body_b64 + ("=" * padding)

    try:
        raw = base64.urlsafe_b64decode(padded.encode("ascii"))
        payload = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("Invalid QR code.") from exc

    if not isinstance(payload, dict):
        raise ValueError("Invalid QR payload structure.")

    version = payload.get("v")
    if version != 1:
        raise ValueError(f"Unsupported QR version: {version}")

    qr_type = payload.get("type")
    if qr_type not in ("USER", "TEAM"):
        raise ValueError(f"Unknown QR type: {qr_type}")

    if qr_type == "USER":
        if not isinstance(payload.get("uid"), str) or not payload["uid"].strip():
            raise ValueError("USER QR missing 'uid'.")
        payload["uid"] = payload["uid"].strip()
    elif qr_type == "TEAM":
        if not payload.get("tid") or not payload.get("eid"):
            raise ValueError("TEAM QR missing 'tid' or 'eid'.")

    if not isinstance(payload.get("y"), int) or isinstance(payload.get("y"), bool):
        raise ValueError("QR payload missing valid year.")

    return payload


# ============================================================
# Image generation
# ============================================================

def generate_qr_image(
    payload: str,
    *,
    box_size: int = 10,
    border: int = 2,
) -> bytes:
    """Render a QR payload to a PNG image."""
    qr = qrcode.QRCode(
        version=None,
        error_correction=ERROR_CORRECT_H,
        box_size=box_size,
        border=border,
    )
    qr.add_data(payload)
    qr.make(fit=True)

    img = qr.make_image(fill_color="black", back_color="white")
    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()

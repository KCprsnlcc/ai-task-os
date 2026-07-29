"""JWT re-verification via Supabase JWKS (defense in depth).

Architecture
------------
The edge function (Supabase Edge / API gateway) verifies the caller's JWT before
forwarding a request to this Python service. As defense in depth, we re-verify
the JWT here using Supabase's published JWKS. The JWKS document is fetched via
an injectable fetcher (default: HTTP GET) and cached in-memory for 10 minutes
per JWKS URL to avoid a network round-trip on every request.

Public surface
~~~~~~~~~~~~~~
- ``verify_jwt(token, settings) -> userId`` — re-verify a JWT, returning ``sub``.
- ``require_user(headers, settings) -> userId`` — FastAPI dependency that reads
  the ``x-tusk-jwt`` header, verifies it, and asserts ``sub`` matches the
  ``x-tusk-user-id`` header. When ``agent_trust_edge`` is True (private network),
  verification is skipped and ``x-tusk-user-id`` is trusted directly.
"""

from __future__ import annotations

import time
from typing import Any, Protocol

import jwt
from jwt.algorithms import RSAAlgorithm

from agent.config import Settings

# JWKS cache TTL in seconds (10 minutes).
_JWKS_CACHE_TTL_SECONDS = 600


class _HeaderLike(Protocol):
    """Minimal header interface (works with Starlette ``Headers`` and stubs)."""

    def get(self, name: str, default: str | None = None) -> str | None: ...


# --- JWKS fetching & caching ---


def _fetch_jwks(jwks_url: str) -> dict[str, Any]:
    """Fetch the JWKS document from ``jwks_url`` over HTTP.

    Indirected so tests can patch ``agent.auth._fetch_jwks`` to avoid network
    access and to feed in a generated RSA key pair.
    """
    import httpx

    resp = httpx.get(jwks_url, timeout=10.0)
    resp.raise_for_status()
    data: dict[str, Any] = resp.json()
    return data


# In-memory JWKS cache: jwks_url -> (expires_at, document).
_jwks_cache: dict[str, tuple[float, dict[str, Any]]] = {}


def _get_jwks(jwks_url: str) -> dict[str, Any]:
    """Return the cached JWKS for ``jwks_url``, fetching when stale."""
    now = time.monotonic()
    cached = _jwks_cache.get(jwks_url)
    if cached is not None and cached[0] > now:
        return cached[1]
    doc = _fetch_jwks(jwks_url)
    _jwks_cache[jwks_url] = (now + _JWKS_CACHE_TTL_SECONDS, doc)
    return doc


def _resolve_signing_key(token: str, jwks_doc: dict[str, Any]) -> Any:
    """Resolve the public key that signed ``token`` from ``jwks_doc``.

    Matches the token's ``kid`` header to a JWK in the JWKS document and
    constructs an RSA public key suitable for ``jwt.decode``.
    """
    unverified_header = jwt.get_unverified_header(token)
    kid = unverified_header.get("kid")
    keys = jwks_doc.get("keys", [])
    matching = next((k for k in keys if k.get("kid") == kid), None)
    if matching is None:
        raise jwt.InvalidTokenError(f"no JWK matching kid={kid!r}")
    return RSAAlgorithm.from_jwk(matching)


def verify_jwt(token: str, settings: Settings) -> str:
    """Re-verify ``token`` via Supabase JWKS and return the ``sub`` claim.

    Raises ``jwt.InvalidTokenError`` (or a subclass) for missing/malformed
    tokens, bad signatures, wrong issuer, or expired tokens.
    """
    if not token:
        raise jwt.InvalidTokenError("missing JWT")

    jwks_doc = _get_jwks(settings.jwks_url)
    signing_key = _resolve_signing_key(token, jwks_doc)

    decoded: dict[str, Any] = jwt.decode(
        token,
        signing_key,
        algorithms=["RS256"],
        issuer=settings.supabase_jwt_issuer or None,
        options={"verify_aud": False},
    )

    sub = decoded.get("sub")
    if not isinstance(sub, str) or not sub:
        raise jwt.InvalidTokenError("JWT missing 'sub' claim")
    return sub


def require_user(headers: _HeaderLike, settings: Settings) -> str:
    """FastAPI dependency: return the authenticated user id.

    Reads ``x-tusk-jwt`` and ``x-tusk-user-id`` headers. When
    ``settings.agent_trust_edge`` is True, the JWT is not re-verified and the
    ``x-tusk-user-id`` header value is trusted directly (assumes a private
    network where the edge function is the sole caller). Otherwise the JWT is
    re-verified and its ``sub`` must equal ``x-tusk-user-id`` (defense in depth).
    """
    user_id = headers.get("x-tusk-user-id")

    if settings.agent_trust_edge:
        if not user_id:
            raise ValueError("missing x-tusk-user-id header")
        return user_id

    token = headers.get("x-tusk-jwt")
    if not token:
        raise ValueError("missing x-tusk-jwt header")

    sub = verify_jwt(token, settings)

    if user_id is None or sub != user_id:
        raise ValueError("JWT subject does not match x-tusk-user-id header")
    return sub

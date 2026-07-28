"""Tests for JWT re-verification (auth module).

Covers the defense-in-depth re-verification path: the edge function verifies the
JWT first, then the Python service re-verifies it via Supabase JWKS. We test the
rejection paths with the brief's fixtures and exercise the happy path using a
generated RSA key pair plus a stubbed JWKS endpoint.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from unittest.mock import patch

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

import agent.auth as auth_module
from agent.auth import require_user, verify_jwt
from agent.config import Settings


@pytest.fixture(autouse=True)
def _clear_jwks_cache() -> None:
    """Reset the in-memory JWKS cache before each test."""
    auth_module._jwks_cache.clear()


def _settings(issuer: str = "https://x.supabase.co/auth/v1") -> Settings:
    return Settings(supabase_jwt_issuer=issuer)


def test_verify_jwt_rejects_missing_token() -> None:
    with pytest.raises(Exception):  # noqa: B017
        verify_jwt("", _settings())


def test_verify_jwt_rejects_malformed_token() -> None:
    with pytest.raises(Exception):  # noqa: B017
        verify_jwt("not-a-jwt", _settings())


# --- RSA key pair fixture for full JWKS verification ---


@pytest.fixture()
def rsa_keypair() -> tuple[bytes, bytes, str]:
    """Return (private_pem, public_pem, kid) for a freshly generated RSA key."""
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    public_key = private_key.public_key()
    public_pem = public_key.public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    return private_pem, public_pem, "test-kid-1"


def _jwks(public_pem: bytes, kid: str) -> dict[str, Any]:
    """Build a JWKS document from a PEM-encoded RSA public key."""
    from cryptography.hazmat.primitives.asymmetric import rsa as rsa_mod
    from cryptography.hazmat.primitives.serialization import load_pem_public_key

    pub = load_pem_public_key(public_pem)
    assert isinstance(pub, rsa_mod.RSAPublicKey)
    numbers = pub.public_numbers()

    def _b64u(num: int) -> str:
        import base64

        length = (num.bit_length() + 7) // 8
        return base64.urlsafe_b64encode(num.to_bytes(length, "big")).rstrip(b"=").decode()

    return {
        "keys": [
            {
                "kty": "RSA",
                "use": "sig",
                "alg": "RS256",
                "kid": kid,
                "n": _b64u(numbers.n),
                "e": _b64u(numbers.e),
            }
        ]
    }


def _make_jwt(
    private_pem: bytes,
    kid: str,
    sub: str,
    issuer: str,
    audience: str | None = None,
    expires_in: int = 300,
) -> str:
    now = datetime.now(tz=UTC)
    payload: dict[str, Any] = {
        "sub": sub,
        "iss": issuer,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=expires_in)).timestamp()),
        "role": "authenticated",
    }
    if audience is not None:
        payload["aud"] = audience
    return jwt.encode(payload, private_pem, algorithm="RS256", headers={"kid": kid})


def test_verify_jwt_validates_real_token_via_jwks(rsa_keypair: tuple[bytes, bytes, str]) -> None:
    private_pem, public_pem, kid = rsa_keypair
    issuer = "https://x.supabase.co/auth/v1"
    token = _make_jwt(private_pem, kid, sub="user-123", issuer=issuer)
    jwks_doc = _jwks(public_pem, kid)

    settings = _settings(issuer)

    # Patch the JWKS client fetcher so no network call is made.
    with patch("agent.auth._fetch_jwks", return_value=jwks_doc):
        user_id = verify_jwt(token, settings)

    assert user_id == "user-123"


def test_verify_jwt_rejects_wrong_issuer(rsa_keypair: tuple[bytes, bytes, str]) -> None:
    private_pem, public_pem, kid = rsa_keypair
    token = _make_jwt(private_pem, kid, sub="user-123", issuer="https://evil.example/auth/v1")
    jwks_doc = _jwks(public_pem, kid)

    settings = _settings(issuer="https://x.supabase.co/auth/v1")

    with (
        patch("agent.auth._fetch_jwks", return_value=jwks_doc),
        pytest.raises(jwt.InvalidTokenError),
    ):
        verify_jwt(token, settings)


def test_verify_jwt_rejects_expired_token(rsa_keypair: tuple[bytes, bytes, str]) -> None:
    private_pem, public_pem, kid = rsa_keypair
    issuer = "https://x.supabase.co/auth/v1"
    token = _make_jwt(private_pem, kid, sub="user-123", issuer=issuer, expires_in=-10)
    jwks_doc = _jwks(public_pem, kid)

    settings = _settings(issuer)

    with (
        patch("agent.auth._fetch_jwks", return_value=jwks_doc),
        pytest.raises(jwt.ExpiredSignatureError),
    ):
        verify_jwt(token, settings)


# --- require_user dependency ---


class _StubHeaders:
    def __init__(self, items: dict[str, str]) -> None:
        self._items = {k.lower(): v for k, v in items.items()}

    def get(self, name: str, default: str | None = None) -> str | None:
        return self._items.get(name.lower(), default)


def test_require_user_trust_edge_skips_verification() -> None:
    settings = Settings(
        supabase_jwt_issuer="https://x.supabase.co/auth/v1",
        agent_trust_edge=True,
    )
    headers = _StubHeaders({"x-tusk-user-id": "user-456"})
    assert require_user(headers, settings) == "user-456"


def test_require_user_rejects_missing_jwt_header() -> None:
    settings = _settings()
    headers = _StubHeaders({"x-tusk-user-id": "user-456"})
    with pytest.raises(ValueError):
        require_user(headers, settings)


def test_require_user_rejects_sub_mismatch(rsa_keypair: tuple[bytes, bytes, str]) -> None:
    private_pem, public_pem, kid = rsa_keypair
    issuer = "https://x.supabase.co/auth/v1"
    token = _make_jwt(private_pem, kid, sub="user-123", issuer=issuer)
    jwks_doc = _jwks(public_pem, kid)

    settings = _settings(issuer)
    headers = _StubHeaders({"x-tusk-jwt": token, "x-tusk-user-id": "user-999"})

    with (
        patch("agent.auth._fetch_jwks", return_value=jwks_doc),
        pytest.raises(ValueError),
    ):
        require_user(headers, settings)


def test_require_user_succeeds_when_sub_matches(rsa_keypair: tuple[bytes, bytes, str]) -> None:
    private_pem, public_pem, kid = rsa_keypair
    issuer = "https://x.supabase.co/auth/v1"
    token = _make_jwt(private_pem, kid, sub="user-123", issuer=issuer)
    jwks_doc = _jwks(public_pem, kid)

    settings = _settings(issuer)
    headers = _StubHeaders({"x-tusk-jwt": token, "x-tusk-user-id": "user-123"})

    with patch("agent.auth._fetch_jwks", return_value=jwks_doc):
        assert require_user(headers, settings) == "user-123"

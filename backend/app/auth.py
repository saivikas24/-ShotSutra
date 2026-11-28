"""Verify inference access tokens before reading upload bodies."""
import asyncio
import json
import os
from time import monotonic
from urllib.parse import urlsplit
from uuid import UUID

import httpx
import jwt
from fastapi import HTTPException, Request
from starlette.datastructures import Headers
from starlette.responses import JSONResponse

from backend.app.request_policy import UPLOAD_ROUTES

PROTECTED = UPLOAD_ROUTES | {"/api/health", "/api/v4/health"}


class VerificationUnavailable(Exception):
    pass


class Verifier:
    def __init__(self, project_url):
        self.issuer = None
        if project_url:
            url = urlsplit(project_url)
            if (url.scheme != "https" or not url.hostname or url.username or url.password
                    or url.query or url.fragment or url.path not in ("", "/")):
                raise ValueError("Invalid SUPABASE_URL")
            self.issuer = project_url.rstrip("/") + "/auth/v1"
        self.keys = {}
        self.expires = self.next_refresh = 0
        self.lock = asyncio.Lock()

    async def fetch_keys(self):
        async with httpx.AsyncClient(timeout=3, follow_redirects=False) as client:
            response = await client.get(self.issuer + "/.well-known/jwks.json")
            response.raise_for_status()
            keys = response.json()["keys"]
            if not isinstance(keys, list) or len(keys) > 32:
                raise ValueError("Invalid key set")
            result = {}
            for key in keys:
                if (key.get("kty") == "EC" and key.get("crv") == "P-256"
                        and key.get("alg", "ES256") == "ES256" and key.get("use", "sig") == "sig"
                        and "verify" in key.get("key_ops", ["verify"])):
                    result[key["kid"]] = jwt.PyJWK.from_dict(key, algorithm="ES256").key
            return result

    async def verify(self, token):
        header = jwt.get_unverified_header(token)
        kid = header.get("kid")
        if header.get("alg") != "ES256" or not isinstance(kid, str) or not 0 < len(kid) <= 256:
            raise jwt.InvalidTokenError()
        if not self.issuer:
            raise VerificationUnavailable()
        async with self.lock:
            now = monotonic()
            if (kid not in self.keys or now >= self.expires) and now >= self.next_refresh:
                self.next_refresh = now + 10
                try:
                    self.keys = await asyncio.wait_for(self.fetch_keys(), timeout=4)
                except (TimeoutError, httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError, jwt.PyJWTError):
                    raise VerificationUnavailable() from None
                self.expires = now + 60
            if now >= self.expires:
                raise VerificationUnavailable()
            key = self.keys.get(kid)
        if key is None:
            raise jwt.InvalidTokenError()
        claims = jwt.decode(token, key, algorithms=["ES256"], audience="authenticated", issuer=self.issuer,
                            options={"require": ["exp", "iat", "sub", "iss", "aud"]})
        if claims.get("role") != "authenticated":
            raise jwt.InvalidTokenError()
        return UUID(claims["sub"])


verifier = Verifier(os.environ.get("SUPABASE_URL"))


def verified_user(request: Request) -> UUID:
    user = getattr(request.state, "inference_user", None)
    if not isinstance(user, UUID):
        raise HTTPException(401, "Sign in to use the Analyzer.", headers={"WWW-Authenticate": "Bearer"})
    return user


class InferenceAuth:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["path"].rstrip("/") in PROTECTED and scope["method"] != "OPTIONS":
            try:
                values = Headers(scope=scope).getlist("authorization")
                parts = values[0].split() if len(values) == 1 and len(values[0]) <= 8192 else []
                if len(parts) != 2 or parts[0].lower() != "bearer":
                    raise jwt.InvalidTokenError()
                scope.setdefault("state", {})["inference_user"] = await verifier.verify(parts[1])
            except (jwt.InvalidTokenError, ValueError, TypeError, OverflowError, RecursionError):
                return await JSONResponse({"detail": "Sign in to use the Analyzer."}, 401, headers={
                    "WWW-Authenticate": "Bearer", "Cache-Control": "no-store"})(scope, receive, send)
            except VerificationUnavailable:
                return await JSONResponse({"detail": "Authentication service unavailable."}, 503,
                                          headers={"Cache-Control": "no-store"})(scope, receive, send)
        await self.app(scope, receive, send)

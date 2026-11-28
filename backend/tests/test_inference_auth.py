import asyncio
from uuid import UUID
from unittest.mock import AsyncMock

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from backend.app import auth, main
from backend.tests.auth_credentials import USER, token


@pytest.mark.parametrize("claims", [{"iss":"wrong"}, {"aud":"wrong"}, {"exp":1}, {"iat":9999999999},
                                    {"nbf":9999999999}, {"sub":"invalid"}, {"role":"anon"}])
def test_claims(signed_project, claims):
    with pytest.raises((jwt.InvalidTokenError, ValueError)):
        asyncio.run(signed_project.verify(token(**claims)))


def test_keys(signed_project, monkeypatch):
    async def check():
        assert await signed_project.verify(token()) == UUID(USER)
        for value in [token(key=ec.generate_private_key(ec.SECP256R1())), token(kid="unknown"), "invalid"]:
            with pytest.raises(jwt.InvalidTokenError):
                await signed_project.verify(value)
        signed_project.expires = signed_project.next_refresh = 0
        monkeypatch.setattr(signed_project, "fetch_keys", AsyncMock(return_value={}))
        with pytest.raises(jwt.InvalidTokenError):
            await signed_project.verify(token())
    asyncio.run(check())


def test_route_boundary(signed_project, monkeypatch):
    async def check():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://test") as client:
            for route in auth.PROTECTED:
                method = "GET" if route.endswith("health") else "POST"
                assert (await client.request(method, route)).status_code == 401
            assert (await client.get("/api/classes")).status_code == 200
            monkeypatch.setattr(signed_project, "fetch_keys", AsyncMock(side_effect=httpx.ConnectError("offline")))
            assert (await client.get("/api/v4/health", headers={"Authorization":"Bearer " + token()})).status_code == 503
    asyncio.run(check())

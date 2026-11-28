import httpx
import pytest

from backend.app import auth
from backend.tests.auth_credentials import ISSUER, PUBLIC


@pytest.fixture
def signed_project(monkeypatch):
    verifier = auth.Verifier(ISSUER.removesuffix("/auth/v1"))
    # Mock only the verifier's outbound transport, preserving inbound ASGI clients.
    original = httpx.AsyncClient
    def jwks_client(**kwargs):
        return original(**kwargs, transport=httpx.MockTransport(
            lambda request: httpx.Response(200, json={"keys": [PUBLIC]}) if str(request.url) ==
            ISSUER + "/.well-known/jwks.json" else httpx.Response(404)))
    from types import SimpleNamespace
    monkeypatch.setattr(auth, "httpx", SimpleNamespace(AsyncClient=jwks_client, HTTPError=httpx.HTTPError))
    monkeypatch.setattr(auth, "verifier", verifier)
    return verifier

"""Admission, rate, and streaming limits applied before multipart parsing."""

import asyncio
from dataclasses import dataclass
from math import ceil
import os
from time import monotonic
from urllib.parse import urlsplit

from starlette.datastructures import Headers, MutableHeaders
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse


UPLOAD_ROUTES = frozenset({"/api/predict", "/api/explain", "/api/v4/predict", "/api/v4/explain"})
MULTIPART_OVERHEAD_BYTES = 64 * 1024
LOCAL_ORIGINS = tuple(f"http://{host}:{port}" for host in ("localhost", "127.0.0.1") for port in (5173, 3000))


def _integer(name: str, default: int, minimum: int, maximum: int) -> int:
    raw = os.getenv(name, str(default))
    try:
        value = int(raw)
    except ValueError:
        value = minimum - 1
    if not minimum <= value <= maximum:
        raise ValueError(f"{name} must be an integer between {minimum} and {maximum}.")
    return value


def _origins(raw: str | None, production: bool) -> tuple[str, ...]:
    if raw is None:
        return () if production else LOCAL_ORIGINS
    origins = tuple(dict.fromkeys(value.strip() for value in raw.split(",") if value.strip()))
    for origin in origins:
        try:
            parts = urlsplit(origin)
            valid = (
                parts.scheme in ({"https"} if production else {"http", "https"})
                and parts.hostname and parts.username is None and not parts.path
                and origin == f"{parts.scheme}://{parts.netloc}"
                and "*" not in origin and not any(char.isspace() for char in origin)
                and (parts.port is None or parts.port > 0)
            )
        except ValueError:
            valid = False
        if not valid:
            raise ValueError("ALLOWED_ORIGINS must contain exact HTTP(S) origins, using HTTPS in production.")
    return origins


@dataclass(frozen=True)
class RequestPolicy:
    production: bool
    origins: tuple[str, ...]
    upload_timeout_seconds: int
    upload_requests_per_minute: int
    max_clients: int

    @classmethod
    def from_environment(cls):
        environment = os.getenv("SHOTSUTRA_ENV", "development").strip().lower()
        if environment not in {"development", "production"}:
            raise ValueError("SHOTSUTRA_ENV must be development or production.")
        production = environment == "production"
        return cls(
            production, _origins(os.getenv("ALLOWED_ORIGINS"), production),
            _integer("SHOTSUTRA_UPLOAD_TIMEOUT_SECONDS", 30, 1, 300),
            _integer("SHOTSUTRA_UPLOADS_PER_MINUTE", 12 if production else 120, 0, 6000),
            _integer("SHOTSUTRA_RATE_MAX_CLIENTS", 4096, 1, 65536),
        )


class UploadProtection:
    def __init__(self, app, *, policy: RequestPolicy, max_file_bytes, worker_busy):
        self.app = app
        self.policy = policy
        self.max_file_bytes = max_file_bytes
        self.worker_busy = worker_busy
        self.upload_active = False
        self.counts: dict[str, int] = {}
        self.window_end = 0.0

    def _retry_after(self, client: str) -> int:
        limit = self.policy.upload_requests_per_minute
        if not limit:
            return 0
        now = monotonic()
        if now >= self.window_end:
            self.counts.clear()
            self.window_end = now + 60
        count = self.counts.get(client, 0)
        if count >= limit or (not count and len(self.counts) >= self.policy.max_clients):
            return max(1, ceil(self.window_end - now))
        self.counts[client] = count + 1
        return 0

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith("/api/"):
            return await self.app(scope, receive, send)

        async def send_private(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["Cache-Control"] = "no-store"
            await send(message)

        if scope["method"] != "POST" or scope["path"].rstrip("/") not in UPLOAD_ROUTES:
            return await self.app(scope, receive, send_private)

        async def reject(code, detail, headers=None):
            await JSONResponse({"detail": detail}, status_code=code, headers=headers)(scope, receive, send_private)

        cap = self.max_file_bytes() + MULTIPART_OVERHEAD_BYTES
        headers = Headers(scope=scope)
        lengths = headers.getlist("content-length")
        if lengths:
            length = lengths[0]
            if len(lengths) != 1 or len(length) > 20 or not length.isascii() or not length.isdecimal():
                return await reject(400, "Invalid Content-Length.")
            if int(length) > cap:
                return await reject(413, "Upload body exceeds the size limit.")

        if self.upload_active or self.worker_busy():
            return await reject(503, "Video processing is busy. Please retry.")

        peer = scope.get("client")
        retry = self._retry_after(peer[0] if peer else "unknown")
        if retry:
            return await reject(429, "Too many video requests. Please retry later.", {"Retry-After": str(retry)})

        self.upload_active = True
        deadline = asyncio.get_running_loop().time() + self.policy.upload_timeout_seconds
        size = 0

        async def receive_bounded():
            nonlocal size
            if asyncio.get_running_loop().time() >= deadline:
                raise HTTPException(408, "Upload timed out.")
            try:
                async with asyncio.timeout_at(deadline):
                    message = await receive()
            except TimeoutError:
                raise HTTPException(408, "Upload timed out.") from None
            if message["type"] == "http.request":
                size += len(message.get("body", b""))
                if size > cap:
                    raise HTTPException(413, "Upload body exceeds the size limit.")
            return message

        try:
            await self.app(scope, receive_bounded, send_private)
        finally:
            self.upload_active = False

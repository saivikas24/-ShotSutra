import asyncio
from dataclasses import replace
from unittest.mock import Mock

import httpx
import pytest
from backend.tests.auth_credentials import headers as auth_headers

pytestmark = pytest.mark.usefixtures("signed_project")


from backend.app import main as api
from backend.app import request_policy as security
from backend.app.services import preprocessing_v4, video


@pytest.fixture
def protection(monkeypatch):
    monkeypatch.setattr(api, "active_model_version", "v3")
    monkeypatch.setattr(api, "inference_lock", asyncio.Lock())
    monkeypatch.setattr(api.inference_service, "predict", Mock())
    policy = security.RequestPolicy(False, (), 1, 0, 2)
    return security.UploadProtection(api.app, policy=policy, max_file_bytes=lambda: 4,
                                     worker_busy=api.inference_lock.locked)


def test_content_length_rejected_before_reading(protection):
    async def check():
        async def never_read():
            pytest.fail("body was read")

        messages = []

        async def send(message):
            messages.append(message)

        scope = {"type": "http", "path": "/api/predict", "method": "POST",
                 "headers": [(b"content-length", b"100000")]}
        await protection(scope, never_read, send)
        assert messages[0]["status"] == 413
        assert (b"cache-control", b"no-store") in messages[0]["headers"]

    asyncio.run(check())


def test_streaming_limit_timeout_and_first_admission_release(protection):
    async def check():
        received = asyncio.Event()

        async def slow_upload():
            received.set()
            await asyncio.sleep(10)
            yield b"unused"

        async def oversized_upload():
            yield b"--b\r\nContent-Disposition: form-data; name=\"video\"; filename=\"clip.avi\"\r\n\r\n"
            yield b"x" * (security.MULTIPART_OVERHEAD_BYTES + 1)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=protection), base_url="http://test", headers=auth_headers()) as client:
            headers = {"Content-Type": "multipart/form-data; boundary=b"}
            pending = asyncio.create_task(client.post("/api/predict", content=slow_upload(), headers=headers))
            await asyncio.wait_for(received.wait(), 3)
            assert (await client.post("/api/explain", files={"video": ("clip.avi", b"test")})).status_code == 503
            timed_out = await pending
            assert timed_out.status_code == 408 and timed_out.json() == {"detail": "Upload timed out."}
            too_large = await client.post("/api/predict", content=oversized_upload(), headers=headers)
            assert too_large.status_code == 413 and not protection.upload_active
            assert (await client.post("/api/predict", files={"video": ("clip.txt", b"test")})).status_code == 400
        api.inference_service.predict.assert_not_called()

    asyncio.run(check())


def test_rate_table_is_bounded_and_health_stays_available(protection, monkeypatch):
    protection.policy = replace(protection.policy, upload_requests_per_minute=1)
    now = [100]
    monkeypatch.setattr(security, "monotonic", lambda: now[0])

    async def submit(ip, path):
        transport = httpx.ASGITransport(app=protection, client=(ip, 1024))
        async with httpx.AsyncClient(transport=transport, base_url="http://test", headers=auth_headers()) as client:
            if path == "/api/health":
                return await client.get(path)
            return await client.post(path, files={"video": ("clip.txt", b"text")}, headers={"X-Forwarded-For": "192.0.2.5"})

    async def check():
        assert (await submit("192.0.2.1", "/api/predict")).status_code == 400
        limited = await submit("192.0.2.1", "/api/explain")
        assert limited.status_code == 429 and limited.headers["Retry-After"] == "60"
        assert (await submit("192.0.2.2", "/api/predict")).status_code == 400
        assert (await submit("192.0.2.3", "/api/predict")).status_code == 429
        assert set(protection.counts) == {"192.0.2.1", "192.0.2.2"}
        assert (await submit("192.0.2.3", "/api/health")).headers["Cache-Control"] == "no-store"
        now[0] += 60
        assert (await submit("192.0.2.3", "/api/predict")).status_code == 400
        assert set(protection.counts) == {"192.0.2.3"}

    asyncio.run(check())


def test_production_cors_defaults_and_exact_origin_validation(monkeypatch):
    monkeypatch.setenv("SHOTSUTRA_ENV", "production")
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)
    policy = security.RequestPolicy.from_environment()
    assert policy.origins == () and policy.upload_requests_per_minute == 12
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://app.example.test")
    assert security.RequestPolicy.from_environment().origins == ("https://app.example.test",)
    for unsafe in ("*", "http://app.example.test", "https://app.example.test/path", "https://user@app.example.test"):
        monkeypatch.setenv("ALLOWED_ORIGINS", unsafe)
        with pytest.raises(ValueError, match="exact HTTP"):
            security.RequestPolicy.from_environment()


def test_non_video_header_never_reaches_native_decoder(tmp_path, monkeypatch):
    fake = tmp_path / "notes.mp4"
    fake.write_text("Example text rather than a video.", encoding="utf-8")
    capture = Mock()
    monkeypatch.setattr(video.cv2, "VideoCapture", capture)
    with pytest.raises(video.VideoError, match="supported video format"):
        video.extract_frames(fake)
    with pytest.raises(video.VideoError, match="supported video format"):
        preprocessing_v4._decode(fake)
    capture.assert_not_called()


@pytest.mark.parametrize("decode", [video.extract_frames, preprocessing_v4._decode])
@pytest.mark.parametrize(("property_id", "value", "message"), [
    (video.cv2.CAP_PROP_FRAME_COUNT, float("inf"), "readable frames"),
    (video.cv2.CAP_PROP_FRAME_COUNT, video.MAX_VIDEO_FRAME_COUNT + 1, "frame count"),
    (video.cv2.CAP_PROP_FPS, float("nan"), "frame rate"),
])
def test_invalid_video_metadata_is_rejected_before_seeking(tmp_path, monkeypatch, decode, property_id, value, message):
    source = tmp_path / "metadata.avi"
    source.write_bytes(b"RIFF\x04\x00\x00\x00AVI ")
    metadata = {video.cv2.CAP_PROP_FRAME_WIDTH: 30, video.cv2.CAP_PROP_FRAME_HEIGHT: 30,
                video.cv2.CAP_PROP_FPS: 30, video.cv2.CAP_PROP_FRAME_COUNT: 10}
    metadata[property_id] = value
    cap = Mock()
    cap.get.side_effect = metadata.__getitem__
    monkeypatch.setattr(video.cv2, "VideoCapture", lambda _: cap)
    with pytest.raises(video.VideoError, match=message):
        decode(source)
    cap.set.assert_not_called()
    cap.release.assert_called_once()

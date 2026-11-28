"""V4 classifier contract tests using synthetic inputs and checkpoint fixtures."""

import hashlib
import io
import pickle
from unittest.mock import Mock

import pytest
import torch
from torch import nn

from backend.app.models import cricshot_v4 as v4


@pytest.fixture(scope="module")
def model():
    with torch.random.fork_rng(devices=[]):
        torch.manual_seed(42)
        return v4.V4B()


def test_architecture_and_state_dict_layout(model):
    assert v4.CLASSES == (
        "Cover Drive", "Defensive", "Down The Wicket", "Flick", "Hook", "Late Cut",
        "Lofted Legside", "Lofted Offside", "Pull", "Reverse Sweep", "Scoop",
        "Square Cut", "Straight Drive", "Sweep", "Upper Cut",
    )
    assert (len(model.early), len(model.late)) == (6, 2)
    assert not any(p.requires_grad for p in model.early.parameters())
    assert model.late[-1][0].out_channels == 1280
    assert model.head.gru.batch_first
    assert model.head.gru.input_size == 62720
    assert model.head.gru.hidden_size == 128
    assert [type(layer) for layer in model.head.classifier] == [nn.BatchNorm1d, nn.Linear, nn.ReLU, nn.Linear]
    assert model.dropout.p == 0.3

    state = model.state_dict()
    assert set(key.split(".")[0] for key in state) == {"early", "late", "head", "mean", "std"}
    assert state["head.gru.weight_ih_l0"].shape == (384, 62720)
    assert state["head.classifier.0.running_mean"].shape == (128,)
    assert state["head.classifier.1.weight"].shape == (1024, 128)
    assert state["head.classifier.3.weight"].shape == (15, 1024)
    torch.testing.assert_close(model.mean.flatten(), torch.tensor([0.485, 0.456, 0.406]))
    torch.testing.assert_close(model.std.flatten(), torch.tensor([0.229, 0.224, 0.225]))


@pytest.mark.parametrize("shape", [(15, 224, 224, 3), (1, 16, 224, 224, 3), (1, 15, 3, 224, 224), (0, 15, 224, 224, 3)])
def test_rejects_invalid_input_shape(model, shape):
    with pytest.raises(ValueError, match="shape"):
        model(torch.empty(shape, device="meta", dtype=torch.uint8))


def test_rejects_non_uint8(model):
    with pytest.raises(TypeError, match="uint8"):
        model(torch.empty((1, 15, 224, 224, 3), device="meta", dtype=torch.float32))


def test_synthetic_cpu_forward_is_finite_deterministic_and_keeps_gradient_path(model):
    x = torch.randint(0, 256, (1, 15, 224, 224, 3), dtype=torch.uint8,
                      generator=torch.Generator().manual_seed(42))
    assert not model.training and not model.dropout.training
    assert all(not layer.training for layer in model.modules())
    with torch.no_grad():
        expected = model(x)
        repeated = model(x)
    assert expected.shape == (1, 15) and expected.dtype == torch.float32
    assert torch.isfinite(expected).all()
    torch.testing.assert_close(expected, repeated, rtol=0, atol=0)

    activations = []
    with model.late[-1].register_forward_hook(lambda _m, _x, out: activations.append(out)):
        logits = model(x)
    assert activations[0].shape == (15, 1280, 7, 7)
    grad, = torch.autograd.grad(logits[0, 0], activations[0])
    assert torch.isfinite(grad).all() and torch.count_nonzero(grad) > 0
    assert all(p.grad is None for p in model.parameters())


def test_constructor_does_not_request_pretrained_weights(monkeypatch):
    builder = Mock(wraps=v4.efficientnet_v2_s)
    monkeypatch.setattr(v4, "efficientnet_v2_s", builder)
    with torch.device("meta"):
        v4.V4B()
    builder.assert_called_once_with(weights=None)


@pytest.fixture
def checkpoint(tmp_path, monkeypatch):
    # A small synthetic payload exercises the restricted unpickler and strict loader.
    # The full architecture is covered separately without serializing its large state.
    model = nn.Sequential(nn.Linear(3, 2), nn.BatchNorm1d(2))
    monkeypatch.setattr(v4, "V4B", lambda: model.eval())
    payload = {"epoch": 20, "classes": list(v4.CLASSES), "config": dict(v4._CHECKPOINT_CONFIG),
               "model": {key: value.clone() for key, value in model.state_dict().items()}}
    path = tmp_path / "synthetic.pth"

    def write():
        data = io.BytesIO()
        torch.save(payload, data)
        raw = data.getvalue()
        path.write_bytes(raw)
        monkeypatch.setattr(v4, "CHECKPOINT_SHA256", hashlib.sha256(raw).hexdigest())
        return path

    return model, payload, write


def test_restricted_checkpoint_load(checkpoint, monkeypatch):
    model, payload, write = checkpoint
    load = Mock(wraps=torch.load)
    monkeypatch.setattr(v4.torch, "load", load)
    result = v4.load_v4_checkpoint(write())
    assert result is model and not result.training
    assert load.call_args.kwargs == {"map_location": "cpu", "weights_only": True}
    for key, value in payload["model"].items():
        torch.testing.assert_close(result.state_dict()[key], value)


def test_wrong_hash_blocks_deserialization(checkpoint, monkeypatch):
    _, _, write = checkpoint
    path = write()
    path.write_bytes(path.read_bytes() + b"changed")
    load = Mock()
    monkeypatch.setattr(v4.torch, "load", load)
    with pytest.raises(ValueError, match="SHA-256"):
        v4.load_v4_checkpoint(path)
    load.assert_not_called()


def test_restricted_failure_never_retries_unrestricted(checkpoint, monkeypatch):
    _, _, write = checkpoint
    load = Mock(side_effect=pickle.UnpicklingError("restricted load failed"))
    monkeypatch.setattr(v4.torch, "load", load)
    with pytest.raises(pickle.UnpicklingError, match="restricted load failed"):
        v4.load_v4_checkpoint(write())
    load.assert_called_once()
    assert load.call_args.kwargs["weights_only"] is True


@pytest.mark.parametrize(("field", "value", "message"), [
    ("epoch", 19, "epoch 20"), ("epoch", 20.0, "epoch 20"),
    ("classes", list(reversed(v4.CLASSES)), "class order"),
    ("config", {**v4._CHECKPOINT_CONFIG, "frames": 16}, "configuration"),
    ("model", None, "state dict"),
])
def test_rejects_invalid_checkpoint_metadata(checkpoint, field, value, message):
    _, payload, write = checkpoint
    payload[field] = value
    with pytest.raises(ValueError, match=message):
        v4.load_v4_checkpoint(write())


@pytest.mark.parametrize("defect", ["missing", "missing_bn_counter", "unexpected", "shape"])
def test_strict_state_dict_validation(checkpoint, defect):
    _, payload, write = checkpoint
    state = payload["model"]
    if defect == "missing":
        del state["0.weight"]
    elif defect == "missing_bn_counter":
        del state["1.num_batches_tracked"]
    elif defect == "unexpected":
        state["extra.weight"] = torch.zeros(1)
    else:
        state["0.weight"] = torch.zeros(2, 4)
    with pytest.raises(RuntimeError, match="Missing key|Unexpected key|size mismatch"):
        v4.load_v4_checkpoint(write())

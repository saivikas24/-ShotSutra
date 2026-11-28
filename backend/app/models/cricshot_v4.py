"""Isolated V4-B classifier for the locked epoch-20 research checkpoint."""

from collections.abc import Mapping
import hashlib
from pathlib import Path

import torch
from torch import Tensor, nn
from torchvision.models import efficientnet_v2_s


CLASSES = (
    "Cover Drive", "Defensive", "Down The Wicket", "Flick", "Hook", "Late Cut",
    "Lofted Legside", "Lofted Offside", "Pull", "Reverse Sweep", "Scoop",
    "Square Cut", "Straight Drive", "Sweep", "Upper Cut",
)
FRAME_COUNT = 15
IMAGE_SIZE = 224
FEATURE_SIZE = 62720
CHECKPOINT_EPOCH = 20
CHECKPOINT_SHA256 = "73a151153d3e8bfaa071a00744673fc9fa6e2ac789365c5433d346ec707c6e59"
DEFAULT_CHECKPOINT = (
    Path(__file__).resolve().parents[3]
    / "research_v4/runs/classification/v4_b/20261127_171403/epoch_020.pth"
)
_CHECKPOINT_CONFIG = {
    "backbone": "efficientnet_v2_s", "weights": "IMAGENET1K_V1",
    "unfreeze_from": 6, "frames": FRAME_COUNT, "size": IMAGE_SIZE,
    "feature_size": FEATURE_SIZE, "micro_batch": 2, "accumulation": 4,
    "cnn_lr": 1e-5, "head_lr": 1e-4, "dropout": 0.3, "weight_decay": 1e-4,
    "flip_probability": 0.5, "freeze_cnn_bn": True, "freeze_head_bn": True,
    "seed": 42, "selection": "validation_macro_f1", "early_stop_patience": 10,
    "min_delta": 1e-4, "lr_patience": 4, "lr_factor": 0.1,
}


class V4Classifier(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.gru = nn.GRU(FEATURE_SIZE, 128, batch_first=True)
        self.classifier = nn.Sequential(
            nn.BatchNorm1d(128),
            nn.Linear(128, 1024),
            nn.ReLU(),
            nn.Linear(1024, len(CLASSES)),
        )

    def forward(self, features: Tensor) -> Tensor:
        _, hidden = self.gru(features)
        return self.classifier(hidden[-1])


class V4B(nn.Module):
    """Return clip logits from channels-last RGB uint8 frames."""

    def __init__(self) -> None:
        super().__init__()
        features = list(efficientnet_v2_s(weights=None).features.children())
        self.early = nn.Sequential(*features[:6]).requires_grad_(False)
        self.late = nn.Sequential(*features[6:])
        self.head = V4Classifier()
        self.dropout = nn.Dropout(0.3)
        self.register_buffer("mean", torch.tensor((0.485, 0.456, 0.406), dtype=torch.float32).view(1, 3, 1, 1))
        self.register_buffer("std", torch.tensor((0.229, 0.224, 0.225), dtype=torch.float32).view(1, 3, 1, 1))
        self.eval()

    def train(self, mode: bool = True) -> "V4B":
        super().train(mode)
        self.early.eval()
        self.late.eval()
        self.head.classifier[0].eval()
        return self

    def forward(self, videos: Tensor) -> Tensor:
        if videos.ndim != 5 or videos.shape[0] == 0 or videos.shape[1:] != (FRAME_COUNT, IMAGE_SIZE, IMAGE_SIZE, 3):
            raise ValueError("Expected RGB videos with shape [B, 15, 224, 224, 3] and B >= 1.")
        if videos.dtype != torch.uint8:
            raise TypeError("Expected RGB uint8 videos.")

        batch = videos.shape[0]
        frames = videos.reshape(-1, IMAGE_SIZE, IMAGE_SIZE, 3).permute(0, 3, 1, 2).float() / 255.0
        frames = (frames - self.mean) / self.std
        with torch.no_grad():
            spatial = self.early(frames)
        spatial = self.late(spatial)
        sequence = spatial.flatten(1).reshape(batch, FRAME_COUNT, FEATURE_SIZE)
        _, hidden = self.head.gru(sequence)
        embedding = self.head.classifier[:-1](hidden[-1])
        return self.head.classifier[-1](self.dropout(embedding))


def load_v4_checkpoint(path: str | Path = DEFAULT_CHECKPOINT) -> V4B:
    """Load the locked checkpoint onto CPU in evaluation mode."""
    with Path(path).open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != CHECKPOINT_SHA256:
            raise ValueError("V4 checkpoint SHA-256 does not match the locked digest.")
        stream.seek(0)
        saved = torch.load(stream, map_location="cpu", weights_only=True)

    if not isinstance(saved, Mapping) or type(saved.get("epoch")) is not int or saved["epoch"] != CHECKPOINT_EPOCH:
        raise ValueError("Expected the locked V4 checkpoint at epoch 20.")
    if saved.get("classes") != list(CLASSES):
        raise ValueError("V4 checkpoint class order does not match.")
    if saved.get("config") != _CHECKPOINT_CONFIG:
        raise ValueError("V4 checkpoint configuration does not match.")
    state = saved.get("model")
    if not isinstance(state, Mapping):
        raise ValueError("V4 checkpoint is missing its model state dict.")
    model = V4B()
    expected = model.state_dict()
    missing = expected.keys() - state.keys()
    unexpected = state.keys() - expected.keys()
    if missing or unexpected:
        raise RuntimeError(f"Missing keys: {sorted(missing)}. Unexpected keys: {sorted(map(str, unexpected))}.")
    model.load_state_dict(state, strict=True)
    return model

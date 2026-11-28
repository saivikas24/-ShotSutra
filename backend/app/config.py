"""Startup configuration for the single active inference pipeline."""

from dataclasses import dataclass
import os
from typing import Literal

import torch


ModelVersion = Literal["v3", "v4"]
DEFAULT_MODEL_VERSION: ModelVersion = "v4"


@dataclass(frozen=True)
class ModelSettings:
    version: ModelVersion
    device: str

    @classmethod
    def from_environment(cls) -> "ModelSettings":
        version = os.getenv("SHOTSUTRA_MODEL_VERSION", DEFAULT_MODEL_VERSION).strip().lower()
        if version not in ("v3", "v4"):
            raise ValueError("SHOTSUTRA_MODEL_VERSION must be v3 or v4.")

        mode = os.getenv("SHOTSUTRA_DEVICE", "cpu" if version == "v4" else "auto").strip().lower()
        if mode == "auto":
            return cls(version, "cuda:0" if torch.cuda.is_available() else "cpu")
        if mode == "cpu":
            return cls(version, "cpu")
        if mode == "cuda":
            mode = "cuda:0"
        try:
            device = torch.device(mode)
        except (ValueError, RuntimeError):
            raise ValueError("SHOTSUTRA_DEVICE must be auto, cpu, cuda, or cuda:N.") from None
        if device.type != "cuda" or device.index is None:
            raise ValueError("SHOTSUTRA_DEVICE must be auto, cpu, cuda, or cuda:N.")
        if version == "v3" and device.index != 0:
            raise ValueError("V3 supports explicit CUDA device cuda:0 only.")
        if not torch.cuda.is_available() or device.index >= torch.cuda.device_count():
            raise ValueError(f"Explicit CUDA device {device} is unavailable.")
        return cls(version, str(device))

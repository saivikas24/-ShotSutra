"""
Model inference service for ShotSutra.

Loads the fine-tuned CricketShotFineTuneModel checkpoint once and
provides a predict() function that takes a video path and returns
the predicted class, top-5 results, and metadata.

Checkpoint: checkpoints/finetune_v3_best_macro_f1.pth
Model class: CricketShotFineTuneModel (src/model_finetune.py)
    - EfficientNetB0 CNN (last 2 blocks fine-tuned) + GRU + classifier
    - Input: [batch, 16, 3, 224, 224]
    - Output: 15 class logits

Checkpoint keys:
    epoch, model_state_dict, optimizer_state_dict,
    val_loss, val_accuracy, val_macro_f1, classes, batch_size
"""

import os
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path

import torch

# Add project root to sys.path so we can import from src/.
PROJECT_ROOT = Path(__file__).resolve().parents[3]

if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from src.model_finetune import CricketShotFineTuneModel
from backend.app.services.video import preprocess_video, VideoError

# The 15 classes in index order, as defined in src/dataset.py.
# This is the ground truth class order used during training.
CLASSES = [
    "Cover Drive",
    "Defensive",
    "Down The Wicket",
    "Flick",
    "Hook",
    "Late Cut",
    "Lofted Legside",
    "Lofted Offside",
    "Pull",
    "Reverse Sweep",
    "Scoop",
    "Square Cut",
    "Straight Drive",
    "Sweep",
    "Upper Cut",
]

DEFAULT_CHECKPOINT = (
    PROJECT_ROOT / "checkpoints" / "finetune_v3_best_macro_f1.pth"
)


@dataclass
class PredictionEntry:
    """A single class prediction with its score."""
    class_name: str
    class_index: int
    score: float


@dataclass
class PredictionResult:
    """Complete prediction result for one video."""
    top_class: str
    top_score: float
    top5: list[PredictionEntry]
    all_scores: list[PredictionEntry]
    frames_extracted: int
    processing_time_ms: float
    device: str
    checkpoint_epoch: int


class InferenceService:
    """
    Loads the fine-tuned model once and provides prediction.

    Usage:
        service = InferenceService()
        service.load_model()
        result = service.predict("path/to/video.mp4")
    """

    def __init__(
        self,
        checkpoint_path: str | Path = DEFAULT_CHECKPOINT,
    ):
        self.checkpoint_path = Path(checkpoint_path)
        self.model: CricketShotFineTuneModel | None = None
        self.device: torch.device | None = None
        self.checkpoint_epoch: int = -1
        self._loaded = False

    def load_model(self) -> None:
        """
        Load the checkpoint and prepare the model for inference.

        Selects CUDA if available, otherwise CPU.
        Sets the model to eval mode (disables dropout, sets
        BatchNorm to eval, etc.).

        Raises:
            FileNotFoundError: If the checkpoint file is missing.
            RuntimeError: If the checkpoint cannot be loaded or
                the state dict is incompatible.
        """
        if not self.checkpoint_path.is_file():
            raise FileNotFoundError(
                f"Checkpoint not found: {self.checkpoint_path}"
            )

        device_mode = os.getenv("SHOTSUTRA_DEVICE", "auto").strip().lower()
        if device_mode not in {"auto", "cpu"}:
            raise ValueError("SHOTSUTRA_DEVICE must be auto or cpu.")
        self.device = torch.device(
            "cuda" if device_mode == "auto" and torch.cuda.is_available() else "cpu"
        )

        # Instantiate the exact model class used during training.
        self.model = CricketShotFineTuneModel(
            num_classes=15,
            hidden_size=256,
        ).to(self.device)

        # Load checkpoint.
        checkpoint = torch.load(
            str(self.checkpoint_path),
            map_location=self.device,
            weights_only=True,
        )

        # Validate expected keys exist.
        if "model_state_dict" not in checkpoint:
            raise RuntimeError(
                "Checkpoint missing 'model_state_dict' key"
            )

        # Validate class list matches if present.
        if "classes" in checkpoint:
            checkpoint_classes = checkpoint["classes"]
            if checkpoint_classes != CLASSES:
                raise RuntimeError(
                    f"Checkpoint class order mismatch.\n"
                    f"Expected: {CLASSES}\n"
                    f"Found:    {checkpoint_classes}"
                )

        self.model.load_state_dict(checkpoint["model_state_dict"])
        self.model.eval()

        self.checkpoint_epoch = checkpoint.get("epoch", -1)
        self._loaded = True

        print(
            f"Model loaded on {self.device} "
            f"(checkpoint epoch {self.checkpoint_epoch})"
        )

    @property
    def is_loaded(self) -> bool:
        return self._loaded

    def predict(self, video_path: str | Path) -> PredictionResult:
        """
        Run inference on a single video.

        Steps:
            1. Extract 16 frames and build tensor (video.py).
            2. Move tensor to device.
            3. Forward pass with no gradients.
            4. Apply softmax to logits to get scores.
            5. Sort and return top-5 and all-class results.

        Note: The softmax scores are model outputs, not calibrated
        probabilities. They indicate relative confidence, not the
        true likelihood of each class.

        Args:
            video_path: Path to the video file.

        Returns:
            PredictionResult with top class, top-5, and metadata.

        Raises:
            RuntimeError: If the model has not been loaded.
            VideoError: If the video cannot be processed.
        """
        if not self._loaded or self.model is None:
            raise RuntimeError(
                "Model not loaded. Call load_model() first."
            )

        start_time = time.perf_counter()

        # Step 1: Preprocess video → [1, 16, 3, 224, 224] tensor.
        video_tensor = preprocess_video(str(video_path))

        # Step 2: Move to device.
        video_tensor = video_tensor.to(self.device)

        # Step 3: Forward pass with no gradients.
        with torch.no_grad():
            with torch.autocast(
                device_type=self.device.type,
                dtype=torch.float16,
                enabled=(self.device.type == "cuda"),
            ):
                logits = self.model(video_tensor)

        # Step 4: Softmax to get scores.
        # Note: These are model scores, not calibrated probabilities.
        scores = torch.softmax(logits, dim=1).squeeze(0)
        scores = scores.float().cpu()

        # Step 5: Build results.
        elapsed_ms = (time.perf_counter() - start_time) * 1000

        all_entries = []
        for idx in range(len(CLASSES)):
            all_entries.append(
                PredictionEntry(
                    class_name=CLASSES[idx],
                    class_index=idx,
                    score=round(scores[idx].item(), 6),
                )
            )

        # Sort by score descending.
        sorted_entries = sorted(
            all_entries,
            key=lambda e: e.score,
            reverse=True,
        )

        return PredictionResult(
            top_class=sorted_entries[0].class_name,
            top_score=sorted_entries[0].score,
            top5=sorted_entries[:5],
            all_scores=sorted_entries,
            frames_extracted=16,
            processing_time_ms=round(elapsed_ms, 2),
            device=str(self.device),
            checkpoint_epoch=self.checkpoint_epoch,
        )

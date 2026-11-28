"""Lifecycle and composition for the opt-in raw-video V4 pipeline."""

from collections.abc import Mapping
from dataclasses import dataclass
from hashlib import file_digest
from pathlib import Path
from threading import Lock
from time import perf_counter

import torch

from ..models.cricshot_v4 import CHECKPOINT_SHA256, DEFAULT_CHECKPOINT, load_v4_checkpoint
from .explainability import ExplanationBusy, ExplanationUnavailable
from .explainability_v4 import V4Attribution, explain_v4
from .inference_v4 import V4InferenceService, V4Prediction
from .preprocessing_v4 import V4PreprocessingResult, V4Preprocessor


_WEIGHTS = DEFAULT_CHECKPOINT.parents[4] / "weights"


@dataclass(frozen=True)
class ModelArtifact:
    role: str
    path: Path
    sha256: str
    identity: str


ARTIFACTS = (
    ModelArtifact("player", _WEIGHTS / "Player_Detection_V4.pt",
                  "edb63065c39089959e5f429aa18302d75f8e0997eba23b81b8dd1316b9ac8d14", "audited"),
    ModelArtifact("bat", _WEIGHTS / "Bat_Detection_Model.pt",
                  "50dc49462bab547890a2bc0ab9031b918d07700f92d92318a3a951de0e95aa16", "audited"),
    ModelArtifact("segmentation", _WEIGHTS / "Striker_Bat_Segmentation_Model.pt",
                  "008ee27222dec207d7154d007298d96ba8c4e5fb06869f2fa329bf076543fdce", "audited"),
    ModelArtifact("classifier", DEFAULT_CHECKPOINT, CHECKPOINT_SHA256, "evaluation_locked"),
)


def verify_artifacts() -> tuple[ModelArtifact, ...]:
    """Check every expected local file before initializing any model."""
    for artifact in ARTIFACTS:
        if not artifact.path.is_file():
            raise FileNotFoundError(f"Missing V4 {artifact.role} weights: {artifact.path}")
        with artifact.path.open("rb") as stream:
            digest = file_digest(stream, "sha256").hexdigest()
        if digest != artifact.sha256:
            raise ValueError(f"SHA-256 mismatch for V4 {artifact.role} weights.")
    return ARTIFACTS


def _load_detector(path: Path):
    # Import only on explicit initialization. Ultralytics may deserialize a full
    # Python model via pickle. This loader is for audited local artifacts only.
    from ultralytics import YOLO

    return YOLO(str(path))


def _check_detector(role: str, model) -> tuple[str, ...]:
    task, count, required_names = {
        "player": ("detect", 8, ("Striker",)),
        "bat": ("detect", 1, ("Cricket Bat",)),
        "segmentation": ("segment", 2, ("Striker", "Bat")),
    }[role]
    if model.task != task:
        raise ValueError(f"V4 {role} requires task {task!r}, got {model.task!r}.")
    names = model.names
    if isinstance(names, Mapping) and set(names) == set(range(count)):
        ordered = tuple(names[index] for index in range(count))
    elif isinstance(names, (list, tuple)) and len(names) == count:
        ordered = tuple(names)
    else:
        raise ValueError(f"V4 {role} must expose {count} classes with contiguous indices.")
    if (any(not isinstance(name, str) or not name.strip() for name in ordered)
            or len(set(ordered)) != count or ordered[:len(required_names)] != required_names):
        raise ValueError(f"V4 {role} class mapping does not match the required labels.")
    return ordered


@dataclass(frozen=True)
class V4Initialization:
    artifacts: tuple[ModelArtifact, ...]
    detector_classes: tuple[tuple[str, tuple[str, ...]], ...]
    initialization_ms: float  # Includes hashes, deserialization and model placement.


@dataclass(frozen=True)
class V4PipelineResult:
    prediction: V4Prediction
    preprocessed: V4PreprocessingResult
    preprocessing_ms: float
    classification_ms: float
    total_processing_ms: float


@dataclass(frozen=True)
class _LoadedPipeline:
    preprocessor: V4Preprocessor
    classifier: V4InferenceService
    info: V4Initialization


class V4Pipeline:
    """Own the four models, allowing one operation at a time per pipeline."""

    def __init__(self, *, device: str):
        selected = torch.device(device)
        if selected.type == "cuda" and selected.index is not None:
            if not torch.cuda.is_available() or selected.index >= torch.cuda.device_count():
                raise ValueError(f"V4 pipeline device {selected} is unavailable.")
        elif selected != torch.device("cpu"):
            raise ValueError("V4 pipeline requires cpu or an explicit device such as cuda:0.")
        self.device = str(selected)
        self._lock = Lock()
        self._loaded: _LoadedPipeline | None = None

    def initialize(self, *, allow_trusted_deserialization: bool = False) -> V4Initialization:
        with self._lock:
            if self._loaded is not None:
                return self._loaded.info
            if allow_trusted_deserialization is not True:
                raise PermissionError("V4 model deserialization requires explicit authorization.")
            started = perf_counter()
            artifacts = verify_artifacts()
            detectors = {}
            mappings = []
            model = classifier = preprocessor = None
            try:
                for artifact in artifacts:
                    if artifact.role == "classifier":
                        model = load_v4_checkpoint(artifact.path).to(self.device).eval()
                        classifier = V4InferenceService(model, device=self.device)
                    else:
                        detectors[artifact.role] = _load_detector(artifact.path)
                        mappings.append((artifact.role, _check_detector(artifact.role, detectors[artifact.role])))
                        detectors[artifact.role].to(self.device)
                preprocessor = V4Preprocessor(detectors["player"], detectors["bat"],
                                              detectors["segmentation"], device=self.device)
                info = V4Initialization(artifacts, tuple(mappings), (perf_counter() - started) * 1000)
                self._loaded = _LoadedPipeline(preprocessor, classifier, info)
                return info
            finally:
                # On failure, avoid retaining successfully loaded stages in this frame.
                detectors.clear()
                model = classifier = preprocessor = None

    def predict(self, path: str | Path, *, keep_originals: bool = False) -> V4PipelineResult:
        if not self._lock.acquire(blocking=False):
            raise RuntimeError("V4 pipeline is busy.")
        try:
            if self._loaded is None:
                raise RuntimeError("Initialize the V4 pipeline before prediction.")
            started = perf_counter()
            prepared = self._loaded.preprocessor.preprocess(path, keep_originals=keep_originals)
            classified_at = perf_counter()
            prediction, = self._loaded.classifier.predict(prepared.rgb)
            finished = perf_counter()
            return V4PipelineResult(prediction, prepared, (classified_at - started) * 1000,
                                    (finished - classified_at) * 1000, (finished - started) * 1000)
        finally:
            self._lock.release()

    def close(self) -> None:
        """Wait for any active call, then release this pipeline's model references."""
        with self._lock:
            self._loaded = None

    @property
    def grad_cam_available(self) -> bool:
        return self.device == "cpu" and self._loaded is not None

    def explain(self, path: str | Path) -> tuple[V4Prediction, V4PreprocessingResult, V4Attribution]:
        if not self._lock.acquire(blocking=False):
            raise ExplanationBusy("V4 pipeline is busy.")
        try:
            if not self.grad_cam_available or self._loaded is None:
                raise ExplanationUnavailable("V4 AI Vision requires a loaded CPU FP32 model.")
            prepared = self._loaded.preprocessor.preprocess(path, keep_originals=True)
            prediction, = self._loaded.classifier.predict(prepared.rgb)
            attribution = explain_v4(self._loaded.classifier, prepared, prediction)
            return prediction, prepared, attribution
        finally:
            self._lock.release()

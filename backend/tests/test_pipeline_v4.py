"""V4 orchestration tests without model deserialization or raw dataset access."""

from hashlib import sha256
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import numpy as np
import pytest
import torch

from backend.app.services import pipeline_v4 as v4
from backend.app.services.preprocessing_v4 import CropRecord, CropTransform, Detection, SampleRecord
from backend.app.services.video import VideoError


@pytest.fixture
def staging(tmp_path, monkeypatch):
    artifacts = []
    detectors = {}
    expected = {
        "player": ("detect", ("Striker", "Bowler", "Non-striker", "Fielder", "Umpire",
                              "Keeper", "Batsman", "Other")),
        "bat": ("detect", ("Cricket Bat",)),
        "segmentation": ("segment", ("Striker", "Bat")),
    }
    for artifact in v4.ARTIFACTS:
        path = tmp_path / artifact.path.name
        data = artifact.role.encode()
        path.write_bytes(data)
        artifacts.append(v4.ModelArtifact(artifact.role, path, sha256(data).hexdigest(), artifact.identity))
        if artifact.role != "classifier":
            task, names = expected[artifact.role]
            detectors[path] = SimpleNamespace(task=task, names=dict(enumerate(names)), to=Mock())
    monkeypatch.setattr(v4, "ARTIFACTS", tuple(artifacts))
    load_detector = Mock(side_effect=detectors.__getitem__)
    model = Mock()
    model.to.return_value = model
    model.eval.return_value = model
    load_classifier = Mock(return_value=model)
    preprocessor, inference = Mock(), Mock()
    build_preprocessor = Mock(return_value=preprocessor)
    build_inference = Mock(return_value=inference)
    monkeypatch.setattr(v4, "_load_detector", load_detector)
    monkeypatch.setattr(v4, "load_v4_checkpoint", load_classifier)
    monkeypatch.setattr(v4, "V4Preprocessor", build_preprocessor)
    monkeypatch.setattr(v4, "V4InferenceService", build_inference)
    return SimpleNamespace(artifacts=artifacts, detectors=detectors, load_detector=load_detector,
                           load_classifier=load_classifier, model=model, preprocessor=preprocessor,
                           inference=inference, build_preprocessor=build_preprocessor, build_inference=build_inference)


def test_initialize_and_compose_without_visualization_retention(staging):
    pipeline = v4.V4Pipeline(device="cpu")
    with pytest.raises(RuntimeError, match="Initialize"):
        pipeline.predict("stub")
    with pytest.raises(PermissionError, match="authorization"):
        pipeline.initialize()
    staging.load_detector.assert_not_called()
    info = pipeline.initialize(allow_trusted_deserialization=True)
    assert pipeline.initialize() is info
    assert len(info.artifacts) == 4 and info.artifacts[-1].identity == "evaluation_locked"
    assert all(a.identity == "audited" for a in info.artifacts[:3])
    assert info.initialization_ms >= 0
    assert dict(info.detector_classes)["segmentation"] == ("Striker", "Bat")
    assert staging.load_detector.call_count == 3
    staging.load_classifier.assert_called_once_with(staging.artifacts[-1].path)
    staging.model.to.assert_called_once_with("cpu")
    staging.model.eval.assert_called_once()
    staging.build_preprocessor.assert_called_once_with(*staging.detectors.values(), device="cpu")
    staging.build_inference.assert_called_once_with(staging.model, device="cpu")

    frame = CropRecord(3, 0.12, 20, 10, Detection((1, 2, 8, 9), 0.9), None,
                       CropTransform((0, 0, 10, 10)), True)
    rgb = np.zeros((15, 224, 224, 3), np.uint8)
    prepared = SimpleNamespace(rgb=rgb, valid_frame_count=1,
                               samples=tuple(SampleRecord(i, 0, frame) for i in range(15)))
    staging.preprocessor.preprocess.return_value = prepared
    prediction = object()
    staging.inference.predict.return_value = (prediction,)
    result = pipeline.predict(Path("clip.avi"))
    assert result.preprocessed is prepared and result.prediction is prediction
    assert all(sample.frame is frame for sample in result.preprocessed.samples)
    assert result.total_processing_ms == pytest.approx(result.preprocessing_ms + result.classification_ms)
    staging.preprocessor.preprocess.assert_called_once_with(Path("clip.avi"), keep_originals=False)
    assert staging.inference.predict.call_args.args[0] is rgb
    pipeline.predict("clip.avi", keep_originals=True)
    staging.preprocessor.preprocess.assert_called_with("clip.avi", keep_originals=True)
    pipeline.close()
    pipeline.close()
    with pytest.raises(RuntimeError, match="Initialize"):
        pipeline.predict("stub")


@pytest.mark.parametrize("issue", ["missing", "changed"])
def test_classifier_artifact_verified_before_any_model_load(staging, issue):
    path = staging.artifacts[-1].path
    if issue == "missing":
        path.unlink()
        error = FileNotFoundError
    else:
        path.write_bytes(b"wrong digest")
        error = ValueError
    with pytest.raises(error, match="classifier"):
        v4.V4Pipeline(device="cpu").initialize(allow_trusted_deserialization=True)
    staging.load_detector.assert_not_called()
    staging.load_classifier.assert_not_called()


@pytest.mark.parametrize(("role", "field", "value", "message"), [
    (0, "task", "segment", "requires task"),
    (0, "names", {0: "Striker"}, "8 classes"),
    (1, "names", ["Bat"], "class mapping"),
    (2, "names", ["Bat", "Striker"], "class mapping"),
])
def test_invalid_detector_mapping_leaves_pipeline_uninitialized(staging, role, field, value, message):
    detector = list(staging.detectors.values())[role]
    expected = getattr(detector, field)
    setattr(detector, field, value)
    pipeline = v4.V4Pipeline(device="cpu")
    with pytest.raises(ValueError, match=message):
        pipeline.initialize(allow_trusted_deserialization=True)
    staging.load_classifier.assert_not_called()
    with pytest.raises(RuntimeError, match="Initialize"):
        pipeline.predict("stub")
    setattr(detector, field, expected)
    pipeline.initialize(allow_trusted_deserialization=True)
    staging.load_classifier.assert_called_once()


def test_classifier_failure_leaves_pipeline_uninitialized(staging):
    pipeline = v4.V4Pipeline(device="cpu")
    staging.load_classifier.side_effect = RuntimeError("restricted load failed")
    with pytest.raises(RuntimeError, match="restricted load failed"):
        pipeline.initialize(allow_trusted_deserialization=True)
    staging.build_preprocessor.assert_not_called()
    with pytest.raises(RuntimeError, match="Initialize"):
        pipeline.predict("stub")


@pytest.mark.parametrize("error", ["No valid striker crops", "Could not open the uploaded video"])
def test_video_failure_skips_classifier_and_releases_slot(staging, error):
    pipeline = v4.V4Pipeline(device="cpu")
    pipeline.initialize(allow_trusted_deserialization=True)
    staging.preprocessor.preprocess.side_effect = VideoError(error)
    for _ in range(2):
        with pytest.raises(VideoError, match=error):
            pipeline.predict("stub")
    staging.inference.predict.assert_not_called()
    pipeline.close()


def test_busy_execution_and_classification_failure(staging):
    pipeline = v4.V4Pipeline(device="cpu")
    pipeline.initialize(allow_trusted_deserialization=True)

    def preprocess(path, **kwargs):
        with pytest.raises(RuntimeError, match="busy"):
            pipeline.predict(path)
        return SimpleNamespace(rgb=None)

    staging.preprocessor.preprocess.side_effect = preprocess
    staging.inference.predict.side_effect = RuntimeError("classifier failed")
    for _ in range(2):
        with pytest.raises(RuntimeError, match="classifier failed"):
            pipeline.predict("stub")
    pipeline.close()


def test_explicit_cuda_unavailable_does_not_fall_back(monkeypatch):
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    with pytest.raises(ValueError, match="unavailable"):
        v4.V4Pipeline(device="cuda:0")
    with pytest.raises(ValueError, match="explicit"):
        v4.V4Pipeline(device="cuda")

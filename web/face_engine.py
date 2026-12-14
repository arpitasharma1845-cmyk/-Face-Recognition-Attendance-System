"""Shared enrollment and scanning pipeline. The weights stay in the server bundle."""

from pathlib import Path
from threading import Lock
import cv2
import numpy as np

WEIGHTS = Path(__file__).resolve().parent / "weights"
_lock = Lock()
_detector = _recognizer = None
MIN_SAMPLES = 3


def inspect_face(frame, legacy=False):
    global _detector, _recognizer
    if frame is None or max(frame.shape) > 1280:
        return None, "Camera frame unavailable. Restart the camera."
    h, w = frame.shape[:2]
    with _lock:
        if _detector is None:
            _detector = cv2.FaceDetectorYN.create(
                str(WEIGHTS / "face_detection_yunet_2023mar.onnx"),
                "",
                (w, h),
                0.78,
                0.3,
                500,
            )
        _detector.setInputSize((w, h))
        _, boxes = _detector.detect(frame)
        if boxes is None:
            return None, "No face detected. Look at the camera in even light."
        if len(boxes) != 1:
            return None, "Multiple faces detected. Only one person should be in view."
        b = boxes[0]
        x, y, bw, bh = map(int, b[:4])
        if not legacy:
            if min(bw, bh) < max(82, min(w, h) * 0.19):
                return None, "Move closer so your face fills the guide."
            if x < 0 or y < 0 or x + bw > w or y + bh > h:
                return None, "Move back slightly. Keep your full face in view."
        pad = int(bw * 0.24)
        crop = frame[
            max(y - pad, 0) : min(h, y + bh + pad),
            max(x - pad, 0) : min(w, x + bw + pad),
        ]
        if crop.size == 0:
            return None, "Center your face."
        if _recognizer is None:
            _recognizer = cv2.FaceRecognizerSF.create(
                str(WEIGHTS / "face_recognition_sface_2021dec.onnx"), ""
            )
        aligned = _recognizer.alignCrop(frame, b)
        gray = cv2.cvtColor(aligned, cv2.COLOR_BGR2GRAY)
        if not legacy:
            if gray.mean() < 40 or gray.mean() > 225:
                return None, "Adjust the light. Face the light source."
            if cv2.Laplacian(gray, cv2.CV_64F).var() < 22:
                return None, "The picture is blurry. Hold still and clean the lens."
        vector = _recognizer.feature(aligned).flatten().copy()
    vector /= max(np.linalg.norm(vector), 1e-8)
    eyes = float(b[6] - b[4])
    if eyes < 15:
        return None, "Turn toward the camera."
    yaw = float(b[8] - (b[4] + b[6]) / 2) / eyes
    return dict(vector=vector, center=(x + bw / 2) / w, yaw=yaw, crop=crop), None


def compare(v, refs):
    scores = {}
    for key, features in refs.items():
        if len(features) < MIN_SAMPLES:
            continue
        similarities = np.asarray(features) @ v
        scores[key] = float(np.sort(similarities)[-3:].mean())
    ranked = sorted(scores.items(), key=lambda pair: pair[1], reverse=True)
    if (
        not ranked
        or ranked[0][1] < 0.54
        or (len(ranked) > 1 and ranked[0][1] - ranked[1][1] < 0.08)
    ):
        return None
    return ranked[0][0]


def motion(state, student, face, t, direction):
    """A server-held, single-use challenge. Translation alone is not a head turn."""
    center = face["center"]
    yaw = face["yaw"]
    if abs(center - 0.5) > 0.19:
        return {}, "Keep your face centered inside the guide.", False
    if state.get("student") != student or state.get("expires", 0) < t:
        if abs(yaw) > 0.136:
            return {}, "Look straight ahead first.", False
        state = dict(
            student=student,
            expires=t + 24,
            start=t,
            yaw=yaw,
            direction=direction,
            phase="turn",
        )
    diff = (yaw - state["yaw"]) * state["direction"]
    if state["phase"] == "turn":
        if diff < 0.085 or t - state["start"] < 0.42:
            side = "left" if state["direction"] == 1 else "right"
            return (
                state,
                "Turn your head slightly to the " + side + " on screen.",
                False,
            )
        state = {**state, "phase": "return", "turned": t}
    if abs(diff) > 0.067 or t - state["turned"] < 0.35:
        return state, "Now look straight at the camera again.", False
    return {}, "Present", True

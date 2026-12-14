"""Shared camera processing from student.py, train.py and Face_reco.py."""

import cv2
import numpy as np


def prepare_face(crop):
    face = cv2.resize(crop, (450, 450), interpolation=cv2.INTER_CUBIC)
    kernel = np.array([[0, -1, 0], [-1, 5, -1], [0, -1, 0]])
    return cv2.filter2D(face, -1, kernel)


def train_classifier(faces, ids, path):
    clf = cv2.face.LBPHFaceRecognizer_create()
    clf.train(faces, np.asarray(ids, dtype=np.int32))
    clf.write(str(path))


def predict_face(clf, gray):
    label, distance = clf.predict(gray)
    confidence = int(100 * (1 - distance / 300))
    return label, confidence

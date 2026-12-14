"""Run with python tests/test_portal.py from repository root. No live data."""

import os
import sys
import tempfile
import secrets
import time
import unittest
from unittest.mock import patch
import numpy as np
from pathlib import Path

folder = tempfile.TemporaryDirectory()
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "web"))
os.environ["DATABASE_URL"] = "sqlite:///" + (Path(folder.name) / "test.db").as_posix()
os.environ["LOCAL_TEST"] = "1"
os.environ.pop("VERCEL", None)
from api import system as app


class PortalTest(unittest.TestCase):
    def call(self, client, action, expected=200, **payload):
        response = client.post(
            "/api/system",
            json=dict(action=action, **payload),
            headers={"X-Attendance": "1"},
        )
        self.assertEqual(
            response.status_code,
            expected,
            response.json if response.is_json else response.status_code,
        )
        return response.json if response.is_json else response.data

    def join(self, name, token):
        client = app.app.test_client()
        credentials = dict(email=name + "@example.org", password=secrets.token_hex(16))
        self.call(client, "register", name=name, invite=token, **credentials)
        self.call(client, "login", **credentials)
        return client

    def test_roles_and_reports(self):
        self.call(app.app.test_client(), "session", 401)
        token = secrets.token_urlsafe()
        with app.db.begin() as c:
            c.execute(
                app.invites.insert().values(
                    role="admin",
                    digest=app.digest(token),
                    expires=int(time.time()) + 60,
                )
            )
        admin = self.join("admin", token)
        self.call(
            admin,
            "register",
            400,
            email="other@example.org",
            password=secrets.token_hex(16),
            invite=token,
            name="other",
        )
        for i, section in [(1, "BCA A"), (2, "BCA A"), (3, "BCA B")]:
            self.call(
                admin,
                "add",
                id=i,
                roll=str(i),
                email=f"s{i}@example.org",
                name=f"Student {i}",
                section=section,
                department="IT",
                course="BCA",
                year="1",
                semester="1",
            )
        teacher = self.join(
            "teacher",
            self.call(
                admin,
                "invite",
                role="teacher",
                scope="BCA A",
                email="teacher@example.org",
            )["token"],
        )
        student = self.join(
            "s1", self.call(admin, "invite", role="student", scope="1")["token"]
        )
        self.assertEqual(len(self.call(teacher, "dashboard")["students"]), 2)
        self.assertEqual(len(self.call(student, "dashboard")["students"]), 1)
        self.call(teacher, "gallery", 403, id=1)
        self.call(student, "mark", 403)
        self.call(student, "invite", 403)
        day = self.call(admin, "dashboard")["day"]
        data = dict(section="BCA A", subject="Networks", date=day, period="1")
        self.call(teacher, "lesson", 403, **dict(data, section="BCA B"))
        key = self.call(teacher, "lesson", **data)["key"]
        self.call(teacher, "lesson", 409, **data)
        self.call(student, "capture", 403, id=1)
        self.call(teacher, "capture", 403, id=1)
        self.call(student, "open_scanner", 403, lesson=key, supervised=True)
        self.call(student, "recognize", 403, lesson=key)
        self.call(student, "course", 403)
        self.call(teacher, "open_scanner", 400, lesson=key, supervised=False)
        self.call(teacher, "open_scanner", 400, lesson=key, supervised=True)
        # Use simulated model outputs to exercise the full scanner state machine.
        vec = np.zeros(128, dtype=np.float32)
        vec[0] = 1
        with app.db.begin() as c:
            uid = c.scalar(
                app.sa.select(app.users.c.uid).where(
                    app.users.c.email == "admin@example.org"
                )
            )
            for n in range(1, 4):
                c.execute(app.photos.insert().values(uid=uid, id=1, num=n, jpg=b"test"))
                c.execute(
                    app.vectors.insert().values(
                        uid=uid, id=1, num=n, feature=vec.tobytes()
                    )
                )
        first = self.call(admin, "open_scanner", lesson=key, supervised=True)
        opened = self.call(teacher, "open_scanner", lesson=key, supervised=True)
        live = {"lesson": key, "token": opened["token"]}
        self.call(admin, "recognize", 409, lesson=key, token=first["token"])
        self.call(student, "recognize", 403, **live)
        self.call(teacher, "recognize", 409, lesson=key, token="old")

        def frame(yaw):
            with patch.object(
                app,
                "camera_frame",
                return_value=({"vector": vec, "center": 0.5, "yaw": yaw}, None),
            ):
                return self.call(teacher, "recognize", **live)

        with patch.object(app.secrets, "choice", return_value=1):
            self.assertIn("Turn", frame(0)["message"])
            time.sleep(0.5)
            self.assertIn("Turn", frame(0)["message"])
            self.assertIn("straight", frame(0.15)["message"])
            time.sleep(0.4)
            self.assertTrue(frame(0)["match"])
            self.assertTrue(frame(0)["already"])
        self.assertEqual(
            self.call(student, "dashboard")["records"][0]["method"], "Face"
        )
        self.call(teacher, "mark", 409, lesson=key, id=1, version=1, status="Absent")
        self.call(teacher, "close", lesson=key)
        self.call(teacher, "recognize", 400, **live)
        self.call(teacher, "reopen", 403, lesson=key)
        self.assertEqual(len(self.call(student, "dashboard")["records"]), 1)
        self.assertEqual(
            {r["status"] for r in self.call(admin, "dashboard")["records"]},
            {"Present", "Absent"},
        )
        self.assertNotIn(b"Student 2", self.call(student, "export", format="csv"))
        self.assertTrue(self.call(student, "export", format="pdf").startswith(b"%PDF"))
        self.assertTrue(self.call(admin, "export", format="xlsx").startswith(b"PK"))
        account = next(
            m["account"]
            for m in self.call(admin, "dashboard")["members"]
            if m["role"] == "teacher"
        )
        self.call(admin, "toggle", account=account)
        self.call(teacher, "dashboard", 401)


if __name__ == "__main__":
    try:
        unittest.main()
    finally:
        app.db.dispose()
        folder.cleanup()

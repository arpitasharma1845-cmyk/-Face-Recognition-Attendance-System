"""HTTP adapter for the Tkinter attendance project. Deploy web/ as the root."""

import base64
import csv
import io
import os
import re
import secrets
import tempfile
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Lock

os.environ["OPENCV_IO_MAX_IMAGE_PIXELS"] = "2000000"
import cv2
import numpy as np
import sqlalchemy as sa
from flask import Flask, request, session
from werkzeug.security import check_password_hash, generate_password_hash

from recognizer import prepare_face, train_classifier, predict_face

root = Path(__file__).resolve().parents[1]
app = Flask(__name__, static_folder=None)
local = os.getenv("LOCAL_TEST") == "1" and not os.getenv("VERCEL")
app.config.update(
    SECRET_KEY=os.getenv("SESSION_SECRET")
    or (secrets.token_hex(32) if local else None),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SECURE=not local,
    SESSION_COOKIE_SAMESITE="Strict",
    PERMANENT_SESSION_LIFETIME=timedelta(hours=8),
    MAX_CONTENT_LENGTH=3_000_000,
)
url = os.getenv("DATABASE_URL") or ("sqlite:///local.db" if local else "")
url = re.sub("^postgres(ql)?://", "postgresql+psycopg://", url)
db = (
    sa.create_engine(url, pool_pre_ping=True, pool_size=2, max_overflow=3)
    if url
    else None
)
meta = sa.MetaData()
C, I, S, B = sa.Column, sa.Integer, sa.String, sa.LargeBinary
users = sa.Table(
    "fr_users",
    meta,
    C("uid", I, primary_key=True),
    C("email", S, unique=True),
    C("name", S),
    C("password", S),
    C("recovery", S),
    C("epoch", I, default=0),
    C("revision", I, default=0),
)


def owner():
    return C("uid", I, sa.ForeignKey("fr_users.uid"), primary_key=True)


def sid():
    return C("id", I, primary_key=True, autoincrement=False)


students = sa.Table(
    "fr_students",
    meta,
    owner(),
    sid(),
    C("roll", S),
    C("email", S),
    C("info", sa.JSON),
    C("version", I, default=1),
    sa.UniqueConstraint("uid", "roll"),
    sa.UniqueConstraint("uid", "email"),
)
photos = sa.Table(
    "fr_photos",
    meta,
    owner(),
    sid(),
    C("num", I, primary_key=True, autoincrement=False),
    C("jpg", B),
)
models = sa.Table("fr_models", meta, owner(), C("classifier", B))
records = sa.Table(
    "fr_attendance",
    meta,
    owner(),
    sid(),
    C("date", S, primary_key=True),
    C("roll", S),
    C("name", S),
    C("department", S),
    C("time", S),
    C("status", S),
)
import hashlib
import time
from reports import export_report

# Additive schema. An account with no membership owns its own workspace.
members = sa.Table(
    "fa_members",
    meta,
    C("account", I, sa.ForeignKey("fr_users.uid"), primary_key=True),
    C("workspace", I, sa.ForeignKey("fr_users.uid")),
    C("role", S),
    C("scope", S),
    C("active", sa.Boolean, default=True),
)
invites = sa.Table(
    "fa_invites",
    meta,
    C("digest", S, primary_key=True),
    C("workspace", I),
    C("role", S),
    C("scope", S),
    C("email", S),
    C("expires", sa.BigInteger),
)
settings = sa.Table("fa_settings", meta, owner(), C("title", S), C("minimum", I))
lessons = sa.Table(
    "fa_lessons",
    meta,
    owner(),
    C("key", S, primary_key=True),
    C("section", S),
    C("subject", S),
    C("date", S),
    C("period", S),
    C("created_by", I),
    C("closed", sa.Boolean, default=False),
    sa.UniqueConstraint("uid", "section", "subject", "date", "period"),
)
marks = sa.Table(
    "fa_marks",
    meta,
    owner(),
    C("lesson", S, primary_key=True),
    sid(),
    C("name", S),
    C("roll", S),
    C("department", S),
    C("status", S),
    C("time", S),
    C("method", S),
    C("version", I, default=1),
)
events = sa.Table(
    "fa_events",
    meta,
    C("event", I, primary_key=True),
    C("workspace", I),
    C("actor", S),
    C("action", S),
    C("stamp", S),
)
throttle = sa.Table(
    "fa_limits",
    meta,
    C("bucket", S, primary_key=True),
    C("until", sa.BigInteger),
    C("attempts", I),
)


def now():
    return datetime.now(IST)


def digest(s):
    return hashlib.sha256(s.encode()).hexdigest()


def section(s):
    return s.info.get("section") or " · ".join(
        str(s.info.get(k, "")) for k in ("course", "year", "semester")
    )


def denied():
    raise Problem("Your account does not have access to this action.", 403)


def limit_auth(d):
    key = digest(str(d.get("email", "")).lower().strip())
    t = int(time.time())
    with db.begin() as c:
        c.execute(sa.delete(throttle).where(throttle.c.until < t))
        c.execute(
            sa.text(
                "INSERT INTO fa_limits (bucket, until, attempts) VALUES (:key, :end, 1) ON CONFLICT (bucket) DO UPDATE SET attempts=fa_limits.attempts+1"
            ),
            dict(key=key, end=t + 600),
        )
        if (
            c.scalar(sa.select(throttle.c.attempts).where(throttle.c.bucket == key))
            > 12
        ):
            raise Problem("Too many attempts. Please try again in ten minutes.", 429)
    return key


def accept(c, d, addr, values):
    token = digest(field(d, "invite", 180))
    invite = (
        c.execute(sa.select(invites).where(invites.c.digest == token).with_for_update())
        .mappings()
        .first()
    )
    if (
        not invite
        or invite.expires < int(time.time())
        or (invite.email and invite.email != addr)
    ):
        raise Problem(
            "Invitation expired or invalid for this email. Request a new one."
        )
    if invite.role == "student":
        student = (
            c.execute(
                sa.select(students).where(
                    students.c.uid == invite.workspace,
                    students.c.id == int(invite.scope),
                )
            )
            .mappings()
            .first()
        )
        if not student or student.email != addr:
            denied()
    if invite.role != "admin" and not c.scalar(
        sa.select(users.c.uid).where(users.c.uid == invite.workspace)
    ):
        denied()
    new = c.execute(
        users.insert().values(name=field(d, "name"), email=addr, **values)
    ).inserted_primary_key[0]
    if invite.role != "admin":
        c.execute(
            members.insert().values(
                account=new,
                workspace=invite.workspace,
                role=invite.role,
                scope=invite.scope,
            )
        )
    c.execute(invites.delete().where(invites.c.digest == token))


ready = False
init_lock = Lock()
cv2.setNumThreads(1)
IST = timezone(timedelta(hours=5, minutes=30))


class Problem(Exception):
    def __init__(self, msg, code=400):
        self.msg, self.code = msg, code


@app.errorhandler(Problem)
def problem(e):
    return {"error": e.msg}, e.code


@app.errorhandler(sa.exc.IntegrityError)
def duplicate(e):
    return {
        "error": "Duplicate entry. Check the ID, roll number, email or session details."
    }, 409


@app.errorhandler(sa.exc.SQLAlchemyError)
def unavailable(e):
    return {
        "error": "Database unavailable. Check the database connection and try again."
    }, 503


@app.after_request
def private(r):
    r.headers["Cache-Control"] = "private, no-store"
    return r


def field(data, k, n=100):
    v = data.get(k)
    if not isinstance(v, str) or not 0 < len(v.strip()) <= n:
        raise Problem("Check field: " + k)
    return v.strip()


def email(data):
    addr = field(data, "email", 150).lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", addr):
        raise Problem("Enter a valid email address.")
    return addr


def student_id(v):
    if not re.fullmatch("[0-9]{1,9}", str(v)) or int(v) < 1:
        raise Problem("Use a positive student ID of up to nine digits.")
    return int(v)


def authenticate(c, op, d):
    addr = email(d)
    pw = d.get("password", "")
    minimum = 8 if op == "login" else 10
    if not isinstance(pw, str) or not minimum <= len(pw) <= 128:
        raise Problem(f"Use {minimum} to 128 characters for your password.")
    if op in ("register", "recover"):
        code = secrets.token_urlsafe(20)
        values = dict(
            password=generate_password_hash(pw), recovery=generate_password_hash(code)
        )
        if op == "register":
            accept(c, d, addr, values)
        else:
            user = (
                c.execute(
                    sa.select(users).where(users.c.email == addr).with_for_update()
                )
                .mappings()
                .first()
            )
            if not user or not check_password_hash(user.recovery, field(d, "code")):
                raise Problem("Invalid email or recovery key.")
            c.execute(
                users.update()
                .where(users.c.email == addr)
                .values(epoch=users.c.epoch + 1, **values)
            )
        session.clear()
        return {"code": code}
    user = c.execute(sa.select(users).where(users.c.email == addr)).mappings().first()
    if not user or not check_password_hash(user.password, pw):
        raise Problem("Invalid email or password.", 401)
    session.clear()
    if c.scalar(
        sa.select(members.c.account).where(
            members.c.account == user.uid, members.c.active == False
        )
    ):
        denied()
    session.permanent = True
    session.update(uid=user.uid, epoch=user.epoch)
    return {"name": user.name}


def face_frame(enrolling):
    raw = request.files.get("frame")
    if not raw:
        raise Problem("No camera frame received.")
    data = raw.read(500001)
    if len(data) > 500000 or not data.startswith(b"\xff\xd8"):
        raise Problem("Invalid camera frame.")
    frame = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if frame is None or max(frame.shape) > 1280:
        raise Problem("Use a camera frame up to 1280 pixels.")
    cascade = cv2.CascadeClassifier(
        str(root / "api" / "haarcascade_frontalface_default.xml")
    )
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    boxes = cascade.detectMultiScale(
        gray, 1.3 if enrolling else 1.1, 5 if enrolling else 10, minSize=(70, 70)
    )
    if len(boxes) != 1:
        return None
    x, y, w, h = boxes[0]
    crop = prepare_face(frame[y : y + h, x : x + w])
    return crop if enrolling else (crop, float((x + w / 2) / frame.shape[1]))


def date_iso(s):
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(s, fmt).date().isoformat()
        except ValueError:
            pass
    raise Problem("Use DD/MM/YYYY or YYYY-MM-DD for dates.")


def attendance_row(d):
    status = field(d, "status").title()
    if status not in ("Present", "Absent"):
        raise Problem("Choose Present or Absent.")
    return dict(
        id=student_id(d.get("id")),
        roll=field(d, "roll", 20),
        name=field(d, "name"),
        department=field(d, "department"),
        date=date_iso(field(d, "date")),
        time=datetime.strptime(field(d, "time"), "%H:%M:%S").strftime("%H:%M:%S"),
        status=status,
    )


def import_csv(c, uid):
    text = request.files["csv"].read().decode("utf-8-sig")
    count = 0
    for row in csv.reader(io.StringIO(text), strict=True):
        if not row or not any(x.strip() for x in row):
            continue
        if not count and row[0].lower().strip() in (
            "id",
            "student id",
            "attendance id",
        ):
            continue
        if len(row) != 7:
            raise Problem("Expected seven columns per attendance record.")
        i, r, n, dept, day, t, status = [x.strip() for x in row]
        if ":" in day:
            day, t = t, day
        values = attendance_row(
            dict(id=i, roll=r, name=n, department=dept, date=day, time=t, status=status)
        )
        c.execute(records.insert().values(uid=uid, **values))
        count += 1
        if count > 2000:
            raise Problem("Import up to 2,000 rows at a time.")
    if not count:
        raise Problem("No attendance rows found.")
    return {"count": count}


def dispatch(c, op, d, user):
    uid = user.uid

    def owned(table):
        return table.c.uid == uid

    def one(table):
        return owned(table) & (table.c.id == i)

    def invalidate():
        c.execute(models.delete().where(owned(models)))
        c.execute(
            users.update().where(owned(users)).values(revision=users.c.revision + 1)
        )

    if op == "remove_account":
        if not check_password_hash(user.password, d.get("password", "")):
            raise Problem("Incorrect password.")
        for table in (records, models, photos, students, users):
            c.execute(table.delete().where(owned(table)))
        session.clear()
        return {}
    if op == "import":
        return import_csv(c, uid)
    if op == "attendance":
        values = attendance_row(d)
        old = d.get("original")
        if old:
            where = owned(records)
            for key, val in attendance_row(old).items():
                where &= records.c[key] == val
            if not c.execute(records.update().where(where).values(**values)).rowcount:
                raise Problem(
                    "Attendance changed on another device. Refresh first.", 409
                )
        else:
            c.execute(records.insert().values(uid=uid, **values))
        return {}
    if op == "train":
        rows = c.execute(sa.select(photos.c.id, photos.c.jpg).where(owned(photos)))
        faces, labels = [], []
        for label, jpg in rows:
            faces.append(
                cv2.imdecode(np.frombuffer(jpg, np.uint8), cv2.IMREAD_GRAYSCALE)
            )
            labels.append(label)
        if not faces:
            raise Problem("No valid training images found. Take photo samples first.")
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "classifier.xml"
            train_classifier(faces, labels, path)
            model = zlib.compress(path.read_bytes(), 1)
        c.execute(models.delete().where(owned(models)))
        c.execute(models.insert().values(uid=uid, classifier=model))
        return {"count": len(labels), "students": len(set(labels))}
    i = student_id(d.get("id"))
    if op in ("add", "update"):
        info = {
            k: field(d, k)
            for k in (
                "name",
                "department",
                "course",
                "year",
                "semester",
            )
        }
        for key in ("phone", "gender", "dob"):
            info[key] = field(d, key) if d.get(key) else ""
        info["section"] = field(d, "section", 100)
        info["address"] = str(d.get("address", ""))[:500]
        if (info["phone"] and not re.fullmatch("[0-9]{10}", info["phone"])) or (
            info["dob"] and date_iso(info["dob"]) > now().date().isoformat()
        ):
            raise Problem("Check date of birth and ten-digit phone number.")
        values = dict(roll=field(d, "roll", 20), email=email(d), info=info)
        if op == "add":
            c.execute(students.insert().values(uid=uid, id=i, **values))
        elif not c.execute(
            students.update()
            .where(one(students), students.c.version == int(d["version"]))
            .values(version=students.c.version + 1, **values)
        ).rowcount:
            raise Problem("Student changed on another device. Refresh first.", 409)
        return {}
    s = c.execute(sa.select(students).where(one(students))).mappings().first()
    if not s:
        raise Problem("Save or select a student first.")
    if op == "delete":
        c.execute(students.delete().where(one(students)))
        c.execute(photos.delete().where(one(photos)))
        invalidate()
        return {}
    if op == "clear":
        c.execute(photos.delete().where(one(photos)))
        invalidate()
        return {}
    if op == "gallery":
        page = max(0, int(d.get("page", 0)))
        rows = c.execute(
            sa.select(photos)
            .where(one(photos))
            .order_by(photos.c.num)
            .offset(page * 6)
            .limit(6)
        )
        return {
            "items": [
                dict(num=r.num, image=base64.b64encode(r.jpg).decode()) for r in rows
            ]
        }
    if op == "capture":
        crop = face_frame(True)
        if crop is None:
            return {"message": "Show one face in good light."}
        n = (c.scalar(sa.select(sa.func.max(photos.c.num)).where(one(photos))) or 0) + 1
        if n > 100:
            raise Problem(
                "100 samples saved. Clear this student's photos to retake them."
            )
        jpg = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 90])[1].tobytes()
        c.execute(photos.insert().values(uid=uid, id=i, num=n, jpg=jpg))
        invalidate()
        return {"count": n}
    raise Problem("Unknown operation.")


def portal(c, op, d, actor):
    member = (
        c.execute(sa.select(members).where(members.c.account == actor.uid))
        .mappings()
        .first()
    )
    if member and not member.active:
        denied()
    uid = member.workspace if member else actor.uid
    role = member.role if member else "admin"
    scope = member.scope if member else ""
    admin = role == "admin"
    teacher = role == "teacher"
    pupil = role == "student"

    def owned(t):
        return t.c.uid == uid

    def scoped(t):
        return t.c.workspace == uid

    def log(message):
        c.execute(
            events.insert().values(
                workspace=uid,
                actor=actor.name,
                action=message,
                stamp=now().strftime("%Y-%m-%d %H:%M:%S"),
            )
        )

    def revoke(account):
        c.execute(
            members.update()
            .where(members.c.account == account, scoped(members))
            .values(active=False)
        )
        c.execute(
            users.update().where(users.c.uid == account).values(epoch=users.c.epoch + 1)
        )

    # Serialize writes within a workspace and verify membership again after acquiring the lock.
    q = sa.select(users).where(owned(users))
    if op not in ("dashboard", "export", "gallery", "session"):
        q = q.with_for_update()
    owner_row = c.execute(q).mappings().first()
    if not owner_row:
        denied()
    if member and not c.scalar(
        sa.select(members.c.active).where(members.c.account == actor.uid)
    ):
        denied()
    if op == "password":
        if not check_password_hash(actor.password, d.get("current", "")):
            raise Problem("Incorrect current password.")
        pw = d.get("password")
        if not isinstance(pw, str) or not 10 <= len(pw) <= 128:
            raise Problem("Use at least 10 characters.")
        code = secrets.token_urlsafe(24)
        c.execute(
            users.update()
            .where(users.c.uid == actor.uid)
            .values(
                password=generate_password_hash(pw),
                epoch=users.c.epoch + 1,
                recovery=generate_password_hash(code),
            )
        )
        session.clear()
        return dict(code=code)
    if op == "session":
        return dict(name=actor.name, role=role)
    if pupil and op not in ("dashboard", "export"):
        denied()
    if teacher and op not in (
        "dashboard",
        "export",
        "lesson",
        "close",
        "mark",
        "recognize",
    ):
        denied()
    prefs = c.execute(sa.select(settings).where(owned(settings))).mappings().first()
    title = prefs.title if prefs else owner_row.name + "'s workspace"
    minimum = prefs.minimum if prefs else 75
    sq = sa.select(students).where(owned(students)).order_by(students.c.id)
    if pupil:
        sq = sq.where(students.c.id == int(scope))
    roster = {
        s.id: s for s in c.execute(sq).mappings() if not teacher or section(s) == scope
    }
    sections = sorted(set(section(s) for s in roster.values()))
    lq = (
        sa.select(lessons)
        .where(owned(lessons))
        .order_by(lessons.c.date.desc(), lessons.c.period.desc())
    )
    if teacher:
        lq = lq.where(lessons.c.section == scope)
    if pupil:
        lq = lq.where(
            lessons.c.key.in_(
                sa.select(marks.c.lesson).where(owned(marks), marks.c.id == int(scope))
            )
        )
    classes = {r.key: r for r in c.execute(lq).mappings()}

    def safe(row):
        return {k: v for k, v in row.items() if k not in ("uid", "created_by")}

    def history():
        q = sa.select(marks).where(owned(marks))
        if pupil:
            q = q.where(marks.c.id == int(scope))
        if teacher:
            q = q.where(marks.c.lesson.in_(list(classes)))
        rows = []
        for m in c.execute(q).mappings():
            lesson = classes.get(m.lesson)
            if lesson:
                rows.append(
                    dict(
                        **safe(m),
                        date=lesson.date,
                        section=lesson.section,
                        subject=lesson.subject,
                        period=lesson.period,
                        closed=lesson.closed,
                    )
                )
        if not teacher:
            old = sa.select(records).where(owned(records))
            if pupil:
                if int(scope) not in roster:
                    return rows
                old = old.where(
                    records.c.id == int(scope),
                    records.c.roll == roster[int(scope)].roll,
                )
            for r in c.execute(old).mappings():
                rows.append(
                    dict(
                        **safe(r),
                        lesson="",
                        method="Daily",
                        subject="Daily attendance",
                        section=section(roster[r.id])
                        if r.id in roster
                        else r.department,
                        period="",
                        closed=True,
                    )
                )
        return sorted(rows, key=lambda r: (r["date"], r["time"]), reverse=True)

    if op == "export":
        rows = history()
        for key in ("section", "subject", "department", "status", "lesson"):
            if d.get(key):
                rows = [r for r in rows if r[key] == d[key]]
        if d.get("student"):
            rows = [r for r in rows if r["id"] == student_id(d["student"])]
        if d.get("from"):
            rows = [r for r in rows if r["date"] >= date_iso(d["from"])]
        if d.get("to"):
            rows = [r for r in rows if r["date"] <= date_iso(d["to"])]
        return export_report(rows, title, d.get("format"))
    if op == "dashboard":
        result = dict(
            name=actor.name,
            email=actor.email,
            role=role,
            scope=scope,
            workspace=title,
            minimum=minimum,
            day=now().date().isoformat(),
            sections=sections,
            lessons=[safe(r) for r in classes.values()],
            records=history(),
            trained=bool(c.scalar(sa.select(models.c.uid).where(owned(models)))),
        )
        counts = (
            dict(
                c.execute(
                    sa.select(photos.c.id, sa.func.count())
                    .where(owned(photos))
                    .group_by(photos.c.id)
                ).all()
            )
            if admin
            else {}
        )
        result["students"] = [
            dict(
                s.info
                if admin or pupil
                else {"name": s.info["name"], "department": s.info["department"]},
                id=s.id,
                roll=s.roll,
                section=section(s),
                email=s.email if not teacher else "",
                version=s.version,
                samples=counts.get(s.id, 0),
            )
            for s in roster.values()
        ]
        if admin:
            result["members"] = [
                dict(
                    account=m.account,
                    role=m.role,
                    scope=m.scope,
                    name=m.name,
                    email=m.email,
                    active=m.active,
                )
                for m in c.execute(
                    sa.select(members, users.c.name, users.c.email)
                    .join(users, users.c.uid == members.c.account)
                    .where(scoped(members))
                ).mappings()
            ]
            result["pending"] = [
                dict(email=m.email, role=m.role, scope=m.scope)
                for m in c.execute(
                    sa.select(invites).where(
                        scoped(invites), invites.c.expires > int(time.time())
                    )
                ).mappings()
            ]
            result["events"] = [
                dict(actor=r.actor, action=r.action, stamp=r.stamp)
                for r in c.execute(
                    sa.select(events)
                    .where(scoped(events))
                    .order_by(events.c.event.desc())
                    .limit(30)
                ).mappings()
            ]
        return result
    if op == "settings":
        title = field(d, "title", 70)
        minimum = int(d["minimum"])
        if not 1 <= minimum <= 100:
            raise Problem("Choose a threshold from 1 to 100.")
        c.execute(settings.delete().where(owned(settings)))
        c.execute(settings.insert().values(uid=uid, title=title, minimum=minimum))
        log("Updated workspace settings")
        return {}
    if op == "invite":
        target = field(d, "role")
        value = field(d, "scope", 200)
        if target == "teacher" and value in sections:
            addr = email(d)
        elif target == "student" and student_id(value) in roster:
            addr = roster[int(value)].email
            value = str(int(value))
        else:
            denied()
        if c.scalar(sa.select(users.c.uid).where(users.c.email == addr)):
            raise Problem(
                "This email already has an account. Use a different email or restore access."
            )
        token = secrets.token_urlsafe(32)
        c.execute(invites.delete().where(scoped(invites), invites.c.email == addr))
        c.execute(
            invites.insert().values(
                digest=digest(token),
                workspace=uid,
                email=addr,
                role=target,
                scope=value,
                expires=int(time.time()) + 172800,
            )
        )
        log("Created " + target + " invitation")
        return dict(token=token, email=addr)
    if op == "cancel":
        c.execute(invites.delete().where(scoped(invites), invites.c.email == email(d)))
        log("Cancelled an invitation")
        return {}
    if op == "toggle":
        account = int(d["account"])
        m = (
            c.execute(
                sa.select(members).where(scoped(members), members.c.account == account)
            )
            .mappings()
            .first()
        )
        if not m:
            denied()
        if m.active:
            revoke(account)
        else:
            if m.role == "student" and (
                int(m.scope) not in roster
                or roster[int(m.scope)].email
                != c.scalar(sa.select(users.c.email).where(users.c.uid == account))
            ):
                denied()
            c.execute(
                members.update().where(members.c.account == account).values(active=True)
            )
        log(("Suspended " if m.active else "Restored ") + m.role + " access")
        return {}
    if op == "lesson":
        group = field(d, "section", 200)
        if group not in sections:
            denied()
        day = date_iso(field(d, "date"))
        if day > now().date().isoformat():
            raise Problem("Choose today or a past date.")
        key = secrets.token_hex(12)
        subject = field(d, "subject", 65)
        period = field(d, "period", 24)
        c.execute(
            lessons.insert().values(
                uid=uid,
                key=key,
                section=group,
                date=day,
                subject=subject,
                period=period,
                created_by=actor.uid,
            )
        )
        c.execute(
            marks.insert(),
            [
                dict(
                    uid=uid,
                    lesson=key,
                    id=s.id,
                    name=s.info["name"],
                    roll=s.roll,
                    department=s.info["department"],
                    status="Pending",
                    time="",
                    method="",
                )
                for s in roster.values()
                if section(s) == group
            ],
        )
        log("Started " + subject + " · " + group)
        return {"key": key}
    if op in ("close", "mark", "recognize", "reopen"):
        key = field(d, "lesson")
        lesson = classes.get(key)
        if not lesson:
            denied()
        where = owned(marks) & (marks.c.lesson == key)
        stamp = now().strftime("%H:%M:%S")
        if op == "reopen":
            c.execute(
                lessons.update()
                .where(owned(lessons), lessons.c.key == key)
                .values(closed=False)
            )
            log("Reopened " + lesson.subject + " · " + lesson.date)
            return {}
        if lesson.closed:
            raise Problem("This session has been closed. Ask an admin to reopen it.")
        if op == "close":
            c.execute(
                marks.update()
                .where(where, marks.c.status == "Pending")
                .values(
                    status="Absent",
                    time=stamp,
                    method="Close",
                    version=marks.c.version + 1,
                )
            )
            c.execute(
                lessons.update()
                .where(owned(lessons), lessons.c.key == key)
                .values(closed=True)
            )
            log("Closed " + lesson.subject + " · " + lesson.section)
            return {}
        if op == "recognize":
            if lesson.date != now().date().isoformat():
                raise Problem("Camera check-in is only available for today.")
            if not c.scalar(sa.select(models.c.uid).where(owned(models))):
                dispatch(c, "train", {}, owner_row)
            return challenge(c, d, owner_row, where, key)
        i = student_id(d["id"])
        status = field(d, "status")
        if status not in ("Present", "Absent", "Pending"):
            raise Problem("Invalid attendance status.")
        method = "Manual"
        if d.get("face"):
            proof = session.pop("proof", None)
            if (
                not proof
                or proof[:2] != [key, i]
                or proof[2] < time.time()
                or status != "Present"
            ):
                raise Problem("Scan expired. Try again.")
            method = "Face"
        if not c.execute(
            marks.update()
            .where(where, marks.c.id == i, marks.c.version == int(d["version"]))
            .values(
                status=status,
                time=stamp if status != "Pending" else "",
                method=method,
                version=marks.c.version + 1,
            )
        ).rowcount:
            raise Problem("This record changed. Refresh the session.", 409)
        log(f"{lesson.subject} · ID {i} · {status} ({method})")
        return {}
    if op == "remove_account":
        if not check_password_hash(actor.password, d.get("password", "")):
            raise Problem("Incorrect password.")
        linked = list(c.scalars(sa.select(members.c.account).where(scoped(members))))
        for t in (members, invites, events):
            c.execute(t.delete().where(scoped(t)))
        for t in (settings, marks, lessons):
            c.execute(t.delete().where(owned(t)))
        if linked:
            c.execute(users.delete().where(users.c.uid.in_(linked)))
        return dispatch(c, op, d, owner_row)
    if op in ("add", "update", "delete"):
        i = student_id(d.get("id"))
        if op == "add" and (
            c.scalar(sa.select(marks.c.id).where(owned(marks), marks.c.id == i))
            or c.scalar(
                sa.select(records.c.id).where(owned(records), records.c.id == i)
            )
        ):
            raise Problem("This ID already has an attendance history. Use a new ID.")
        if (
            op in ("update", "delete")
            and i in roster
            and (op == "delete" or email(d) != roster[i].email)
        ):
            c.execute(
                invites.delete().where(
                    scoped(invites),
                    invites.c.role == "student",
                    invites.c.scope == str(i),
                )
            )
            for account in c.scalars(
                sa.select(members.c.account).where(
                    scoped(members),
                    members.c.role == "student",
                    members.c.scope == str(i),
                )
            ):
                revoke(account)
        if op == "delete" and i in roster and roster[i].version != int(d["version"]):
            raise Problem("Student changed. Refresh first.")
        log(op.capitalize() + " student · ID " + str(i))
    if op in (
        "add",
        "update",
        "delete",
        "clear",
        "capture",
        "gallery",
        "train",
        "import",
        "attendance",
    ):
        if op == "attendance" and not d.get("original"):
            raise Problem("Start a class session for new attendance.")
        if op in ("import", "attendance", "train", "clear"):
            log(
                {
                    "import": "Imported daily CSV",
                    "attendance": "Corrected daily record",
                    "train": "Trained face model",
                    "clear": "Deleted samples",
                }[op]
            )
        return dispatch(c, op, d, owner_row)
    denied()


def challenge(c, d, user, where, key):
    def owned(t):
        return t.c.uid == user.uid

    if d.get("restart") == "1":
        session.pop("motion", None)
        session.pop("proof", None)

    captured = face_frame(False)
    if captured is None:
        return {"message": "Show one face in good light."}
    crop, center = captured
    model = c.scalar(sa.select(models.c.classifier).where(owned(models)))
    if not model:
        raise Problem("Train Data first, then start recognition.")
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "classifier.xml"
        path.write_bytes(zlib.decompress(model))
        clf = cv2.face.LBPHFaceRecognizer_create()
        clf.read(str(path))
    i, confidence = predict_face(clf, cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY))
    if confidence <= 77:
        return {"message": "Unknown Face"}

    row = c.execute(sa.select(marks).where(where, marks.c.id == i)).mappings().first()
    if not row:
        return {"message": "No matching student in this class."}
    if row.status == "Present":
        return {"message": row.name + " is already present.", "done": True}
    state = session.get("motion")
    if not state or state[:2] != [key, i] or state[2] < time.time():
        if abs(center - 0.5) > 0.13:
            return {"message": "Center your face in the camera."}
        state = [key, i, time.time() + 18, center, secrets.choice([-1, 1])]
        session["motion"] = state
    if (center - state[3]) * state[4] < 0.105:
        return {
            "message": "Move your face a little to the "
            + ("left" if state[4] > 0 else "right")
            + " on screen."
        }
    session.pop("motion", None)
    session["proof"] = [key, i, time.time() + 45]
    return dict(match=True, id=i, name=row.name, roll=row.roll, version=row.version)


@app.post("/api/system")
def system():
    global ready
    if request.headers.get("X-Attendance") != "1":
        raise Problem("Invalid request.", 403)
    if db is None or not app.secret_key:
        raise Problem("Database and session configuration required.", 503)
    if not ready:
        with init_lock:
            if not ready:
                with db.begin() as c:
                    if c.dialect.name == "postgresql":
                        c.execute(sa.text("SELECT pg_advisory_xact_lock(7236148)"))
                    meta.create_all(c)
                ready = True
    d = request.get_json() if request.is_json else request.form
    op = d.get("action")
    if op == "logout":
        session.clear()
        return {}
    try:
        auth = op in ("login", "register", "recover")
        if auth:
            bucket = limit_auth(d)
        with db.begin() as c:
            if auth:
                result = authenticate(c, op, d)
                c.execute(throttle.delete().where(throttle.c.bucket == bucket))
                return result
            if not session.get("uid"):
                raise Problem("Please log in.", 401)
            query = sa.select(users).where(users.c.uid == session["uid"])
            user = c.execute(query).mappings().first()
            if not user or user.epoch != session.get("epoch"):
                raise Problem("Please log in again.", 401)
            return portal(c, op, d, user)
    except (KeyError, ValueError, TypeError, csv.Error):
        raise Problem("Check your fields, date, time and file format.")


if __name__ == "__main__" and local:
    from flask import send_from_directory

    @app.get("/")
    @app.get("/<path:name>")
    def static_site(name="index.html"):
        return send_from_directory(root / "public", name)

    app.run("127.0.0.1", port=int(os.getenv("PORT", "5187")))

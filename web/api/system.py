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
from flask import Flask, Response, request, session
from werkzeug.security import check_password_hash, generate_password_hash

from recognizer import prepare_face, train_classifier, predict_face

root = Path(__file__).resolve().parents[1]
app = Flask(__name__, static_folder=None)
local = os.getenv("LOCAL_TEST") == "1" and not os.getenv("VERCEL")
app.config.update(
    SECRET_KEY=os.getenv("SESSION_SECRET") or (secrets.token_hex(32) if local else None),
    SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SECURE=not local,
    SESSION_COOKIE_SAMESITE="Strict", PERMANENT_SESSION_LIFETIME=timedelta(hours=8),
    MAX_CONTENT_LENGTH=3_000_000,
)
url = os.getenv("DATABASE_URL") or ("sqlite:///local.db" if local else "")
url = re.sub("^postgres(ql)?://", "postgresql+psycopg://", url)
db = sa.create_engine(url, pool_pre_ping=True, pool_size=2, max_overflow=3) if url else None
meta = sa.MetaData()
C, I, S, B = sa.Column, sa.Integer, sa.String, sa.LargeBinary
users = sa.Table("fr_users",meta,C("uid",I,primary_key=True),C("email",S,unique=True),
    C("name",S),C("password",S),C("recovery",S),C("epoch",I,default=0),C("revision",I,default=0))
def owner():
    return C("uid",I,sa.ForeignKey("fr_users.uid"),primary_key=True)
def sid():
    return C("id",I,primary_key=True,autoincrement=False)
students = sa.Table("fr_students",meta,owner(),sid(),C("roll",S),C("email",S),C("info",sa.JSON),
    C("version",I,default=1),sa.UniqueConstraint("uid","roll"),sa.UniqueConstraint("uid","email"))
photos = sa.Table("fr_photos",meta,owner(),sid(),C("num",I,primary_key=True,autoincrement=False),C("jpg",B))
models = sa.Table("fr_models",meta,owner(),C("classifier",B))
records = sa.Table("fr_attendance",meta,owner(),sid(),C("date",S,primary_key=True),
    C("roll",S), C("name",S), C("department",S), C("time",S), C("status",S))
ready = False
init_lock = Lock()
cv2.setNumThreads(1)
IST = timezone(timedelta(hours=5, minutes=30))


class Problem(Exception):
    def __init__(self, msg, code=400):
        self.msg, self.code = msg, code


@app.errorhandler(Problem)
def problem(e):
    return {"error":e.msg}, e.code


@app.errorhandler(sa.exc.IntegrityError)
def duplicate(e):
    return {"error":"This ID, roll number, email or daily attendance entry already exists."},409


@app.errorhandler(sa.exc.SQLAlchemyError)
def unavailable(e):
    return {"error":"Database unavailable. Check the database connection and try again."},503


@app.after_request
def private(r):
    r.headers["Cache-Control"]="private, no-store"
    return r


def field(data,k,n=100):
    v=data.get(k)
    if not isinstance(v,str) or not 0<len(v.strip())<=n:
        raise Problem("Check field: "+k)
    return v.strip()


def email(data):
    addr=field(data,"email",150).lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+",addr):
        raise Problem("Enter a valid email address.")
    return addr


def student_id(v):
    if not re.fullmatch("[0-9]{1,9}",str(v)) or int(v)<1:
        raise Problem("Use a positive student ID of up to nine digits.")
    return int(v)


def authenticate(c,op,d):
    addr=email(d)
    pw=d.get("password","")
    if not isinstance(pw,str) or not 8<=len(pw)<=128:
        raise Problem("Use 8 to 128 characters for your password.")
    if op in ("register","recover"):
        code=secrets.token_urlsafe(20)
        values=dict(password=generate_password_hash(pw),recovery=generate_password_hash(code))
        if op=="register":
            c.execute(users.insert().values(name=field(d,"name"),email=addr,**values))
        else:
            user=c.execute(sa.select(users).where(users.c.email==addr).with_for_update()).mappings().first()
            if not user or not check_password_hash(user.recovery,field(d,"code")):
                raise Problem("Invalid email or recovery key.")
            c.execute(users.update().where(users.c.email==addr).values(epoch=users.c.epoch+1,**values))
        session.clear()
        return {"code":code}
    user=c.execute(sa.select(users).where(users.c.email==addr)).mappings().first()
    if not user or not check_password_hash(user.password,pw):
        raise Problem("Invalid email or password.",401)
    session.clear()
    session.permanent=True
    session.update(uid=user.uid,epoch=user.epoch)
    return {"name":user.name}


def face_frame(enrolling):
    raw=request.files.get("frame")
    if not raw:
        raise Problem("No camera frame received.")
    data=raw.read(500001)
    if len(data)>500000 or not data.startswith(b"\xff\xd8"):
        raise Problem("Invalid camera frame.")
    frame=cv2.imdecode(np.frombuffer(data,np.uint8),cv2.IMREAD_COLOR)
    if frame is None or max(frame.shape)>1280:
        raise Problem("Use a camera frame up to 1280 pixels.")
    cascade=cv2.CascadeClassifier(str(root/"api"/"haarcascade_frontalface_default.xml"))
    gray=cv2.cvtColor(frame,cv2.COLOR_BGR2GRAY)
    boxes=cascade.detectMultiScale(gray,1.3 if enrolling else 1.1,5 if enrolling else 10,minSize=(70,70))
    if len(boxes)!=1:
        return None
    x,y,w,h=boxes[0]
    return prepare_face(frame[y:y+h,x:x+w])


def date_iso(s):
    for fmt in ("%Y-%m-%d","%d/%m/%Y","%d-%m-%Y"):
        try:
            return datetime.strptime(s,fmt).date().isoformat()
        except ValueError:
            pass
    raise Problem("Use DD/MM/YYYY or YYYY-MM-DD for dates.")


def attendance_row(d):
    status=field(d,"status").title()
    if status not in ("Present","Absent"):
        raise Problem("Choose Present or Absent.")
    return dict(id=student_id(d.get("id")),roll=field(d,"roll",20),name=field(d,"name"),
        department=field(d,"department"),date=date_iso(field(d,"date")),
        time=datetime.strptime(field(d,"time"),"%H:%M:%S").strftime("%H:%M:%S"),status=status)


def import_csv(c,uid):
    text=request.files["csv"].read().decode("utf-8-sig")
    count=0
    for row in csv.reader(io.StringIO(text),strict=True):
        if not row or not any(x.strip() for x in row):
            continue
        if not count and row[0].lower().strip() in ("id","student id","attendance id"):
            continue
        if len(row)!=7:
            raise Problem("Expected seven columns per attendance record.")
        i,r,n,dept,day,t,status=[x.strip() for x in row]
        if ":" in day:
            day,t=t,day
        values=attendance_row(dict(id=i,roll=r,name=n,department=dept,date=day,time=t,status=status))
        c.execute(records.insert().values(uid=uid,**values))
        count+=1
        if count>2000:
            raise Problem("Import up to 2,000 rows at a time.")
    if not count:
        raise Problem("No attendance rows found.")
    return {"count":count}


def dispatch(c,op,d,user):
    uid=user.uid
    def owned(table):
        return table.c.uid==uid
    def one(table):
        return owned(table) & (table.c.id==i)
    def invalidate():
        c.execute(models.delete().where(owned(models)))
        c.execute(users.update().where(owned(users)).values(revision=users.c.revision+1))
    if op=="session":
        return {"name":user.name}
    if op=="remove_account":
        if not check_password_hash(user.password, d.get("password","")):
            raise Problem("Incorrect password.")
        for table in (records, models, photos, students, users):
            c.execute(table.delete().where(owned(table)))
        session.clear()
        return {}
    if op=="students":
        counts=dict(c.execute(sa.select(photos.c.id,sa.func.count()).where(owned(photos)).group_by(photos.c.id)).all())
        rows=c.execute(sa.select(students).where(owned(students)).order_by(students.c.id)).mappings()
        return {"items":[dict(s.info,id=s.id,roll=s.roll,email=s.email,version=s.version,samples=counts.get(s.id,0)) for s in rows],
                "trained":bool(c.scalar(sa.select(models.c.uid).where(owned(models))))}
    if op=="records":
        rows=c.execute(sa.select(records).where(owned(records)).order_by(records.c.date.desc(),records.c.time.desc())).mappings()
        return {"items":[{k:v for k,v in r.items() if k!="uid"} for r in rows]}
    if op=="import":
        return import_csv(c,uid)
    if op=="attendance":
        values=attendance_row(d)
        old=d.get("original")
        if old:
            where=owned(records)
            for key,val in attendance_row(old).items():
                where &= records.c[key]==val
            if not c.execute(records.update().where(where).values(**values)).rowcount:
                raise Problem("Attendance changed on another device. Refresh first.",409)
        else:
            c.execute(records.insert().values(uid=uid,**values))
        return {}
    if op=="train":
        rows=c.execute(sa.select(photos.c.id,photos.c.jpg).where(owned(photos)))
        faces,labels=[],[]
        for label,jpg in rows:
            faces.append(cv2.imdecode(np.frombuffer(jpg,np.uint8),cv2.IMREAD_GRAYSCALE))
            labels.append(label)
        if not faces:
            raise Problem("No valid training images found. Take photo samples first.")
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/"classifier.xml"
            train_classifier(faces,labels,path)
            model=zlib.compress(path.read_bytes(),1)
        c.execute(models.delete().where(owned(models)))
        c.execute(models.insert().values(uid=uid,classifier=model))
        return {"count":len(labels),"students":len(set(labels))}
    if op=="recognize":
        crop=face_frame(False)
        if crop is None:
            return {"message":"Show one face in good light."}
        model=c.scalar(sa.select(models.c.classifier).where(owned(models)))
        if not model:
            raise Problem("Train Data first, then start recognition.")
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/"classifier.xml"
            path.write_bytes(zlib.decompress(model))
            clf=cv2.face.LBPHFaceRecognizer_create()
            clf.read(str(path))
        i,confidence=predict_face(clf,cv2.cvtColor(crop,cv2.COLOR_BGR2GRAY))
        if confidence<=77:
            return {"message":"Unknown Face"}
        s=c.execute(sa.select(students).where(one(students))).mappings().first()
        if not s:
            raise Problem("Retrain the dataset.")
        now=datetime.now(IST)
        day=now.date().isoformat()
        where=one(records)&(records.c.date==day)
        status=c.scalar(sa.select(records.c.status).where(where))
        if not status:
            c.execute(records.insert().values(uid=uid,id=i,roll=s.roll,name=s.info["name"],
                department=s.info["department"],date=day,time=now.strftime("%H:%M:%S"),status="Present"))
        return {"message":f"ID: {i} · {s.info['name']} · Roll: {s.roll} · {s.info['department']} — "+
                ("Already marked "+status if status else "Present"),"match":True}
    i=student_id(d.get("id"))
    if op in ("add","update"):
        info={k:field(d,k) for k in ("name","phone","gender","department","course","year","semester","dob")}
        info["address"]=str(d.get("address",""))[:500]
        if not re.fullmatch("[0-9]{10}",info["phone"]) or date_iso(info["dob"])>datetime.now().date().isoformat():
            raise Problem("Check date of birth and ten-digit phone number.")
        values=dict(roll=field(d,"roll",20),email=email(d),info=info)
        if op=="add":
            c.execute(students.insert().values(uid=uid,id=i,**values))
        elif not c.execute(students.update().where(one(students),students.c.version==int(d["version"])).values(version=students.c.version+1,**values)).rowcount:
            raise Problem("Student changed on another device. Refresh first.",409)
        return {}
    s=c.execute(sa.select(students).where(one(students))).mappings().first()
    if not s:
        raise Problem("Save or select a student first.")
    if op=="delete":
        c.execute(students.delete().where(one(students)))
        c.execute(photos.delete().where(one(photos)))
        invalidate()
        return {}
    if op=="clear":
        c.execute(photos.delete().where(one(photos)))
        invalidate()
        return {}
    if op=="gallery":
        page=max(0,int(d.get("page",0)))
        rows=c.execute(sa.select(photos).where(one(photos)).order_by(photos.c.num).offset(page*6).limit(6))
        return {"items":[dict(num=r.num,image=base64.b64encode(r.jpg).decode()) for r in rows]}
    if op=="capture":
        crop=face_frame(True)
        if crop is None:
            return {"message":"Show one face in good light."}
        n=(c.scalar(sa.select(sa.func.max(photos.c.num)).where(one(photos))) or 0)+1
        if n>100:
            raise Problem("100 samples saved. Clear this student's photos to retake them.")
        jpg=cv2.imencode(".jpg",crop,[cv2.IMWRITE_JPEG_QUALITY,90])[1].tobytes()
        c.execute(photos.insert().values(uid=uid,id=i,num=n,jpg=jpg))
        invalidate()
        return {"count":n}
    raise Problem("Unknown operation.")


@app.post("/api/system")
def system():
    global ready
    if request.headers.get("X-Attendance")!="1":
        raise Problem("Invalid request.",403)
    if db is None or not app.secret_key:
        raise Problem("Database and session configuration required.",503)
    if not ready:
        with init_lock:
            if not ready:
                with db.begin() as c:
                    if c.dialect.name=="postgresql":
                        c.execute(sa.text("SELECT pg_advisory_xact_lock(7236148)"))
                    meta.create_all(c)
                ready=True
    d=request.get_json() if request.is_json else request.form
    op=d.get("action")
    if op=="logout":
        session.clear()
        return {}
    try:
        with db.begin() as c:
            if op in ("login","register","recover"):
                return authenticate(c,op,d)
            if not session.get("uid"):
                raise Problem("Please log in.",401)
            query=sa.select(users).where(users.c.uid==session["uid"])
            if op not in ("students","records","session","gallery"):
                query=query.with_for_update()
            user=c.execute(query).mappings().first()
            if not user or user.epoch!=session.get("epoch"):
                raise Problem("Please log in again.",401)
            return dispatch(c,op,d,user)
    except (KeyError,ValueError,TypeError,csv.Error):
        raise Problem("Check your fields, date, time and file format.")


if __name__=="__main__" and local:
    from flask import send_from_directory
    @app.get("/")
    @app.get("/<path:name>")
    def static_site(name="index.html"):
        return send_from_directory(root/"public",name)
    app.run("127.0.0.1",port=int(os.getenv("PORT","5187")))

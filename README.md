# FaceAttend · Face Recognition Attendance System

[Open FaceAttend](https://attendance-system-omega-ten.vercel.app/)

[Admin portal](https://attendance-system-omega-ten.vercel.app/admin) · [Teacher portal](https://attendance-system-omega-ten.vercel.app/teacher) · [Student portal](https://attendance-system-omega-ten.vercel.app/student)

The web application uses Flask, PostgreSQL, OpenCV and a responsive browser interface. The desktop Tkinter app retains its original LBPH pipeline. The web [face engine](web/face_engine.py) uses [OpenCV Zoo YuNet](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet) for detection and [SFace](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_recognition_sface) for aligned face features. Model files and licenses are bundled in web/weights. No external recognition service receives camera frames.

## Roles and setup

| Role | Access |
| --- | --- |
| Admin | Manages one workspace, its students, face samples, classes, invitations, settings, sessions and reports |
| Teacher | Takes and closes attendance for one assigned class and reviews its reports |
| Student | Views their own profile, marks and reports |

Existing accounts remain administrators of their own workspaces. An administrator invitation creates a new empty workspace. Each email can have one account. Registration requires a private single-use invitation. Save your recovery key when activating your account. Use it with Forgot password to recover access. Changing your password also rotates your recovery key.

1. In **Settings**, name your institution and choose the attendance target. It starts at 75%.
2. Save a course, department, unique section, semester and subjects in **Courses & classes**. Under **Students**, select that course to add a student with a unique ID, roll and email. Use the same class name for everyone in a section. A class name is also an access boundary. Keep names distinct across cohorts.
3. Under **People & access**, invite a teacher to a class or a student to their own profile. Send each link privately to its intended recipient. Invitations expire in 48 hours. The app does not send email. Cancel pending invitations or suspend active members here.
4. Open **Attendance → Start session**. Choose a date, class, subject and period. This captures the current class roster. Mark students individually or use the camera for today's session.
5. Review the register before closing. Remaining pending entries become absent. Admins can reopen a session to correct errors. Times are in IST. Refresh to see another device's latest changes.
6. In **Reports**, filter and export PDF, Excel or CSV. The rate is present divided by present plus absent, excluding pending marks. The overview shows a seven-day trend and flags students below the target in the portal. Previous daily records remain in the archive. The archive imports seven-column legacy CSV files in ID, roll, name, department, date, time and status order.

## Face enrollment and privacy

1. With permission, an administrator opens **Students → Enroll face** or follows the prompt after saving a new student. Use **Open camera** and vary your angle slightly. Save at least three clear samples of the same person. Each accepted crop is saved immediately and its preview is displayed. Only the admin has the enrollment photo fallback.
2. If video stays blank, uncover the lens, close other camera apps, select another device and allow camera access in a regular HTTPS browser. Use the enrollment fallback on a phone if needed. Review or remove samples from the student profile. Deleting a student retains historical marks.
3. In the room, an administrator or assigned teacher opens **Attendance → Start session → Classroom scanner** on a staff-controlled device. Use only for today's class. Supervise one participant at a time. The student looks ahead, turns slightly as requested, then looks straight again. The server marks a confident match Present automatically and leaves existing marks unchanged. The teacher reviews exceptions and can correct a mark manually.
4. A scanner expires after ten minutes. Opening a new scanner for the same session replaces the previous one. Close the session to stop scanning and mark remaining pending students absent. The student portal cannot start scanners, submit frames or edit the register. Visiting a staff URL does not grant staff privileges.

The camera sends frames to the application's server over HTTPS. The database stores cropped enrollment samples, face features, attendance and activity logs. Existing samples are indexed when a staff member starts a scanner. Older or poor-quality images may need fresh enrollment. The head-turn prompt is a basic movement check. It cannot establish physical location or reliably prevent spoofing, replay, or inaccurate recognition. Staff must keep the device under supervision, inspect the register, and provide manual attendance where appropriate.

This project is intended for small classes and supervised pilots. Registration uses invitation links without separate email verification. Review identity verification, consent, data retention, backups, recognition accuracy, accessibility and load limits with your institution before a wider rollout. Never publish credentials, face samples or access links.

## Run and test

Vercel builds the **web** directory of the **main** branch using the Other preset. Use Python 3.12 and [requirements.txt](web/requirements.txt). Production needs a pooled PostgreSQL DATABASE_URL and a random SESSION_SECRET in Vercel. Startup creates missing tables without clearing existing data.

Local development in PowerShell from the repository root:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r web/requirements.txt
.\.venv\Scripts\python.exe tests/test_portal.py
Set-Location web
$env:LOCAL_TEST = "1"
..\.venv\Scripts\python.exe -m api.system
```

Open http://127.0.0.1:5187. With DATABASE_URL unset, local test mode uses web/local.db. Run the isolated role and report tests with the command above. The desktop entry point is login.py and uses the original Tkinter and MySQL dependencies with MYSQL_PASSWORD in the environment.

The browser assets include locally hosted [Inter](web/public/Inter-LICENSE.txt) and [Lucide](web/public/Lucide-LICENSE.txt).

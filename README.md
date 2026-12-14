# FaceAttend · Face Recognition Attendance System

[Open FaceAttend](https://attendance-system-omega-ten.vercel.app/)

The [web app](web/) and the original Tkinter desktop application share [OpenCV LBPH training and prediction](web/recognizer.py). The web app runs on Flask, PostgreSQL and Vercel with a responsive browser interface.

## Roles and setup

| Role | Access |
| --- | --- |
| Admin | Manages one workspace, its students, face samples, classes, invitations, settings, sessions and reports |
| Teacher | Takes and closes attendance for one assigned class and reviews its reports |
| Student | Views their own profile, marks and reports |

Existing accounts remain administrators of their own workspaces. An administrator invitation creates a new empty workspace. Each email can have one account. Registration requires a private single-use invitation. Save your recovery key when activating your account. Use it with Forgot password to recover access. Changing your password also rotates your recovery key.

1. In **Settings**, name your institution and choose the attendance target. It starts at 75%.
2. Under **Students**, add a student with a unique ID, roll and email. Use the same class name for everyone in a section. A class name is also an access boundary. Keep names distinct across cohorts.
3. Under **People & access**, invite a teacher to a class or a student to their own profile. Send each link privately to its intended recipient. Invitations expire in 48 hours. The app does not send email. Cancel pending invitations or suspend active members here.
4. Open **Attendance → Start session**. Choose a date, class, subject and period. This captures the current class roster. Mark students individually or use the camera for today's session.
5. Review the register before closing. Remaining pending entries become absent. Admins can reopen a session to correct errors. Times are in IST. Refresh to see another device's latest changes.
6. In **Reports**, filter and export PDF, Excel or CSV. The rate is present divided by present plus absent, excluding pending marks. The overview shows a seven-day trend and flags students below the target in the portal. Previous daily records remain in the archive. The archive imports seven-column legacy CSV files in ID, roll, name, department, date, time and status order.

## Face enrollment and privacy

With the participant's permission, choose **Students → Profile → Capture face**. Up to eight cropped samples are collected per batch. The server trains automatically on completion or at the next scan if samples change. Samples can be reviewed and deleted from the profile. Deleting a student retains historical records.

For a face check-in, a staff member starts the camera, asks the participant to follow the randomized movement prompt and checks the proposed match before confirming. This is a basic movement check. It cannot reliably prevent spoofing or incorrect matches. Manual attendance is available. Camera frames are sent to the server. Enrollment samples and the compressed classifier are stored in the workspace database.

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

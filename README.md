# Face Recognition Attendance System

[Open the live app](https://attendance-system-omega-ten.vercel.app)

The original Tkinter desktop app and the [web app](web/) share the same artwork and [OpenCV recognition code](web/recognizer.py). Both prepare face samples, train an LBPH classifier and recognize students to record attendance.

## Use the web app

1. Choose **Create New Account**, register with a password of at least eight characters, and store the recovery key privately. Forgot Password uses this key and replaces it after each reset.
2. Sign in. Use the same account on other devices. A different account has a separate roster. The original local MySQL database, local photos and existing classifier were not included in the repository or uploaded.
3. In **Student Details**, fill in the course and student details. Save, then click **Take Photo Sample**. Get permission before using the camera. Capture a variety of clear, well-lit angles. Choose **Done** to stop before the 100-sample maximum.
4. Check the cropped samples in **Photos**. Select **Train Data** and press **TRAIN DATA**. Train again after changes to the dataset.
5. Open **Face Detection**. Obtain permission and start recognition. Show one face at a time. A match above the original threshold marks attendance automatically and stops the camera. Start again for the next student. The system stores one record per student per day in India Standard Time.
6. In **Attendance**, refresh to see changes from another device. Select a row to correct it, or enter a record manually. CSV export uses ID, roll, name, department, DD/MM/YYYY, HH:MM:SS, status. Import also accepts time before date. Avoid duplicate student/date pairs. Imports are transactional.
7. Use **Exit** to sign out. **About → Manage my account** lets you delete the entire account with its password.

## Privacy and limitations

Camera frames go to the Python function over HTTPS. Only enrollment saves cropped samples. Neon PostgreSQL stores the account's records, samples and compressed classifier. Photos can be cleared per student. Deleting a student retains attendance history. Recognition can give false matches and has no liveness detection. Check attendance manually before relying on it. This is a small-class project, with no email ownership verification. Use test data until privacy, consent, retention, abuse prevention and accuracy have been reviewed for your institution.

## Deployment and maintenance

Vercel deploys the `web/` directory of this repository's `main` branch to the [live site](https://attendance-system-omega-ten.vercel.app). Keep the Root Directory set to `web` and the framework preset set to **Other**. Check the deployment status in the Vercel project after pushing changes.

Production uses Python 3.12, the packages in [requirements.txt](web/requirements.txt), a pooled PostgreSQL `DATABASE_URL` and a random `SESSION_SECRET`. Set both variables in Vercel. The application creates its own tables. Do not commit environment files or database credentials.

For local testing in PowerShell with Python 3.12 installed, run the following from the project root.

```powershell
Set-Location web
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:LOCAL_TEST = "1"
.\.venv\Scripts\python.exe -m api.system
```

Open http://127.0.0.1:5187. With no DATABASE_URL set, this test mode uses web/local.db. It is disabled on Vercel. The separate desktop program still requires the original Tkinter, MySQL and desktop dependencies. Set MYSQL_PASSWORD in the desktop environment before running login.py. Rotate any previously published database password.

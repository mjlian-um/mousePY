@echo off
rem MouseHub launcher (Windows). First run sets itself up (needs Python 3.9+ and internet once); later runs just start the app.
cd /d "%~dp0"
if not exist ".venv\Scripts\pythonw.exe" (
  echo First run: setting up MouseHub, this takes a minute...
  python -m venv .venv
  if errorlevel 1 (
    echo Python was not found. Install Python from python.org ^(tick "Add python.exe to PATH"^), then run this again.
    pause
    exit /b 1
  )
  ".venv\Scripts\python.exe" -m pip install --quiet -r host\requirements.txt
  if errorlevel 1 (
    echo Could not install the components. Check your internet connection and run this again.
    pause
    exit /b 1
  )
)
start "" ".venv\Scripts\pythonw.exe" host\app.py

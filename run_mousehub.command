#!/bin/bash
# MouseHub launcher (macOS). First run sets itself up (needs Python 3 and internet once); later runs just start the app.
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then
  echo "First run: setting up MouseHub, this takes a minute..."
  python3 -m venv .venv || { echo "Python 3 was not found. Install it from python.org, then run this again."; read -n 1 -s -r -p "Press any key"; exit 1; }
  .venv/bin/python -m pip install --quiet -r host/requirements.txt || { echo "Could not install the components. Check your internet connection."; read -n 1 -s -r -p "Press any key"; exit 1; }
fi
exec .venv/bin/python host/app.py

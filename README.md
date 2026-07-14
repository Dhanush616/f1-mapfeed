# F1 Mapfeed

F1 Mapfeed is an interactive Formula 1 telemetry replay app. It uses FastF1 to load session data, precomputes race telemetry into cached files, and serves a browser UI for replaying laps, watching the leaderboard, and inspecting telemetry and race control messages.

## Features

- Loads schedules and session metadata from FastF1
- Computes and caches telemetry frames for faster replay on later loads
- Serves a single-page frontend with replay controls, telemetry, leaderboard, and weather panels
- Reuses generated data from `computed_data/` and local FastF1 cache files

## Project Structure

- `src/` contains the telemetry and data-processing code
- `web/backend/` contains the FastAPI server and Python dependencies
- `web/frontend/` contains the static browser UI
- `computed_data/` stores generated session pickle files and is ignored by git

## Run Locally

1. Open a terminal in `web/backend`
2. Install dependencies with `pip install -r requirements.txt`
3. Start the API and static file server with `python main.py`
4. Open `http://127.0.0.1:8000` in your browser

## What Gets Uploaded

Only source files, configuration, and documentation should be committed. Generated telemetry caches, Python bytecode, local virtual environments, frontend build output, and other machine-specific files are excluded through `.gitignore`.

## Notes

- The first time you load a session, FastF1 may need to download and compute telemetry, so startup can take a while.
- After the first run, the cached pickle files make later loads much faster.
- If you change the frontend or backend, you usually do not need to regenerate the cached session data unless the telemetry format changes.
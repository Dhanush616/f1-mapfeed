# F1 Race Replay

F1 Race Replay is an interactive Formula 1 telemetry viewer with a Python backend and a browser-based frontend.

## What it does

- Loads F1 session data through FastF1
- Computes and caches telemetry frames
- Serves a web UI for replaying sessions, viewing the leaderboard, telemetry, and race control messages

## Project Layout

- `src/` contains the data processing code
- `web/backend/` contains the FastAPI server
- `web/frontend/` contains the browser UI

## Run the Project

1. Open a terminal in `web/backend`
2. Install dependencies with `pip install -r requirements.txt`
3. Start the server with `python main.py`
4. Open `http://127.0.0.1:8000` in your browser

## Notes

- The first load of a session may take a while because telemetry data has to be computed and cached.
- Later loads are much faster because the generated data is reused.
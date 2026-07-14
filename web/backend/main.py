import sys
import os
import json
import pickle
import threading
import logging
import math
from pathlib import Path
from typing import Optional, Dict

# ── Path resolution ──────────────────────────────────────────────────────────
BACKEND_DIR = Path(__file__).parent.resolve()
PROJECT_ROOT = (BACKEND_DIR / ".." / "..").resolve()
FRONTEND_DIR = (BACKEND_DIR / ".." / "frontend").resolve()
COMPUTED_DATA_DIR = PROJECT_ROOT / "computed_data"
FASTF1_CACHE_DIR = PROJECT_ROOT / ".fastf1-cache"
FASTF1_CACHE_DIR.mkdir(parents=True, exist_ok=True)

# Add project root so we can import src.*
sys.path.append(str(PROJECT_ROOT))

# ── Third-party imports ───────────────────────────────────────────────────────
import nest_asyncio

import fastf1
import pandas as pd
import numpy as np

logging.getLogger("fastf1").setLevel(logging.CRITICAL)
fastf1.Cache.enable_cache(str(FASTF1_CACHE_DIR))

from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse

# ── App setup ─────────────────────────────────────────────────────────────────
app = FastAPI(title="F1 Race Replay API")

app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── In-memory state ───────────────────────────────────────────────────────────
_session_name_cache: Dict[str, str] = {}
_compute_status: Dict[str, str] = {}   # "computing" | "ready" | "error"
_compute_error: Dict[str, str] = {}
_loaded_data: Dict[str, dict] = {}     # key → loaded pickle data (in-memory cache)

# ── Helpers ───────────────────────────────────────────────────────────────────

def _key(year: int, rnd: int, stype: str) -> str:
    return f"{year}_{rnd}_{stype}"


def _get_event_name(year: int, rnd: int, stype: str) -> str:
    """Get the event name string FastF1 uses for file naming."""
    k = _key(year, rnd, stype)
    if k not in _session_name_cache:
        # Temporarily switch to project root so fastf1 cache path is correct
        old_cwd = os.getcwd()
        os.chdir(str(PROJECT_ROOT))
        try:
            s = fastf1.get_session(year, rnd, stype)
            s.load(telemetry=False, laps=False, weather=False)
            _session_name_cache[k] = str(s).replace(" ", "_")
        finally:
            os.chdir(old_cwd)
    return _session_name_cache[k]


def _find_pickle(year: int, rnd: int, stype: str) -> Optional[Path]:
    """Scan COMPUTED_DATA_DIR for the pickle file, matching by suffix pattern."""
    if not COMPUTED_DATA_DIR.exists():
        return None
    suffix = "sprint" if stype == "S" else "race"
    # Try exact name first
    try:
        event_name = _get_event_name(year, rnd, stype)
        exact = COMPUTED_DATA_DIR / f"{event_name}_{suffix}_telemetry.pkl"
        if exact.exists():
            return exact
    except Exception:
        pass
    # Fallback: scan all pkl files for matching suffix
    for f in COMPUTED_DATA_DIR.glob(f"*_{suffix}_telemetry.pkl"):
        return f   # return first match (only one race is stored per event anyway)
    return None


def _pickle_path(year: int, rnd: int, stype: str) -> Path:
    """Return the canonical output path for a computed pickle (may not exist yet)."""
    COMPUTED_DATA_DIR.mkdir(parents=True, exist_ok=True)
    suffix = "sprint" if stype == "S" else "race"
    # Check if we already have the session name cached (avoids an extra network call)
    k = _key(year, rnd, stype)
    existing = _find_pickle(year, rnd, stype)
    if existing:
        return existing
    # Build a deterministic name from year/round/stype so we don't need a network call
    return COMPUTED_DATA_DIR / f"{year}_R{year}_{rnd}_{suffix}_telemetry.pkl"


def _load_pkl(year: int, rnd: int, stype: str) -> Optional[dict]:
    """Load pickle data; uses in-memory cache after first load."""
    k = _key(year, rnd, stype)
    if k in _loaded_data:
        return _loaded_data[k]
    p = _find_pickle(year, rnd, stype)
    if p and p.exists():
        with open(p, "rb") as f:
            data = pickle.load(f)
        _loaded_data[k] = data
        return data
    return None


def _safe(val, default=None):
    """Return default if val is NaN/None."""
    try:
        if val is None or pd.isna(val):
            return default
        return val
    except Exception:
        return default


# ── Tyre compound mapping (int → label/colour) ────────────────────────────────
TYRE_MAP = {
    0: ("UNKNOWN", "#888888"),
    1: ("SOFT",    "#e8002d"),
    2: ("MEDIUM",  "#ffd600"),
    3: ("HARD",    "#eeeeee"),
    4: ("INTER",   "#43b02a"),
    5: ("WET",     "#0067ff"),
    6: ("TEST-UNKNOWN", "#888888"),
}


# ── API routes ────────────────────────────────────────────────────────────────

@app.get("/api/schedule/{year}")
def get_schedule(year: int):
    try:
        schedule = fastf1.get_event_schedule(year, include_testing=False)
        rounds = []
        for _, row in schedule.iterrows():
            rounds.append({
                "round":    int(row["RoundNumber"]),
                "name":     str(row.get("EventName", "")),
                "country":  str(row.get("Country", "")),
                "location": str(row.get("Location", "")),
                "date":     str(row.get("EventDate", ""))[:10],
                "format":   str(row.get("EventFormat", "conventional")),
            })
        return {"year": year, "rounds": rounds}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/session/{year}/{rnd}/{stype}")
def get_session_info(year: int, rnd: int, stype: str):
    try:
        session = fastf1.get_session(year, rnd, stype)
        session.load(telemetry=False, laps=False, weather=False)

        drivers = []
        if not session.results.empty:
            for _, d in session.results.iterrows():
                color = str(_safe(d.get("TeamColor"), "888888"))
                pos = _safe(d.get("Position"), 0)
                drivers.append({
                    "code":      str(d.get("Abbreviation", "???")),
                    "number":    str(d.get("DriverNumber", "")),
                    "firstName": str(d.get("FirstName", "")),
                    "lastName":  str(d.get("LastName", "")),
                    "teamName":  str(d.get("TeamName", "")),
                    "color":     f"#{color}",
                    "position":  int(pos) if pos else 0,
                    "status":    str(d.get("Status", "Unknown")),
                })

        ev = session.event
        event_info = {
            "name":     str(ev.get("EventName", "")),
            "country":  str(ev.get("Country", "")),
            "location": str(ev.get("Location", "")),
            "date":     str(ev.get("EventDate", ""))[:10],
            "round":    rnd,
            "year":     year,
        }

        # Check if pickle already computed
        k = _key(year, rnd, stype)
        pkl = _pickle_path(year, rnd, stype)
        if pkl.exists():
            status = "ready"
        elif k in _compute_status:
            status = _compute_status[k]
        else:
            status = "not_computed"

        return {
            "event":   event_info,
            "drivers": sorted(drivers, key=lambda x: x["position"] or 999),
            "status":  status,
        }
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/status/{year}/{rnd}/{stype}")
def get_status(year: int, rnd: int, stype: str):
    k = _key(year, rnd, stype)
    pkl = _pickle_path(year, rnd, stype)
    if pkl.exists():
        return {"status": "ready"}
    if k in _compute_status:
        resp = {"status": _compute_status[k]}
        if _compute_status[k] == "error":
            resp["error"] = _compute_error.get(k, "Unknown error")
        return resp
    return {"status": "not_computed"}


@app.post("/api/compute/{year}/{rnd}/{stype}")
def trigger_compute(year: int, rnd: int, stype: str, background_tasks: BackgroundTasks):
    k = _key(year, rnd, stype)
    pkl = _pickle_path(year, rnd, stype)
    if pkl.exists():
        return {"status": "ready"}
    if _compute_status.get(k) == "computing":
        return {"status": "computing"}

    _compute_status[k] = "computing"
    background_tasks.add_task(_run_compute, year, rnd, stype, k)
    return {"status": "computing"}


def _run_compute(year: int, rnd: int, stype: str, key: str):
    """Background thread: load fastf1 data and build pickle."""
    old_cwd = os.getcwd()
    os.chdir(str(PROJECT_ROOT))
    try:
        from src.f1_data import (
            load_session, get_race_telemetry, get_circuit_rotation,
            enable_cache,
        )
        import nest_asyncio
        nest_asyncio.apply()
        enable_cache()
        session = load_session(year, rnd, stype)
        get_race_telemetry(session, session_type=stype)
        _compute_status[key] = "ready"
    except Exception as e:
        _compute_status[key] = "error"
        _compute_error[key] = str(e)
        logging.error(f"Compute failed for {key}: {e}", exc_info=True)
    finally:
        os.chdir(old_cwd)


@app.get("/api/track/{year}/{rnd}/{stype}")
def get_track(year: int, rnd: int, stype: str):
    """Return the track XY polyline.
    If frames are already computed, extract from first driver's trajectory.
    Otherwise load via fastf1 (requires telemetry download).
    """
    try:
        data = _load_pkl(year, rnd, stype)
        if data and data.get("frames"):
            frames = data["frames"]
            # Pick first driver code
            first_code = list(frames[0]["drivers"].keys())[0]
            xs = [f["drivers"][first_code]["x"] for f in frames]
            ys = [f["drivers"][first_code]["y"] for f in frames]
            # Thin to ~800 points
            step = max(1, len(xs) // 800)
            points = [[round(xs[i], 1), round(ys[i], 1)] for i in range(0, len(xs), step)]
            return {"points": points, "source": "cached"}

        # Fall back: load one lap of telemetry
        session = fastf1.get_session(year, rnd, stype)
        session.load(laps=True, telemetry=True, weather=False)
        fastest = session.laps.pick_fastest()
        tel = fastest.get_telemetry()
        xs = tel["X"].to_numpy()
        ys = tel["Y"].to_numpy()
        step = max(1, len(xs) // 800)
        points = [[round(float(xs[i]), 1), round(float(ys[i]), 1)] for i in range(0, len(xs), step)]

        # Circuit rotation
        ci = session.get_circuit_info()
        rotation = float(ci.rotation) if ci is not None else 0.0

        return {"points": points, "rotation": rotation, "source": "live"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/frames/{year}/{rnd}/{stype}")
def get_frames(year: int, rnd: int, stype: str):
    """
    Return all pre-computed frames as compressed JSON.
    Optimised format to minimise transfer size:
      - Coordinates rounded to integers (1 m precision is enough)
      - Per-driver array: [x, y, pos, tyre, speed, gear, drs, throttle, brake]
      - Safety car: [x, y, phase_idx, alpha]  (null when absent)
      - Weather: [track_temp, air_temp, wind_speed, rain_int]  (null when absent)
    Frame structure:
      [t, lap, {code: [x,y,pos,tyre,spd,gear,drs,thr,brk]}, sc_or_null, w_or_null]
    """
    data = _load_pkl(year, rnd, stype)
    if data is None:
        raise HTTPException(status_code=404, detail="Telemetry not computed yet. POST /api/compute first.")

    raw_frames = data["frames"]
    driver_colors = data.get("driver_colors", {})
    total_laps = data.get("total_laps", 0)
    track_statuses = data.get("track_statuses", [])
    rc_messages = data.get("race_control_messages", [])

    PHASE_MAP = {"deploying": 0, "on_track": 1, "returning": 2}

    # Subsample: take every Nth frame for smooth-enough web replay
    # 25 fps source → keep every 2 frames → ~12.5 fps (still smooth with interpolation)
    STEP = 2
    frames_out = []
    for frame in raw_frames[::STEP]:
        t = frame["t"]
        lap = frame.get("lap", 0)
        drivers_out = {}
        for code, d in frame["drivers"].items():
            drivers_out[code] = [
                round(d["x"]),          # 0: x
                round(d["y"]),          # 1: y
                d.get("position", 0),   # 2: position
                int(d.get("tyre", 0)),  # 3: tyre compound int
                round(d.get("speed", 0), 1),     # 4: speed km/h
                int(d.get("gear", 0)),           # 5: gear
                int(d.get("drs", 0)),            # 6: drs value
                round(d.get("throttle", 0), 1),  # 7: throttle %
                round(d.get("brake", 0), 1),     # 8: brake (0/1)
            ]

        sc = frame.get("safety_car")
        sc_out = None
        if sc:
            sc_out = [
                round(sc["x"], 1),
                round(sc["y"], 1),
                PHASE_MAP.get(sc.get("phase", ""), 1),
                round(sc.get("alpha", 1.0), 2),
            ]

        w = frame.get("weather")
        w_out = None
        if w:
            w_out = [
                round(w.get("track_temp") or 0, 1),
                round(w.get("air_temp") or 0, 1),
                round(w.get("wind_speed") or 0, 1),
                1 if w.get("rain_state") == "RAINING" else 0,
            ]

        frames_out.append([t, lap, drivers_out, sc_out, w_out])

    # Colour map: code → hex string  (from driver_colors which are (R,G,B) tuples)
    colors_hex = {}
    for code, rgb in driver_colors.items():
        if isinstance(rgb, (list, tuple)) and len(rgb) == 3:
            colors_hex[code] = "#{:02x}{:02x}{:02x}".format(int(rgb[0]), int(rgb[1]), int(rgb[2]))
        else:
            colors_hex[code] = "#888888"

    payload = {
        "total_laps": total_laps,
        "colors": colors_hex,
        "tyre_map": TYRE_MAP,
        "track_statuses": track_statuses,
        "rc_messages": rc_messages[:200],   # cap to avoid huge payloads
        "frames": frames_out,
    }
    return JSONResponse(content=payload)


# ── Serve frontend static files ───────────────────────────────────────────────
if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")

    @app.get("/")
    def serve_index():
        return FileResponse(str(FRONTEND_DIR / "index.html"))

    @app.get("/{path:path}")
    def serve_static(path: str):
        target = FRONTEND_DIR / path
        if target.exists() and target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(FRONTEND_DIR / "index.html"))


# ── Entry point ───────────────────────────────────────────────────────────────
if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)

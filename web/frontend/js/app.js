/**
 * app.js — Main application controller
 * Handles: session selection, API calls, loading flow, state machine
 */

const API = 'http://localhost:8000';

// ── DOM refs ────────────────────────────────────────────────────────────────
const selYear    = document.getElementById('sel-year');
const selRound   = document.getElementById('sel-round');
const selSession = document.getElementById('sel-session');
const btnLoad    = document.getElementById('btn-load');
const loaderEl   = document.getElementById('loader');
const loaderMsg  = document.getElementById('loader-msg');
const loaderBar  = document.getElementById('loader-bar');
const loaderSub  = document.getElementById('loader-sub');
const computeOvl = document.getElementById('compute-overlay');
const compText   = document.getElementById('compute-status-text');
const appEl      = document.getElementById('app');

// ── State ────────────────────────────────────────────────────────────────────
let schedule      = null;
let sessionData   = null;
let _pollInterval = null;

// ── Boot ─────────────────────────────────────────────────────────────────────
async function boot() {
  setLoader('Connecting to server…', 5);
  try {
    await loadSchedule(parseInt(selYear.value));
    hideLoader();
    appEl.classList.remove('hidden');
  } catch (err) {
    setLoader(`⚠ Cannot reach server: ${err.message}`, 0);
    loaderSub.textContent = 'Make sure the FastAPI backend is running on port 8000.';
  }
}

// ── Schedule / round selector ─────────────────────────────────────────────────
async function loadSchedule(year) {
  setLoader(`Loading ${year} schedule…`, 20);
  const res  = await fetch(`${API}/api/schedule/${year}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  schedule   = await res.json();

  selRound.innerHTML = '';
  (schedule.rounds || []).forEach(r => {
    const opt = document.createElement('option');
    opt.value = r.round;
    opt.textContent = `R${r.round} — ${r.name}`;
    selRound.appendChild(opt);
  });

  setLoader('Ready', 100);
  btnLoad.disabled = false;
}

selYear.addEventListener('change', () => {
  btnLoad.disabled = true;
  loadSchedule(parseInt(selYear.value)).catch(e => console.error(e));
});

selRound.addEventListener('change', () => { btnLoad.disabled = false; });

// ── Load button ───────────────────────────────────────────────────────────────
btnLoad.addEventListener('click', () => loadSession());

async function loadSession() {
  const year  = parseInt(selYear.value);
  const round = parseInt(selRound.value);
  const stype = selSession.value;

  if (!year || !round) return;

  btnLoad.disabled = true;
  appEl.classList.add('hidden');
  showLoader('Loading session info…', 10);

  try {
    // 1. Session metadata (fast)
    const infoRes = await fetch(`${API}/api/session/${year}/${round}/${stype}`);
    if (!infoRes.ok) throw new Error(`Session info failed: ${infoRes.status}`);
    sessionData = await infoRes.json();
    setLoader('Session info loaded…', 25);

    const driverMeta = {};
    (sessionData.drivers || []).forEach(d => { driverMeta[d.code] = d; });

    // Update header badge
    document.getElementById('badge-event').textContent = sessionData.event?.name || '';
    document.getElementById('badge-type').textContent  = _sessionLabel(stype);
    document.getElementById('badge-year').textContent  = year;
    document.getElementById('session-badge').classList.remove('hidden');

    // 2. Track layout
    setLoader('Loading track layout…', 40);
    const trackRes = await fetch(`${API}/api/track/${year}/${round}/${stype}`);
    if (!trackRes.ok) throw new Error(`Track failed: ${trackRes.status}`);
    const trackData = await trackRes.json();
    setLoader('Track layout loaded…', 55);

    // 3. Check / trigger computation
    if (sessionData.status === 'not_computed' || sessionData.status === 'error') {
      setLoader('Triggering telemetry computation…', 60);
      await fetch(`${API}/api/compute/${year}/${round}/${stype}`, { method: 'POST' });
    }

    if (sessionData.status !== 'ready') {
      // Poll until ready
      await pollUntilReady(year, round, stype);
    }

    setLoader('Downloading frame data…', 70);

    // 4. Fetch all frames (gzip-compressed)
    const framesRes = await fetch(`${API}/api/frames/${year}/${round}/${stype}`);
    if (!framesRes.ok) throw new Error(`Frames failed: ${framesRes.status}`);
    setLoader('Parsing frame data…', 85);
    const payload = await framesRes.json();

    setLoader('Initialising replay…', 95);

    // 5. Initialise modules
    Leaderboard.init(payload.colors, payload.total_laps, driverMeta);
    Replay.setRCMessages(payload.rc_messages || []);

    // Total time = last frame's t value
    const lastT = payload.frames.length ? payload.frames[payload.frames.length - 1][0] : 0;
    Controls.setTotalTime(lastT);

    Replay.load(
      trackData.points,
      trackData.rotation || 0,
      payload.frames,
      payload.colors,
      payload.tyre_map,
      payload.total_laps
    );

    setLoader('Ready!', 100);
    await _sleep(400);

    hideLoader();
    appEl.classList.remove('hidden');
    btnLoad.disabled = false;

    // Auto-play
    Replay.play();

  } catch (err) {
    console.error(err);
    setLoader(`⚠ Error: ${err.message}`, 0);
    loaderSub.textContent = 'Check the browser console for details.';
    btnLoad.disabled = false;
    setTimeout(() => {
      hideLoader();
      appEl.classList.remove('hidden');
    }, 3000);
  }
}

// ── Computation polling ───────────────────────────────────────────────────────
async function pollUntilReady(year, round, stype) {
  showComputeOverlay();
  return new Promise((resolve, reject) => {
    let dots = 0;
    _pollInterval = setInterval(async () => {
      dots = (dots + 1) % 4;
      try {
        const res  = await fetch(`${API}/api/status/${year}/${round}/${stype}`);
        const data = await res.json();
        compText.textContent = 'Status: ' + data.status + '.'.repeat(dots);

        if (data.status === 'ready') {
          clearInterval(_pollInterval);
          hideComputeOverlay();
          resolve();
        } else if (data.status === 'error') {
          clearInterval(_pollInterval);
          hideComputeOverlay();
          reject(new Error(data.error || 'Computation failed'));
        }
      } catch (e) {
        // network blip — keep polling
      }
    }, 2000);
  });
}

// ── Loader helpers ────────────────────────────────────────────────────────────
function showLoader(msg, pct) {
  setLoader(msg, pct);
  loaderEl.classList.remove('hidden');
  computeOvl.classList.add('hidden');
}

function hideLoader() {
  loaderEl.classList.add('hidden');
}

function setLoader(msg, pct) {
  loaderMsg.textContent = msg;
  loaderBar.style.width = pct + '%';
}

function showComputeOverlay() {
  loaderEl.classList.add('hidden');
  computeOvl.classList.remove('hidden');
}

function hideComputeOverlay() {
  computeOvl.classList.add('hidden');
}

function _sessionLabel(stype) {
  return { R:'RACE', S:'SPRINT', Q:'QUALIFYING', SQ:'SPRINT QUALI' }[stype] || stype;
}

function _sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Start ─────────────────────────────────────────────────────────────────────
boot();

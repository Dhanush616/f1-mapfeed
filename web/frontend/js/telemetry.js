/**
 * telemetry.js — Driver telemetry display panel
 * Speed gauge (canvas arc), gear, DRS status, throttle/brake bars
 */

const Telemetry = (() => {
  const gaugeCanvas = document.getElementById('speed-gauge');
  const gCtx        = gaugeCanvas.getContext('2d');
  const speedValEl  = document.getElementById('speed-val');
  const gearEl      = document.getElementById('tel-gear');
  const drsEl       = document.getElementById('tel-drs');
  const thrBar      = document.getElementById('bar-thr');
  const brkBar      = document.getElementById('bar-brk');
  const thrVal      = document.getElementById('bar-thr-val');
  const brkVal      = document.getElementById('bar-brk-val');

  const MAX_SPEED   = 360;   // km/h for full gauge
  const ARC_START   = Math.PI * 0.75;
  const ARC_END     = Math.PI * 2.25;

  let _selectedCode  = null;
  let _driverColor   = '#e10600';

  // ── Gauge drawing ──────────────────────────────────────────────────────────
  function _drawGauge(speedKmh) {
    const cw = gaugeCanvas.width, ch = gaugeCanvas.height;
    const cx = cw / 2, cy = ch * 0.72;
    const r  = Math.min(cw, ch) * 0.55;

    gCtx.clearRect(0, 0, cw, ch);

    // Background arc
    gCtx.beginPath();
    gCtx.arc(cx, cy, r, ARC_START, ARC_END);
    gCtx.strokeStyle = '#2a2a2a';
    gCtx.lineWidth   = 8;
    gCtx.lineCap     = 'round';
    gCtx.stroke();

    // Speed arc
    const ratio  = Math.min(1, speedKmh / MAX_SPEED);
    const endAngle = ARC_START + ratio * (ARC_END - ARC_START);

    const grad = gCtx.createLinearGradient(cx - r, cy, cx + r, cy);
    grad.addColorStop(0,   '#00cc55');
    grad.addColorStop(0.5, '#ffcc00');
    grad.addColorStop(1,   '#e10600');

    gCtx.beginPath();
    gCtx.arc(cx, cy, r, ARC_START, endAngle);
    gCtx.strokeStyle = grad;
    gCtx.lineWidth   = 8;
    gCtx.lineCap     = 'round';
    gCtx.stroke();

    // Tick marks
    for (let i = 0; i <= 12; i++) {
      const angle = ARC_START + (i / 12) * (ARC_END - ARC_START);
      const isMajor = i % 3 === 0;
      const innerR = r - (isMajor ? 12 : 7);
      gCtx.beginPath();
      gCtx.moveTo(cx + Math.cos(angle) * r,      cy + Math.sin(angle) * r);
      gCtx.lineTo(cx + Math.cos(angle) * innerR, cy + Math.sin(angle) * innerR);
      gCtx.strokeStyle = isMajor ? '#666' : '#444';
      gCtx.lineWidth   = isMajor ? 2 : 1;
      gCtx.stroke();
    }
  }

  // ── Public API ─────────────────────────────────────────────────────────────
  function selectDriver(code, color) {
    _selectedCode = code;
    _driverColor  = color || '#e10600';
  }

  function update(frame) {
    // frame = [t, lap, {code: [x,y,pos,tyre,spd,gear,drs,thr,brk]}, sc, w]
    if (!_selectedCode) return;
    const d = frame[2][_selectedCode];
    if (!d) return;

    const speed    = d[4] || 0;
    const gear     = d[5] || 0;
    const drs      = d[6] || 0;
    const throttle = d[7] || 0;
    const brake    = d[8] || 0;

    // Speed gauge
    _drawGauge(speed);
    speedValEl.textContent = Math.round(speed);

    // Gear
    gearEl.textContent = gear || 'N';

    // DRS — values 10-14 mean DRS active in FastF1
    const drsActive = drs >= 10;
    drsEl.textContent = drsActive ? 'ON' : 'OFF';
    drsEl.classList.toggle('on', drsActive);

    // Bars
    const thrPct = Math.round(throttle);
    const brkPct = brake > 0.5 ? 100 : 0;   // brake is 0/1 boolean in F1 data
    thrBar.style.width = thrPct + '%';
    brkBar.style.width = brkPct + '%';
    thrVal.textContent = thrPct + '%';
    brkVal.textContent = brkPct + '%';
  }

  // Draw blank gauge on startup
  _drawGauge(0);

  return { selectDriver, update };
})();

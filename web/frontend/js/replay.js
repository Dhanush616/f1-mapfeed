/**
 * replay.js — Canvas 2D rendering engine for F1 track replay
 * Handles: track layout, driver circles, safety car, DRS zones, smooth animation
 */

const Replay = (() => {
  const canvas  = document.getElementById('replay-canvas');
  const ctx     = canvas.getContext('2d');

  // ── State ──────────────────────────────────────────────────────────────────
  let trackPoints   = [];   // [{x,y}] world coords
  let frames        = [];   // pre-loaded frame array
  let colors        = {};   // code → hex string
  let tyreMap       = {};   // int → [label, color]
  let totalLaps     = 0;
  let selectedDrivers = new Set();

  // Viewport transform
  let vp = { ox: 0, oy: 0, scale: 1, rotation: 0 };

  // Playback
  let frameIndex   = 0;
  let isPlaying    = false;
  let playbackSpeed = 1;
  let lastTs       = null;
  let accumMs      = 0;      // accumulated ms since last frame advance
  let rafId        = null;

  // DRS zones (computed from track statuses / frame DRS data)
  let drsZones = [];

  // ── Colour helpers ─────────────────────────────────────────────────────────
  const hexToRgba = (hex, a = 1) => {
    const c = hex.replace('#','');
    const r = parseInt(c.slice(0,2),16);
    const g = parseInt(c.slice(2,4),16);
    const b = parseInt(c.slice(4,6),16);
    return `rgba(${r},${g},${b},${a})`;
  };

  // ── Viewport computation ───────────────────────────────────────────────────
  function computeViewport(pts, rot) {
    if (!pts.length) return;
    const rad = (rot || 0) * Math.PI / 180;

    // Rotate all points
    const rot_pts = pts.map(p => ({
      x:  p.x * Math.cos(rad) + p.y * Math.sin(rad),
      y: -p.x * Math.sin(rad) + p.y * Math.cos(rad),
    }));

    const xs = rot_pts.map(p => p.x);
    const ys = rot_pts.map(p => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const trackW = maxX - minX;
    const trackH = maxY - minY;

    const pad = 40;
    const cw = canvas.clientWidth  || canvas.width;
    const ch = canvas.clientHeight || canvas.height;
    const scale = Math.min((cw - pad*2) / trackW, (ch - pad*2) / trackH) * 0.9;

    vp = {
      ox: cw/2 - (minX + trackW/2) * scale,
      oy: ch/2 - (minY + trackH/2) * scale,
      scale,
      rotation: rad,
    };
  }

  // ── World → canvas ─────────────────────────────────────────────────────────
  function w2c(wx, wy) {
    const rx =  wx * Math.cos(vp.rotation) + wy * Math.sin(vp.rotation);
    const ry = -wx * Math.sin(vp.rotation) + wy * Math.cos(vp.rotation);
    return { x: rx * vp.scale + vp.ox, y: ry * vp.scale + vp.oy };
  }

  // ── Draw track ─────────────────────────────────────────────────────────────
  function drawTrack() {
    if (!trackPoints.length) return;

    // Outer glow / shadow
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth   = 24 * vp.scale / 100;
    ctx.lineJoin    = 'round';
    ctx.lineCap     = 'round';
    ctx.shadowColor = 'rgba(255,255,255,0.1)';
    ctx.shadowBlur  = 12;
    _drawPath();
    ctx.stroke();
    ctx.restore();

    // Main track surface
    ctx.save();
    ctx.strokeStyle = '#444444';
    ctx.lineWidth   = 16 * vp.scale / 100;
    ctx.lineJoin    = 'round';
    ctx.lineCap     = 'round';
    _drawPath();
    ctx.stroke();
    ctx.restore();

    // Track edge (bright line)
    ctx.save();
    ctx.strokeStyle = '#888888';
    ctx.lineWidth   = 17 * vp.scale / 100;
    ctx.lineJoin    = 'round';
    ctx.lineCap     = 'round';
    _drawPath();
    ctx.stroke();
    ctx.restore();

    // Centre line
    ctx.save();
    ctx.strokeStyle = '#222222';
    ctx.lineWidth   = 2 * vp.scale / 100;
    _drawPath();
    ctx.stroke();
    ctx.restore();
  }

  function _drawPath() {
    if (!trackPoints.length) return;
    const p0 = w2c(trackPoints[0].x, trackPoints[0].y);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    for (let i = 1; i < trackPoints.length; i++) {
      const p = w2c(trackPoints[i].x, trackPoints[i].y);
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
  }

  // ── Draw start/finish line ─────────────────────────────────────────────────
  function drawStartFinish() {
    if (trackPoints.length < 2) return;
    const p0 = w2c(trackPoints[0].x, trackPoints[0].y);
    const p1 = w2c(trackPoints[1].x, trackPoints[1].y);
    const dx = p1.x - p0.x, dy = p1.y - p0.y;
    const len = Math.sqrt(dx*dx+dy*dy) || 1;
    const nx = -dy/len * 8, ny = dx/len * 8;

    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth   = 2;
    ctx.beginPath();
    ctx.moveTo(p0.x + nx, p0.y + ny);
    ctx.lineTo(p0.x - nx, p0.y - ny);
    ctx.stroke();
    ctx.restore();
  }

  // ── Draw Safety Car ────────────────────────────────────────────────────────
  function drawSafetyCar(sc) {
    if (!sc) return;
    const PHASES = ['deploying','on_track','returning'];
    const phase = PHASES[sc[2]] || 'on_track';
    const alpha = sc[3];
    const p = w2c(sc[0], sc[1]);
    const r = Math.max(6, 8 * vp.scale / 100);

    ctx.save();
    ctx.globalAlpha = alpha;

    // Pulsing glow
    const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 200);
    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3);
    grad.addColorStop(0, `rgba(255,153,0,${0.5 * pulse})`);
    grad.addColorStop(1, 'rgba(255,153,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * 3, 0, Math.PI * 2);
    ctx.fill();

    // Circle
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle   = '#ff9900';
    ctx.strokeStyle = '#ffcc00';
    ctx.lineWidth   = 2;
    ctx.fill();
    ctx.stroke();

    // Label
    const label = phase === 'deploying' ? 'SC▼' : (phase === 'returning' ? 'SC▲' : 'SC');
    ctx.fillStyle = '#000';
    ctx.font = `bold ${Math.max(6, 7 * vp.scale / 100)}px Titillium Web, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, p.x, p.y);

    ctx.globalAlpha = 1;
    ctx.restore();
  }

  // ── Draw a single driver ───────────────────────────────────────────────────
  function drawDriver(code, d) {
    // d = [x, y, pos, tyre, speed, gear, drs, throttle, brake]
    const p = w2c(d[0], d[1]);
    const r = Math.max(5, 6 * vp.scale / 100);
    const hex = colors[code] || '#888888';
    const isSel = selectedDrivers.has(code);
    const isDRS = d[6] >= 10;   // DRS values 10+ indicate active DRS

    ctx.save();

    // Selection glow
    if (isSel) {
      ctx.shadowColor = hex;
      ctx.shadowBlur  = 12;
    }

    // DRS halo
    if (isDRS) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 3, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(0,255,136,0.7)';
      ctx.lineWidth   = 1.5;
      ctx.stroke();
    }

    // Car dot
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle   = hex;
    ctx.strokeStyle = isSel ? '#ffffff' : 'rgba(0,0,0,0.5)';
    ctx.lineWidth   = isSel ? 2 : 1;
    ctx.fill();
    ctx.stroke();

    ctx.shadowBlur = 0;

    // Driver label
    ctx.fillStyle    = '#fff';
    ctx.font         = `bold ${Math.max(6, 7 * vp.scale / 100)}px 'Roboto Mono', monospace`;
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(code, p.x, p.y);

    // Position badge above dot
    const bx = p.x, by = p.y - r - 7;
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.beginPath();
    ctx.roundRect(bx - 8, by - 6, 16, 12, 3);
    ctx.fill();
    ctx.fillStyle = hex;
    ctx.font      = `bold ${Math.max(5, 6 * vp.scale / 100)}px 'Titillium Web', sans-serif`;
    ctx.fillText('P' + d[2], bx, by);

    ctx.restore();
  }

  // ── Main render ────────────────────────────────────────────────────────────
  function render(frameIdx) {
    resizeCanvas();
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    drawTrack();
    drawStartFinish();

    const frame = frames[frameIdx];
    if (!frame) return;

    // [t, lap, drivers_obj, sc, weather]
    const driversObj = frame[2];
    const sc         = frame[3];

    drawSafetyCar(sc);

    // Sort by position so leader draws on top
    const sorted = Object.entries(driversObj).sort((a, b) => b[1][2] - a[1][2]);
    for (const [code, d] of sorted) {
      drawDriver(code, d);
    }

    // Emit to other modules
    Leaderboard.update(frame);
    Telemetry.update(frame);
    Controls.onFrame(frameIdx, frames.length, frame[0]);
    if (frame[4]) updateWeather(frame[4]);
    updateRCMessages(frame[0]);
  }

  // ── Playback loop ──────────────────────────────────────────────────────────
  function tick(ts) {
    if (!isPlaying) return;
    rafId = requestAnimationFrame(tick);

    if (lastTs === null) { lastTs = ts; }
    const elapsedMs = ts - lastTs;
    lastTs = ts;

    // Each frame in the pre-sampled data is ~80ms (2 frames × 40ms at 25fps)
    const frameMs = 80;
    accumMs += elapsedMs * playbackSpeed;

    while (accumMs >= frameMs) {
      accumMs -= frameMs;
      frameIndex++;
      if (frameIndex >= frames.length) {
        frameIndex = frames.length - 1;
        pause();
        break;
      }
    }

    render(frameIndex);
  }

  // ── Public API ─────────────────────────────────────────────────────────────
  function load(trackPts, rotation, frameData, colorMap, tyreMapping, totalLapsCount) {
    trackPoints = trackPts.map(p => ({ x: p[0], y: p[1] }));
    frames      = frameData;
    colors      = colorMap;
    tyreMap     = tyreMapping;
    totalLaps   = totalLapsCount;
    frameIndex  = 0;
    accumMs     = 0;
    lastTs      = null;

    computeViewport(trackPoints, rotation || 0);
    render(0);
    document.getElementById('canvas-placeholder').classList.add('hidden');
    canvas.style.display = 'block';
  }

  function play() {
    if (frameIndex >= frames.length - 1) frameIndex = 0;
    isPlaying = true;
    lastTs    = null;
    document.getElementById('btn-play').textContent = '⏸';
    rafId = requestAnimationFrame(tick);
  }

  function pause() {
    isPlaying = false;
    document.getElementById('btn-play').textContent = '▶';
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  }

  function togglePlay() { isPlaying ? pause() : play(); }

  function setSpeed(s) { playbackSpeed = s; }

  function seek(ratio) {
    frameIndex = Math.max(0, Math.min(frames.length - 1, Math.floor(ratio * frames.length)));
    if (!isPlaying) render(frameIndex);
  }

  function seekBy(deltaFrames) {
    frameIndex = Math.max(0, Math.min(frames.length - 1, frameIndex + deltaFrames));
    if (!isPlaying) render(frameIndex);
  }

  function restart() { frameIndex = 0; if (!isPlaying) render(0); }

  function toggleDriver(code) {
    if (selectedDrivers.has(code)) selectedDrivers.delete(code);
    else {
      if (selectedDrivers.size >= 2) selectedDrivers.clear();
      selectedDrivers.add(code);
    }
  }

  // ── Canvas sizing ──────────────────────────────────────────────────────────
  function resizeCanvas() {
    const area = canvas.parentElement;
    const w = area.clientWidth, h = area.clientHeight;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width  = w;
      canvas.height = h;
      if (trackPoints.length) computeViewport(trackPoints, vp.rotation * 180 / Math.PI);
    }
  }

  window.addEventListener('resize', () => { resizeCanvas(); if (!isPlaying) render(frameIndex); });

  // ── Weather update (local helper) ──────────────────────────────────────────
  function updateWeather(w) {
    // w = [track_temp, air_temp, wind_speed, rain_int]
    document.getElementById('w-track').textContent = w[0]?.toFixed(1) + '°C';
    document.getElementById('w-air').textContent   = w[1]?.toFixed(1) + '°C';
    document.getElementById('w-wind').textContent  = w[2]?.toFixed(1) + ' m/s';
    document.getElementById('w-rain').textContent  = w[3] ? '🌧 RAIN' : '☀ DRY';
  }

  // ── Race control messages ──────────────────────────────────────────────────
  let _rcMessages  = [];
  let _lastRcShown = -1;

  function setRCMessages(msgs) {
    _rcMessages  = msgs || [];
    _lastRcShown = -1;
  }

  function updateRCMessages(currentTime) {
    const feed = document.getElementById('rc-feed');
    for (let i = _lastRcShown + 1; i < _rcMessages.length; i++) {
      const m = _rcMessages[i];
      if (m.time > currentTime) break;
      _lastRcShown = i;

      const div = document.createElement('div');
      const flag = (m.flag || '').toUpperCase();
      let cls = 'rc-item';
      if (flag === 'YELLOW') cls += ' flag-yellow';
      else if (flag === 'RED') cls += ' flag-red';
      else if (m.category === 'SafetyCar') cls += ' flag-sc';
      else if (m.category === 'Vsc') cls += ' flag-vsc';
      else if (m.category === 'Drs') cls += ' flag-drs';

      div.className = cls;
      div.innerHTML = `<div class="rc-time">${_formatTime(m.time)}</div><div class="rc-msg">${m.message}</div>`;
      feed.insertBefore(div, feed.firstChild);
      // cap visible messages
      while (feed.children.length > 20) feed.removeChild(feed.lastChild);
    }
  }

  function _formatTime(s) {
    const m = Math.floor(s / 60), sec = Math.floor(s % 60);
    return `${m}:${String(sec).padStart(2,'0')}`;
  }

  return {
    load, play, pause, togglePlay, setSpeed, seek, seekBy, restart,
    toggleDriver, setRCMessages,
    getFrameIndex: () => frameIndex,
    getFrameCount: () => frames.length,
    isPlaying: () => isPlaying,
  };
})();

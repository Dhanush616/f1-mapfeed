/**
 * controls.js — Playback controls and keyboard shortcuts
 */

const Controls = (() => {
  const SPEEDS = [0.5, 1, 2, 4, 8];
  let currentSpeed = 1;

  // ── Buttons ─────────────────────────────────────────────────────────────────
  document.getElementById('btn-play').addEventListener('click', () => Replay.togglePlay());

  document.getElementById('btn-restart').addEventListener('click', () => {
    Replay.restart();
    if (!Replay.isPlaying()) {
      document.getElementById('rc-feed').innerHTML = '';
    }
  });

  document.getElementById('btn-rw').addEventListener('click', () => {
    // Rewind ~5 seconds worth of frames (each frame ~80ms, so 5s = 62 frames)
    Replay.seekBy(-62);
  });

  document.getElementById('btn-ff').addEventListener('click', () => {
    Replay.seekBy(62);
  });

  // Speed buttons
  document.querySelectorAll('.speed-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const s = parseFloat(btn.dataset.speed);
      _setSpeed(s);
    });
  });

  // Seek bar
  const seekBar = document.getElementById('seek-bar');
  let _seeking  = false;

  seekBar.addEventListener('mousedown', () => { _seeking = true; });
  seekBar.addEventListener('input',     () => {
    const ratio = parseInt(seekBar.value) / parseInt(seekBar.max);
    Replay.seek(ratio);
  });
  seekBar.addEventListener('mouseup',   () => { _seeking = false; });

  // ── Keyboard shortcuts ──────────────────────────────────────────────────────
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;

    switch (e.code) {
      case 'Space':
        e.preventDefault();
        Replay.togglePlay();
        break;
      case 'ArrowLeft':
        e.preventDefault();
        Replay.seekBy(-62);
        break;
      case 'ArrowRight':
        e.preventDefault();
        Replay.seekBy(62);
        break;
      case 'ArrowUp':
        e.preventDefault();
        _cycleSpeed(1);
        break;
      case 'ArrowDown':
        e.preventDefault();
        _cycleSpeed(-1);
        break;
      case 'KeyR':
        Replay.restart();
        break;
      case 'Digit1':
      case 'Numpad1':
        _setSpeed(0.5); break;
      case 'Digit2':
      case 'Numpad2':
        _setSpeed(1); break;
      case 'Digit3':
      case 'Numpad3':
        _setSpeed(2); break;
      case 'Digit4':
      case 'Numpad4':
        _setSpeed(4); break;
      case 'Digit5':
      case 'Numpad5':
        _setSpeed(8); break;
    }
  });

  // ── Helpers ─────────────────────────────────────────────────────────────────
  function _setSpeed(s) {
    currentSpeed = s;
    Replay.setSpeed(s);
    document.querySelectorAll('.speed-btn').forEach(btn => {
      btn.classList.toggle('active', parseFloat(btn.dataset.speed) === s);
    });
  }

  function _cycleSpeed(dir) {
    const idx = SPEEDS.indexOf(currentSpeed);
    const next = Math.max(0, Math.min(SPEEDS.length - 1, idx + dir));
    _setSpeed(SPEEDS[next]);
  }

  function _formatTime(secs) {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${String(s).padStart(2,'0')}`;
  }

  // ── Called by Replay on every rendered frame ─────────────────────────────────
  function onFrame(frameIdx, totalFrames, currentTimeSec) {
    if (_seeking) return;
    const ratio = totalFrames > 1 ? frameIdx / (totalFrames - 1) : 0;
    seekBar.value = Math.round(ratio * parseInt(seekBar.max));
    document.getElementById('time-cur').textContent = _formatTime(currentTimeSec);
  }

  function setTotalTime(totalSec) {
    document.getElementById('time-tot').textContent = _formatTime(totalSec);
  }

  return { onFrame, setTotalTime };
})();

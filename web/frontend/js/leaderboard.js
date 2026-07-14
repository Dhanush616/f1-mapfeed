/**
 * leaderboard.js — Live leaderboard DOM renderer
 */

const Leaderboard = (() => {
  const container = document.getElementById('leaderboard');
  const lapEl     = document.getElementById('lap-counter');

  const TYRE_LABELS = { 0:'?', 1:'S', 2:'M', 3:'H', 4:'I', 5:'W', 6:'?' };
  const TYRE_CLASS  = { 0:'UNKNOWN', 1:'SOFT', 2:'MEDIUM', 3:'HARD', 4:'INTER', 5:'WET', 6:'UNKNOWN' };

  let _colors     = {};
  let _totalLaps  = 0;
  let _driverMeta = {};  // code → {firstName, lastName, teamName}
  let _outDrivers = new Set();   // drivers marked as retired

  function init(colors, totalLaps, driverMeta) {
    _colors     = colors;
    _totalLaps  = totalLaps;
    _driverMeta = driverMeta || {};
  }

  function markOut(codes) {
    _outDrivers = new Set(codes);
  }

  function update(frame) {
    // frame = [t, lap, {code: [x,y,pos,tyre,spd,gear,drs,thr,brk]}, sc, w]
    const driverObj = frame[2];
    const currentLap = frame[1];

    lapEl.textContent = `LAP ${currentLap} / ${_totalLaps}`;

    // Sort by position (index 2 in driver array)
    const sorted = Object.entries(driverObj).sort((a, b) => a[1][2] - b[1][2]);

    // Diff-update: reuse existing rows if count matches
    let rows = container.querySelectorAll('.lb-row');
    if (rows.length !== sorted.length) {
      container.innerHTML = '';
      sorted.forEach(() => {
        const div = document.createElement('div');
        div.className = 'lb-row';
        div.innerHTML = `
          <span class="lb-pos"></span>
          <div  class="lb-color"></div>
          <span class="lb-code"></span>
          <div  class="lb-info">
            <span class="lb-name"></span>
          </div>
          <div  class="lb-tyre UNKNOWN"></div>`;
        container.appendChild(div);
      });
      rows = container.querySelectorAll('.lb-row');
    }

    sorted.forEach(([code, d], i) => {
      const row      = rows[i];
      const pos      = d[2];
      const tyre     = d[3];
      const hexColor = _colors[code] || '#888888';
      const isOut    = _outDrivers.has(code);
      const meta     = _driverMeta[code] || {};

      row.dataset.code = code;
      row.classList.toggle('lb-out', isOut);
      row.classList.toggle('selected', Replay && Replay.isSelected && Replay.isSelected(code));

      row.querySelector('.lb-pos').textContent    = pos;
      row.querySelector('.lb-color').style.background = hexColor;
      row.querySelector('.lb-code').textContent   = code;
      row.querySelector('.lb-name').textContent   = meta.lastName || '';

      const tyreEl = row.querySelector('.lb-tyre');
      tyreEl.textContent = TYRE_LABELS[tyre] ?? '?';
      tyreEl.className   = `lb-tyre ${TYRE_CLASS[tyre] ?? 'UNKNOWN'}`;
    });

    // Click handlers (delegated)
    container.onclick = (e) => {
      const row = e.target.closest('.lb-row');
      if (!row) return;
      const code = row.dataset.code;
      Replay.toggleDriver(code);
      Telemetry.selectDriver(code, _colors[code]);
      document.getElementById('tel-driver-badge').textContent = code;
      row.classList.toggle('selected');
    };
  }

  return { init, update, markOut };
})();

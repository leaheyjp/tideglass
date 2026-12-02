/* Tideglass - UI, input, animation, persistence. Rules live ONLY in engine.js (shared with the solver). */
(function () {
  'use strict';
  var E = window.TideglassEngine;
  var LEVELS = window.TideglassLevels;
  var STORE_KEY = 'tideglass.v1';
  var DIR_NAME = { up: 'U', down: 'D', left: 'L', right: 'R' };
  var DIR_CLASS = { U: 'tilt-up', D: 'tilt-down', L: 'tilt-left', R: 'tilt-right' };
  var DIR_VEC = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0] };
  var reduceMq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function el(tag, cls, style) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (style) n.setAttribute('style', style);
    return n;
  }
  function levelDef(id) { for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === id) return LEVELS[i]; return LEVELS[0]; }

  /* ------------------------------------------------------------------ storage */
  var memRaw = null;
  function defaults() { return { v: 1, unlocked: 1, best: {}, current: 1, muted: true, run: null }; }
  function isInt(n) { return typeof n === 'number' && isFinite(n) && Math.floor(n) === n; }
  function sanitize(o) {
    var p = defaults();
    if (!o || typeof o !== 'object') return p;
    var n = LEVELS.length, id;
    if (o.best && typeof o.best === 'object') {
      for (id = 1; id <= n; id++) { var b = o.best[id]; if (isInt(b) && b > 0 && b < 10000) p.best[id] = b; }
    }
    var maxDone = 0;
    for (id = 1; id <= n; id++) if (p.best[id]) maxDone = id;
    p.unlocked = Math.min(n, Math.max(1, isInt(o.unlocked) ? o.unlocked : 1, maxDone + 1));
    p.current = isInt(o.current) && o.current >= 1 && o.current <= p.unlocked ? o.current : 1;
    p.muted = o.muted === false ? false : true;
    if (o.run && typeof o.run === 'object' && isInt(o.run.level) && o.run.level >= 1 && o.run.level <= p.unlocked &&
        typeof o.run.seq === 'string' && /^[UDLR]{1,400}$/.test(o.run.seq)) {
      p.run = { level: o.run.level, seq: o.run.seq };
    }
    return p;
  }
  function loadProgress() {
    var raw = null;
    try { raw = window.localStorage.getItem(STORE_KEY); } catch (e) { raw = memRaw; }
    var obj = null;
    try { obj = raw ? JSON.parse(raw) : null; } catch (e) { obj = null; }
    return sanitize(obj);
  }
  var progress = loadProgress();
  function saveProgress() {
    var s;
    try { s = JSON.stringify(progress); } catch (e) { return; }
    memRaw = s;
    try { window.localStorage.setItem(STORE_KEY, s); } catch (e) { /* storage unavailable: keep in memory only */ }
  }

  /* ------------------------------------------------------------------ sound (WebAudio, synthesized, default muted) */
  var audio = { ctx: null };
  function audioCtx() {
    if (audio.ctx) return audio.ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { audio.ctx = new AC(); } catch (e) { audio.ctx = null; }
    return audio.ctx;
  }
  function tone(freq, start, dur, type, gain, toFreq) {
    var c = audio.ctx; if (!c) return;
    var o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + start;
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (toFreq) o.frequency.exponentialRampToValueAtTime(toFreq, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain || 0.12, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(c.destination);
    o.start(t0); o.stop(t0 + dur + 0.03);
  }
  function sfx(name, arg) {
    if (progress.muted) return;
    var c = audioCtx(); if (!c) return;
    if (c.state === 'suspended' && c.resume) { try { c.resume(); } catch (e) {} }
    try {
      if (name === 'slide') tone(380, 0, 0.16, 'sine', 0.07, 190);
      else if (name === 'bump') tone(110, 0, 0.1, 'triangle', 0.14, 70);
      else if (name === 'undo') tone(300, 0, 0.12, 'sine', 0.08, 520);
      else if (name === 'restart') tone(420, 0, 0.1, 'sine', 0.07, 260);
      else if (name === 'click') tone(660, 0, 0.05, 'sine', 0.06);
      else if (name === 'capture') { var f = arg === 'B' ? 740 : 523; tone(f, 0, 0.22, 'sine', 0.12); tone(f * 1.5, 0.09, 0.3, 'sine', 0.09); }
      else if (name === 'win') { [523, 659, 784, 1047].forEach(function (f2, i) { tone(f2, i * 0.11, 0.35, 'sine', 0.1); }); }
    } catch (e) { /* audio is best-effort */ }
  }
  function setMuted(m, silent) {
    progress.muted = !!m;
    saveProgress();
    $$('.btn--mute').forEach(function (b) {
      b.setAttribute('aria-pressed', String(progress.muted));
      b.setAttribute('aria-label', progress.muted ? 'Unmute sound' : 'Mute sound');
    });
    if (!progress.muted && !silent) sfx('click');
  }

  /* ------------------------------------------------------------------ game state */
  var game = { id: 1, def: null, state: null, history: [], seq: [], won: false, winTimer: null };
  var screen = 'title';
  var board = $('#board'), boardWrap = $('#board-wrap'), boardArea = $('#board-area');
  var pieces = { A: null, B: null };
  var drainEls = { a: null, b: null };
  var hintEl = $('#hint');

  /* ----- animation bookkeeping: every timer is tracked so a new input can snap the previous one to its end ----- */
  var pending = [];
  function sched(fn, ms) {
    var it = { fn: fn, t: null };
    it.t = setTimeout(function () { runItem(it); }, Math.max(0, ms));
    pending.push(it);
  }
  function runItem(it) {
    var i = pending.indexOf(it);
    if (i < 0) return;
    pending.splice(i, 1);
    clearTimeout(it.t);
    it.fn();
  }
  function finishAnim() {
    while (pending.length) runItem(pending[0]);
    board.classList.remove('tilt-up', 'tilt-down', 'tilt-left', 'tilt-right');
  }
  function isAnimating() { return pending.length > 0; }

  /* ----- board construction / state rendering ----- */
  function buildBoard() {
    finishAnim();
    board.innerHTML = '';
    var st = game.state;
    board.style.setProperty('--cols', st.w);
    board.style.setProperty('--rows', st.h);
    drainEls.a = el('div', 'drain drain--a', '--x:' + st.drains.a[1] + ';--y:' + st.drains.a[0]);
    drainEls.b = el('div', 'drain drain--b', '--x:' + st.drains.b[1] + ';--y:' + st.drains.b[0]);
    drainEls.a.setAttribute('aria-label', 'Aqua ring drain');
    drainEls.b.setAttribute('aria-label', 'Amber diamond drain');
    board.appendChild(drainEls.a); board.appendChild(drainEls.b);
    for (var r = 0; r < st.h; r++) for (var c = 0; c < st.w; c++) {
      if (st.walls[r][c] === '#') board.appendChild(el('div', 'cell wall', '--x:' + c + ';--y:' + r));
    }
    pieces.A = null; pieces.B = null;
    fitBoard();
  }
  function makePiece(id) {
    var lc = id.toLowerCase();
    var p = el('div', 'piece piece--' + lc);
    p.setAttribute('data-id', lc);
    p.setAttribute('role', 'img');
    p.setAttribute('aria-label', id === 'A' ? 'Aqua droplet, ring symbol' : 'Amber droplet, diamond symbol');
    p.appendChild(el('div', 'piece__body'));
    p.addEventListener('animationend', function (e) {
      if (e.target === p.firstChild) p.classList.remove('squash-h', 'squash-v', 'is-blocked');
    });
    board.appendChild(p);
    return p;
  }
  /* Snap the whole board to `st` (used by load, undo, restart): no animation, drained droplets reappear. */
  function renderState(st) {
    finishAnim();
    ['A', 'B'].forEach(function (id) {
      var d = st.drops[id], lc = id.toLowerCase();
      if (d.drained) {
        if (pieces[id]) { pieces[id].remove(); pieces[id] = null; }
        drainEls[lc].classList.add('is-filled');
        return;
      }
      drainEls[lc].classList.remove('is-filled');
      var p = pieces[id] || (pieces[id] = makePiece(id));
      p.classList.remove('is-sliding', 'dir-h', 'dir-v', 'squash-h', 'squash-v', 'is-blocked', 'is-captured');
      p.style.setProperty('--slide-ms', '0ms');
      p.style.transitionDelay = '0ms';
      p.style.setProperty('--x', d.c);
      p.style.setProperty('--y', d.r);
    });
  }
  function fitBoard() {
    if (!game.state) return;
    var cs = getComputedStyle(boardArea);
    var w = boardArea.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    var h = boardArea.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (w <= 0 || h <= 0) return;                    // screen hidden
    var pad = 16 + 16;                                // board-wrap padding (8x2) + glass frame shadow (~8x2)
    var cell = Math.floor(Math.min((w - pad) / game.state.w, (h - pad) / game.state.h, 64) * 100) / 100;
    if (cell > 8) board.style.setProperty('--cell', cell + 'px');
  }

  /* ----- HUD ----- */
  function deadEnd() { return !game.won && !E.canStillWin(game.state); }
  function updateHud(bump) {
    var st = game.state, def = game.def;
    $('#hud-level').textContent = 'Level ' + def.id;
    $('#hud-name').textContent = def.name;
    var movesEl = $('#moves');
    movesEl.textContent = st.moves;
    $('#target').textContent = def.target;
    var stat = $('#stat-moves');
    stat.classList.toggle('is-over', st.moves > def.target);
    if (bump) { stat.classList.remove('is-bump'); void stat.offsetWidth; stat.classList.add('is-bump'); }
    var undo = $('#btn-undo');
    undo.disabled = game.history.length === 0;
    var stuck = deadEnd();
    hintEl.textContent = stuck ? 'No way to finish from here. Undo a move or Restart.' : def.hint;
    hintEl.classList.toggle('is-warn', stuck);
  }

  /* ----- screens ----- */
  function showScreen(name) {
    screen = name;
    document.body.setAttribute('data-screen', name);
    $$('.screen').forEach(function (s) { s.classList.toggle('is-active', s.id === 'screen-' + name); });
    if (name === 'game') fitBoard();
    if (name === 'select') renderSelect();
    if (name === 'title') refreshTitle();
  }
  function refreshTitle() {
    var started = progress.unlocked > 1 || Object.keys(progress.best).length > 0 || !!progress.run;
    $('#btn-play').textContent = started ? 'Continue' : 'Play';
  }
  function renderSelect() {
    var grid = $('#level-grid');
    grid.innerHTML = '';
    LEVELS.forEach(function (def) {
      var id = def.id, locked = id > progress.unlocked, best = progress.best[id];
      var cls = 'level-card ' + (locked ? 'is-locked' : best ? 'is-complete' : 'is-unlocked');
      if (best && best <= def.target) cls += ' is-par';
      if (id === game.id) cls += ' is-current';
      var b = el('button', cls);
      b.setAttribute('type', 'button');
      b.setAttribute('data-level', id);
      var badge = '';
      if (locked) badge = '<span class="level-card__badge"><svg aria-hidden="true"><use href="#i-lock"/></svg></span>';
      else if (best) badge = '<span class="level-card__badge"><svg aria-hidden="true"><use href="#i-check"/></svg></span>';
      b.innerHTML = badge +
        '<span class="level-card__num">' + id + '</span><span class="level-card__name"></span>' +
        '<span class="level-card__meta"><span class="level-card__best">' +
        (locked ? 'Locked' : 'Best <strong>' + (best || '&mdash;') + '</strong>') +
        '</span><span>Target ' + def.target + '</span></span>';
      b.querySelector('.level-card__name').textContent = def.name;
      if (locked) { b.setAttribute('aria-disabled', 'true'); b.setAttribute('aria-label', 'Level ' + id + ', locked'); }
      else b.setAttribute('aria-label', 'Level ' + id + ', ' + def.name + (best ? ', best ' + best + ' moves' : ', not completed') + ', target ' + def.target);
      grid.appendChild(b);
    });
  }

  /* ----- level lifecycle ----- */
  function persistRun() {
    progress.run = game.seq.length && !game.won ? { level: game.id, seq: game.seq.join('') } : null;
    // after beating a level (not the last), "Continue" should open the next unlocked level
    progress.current = game.won && game.id < LEVELS.length ? game.id + 1 : game.id;
    saveProgress();
  }
  function cancelWinTimer() { if (game.winTimer) { clearTimeout(game.winTimer); game.winTimer = null; } }
  function closeWin() {
    var w = $('#win');
    w.classList.remove('is-open');
    w.setAttribute('aria-hidden', 'true');
  }
  function loadLevel(id, resume) {
    cancelWinTimer(); closeWin(); finishAnim();
    id = Math.min(Math.max(1, id), LEVELS.length);
    game.id = id; game.def = levelDef(id);
    var st = E.parseLevel(game.def.grid), history = [], seq = [];
    if (resume && progress.run && progress.run.level === id) {
      // rebuild the in-progress run by replaying through the engine; any inconsistency discards it
      var s2 = st, ok = true;
      for (var i = 0; i < progress.run.seq.length; i++) {
        var r = E.tilt(s2, progress.run.seq[i]);
        if (!r.moved) { ok = false; break; }
        history.push(s2); seq.push(progress.run.seq[i]); s2 = r.state;
      }
      if (ok && !E.isWon(s2)) st = s2; else { history = []; seq = []; }
    }
    game.state = st; game.history = history; game.seq = seq; game.won = false;
    buildBoard();
    renderState(st);
    updateHud(false);
    persistRun();
  }
  function restart() {
    if (screen !== 'game' && !game.won) return;
    cancelWinTimer(); closeWin(); finishAnim();
    game.state = E.parseLevel(game.def.grid); game.history = []; game.seq = []; game.won = false;
    renderState(game.state);
    updateHud(false);
    persistRun();
    sfx('restart');
  }
  function undo() {
    if (screen !== 'game') return;
    finishAnim();
    if (!game.history.length) return;
    cancelWinTimer(); closeWin();
    game.state = game.history.pop(); game.seq.pop(); game.won = false;
    renderState(game.state);
    updateHud(true);
    persistRun();
    sfx('undo');
  }

  /* ----- moves ----- */
  function pathsOverlap(a, b) {
    for (var i = 0; i < b.length; i++) for (var j = 0; j < a.length; j++) if (a[j][0] === b[i][0] && a[j][1] === b[i][1]) return true;
    return false;
  }
  function spawnRipple(id, cell) {
    var lc = id.toLowerCase();
    var rp = el('div', 'ripple ripple--' + lc, '--x:' + cell[1] + ';--y:' + cell[0]);
    rp.appendChild(document.createElement('i')); rp.appendChild(document.createElement('i'));
    board.appendChild(rp);
    setTimeout(function () { if (rp.parentNode) rp.parentNode.removeChild(rp); }, 900);
  }
  function animateMove(dir, events) {
    var reduce = reduceMq.matches, vert = dir === 'U' || dir === 'D', end = 0, firstEnd = 0, firstPath = null;
    // board tilt
    board.classList.remove('tilt-up', 'tilt-down', 'tilt-left', 'tilt-right');
    void board.offsetWidth;
    if (!reduce) board.classList.add(DIR_CLASS[dir]);
    sfx('slide');
    events.forEach(function (ev, idx) {
      var steps = ev.path.length - 1;
      if (steps === 0) return;
      var p = pieces[ev.id];
      if (!p) return;
      var dur = reduce ? 70 : Math.min(90 + 48 * steps, 380);
      // If the follower's path crosses cells the leader occupies/crosses, wait for the leader so they never visually overlap.
      var delay = (idx === 1 && firstPath && pathsOverlap(firstPath, ev.path)) ? firstEnd : 0;
      var last = ev.path[steps];
      p.classList.remove('squash-h', 'squash-v', 'is-blocked');
      p.style.setProperty('--slide-ms', dur + 'ms');
      p.style.transitionDelay = delay + 'ms';
      var startSlide = function () { p.classList.add('is-sliding', vert ? 'dir-v' : 'dir-h'); };
      if (delay) sched(startSlide, delay); else startSlide();
      p.style.setProperty('--x', last[1]);
      p.style.setProperty('--y', last[0]);
      var finish = delay + dur;
      if (idx === 0) { firstEnd = finish; firstPath = ev.path; }
      end = Math.max(end, finish);
      sched(function () {
        p.classList.remove('is-sliding', 'dir-h', 'dir-v');
        if (!reduce) p.classList.add(vert ? 'squash-v' : 'squash-h');
        if (ev.drained) {
          p.classList.add('is-captured');
          drainEls[ev.id.toLowerCase()].classList.add('is-filled');
          spawnRipple(ev.id, last);
          sfx('capture', ev.id);
          sched(function () { if (p.parentNode) p.parentNode.removeChild(p); if (pieces[ev.id] === p) pieces[ev.id] = null; }, reduce ? 160 : 420);
        }
      }, finish);
    });
    return end;
  }
  function bonk(dir) {
    var v = DIR_VEC[dir], reduce = reduceMq.matches;
    ['A', 'B'].forEach(function (id) {
      var p = pieces[id];
      if (!p) return;
      p.classList.remove('is-blocked');
      void p.offsetWidth;
      p.style.setProperty('--bump-x', (v[0] * 4) + 'px');
      p.style.setProperty('--bump-y', (v[1] * 4) + 'px');
      if (!reduce) p.classList.add('is-blocked');
    });
    sfx('bump');
  }
  function tryMove(dir) {
    if (screen !== 'game' || game.won || $('#win').classList.contains('is-open')) return false;
    finishAnim();                                    // snap any running animation so rapid input never corrupts state
    var r = E.tilt(game.state, dir);
    if (!r.moved) { bonk(dir); return false; }       // no-op tilt: not counted, not undoable
    game.history.push(game.state);
    game.seq.push(dir);
    game.state = r.state;
    var end = animateMove(dir, r.events);
    var won = E.isWon(game.state);
    if (won) {
      game.won = true;
      recordWin();
      cancelWinTimer();
      game.winTimer = setTimeout(function () { game.winTimer = null; openWin(); }, end + (reduceMq.matches ? 200 : 450));
    }
    updateHud(true);
    persistRun();
    return true;
  }
  function recordWin() {
    var id = game.id, m = game.state.moves;
    if (!progress.best[id] || m < progress.best[id]) progress.best[id] = m;
    if (id < LEVELS.length) progress.unlocked = Math.max(progress.unlocked, id + 1);
    progress.run = null;
    saveProgress();
  }
  function openWin() {
    var def = game.def, m = game.state.moves, best = progress.best[game.id];
    var last = game.id >= LEVELS.length;
    $('#win-eyebrow').textContent = 'Level ' + def.id + ' complete';
    $('#win-moves').textContent = m;
    $('#win-target').textContent = def.target;
    $('#win-best').textContent = best;
    var badge = $('#win-badge');
    var par = m <= def.target;
    badge.textContent = par ? 'Target met' : 'Solved - can you hit ' + def.target + '?';
    badge.classList.toggle('is-par', par);
    $('#btn-next').style.display = last ? 'none' : '';
    var w = $('#win');
    w.classList.add('is-open');
    w.setAttribute('aria-hidden', 'false');
    sfx('win');
    var f = last ? $('#btn-replay') : $('#btn-next');
    if (f && f.focus) { try { f.focus({ preventScroll: true }); } catch (e) {} }
  }

  /* ------------------------------------------------------------------ input */
  function flashDpad(dir) {
    var name = dir === 'U' ? 'up' : dir === 'D' ? 'down' : dir === 'L' ? 'left' : 'right';
    var b = $('.dpad [data-dir="' + name + '"]');
    if (!b) return;
    b.classList.add('is-pressed');
    setTimeout(function () { b.classList.remove('is-pressed'); }, 130);
  }
  var KEY_DIR = { ArrowUp: 'U', ArrowDown: 'D', ArrowLeft: 'L', ArrowRight: 'R', w: 'U', s: 'D', a: 'L', d: 'R', W: 'U', S: 'D', A: 'L', D: 'R' };
  document.addEventListener('keydown', function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var k = e.key;
    if (screen === 'game') {
      var dir = KEY_DIR[k];
      if (dir) {
        e.preventDefault();
        if (e.repeat) return;
        flashDpad(dir);
        tryMove(dir);
        return;
      }
      if ($('#win').classList.contains('is-open')) return;   // win overlay is modal: no shortcuts underneath it
      if (k === 'z' || k === 'Z') { e.preventDefault(); undo(); }
      else if (k === 'r' || k === 'R') { e.preventDefault(); restart(); }
      else if (k === 'm' || k === 'M') { setMuted(!progress.muted); }
      else if (k === 'Escape') { showScreen('select'); }
    } else if (screen === 'select' && k === 'Escape') { showScreen('game'); }
  });
  // D-pad acts on pointerdown (instant, and immune to browsers swallowing a tap that follows a fast swipe);
  // click with detail===0 (keyboard/assistive activation of the focused button) is handled too.
  $$('.dpad [data-dir]').forEach(function (b) {
    var dir = DIR_NAME[b.getAttribute('data-dir')];
    b.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      tryMove(dir);
    });
    b.addEventListener('click', function (e) { if (e.detail === 0) tryMove(dir); });
  });
  $('#btn-undo').addEventListener('click', undo);
  $('#btn-restart').addEventListener('click', restart);
  $$('.btn--mute').forEach(function (b) { b.addEventListener('click', function () { setMuted(!progress.muted); }); });
  $('#btn-levels').addEventListener('click', function () { finishAnim(); showScreen('select'); });
  $('#btn-select-back').addEventListener('click', function () { showScreen('game'); });
  $('#btn-play').addEventListener('click', function () { sfx('click'); showScreen('game'); });
  $('#btn-title-levels').addEventListener('click', function () { sfx('click'); showScreen('select'); });
  var resetArmed = null;
  $('#btn-reset').addEventListener('click', function () {
    var b = this;
    if (!resetArmed) {
      b.textContent = 'Tap again to erase progress';
      resetArmed = setTimeout(function () { resetArmed = null; b.textContent = 'Reset progress'; }, 3000);
      return;
    }
    clearTimeout(resetArmed); resetArmed = null; b.textContent = 'Reset progress';
    var muted = progress.muted;
    progress = defaults(); progress.muted = muted;
    saveProgress();
    loadLevel(1, false);
    refreshTitle();
  });
  $('#level-grid').addEventListener('click', function (e) {
    var card = e.target.closest ? e.target.closest('.level-card') : null;
    if (!card || card.classList.contains('is-locked') || card.getAttribute('aria-disabled') === 'true') return;
    var id = parseInt(card.getAttribute('data-level'), 10);
    if (!(id >= 1 && id <= progress.unlocked)) return;
    loadLevel(id, !!(progress.run && progress.run.level === id));
    showScreen('game');
  });
  $('#btn-next').addEventListener('click', function () { loadLevel(game.id + 1, false); showScreen('game'); });
  $('#btn-replay').addEventListener('click', function () { restart(); });
  $('#btn-win-levels').addEventListener('click', function () { closeWin(); showScreen('select'); });

  // swipe: pointer events on the whole game screen (not on buttons). Dominant axis, >= 24px.
  var swipe = null, THRESH = 24, RATIO = 1.5;
  var gameScreen = $('#screen-game');
  gameScreen.addEventListener('pointerdown', function (e) {
    if (e.target.closest && e.target.closest('button')) { swipe = null; return; }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, fired: false };
  });
  gameScreen.addEventListener('pointermove', function (e) {
    if (!swipe || swipe.fired || e.pointerId !== swipe.id) return;
    var dx = e.clientX - swipe.x, dy = e.clientY - swipe.y, ax = Math.abs(dx), ay = Math.abs(dy);
    if (Math.max(ax, ay) < THRESH) return;
    var dir = null;
    if (ax >= ay * RATIO) dir = dx > 0 ? 'R' : 'L';
    else if (ay >= ax * RATIO) dir = dy > 0 ? 'D' : 'U';
    if (!dir) return;                                // ambiguous diagonal: keep waiting / never fire
    swipe.fired = true;
    e.preventDefault();
    flashDpad(dir);
    tryMove(dir);
  });
  function endSwipe(e) { if (swipe && e.pointerId === swipe.id) swipe = null; }
  gameScreen.addEventListener('pointerup', endSwipe);
  gameScreen.addEventListener('pointercancel', endSwipe);
  // iOS pinch/gesture and context-menu suppression on the play surface
  ['gesturestart', 'gesturechange'].forEach(function (n) { document.addEventListener(n, function (e) { e.preventDefault(); }); });
  gameScreen.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('resize', fitBoard);
  window.addEventListener('orientationchange', function () { setTimeout(fitBoard, 120); });

  /* ------------------------------------------------------------------ test hook (does not alter gameplay) */
  function snapshot() {
    var st = game.state;
    return {
      screen: screen, level: game.id, moves: st.moves, won: game.won, historyLength: game.history.length,
      animating: isAnimating(), winOpen: $('#win').classList.contains('is-open'), muted: progress.muted,
      drops: { A: { r: st.drops.A.r, c: st.drops.A.c, drained: st.drops.A.drained }, B: { r: st.drops.B.r, c: st.drops.B.c, drained: st.drops.B.drained } }
    };
  }
  var KEYNAME = { U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight' };
  window.__tideglass = {
    getState: snapshot,
    moveCount: function () { return game.state.moves; },
    level: function () { return game.id; },
    // Drives the SAME path as a physical key press: dispatches keydown on document, handled by the real keyboard listener.
    replay: function (seqString, delayMs) {
      var seq = String(seqString || '').toUpperCase().replace(/[^UDLR]/g, '').split('');
      var gap = delayMs || 0;
      return new Promise(function (resolve) {
        var i = 0;
        (function step() {
          if (i >= seq.length) { resolve(snapshot()); return; }
          document.dispatchEvent(new KeyboardEvent('keydown', { key: KEYNAME[seq[i++]], bubbles: true, cancelable: true }));
          if (gap) setTimeout(step, gap); else step();
        })();
      });
    }
  };

  /* ------------------------------------------------------------------ boot */
  setMuted(progress.muted, true);
  loadLevel(progress.current, true);
  showScreen('title');
})();

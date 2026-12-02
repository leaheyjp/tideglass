/* Tideglass engine: pure, dependency-free. Rules: see shared/rules.md.
 * UMD: works as CommonJS (node) and as window.TideglassEngine (browser). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TideglassEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DIRS = { U: [-1, 0], D: [1, 0], L: [0, -1], R: [0, 1] };

  function parseLevel(rows) {
    var h = rows.length, w = rows[0].length;
    var walls = [], drains = { a: null, b: null }, drops = { A: null, B: null };
    for (var r = 0; r < h; r++) {
      if (rows[r].length !== w) throw new Error('ragged row ' + r);
      var wallRow = '';
      for (var c = 0; c < w; c++) {
        var ch = rows[r][c];
        if (ch === '#') { wallRow += '#'; continue; }
        wallRow += '.';
        if (ch === 'A' || ch === 'B') drops[ch] = { r: r, c: c, drained: false };
        else if (ch === 'a') drains.a = [r, c];
        else if (ch === 'b') drains.b = [r, c];
        else if (ch !== '.') throw new Error('bad char ' + ch);
      }
      walls.push(wallRow);
    }
    if (!drops.A || !drops.B || !drains.a || !drains.b) throw new Error('level needs A, B, a, b');
    return { w: w, h: h, walls: walls, drains: drains, drops: drops, moves: 0 };
  }

  function isWall(state, r, c) {
    return r < 0 || c < 0 || r >= state.h || c >= state.w || state.walls[r][c] === '#';
  }

  // Progress along the motion direction: larger = further ahead (moves first).
  function progress(d, dir) { return d.r * DIRS[dir][0] + d.c * DIRS[dir][1]; }

  function tilt(state, dir) {
    var v = DIRS[dir];
    if (!v) throw new Error('bad dir ' + dir);
    var drops = { A: copy(state.drops.A), B: copy(state.drops.B) };
    var order = ['A', 'B'];
    // Further along dir goes first. Ties (different lines, can never collide): A first.
    if (!drops.A.drained && !drops.B.drained && progress(drops.B, dir) > progress(drops.A, dir)) order = ['B', 'A'];
    var events = [], moved = false;
    for (var i = 0; i < 2; i++) {
      var id = order[i], d = drops[id], other = drops[id === 'A' ? 'B' : 'A'];
      var path = [[d.r, d.c]];
      var drained = false;
      if (!d.drained) {
        var drain = state.drains[id.toLowerCase()];
        while (true) {
          var nr = d.r + v[0], nc = d.c + v[1];
          if (isWall(state, nr, nc)) break;
          if (!other.drained && other.r === nr && other.c === nc) break;
          d.r = nr; d.c = nc; path.push([nr, nc]);
          if (nr === drain[0] && nc === drain[1]) { d.drained = true; drained = true; break; }
        }
        if (path.length > 1) moved = true;
      }
      events.push({ id: id, path: path, drained: drained });
    }
    if (!moved) return { state: state, moved: false, events: events };
    return {
      state: { w: state.w, h: state.h, walls: state.walls, drains: state.drains, drops: drops, moves: state.moves + 1 },
      moved: true, events: events
    };
  }

  function copy(d) { return { r: d.r, c: d.c, drained: d.drained }; }
  function isWon(state) { return state.drops.A.drained && state.drops.B.drained; }
  function stateKey(state) {
    function k(d) { return d.drained ? 'X' : d.r + ',' + d.c; }
    return k(state.drops.A) + '|' + k(state.drops.B);
  }

  // Optional helper (not part of the core rules): can this state still reach a win?
  // Tiny BFS (a few hundred states per level). Lets the UI say "no way out - undo" if desired.
  function canStillWin(state) {
    var seen = {}, queue = [state];
    seen[stateKey(state)] = true;
    while (queue.length) {
      var s = queue.pop();
      if (isWon(s)) return true;
      for (var d in DIRS) {
        var r = tilt(s, d);
        if (!r.moved) continue;
        var k = stateKey(r.state);
        if (!seen[k]) { seen[k] = true; queue.push(r.state); }
      }
    }
    return false;
  }

  return { parseLevel: parseLevel, tilt: tilt, isWon: isWon, stateKey: stateKey, canStillWin: canStillWin, DIRS: DIRS };
});

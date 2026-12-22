import {
  addPlayer,
  commitSubQueue,
  createInitialState,
  formatDuration,
  getGameTimes,
  getPlayerTimes,
  movePlayerDirect,
  normalizeState,
  pauseClock,
  removePlayer,
  resetGameKeepRoster,
  selectPlayerForSub,
  sortPlayers,
  startClock,
  undo,
  updatePlayer,
} from '../js/state.js';
import { clearSavedState, loadState, saveState } from '../js/storage.js';

const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

function assertEqual(actual, expected, message = '') {
  if (actual !== expected) {
    throw new Error(`${message ? message + ': ' : ''}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assert(condition, message = 'Assertion failed') {
  if (!condition) {
    throw new Error(message);
  }
}

function getByName(state, name) {
  const player = state.players.find((p) => p.name === name);
  assert(Boolean(player), `Player "${name}" not found`);
  return player;
}

const MIN = 60_000;
const SEC = 1_000;

test('formatDuration formats MM:SS and H:MM:SS accurately', () => {
  assertEqual(formatDuration(0), '00:00');
  assertEqual(formatDuration(9_500), '00:09');
  assertEqual(formatDuration(65_000), '01:05');
  assertEqual(formatDuration(3_661_000), '1:01:01');
  assertEqual(formatDuration(-5000), '00:00');
});

test('add, edit, and remove players including queued & on-field cleanup', () => {
  let s = createInitialState();
  s = addPlayer(s, { name: 'Maya', onField: true });
  s = addPlayer(s, { name: 'Leo', onField: false });
  s = addPlayer(s, { name: '   ' }); // ignored
  assertEqual(s.players.length, 2, 'roster size');

  const maya = getByName(s, 'Maya');
  const leo = getByName(s, 'Leo');

  // Edit player name
  s = updatePlayer(s, maya.id, { name: 'Maya R.' });
  assertEqual(getByName(s, 'Maya R.').name, 'Maya R.');

  // Pair Maya <-> Leo, then remove Maya -> queue should clear cleanly
  s = selectPlayerForSub(s, maya.id);
  s = selectPlayerForSub(s, leo.id);
  assertEqual(s.subQueue.length, 1, 'pair staged');

  s = removePlayer(s, maya.id);
  assertEqual(s.players.length, 1, 'maya removed');
  assertEqual(s.subQueue.length, 0, 'queue cleaned up');
  assertEqual(s.selectedPlayerId, null, 'selection cleared');
});

test('setting starting lineup via direct moves before kickoff keeps timers at 00:00', () => {
  const t0 = 1_000_000;
  let s = createInitialState();
  s = addPlayer(s, { name: 'A' }, t0);
  s = addPlayer(s, { name: 'B' }, t0);
  s = movePlayerDirect(s, getByName(s, 'A').id, true, t0);

  const a = getByName(s, 'A');
  const b = getByName(s, 'B');
  assertEqual(a.onField, true);
  assertEqual(b.onField, false);
  const tA = getPlayerTimes(a, s.game.isRunning, t0 + 10 * MIN);
  assertEqual(tA.currentStintMs, 0);
  assertEqual(tA.totalPlayedMs, 0);
});

test('continuous master clock start, pause, and resume across stoppages', () => {
  const t0 = 2_000_000;
  let s = createInitialState();
  s = addPlayer(s, { name: 'Jordan', onField: true }, t0);
  s = addPlayer(s, { name: 'Sam', onField: false }, t0);

  // Run for 3 minutes
  s = startClock(s, t0);
  let g = getGameTimes(s.game, t0 + 3 * MIN);
  let j = getPlayerTimes(getByName(s, 'Jordan'), s.game.isRunning, t0 + 3 * MIN);
  assertEqual(g.totalMs, 3 * MIN);
  assertEqual(j.currentStintMs, 3 * MIN);
  assertEqual(j.totalPlayedMs, 3 * MIN);

  // Pause at 3 min and wait 2 min (injury stoppage or halftime)
  s = pauseClock(s, t0 + 3 * MIN);
  g = getGameTimes(s.game, t0 + 5 * MIN);
  j = getPlayerTimes(getByName(s, 'Jordan'), s.game.isRunning, t0 + 5 * MIN);
  assertEqual(g.totalMs, 3 * MIN, 'clock paused during stoppage');
  assertEqual(j.totalPlayedMs, 3 * MIN, 'player paused during stoppage');

  // Resume at 5 min for 5 more minutes -> 8 min continuous total
  s = startClock(s, t0 + 5 * MIN);
  g = getGameTimes(s.game, t0 + 10 * MIN);
  j = getPlayerTimes(getByName(s, 'Jordan'), s.game.isRunning, t0 + 10 * MIN);
  assertEqual(g.totalMs, 8 * MIN, 'continuous game clock resumes accurately');
  assertEqual(j.currentStintMs, 8 * MIN, 'stint continues across pause/resume');
  assertEqual(j.totalPlayedMs, 8 * MIN, 'total continues across pause/resume');
});

test('simulated phone lock / sleep (+5 min timestamp jump) produces exact ms timing', () => {
  const t0 = 5_000_000;
  let s = createInitialState();
  s = addPlayer(s, { name: 'Elena', onField: true }, t0);
  s = startClock(s, t0);

  // Simulate screen locking for 5 min 17 sec without any interval ticks
  const wakeTime = t0 + 5 * MIN + 17 * SEC;
  const g = getGameTimes(s.game, wakeTime);
  const elenaTimes = getPlayerTimes(getByName(s, 'Elena'), s.game.isRunning, wakeTime);

  assertEqual(g.totalMs, 5 * MIN + 17 * SEC);
  assertEqual(elenaTimes.currentStintMs, 5 * MIN + 17 * SEC);
  assertEqual(elenaTimes.totalPlayedMs, 5 * MIN + 17 * SEC);
});

test('quick 1-for-1 swap and queued 3-pair multi-sub (running & paused)', () => {
  const t0 = 8_000_000;
  let s = createInitialState();
  for (const name of ['F1', 'F2', 'F3', 'F4']) {
    s = addPlayer(s, { name, onField: true }, t0);
  }
  for (const name of ['B1', 'B2', 'B3', 'B4']) {
    s = addPlayer(s, { name, onField: false }, t0);
  }

  s = startClock(s, t0);

  // At 4:00, quick 1-for-1 swap: F1 out, B1 in (selected Bench first then Field!)
  s = selectPlayerForSub(s, getByName(s, 'B1').id);
  s = selectPlayerForSub(s, getByName(s, 'F1').id);
  assertEqual(s.subQueue.length, 1);
  s = commitSubQueue(s, t0 + 4 * MIN);

  assertEqual(getByName(s, 'F1').onField, false);
  assertEqual(getByName(s, 'B1').onField, true);
  assertEqual(getPlayerTimes(getByName(s, 'F1'), true, t0 + 6 * MIN).currentStintMs, 0);
  assertEqual(getPlayerTimes(getByName(s, 'F1'), true, t0 + 6 * MIN).totalPlayedMs, 4 * MIN);
  assertEqual(getPlayerTimes(getByName(s, 'B1'), true, t0 + 6 * MIN).currentStintMs, 2 * MIN);
  assertEqual(getPlayerTimes(getByName(s, 'B1'), true, t0 + 6 * MIN).totalPlayedMs, 2 * MIN);

  // Queue 3 pairs simultaneously and confirm at 7:00
  s = selectPlayerForSub(s, getByName(s, 'F2').id);
  s = selectPlayerForSub(s, getByName(s, 'B2').id);
  s = selectPlayerForSub(s, getByName(s, 'F3').id);
  s = selectPlayerForSub(s, getByName(s, 'B3').id);
  s = selectPlayerForSub(s, getByName(s, 'F4').id);
  s = selectPlayerForSub(s, getByName(s, 'B4').id);
  assertEqual(s.subQueue.length, 3, 'three pairs staged');

  s = commitSubQueue(s, t0 + 7 * MIN);
  assertEqual(s.subQueue.length, 0, 'queue cleared after commit');
  for (const name of ['F2', 'F3', 'F4']) {
    const p = getByName(s, name);
    assertEqual(p.onField, false);
    assertEqual(getPlayerTimes(p, true, t0 + 9 * MIN).totalPlayedMs, 7 * MIN);
    assertEqual(getPlayerTimes(p, true, t0 + 9 * MIN).currentStintMs, 0);
  }
  for (const name of ['B2', 'B3', 'B4']) {
    const p = getByName(s, name);
    assertEqual(p.onField, true);
    assertEqual(getPlayerTimes(p, true, t0 + 9 * MIN).currentStintMs, 2 * MIN);
    assertEqual(getPlayerTimes(p, true, t0 + 9 * MIN).totalPlayedMs, 2 * MIN);
  }

  // Pause at 9:00 and swap B1 out, F1 back in while paused (at halftime)
  s = pauseClock(s, t0 + 9 * MIN);
  s = selectPlayerForSub(s, getByName(s, 'B1').id);
  s = selectPlayerForSub(s, getByName(s, 'F1').id);
  s = commitSubQueue(s, t0 + 10 * MIN);

  // Resume at 12:00 and play 3 min -> F1 should have 4:00 prior + 3:00 new = 7:00 total, 3:00 stint
  s = startClock(s, t0 + 12 * MIN);
  const f1Times = getPlayerTimes(getByName(s, 'F1'), true, t0 + 15 * MIN);
  assertEqual(f1Times.currentStintMs, 3 * MIN, 'F1 new stint after re-entering');
  assertEqual(f1Times.totalPlayedMs, 7 * MIN, 'F1 cumulative total preserved');
});

test('tapping a queued player unqueues their pair cleanly', () => {
  let s = createInitialState();
  s = addPlayer(s, { name: 'F1', onField: true });
  s = addPlayer(s, { name: 'B1', onField: false });
  s = selectPlayerForSub(s, getByName(s, 'F1').id);
  s = selectPlayerForSub(s, getByName(s, 'B1').id);
  assertEqual(s.subQueue.length, 1);

  s = selectPlayerForSub(s, getByName(s, 'B1').id);
  assertEqual(s.subQueue.length, 0);
});

test('sorting orders On Field by longest shift and Bench by least total', () => {
  const t0 = 1_000_000;
  let s = createInitialState();
  s = addPlayer(s, { name: 'Early', onField: true }, t0);
  s = addPlayer(s, { name: 'Late', onField: true }, t0);
  s = addPlayer(s, { name: 'SubHigh', onField: false }, t0);
  s = addPlayer(s, { name: 'SubLow', onField: false }, t0);

  s = startClock(s, t0);
  // Swap Late out & back in at 2 min so Early has longer stint
  s = movePlayerDirect(s, getByName(s, 'Late').id, false, t0 + 2 * MIN);
  s = movePlayerDirect(s, getByName(s, 'Late').id, true, t0 + 2 * MIN);

  // Give SubHigh 1 minute of play then bench
  s = movePlayerDirect(s, getByName(s, 'SubHigh').id, true, t0 + 2 * MIN);
  s = movePlayerDirect(s, getByName(s, 'SubHigh').id, false, t0 + 3 * MIN);

  const fieldSorted = sortPlayers(
    s.players.filter((p) => p.onField),
    'stint-desc',
    s.game.isRunning,
    t0 + 4 * MIN
  );
  assertEqual(fieldSorted[0].name, 'Early', 'longest shift first');

  const benchSorted = sortPlayers(
    s.players.filter((p) => !p.onField),
    'total-asc',
    s.game.isRunning,
    t0 + 4 * MIN
  );
  assertEqual(benchSorted[0].name, 'SubLow', 'least total time first');
});

test('undo restores prior roster/timer state and resetGameKeepRoster resets clocks only', () => {
  const t0 = 3_000_000;
  let s = createInitialState();
  s = addPlayer(s, { name: 'Noah', onField: true }, t0);
  s = addPlayer(s, { name: 'Sofia', onField: false }, t0);
  s = startClock(s, t0);

  s = selectPlayerForSub(s, getByName(s, 'Noah').id);
  s = selectPlayerForSub(s, getByName(s, 'Sofia').id);
  s = commitSubQueue(s, t0 + 5 * MIN);
  assertEqual(getByName(s, 'Noah').onField, false);

  s = undo(s);
  assertEqual(getByName(s, 'Noah').onField, true, 'undo reverted swap');
  assertEqual(getPlayerTimes(getByName(s, 'Noah'), s.game.isRunning, t0 + 6 * MIN).totalPlayedMs, 6 * MIN);

  // Reset game keeps roster
  s = resetGameKeepRoster(s, { sendAllToBench: true });
  assertEqual(s.players.length, 2, 'roster retained');
  assertEqual(s.game.totalAccumulatedMs, 0);
  assertEqual(s.game.isRunning, false);
  assertEqual(getByName(s, 'Noah').onField, false);
  assertEqual(getPlayerTimes(getByName(s, 'Noah'), false, t0 + 10 * MIN).totalPlayedMs, 0);
});

test('localStorage round-trip persistence and corrupted data recovery', () => {
  const key = 'soccer_sub_app_test_key';
  clearSavedState(key);

  let s = createInitialState();
  s = addPlayer(s, { name: 'Priya', onField: true }, 1000);
  s = startClock(s, 1000);
  assert(saveState(s, key), 'saveState returned true');

  const loaded = loadState(key);
  assertEqual(loaded.players.length, 1);
  assertEqual(loaded.players[0].name, 'Priya');
  assertEqual(loaded.game.isRunning, true);
  assertEqual(loaded.game.clockStartedAt, 1000);

  // Corrupt storage should fall back safely
  localStorage.setItem(key, '{bad json');
  const recovered = loadState(key);
  assertEqual(recovered.players.length, 0);
  assertEqual(recovered.game.totalAccumulatedMs, 0);

  // normalizeState strips dangling queue pairs and ignores legacy period/number fields
  const messy = normalizeState({
    game: {
      isRunning: false,
      period: 2,
      periodLabel: 'Half',
      periodAccumulatedMs: 120_000,
      totalAccumulatedMs: 600_000,
    },
    players: [{ id: 'p1', name: 'Only', number: '14', onField: true }],
    sort: { field: 'number-asc', bench: 'number-asc' },
    subQueue: [{ outId: 'p1', inId: 'missing' }],
  });
  assertEqual(messy.game.totalAccumulatedMs, 600_000, 'preserves total match time from legacy save');
  assertEqual('period' in messy.game, false, 'strips legacy period field');
  assertEqual('periodLabel' in messy.game, false, 'strips legacy periodLabel field');
  assertEqual('periodAccumulatedMs' in messy.game, false, 'strips legacy periodAccumulatedMs field');
  assertEqual('number' in messy.players[0], false, 'strips legacy player number field');
  assertEqual(messy.sort.field, 'stint-desc', 'falls back legacy field number sort');
  assertEqual(messy.sort.bench, 'total-asc', 'falls back legacy bench number sort');
  assertEqual(messy.subQueue.length, 0);

  clearSavedState(key);
});

// Execute all tests and render report
const resultsEl = document.getElementById('results');
const summaryEl = document.getElementById('summary');

let passed = 0;
let failed = 0;

for (const { name, fn } of tests) {
  const li = document.createElement('li');
  try {
    fn();
    passed += 1;
    li.className = 'pass';
    li.textContent = `PASS — ${name}`;
  } catch (err) {
    failed += 1;
    li.className = 'fail';
    li.textContent = `FAIL — ${name}`;
    const detail = document.createElement('div');
    detail.className = 'error-detail';
    detail.textContent = err instanceof Error ? err.message : String(err);
    li.appendChild(detail);
  }
  resultsEl.appendChild(li);
}

summaryEl.className = failed === 0 ? 'pass-bg' : 'fail-bg';
summaryEl.textContent = `${passed}/${tests.length} tests passed (${failed} failed)`;
document.body.dataset.testStatus = failed === 0 ? 'pass' : 'fail';

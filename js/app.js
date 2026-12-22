import {
  addPlayer,
  clearSelection,
  clearSubQueue,
  commitSubQueue,
  findQueuedPairForPlayer,
  formatDuration,
  getGameTimes,
  getPlayerTimes,
  movePlayerDirect,
  removePlayer,
  resetGameKeepRoster,
  selectPlayerForSub,
  setSortMode,
  setTheme,
  sortPlayers,
  toggleClock,
  undo,
  unqueueSubPair,
  updatePlayer,
} from './state.js';
import { loadState, saveState } from './storage.js';

const SAMPLE_ROSTER = [
  { name: 'Jordan', onField: true },
  { name: 'Maya', onField: true },
  { name: 'Leo', onField: true },
  { name: 'Priya', onField: true },
  { name: 'Noah', onField: true },
  { name: 'Elena', onField: true },
  { name: 'Caleb', onField: true },
  { name: 'Sofia', onField: false },
  { name: 'Marcus', onField: false },
  { name: 'Hana', onField: false },
  { name: 'Devon', onField: false },
];

// Application state
let state = loadState();
let mobileFilter = 'all'; // 'all' | 'field' | 'bench'
let fieldOrderIds = [];
let benchOrderIds = [];
let tickTimerId = null;
let toastTimerId = null;
let wakeLockSentinel = null;

// DOM references
const el = {
  html: document.documentElement,
  gameClock: document.getElementById('game-clock'),
  btnClockToggle: document.getElementById('btn-clock-toggle'),
  btnClockLabel: document.getElementById('btn-clock-label'),
  btnUndo: document.getElementById('btn-undo'),
  btnOpenRoster: document.getElementById('btn-open-roster'),
  btnOpenSettings: document.getElementById('btn-open-settings'),

  filterPills: Array.from(document.querySelectorAll('.filter-pill')),
  filterFieldCount: document.getElementById('filter-field-count'),
  filterBenchCount: document.getElementById('filter-bench-count'),

  emptyState: document.getElementById('empty-state'),
  btnEmptyAdd: document.getElementById('btn-empty-add'),
  btnLoadSample: document.getElementById('btn-load-sample'),

  splitBoard: document.getElementById('split-board'),
  fieldCount: document.getElementById('field-count'),
  benchCount: document.getElementById('bench-count'),
  sortField: document.getElementById('sort-field'),
  sortBench: document.getElementById('sort-bench'),
  btnBenchAdd: document.getElementById('btn-bench-add'),
  listField: document.getElementById('list-field'),
  listBench: document.getElementById('list-bench'),
  emptyFieldMsg: document.getElementById('empty-field-msg'),
  emptyBenchMsg: document.getElementById('empty-bench-msg'),

  subTray: document.getElementById('sub-tray'),
  traySelectionBar: document.getElementById('tray-selection-bar'),
  traySelectionName: document.getElementById('tray-selection-name'),
  traySelectionHint: document.getElementById('tray-selection-hint'),
  btnDirectMove: document.getElementById('btn-direct-move'),
  btnClearSelection: document.getElementById('btn-clear-selection'),
  trayQueueBar: document.getElementById('tray-queue-bar'),
  trayQueueChips: document.getElementById('tray-queue-chips'),
  btnClearQueue: document.getElementById('btn-clear-queue'),
  btnConfirmSubs: document.getElementById('btn-confirm-subs'),

  toast: document.getElementById('toast'),
  toastMessage: document.getElementById('toast-message'),
  toastUndo: document.getElementById('toast-undo'),

  modalRoster: document.getElementById('modal-roster'),
  formAddPlayer: document.getElementById('form-add-player'),
  inputPlayerName: document.getElementById('input-player-name'),
  inputAddOnField: document.getElementById('input-add-onfield'),
  inputBulkPlayers: document.getElementById('input-bulk-players'),
  btnBulkAdd: document.getElementById('btn-bulk-add'),
  rosterTotalCount: document.getElementById('roster-total-count'),
  rosterManageList: document.getElementById('roster-manage-list'),
  rosterManageEmpty: document.getElementById('roster-manage-empty'),

  modalEditPlayer: document.getElementById('modal-edit-player'),
  formEditPlayer: document.getElementById('form-edit-player'),
  editPlayerId: document.getElementById('edit-player-id'),
  editPlayerName: document.getElementById('edit-player-name'),
  editPlayerStatus: document.getElementById('edit-player-status'),
  editPlayerStint: document.getElementById('edit-player-stint'),
  editPlayerTotal: document.getElementById('edit-player-total'),
  btnEditMove: document.getElementById('btn-edit-move'),
  btnEditRemove: document.getElementById('btn-edit-remove'),

  modalSettings: document.getElementById('modal-settings'),
  chkResetToBench: document.getElementById('chk-reset-to-bench'),
  btnResetGame: document.getElementById('btn-reset-game'),
  wakeLockNote: document.getElementById('wake-lock-note'),
};

function commit(nextState, { resort = false } = {}) {
  state = nextState;
  saveState(state);
  if (resort) {
    computeDisplayOrder(Date.now());
  } else {
    syncDisplayOrderIds();
  }
  render();
  syncWakeLock();
}

function computeDisplayOrder(now = Date.now()) {
  const onField = state.players.filter((p) => p.onField);
  const onBench = state.players.filter((p) => !p.onField);
  fieldOrderIds = sortPlayers(onField, state.sort.field, state.game.isRunning, now).map((p) => p.id);
  benchOrderIds = sortPlayers(onBench, state.sort.bench, state.game.isRunning, now).map((p) => p.id);
}

/**
 * Keeps row ordering stable during live play so rows don't jump under a coach's thumb,
 * while appending any newly added/moved players cleanly.
 */
function syncDisplayOrderIds() {
  const fieldSet = new Set(state.players.filter((p) => p.onField).map((p) => p.id));
  const benchSet = new Set(state.players.filter((p) => !p.onField).map((p) => p.id));

  fieldOrderIds = fieldOrderIds.filter((id) => fieldSet.has(id));
  for (const id of fieldSet) {
    if (!fieldOrderIds.includes(id)) fieldOrderIds.push(id);
  }

  benchOrderIds = benchOrderIds.filter((id) => benchSet.has(id));
  for (const id of benchSet) {
    if (!benchOrderIds.includes(id)) benchOrderIds.push(id);
  }
}

function getOrderedPlayers(ids) {
  const byId = new Map(state.players.map((p) => [p.id, p]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

function formatShortPlayerName(player) {
  return player.name;
}

function showToast(message, { allowUndo = false } = {}) {
  if (toastTimerId) clearTimeout(toastTimerId);
  el.toastMessage.textContent = message;
  el.toastUndo.hidden = !allowUndo || state.undoStack.length === 0;
  el.toast.hidden = false;
  toastTimerId = setTimeout(() => {
    el.toast.hidden = true;
  }, 3600);
}

/* ============================================================================
   Rendering
   ============================================================================ */
function render() {
  const now = Date.now();
  el.html.dataset.theme = state.theme;

  // Update theme-color meta tag for mobile browser chrome
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', state.theme === 'dark' ? '#0f291c' : '#14532d');
  }

  // Master Clock header
  const isRunning = state.game.isRunning;
  el.btnClockToggle.classList.toggle('is-running', isRunning);
  el.btnClockToggle.classList.toggle('is-paused', !isRunning);
  el.btnClockToggle.setAttribute('aria-pressed', String(isRunning));
  el.btnClockToggle.querySelector('.btn-clock-icon').textContent = isRunning ? '❚❚' : '▶';
  el.btnClockLabel.textContent = isRunning ? 'Pause' : 'Start';
  el.btnUndo.disabled = state.undoStack.length === 0;

  // Counts & empty state
  const fieldPlayers = getOrderedPlayers(fieldOrderIds);
  const benchPlayers = getOrderedPlayers(benchOrderIds);
  const hasPlayers = state.players.length > 0;

  el.emptyState.hidden = hasPlayers;
  el.splitBoard.hidden = !hasPlayers;

  el.fieldCount.textContent = String(fieldPlayers.length);
  el.benchCount.textContent = String(benchPlayers.length);
  el.filterFieldCount.textContent = String(fieldPlayers.length);
  el.filterBenchCount.textContent = String(benchPlayers.length);

  el.sortField.value = state.sort.field;
  el.sortBench.value = state.sort.bench;

  el.splitBoard.dataset.viewFilter = mobileFilter;
  for (const pill of el.filterPills) {
    pill.classList.toggle('is-active', pill.dataset.filter === mobileFilter);
  }

  // Player lists
  renderPlayerList(el.listField, fieldPlayers, true, now);
  renderPlayerList(el.listBench, benchPlayers, false, now);
  el.emptyFieldMsg.hidden = fieldPlayers.length > 0;
  el.emptyBenchMsg.hidden = benchPlayers.length > 0;

  // Tray
  renderSubTray();

  // Settings active states
  for (const btn of document.querySelectorAll('[data-theme-choice]')) {
    btn.classList.toggle('is-active', btn.dataset.themeChoice === state.theme);
  }

  // Roster modal list (keep synced whenever open)
  if (el.modalRoster.open) {
    renderRosterManageList();
  }

  // Immediately sync live timer readouts & fairness bars
  updateLiveTimers(now);
}

function renderPlayerList(container, players, isField, now) {
  const byId = new Map(state.players.map((p) => [p.id, p]));
  const fragment = document.createDocumentFragment();

  for (const player of players) {
    const li = document.createElement('li');
    li.className = 'player-row';
    li.dataset.playerId = player.id;

    const queuedPair = findQueuedPairForPlayer(state, player.id);
    const isSelected = state.selectedPlayerId === player.id;
    let statusBadge = null;

    if (queuedPair) {
      if (queuedPair.outId === player.id) {
        li.classList.add('is-queued-out');
        const inPlayer = byId.get(queuedPair.inId);
        statusBadge = {
          className: 'pill-out',
          text: inPlayer ? `OUT ⇄ ${inPlayer.name}` : 'OUT',
        };
      } else {
        li.classList.add('is-queued-in');
        const outPlayer = byId.get(queuedPair.outId);
        statusBadge = {
          className: 'pill-in',
          text: outPlayer ? `IN ⇄ ${outPlayer.name}` : 'IN',
        };
      }
    } else if (isSelected) {
      li.classList.add('is-selected');
      statusBadge = {
        className: 'pill-selected',
        text: isField ? 'Selected · Tap Bench' : 'Selected · Tap Field',
      };
    }

    const tapBtn = document.createElement('button');
    tapBtn.type = 'button';
    tapBtn.className = 'player-tap-area';
    tapBtn.dataset.action = 'select';
    tapBtn.dataset.playerId = player.id;

    const identity = document.createElement('div');
    identity.className = 'player-identity';

    const nameBlock = document.createElement('div');
    nameBlock.className = 'player-name-block';

    const nameEl = document.createElement('span');
    nameEl.className = 'player-name';
    nameEl.textContent = player.name;
    nameBlock.appendChild(nameEl);

    if (statusBadge) {
      const pill = document.createElement('span');
      pill.className = `player-status-pill ${statusBadge.className}`;
      pill.textContent = statusBadge.text;
      nameBlock.appendChild(pill);
    }

    identity.appendChild(nameBlock);

    const timers = document.createElement('div');
    timers.className = 'player-timers';
    const times = getPlayerTimes(player, state.game.isRunning, now);

    if (isField) {
      const stintCell = document.createElement('div');
      stintCell.className = 'timer-cell';
      const stintVal = document.createElement('span');
      stintVal.className = 'timer-value tabular';
      stintVal.dataset.timerStint = player.id;
      stintVal.textContent = formatDuration(times.currentStintMs);
      const stintLbl = document.createElement('span');
      stintLbl.className = 'timer-label';
      stintLbl.textContent = 'Since In';
      stintCell.append(stintVal, stintLbl);
      timers.appendChild(stintCell);

      const totalCell = document.createElement('div');
      totalCell.className = 'timer-cell timer-secondary';
      const totalVal = document.createElement('span');
      totalVal.className = 'timer-value tabular';
      totalVal.dataset.timerTotal = player.id;
      totalVal.textContent = formatDuration(times.totalPlayedMs);
      const totalLbl = document.createElement('span');
      totalLbl.className = 'timer-label';
      totalLbl.textContent = 'Total';
      totalCell.append(totalVal, totalLbl);
      timers.appendChild(totalCell);
    } else {
      const totalCell = document.createElement('div');
      totalCell.className = 'timer-cell';
      const totalVal = document.createElement('span');
      totalVal.className = 'timer-value tabular';
      totalVal.dataset.timerTotal = player.id;
      totalVal.textContent = formatDuration(times.totalPlayedMs);
      const totalLbl = document.createElement('span');
      totalLbl.className = 'timer-label';
      totalLbl.textContent = 'Total';
      totalCell.append(totalVal, totalLbl);
      timers.appendChild(totalCell);
    }

    tapBtn.append(identity, timers);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'player-row-edit';
    editBtn.dataset.action = 'edit';
    editBtn.dataset.playerId = player.id;
    editBtn.setAttribute('aria-label', `Edit ${player.name}`);
    editBtn.title = `Edit ${player.name}`;
    editBtn.textContent = '⋮';

    const track = document.createElement('div');
    track.className = 'fairness-track';
    const fill = document.createElement('div');
    fill.className = 'fairness-fill';
    fill.dataset.fairnessBar = player.id;
    track.appendChild(fill);

    li.append(tapBtn, editBtn, track);
    fragment.appendChild(li);
  }

  container.replaceChildren(fragment);
}

function renderSubTray() {
  const byId = new Map(state.players.map((p) => [p.id, p]));
  const selected = state.selectedPlayerId ? byId.get(state.selectedPlayerId) : null;
  const hasQueue = state.subQueue.length > 0;
  const showTray = Boolean(selected) || hasQueue;

  el.subTray.hidden = !showTray;
  document.body.classList.toggle('has-tray', showTray);

  if (!showTray) return;

  if (selected) {
    el.traySelectionBar.hidden = false;
    el.traySelectionName.textContent = formatShortPlayerName(selected);
    el.traySelectionHint.textContent = selected.onField
      ? 'Tap a Bench player to pair a swap, or send straight to Bench'
      : 'Tap an On Field player to pair a swap, or send straight to Field';
    el.btnDirectMove.textContent = selected.onField ? '→ Bench' : '→ Field';
  } else {
    el.traySelectionBar.hidden = true;
  }

  if (hasQueue) {
    el.trayQueueBar.hidden = false;
    const frag = document.createDocumentFragment();
    for (const pair of state.subQueue) {
      const outP = byId.get(pair.outId);
      const inP = byId.get(pair.inId);
      if (!outP || !inP) continue;

      const chip = document.createElement('span');
      chip.className = 'sub-chip';

      const outSpan = document.createElement('span');
      outSpan.className = 'sub-chip-out';
      outSpan.textContent = outP.name;

      const arrow = document.createElement('span');
      arrow.className = 'sub-chip-arrow';
      arrow.textContent = '⇄';

      const inSpan = document.createElement('span');
      inSpan.className = 'sub-chip-in';
      inSpan.textContent = inP.name;

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'sub-chip-remove';
      rmBtn.dataset.action = 'unqueue';
      rmBtn.dataset.outId = pair.outId;
      rmBtn.dataset.inId = pair.inId;
      rmBtn.setAttribute('aria-label', `Remove swap ${outP.name} and ${inP.name}`);
      rmBtn.textContent = '✕';

      chip.append(outSpan, arrow, inSpan, rmBtn);
      frag.appendChild(chip);
    }
    el.trayQueueChips.replaceChildren(frag);
    const count = state.subQueue.length;
    el.btnConfirmSubs.textContent = count === 1 ? 'Confirm Sub' : `Confirm Subs (${count})`;
  } else {
    el.trayQueueBar.hidden = true;
  }
}

function renderRosterManageList() {
  const players = sortPlayers(state.players, 'name-asc', state.game.isRunning, Date.now());
  el.rosterTotalCount.textContent = String(players.length);
  el.rosterManageEmpty.hidden = players.length > 0;

  const frag = document.createDocumentFragment();
  for (const player of players) {
    const li = document.createElement('li');
    li.className = 'roster-manage-item';

    const meta = document.createElement('div');
    meta.className = 'roster-manage-meta';

    const name = document.createElement('span');
    name.className = 'roster-manage-name';
    name.textContent = player.name;

    const tag = document.createElement('span');
    tag.className = `roster-manage-tag ${player.onField ? 'tag-field' : 'tag-bench'}`;
    tag.textContent = player.onField ? 'Field' : 'Bench';

    meta.append(name, tag);

    const actions = document.createElement('div');
    actions.className = 'roster-manage-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-secondary btn-sm';
    editBtn.dataset.action = 'manage-edit';
    editBtn.dataset.playerId = player.id;
    editBtn.textContent = 'Edit';

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger-outline btn-sm';
    delBtn.dataset.action = 'manage-remove';
    delBtn.dataset.playerId = player.id;
    delBtn.setAttribute('aria-label', `Remove ${player.name}`);
    delBtn.textContent = 'Remove';

    actions.append(editBtn, delBtn);
    li.append(meta, actions);
    frag.appendChild(li);
  }

  el.rosterManageList.replaceChildren(frag);
}

/**
 * In-place live timer updater (no DOM rebuilds, zero tap interruption).
 */
function updateLiveTimers(now = Date.now()) {
  const gameTimes = getGameTimes(state.game, now);
  el.gameClock.textContent = formatDuration(gameTimes.totalMs);

  let maxTotalMs = 0;
  const timesById = new Map();
  for (const p of state.players) {
    const t = getPlayerTimes(p, state.game.isRunning, now);
    timesById.set(p.id, t);
    if (t.totalPlayedMs > maxTotalMs) maxTotalMs = t.totalPlayedMs;
  }

  for (const node of document.querySelectorAll('[data-timer-stint]')) {
    const t = timesById.get(node.dataset.timerStint);
    if (t) {
      const text = formatDuration(t.currentStintMs);
      if (node.textContent !== text) node.textContent = text;
    }
  }

  for (const node of document.querySelectorAll('[data-timer-total]')) {
    const t = timesById.get(node.dataset.timerTotal);
    if (t) {
      const text = formatDuration(t.totalPlayedMs);
      if (node.textContent !== text) node.textContent = text;
    }
  }

  for (const bar of document.querySelectorAll('[data-fairness-bar]')) {
    const t = timesById.get(bar.dataset.fairnessBar);
    if (t) {
      const pct = maxTotalMs > 0 ? Math.min(100, Math.round((t.totalPlayedMs / maxTotalMs) * 100)) : 0;
      const width = `${pct}%`;
      if (bar.style.width !== width) bar.style.width = width;
    }
  }

  // Keep edit modal timers fresh while open
  if (el.modalEditPlayer.open) {
    const t = timesById.get(el.editPlayerId.value);
    if (t) {
      el.editPlayerStint.textContent = formatDuration(t.currentStintMs);
      el.editPlayerTotal.textContent = formatDuration(t.totalPlayedMs);
    }
  }
}

/* ============================================================================
   Modals
   ============================================================================ */
function openRosterModal() {
  renderRosterManageList();
  if (!el.modalRoster.open) {
    el.modalRoster.showModal();
  }
  setTimeout(() => el.inputPlayerName.focus(), 40);
}

function openEditModal(playerId) {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return;

  const times = getPlayerTimes(player, state.game.isRunning, Date.now());
  el.editPlayerId.value = player.id;
  el.editPlayerName.value = player.name;
  el.editPlayerStatus.textContent = player.onField ? 'On Field' : 'Bench';
  el.editPlayerStint.textContent = formatDuration(times.currentStintMs);
  el.editPlayerTotal.textContent = formatDuration(times.totalPlayedMs);
  el.btnEditMove.textContent = player.onField ? 'Move to Bench' : 'Move to Field';

  if (!el.modalEditPlayer.open) {
    el.modalEditPlayer.showModal();
  }
}

function openSettingsModal() {
  if (!('wakeLock' in navigator)) {
    el.wakeLockNote.textContent = 'Screen wake lock is not supported on this browser.';
  } else {
    el.wakeLockNote.textContent =
      'Screen stays awake automatically while the game clock is running.';
  }
  if (!el.modalSettings.open) {
    el.modalSettings.showModal();
  }
}

/* ============================================================================
   Wake Lock (keeps sideline phone/tablet awake while clock runs)
   ============================================================================ */
async function syncWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try {
    if (state.game.isRunning && document.visibilityState === 'visible') {
      if (!wakeLockSentinel) {
        wakeLockSentinel = await navigator.wakeLock.request('screen');
        wakeLockSentinel.addEventListener('release', () => {
          wakeLockSentinel = null;
        });
      }
    } else if (wakeLockSentinel) {
      await wakeLockSentinel.release();
      wakeLockSentinel = null;
    }
  } catch {
    // Wake lock can fail silently on low battery or browser policy
  }
}

/* ============================================================================
   Event Listeners
   ============================================================================ */
function bindEvents() {
  // Master clock controls
  el.btnClockToggle.addEventListener('click', () => {
    const now = Date.now();
    const wasRunning = state.game.isRunning;
    commit(toggleClock(state, now), { resort: wasRunning });
  });

  el.btnUndo.addEventListener('click', () => {
    if (state.undoStack.length === 0) return;
    commit(undo(state), { resort: true });
    showToast('Undid last action');
  });

  el.toastUndo.addEventListener('click', () => {
    if (state.undoStack.length === 0) return;
    commit(undo(state), { resort: true });
    el.toast.hidden = true;
  });

  // Header modal triggers
  el.btnOpenRoster.addEventListener('click', openRosterModal);
  el.btnEmptyAdd.addEventListener('click', openRosterModal);
  el.btnBenchAdd.addEventListener('click', openRosterModal);
  el.btnOpenSettings.addEventListener('click', openSettingsModal);

  // Sample roster loader
  el.btnLoadSample.addEventListener('click', () => {
    const now = Date.now();
    let next = state;
    for (const p of SAMPLE_ROSTER) {
      next = addPlayer(next, p, now);
    }
    commit(next, { resort: true });
    showToast('Loaded 11 sample players (7 on field, 4 on bench)', { allowUndo: true });
  });

  // Mobile filter pills
  for (const pill of el.filterPills) {
    pill.addEventListener('click', () => {
      mobileFilter = pill.dataset.filter || 'all';
      render();
    });
  }

  // Sort dropdowns & manual re-sort
  el.sortField.addEventListener('change', () => {
    commit(setSortMode(state, 'field', el.sortField.value), { resort: true });
  });

  el.sortBench.addEventListener('change', () => {
    commit(setSortMode(state, 'bench', el.sortBench.value), { resort: true });
  });

  for (const btn of document.querySelectorAll('[data-resort]')) {
    btn.addEventListener('click', () => {
      computeDisplayOrder(Date.now());
      render();
    });
  }

  // Player list delegation (On Field + Bench)
  for (const list of [el.listField, el.listBench]) {
    list.addEventListener('click', (event) => {
      const actionBtn = event.target.closest('[data-action]');
      if (!actionBtn) return;
      const { action, playerId } = actionBtn.dataset;
      if (action === 'select') {
        commit(selectPlayerForSub(state, playerId));
      } else if (action === 'edit') {
        openEditModal(playerId);
      }
    });
  }

  // Sub queue tray actions
  el.btnDirectMove.addEventListener('click', () => {
    if (!state.selectedPlayerId) return;
    const target = state.players.find((p) => p.id === state.selectedPlayerId);
    if (!target) return;
    const movingToField = !target.onField;
    commit(movePlayerDirect(state, target.id, movingToField, Date.now()), { resort: true });
    showToast(`${target.name} moved to ${movingToField ? 'On Field' : 'Bench'}`, {
      allowUndo: true,
    });
  });

  el.btnClearSelection.addEventListener('click', () => {
    commit(clearSelection(state));
  });

  el.trayQueueChips.addEventListener('click', (event) => {
    const rmBtn = event.target.closest('[data-action="unqueue"]');
    if (!rmBtn) return;
    commit(unqueueSubPair(state, rmBtn.dataset.outId, rmBtn.dataset.inId));
  });

  el.btnClearQueue.addEventListener('click', () => {
    commit(clearSubQueue(state));
  });

  el.btnConfirmSubs.addEventListener('click', () => {
    const count = state.subQueue.length;
    if (count === 0) return;
    commit(commitSubQueue(state, Date.now()), { resort: true });
    showToast(count === 1 ? 'Completed 1 substitution' : `Completed ${count} substitutions`, {
      allowUndo: true,
    });
  });

  // Roster Add Form
  el.formAddPlayer.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = el.inputPlayerName.value.trim();
    const onField = el.inputAddOnField.checked;
    if (!name) return;

    commit(addPlayer(state, { name, onField }, Date.now()));
    el.inputPlayerName.value = '';
    el.inputPlayerName.focus();
  });

  // Bulk add textarea
  el.btnBulkAdd.addEventListener('click', () => {
    const lines = el.inputBulkPlayers.value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const now = Date.now();
    let next = state;
    let added = 0;

    for (const line of lines) {
      if (!line) continue;
      next = addPlayer(next, { name: line, onField: false }, now);
      added += 1;
    }

    if (added > 0) {
      el.inputBulkPlayers.value = '';
      commit(next);
      showToast(`Added ${added} player${added === 1 ? '' : 's'} to Bench`, { allowUndo: true });
    }
  });

  // Roster manage list actions
  el.rosterManageList.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const { action, playerId } = btn.dataset;
    const player = state.players.find((p) => p.id === playerId);
    if (!player) return;

    if (action === 'manage-edit') {
      openEditModal(playerId);
    } else if (action === 'manage-remove') {
      commit(removePlayer(state, playerId));
      showToast(`Removed ${player.name}`, { allowUndo: true });
    }
  });

  // Single player edit modal
  el.formEditPlayer.addEventListener('submit', (event) => {
    event.preventDefault();
    const id = el.editPlayerId.value;
    const name = el.editPlayerName.value.trim();
    if (!name) return;

    commit(updatePlayer(state, id, { name }));
    el.modalEditPlayer.close();
  });

  el.btnEditMove.addEventListener('click', () => {
    const id = el.editPlayerId.value;
    const player = state.players.find((p) => p.id === id);
    if (!player) return;
    const movingToField = !player.onField;
    commit(movePlayerDirect(state, id, movingToField, Date.now()), { resort: true });
    el.modalEditPlayer.close();
    showToast(`${player.name} moved to ${movingToField ? 'On Field' : 'Bench'}`, {
      allowUndo: true,
    });
  });

  el.btnEditRemove.addEventListener('click', () => {
    const id = el.editPlayerId.value;
    const player = state.players.find((p) => p.id === id);
    if (!player) return;
    commit(removePlayer(state, id));
    el.modalEditPlayer.close();
    showToast(`Removed ${player.name}`, { allowUndo: true });
  });

  // Settings controls
  for (const btn of document.querySelectorAll('[data-theme-choice]')) {
    btn.addEventListener('click', () => {
      commit(setTheme(state, btn.dataset.themeChoice));
    });
  }

  el.btnResetGame.addEventListener('click', () => {
    const sendAllToBench = el.chkResetToBench.checked;
    commit(resetGameKeepRoster(state, { sendAllToBench }), { resort: true });
    el.modalSettings.close();
    showToast('New game ready — all timers reset to 00:00', { allowUndo: true });
  });

  // Generic modal close buttons & backdrop click
  for (const dialog of [el.modalRoster, el.modalEditPlayer, el.modalSettings]) {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) {
        dialog.close();
      }
    });
  }

  for (const btn of document.querySelectorAll('[data-close-modal]')) {
    btn.addEventListener('click', () => {
      const dialog = btn.closest('dialog');
      if (dialog) dialog.close();
    });
  }

  // Re-sync timers & wake lock immediately when returning from phone sleep
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      updateLiveTimers(Date.now());
      syncWakeLock();
    }
  });

  window.addEventListener('focus', () => updateLiveTimers(Date.now()));
}

/* ============================================================================
   Offline Service Worker Registration
   ============================================================================ */
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    return;
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Ignore SW registration failures in restricted local previews
    });
  });
}

/* ============================================================================
   Boot
   ============================================================================ */
function init() {
  computeDisplayOrder(Date.now());
  bindEvents();
  render();
  syncWakeLock();

  if (tickTimerId) clearInterval(tickTimerId);
  tickTimerId = setInterval(() => {
    if (state.game.isRunning) {
      updateLiveTimers(Date.now());
    }
  }, 250);

  registerServiceWorker();
}

init();

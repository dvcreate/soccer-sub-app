/**
 * Pure match & wall-clock timer engine for the Rec Soccer Substitution Manager.
 * Every timer-sensitive function accepts `now` (epoch ms) so state transitions
 * are deterministic, immune to phone lock/sleep drift, and easily testable.
 */

export const MAX_UNDO_STEPS = 25;

let idCounter = 0;

/**
 * Generates a unique player id without relying on secure-context-only APIs.
 */
export function createPlayerId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  idCounter += 1;
  return `p_${Date.now().toString(36)}_${idCounter.toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

/**
 * Formats milliseconds as MM:SS (or H:MM:SS when >= 1 hour).
 */
export function formatDuration(ms) {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Creates a fresh initial application state.
 */
export function createInitialState() {
  return {
    version: 1,
    game: {
      isRunning: false,
      totalAccumulatedMs: 0,
      clockStartedAt: null,
    },
    players: [],
    selectedPlayerId: null,
    subQueue: [], // [{ outId: string, inId: string }]
    sort: {
      field: 'stint-desc', // 'stint-desc' | 'total-desc' | 'total-asc' | 'name-asc'
      bench: 'total-asc', // 'total-asc' | 'total-desc' | 'name-asc'
    },
    theme: 'daylight', // 'daylight' | 'dark'
    undoStack: [],
  };
}

/**
 * Deep-clones match data without undoStack for snapshot storage.
 */
function createSnapshot(state) {
  return {
    game: { ...state.game },
    players: state.players.map((p) => ({ ...p })),
    selectedPlayerId: state.selectedPlayerId,
    subQueue: state.subQueue.map((pair) => ({ ...pair })),
  };
}

function pushUndo(state) {
  const snapshot = createSnapshot(state);
  const nextStack = [...state.undoStack, snapshot];
  if (nextStack.length > MAX_UNDO_STEPS) {
    nextStack.shift();
  }
  return nextStack;
}

/**
 * Computes active shift and total played time for a player at timestamp `now`.
 */
export function getPlayerTimes(player, isRunning, now = Date.now()) {
  const activeDelta =
    player.onField && isRunning && player.segmentStartedAt !== null
      ? Math.max(0, now - player.segmentStartedAt)
      : 0;
  return {
    currentStintMs: player.onField ? player.stintBankedMs + activeDelta : 0,
    totalPlayedMs: player.totalBankedMs + activeDelta,
  };
}

/**
 * Computes total match clock at timestamp `now`.
 */
export function getGameTimes(game, now = Date.now()) {
  const activeDelta =
    game.isRunning && game.clockStartedAt !== null
      ? Math.max(0, now - game.clockStartedAt)
      : 0;
  return {
    totalMs: game.totalAccumulatedMs + activeDelta,
  };
}

/**
 * Banks all running game & on-field player time up to `now` (does not change isRunning).
 */
function bankRunningTime(state, now) {
  if (!state.game.isRunning) {
    return {
      game: { ...state.game },
      players: state.players.map((p) => ({ ...p })),
    };
  }
  const gameTimes = getGameTimes(state.game, now);
  const nextGame = {
    ...state.game,
    totalAccumulatedMs: gameTimes.totalMs,
    clockStartedAt: now,
  };
  const nextPlayers = state.players.map((player) => {
    if (!player.onField || player.segmentStartedAt === null) {
      return { ...player };
    }
    const delta = Math.max(0, now - player.segmentStartedAt);
    return {
      ...player,
      stintBankedMs: player.stintBankedMs + delta,
      totalBankedMs: player.totalBankedMs + delta,
      segmentStartedAt: now,
    };
  });
  return { game: nextGame, players: nextPlayers };
}

/**
 * Returns a list of players sorted according to the requested mode.
 */
export function sortPlayers(players, mode, isRunning, now = Date.now()) {
  const withTimes = players.map((player) => ({
    player,
    times: getPlayerTimes(player, isRunning, now),
  }));

  withTimes.sort((a, b) => {
    switch (mode) {
      case 'stint-desc':
        if (b.times.currentStintMs !== a.times.currentStintMs) {
          return b.times.currentStintMs - a.times.currentStintMs;
        }
        return b.times.totalPlayedMs - a.times.totalPlayedMs || compareName(a.player, b.player);
      case 'total-desc':
        if (b.times.totalPlayedMs !== a.times.totalPlayedMs) {
          return b.times.totalPlayedMs - a.times.totalPlayedMs;
        }
        return compareName(a.player, b.player);
      case 'total-asc':
        if (a.times.totalPlayedMs !== b.times.totalPlayedMs) {
          return a.times.totalPlayedMs - b.times.totalPlayedMs;
        }
        return compareName(a.player, b.player);
      case 'name-asc':
      default:
        return compareName(a.player, b.player);
    }
  });

  return withTimes.map((entry) => entry.player);
}

function compareName(a, b) {
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}

/**
 * Adds a player to the roster (defaults to Bench).
 */
export function addPlayer(state, { name, onField = false }, now = Date.now()) {
  const cleanName = String(name ?? '').trim();
  if (!cleanName) return state;

  const newPlayer = {
    id: createPlayerId(),
    name: cleanName,
    onField: Boolean(onField),
    stintBankedMs: 0,
    totalBankedMs: 0,
    segmentStartedAt: Boolean(onField) && state.game.isRunning ? now : null,
  };

  return {
    ...state,
    players: [...state.players, newPlayer],
    undoStack: pushUndo(state),
  };
}

/**
 * Updates a player's name without resetting timers.
 */
export function updatePlayer(state, playerId, { name }) {
  const index = state.players.findIndex((p) => p.id === playerId);
  if (index === -1) return state;

  const cleanName = name !== undefined ? String(name).trim() : state.players[index].name;
  if (!cleanName) return state;

  const nextPlayers = state.players.map((p) =>
    p.id === playerId ? { ...p, name: cleanName } : p
  );

  return {
    ...state,
    players: nextPlayers,
    undoStack: pushUndo(state),
  };
}

/**
 * Removes (subtracts) a player from the roster and clears any pending selection/sub pair.
 */
export function removePlayer(state, playerId) {
  if (!state.players.some((p) => p.id === playerId)) return state;

  return {
    ...state,
    players: state.players.filter((p) => p.id !== playerId),
    selectedPlayerId: state.selectedPlayerId === playerId ? null : state.selectedPlayerId,
    subQueue: state.subQueue.filter((pair) => pair.outId !== playerId && pair.inId !== playerId),
    undoStack: pushUndo(state),
  };
}

/**
 * Starts the master game clock and begins active segments for all on-field players.
 */
export function startClock(state, now = Date.now()) {
  if (state.game.isRunning) return state;

  return {
    ...state,
    game: {
      ...state.game,
      isRunning: true,
      clockStartedAt: now,
    },
    players: state.players.map((p) =>
      p.onField
        ? { ...p, segmentStartedAt: now }
        : { ...p, segmentStartedAt: null }
    ),
  };
}

/**
 * Pauses the master game clock, banking all active player shifts and game time.
 */
export function pauseClock(state, now = Date.now()) {
  if (!state.game.isRunning) return state;

  const banked = bankRunningTime(state, now);
  return {
    ...state,
    game: {
      ...banked.game,
      isRunning: false,
      clockStartedAt: null,
    },
    players: banked.players.map((p) => ({
      ...p,
      segmentStartedAt: null,
    })),
  };
}

/**
 * Toggles the master game clock between running and paused.
 */
export function toggleClock(state, now = Date.now()) {
  return state.game.isRunning ? pauseClock(state, now) : startClock(state, now);
}

/**
 * Updates sort mode for either 'field' or 'bench'.
 */
export function setSortMode(state, list, mode) {
  if (list !== 'field' && list !== 'bench') return state;
  const fieldValid = ['stint-desc', 'total-desc', 'total-asc', 'name-asc'];
  const benchValid = ['total-asc', 'total-desc', 'name-asc'];
  const allowed = list === 'field' ? fieldValid : benchValid;
  if (!allowed.includes(mode)) return state;
  return {
    ...state,
    sort: {
      ...state.sort,
      [list]: mode,
    },
  };
}

/**
 * Updates theme ('daylight' | 'dark').
 */
export function setTheme(state, theme) {
  const valid = theme === 'dark' ? 'dark' : 'daylight';
  return {
    ...state,
    theme: valid,
  };
}

/**
 * Resets game clock and all player timers to 00:00 while keeping the team roster
 * and current on-field/bench assignments.
 */
export function resetGameKeepRoster(state, { sendAllToBench = false } = {}) {
  return {
    ...state,
    game: {
      ...state.game,
      isRunning: false,
      totalAccumulatedMs: 0,
      clockStartedAt: null,
    },
    players: state.players.map((p) => ({
      ...p,
      onField: sendAllToBench ? false : p.onField,
      stintBankedMs: 0,
      totalBankedMs: 0,
      segmentStartedAt: null,
    })),
    selectedPlayerId: null,
    subQueue: [],
    undoStack: pushUndo(state),
  };
}

/**
 * Returns the subQueue pair containing playerId, if any.
 */
export function findQueuedPairForPlayer(state, playerId) {
  return state.subQueue.find((pair) => pair.outId === playerId || pair.inId === playerId) || null;
}

/**
 * Handles tapping a player card to select or pair Out <-> In substitutions.
 * - Tapping a player already in subQueue removes their pending pair.
 * - Tapping the currently selected player deselects them.
 * - Tapping an opposite-status player (Field + Bench in either order) stages a pair.
 * - Tapping a same-status player switches the selection to that player.
 */
export function selectPlayerForSub(state, playerId) {
  const clicked = state.players.find((p) => p.id === playerId);
  if (!clicked) return state;

  // If already queued, unqueue that pair for quick reversal
  if (findQueuedPairForPlayer(state, playerId)) {
    return {
      ...state,
      selectedPlayerId: null,
      subQueue: state.subQueue.filter(
        (pair) => pair.outId !== playerId && pair.inId !== playerId
      ),
    };
  }

  // Nothing selected yet
  if (!state.selectedPlayerId) {
    return {
      ...state,
      selectedPlayerId: playerId,
    };
  }

  // Tapped the same player again -> deselect
  if (state.selectedPlayerId === playerId) {
    return {
      ...state,
      selectedPlayerId: null,
    };
  }

  const selected = state.players.find((p) => p.id === state.selectedPlayerId);
  if (!selected || findQueuedPairForPlayer(state, selected.id)) {
    return {
      ...state,
      selectedPlayerId: playerId,
    };
  }

  // Same group (both on field or both on bench) -> move selection
  if (selected.onField === clicked.onField) {
    return {
      ...state,
      selectedPlayerId: playerId,
    };
  }

  // Opposite groups -> stage an Out <-> In pair
  const outId = selected.onField ? selected.id : clicked.id;
  const inId = selected.onField ? clicked.id : selected.id;

  return {
    ...state,
    selectedPlayerId: null,
    subQueue: [...state.subQueue, { outId, inId }],
  };
}

export function clearSelection(state) {
  if (!state.selectedPlayerId) return state;
  return { ...state, selectedPlayerId: null };
}

export function unqueueSubPair(state, outId, inId) {
  return {
    ...state,
    subQueue: state.subQueue.filter((pair) => !(pair.outId === outId && pair.inId === inId)),
  };
}

export function clearSubQueue(state) {
  if (state.subQueue.length === 0 && !state.selectedPlayerId) return state;
  return {
    ...state,
    selectedPlayerId: null,
    subQueue: [],
  };
}

/**
 * Moves a single player directly between Bench and On Field at timestamp `now`.
 * Useful for setting starting lineups before kickoff, injuries, or playing short.
 */
export function movePlayerDirect(state, playerId, toOnField = null, now = Date.now()) {
  const target = state.players.find((p) => p.id === playerId);
  if (!target) return state;

  const destination = toOnField === null ? !target.onField : Boolean(toOnField);
  if (destination === target.onField) {
    return {
      ...state,
      selectedPlayerId: state.selectedPlayerId === playerId ? null : state.selectedPlayerId,
    };
  }

  const nextPlayers = state.players.map((p) => {
    if (p.id !== playerId) return p;

    if (p.onField && !destination) {
      // Leaving the field: bank active time into total, reset current stint
      const delta =
        state.game.isRunning && p.segmentStartedAt !== null
          ? Math.max(0, now - p.segmentStartedAt)
          : 0;
      return {
        ...p,
        onField: false,
        stintBankedMs: 0,
        totalBankedMs: p.totalBankedMs + delta,
        segmentStartedAt: null,
      };
    }

    // Entering the field: keep total time, start a fresh 00:00 shift
    return {
      ...p,
      onField: true,
      stintBankedMs: 0,
      segmentStartedAt: state.game.isRunning ? now : null,
    };
  });

  return {
    ...state,
    players: nextPlayers,
    selectedPlayerId: state.selectedPlayerId === playerId ? null : state.selectedPlayerId,
    subQueue: state.subQueue.filter((pair) => pair.outId !== playerId && pair.inId !== playerId),
    undoStack: pushUndo(state),
  };
}

/**
 * Atomically executes all queued Out <-> In substitution pairs at identical timestamp `now`.
 * Outgoing players bank total time and reset current stint to 0.
 * Incoming players retain prior total time and begin a fresh 00:00 stint.
 */
export function commitSubQueue(state, now = Date.now()) {
  if (state.subQueue.length === 0) return state;

  const byId = new Map(state.players.map((p) => [p.id, p]));
  const outIds = new Set();
  const inIds = new Set();

  for (const pair of state.subQueue) {
    const outPlayer = byId.get(pair.outId);
    const inPlayer = byId.get(pair.inId);
    if (!outPlayer || !inPlayer) continue;
    if (!outPlayer.onField || inPlayer.onField) continue;
    if (outIds.has(outPlayer.id) || inIds.has(inPlayer.id)) continue;
    outIds.add(outPlayer.id);
    inIds.add(inPlayer.id);
  }

  if (outIds.size === 0) {
    return {
      ...state,
      selectedPlayerId: null,
      subQueue: [],
    };
  }

  const nextPlayers = state.players.map((p) => {
    if (outIds.has(p.id)) {
      const delta =
        state.game.isRunning && p.segmentStartedAt !== null
          ? Math.max(0, now - p.segmentStartedAt)
          : 0;
      return {
        ...p,
        onField: false,
        stintBankedMs: 0,
        totalBankedMs: p.totalBankedMs + delta,
        segmentStartedAt: null,
      };
    }

    if (inIds.has(p.id)) {
      return {
        ...p,
        onField: true,
        stintBankedMs: 0,
        segmentStartedAt: state.game.isRunning ? now : null,
      };
    }

    return p;
  });

  return {
    ...state,
    players: nextPlayers,
    selectedPlayerId: null,
    subQueue: [],
    undoStack: pushUndo(state),
  };
}

/**
 * Restores the previous snapshot from undoStack.
 */
export function undo(state) {
  if (!state.undoStack || state.undoStack.length === 0) return state;

  const nextStack = state.undoStack.slice(0, -1);
  const previous = state.undoStack[state.undoStack.length - 1];

  return {
    ...state,
    game: { ...previous.game },
    players: previous.players.map((p) => ({ ...p })),
    selectedPlayerId: previous.selectedPlayerId,
    subQueue: previous.subQueue.map((pair) => ({ ...pair })),
    undoStack: nextStack,
  };
}

/**
 * Validates and normalizes an untrusted state object (e.g., from localStorage).
 */
export function normalizeState(raw) {
  const base = createInitialState();
  if (!raw || typeof raw !== 'object') return base;

  const rawGame = raw.game && typeof raw.game === 'object' ? raw.game : {};
  const isRunning = Boolean(rawGame.isRunning);
  const clockStartedAt =
    isRunning && Number.isFinite(rawGame.clockStartedAt) ? rawGame.clockStartedAt : null;

  const game = {
    isRunning: isRunning && clockStartedAt !== null,
    totalAccumulatedMs: toNonNegativeNumber(rawGame.totalAccumulatedMs),
    clockStartedAt,
  };

  const seenIds = new Set();
  const players = [];
  if (Array.isArray(raw.players)) {
    for (const item of raw.players) {
      if (!item || typeof item !== 'object') continue;
      const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : createPlayerId();
      if (seenIds.has(id)) continue;
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!name) continue;
      seenIds.add(id);

      const onField = Boolean(item.onField);
      const segmentStartedAt =
        game.isRunning && onField && Number.isFinite(item.segmentStartedAt)
          ? item.segmentStartedAt
          : null;

      players.push({
        id,
        name,
        onField,
        stintBankedMs: onField ? toNonNegativeNumber(item.stintBankedMs) : 0,
        totalBankedMs: toNonNegativeNumber(item.totalBankedMs),
        segmentStartedAt,
      });
    }
  }

  const playerById = new Map(players.map((p) => [p.id, p]));
  const usedOut = new Set();
  const usedIn = new Set();
  const subQueue = [];
  if (Array.isArray(raw.subQueue)) {
    for (const pair of raw.subQueue) {
      if (!pair || typeof pair !== 'object') continue;
      const outP = playerById.get(pair.outId);
      const inP = playerById.get(pair.inId);
      if (!outP || !inP) continue;
      if (!outP.onField || inP.onField) continue;
      if (usedOut.has(outP.id) || usedIn.has(inP.id)) continue;
      usedOut.add(outP.id);
      usedIn.add(inP.id);
      subQueue.push({ outId: outP.id, inId: inP.id });
    }
  }

  const selectedPlayerId =
    typeof raw.selectedPlayerId === 'string' && playerById.has(raw.selectedPlayerId)
      ? raw.selectedPlayerId
      : null;

  const rawSort = raw.sort && typeof raw.sort === 'object' ? raw.sort : {};
  const validFieldSorts = ['stint-desc', 'total-desc', 'total-asc', 'name-asc'];
  const validBenchSorts = ['total-asc', 'total-desc', 'name-asc'];

  const undoStack = Array.isArray(raw.undoStack)
    ? raw.undoStack.slice(-MAX_UNDO_STEPS).filter((snap) => snap && typeof snap === 'object' && snap.game && Array.isArray(snap.players))
    : [];

  return {
    version: 1,
    game,
    players,
    selectedPlayerId,
    subQueue,
    sort: {
      field: validFieldSorts.includes(rawSort.field) ? rawSort.field : base.sort.field,
      bench: validBenchSorts.includes(rawSort.bench) ? rawSort.bench : base.sort.bench,
    },
    theme: raw.theme === 'dark' ? 'dark' : 'daylight',
    undoStack,
  };
}

function toNonNegativeNumber(value) {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

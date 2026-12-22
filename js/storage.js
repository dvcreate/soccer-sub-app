import { createInitialState, normalizeState } from './state.js';

export const STORAGE_KEY = 'soccer_sub_app_v1';

/**
 * Loads and validates saved match state from localStorage.
 * Falls back safely to a fresh state if unavailable or corrupted.
 */
export function loadState(key = STORAGE_KEY) {
  try {
    if (typeof localStorage === 'undefined') {
      return createInitialState();
    }
    const raw = localStorage.getItem(key);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw);
    return normalizeState(parsed);
  } catch {
    return createInitialState();
  }
}

/**
 * Saves match state to localStorage.
 * Returns true if persistence succeeded.
 */
export function saveState(state, key = STORAGE_KEY) {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(key, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/**
 * Clears saved match state from localStorage.
 */
export function clearSavedState(key = STORAGE_KEY) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

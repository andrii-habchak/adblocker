// Settings live in chrome.storage.local under one key:
//   { rules: [{ pattern, enabled }], allowed: [domain], paused: false, seenDefaults: [pattern] }
// The background worker turns them into dynamic DNR rules whenever they change.

const KEY = 'settings';

export const DEFAULT_SETTINGS = { rules: [], allowed: [], paused: false };

export async function loadSettings() {
  const { [KEY]: settings } = await chrome.storage.local.get(KEY);
  return { ...DEFAULT_SETTINGS, ...settings };
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ [KEY]: settings });
}

export async function updateSettings(fn) {
  const next = fn(await loadSettings());
  await saveSettings(next);
  return next;
}

export function onSettingsChanged(listener) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[KEY]) listener(changes[KEY].newValue ?? DEFAULT_SETTINGS);
  });
}

/** Result of the last rule sync, written by the background worker for the UI. */
export async function loadSyncStatus() {
  const { syncStatus } = await chrome.storage.session.get('syncStatus');
  return syncStatus ?? { errors: {}, active: 0 };
}

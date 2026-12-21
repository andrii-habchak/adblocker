// Which domains were blocked (or let through by the allow list) on each tab's current page.
// Kept in memory and flushed to chrome.storage.session under "tab:<id>" as
//   { blocked: { host: count }, allowed: { host: count } }
// so the popup can read it and the data survives the service worker going idle.

const cache = new Map();
const dirty = new Set();
let flushTimer = null;

export const tabKey = (tabId) => `tab:${tabId}`;

const empty = () => ({ blocked: {}, allowed: {} });

async function getTab(tabId) {
  if (!cache.has(tabId)) {
    const { [tabKey(tabId)]: stored } = await chrome.storage.session.get(tabKey(tabId));
    // Another event may have filled the cache while we awaited.
    if (!cache.has(tabId)) cache.set(tabId, stored ?? empty());
  }
  return cache.get(tabId);
}

function scheduleFlush(tabId) {
  dirty.add(tabId);
  flushTimer ??= setTimeout(flushTabs, 250);
}

export async function flushTabs() {
  flushTimer = null;
  const entries = {};
  for (const tabId of dirty) entries[tabKey(tabId)] = cache.get(tabId);
  dirty.clear();
  if (Object.keys(entries).length) await chrome.storage.session.set(entries);
}

export async function recordRequest(tabId, kind, host) {
  const tab = await getTab(tabId);
  tab[kind][host] = (tab[kind][host] ?? 0) + 1;
  scheduleFlush(tabId);
}

export function resetTab(tabId) {
  cache.set(tabId, empty());
  scheduleFlush(tabId);
}

export function forgetTab(tabId) {
  cache.delete(tabId);
  dirty.delete(tabId);
  chrome.storage.session.remove(tabKey(tabId));
}

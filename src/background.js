import { addNewDefaults, hostInDomain, parseList, toAllowRule, toRule } from './lib/patterns.js';
import { loadSettings, onSettingsChanged, saveSettings } from './lib/store.js';
import { flushTabs, recordRequest, resetTab, forgetTab } from './lib/tabs.js';

const DEFAULT_LIST_URL = chrome.runtime.getURL('defaults.txt');
const ALLOW_ID_OFFSET = 1_000_000;

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'install' || reason === 'update') {
    const defaults = parseList(await (await fetch(DEFAULT_LIST_URL)).text());
    await saveSettings(addNewDefaults(await loadSettings(), defaults));
  }
  await chrome.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: true });
  await syncRules(await loadSettings());
});

chrome.runtime.onStartup.addListener(async () => syncRules(await loadSettings()));

// --- Per-tab list of blocked (and allowed) domains, shown in the popup ---

let allowed = [];
loadSettings().then((s) => (allowed = s.allowed));

chrome.webRequest.onBeforeRequest.addListener(
  ({ tabId, type, url }) => {
    if (tabId < 0) return;
    if (type === 'main_frame') {
      resetTab(tabId);
      return;
    }
    const host = new URL(url).hostname;
    if (allowed.some((d) => hostInDomain(host, d))) recordRequest(tabId, 'allowed', host);
  },
  { urls: ['<all_urls>'] },
);

chrome.webRequest.onErrorOccurred.addListener(
  ({ tabId, url, error }) => {
    if (tabId < 0 || error !== 'net::ERR_BLOCKED_BY_CLIENT') return;
    recordRequest(tabId, 'blocked', new URL(url).hostname);
  },
  { urls: ['<all_urls>'] },
);

chrome.tabs.onRemoved.addListener((tabId) => forgetTab(tabId));
chrome.runtime.onSuspend?.addListener(flushTabs);

// --- Settings -> declarativeNetRequest dynamic rules ---

onSettingsChanged((settings) => {
  allowed = settings.allowed ?? [];
  syncRules(settings);
});

let queue = Promise.resolve();

/** Replaces all dynamic rules with the current list. Serialized so rapid edits don't race. */
function syncRules(settings) {
  queue = queue.then(() => doSync(settings)).catch((e) => console.error('Rule sync failed', e));
  return queue;
}

async function doSync({ rules, allowed = [], paused }) {
  const errors = {};
  const addRules = [];

  if (!paused) {
    for (const [index, entry] of rules.entries()) {
      if (!entry.enabled) continue;
      const result = toRule(entry.pattern, index + 1);
      if (result.error) {
        errors[entry.pattern] = result.error;
        continue;
      }
      const { regexFilter } = result.rule.condition;
      if (regexFilter) {
        const check = await chrome.declarativeNetRequest.isRegexSupported({ regex: regexFilter });
        if (!check.isSupported) {
          errors[entry.pattern] = `Regex not supported by Chrome (${check.reason})`;
          continue;
        }
      }
      addRules.push(result.rule);
    }
    allowed.forEach((domain, i) => addRules.push(toAllowRule(domain, ALLOW_ID_OFFSET + i)));
  }

  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id);
  let active = addRules.filter((r) => r.action.type === 'block').length;
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  } catch (batchError) {
    // One rule Chrome rejects fails the whole batch: retry one by one to isolate it.
    console.warn('Batch update failed, adding rules one by one', batchError);
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds });
    active = 0;
    for (const rule of addRules) {
      try {
        await chrome.declarativeNetRequest.updateDynamicRules({ addRules: [rule] });
        if (rule.action.type === 'block') active++;
      } catch (e) {
        if (rule.id < ALLOW_ID_OFFSET) errors[rules[rule.id - 1].pattern] = e.message;
        else console.warn('Allow rule rejected', rule, e);
      }
    }
  }

  await chrome.storage.session.set({ syncStatus: { errors, active } });
  await chrome.action.setBadgeBackgroundColor({ color: paused ? '#888' : '#c62828' });
  await chrome.action.setTitle({ title: paused ? 'URL Blocker (paused)' : `URL Blocker: ${active} rules` });
}

import { parseList, toRule } from './lib/patterns.js';
import { loadSettings, onSettingsChanged, saveSettings } from './lib/store.js';

const DEFAULT_LIST_URL = chrome.runtime.getURL('defaults.txt');

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'install') {
    const text = await (await fetch(DEFAULT_LIST_URL)).text();
    await saveSettings({ rules: parseList(text), paused: false });
  }
  await chrome.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: true });
  await syncRules(await loadSettings());
});

chrome.runtime.onStartup.addListener(async () => syncRules(await loadSettings()));

onSettingsChanged((settings) => syncRules(settings));

let queue = Promise.resolve();

/** Replaces all dynamic rules with the current list. Serialized so rapid edits don't race. */
function syncRules(settings) {
  queue = queue.then(() => doSync(settings)).catch((e) => console.error('Rule sync failed', e));
  return queue;
}

async function doSync({ rules, paused }) {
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
  }

  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id);
  let active = addRules.length;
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
        active++;
      } catch (e) {
        errors[rules[rule.id - 1].pattern] = e.message;
      }
    }
  }

  await chrome.storage.session.set({ syncStatus: { errors, active } });
  await chrome.action.setBadgeBackgroundColor({ color: paused ? '#888' : '#c62828' });
  await chrome.action.setTitle({ title: paused ? 'URL Blocker (paused)' : `URL Blocker: ${active} rules` });
}

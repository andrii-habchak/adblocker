import { hostInDomain } from '../lib/patterns.js';
import { tabKey } from '../lib/tabs.js';
import { loadSettings, loadSyncStatus, onSettingsChanged, updateSettings } from '../lib/store.js';

const $ = (id) => document.getElementById(id);

let settings = await loadSettings();
// popup.html?tab=<id> opens the popup for a given tab (handy for debugging in a normal tab).
const forcedTab = Number(new URLSearchParams(location.search).get('tab'));
const [tab] = forcedTab
  ? [await chrome.tabs.get(forcedTab)]
  : await chrome.tabs.query({ active: true, currentWindow: true });
const pageHost = tab?.url?.startsWith('http') ? new URL(tab.url).hostname.replace(/^www\./, '') : null;

// --- Pause / resume ---

async function renderHeader() {
  const { active } = await loadSyncStatus();
  $('status').textContent = settings.paused ? 'Paused' : `${active} rules active`;
  $('pause').textContent = settings.paused ? 'Resume blocking' : 'Pause blocking';
  $('pause').classList.toggle('paused', settings.paused);
}

$('pause').addEventListener('click', () => updateSettings((s) => ({ ...s, paused: !s.paused })));
$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

// --- Domains blocked on this page ---
// Unchecking a domain adds it to the allow list (an allow rule that beats every block rule).

const isAllowed = (host) => settings.allowed.some((d) => hostInDomain(host, d));
let changed = false;

async function renderDomains() {
  if (tab?.id === undefined || !pageHost) return;
  $('page').hidden = false;
  const { [tabKey(tab.id)]: seen = { blocked: {}, allowed: {} } } = await chrome.storage.session.get(tabKey(tab.id));
  const counts = {};
  for (const [host, n] of [...Object.entries(seen.blocked), ...Object.entries(seen.allowed)]) {
    counts[host] = (counts[host] ?? 0) + n;
  }
  const hosts = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
  $('empty').hidden = hosts.length > 0;
  $('domains').replaceChildren(
    ...hosts.map((host) => {
      const blocked = !isAllowed(host);
      const li = document.createElement('li');
      li.classList.toggle('off', !blocked);
      const label = document.createElement('label');
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: blocked });
      box.title = blocked ? 'Uncheck to allow this domain' : 'Check to block this domain again';
      box.addEventListener('change', () => setAllowed(host, !box.checked));
      const name = Object.assign(document.createElement('span'), { className: 'host', textContent: host, title: host });
      const count = Object.assign(document.createElement('span'), { className: 'count', textContent: counts[host] });
      label.append(box, name, count);
      li.append(label);
      return li;
    }),
  );
  $('reload').hidden = !changed;
}

async function setAllowed(host, allow) {
  changed = true;
  await updateSettings((s) => ({
    ...s,
    allowed: allow
      ? [...new Set([...s.allowed, host])]
      : s.allowed.filter((d) => !hostInDomain(host, d)),
  }));
}

$('reload').addEventListener('click', () => {
  chrome.tabs.reload(tab.id);
  window.close();
});

// --- Block the whole current site ---

function renderBlockSite() {
  if (!pageHost) return;
  const exists = settings.rules.some((r) => r.pattern === pageHost);
  $('block-site').hidden = false;
  $('block-site').textContent = exists ? `${pageHost} is blocked` : `Block ${pageHost}`;
  $('block-site').title = $('block-site').textContent;
  $('block-site').disabled = exists;
}

$('block-site').addEventListener('click', async () => {
  await updateSettings((s) => ({ ...s, rules: [{ pattern: pageHost, enabled: true }, ...s.rules] }));
  window.close();
});

function render() {
  renderHeader();
  renderDomains();
  renderBlockSite();
}

onSettingsChanged((next) => {
  settings = { ...settings, ...next };
  render();
});
chrome.storage.session.onChanged.addListener(render);
render();

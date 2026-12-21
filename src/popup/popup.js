import { loadSettings, loadSyncStatus, updateSettings } from '../lib/store.js';

const $ = (id) => document.getElementById(id);
const settings = await loadSettings();
const { active } = await loadSyncStatus();

$('paused').checked = settings.paused;
$('status').textContent = settings.paused ? 'Paused: nothing is blocked.' : `${active} active rule(s).`;

$('paused').addEventListener('change', async (e) => {
  await updateSettings((s) => ({ ...s, paused: e.target.checked }));
  window.close();
});

$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

// activeTab lets the popup read the current tab's URL after the user clicks the toolbar icon.
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const host = tab?.url?.startsWith('http') ? new URL(tab.url).hostname.replace(/^www\./, '') : null;
if (host) {
  const exists = settings.rules.some((r) => r.pattern === host);
  $('block-site').hidden = false;
  $('block-site').textContent = exists ? `${host} is in the list` : `Block ${host}`;
  $('block-site').disabled = exists;
  $('block-site').addEventListener('click', async () => {
    await updateSettings((s) => ({ ...s, rules: [{ pattern: host, enabled: true }, ...s.rules] }));
    window.close();
  });
}

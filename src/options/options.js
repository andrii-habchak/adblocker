import { formatList, hostInDomain, mergeRules, parseList, patternKind, patternMatches, toCondition } from '../lib/patterns.js';
import { loadSettings, loadSyncStatus, onSettingsChanged, updateSettings } from '../lib/store.js';

const $ = (id) => document.getElementById(id);

let settings = await loadSettings();

async function validate(pattern) {
  const result = toCondition(pattern);
  if (result.error) return result.error;
  const { regexFilter } = result.condition;
  if (regexFilter) {
    const check = await chrome.declarativeNetRequest.isRegexSupported({ regex: regexFilter });
    if (!check.isSupported) return `Chrome does not support this regex (${check.reason})`;
  }
  if (settings.rules.some((r) => r.pattern === pattern)) return 'Already in the list';
  return null;
}

$('add-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const pattern = $('pattern').value.trim();
  const error = await validate(pattern);
  $('add-error').hidden = !error;
  $('add-error').textContent = error ?? '';
  if (error) return;
  await updateSettings((s) => ({ ...s, rules: [{ pattern, enabled: true }, ...s.rules] }));
  $('pattern').value = '';
});

$('paused').addEventListener('change', (e) => updateSettings((s) => ({ ...s, paused: e.target.checked })));
$('filter').addEventListener('input', render);
$('test-url').addEventListener('input', renderTest);

$('rules').addEventListener('change', (e) => {
  const index = Number(e.target.closest('li')?.dataset.index);
  if (e.target.matches('input[type=checkbox]')) {
    updateSettings((s) => ({
      ...s,
      rules: s.rules.map((r, i) => (i === index ? { ...r, enabled: e.target.checked } : r)),
    }));
  }
});

$('rules').addEventListener('click', (e) => {
  if (!e.target.matches('button.remove')) return;
  const index = Number(e.target.closest('li').dataset.index);
  updateSettings((s) => ({ ...s, rules: s.rules.filter((_, i) => i !== index) }));
});

$('allowed').addEventListener('click', (e) => {
  if (!e.target.matches('button.remove')) return;
  const domain = e.target.closest('li').dataset.domain;
  updateSettings((s) => ({ ...s, allowed: s.allowed.filter((d) => d !== domain) }));
});

$('export-txt').addEventListener('click', () => download('url-blocker.txt', formatList(settings.rules), 'text/plain'));
$('export-json').addEventListener('click', () =>
  download('url-blocker.json', JSON.stringify({ rules: settings.rules }, null, 2), 'application/json'),
);

$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const incoming = parseList(await file.text());
    let added = 0;
    await updateSettings((s) => {
      const merged = mergeRules(s.rules, incoming);
      added = merged.added;
      return { ...s, rules: merged.rules };
    });
    $('io-status').textContent = `Imported ${added} new pattern(s) from ${file.name}.`;
  } catch (err) {
    $('io-status').textContent = `Import failed: ${err.message}`;
  }
});

$('clear').addEventListener('click', async () => {
  if (!confirm(`Remove all ${settings.rules.length} patterns? Export first if you want a backup.`)) return;
  await updateSettings((s) => ({ ...s, rules: [] }));
});

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}

async function render() {
  const { errors } = await loadSyncStatus();
  const filter = $('filter').value.trim().toLowerCase();
  $('paused').checked = settings.paused;
  const enabled = settings.rules.filter((r) => r.enabled).length;
  $('count').textContent = `(${enabled} of ${settings.rules.length} enabled)`;

  const items = settings.rules
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => !filter || rule.pattern.toLowerCase().includes(filter))
    .map(({ rule, index }) => {
      const li = document.createElement('li');
      li.dataset.index = index;
      const toggle = Object.assign(document.createElement('input'), { type: 'checkbox', checked: rule.enabled });
      toggle.title = rule.enabled ? 'Disable' : 'Enable';
      const code = Object.assign(document.createElement('code'), { textContent: rule.pattern });
      const kind = Object.assign(document.createElement('span'), {
        className: 'kind',
        textContent: patternKind(rule.pattern),
      });
      const remove = Object.assign(document.createElement('button'), {
        className: 'remove',
        textContent: '×',
        title: 'Remove',
        type: 'button',
      });
      li.append(toggle, code, kind, remove);
      if (!rule.enabled) li.classList.add('disabled');
      const error = errors[rule.pattern];
      if (error) {
        li.classList.add('invalid');
        li.append(Object.assign(document.createElement('div'), { className: 'error', textContent: error }));
      }
      return li;
    });
  $('rules').replaceChildren(...items);
  renderAllowed();
  renderTest();
}

function renderAllowed() {
  $('allowed-count').textContent = `(${settings.allowed.length})`;
  $('allowed').replaceChildren(
    ...settings.allowed.map((domain) => {
      const li = document.createElement('li');
      li.dataset.domain = domain;
      li.append(
        Object.assign(document.createElement('code'), { textContent: domain }),
        Object.assign(document.createElement('button'), { className: 'remove', textContent: '×', title: 'Block again', type: 'button' }),
      );
      return li;
    }),
  );
}

function renderTest() {
  const url = $('test-url').value.trim();
  const out = $('test-result');
  if (!url) {
    out.textContent = 'Paste a URL to see which patterns block it.';
    out.className = 'muted';
    return;
  }
  const hits = settings.rules.filter((r) => r.enabled && patternMatches(r.pattern, url));
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {}
  const allowedBy = settings.allowed.find((d) => hostInDomain(host, d));
  if (settings.paused) {
    out.textContent = 'Blocking is paused.';
    out.className = 'muted';
  } else if (hits.length && allowedBy) {
    out.textContent = `Allowed: ${allowedBy} is on the allowed list (would be blocked by ${hits.map((r) => r.pattern).join(', ')}).`;
    out.className = 'allowed';
  } else if (hits.length) {
    out.textContent = `Blocked by: ${hits.map((r) => r.pattern).join(', ')}`;
    out.className = 'blocked';
  } else {
    out.textContent = 'Not blocked.';
    out.className = 'allowed';
  }
}

onSettingsChanged((next) => {
  settings = next;
  render();
});
chrome.storage.session.onChanged.addListener(render);

render();

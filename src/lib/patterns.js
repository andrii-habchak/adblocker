// Turns user-entered patterns into declarativeNetRequest rules.
// Pure functions only: no chrome.* calls, so the module runs under Node tests too.
//
// Supported pattern forms:
//   /ads?\d+\.js/            regex (RE2 syntax) -> regexFilter
//   https://example.com/*    wildcard URL, * = any characters -> urlFilter
//   doubleclick.net          bare domain -> blocks the domain and all subdomains
//   ||ads.example.com^       raw urlFilter syntax, passed through as-is

export const RESOURCE_TYPES = [
  'main_frame',
  'sub_frame',
  'stylesheet',
  'script',
  'image',
  'font',
  'object',
  'xmlhttprequest',
  'ping',
  'csp_report',
  'media',
  'websocket',
  'webtransport',
  'webbundle',
  'other',
];

const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/i;

/** Classifies a trimmed pattern. */
export function patternKind(pattern) {
  if (pattern.length > 2 && pattern.startsWith('/') && pattern.endsWith('/')) return 'regex';
  if (pattern.startsWith('||') || pattern.startsWith('|')) return 'filter';
  if (DOMAIN_RE.test(pattern)) return 'domain';
  return 'wildcard';
}

/**
 * Builds the condition part of a DNR rule.
 * Returns { condition } on success or { error } for input that can never be a valid rule.
 * Regex syntax is checked separately (chrome.declarativeNetRequest.isRegexSupported).
 */
export function toCondition(raw) {
  const pattern = (raw ?? '').trim();
  if (!pattern) return { error: 'Empty pattern' };
  if (/\s/.test(pattern)) return { error: 'Pattern must not contain spaces' };
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7f]/.test(pattern)) {
    return { error: 'Only ASCII characters are allowed (use punycode for international domains)' };
  }

  const kind = patternKind(pattern);
  const base = { resourceTypes: RESOURCE_TYPES };

  if (kind === 'regex') {
    const regexFilter = pattern.slice(1, -1);
    try {
      new RegExp(regexFilter);
    } catch (e) {
      return { error: `Invalid regex: ${e.message}` };
    }
    return { kind, condition: { ...base, regexFilter } };
  }

  if (kind === 'domain') {
    return { kind, condition: { ...base, urlFilter: `||${pattern.toLowerCase()}^` } };
  }

  if (kind === 'filter') {
    return { kind, condition: { ...base, urlFilter: pattern } };
  }

  // Wildcard: anchor both ends unless the user already starts/ends with '*'.
  // Without a scheme ("example.com/ads/*") anchor to the domain, like a bare domain.
  let urlFilter = pattern;
  if (!urlFilter.startsWith('*')) urlFilter = pattern.includes('://') ? `|${urlFilter}` : `||${urlFilter}`;
  if (!urlFilter.endsWith('*')) urlFilter = `${urlFilter}|`;
  // A leading/trailing '*' is implicit in urlFilter, and urlFilter may not start with '||*'.
  urlFilter = urlFilter.replace(/^\*+/, '').replace(/\*+$/, '') || '*';
  return { kind, condition: { ...base, urlFilter } };
}

/** Full DNR block rule for a pattern, or { error }. */
export function toRule(pattern, id) {
  const result = toCondition(pattern);
  if (result.error) return result;
  return {
    kind: result.kind,
    rule: { id, priority: 1, action: { type: 'block' }, condition: result.condition },
  };
}

/**
 * Parses a block list. Accepts the JSON export format ({ rules: [{pattern, enabled}] })
 * or plain text: one pattern per line, '#' or '!' starts a comment.
 */
export function parseList(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const data = JSON.parse(trimmed);
    const items = Array.isArray(data) ? data : data.rules;
    if (!Array.isArray(items)) throw new Error('JSON must be an array or have a "rules" array');
    return items
      .map((item) =>
        typeof item === 'string'
          ? { pattern: item.trim(), enabled: true }
          : { pattern: String(item.pattern ?? '').trim(), enabled: item.enabled !== false },
      )
      .filter((item) => item.pattern);
  }
  return trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && !line.startsWith('!'))
    .map((pattern) => ({ pattern, enabled: true }));
}

/** Plain-text export, one pattern per line; disabled ones are kept as comments. */
export function formatList(rules) {
  return rules.map((r) => (r.enabled ? r.pattern : `# ${r.pattern}`)).join('\n') + '\n';
}

/** Merges new entries into an existing list, skipping duplicate patterns. */
export function mergeRules(existing, incoming) {
  const seen = new Set(existing.map((r) => r.pattern));
  const added = [];
  for (const item of incoming) {
    if (seen.has(item.pattern)) continue;
    seen.add(item.pattern);
    added.push(item);
  }
  return { rules: [...existing, ...added], added: added.length };
}

/**
 * Converts a urlFilter string into an equivalent JS RegExp, following Chrome's syntax:
 * '*' any characters, '^' separator or end, '|' anchor at start/end, '||' domain anchor.
 * Used by the options page to test a URL against the list without a network request.
 */
export function urlFilterToRegExp(urlFilter) {
  let src = urlFilter;
  let prefix = '';
  let suffix = '';
  if (src.startsWith('||')) {
    prefix = '^[a-z][a-z0-9+.-]*:\\/\\/(?:[^/?#]*\\.)?';
    src = src.slice(2);
  } else if (src.startsWith('|')) {
    prefix = '^';
    src = src.slice(1);
  }
  if (src.endsWith('|')) {
    suffix = '$';
    src = src.slice(0, -1);
  }
  const body = src
    .split('')
    .map((ch) => {
      if (ch === '*') return '.*';
      if (ch === '^') return '(?:[^a-z0-9_.%-]|$)';
      return ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    })
    .join('');
  return new RegExp(prefix + body + suffix, 'i');
}

/** True if the pattern would block the URL. Invalid patterns never match. */
export function patternMatches(pattern, url) {
  const result = toCondition(pattern);
  if (result.error) return false;
  const { regexFilter, urlFilter } = result.condition;
  // Chrome's regexFilter is case-insensitive by default, like urlFilter.
  const re = regexFilter ? new RegExp(regexFilter, 'i') : urlFilterToRegExp(urlFilter);
  return re.test(url);
}

/** True if host is the domain or one of its subdomains. */
export function hostInDomain(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Domain-level allow rule: higher priority than block rules, so it wins. */
export function toAllowRule(domain, id) {
  return {
    id,
    priority: 2,
    action: { type: 'allow' },
    condition: { requestDomains: [domain], resourceTypes: RESOURCE_TYPES },
  };
}

/**
 * Adds bundled default patterns the user has not seen before, so new defaults reach
 * existing installs while defaults the user deleted stay deleted.
 */
export function addNewDefaults(settings, defaults) {
  const seen = new Set(settings.seenDefaults ?? settings.rules.map((r) => r.pattern));
  const fresh = defaults.filter((d) => !seen.has(d.pattern));
  const { rules } = mergeRules(settings.rules, fresh);
  return { ...settings, rules, seenDefaults: [...new Set([...seen, ...defaults.map((d) => d.pattern)])] };
}

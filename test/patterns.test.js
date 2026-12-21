import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addNewDefaults,
  formatList,
  hostInDomain,
  toAllowRule,
  mergeRules,
  parseList,
  patternKind,
  patternMatches,
  toCondition,
  toRule,
} from '../src/lib/patterns.js';

const urlFilter = (p) => toCondition(p).condition.urlFilter;

test('classifies patterns', () => {
  assert.equal(patternKind('doubleclick.net'), 'domain');
  assert.equal(patternKind('https://example.com/*'), 'wildcard');
  assert.equal(patternKind('/ads\\d+/'), 'regex');
  assert.equal(patternKind('||ads.example.com^'), 'filter');
});

test('builds urlFilter for each form', () => {
  assert.equal(urlFilter('Doubleclick.net'), '||doubleclick.net^');
  assert.equal(urlFilter('https://example.com/*'), '|https://example.com/');
  assert.equal(urlFilter('https://example.com/ad.js'), '|https://example.com/ad.js|');
  assert.equal(urlFilter('example.com/ads/*'), '||example.com/ads/');
  assert.equal(urlFilter('*/ads/*'), '/ads/');
  assert.equal(urlFilter('||ads.example.com^'), '||ads.example.com^');
});

test('builds regexFilter and rejects bad input', () => {
  assert.equal(toCondition('/banner\\d+\\.png/').condition.regexFilter, 'banner\\d+\\.png');
  assert.match(toCondition('/ads(/').error, /Invalid regex/);
  assert.match(toCondition('').error, /Empty/);
  assert.match(toCondition('a b').error, /spaces/);
  assert.match(toCondition('пример.рф').error, /ASCII/);
});

test('rule blocks all resource types including page loads', () => {
  const { rule } = toRule('example.com', 7);
  assert.equal(rule.id, 7);
  assert.deepEqual(rule.action, { type: 'block' });
  assert.ok(rule.condition.resourceTypes.includes('main_frame'));
  assert.ok(rule.condition.resourceTypes.includes('script'));
});

test('matches URLs like Chrome would', () => {
  const cases = [
    ['doubleclick.net', 'https://securepubads.g.doubleclick.net/tag/js/gpt.js', true],
    ['doubleclick.net', 'https://doubleclick.net/', true],
    ['doubleclick.net', 'https://notdoubleclick.net/', false],
    ['doubleclick.net', 'https://example.com/?r=doubleclick.net', false],
    ['https://example.com/*', 'https://example.com/page', true],
    ['https://example.com/*', 'http://example.com/page', false],
    ['https://example.com/*', 'https://example.com.evil.io/', false],
    ['https://example.com/ad.js', 'https://example.com/ad.js?x=1', false],
    ['example.com/ads/*', 'https://cdn.example.com/ads/x.png', true],
    ['example.com/ads/*', 'https://example.com/news/', false],
    ['*/ads/*', 'https://any.site/ads/banner.gif', true],
    ['/banner\\d+\\.(gif|png)/', 'https://x.io/img/BANNER12.png', true],
    ['/banner\\d+\\.(gif|png)/', 'https://x.io/img/banner.png', false],
  ];
  for (const [pattern, url, expected] of cases) {
    assert.equal(patternMatches(pattern, url), expected, `${pattern} vs ${url}`);
  }
});

test('parses text and JSON lists, exports and merges', () => {
  const text = '# comment\n! adblock comment\n\ndoubleclick.net\n  https://a.com/*  \n';
  assert.deepEqual(parseList(text), [
    { pattern: 'doubleclick.net', enabled: true },
    { pattern: 'https://a.com/*', enabled: true },
  ]);
  const json = JSON.stringify({ rules: [{ pattern: 'a.com', enabled: false }, { pattern: 'b.com' }] });
  assert.deepEqual(parseList(json), [
    { pattern: 'a.com', enabled: false },
    { pattern: 'b.com', enabled: true },
  ]);
  assert.deepEqual(parseList('["x.com"]'), [{ pattern: 'x.com', enabled: true }]);
  assert.equal(formatList([{ pattern: 'a.com', enabled: true }, { pattern: 'b.com', enabled: false }]), 'a.com\n# b.com\n');

  const merged = mergeRules([{ pattern: 'a.com', enabled: true }], [{ pattern: 'a.com', enabled: true }, { pattern: 'c.com', enabled: true }]);
  assert.equal(merged.added, 1);
  assert.equal(merged.rules.length, 2);
});

test('bundled default list is valid', async () => {
  const { readFile } = await import('node:fs/promises');
  const list = parseList(await readFile(new URL('../src/defaults.txt', import.meta.url), 'utf8'));
  assert.ok(list.length > 10);
  for (const { pattern } of list) assert.equal(toCondition(pattern).error, undefined, pattern);
});

test('hostInDomain matches the domain and subdomains only', () => {
  assert.ok(hostInDomain('yandex.ru', 'yandex.ru'));
  assert.ok(hostInDomain('mc.yandex.ru', 'yandex.ru'));
  assert.ok(!hostInDomain('notyandex.ru', 'yandex.ru'));
});

test('allow rule outranks block rules', () => {
  const allow = toAllowRule('ads.example.com', 1_000_000);
  const { rule: block } = toRule('example.com', 1);
  assert.ok(allow.priority > block.priority);
  assert.deepEqual(allow.condition.requestDomains, ['ads.example.com']);
  assert.equal(allow.action.type, 'allow');
});

test('new defaults reach existing installs, deleted ones stay deleted', () => {
  const defaults = [{ pattern: 'a.com', enabled: true }, { pattern: 'b.com', enabled: true }];
  // Fresh install
  const fresh = addNewDefaults({ rules: [], allowed: [] }, defaults);
  assert.deepEqual(fresh.rules.map((r) => r.pattern), ['a.com', 'b.com']);
  // Old install without seenDefaults: everything it has counts as seen, new ones are added
  const old = addNewDefaults({ rules: [{ pattern: 'a.com', enabled: true }] }, defaults);
  assert.deepEqual(old.rules.map((r) => r.pattern), ['a.com', 'b.com']);
  // User deleted b.com, then an update adds c.com: only c.com comes in
  const after = addNewDefaults(
    { rules: [{ pattern: 'a.com', enabled: true }], seenDefaults: ['a.com', 'b.com'] },
    [...defaults, { pattern: 'c.com', enabled: true }],
  );
  assert.deepEqual(after.rules.map((r) => r.pattern), ['a.com', 'c.com']);
});

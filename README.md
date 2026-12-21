# URL Blocker

A small Chrome extension (Manifest V3) that blocks requests to URLs matching your own list.
It ships with a starter list of common ad networks, so it works as a basic ad blocker out of the box.

Blocking uses Chrome's `declarativeNetRequest` API, so Chrome applies the rules itself.
The extension also watches which requests were blocked (`webRequest`, read-only) so the popup can list
the blocked domains of the open page. That is why Chrome asks for access to all sites.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `src` folder.
3. Pin the extension. The toolbar badge shows how many requests were blocked on the current tab.

## Patterns

| Pattern | Blocks |
| --- | --- |
| `doubleclick.net` | The domain and every subdomain, any scheme and path. |
| `https://example.com/*` | Wildcard URL. `*` matches any characters. Without a trailing `*` the whole URL must match. |
| `example.com/ads/*` | Wildcard without a scheme, anchored to the domain and its subdomains. |
| `*/ads/*` | `/ads/` anywhere in the URL. |
| `/banner\d+\.(gif\|png)/` | Regular expression between slashes ([RE2 syntax](https://github.com/google/re2/wiki/Syntax): no lookarounds or backreferences), case-insensitive. |
| `\|\|ads.example.com^` | Raw Chrome [`urlFilter`](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#property-RuleCondition-urlFilter) syntax, passed through unchanged. |

Rules block every resource type, including page loads (you get Chrome's "blocked by an extension" page).

## Using it

- **Popup**: pause or resume blocking, see the domains blocked on the open page, block the current site,
  open settings. Uncheck a blocked domain to allow it everywhere; reload the page to apply.
- **Settings page**: add, disable or remove patterns, review the allowed domains, test a URL against
  the list, and import or export it. Patterns Chrome rejects (for example an unsupported regex) are flagged in red.

## Where the list is stored

The list lives in `chrome.storage.local` under the `settings` key, as
`{ rules: [{ pattern, enabled }], allowed: [domain], paused, seenDefaults }`.
The background worker rebuilds Chrome's dynamic rules from it whenever it changes.

- It stays on this computer and survives browser restarts and extension updates.
- It is removed when the extension is uninstalled, so use **Export** for a backup.
- Export as `.txt` (one pattern per line, `#` for comments) or `.json`; import accepts both and skips duplicates.
- The starter list is `src/defaults.txt`. On install and on every update, entries you have not seen
  before are added; defaults you deleted are not brought back.
- Allowed domains become `allow` rules with a higher priority than any block rule.

Limits: Chrome allows 30,000 dynamic rules per extension, of which at most 1,000 can be regexes.

## Development

```bash
npm test          # unit tests for pattern parsing and matching (Node 20+)
npm run zip       # package src/ into url-blocker.zip
npm run icons     # regenerate the toolbar icons
```

`popup/popup.html?tab=<tabId>` opens the popup for a given tab in a normal browser tab, for debugging.

After editing files under `src/`, press the reload button on the extension card in `chrome://extensions`.

Layout:

- `src/lib/patterns.js`: pattern → rule conversion, URL matching, list import/export (pure, tested).
- `src/lib/store.js`: settings in `chrome.storage.local`.
- `src/lib/tabs.js`: per-tab record of blocked and allowed domains, kept in `chrome.storage.session`.
- `src/background.js`: syncs settings to `declarativeNetRequest` dynamic rules and records blocked requests.
- `src/options/`, `src/popup/`: UI.

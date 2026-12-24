# Deleted files

One row per file removed from this repository. The last column prints the file
as it was. `scripts/check-assets.py` fails if a path listed here is tracked again
or is still mentioned anywhere else.

| Path | Date | Why it went | What it cost to keep | Get it back |
|---|---|---|---|---|
| `demo/chronos-dashboard.png` | 2026-12-24 | February 2026 screenshot of an empty dashboard; no page, script or document used it | 71,112 bytes, published on the site | `git show a34848d:demo/chronos-dashboard.png` |
| `demo/chronos-reports.png` | 2026-12-24 | February 2026 screenshot of an empty report; no page, script or document used it | 41,699 bytes, published on the site | `git show a34848d:demo/chronos-reports.png` |
| `demo/test-cdp.mjs` | 2026-12-24 | One-off script to test the browser connection to a running Chronos; nothing called it | 1,114 bytes and a line in the _config.yml exclude list | `git show a34848d:demo/test-cdp.mjs` |

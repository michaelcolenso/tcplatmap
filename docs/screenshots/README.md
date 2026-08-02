# Map validation screenshots

Screenshots are generated review artifacts, not source files. Keeping PNGs out
of Git avoids binary-only pull-request diffs while retaining a repeatable
capture process.

With the local server running, capture the required views with Playwright:

```sh
npx playwright install chromium
node scripts/capture-map-screenshots.js
```

The command writes `map-v2-desktop.png` (1440 × 900) and
`map-v2-mobile.png` (390 × 844) into this directory. Attach those files to the
draft pull request or CI run rather than committing them.

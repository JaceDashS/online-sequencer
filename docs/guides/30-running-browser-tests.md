# Running Browser Tests

Install project dependencies with `npm ci` and install the lockfile-matched Chromium with `npm run test:e2e:install`. On Ubuntu CI use `npx playwright install --with-deps chromium` to install system dependencies too.

Run `npm run test:e2e` from the repository root. Playwright starts Vite on `127.0.0.1:4174` and intercepts the test API origin on port 4175. Set `E2E_PORT` to move both ports (the API uses the next port), for example to run two checkouts at once. The local runner makes one attempt per test. The CI runner permits one retry. Failure traces and the HTML report are under `.tmp/playwright/`.

CI runs the suite as four parallel jobs, `npm run test:e2e -- --shard=N/4`, because one job no longer fits the 20 minute limit. Every test still runs once. To run parts side by side locally, give each part its own `E2E_PORT` and `--output` folder. Too many parts at once make page loads time out.

- Input — A working tree with dependencies and Chromium installed.
- Steps — Run `npm run test:e2e -- --repeat-each=3 --workers=1`. Inspect a failing run with `npx playwright show-report .tmp/playwright/report`.
- Result — Each workflow runs three times in fresh browser contexts.

[Browser test coverage](../testing/20-browser-tests.md)

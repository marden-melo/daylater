# Changelog

## Unreleased

- `daylater check` no longer says "ok" when only a part of the suite had the new date, as when one of two scripts replaces `NODE_OPTIONS`, even if `npm run` calls it from another script. It names the script, and still tests the rest.
- `daylater check` no longer says "ok" when every test was skipped on a date.
- A `Date` that the app gives to `vm.createContext`, such as a fake one, is no longer changed.
- A process that loads a file of the app called `preload.cjs`, and not the one of daylater, is no longer taken for one that has the new date.

## 0.3.1

- `daylater check` no longer says that a test fails "only on" a date. It had not tried the days around it, and they can fail too, as around a clock change.

## 0.3.0

- `daylater check` no longer says "ok" when the only thing that saw the date was a build that runs before the tests, or when the script replaces `NODE_OPTIONS` and no test runner reported.
- Warn about each Node.js process and worker thread that keeps the real date, because the app gave it an `env` of its own or because a script replaced `NODE_OPTIONS`, even if another script runs it. `daylater check` also sees the ones that a script of the project starts through a shell, and names them.
- `performance.timeOrigin` now moves with the date. Before, code that adds it to `performance.now()`, as tracing libraries do, got the real one.

## 0.2.0

- Find the tests that will fail on a future date: `daylater check npm test`. It runs the suite on dates that break date code, confirms each failure and finds the first day it happens.
- On Windows, `daylater +31d npm run dev` now works. Before, npm looked for itself in the folder of the project and ended with an error.

## 0.1.0

First version.

- Run any Node.js command on another date: `daylater +31d pnpm dev`.
- Change the date while the app runs: `daylater jump +1d`.
- Refuse to start when `NODE_ENV` is `production`, unless `--allow-production` is given.

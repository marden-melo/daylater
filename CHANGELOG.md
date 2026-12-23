# Changelog

## 0.1.0

First version.

- Run any Node.js command on another date: `daylater +31d pnpm dev`.
- Change the date while the app runs: `daylater jump +1d`.
- Refuse to start when `NODE_ENV` is `production`, unless `--allow-production` is given.

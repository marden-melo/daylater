# daylater

Run any Node.js app as if it were another date, without touching its code or your computer's clock.

[![CI](https://github.com/marden-melo/daylater/actions/workflows/ci.yml/badge.svg)](https://github.com/marden-melo/daylater/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/daylater)](https://www.npmjs.com/package/daylater)

[Português](https://github.com/marden-melo/daylater/blob/main/README.pt-BR.md)

What does your app do when the trial ends? When the subscription renews, the token expires, or it is February 29? To find out, people edit rows in the database, change the code for a minute, or move the clock of the whole computer. Or they find out with everyone else, on the day.

```sh
npx daylater +31d pnpm dev
```

```
daylater: the app sees Sat 2027-01-23 16:51:50 GMT-3. It is really Wed 2026-12-23 16:51:50 GMT-3.
```

Your dev server is now 31 days ahead. Time keeps flowing from there.

## Which date

Put the date first and your usual command after it:

| Date                                | The app starts at                           |
| ----------------------------------- | ------------------------------------------- |
| `+31d` `-2w` `+1mo` `+1y6mo` `+12h` | That much from now: `s min h d w mo y`      |
| `2027-02-28`                        | That day at 00:00, in your time zone        |
| `2027-02-28T23:59`                  | That time. `Z` or `-03:00` for another zone |
| `23:59:50`                          | Today at that time                          |
| `now`                               | The real date, to [jump](#jump) later       |

- A month after January 31 is the last day of February.
- `+1d` keeps the time of day when the clock changes for daylight saving time. `+24h` is always 24 hours.
- `+1m` is refused, because it could be a minute or a month.
- Set `TZ` to try another time zone: `TZ=America/New_York npx daylater 2027-03-14T01:59 node server.js`

<a id="jump"></a>

## Change the date while the app runs

From another terminal:

```sh
npx daylater jump +1d
```

It counts from the date the app sees. `jump now` goes back to the real one. If you have many apps running, it picks the one started in the same folder, or asks you to choose with `--pid`.

**Timers don't jump.** A `setTimeout` of one hour still takes one real hour, and most cron libraries wait on a timer. To see a job run, start the app right before its time:

```sh
npx daylater 23:59:50 node worker.js
```

This is what each one did with a job set for midnight:

| Library             | Started at 23:59:55 | After a jump                 |
| ------------------- | ------------------- | ---------------------------- |
| `croner` 11.2       | Ran at midnight     | Noticed it in 30 s, ran once |
| `node-cron` 4.6     | Ran at midnight     | Kept its old delay           |
| `node-schedule` 2.1 | Ran at midnight     | Kept its old delay           |
| `cron` 5.0          | Ran at midnight     | Kept its old delay           |

## What keeps the real date

Only the JavaScript that runs in Node.js sees the new date. The rest of the world does not:

- **The database.** `now()` in SQL is the real date. If a query compares it with a date from your app, they will not match.
- **The browser.** Code that runs there, and when a cookie expires, follow the clock of the computer.
- **Other services and programs that are not Node.js.** Requests signed with a date, such as the ones to AWS, and webhooks that check a timestamp can be refused, because your app's date is far from theirs.
- **HTTPS certificates.** Node.js checks them with the real date, so your requests keep working, and you can't use daylater to test one that expires.
- **The `Date` header** that Node.js adds to HTTP responses, and the dates of files.
- **Durations.** `performance.now()`, `process.hrtime()` and timers don't change.

What your app saves stays saved with the date it saw. Use a database you can throw away.

## If the date didn't change

daylater loads a small file in every Node.js process through `NODE_OPTIONS`, and keeps the options you already have. A process misses it when:

- **A script replaces `NODE_OPTIONS`.** Write `NODE_OPTIONS="$NODE_OPTIONS --inspect"` instead of `NODE_OPTIONS=--inspect`. daylater warns you when it sees this in the script you run.
- **It was started with an empty environment**, as in `spawn(command, { env: {} })`.
- **It was already running**, as a daemon or a container.
- **The code runs inside `vm.runInNewContext`.** `vm.createContext`, which Jest uses, works.

## Production

If `NODE_ENV` is `production`, daylater refuses to start. An app with the wrong date can charge customers, expire sessions and save wrong records. To run a production build on your own computer, `npx daylater +31d pnpm start` works as long as you don't set the variable yourself. If you do, add `--allow-production`.

## Tested with

Next.js 16.5 (Turbopack and webpack: pages, routes, the edge runtime and middleware), Vite 8.4, tsx 4.23, Jest 30.5 and Vitest 5.1, on macOS. The tests run on Node.js 22, 24 and 26. `Temporal` works where Node.js has it.

It needs Node.js 22.18 or newer and has no dependencies.

Inside tests, [`@sinonjs/fake-timers`](https://github.com/sinonjs/fake-timers) or the fake timers of your test runner are a better fit: they also control `setTimeout`. For programs that are not Node.js, see [libfaketime](https://github.com/wolfcw/libfaketime).

## Contributing

[CONTRIBUTING.md](https://github.com/marden-melo/daylater/blob/main/CONTRIBUTING.md) shows where things are. If a tool ignores the date, [open an issue](https://github.com/marden-melo/daylater/issues) with the command you ran.

## Support

daylater is free and will stay free. If it helped you, you can [support it on GitHub Sponsors](https://github.com/sponsors/marden-melo), from any country, or [through Mercado Pago](https://link.mercadopago.com.br/hangup) if you are in Brazil.

## License

[MIT](https://github.com/marden-melo/daylater/blob/main/LICENSE)

# Contributing

Thanks for helping. Issues and pull requests are welcome in English or Portuguese.

- Did a tool ignore the date? Open an issue with the command you ran and the versions. That is the most useful report for this project.
- For a small fix, open the pull request directly. For a new option or a change in behavior, open an issue first.

## Set up

You need Node.js 22.18 or newer and [pnpm](https://pnpm.io/installation).

```sh
git clone https://github.com/YOUR-NAME/daylater
cd daylater
pnpm install
pnpm run check
```

`pnpm run check` runs the types, the lint and the tests, the same as CI. Node.js runs the TypeScript files directly, so there is nothing to build while you work:

```sh
node src/cli.ts +31d node -p "new Date()"
```

## Where things are

| File                  | What it does                                                |
| --------------------- | ----------------------------------------------------------- |
| `src/preload.cts`     | Runs inside the app and moves its date                      |
| `src/when.ts`         | Reads what the person typed, such as `+1mo`                 |
| `src/node-options.ts` | Adds the preload to `NODE_OPTIONS`                          |
| `src/session.ts`      | The file that `daylater jump` changes and the app reads     |
| `src/escapes.ts`      | Finds the processes that start without the preload          |
| `src/run.ts`          | Runs the command and passes signals and the exit code along |
| `src/cli.ts`          | The command line                                            |
| `src/check-cli.ts`    | Prints what `daylater check` found                          |
| `src/check.ts`        | Decides which failures to blame on the date                 |
| `src/check-dates.ts`  | Chooses the dates                                           |
| `src/suite.ts`        | Runs a test suite once and proves which date it saw         |
| `src/evidence.cts`    | Runs inside the tests and records what `suite.ts` needs     |
| `src/reporters/`      | Read the results of `node:test`, Vitest and Jest            |

## Rules for the preload

It runs in every process of someone else's app, before their code.

- It must not throw, print, open a port or keep a process alive.
- It is CommonJS because `--require` finishes before the app starts, in workers too.
- `src/evidence.cts` and `src/escapes.ts` follow the same rules. Only `daylater check` loads the first one.
- The `install` function also runs as text inside `node:vm` contexts. It can't use anything from outside it.

## Pull requests

- One change per pull request.
- Fixing a bug? Add a test that fails without your fix.
- daylater has no runtime dependencies and should stay that way.

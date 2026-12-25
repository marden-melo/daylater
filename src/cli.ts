#!/usr/bin/env node
import { existsSync } from 'node:fs'
import { constants } from 'node:os'
import { check } from './check-cli.ts'
import { readEscapes } from './escapes.ts'
import { findScriptThatReplacesOptions, watches, withPreload } from './node-options.ts'
import { CommandNotFound, run, Stopped } from './run.ts'
import {
  escapesFolder,
  listSessions,
  makeEscapesFolder,
  removeSession,
  startedFile,
  writeSession,
} from './session.ts'
import type { Session } from './session.ts'
import { version } from './version.ts'
import { formatDate, parseWhen, realNow, UsageError } from './when.ts'
import type { When } from './when.ts'

const NO_NODE_WARNING_AFTER_MS = 5000
const LOOK_FOR_ESCAPES_EVERY_MS = 1000

const HELP = `
  Runs a Node.js app as if it were another date. Your computer's clock does not change.

  Usage
    daylater <when> <command>       run the command on that date
    daylater jump <when>            change the date of an app that is running
    daylater check <test command>   find the tests that will fail on a future date

  When
    +31d  +1mo  -2w  +1y6mo  +12h   from now: s, min, h, d, w, mo, y
    2027-02-28                      that day at 00:00, in your time zone
    2027-02-28T23:59                add Z or an offset such as -03:00 for another zone
    23:59                           today at that time
    now                             the real date, to jump later

  Options
    --allow-production              run even if NODE_ENV is production
    --pid <n>                       with jump, which app to change if there are many
    --on <when,when>                with check, the dates to try instead of the usual ones
    --json                          with check, print the result as JSON
    -h, --help
    -v, --version

  Examples
    daylater +31d pnpm dev
    daylater 2028-02-29 node server.js
    daylater jump +1d
    daylater check pnpm test
    TZ=America/New_York daylater 2027-03-14T01:59 node server.js

  After a jump, timers that were already waiting keep their real delay.
  The database, the browser and programs that are not Node.js keep the real date.
`

const say = (message: string) => process.stderr.write(`daylater: ${message}\n`)

function refuseProduction(allowed: boolean): void {
  if (process.env.NODE_ENV !== 'production' || allowed) return
  throw new UsageError(
    'NODE_ENV is production, so nothing was started. An app with the wrong date can charge ' +
      'customers, expire sessions and save wrong records. ' +
      'If this is not a real production system, add --allow-production.',
  )
}

interface Options {
  when: string
  rest: string[]
  allowProduction: boolean
  pid: number | undefined
}

/** Reads our options up to the date. Everything after it belongs to the command. */
function readOptions(args: string[]): Options {
  const options = { allowProduction: false, pid: undefined as number | undefined }
  let rest = args
  const takeOptions = () => {
    // An amount such as -2w is not an option.
    while (/^-\D/.test(rest[0] ?? '')) {
      const [name, value] = rest
      if (name === '--') break
      if (name === '--allow-production') {
        options.allowProduction = true
        rest = rest.slice(1)
      } else if (name === '--pid') {
        if (!/^\d+$/.test(value ?? '')) throw new UsageError('--pid needs a process id.')
        options.pid = Number(value)
        rest = rest.slice(2)
      } else {
        throw new UsageError(`There is no option ${name}. See daylater --help.`)
      }
    }
  }
  takeOptions()
  const [when, ...afterWhen] = rest
  if (when === undefined || when === '--') {
    throw new UsageError('Say which date to use, such as +31d or 2027-02-28.')
  }
  rest = afterWhen
  takeOptions()
  return { ...options, when, rest: rest[0] === '--' ? rest.slice(1) : rest }
}

function describe({ date, note }: When, real: number): string {
  const isReal = Math.abs(date.getTime() - real) < 1000
  const reminder = isReal ? ', the real date.' : `. It is really ${formatDate(new Date(real))}.`
  return `${formatDate(date)}${reminder}${note ? ` ${note}` : ''}`
}

const shorten = (text: string) => (text.length > 60 ? `${text.slice(0, 57)}...` : text)

async function start(args: string[]): Promise<number> {
  const { when: text, rest, allowProduction, pid } = readOptions(args)
  const [program, ...programArgs] = rest
  let when: When
  try {
    when = parseWhen(text, new Date())
  } catch (error) {
    // Most likely the date was forgotten: daylater pnpm dev
    if (error instanceof UsageError && /^[a-z./]/i.test(text)) {
      const command = [text, ...rest].join(' ')
      throw new UsageError(`"${text}" is not a date. It goes first: daylater +31d ${command}`)
    }
    throw error
  }
  if (pid !== undefined) throw new UsageError('--pid only works with daylater jump.')
  if (program === undefined) {
    throw new UsageError(`Say which command to run: daylater ${text} pnpm dev`)
  }
  refuseProduction(allowProduction)

  const command: [string, ...string[]] = [program, ...programArgs]
  const cwd = process.cwd()
  const real = realNow()
  const offset = when.date.getTime() - real
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_OPTIONS: withPreload(process.env.NODE_OPTIONS),
    DAYLATER_OFFSET: String(offset),
  }
  delete env.DAYLATER_SESSION

  say(`the app sees ${describe(when, real)}`)
  const script = findScriptThatReplacesOptions(command, cwd)
  if (script !== undefined) {
    say(
      `the "${script}" script in package.json replaces NODE_OPTIONS, so what it runs keeps ` +
        'the real date. Start the value with $NODE_OPTIONS to fix it.',
    )
  }

  let file: string | undefined
  try {
    file = writeSession({ pid: process.pid, command: command.join(' '), cwd, offset })
    makeEscapesFolder(file)
    env.DAYLATER_SESSION = file
  } catch (error) {
    say(`daylater jump will not work for this app: ${(error as Error).message}.`)
  }

  const warnIfNotNode = (message: string) => {
    if (file && !existsSync(startedFile(file))) say(message)
  }
  // The warning above already told about this one.
  const told = new Set([`(npm script ${script})`])
  const warnAboutEscapes = () => {
    // The system can clean the temporary folder while a long command runs.
    if (!file || !existsSync(escapesFolder(file))) return
    for (const { name, reason } of readEscapes(escapesFolder(file))) {
      if (told.has(name)) continue
      told.add(name)
      say(`${name} keeps the real date: ${reason}.`)
    }
  }
  const looking = setInterval(warnAboutEscapes, LOOK_FOR_ESCAPES_EVERY_MS)
  const timer = setTimeout(() => {
    warnIfNotNode('no Node.js process has started yet. Other programs keep the real date.')
  }, NO_NODE_WARNING_AFTER_MS)
  try {
    const { code, signal } = await run(command, env)
    warnAboutEscapes()
    warnIfNotNode('no Node.js process was started, so nothing saw this date.')
    if (signal) {
      if (file) removeSession(file)
      // Ends the same way as the command, for whoever is waiting for this process.
      process.kill(process.pid, signal)
      return 128 + constants.signals[signal]
    }
    return code ?? 1
  } finally {
    clearTimeout(timer)
    clearInterval(looking)
    if (file) removeSession(file)
  }
}

function jump(args: string[]): number {
  const { when: text, rest, pid } = readOptions(args)
  if (rest.length > 0) {
    throw new UsageError(`daylater jump only takes a date. To run a command: daylater ${text} ...`)
  }
  const session = chooseSession(listSessions(), pid)
  const real = realNow()
  const when =
    text.toLowerCase() === 'now'
      ? { date: new Date(real) }
      : parseWhen(text, new Date(real + session.offset))
  writeSession({ ...session, offset: when.date.getTime() - real })
  say(`${shorten(session.command)} now sees ${describe(when, real)}`)
  say('timers that were already waiting keep their delay. To test a cron job, start the app again.')
  return 0
}

function chooseSession(sessions: Session[], pid: number | undefined): Session {
  if (sessions.length === 0) {
    throw new UsageError('No app is running under daylater. Start one with daylater now pnpm dev.')
  }
  const inThisFolder = sessions.filter(({ cwd }) => cwd === process.cwd())
  const candidates =
    pid !== undefined
      ? sessions.filter((session) => session.pid === pid)
      : inThisFolder.length > 0
        ? inThisFolder
        : sessions
  if (candidates.length === 1) return candidates[0]!
  const list = sessions.map(
    ({ pid, command, cwd }) => `\n  --pid ${pid}  ${shorten(command)}  (${cwd})`,
  )
  const problem =
    pid === undefined ? 'Many apps are running. Choose one:' : `No app has --pid ${pid}. Running:`
  throw new UsageError(problem + list.join(''))
}

function startCheck(args: string[]): Promise<number> {
  let on: string | undefined
  let json = false
  let allowProduction = false
  let rest = args
  while (rest[0]?.startsWith('-')) {
    const [name, value] = rest
    rest = rest.slice(1)
    if (name === '--') break
    if (name === '-h' || name === '--help') {
      console.log(HELP)
      return Promise.resolve(0)
    }
    if (name === '--json') json = true
    else if (name === '--allow-production') allowProduction = true
    else if (name === '--on') {
      if (value === undefined) throw new UsageError('--on needs dates, such as +7d,+1y.')
      on = value
      rest = rest.slice(1)
    } else throw new UsageError(`There is no option ${name} in daylater check.`)
  }
  const [program, ...programArgs] = rest
  if (program === undefined) {
    throw new UsageError('Say how to run your tests: daylater check pnpm test')
  }
  if (/^\+\d/.test(program)) {
    const command = programArgs.join(' ') || 'pnpm test'
    throw new UsageError(`The dates go in --on: daylater check --on ${program} ${command}`)
  }
  if (programArgs.includes('--on')) {
    throw new UsageError('--on goes before the command: daylater check --on +1y pnpm test')
  }
  if (watches([program, ...programArgs], process.cwd())) {
    throw new UsageError('This command waits for changes and never ends. Use one that runs once.')
  }
  refuseProduction(allowProduction)
  return check({ command: [program, ...programArgs], on, json }).catch((error) => {
    // Its exit codes have meanings of their own.
    if (error instanceof CommandNotFound) throw new UsageError(error.message)
    throw error
  })
}

async function main(args: string[]): Promise<number> {
  const [first] = args
  if (first === undefined || first === '-h' || first === '--help') {
    console.log(HELP)
    return first === undefined ? 2 : 0
  }
  if (first === '-v' || first === '--version') {
    console.log(version)
    return 0
  }
  if (first === 'check') return startCheck(args.slice(1))
  return first === 'jump' ? jump(args.slice(1)) : start(args)
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  if (error instanceof Stopped) process.kill(process.pid, error.signal)
  else if (!(error instanceof UsageError || error instanceof CommandNotFound)) throw error
  say(error.message)
  process.exitCode = error instanceof CommandNotFound ? 127 : 2
}

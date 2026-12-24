import { spawn, spawnSync } from 'node:child_process'
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as setTimeoutPromise } from 'node:timers/promises'

const windows = process.platform === 'win32'

/** Sent to every process of a terminal, so the command has already received them. */
const FROM_TERMINAL: readonly NodeJS.Signals[] = ['SIGINT', 'SIGQUIT']
const SIGNALS: readonly NodeJS.Signals[] = [...FROM_TERMINAL, 'SIGTERM', 'SIGHUP', 'SIGUSR2']
const STOP_SIGNALS: readonly NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP']

export class CommandNotFound extends Error {}

export interface Ending {
  code: number | null
  signal: NodeJS.Signals | null
}

/** Runs the command in place of this one: same terminal, signals and ending. */
export async function run(
  command: readonly [string, ...string[]],
  env: NodeJS.ProcessEnv,
): Promise<Ending> {
  let child: ChildProcess | undefined
  const inTerminal = [process.stdin, process.stdout, process.stderr].some(({ isTTY }) => isTTY)
  const forward = (signal: NodeJS.Signals) => {
    if (inTerminal && FROM_TERMINAL.includes(signal)) return
    child?.kill(signal)
  }
  for (const signal of SIGNALS) process.on(signal, forward)
  try {
    child = await start(command, { env, stdio: 'inherit' })
    if (child.exitCode === null && child.signalCode === null) await once(child, 'exit')
    return { code: child.exitCode, signal: child.signalCode }
  } finally {
    for (const signal of SIGNALS) process.off(signal, forward)
  }
}

/** Enough to see why a suite failed, without keeping the output of a very long one. */
const OUTPUT_LIMIT = 64_000
const STOP_AFTER_MS = 5000

export interface Captured {
  code: number | null
  /** The end of what it printed. */
  output: string
  timedOut: boolean
}

/**
 * Runs the command on its own, without a terminal, and ends everything it started. Test suites
 * run many times in a row, so one can't leave a server behind for the next.
 */
export async function runCaptured(
  command: readonly [string, ...string[]],
  env: NodeJS.ProcessEnv,
  limit?: number,
): Promise<Captured> {
  let child: ChildProcess | undefined
  let stoppedBy: NodeJS.Signals | undefined
  let killTimer: NodeJS.Timeout | undefined
  const stop = (signal: NodeJS.Signals) => {
    // The second Ctrl+C doesn't wait.
    signalTree(child, stoppedBy ? 'SIGKILL' : signal)
    stoppedBy ??= signal
    killTimer ??= setTimeout(() => signalTree(child, 'SIGKILL'), STOP_AFTER_MS)
  }
  for (const signal of STOP_SIGNALS) process.on(signal, stop)
  let timedOut = false
  const limitTimer = limit
    ? setTimeout(() => {
        timedOut = true
        signalTree(child, 'SIGKILL')
      }, limit)
    : undefined
  try {
    // On its own group, so that all of it can be stopped.
    const options: SpawnOptions = { env, stdio: ['ignore', 'pipe', 'pipe'], detached: !windows }
    child = await start(command, options)
    let output = ''
    for (const stream of [child.stdout!, child.stderr!]) {
      stream.setEncoding('utf8').on('data', (text: string) => {
        output = (output + text).slice(-OUTPUT_LIMIT)
      })
    }
    const closed = once(child, 'close')
    if (child.exitCode === null && child.signalCode === null) await once(child, 'exit')
    signalTree(child, 'SIGKILL')
    // A process that left the group can keep the output open.
    await Promise.race([closed, setTimeoutPromise(1000, undefined, { ref: false })])
    child.stdout!.destroy()
    child.stderr!.destroy()
    if (stoppedBy) throw new Stopped(stoppedBy)
    return { code: child.exitCode, output, timedOut }
  } finally {
    clearTimeout(limitTimer)
    clearTimeout(killTimer)
    for (const signal of STOP_SIGNALS) process.off(signal, stop)
  }
}

/** Someone asked daylater to end while a suite was running. */
export class Stopped extends Error {
  readonly signal: NodeJS.Signals
  constructor(signal: NodeJS.Signals) {
    super(`Stopped by ${signal}.`)
    this.signal = signal
  }
}

function signalTree(child: ChildProcess | undefined, signal: NodeJS.Signals): void {
  if (child?.pid === undefined) return
  if (windows) {
    // Only while it runs: Windows gives the ids of ended processes to new ones.
    if (child.exitCode === null) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'])
    return
  }
  try {
    process.kill(-child.pid, signal)
  } catch {
    // Everything has ended.
  }
}

async function start(
  [program, ...args]: readonly [string, ...string[]],
  options: SpawnOptions,
): Promise<ChildProcess> {
  try {
    return await spawned(spawn(program, args, options))
  } catch (error) {
    // On Windows, commands such as pnpm are scripts that only the shell can run.
    // They are not found, or are refused as invalid when written as pnpm.cmd.
    const { code } = error as NodeJS.ErrnoException
    if (code !== 'ENOENT' && !(windows && code === 'EINVAL')) throw error
    if (windows && (await onWindowsPath(program))) {
      // In quotes, npm.cmd would look for npm in the current folder instead of its own.
      const name = /^[\w.-]+$/.test(program) ? program : `"${program}"`
      const line = [name, ...args.map((arg) => `"${arg.replaceAll('"', '""')}"`)].join(' ')
      return spawned(spawn(line, { ...options, shell: true }))
    }
    throw new CommandNotFound(`There is no command "${program}".`, { cause: error })
  }
}

async function spawned(child: ChildProcess): Promise<ChildProcess> {
  await once(child, 'spawn')
  return child
}

async function onWindowsPath(program: string): Promise<boolean> {
  const [code] = (await once(spawn('where', ['/q', program]), 'exit')) as [number | null]
  return code === 0
}

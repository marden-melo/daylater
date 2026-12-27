import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { readEscapes } from './escapes.ts'
import type { Escape } from './escapes.ts'
import {
  findScriptThatReplacesOptions,
  hasWrongReporters,
  lastCommand,
  REPORTER_ENDINGS,
  withPreload,
  withReporter,
} from './node-options.ts'
import type { Report, TestResult } from './reporters/shared.ts'
import { runCaptured } from './run.ts'
import { realNow } from './when.ts'

export type Command = readonly [string, ...string[]]

/** What one run of the test suite showed. */
export interface Run {
  passed: boolean
  /** Set when the suite was stopped because it took too long. */
  timedOut: boolean
  milliseconds: number
  /** Empty when the test runner is not one that daylater can read. */
  tests: TestResult[]
  runners: string[]
  /** The files that saw the date, when daylater can't read the results of the test runner. */
  programs: string[]
  /** Why this run says nothing about the date it had. */
  unproven?: string
  /** Why it says nothing about a part of the suite, when the rest did have the date. */
  incomplete?: string
  /** Servers it used whose clock did not move with the tests. */
  servers: string[]
  /** The end of what the command printed. */
  output: string
}

/** Test runners that run the tests in the process they start, or in processes like it. */
const OTHER_RUNNERS = /^(mocha|ava|jasmine|tape|tap|uvu)$/

/** Room for the clocks of two processes to be read at different moments. */
const TOLERANCE_MS = 5000

/**
 * Returns a function that runs the suite once, as if it started on a date. Without a date it is
 * the real one.
 */
export function createSuite(command: Command): (date?: Date, limit?: number) => Promise<Run> {
  let ending = 0
  return async (date, limit) => {
    for (;;) {
      const reporter = REPORTER_ENDINGS[ending]
      const run = await runOnce(command, reporter, date, limit)
      if (reporter === undefined || !hasWrongReporters(run.output)) return run
      ending++
    }
  }
}

async function runOnce(
  command: Command,
  reporter: string | undefined,
  date: Date | undefined,
  limit: number | undefined,
): Promise<Run> {
  const folder = mkdtempSync(join(tmpdir(), 'daylater-check-'))
  try {
    const start = realNow()
    const offset = date ? date.getTime() - start : 0
    const { NODE_OPTIONS } = process.env
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_OPTIONS: withPreload(
        reporter === undefined ? NODE_OPTIONS : withReporter(NODE_OPTIONS, reporter),
      ),
      DAYLATER_OFFSET: String(offset),
      DAYLATER_CHECK: folder,
    }
    delete env.DAYLATER_SESSION
    delete env.DAYLATER_IN_RUNNER
    const { code, output, timedOut } = await runCaptured(command, env, limit)
    const end = realNow()
    const { reports, scripts, network, lost } = readRecords(folder)
    const sawRealDate = ({ startedAt }: TestResult) =>
      startedAt !== undefined && startedAt > start - TOLERANCE_MS && startedAt < end + TOLERANCE_MS
    const moved = Math.abs(offset) > end - start + 2 * TOLERANCE_MS
    return {
      passed: code === 0 && !timedOut,
      timedOut,
      milliseconds: end - start,
      tests: reports.flatMap(({ tests }) => tests),
      runners: [...new Set(reports.map(({ runner }) => runner))].toSorted(),
      programs: reports.length > 0 ? [] : [...new Set(scripts.filter(runsTests))].toSorted(),
      unproven: findUnproven(command, reports, scripts, lost, moved ? sawRealDate : () => false),
      incomplete: describeLost(lost),
      servers: findServers(network),
      output,
    }
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 })
  }
}

/** Runs the suite without daylater in it, to know which of the two is failing. */
export async function passesWithoutDaylater(command: Command): Promise<boolean> {
  return (await runCaptured(command, process.env)).code === 0
}

function readRecords(folder: string) {
  const reports: Report[] = []
  const scripts: string[] = []
  let network: string[] = []
  for (const name of readdirSync(folder)) {
    if (name.endsWith('.escapes')) continue
    const text = readFileSync(join(folder, name), 'utf8')
    if (name === 'network') {
      network = text.split('\n')
      continue
    }
    try {
      if (name.startsWith('report-')) reports.push(JSON.parse(text) as Report)
      else scripts.push((JSON.parse(text) as { script: string }).script)
    } catch {
      // The process was stopped while it wrote this.
    }
  }
  return { reports, scripts, network, lost: readEscapes(folder) }
}

function describeLost(lost: Escape[]): string | undefined {
  if (lost.length === 0) return undefined
  const names = lost.map(({ name }) => name).join(', ')
  return `a script of the project started Node.js without the new date: ${names}`
}

function findUnproven(
  command: Command,
  reports: Report[],
  scripts: string[],
  lost: Escape[],
  sawRealDate: (test: TestResult) => boolean,
): string | undefined {
  if (reports.length === 0) {
    if (scripts.some((script) => OTHER_RUNNERS.test(packageOf(script) ?? ''))) return undefined
    const isReplaced = findScriptThatReplacesOptions(command, process.cwd()) !== undefined
    if (lost.length > 0 && !isReplaced) return describeLost(lost)
    if (scripts.length === 0) return 'no Node.js process started with the new date'
    if (!isReplaced && scripts.some(isTheTests(command))) return undefined
    const others = [...new Set(scripts.filter(runsTests))].map((file) => relative(here(), file))
    // It can be a build that comes before the tests, or tests with a name of their own.
    const saw = others.length === 0 ? '' : `. Only these files did: ${others.join(', ')}`
    return `no test runner that daylater knows started with the new date${saw}`
  }
  const programs = new Set(scripts)
  const missed = new Set<string>()
  for (const { tests, ranIn } of reports) {
    for (const test of tests) if (sawRealDate(test) || ranIn === false) missed.add(test.file)
    if (!Array.isArray(ranIn)) continue
    for (const file of ranIn) if (!programs.has(realPath(file))) missed.add(file)
  }
  if (missed.size === 0) return undefined
  const [first] = missed
  const others = missed.size === 1 ? '' : ` and ${missed.size - 1} more`
  return `these tests ran with the real date: ${first}${others}`
}

/** The package in node_modules that a program is from. */
function packageOf(script: string): string | undefined {
  const parts = script.split(sep)
  const modules = parts.lastIndexOf('node_modules')
  return modules === -1 ? undefined : parts[modules + 1]
}

/** Whether a program is a file of the project, or a test runner that runs the tests itself. */
function runsTests(script: string): boolean {
  const name = packageOf(script)
  if (name !== undefined) return OTHER_RUNNERS.test(name)
  return script.startsWith(here() + sep)
}

const here = () => realPath(process.cwd())

const TEST_FILE =
  /(^|[\\/])(__tests__|tests?|specs?)([\\/]|\.[cm]?[jt]sx?$)|[._-](test|spec)s?\.\w+$/i

/**
 * Whether a program that ran is the tests, and not a build that comes before them: by its name, or
 * because it is what the command ends with.
 */
function isTheTests(command: Command): (script: string) => boolean {
  const named = lastCommand(command, process.cwd()).map((word) => realPath(resolve(word)))
  return (script) => {
    if (!runsTests(script)) return false
    if (packageOf(script) !== undefined || TEST_FILE.test(relative(here(), script))) return true
    // The extension can be left out, and so can the name of an index.
    const starts = (file: string) => [`${file}.`, join(file, 'index.')]
    return named.some(
      (file) => script === file || starts(file).some((start) => script.startsWith(start)),
    )
  }
}

function realPath(file: string): string {
  try {
    return realpathSync(file)
  } catch {
    return file
  }
}

const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/

/** Servers that the tests started themselves have the new date, so they don't count. */
function findServers(network: string[]): string[] {
  const own = new Set(network.filter((line) => line.startsWith('on ')).map((line) => line.slice(3)))
  const servers = new Set<string>()
  for (const line of network) {
    const [direction, host = '', port = ''] = line.split(' ')
    if (direction !== 'to') continue
    if (!LOOPBACK.test(host)) servers.add(host)
    else if (!own.has(port)) servers.add(`localhost:${port}`)
  }
  return [...servers].toSorted()
}

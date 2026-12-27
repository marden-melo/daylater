import { daysAfter } from './check-dates.ts'
import type { CheckDate } from './check-dates.ts'
import type { Run } from './suite.ts'
import type { TestResult } from './reporters/shared.ts'
import { formatDay } from './when.ts'

/** Runs the suite as if it started on a date, or on the real one. */
export type RunOn = (date?: Date, limit?: number) => Promise<Run>

export type Cause =
  /** It passes now and fails on the date. */
  | 'date'
  /** It compares the date with a clock that did not move. */
  | 'clocks'
  /** It used a real server, and the error is one that servers give to a wrong clock. */
  | 'server'

export interface Failure {
  /** Empty when the runner did not say which test it was. */
  file: string
  name: string
  error: string
  cause: Cause
  /** The dates it failed on, from first to last. */
  dates: Date[]
  /** Whether it failed on every date from the first one on. */
  lasting: boolean
  /** The last date before the first failure on which it passed. */
  passedOn: Date
}

export interface CheckedDate extends CheckDate {
  result: 'passed' | 'failed' | 'unsure' | 'not tested'
  tests: number
  milliseconds: number
}

export interface Examination {
  /** The run on the real date. */
  today: Run
  dates: CheckedDate[]
  failures: Failure[]
  /** Tests that failed, but not every time on the same date. */
  unsure: { file: string; name: string; date: Date }[]
  /** Why there is no answer for some date, or for a part of the suite. */
  untested?: string
  servers: string[]
}

export interface Progress {
  today(run: Run): void
  checked(date: CheckedDate): void
  step(message: string): void
}

/** How long finding the first bad day can take. */
export const NARROW_LIMIT_MS = 5 * 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** A suite can be slower on another date, but not this much. */
const timeLimit = (milliseconds: number) => Math.max(30_000, milliseconds * 5)

type Failing = Map<string, TestResult>

const keyOf = ({ file, name }: { file: string; name: string }) => `${file}\n${name}`

function failingTests({ passed, timedOut, tests, output }: Run): Failing {
  const failed = tests.filter(({ status }) => status === 'failed')
  if (failed.length === 0 && !passed) {
    const error = timedOut ? 'The suite did not finish.' : output.trim()
    failed.push({ file: '', name: '', status: 'failed', error })
  }
  return new Map(failed.map((test) => [keyOf(test), test]))
}

/** What failed both times. The names of some tests change on each run, but not their files. */
function inBoth(first: Failing, second: Failing): Failing {
  const both: Failing = new Map()
  const files = new Set([...second.values()].map(({ file }) => file))
  const sameName = new Set<string>()
  for (const [key, test] of first) {
    if (!second.has(key)) continue
    both.set(key, test)
    sameName.add(test.file)
  }
  for (const test of first.values()) {
    if (!files.has(test.file) || sameName.has(test.file)) continue
    both.set(keyOf({ ...test, name: '' }), { ...test, name: '' })
  }
  return both
}

export async function examine(
  from: Date,
  dates: readonly CheckDate[],
  runOn: RunOn,
  progress: Progress,
): Promise<Examination> {
  const today = await runOn()
  const result: Examination = { today, dates: [], failures: [], unsure: [], servers: [] }
  if (failingTests(today).size > 0) return result
  if (today.unproven !== undefined) return { ...result, untested: today.unproven }
  if (today.runners.length > 0 && countTests(today) === 0) {
    return { ...result, untested: 'no test ran' }
  }
  result.untested = today.incomplete
  progress.today(today)

  const servers = new Set<string>()
  const run = async (date?: Date) => {
    const run = await runOn(date, timeLimit(today.milliseconds))
    for (const server of run.servers) servers.add(server)
    return run
  }
  const addUnsure = (failing: Failing, date: Date) => {
    for (const { file, name } of failing.values()) result.unsure.push({ file, name, date })
  }

  /** What failed on each date, twice. */
  const failing: Failing[] = []
  let isReached = true
  for (const checkDate of dates) {
    const { date } = checkDate
    const first = await run(date)
    const failed = failingTests(first)
    const checked: CheckedDate = {
      ...checkDate,
      result: 'passed',
      tests: countTests(first),
      milliseconds: first.milliseconds,
    }
    let confirmed: Failing = new Map()
    if (failed.size > 0) {
      progress.step('something failed, running that date again')
      confirmed = inBoth(failed, failingTests(await run(date)))
      const files = new Set([...confirmed.values()].map(({ file }) => file))
      addUnsure(new Map([...failed].filter(([, { file }]) => !files.has(file))), date)
      checked.result = confirmed.size > 0 ? 'failed' : 'unsure'
    } else {
      const lost = today.runners.filter((runner) => !first.runners.includes(runner))
      const unproven =
        first.unproven ?? (lost.length > 0 ? `${lost.join(' and ')} did not run again` : undefined)
      const isEmpty = checked.tests === 0 && countTests(today) > 0
      if (unproven !== undefined || isEmpty) {
        result.untested = unproven ?? `no test ran on ${formatDay(date)}`
        checked.result = 'not tested'
        isReached = unproven === undefined
      }
    }
    failing.push(confirmed)
    result.dates.push(checked)
    progress.checked(checked)
    // The next dates would not reach the tests either.
    if (!isReached) break
  }

  const anyFailed = () => failing.some(({ size }) => size > 0)
  /** Forgets the tests that fail without the help of the date. */
  const compareWithToday = async () => {
    const now = failingTests(await run())
    for (const [index, tests] of failing.entries()) {
      const again = now.has('\n') ? new Map(tests) : inBoth(tests, now)
      if (again.size === 0) continue
      addUnsure(again, dates[index]!.date)
      result.untested = 'some tests that failed on a date also failed again on the real one'
      for (const [key, { file }] of tests) {
        if (again.has(key) || again.has(keyOf({ file, name: '' }))) tests.delete(key)
      }
    }
  }
  if (anyFailed()) {
    progress.step('running once more on the real date, to be sure that the date is the cause')
    await compareWithToday()
  }
  // Two failures on a single date can still be bad luck.
  const alone = (tests: Failing) =>
    [...tests.keys()].filter((key) => failing.filter((other) => other.has(key)).length === 1)
  const doubtful = [...failing.entries()].filter(([, tests]) => alone(tests).length > 0)
  if (doubtful.length > 0) {
    progress.step('some tests failed on one date only, running it twice more')
    for (const [index, tests] of doubtful) {
      for (let times = 0; times < 2 && alone(tests).length > 0; times++) {
        const again = inBoth(tests, failingTests(await run(dates[index]!.date)))
        for (const key of alone(tests)) {
          if (again.has(key)) continue
          addUnsure(new Map([[key, tests.get(key)!]]), dates[index]!.date)
          tests.delete(key)
        }
      }
    }
    if (anyFailed()) await compareWithToday()
  }
  for (const [index, tests] of failing.entries()) {
    const date = result.dates[index]
    if (date?.result === 'failed' && tests.size === 0) date.result = 'unsure'
  }
  if (anyFailed()) {
    result.failures = collectFailures(from, dates, failing)
    await findOtherClocks(from, result, run, servers, progress)
    await narrow(from, result.failures, run, today, progress)
  }
  return { ...result, servers: [...servers].toSorted() }
}

export const countTests = ({ tests }: Run) =>
  tests.filter(({ status }) => status !== 'skipped').length

/** Node.js checks certificates with the real date, so one that a test creates is too new for it. */
const NEW_CERTIFICATE = /certificate is not yet valid|CERT_NOT_YET_VALID/

function collectFailures(
  from: Date,
  dates: readonly CheckDate[],
  failing: readonly Failing[],
): Failure[] {
  const failures = new Map<string, Failure>()
  for (const [index, tests] of failing.entries()) {
    for (const [key, { file, name, error = '' }] of tests) {
      const known = failures.get(key)
      if (known) {
        known.dates.push(dates[index]!.date)
        continue
      }
      failures.set(key, {
        file,
        name,
        error,
        cause: NEW_CERTIFICATE.test(error) ? 'clocks' : 'date',
        dates: [dates[index]!.date],
        lasting: failing.slice(index).every((later) => later.has(key)),
        passedOn: index === 0 ? from : dates[index - 1]!.date,
      })
    }
  }
  return [...failures.values()]
}

/** What servers say when the date of a request or a token is not the one they have. */
const CLOCK_ERROR =
  /expired|not yet valid|used before|used too (early|late)|skew|timestamp|signature|invalid.?grant|unauthorized|forbidden|\b40[13]\b/i

/**
 * A test that fails on every date may be about to break, or it may compare the date with a
 * database, a file or a program whose clock did not move. That one fails an hour from now too.
 */
async function findOtherClocks(
  from: Date,
  { failures, dates }: Examination,
  run: RunOn,
  servers: ReadonlySet<string>,
  progress: Progress,
): Promise<void> {
  const always = failures.filter(
    (failure) => failure.cause === 'date' && failure.dates.length === dates.length,
  )
  if (always.length === 0) return
  progress.step('some tests failed on every date, trying one hour from now')
  const failed = failingTests(await run(new Date(from.getTime() + HOUR_MS)))
  for (const failure of always) {
    if (failed.has(keyOf(failure))) failure.cause = 'clocks'
    // A token that a real server gives now lasts some hours or days, but on the date it would
    // give a new one.
    else if (servers.size > 0 && CLOCK_ERROR.test(failure.error)) failure.cause = 'server'
  }
}

/** Halves the days between the last good date and the first bad one, while it is worth the time. */
async function narrow(
  from: Date,
  failures: readonly Failure[],
  run: RunOn,
  { milliseconds }: Run,
  progress: Progress,
): Promise<void> {
  const daysTo = (date: Date) => Math.round((date.getTime() - from.getTime()) / DAY_MS)
  let left = NARROW_LIMIT_MS
  let said = false
  for (;;) {
    const open = failures
      .filter(({ cause, lasting }) => cause === 'date' && lasting)
      .map((failure) => ({ failure, days: daysTo(failure.dates[0]!) - daysTo(failure.passedOn) }))
      .filter(({ days }) => days > 1)
      .toSorted((a, b) => a.days - b.days)
    const [next] = open
    if (!next || left < milliseconds) return
    if (!said) progress.step('looking for the first day it fails')
    said = true
    const middle = daysAfter(from, daysTo(next.failure.passedOn) + Math.floor(next.days / 2))
    const result = await run(middle)
    left -= result.milliseconds
    const failed = failingTests(result)
    // The suite broke in another way, which says nothing about these tests.
    if (failed.has('\n') && !open.some(({ failure }) => failure.file === '')) return
    for (const { failure } of open) {
      if (middle <= failure.passedOn || middle >= failure.dates[0]!) continue
      if (failed.has(keyOf(failure))) failure.dates.unshift(middle)
      else failure.passedOn = middle
    }
  }
}

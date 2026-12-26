import { relative } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { countTests, examine, NARROW_LIMIT_MS } from './check.ts'
import type { Examination, Failure, Progress } from './check.ts'
import { defaultDates, readDates } from './check-dates.ts'
import { findScriptThatReplacesOptions } from './node-options.ts'
import { createSuite, passesWithoutDaylater } from './suite.ts'
import type { Command } from './suite.ts'
import { version } from './version.ts'
import { formatDay, realNow } from './when.ts'

export interface CheckOptions {
  command: Command
  /** The dates that the person asked for, instead of ours. */
  on?: string
  json: boolean
}

type Outcome = 'ok' | 'will-fail' | 'could-not-test'

const EXIT_CODES: Record<Outcome, number> = { ok: 0, 'will-fail': 1, 'could-not-test': 2 }

const note = (message: string) => process.stderr.write(`${message}\n`)

export async function check({ command, on, json }: CheckOptions): Promise<number> {
  const from = new Date(realNow())
  const dates = on === undefined ? defaultDates(from) : readDates(on, from)
  const shown = command.join(' ')

  note(`Running "${shown}" on the real date, then as if it were:`)
  for (const { date, why } of dates) note(`  ${formatDay(date)}  ${why}`)
  note('')

  const line = (day: string, result: string, tests: number, milliseconds: number) => {
    const count = tests === 0 ? '' : `${plural(tests, 'test')}, `
    note(`  ${day.padEnd(14)}  ${result.padEnd(10)}  ${count}${duration(milliseconds)}`)
  }
  const progress: Progress = {
    today(run) {
      line('today', 'passed', countTests(run), run.milliseconds)
      note(
        `\n${plural(dates.length, 'more run')}, about ${duration(dates.length * run.milliseconds)}. ` +
          `If something fails, being sure of it takes about 5 to 8 more, ` +
          `and finding its first day up to ${duration(NARROW_LIMIT_MS)}.\n`,
      )
    },
    checked: (date) =>
      line(
        formatDay(date.date),
        date.result === 'passed' ? 'passed' : date.result.toUpperCase(),
        date.tests,
        date.milliseconds,
      ),
    step: (message) => note(`  (${message})`),
  }

  const examination = await examine(from, dates, createSuite(command), progress)
  let reason = examination.untested
  if (examination.dates.length === 0 && reason === undefined) {
    note('It failed on the real date. Running it once without daylater.')
    reason = (await passesWithoutDaylater(command))
      ? 'the suite fails today with daylater and passes without it. It may fail at random, or daylater may get in its way'
      : 'the suite already fails today, so it can say nothing about the future'
  } else if (reason !== undefined) {
    const script = findScriptThatReplacesOptions(command, process.cwd())
    if (script !== undefined) {
      reason += `. The "${script}" script in package.json replaces NODE_OPTIONS. Write NODE_OPTIONS="$NODE_OPTIONS ..." in it`
    }
  }
  const { failures } = examination
  const outcome: Outcome = failures.some(({ cause }) => cause === 'date')
    ? 'will-fail'
    : reason !== undefined || failures.length > 0
      ? 'could-not-test'
      : 'ok'
  note('')
  console.log(
    json
      ? JSON.stringify(toJson(examination, shown, from, outcome, reason), null, 2)
      : toText(examination, shown, outcome, reason),
  )
  return EXIT_CODES[outcome]
}

function toJson(
  { today, dates, failures, unsure, servers }: Examination,
  command: string,
  from: Date,
  result: Outcome,
  reason: string | undefined,
) {
  return {
    daylater: version,
    command,
    result,
    reason: reason ?? null,
    realDate: from,
    runners: today.runners,
    tests: countTests(today),
    programs: today.programs.map((file) => pathOf({ file })),
    dates,
    failures: failures.map((failure) => ({
      file: pathOf(failure),
      name: failure.name,
      cause: failure.cause,
      firstFailure: failure.dates[0],
      lastPass: failure.passedOn,
      lasting: failure.lasting,
      failedOn: failure.dates,
      error: stripVTControlCharacters(failure.error),
    })),
    unsure: unsure.map((test) => ({ ...test, file: pathOf(test) })),
    servers,
  }
}

function toText(
  { today, dates, failures, unsure, servers }: Examination,
  command: string,
  outcome: Outcome,
  reason: string | undefined,
): string {
  const lines: string[] = []
  const add = (cause: Failure['cause'], title: string) => {
    const list = failures.filter((failure) => failure.cause === cause)
    if (list.length > 0) lines.push(title, '', ...list.flatMap(describeFailure))
  }
  const byDate = failures.filter(({ cause }) => cause === 'date')
  const allNamed = byDate.every(({ file }) => file !== '')
  add('date', allNamed ? `${plural(byDate.length, 'test')} will start failing:` : 'It will fail:')
  add(
    'clocks',
    'Not blamed on the date. These fail as soon as the clock moves, so they probably compare it ' +
      'with a database, a file or a program that keeps the real date:',
  )
  add(
    'server',
    `Not blamed on the date. The error may come from a server that keeps the real one (${servers.join(', ')}):`,
  )
  if (byDate.length > 0) {
    lines.push(`To see it: npx daylater ${toArgument(byDate[0]!.dates[0]!)} ${command}`)
  } else if (outcome === 'ok') {
    const runs = plural(dates.length, 'date')
    lines.push(`ok: nothing failed because of the date, on ${runs}.`)
    if (today.runners.length === 0) {
      const files = today.programs.map((file) => pathOf({ file })).join(', ')
      lines.push(
        '',
        `daylater can't read the results of this test runner. These saw the date: ${files}.`,
        'If your tests run somewhere else, they were not tested.',
      )
    }
  }
  if (unsure.length > 0) {
    lines.push('', 'Failed at random, so not blamed on the date:')
    const names = new Set(unsure.map((test) => `  ${describeTest(test)}`))
    lines.push(...names)
  }
  const tested = dates.filter(({ result }) => result !== 'not tested')
  const fewest = Math.min(...tested.map(({ tests }) => tests))
  if (fewest < countTests(today)) {
    lines.push(
      '',
      `On some date only ${fewest} of the ${countTests(today)} tests ran. The others were not tested on it.`,
    )
  }
  if (servers.length > 0 && byDate.length > 0) {
    lines.push('', `The tests used servers that keep the real date: ${servers.join(', ')}.`)
  }
  if (reason !== undefined) {
    lines.push('', `Could not test: ${reason}.`)
    if (dates.length === 0 && today.output && !today.passed) lines.push('', tail(today.output))
  }
  return lines.join('\n').trim()
}

function describeFailure(failure: Failure): string[] {
  const { cause, dates, lasting, passedOn, error, file } = failure
  const when = lasting
    ? `from ${formatDay(dates[0]!)} (it still passes on ${formatDay(passedOn)})`
    : `on ${dates.map(formatDay).join(', ')}, but not on every later date that was tried`
  const text = file === '' ? tail(error) : firstLines(error)
  return [
    `  ${describeTest(failure)}`,
    ...(cause === 'date' ? [`    ${when}`] : []),
    ...text.split('\n').map((l) => `    ${l}`),
    '',
  ]
}

const pathOf = ({ file }: { file: string }) => file && relative(process.cwd(), file)

const describeTest = (test: { file: string; name: string }) =>
  [pathOf(test), test.name].filter(Boolean).join(' > ') || 'the whole command'

/** The message of an error, without the stack. */
function firstLines(error: string): string {
  const lines = stripVTControlCharacters(error).split('\n')
  const stack = lines.findIndex((line) => /^\s+at /.test(line))
  const message = lines.slice(0, stack === -1 ? undefined : stack).filter((line) => line.trim())
  return message.slice(0, 5).join('\n')
}

const tail = (output: string) =>
  stripVTControlCharacters(output)
    .replace(/\n\s*\n(\s*\n)+/g, '\n\n')
    .trimEnd()
    .split('\n')
    .slice(-25)
    .join('\n')

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

function duration(milliseconds: number): string {
  const seconds = Math.max(1, Math.round(milliseconds / 1000))
  return seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`
}

/** A date that daylater can read, in the local time zone. */
function toArgument(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

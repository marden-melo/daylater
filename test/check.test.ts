import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { examine } from '../src/check.ts'
import type { Progress, RunOn } from '../src/check.ts'
import { daysAfter, defaultDates, readDates } from '../src/check-dates.ts'
import type { TestResult } from '../src/reporters/shared.ts'
import type { Run } from '../src/suite.ts'
import { daylater } from './helpers.ts'

const windows = process.platform === 'win32'

const from = new Date(2026, 11, 23, 15, 30)
const quiet: Progress = { today() {}, checked() {}, step() {} }
const day = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-')

/** A suite whose tests are functions that say if they fail, given the date and the run number. */
type Suite = Record<string, (date: Date, run: number) => boolean | string>

function runner(suite: Suite, more: (date: Date) => Partial<Run> = () => ({})) {
  const runs: string[] = []
  const runOn: RunOn = async (date) => {
    const now = date ?? from
    runs.push(date ? day(now) : 'today')
    const tests = Object.entries(suite).map(([name, fails]): TestResult => {
      const failed = fails(now, runs.length)
      const error = typeof failed === 'string' ? failed : 'broken'
      return { file: 'a.test.js', name, status: failed ? 'failed' : 'passed', error }
    })
    const passed = tests.every(({ status }) => status === 'passed')
    const base = {
      passed,
      timedOut: false,
      milliseconds: 1000,
      tests,
      programs: [],
      servers: [],
      output: '',
    }
    return { ...base, runners: ['vitest'], ...more(now) }
  }
  return { runs, runOn }
}

const DATES = '2027-01-01T15:30,2027-01-31T15:30,2028-02-29T15:30,2029-12-23T15:30'
const run = (runOn: RunOn, dates = DATES) => examine(from, readDates(dates, from), runOn, quiet)
const after = (text: string) => (date: Date) => date >= new Date(text)

describe('the usual dates', () => {
  const list = (date: Date) => defaultDates(date).map(({ date, why }) => `${day(date)} ${why}`)

  test('are the next ones that break date code, in order', () => {
    const dates = list(from).filter((line) => !line.endsWith('the clock changes'))
    assert.deepEqual(dates, [
      '2027-01-01 new year',
      '2027-01-31 the next month is shorter',
      '2028-02-29 leap day',
      '2029-12-23 in 3 years',
    ])
  })

  test('are never today', () => {
    for (const today of [new Date(2027, 0, 1), new Date(2027, 0, 31), new Date(2028, 1, 29)]) {
      for (const { date } of defaultDates(today)) assert.ok(date > today)
    }
    assert.match(list(new Date(2028, 1, 29)).join(), /2032-02-29 leap day/)
  })

  test('keep the time of day', () => {
    for (const { date } of defaultDates(from)) assert.equal(date.getHours(), 15)
  })
})

test('a list of dates is sorted, and has to be in the future', () => {
  const dates = readDates('2028-02-29, +7d', from)
  assert.deepEqual(
    dates.map(({ date }) => day(date)),
    ['2026-12-30', '2028-02-29'],
  )
  assert.throws(() => readDates('+7d,-1d', from), /"-1d" is not in the future/)
  assert.throws(() => readDates('+7d,', from), /is not a date/)
})

describe('examine', () => {
  test('runs once per date when nothing fails', async () => {
    const { runs, runOn } = runner({ fine: () => false })
    const { failures, dates } = await run(runOn)
    assert.deepEqual(runs, ['today', '2027-01-01', '2027-01-31', '2028-02-29', '2029-12-23'])
    assert.deepEqual(failures, [])
    assert.ok(dates.every(({ result }) => result === 'passed'))
  })

  test('says nothing about the future when the suite already fails', async () => {
    const { runs, runOn } = runner({ broken: () => true })
    const { dates, failures } = await run(runOn)
    assert.deepEqual(runs, ['today'])
    assert.deepEqual([dates, failures], [[], []])
  })

  test('finds the first day of each test that stops working', async () => {
    const suite = { a: after('2027-08-05T12:00'), b: after('2028-01-10T00:00'), c: () => false }
    const { runs, runOn } = runner(suite)
    const { failures } = await run(runOn)
    const found = failures.map(({ name, cause, lasting, dates, passedOn }) => [
      name,
      cause,
      lasting,
      day(passedOn),
      day(dates[0]!),
    ])
    assert.deepEqual(found, [
      ['a', 'date', true, '2027-08-04', '2027-08-05'],
      ['b', 'date', true, '2028-01-09', '2028-01-10'],
    ])
    assert.ok(runs.length < 30, `${runs.length} runs`)
  })

  test('does not look for the first day when the suite is slow', async () => {
    const slow = () => ({ milliseconds: 6 * 60_000 })
    const { runs, runOn } = runner({ a: after('2027-08-05T12:00') }, slow)
    const { failures } = await run(runOn)
    assert.equal(day(failures[0]!.dates[0]!), '2028-02-29')
    assert.equal(day(failures[0]!.passedOn), '2027-01-31')
    assert.equal(runs.length, 1 + 4 + 2 + 1)
  })

  test('a failure on one date only is not said to last', async () => {
    const { runOn } = runner({ leap: (date) => date.getMonth() === 1 && date.getDate() === 29 })
    const { failures } = await run(runOn)
    assert.deepEqual(
      failures.map(({ lasting, dates }) => [lasting, dates.map(day)]),
      [[false, ['2028-02-29']]],
    )
  })

  test('a test that fails only once is not blamed on the date', async () => {
    const { runOn } = runner({ random: (_date, run) => run === 3 })
    const { failures, unsure, dates } = await run(runOn)
    assert.deepEqual(failures, [])
    assert.deepEqual(
      unsure.map(({ name }) => name),
      ['random'],
    )
    assert.equal(dates[1]!.result, 'unsure')
  })

  test('a test that then fails on the real date too is not blamed on the date', async () => {
    const { runOn } = runner({ leftover: (_date, run) => run > 2, real: after('2028-01-01') })
    const { failures, untested } = await run(runOn)
    assert.deepEqual(
      failures.map(({ name }) => name),
      ['real'],
    )
    assert.match(untested!, /failed again on the real one/)
  })

  test('a test that fails an hour from now compares two clocks', async () => {
    const suite = { file: (date: Date) => date > from, soon: after('2026-12-25T00:00') }
    const { failures } = await run(runner(suite).runOn)
    assert.deepEqual(
      failures.map(({ name, cause }) => [name, cause]),
      [
        ['file', 'clocks'],
        ['soon', 'date'],
      ],
    )
    assert.equal(day(failures[1]!.dates[0]!), '2026-12-25')
  })

  test('tells the refusal of a real server from a test that is about to break', async () => {
    const tomorrow = daysAfter(from, 1)
    const token = (date: Date) => date >= tomorrow && 'TokenExpiredError: jwt expired'
    const online = runner({ token }, () => ({ servers: ['api.example.com'] }))
    assert.equal((await run(online.runOn)).failures[0]!.cause, 'server')
    assert.equal((await run(runner({ token }).runOn)).failures[0]!.cause, 'date')
  })

  test('a new certificate is refused by the real clock of Node.js, not by the date', async () => {
    const refused = (date: Date) => date > daysAfter(from, 30) && 'certificate is not yet valid'
    assert.equal((await run(runner({ refused }).runOn)).failures[0]!.cause, 'clocks')
  })

  test('two failures on a single date are not enough', async () => {
    const { runOn } = runner({ unlucky: (_date, run) => run === 2 || run === 3 })
    const { failures, unsure } = await run(runOn)
    assert.deepEqual([failures.length, unsure.length], [0, 1])
  })

  test('stops when the date does not reach the tests', async () => {
    const { runs, runOn } = runner({ fine: () => false }, (date) =>
      date > from ? { unproven: 'they ran with the real date' } : {},
    )
    const { untested, dates } = await run(runOn)
    assert.equal(untested, 'they ran with the real date')
    assert.deepEqual(
      dates.map(({ result }) => result),
      ['not tested'],
    )
    assert.equal(runs.length, 2)
  })

  test('a runner that does not run again, as with a cache, is not a pass', async () => {
    const { runOn } = runner({ fine: () => false }, (date) =>
      date > from ? { tests: [], runners: [] } : {},
    )
    assert.match((await run(runOn)).untested!, /vitest did not run again/)
  })

  test('a suite without tests is not a pass', async () => {
    const { untested, dates } = await run(runner({}).runOn)
    assert.deepEqual([untested, dates], ['no test ran', []])
  })

  test('a failure without test names is reported for the whole command', async () => {
    const unnamed = (date: Date) => {
      const passed = date < new Date('2028-01-01')
      return { tests: [], runners: [], passed, output: 'TypeError: boom' }
    }
    const { failures } = await run(runner({}, unnamed).runOn)
    assert.deepEqual(
      failures.map(({ file, name, error }) => [file, name, error]),
      [['', '', 'TypeError: boom']],
    )
    assert.equal(day(failures[0]!.dates[0]!), '2028-01-01')
  })

  test('test names that change on every run fall back to the file', async () => {
    let run = 0
    const runOn: RunOn = async (date) => {
      const failed = date !== undefined && date > new Date('2028-01-01')
      const status = failed ? 'failed' : 'passed'
      const tests: TestResult[] = [{ file: 'a.js', name: `took ${++run} ms`, status }]
      const base = { timedOut: false, milliseconds: 1000, programs: [], servers: [], output: '' }
      return { ...base, passed: !failed, tests, runners: ['jest'] }
    }
    const { failures } = await examine(from, readDates(DATES, from), runOn, quiet)
    assert.deepEqual(
      failures.map(({ file, name }) => [file, name]),
      [['a.js', '']],
    )
  })
})

describe('daylater check', { concurrency: true }, () => {
  const project = (name: string) => fileURLToPath(new URL(`projects/${name}`, import.meta.url))
  const bin = (name: string) => fileURLToPath(new URL(`../node_modules/${name}`, import.meta.url))
  const check = (name: string, ...args: string[]) =>
    daylater(['check', '--json', ...args], { cwd: project(name) })
  const TWO_DAYS = ['--on', '2100-03-01,2100-03-02']
  const slow = { timeout: 120_000 }

  const commands = {
    'node-test': ['node', '--test'],
    vitest: ['node', bin('vitest/vitest.mjs'), 'run'],
    jest: ['node', bin('jest/bin/jest.js')],
  }
  for (const [name, command] of Object.entries(commands)) {
    test(`names the test that will fail, with ${name}`, slow, async () => {
      const { code, stdout, stderr } = await check(name, ...TWO_DAYS, ...command)
      assert.equal(code, 1, stderr + stdout)
      const { result, runners, tests, dates, failures } = JSON.parse(stdout)
      assert.deepEqual([result, runners, tests], ['will-fail', [name.replace('-', ':')], 2])
      assert.deepEqual(
        dates.map(({ result }: { result: string }) => result),
        ['passed', 'failed'],
      )
      assert.equal(failures.length, 1)
      const [{ file, name: testName, cause, lasting, error }] = failures
      // node:test says where test() was called.
      assert.match(file, /^a\.test\.\w+$|^\.\.[\\/]shared\.cjs$/)
      assert.deepEqual([testName, cause, lasting], ['coupon > is accepted', 'date', true])
      assert.match(error, /Coupon expired/)
    })
  }

  test('works next to the reporters of the project', slow, async () => {
    for (const options of [
      ['--test-reporter=dot'],
      ['--test-reporter=dot', '--test-reporter-destination=stdout'],
    ]) {
      const { code, stdout } = await check('node-test', '--on', '+1d', 'node', '--test', ...options)
      assert.equal(code, 0, stdout)
      assert.equal(JSON.parse(stdout).tests, 2)
    }
  })

  test(
    'never says ok when the date did not reach the tests',
    { ...slow, skip: windows },
    async () => {
      const { code, stdout } = await check('replaced', '--on', '+1y', 'npm', 'test')
      const { result, reason } = JSON.parse(stdout)
      assert.deepEqual([code, result], [2, 'could-not-test'])
      assert.match(reason, /The "test" script in package\.json replaces NODE_OPTIONS/)
    },
  )

  test('explains itself to a person', slow, async () => {
    const command = ['node', '--test']
    const { stdout, stderr } = await daylater(['check', ...TWO_DAYS, ...command], {
      cwd: project('node-test'),
    })
    assert.match(stderr, /Running "node --test" on the real date/)
    assert.match(
      stdout,
      /^1 test will start failing:\n\n {2}\S+shared\.cjs > coupon > is accepted\n/,
    )
    assert.match(stdout, /from Tue 2100-03-02 \(it still passes on Mon 2100-03-01\)/)
    assert.match(stdout, /npx daylater 2100-03-02T00:00 node --test/)
  })

  test('a suite that already fails', slow, async () => {
    const { code, stdout } = await check('node-test', 'node', '-e', 'process.exit(1)')
    assert.equal(code, 2)
    assert.match(JSON.parse(stdout).reason, /already fails today/)
  })

  const refused: [args: string[], message: RegExp][] = [
    [[], /Say how to run your tests/],
    [['--on'], /--on needs dates/],
    [['--on', '-1d', 'node'], /is not in the future/],
    [['--nope', 'node'], /There is no option --nope/],
    [['+1y', 'npm', 'test'], /daylater check --on \+1y npm test/],
    [['npm', 'test', '--on', '+1y'], /--on goes before the command/],
    [['npx', 'vitest', '--watch'], /never ends/],
  ]
  for (const [args, message] of refused) {
    test(`refuses: daylater check ${args.join(' ')}`, async () => {
      const { code, stderr } = await daylater(['check', ...args])
      assert.equal(code, 2)
      assert.match(stderr, message)
    })
  }
})

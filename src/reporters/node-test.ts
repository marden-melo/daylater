import type { TestEvent } from 'node:test/reporters'
import { withoutReporter } from '../node-options.ts'
import { messageOf, writeReport } from './shared.ts'
import type { TestResult } from './shared.ts'

type TestError = Error & { failureType?: string; exitCode?: number; signal?: string }

// What the tests start is not part of this suite, and must not get this reporter.
process.env.DAYLATER_IN_RUNNER = '1'
process.env.NODE_OPTIONS = withoutReporter(process.env.NODE_OPTIONS)

const options = `${process.execArgv.join(' ')} ${process.env.NODE_OPTIONS}`
const isolated =
  process.execArgv.includes('--test') && !/--(experimental-)?test-isolation[= ]none/.test(options)

export default async function* report(events: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  const tests: TestResult[] = []
  const names: string[] = []
  const files: string[] = []
  for await (const { type, data } of events) {
    if (type === 'test:start') {
      names.length = data.nesting
      names.push(data.name)
    }
    if (type === 'test:summary' && data.file !== undefined) files.push(data.file)
    if (type !== 'test:pass' && type !== 'test:fail') continue
    const { name, nesting, details, file = '' } = data
    const error = 'error' in details ? (details.error as TestError) : undefined
    // The tests inside it are reported too.
    const isGroup = details.type === 'suite' || error?.failureType === 'subtestsFailed'
    if (isGroup && (!error || error.failureType === 'subtestsFailed')) continue
    // When a file breaks before its first test, the name of the test is the file.
    const isFile = nesting === 0 && error !== undefined && file.endsWith(name)
    // When a hook fails, the tests after it are cancelled. The hook is reported on its own.
    const isSkipped =
      data.skip !== undefined ||
      data.todo !== undefined ||
      error?.failureType === 'cancelledByParent'
    const test: TestResult = {
      file,
      name: isFile ? '' : [...names.slice(0, nesting), name].join(' > '),
      status: isSkipped ? 'skipped' : 'passed',
    }
    if (error && test.status !== 'skipped') {
      test.status = 'failed'
      test.error =
        isFile && error.exitCode !== undefined
          ? `The file stopped with ${error.signal ?? `exit code ${error.exitCode}`}.`
          : messageOf(error.cause ?? error)
    }
    tests.push(test)
  }
  const shifted = Symbol.for('daylater') in globalThis
  writeReport({ runner: 'node:test', tests, ranIn: isolated ? files : shifted })
  yield ''
}

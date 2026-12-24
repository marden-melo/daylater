import { messageOf, writeReport } from './shared.ts'
import type { TestResult } from './shared.ts'

/** The part of Jest's results that this uses. */
interface FileResult {
  testFilePath: string
  testExecError?: unknown
  failureMessage?: string | null
  perfStats?: { start?: number }
  testResults: {
    ancestorTitles: string[]
    title: string
    status: string
    failureMessages?: string[]
    startAt?: number | null
  }[]
}

function readTests(result: FileResult): TestResult[] {
  const { testFilePath: file, testExecError, failureMessage, perfStats, testResults } = result
  const tests = testResults.map((test): TestResult => {
    const { status, failureMessages = [] } = test
    return {
      file,
      name: [...test.ancestorTitles, test.title].join(' > '),
      status: status === 'passed' || status === 'failed' ? status : 'skipped',
      ...(status === 'failed' && { error: failureMessages[0] ?? '' }),
      startedAt: test.startAt ?? perfStats?.start,
    }
  })
  if (testExecError || (failureMessage && testResults.length === 0)) {
    const error = testExecError ? messageOf(testExecError) : failureMessage!
    tests.push({ file, name: '', status: 'failed', error })
  }
  return tests
}

export default class JestReporter {
  onRunComplete(_contexts: unknown, results: { testResults: FileResult[] }): void {
    writeReport({ runner: 'jest', tests: results.testResults.flatMap(readTests) })
  }
}

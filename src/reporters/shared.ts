import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface TestResult {
  file: string
  /** With the names of the suites it is in. Empty when the whole file failed. */
  name: string
  status: 'passed' | 'failed' | 'skipped'
  error?: string
  /** What the clock of the test's worker said when it started, if the runner tells. */
  startedAt?: number
}

export interface Report {
  runner: 'node:test' | 'vitest' | 'jest'
  tests: TestResult[]
  /**
   * node:test only: the files that ran in processes of their own, or whether this process, which
   * ran them all, has the new date. The file of a test can be a helper that many files share.
   */
  ranIn?: string[] | boolean
}

export function writeReport(report: Report): void {
  const folder = process.env.DAYLATER_CHECK
  if (!folder) return
  const file = join(folder, `report-${process.pid}.json`)
  writeFileSync(file, JSON.stringify(report))
}

export function messageOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String(error.message)
  }
  return String(error)
}

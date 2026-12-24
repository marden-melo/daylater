import { messageOf, writeReport } from './shared.ts'
import type { TestResult } from './shared.ts'

/** The part of Vitest's tasks that has been the same since version 1. */
interface Task {
  name: string
  mode: string
  filepath?: string
  projectName?: string
  tasks?: Task[]
  result?: { state?: string; startTime?: number; errors?: unknown[] }
}

function* readTests(task: Task, file: string, parents: string[]): Generator<TestResult> {
  const { state, startTime, errors } = task.result ?? {}
  const names = task.filepath ? parents : [...parents, task.name]
  const children = task.tasks ?? []
  for (const child of children) yield* readTests(child, file, names)
  // A suite also fails when a test in it does. It only has errors of its own if a hook failed.
  if (task.tasks && !errors?.length) return
  const status = state === 'fail' ? 'failed' : state === 'pass' ? 'passed' : 'skipped'
  const test: TestResult = { file, name: names.join(' > '), status }
  if (status === 'failed') test.error = messageOf(errors?.[0])
  if (startTime !== undefined && !task.tasks) test.startedAt = startTime
  yield test
}

export default class VitestReporter {
  /** Vitest 1 and 2. */
  onFinished(files: Task[] = [], errors: unknown[] = []): void {
    const tests = files.flatMap((file) => {
      const project = file.projectName ? [`[${file.projectName}]`] : []
      return [...readTests(file, file.filepath ?? file.name, project)]
    })
    for (const error of errors) {
      tests.push({ file: '', name: 'unhandled error', status: 'failed', error: messageOf(error) })
    }
    writeReport({ runner: 'vitest', tests })
  }

  /** Vitest 3 and newer. */
  onTestRunEnd(modules: readonly { task: Task }[], errors: readonly unknown[]): void {
    this.onFinished(
      modules.map(({ task }) => task),
      [...errors],
    )
  }
}

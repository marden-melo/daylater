import { spawn } from 'node:child_process'
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'

export const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
export const app = fileURLToPath(new URL('app.cjs', import.meta.url))

export function startDaylater(args: string[], options: SpawnOptions = {}): ChildProcess {
  const env: NodeJS.ProcessEnv = { ...process.env, ...options.env }
  // The test runner sets it, and Node.js programs that see it print in another format.
  delete env.NODE_TEST_CONTEXT
  return spawn(process.execPath, [cli, ...args], { ...options, env })
}

export async function finish(child: ChildProcess, input = '') {
  let stdout = ''
  let stderr = ''
  child.stdout!.on('data', (data) => (stdout += data))
  child.stderr!.on('data', (data) => (stderr += data))
  child.stdin!.end(input)
  await once(child, 'close')
  return { code: child.exitCode, signal: child.signalCode, stdout, stderr }
}

export const daylater = (args: string[], options: SpawnOptions = {}, input = '') =>
  finish(startDaylater(args, options), input)

/** Runs a program given as text and returns what it printed. */
export async function evaluate(when: string, code: string, options: SpawnOptions = {}) {
  const { stdout, stderr, code: exitCode } = await daylater([when, 'node', '-e', code], options)
  if (exitCode !== 0) throw new Error(stderr)
  return stdout.trim()
}

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// When Node.js runs the TypeScript files directly, the preload is one of them too.
const extension = import.meta.url.endsWith('.ts') ? 'cts' : 'cjs'
const preload = fileURLToPath(new URL(`./preload.${extension}`, import.meta.url))

/**
 * Adds the preload to the options that are already there. It goes last because some tools
 * keep only the last `--require`.
 */
export function withPreload(existing: string | undefined, file = preload): string {
  // Inside double quotes, Node.js reads a backslash as an escape.
  const value = /[\s"]/.test(file) ? `"${file.replace(/["\\]/g, '\\$&')}"` : file
  const option = `--require ${value}`
  if (!existing?.trim()) return option
  return existing.includes(option) ? existing : `${existing} ${option}`
}

const OUR_REPORTER =
  `--test-reporter=${new URL(`./reporters/node-test${import.meta.url.slice(-3)}`, import.meta.url)} ` +
  '--test-reporter-destination=stderr'

/**
 * With two reporters, node:test needs a destination for each one. A project can bring its own
 * reporter, and nothing says so before the tests start, so these are tried in order.
 */
export const REPORTER_ENDINGS = [
  // It has none: keep the usual one.
  ' --test-reporter=spec --test-reporter-destination=stdout',
  // It has one without a destination.
  ' --test-reporter-destination=stdout',
  // All of them have a destination.
  '',
] as const

/** Adds our reporter for node:test. Other programs ignore these options. */
export const withReporter = (existing = '', ending: string): string =>
  `${OUR_REPORTER} ${existing.trim()}`.trim() + ending

/** Whether the command printed that the ending was the wrong one. */
export const hasWrongReporters = (output: string): boolean =>
  output.includes("'--test-reporter' must match the number of")

export function withoutReporter(options = ''): string {
  if (!options.includes(OUR_REPORTER)) return options
  let rest = options.replace(OUR_REPORTER, '')
  for (const ending of REPORTER_ENDINGS) rest = rest.replace(`${ending} --require`, ' --require')
  return rest.trim()
}

type Command = readonly [string, ...string[]]

/** The package.json script that `command` runs. */
function findScript(
  [program, ...args]: Command,
  cwd: string,
): { name: string; script: string } | undefined {
  if (!/^(npm|pnpm|yarn|bun)(\.cmd)?$/.test(program)) return undefined
  try {
    const file = readFileSync(join(cwd, 'package.json'), 'utf8')
    const { scripts = {} } = JSON.parse(file) as { scripts?: Record<string, string> }
    const name = args.find((arg) => Object.hasOwn(scripts, arg))
    return name === undefined ? undefined : { name, script: scripts[name]! }
  } catch {
    return undefined
  }
}

/**
 * The name of the package.json script that `command` runs, if it replaces NODE_OPTIONS. The app
 * would keep the real date and nothing would say so.
 */
export function findScriptThatReplacesOptions(command: Command, cwd: string): string | undefined {
  const { name, script = '' } = findScript(command, cwd) ?? {}
  const replaces = /\bNODE_OPTIONS=/.test(script) && !/[$%]\{?NODE_OPTIONS\b/.test(script)
  return replaces ? name : undefined
}

/** Whether the command is a test runner that waits for changes, and so never ends. */
export function watches(command: Command, cwd: string): boolean {
  const { script = '' } = findScript(command, cwd) ?? {}
  return /\s--watch(All)?(?!\S)|\bvitest (watch|dev)\b/.test(`${command.join(' ')} ${script}`)
}

/** Follows the scripts of package.json up to the command that they end with, as words. */
export function lastCommand(command: Command, cwd: string): string[] {
  let words: string[] = [...command]
  // A script can call another one, or itself by mistake.
  for (let depth = 0; depth < 5; depth++) {
    const [program = '', ...args] = words
    const script = findScript([program, ...args], cwd)?.script
    if (script === undefined) break
    const last = script.split(/[;|&\n]/).findLast((part) => part.trim()) ?? ''
    words = last.trim().split(/\s+/)
  }
  return words.map((word) => word.replace(/^["']|["']$/g, ''))
}

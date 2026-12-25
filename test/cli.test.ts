import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { cli, daylater, evaluate, finish, startDaylater } from './helpers.ts'

const windows = process.platform === 'win32'

function temporaryFolder(t: TestContext): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'daylater test ')))
  t.after(async () => {
    await Promise.all((running.get(folder) ?? []).map((stop) => stop()))
    rmSync(folder, { recursive: true, force: true })
  })
  return folder
}

/** How to stop the apps of each folder. Windows can't delete the folder of a running app. */
const running = new Map<string, (() => Promise<void>)[]>()

/** Sessions go to a folder of the test, so that apps you are running don't get in the way. */
function isolated(folder: string) {
  return { cwd: folder, env: { TMPDIR: folder, TEMP: folder, TMP: folder } }
}

describe('running a command', () => {
  test('says on stderr which date the app sees', async () => {
    const env = { TZ: 'America/Sao_Paulo' }
    const { stdout, stderr } = await daylater(['2027-02-28T23:59', 'node', '-p', '1'], { env })
    assert.equal(stdout, '1\n')
    assert.match(stderr, /^daylater: the app sees Sun 2027-02-28 23:59:00 GMT-3\. It is really /)
    assert.equal(stderr.trim().split('\n').length, 1)
  })

  test('passes stdin, stdout, arguments and the exit code along', async () => {
    const code = `process.stdin.pipe(process.stdout)
      process.stdin.on('end', () => { console.log(process.argv[1]); process.exitCode = 7 })`
    const result = await daylater(['+1d', '--', 'node', '-e', code, '--', 'a "b" c'], {}, 'hello ')
    assert.equal(result.stdout, 'hello a "b" c\n')
    assert.equal(result.code, 7)
  })

  test('keeps the NODE_OPTIONS of the app', async (t) => {
    const folder = temporaryFolder(t)
    const file = join(folder, 'mine.cjs')
    writeFileSync(file, 'globalThis.mine = "loaded"')
    const NODE_OPTIONS = `--stack-trace-limit=3 --require ${JSON.stringify(file)}`
    const code = 'console.log(mine, Error.stackTraceLimit, new Date().getFullYear())'
    assert.equal(await evaluate('2031-06-15', code, { env: { NODE_OPTIONS } }), 'loaded 3 2031')
  })

  test('works from a folder with spaces in its name', async (t) => {
    const folder = temporaryFolder(t)
    const source = fileURLToPath(new URL('../src', import.meta.url))
    cpSync(source, join(folder, 'src'), { recursive: true })
    writeFileSync(join(folder, 'package.json'), '{"type":"module","version":"0.0.0"}')
    const args = ['2031-06-15', 'node', '-p', 'new Date().getFullYear()']
    const { stdout } = await finish(spawn(process.execPath, [join(folder, 'src/cli.ts'), ...args]))
    assert.equal(stdout, '2031\n')
  })

  test('can run inside another daylater', async () => {
    const inner = ['node', cli, '+1y', 'node', '-p', 'new Date().getFullYear()']
    const { stdout } = await daylater(['2031-06-15', ...inner])
    assert.equal(stdout, '2032\n')
  })

  test('ends with the same signal as the command', { skip: windows }, async () => {
    const child = startDaylater(['+1d', 'node', '-e', 'console.log(1); setInterval(() => {}, 9)'])
    const result = finish(child)
    await once(child.stdout!, 'data')
    child.kill('SIGTERM')
    assert.equal((await result).signal, 'SIGTERM')
  })

  test('lets the command handle a signal', { skip: windows }, async () => {
    const code = `process.on('SIGINT', () => { console.log('bye'); process.exit(3) })
      console.log('ready'); setInterval(() => {}, 1000)`
    const child = startDaylater(['+1d', 'node', '-e', code])
    const result = finish(child)
    await once(child.stdout!, 'data')
    child.kill('SIGINT')
    assert.deepEqual(
      { ...(await result), stderr: '' },
      { code: 3, signal: null, stdout: 'ready\nbye\n', stderr: '' },
    )
  })

  test('warns when nothing could see the date', { skip: windows }, async () => {
    const { code, stderr } = await daylater(['+1d', 'sh', '-c', 'exit 4'])
    assert.equal(code, 4)
    assert.match(stderr, /no Node\.js process was started/)
  })

  test('runs the scripts of package.json', async (t) => {
    const folder = temporaryFolder(t)
    writeFileSync(join(folder, 'package.json'), '{"scripts":{"year":"node year.js"}}')
    writeFileSync(join(folder, 'year.js'), 'console.log(new Date().getFullYear())')
    const args = ['2031-06-15', 'npm', 'run', '--silent', 'year']
    const { stdout } = await daylater(args, { cwd: folder })
    assert.equal(stdout, '2031\n')
  })

  test('warns about a script that replaces NODE_OPTIONS', async (t) => {
    const folder = temporaryFolder(t)
    const scripts = { dev: 'NODE_OPTIONS=--no-warnings node -v' }
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ scripts }))
    const { stderr } = await daylater(['+1d', 'npm', 'run', 'dev'], { cwd: folder })
    assert.match(stderr, /the "dev" script in package\.json replaces NODE_OPTIONS/)
  })

  test('goes on when the temporary folder is cleaned', async (t) => {
    const folder = temporaryFolder(t)
    const code = `const { rmSync } = require('node:fs')
      rmSync(process.env.DAYLATER_SESSION + '.escapes', { recursive: true })
      setTimeout(() => console.log('done'), 1500)`
    const result = await daylater(['+1d', 'node', '-e', code], isolated(folder))
    assert.deepEqual([result.code, result.stdout], [0, 'done\n'], result.stderr)
  })

  test('warns about the programs that keep the real date', { skip: windows }, async (t) => {
    const folder = temporaryFolder(t)
    const options = isolated(folder)
    const scripts = {
      dev: 'npm run inner',
      inner: 'NODE_OPTIONS=--no-warnings node year.js',
      ok: 'node year.js',
    }
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ scripts }))
    writeFileSync(join(folder, 'year.js'), '')
    const nested = await daylater(['+1d', 'npm', 'run', 'dev'], options)
    assert.match(
      nested.stderr,
      /\(npm script inner\) keeps the real date: it replaces NODE_OPTIONS\./,
    )
    const ok = await daylater(['+1d', 'npm', 'run', 'ok'], options)
    assert.doesNotMatch(ok.stderr, /keeps the real date/)

    // It does not wait for the end of the app to tell.
    const code = `const { spawnSync } = require('node:child_process')
      new (require('node:worker_threads').Worker)('', { eval: true, env: {} })
      for (let i = 0; i < 2; i++) spawnSync(process.execPath, ['year.js'], { env: {} })
      setInterval(() => {}, 1000)`
    const child = startDaylater(['+1d', 'node', '-e', code], options)
    let output = ''
    await new Promise<void>((resolve) => {
      child.stderr!.on('data', (data) => {
        output += data
        if (/child process year\.js/.test(output) && /worker thread/.test(output)) resolve()
      })
    })
    child.kill()
    await once(child, 'close')
    assert.equal(output.match(/keeps the real date/g)?.length, 2, output)
    const left = readdirSync(folder, { recursive: true }).map(String)
    assert.deepEqual(
      left.filter((name) => /escapes|started|\d\.json/.test(name)),
      [],
    )
  })
})

describe('refuses', () => {
  const cases: [args: string[], message: RegExp, code?: number][] = [
    [['pnpm', 'dev'], /"pnpm" is not a date\. It goes first: daylater \+31d pnpm dev/],
    [['+1d'], /Say which command to run/],
    [['--', 'node'], /Say which date to use/],
    [['+1d', '--nope', 'node'], /There is no option --nope/],
    [['+1d', '--pid', '1', 'node'], /--pid only works with daylater jump/],
    [['jump', '+1d', 'node'], /only takes a date/],
    [['jump', '--pid', 'x', '+1d'], /--pid needs a process id/],
    [['+1d', 'there-is-no-such-command'], /There is no command "there-is-no-such-command"/, 127],
  ]
  for (const [args, message, code = 2] of cases) {
    test(`daylater ${args.join(' ')}`, async () => {
      const result = await daylater(args)
      assert.match(result.stderr, message)
      assert.doesNotMatch(result.stderr, /^ +at /m)
      assert.equal(result.code, code)
      assert.equal(result.stdout, '')
    })
  }

  test('production, unless it is allowed', async () => {
    const env = { NODE_ENV: 'production' }
    const command = ['node', '-p', '1']
    const refused = await daylater(['+1d', ...command], { env })
    assert.equal(refused.code, 2)
    assert.equal(refused.stdout, '')
    assert.match(refused.stderr, /NODE_ENV is production.*--allow-production/)
    for (const args of [
      ['--allow-production', '+1d'],
      ['+1d', '--allow-production'],
    ]) {
      assert.equal((await daylater([...args, ...command], { env })).stdout, '1\n')
    }
  })
})

describe('jump', () => {
  /** An app that answers each line it reads with its date. */
  const APP = `const { createInterface } = require('node:readline')
    const { Worker } = require('node:worker_threads')
    const worker = new Worker(
      "require('node:worker_threads').parentPort.on('message', function () { this.postMessage(new Date().toISOString().slice(0, 10)) })",
      { eval: true },
    )
    createInterface({ input: process.stdin })
      .on('line', () => {
        worker.once('message', (date) => console.log(new Date().toISOString().slice(0, 10), date))
        worker.postMessage(0)
      })
      .on('close', () => process.exit())
    console.log('ready')`

  async function startApp(folder: string) {
    const options = isolated(folder)
    options.env = { ...options.env, TZ: 'UTC' } as typeof options.env
    const child = startDaylater(['2027-01-31T12:00', 'node', '-e', APP], options)
    const ended = once(child, 'exit')
    // Killing daylater on Windows would leave the app behind. It ends when its stdin does.
    const stop = async () => {
      child.stdin!.end()
      await ended
    }
    running.set(folder, [...(running.get(folder) ?? []), stop])
    child.stdout!.setEncoding('utf8')
    await once(child.stdout!, 'data')
    return {
      child,
      async ask(): Promise<string> {
        // Processes look for a new date every 100 ms.
        await new Promise((resolve) => setTimeout(resolve, 150))
        child.stdin!.write('\n')
        const [answer] = (await once(child.stdout!, 'data')) as [string]
        return answer.trim()
      },
    }
  }

  test('changes the date of every thread while the app runs', async (t) => {
    const folder = temporaryFolder(t)
    const options = isolated(folder)
    const { child, ask } = await startApp(folder)
    assert.equal(await ask(), '2027-01-31 2027-01-31')

    const env = { ...options.env, TZ: 'UTC' }
    const result = await daylater(['jump', '+1mo'], { ...options, env })
    assert.match(result.stderr, /now sees Sun 2027-02-28 12:00/)
    assert.equal(await ask(), '2027-02-28 2027-02-28')

    await daylater(['jump', '-1y'], { ...options, env })
    assert.equal(await ask(), '2026-02-28 2026-02-28')

    await daylater(['jump', 'now'], { ...options, env })
    const today = new Date().toISOString().slice(0, 10)
    assert.equal(await ask(), `${today} ${today}`)

    child.stdin!.end()
    await once(child, 'exit')
    const after = await daylater(['jump', '+1d'], { ...options, env })
    assert.equal(after.code, 2)
    assert.match(after.stderr, /No app is running under daylater/)
  })

  test('asks which app when there are many', async (t) => {
    const folder = temporaryFolder(t)
    const options = isolated(folder)
    const [first, second] = await Promise.all([startApp(folder), startApp(folder)])
    const unclear = await daylater(['jump', '+1d'], options)
    assert.equal(unclear.code, 2)
    assert.match(unclear.stderr, new RegExp(`--pid ${first.child.pid} `))
    assert.match(unclear.stderr, new RegExp(`--pid ${second.child.pid} `))

    const chosen = await daylater(['jump', '+1d', '--pid', String(second.child.pid)], options)
    assert.equal(chosen.code, 0)
    assert.equal(await first.ask(), '2027-01-31 2027-01-31')
    assert.equal(await second.ask(), '2027-02-01 2027-02-01')
  })
})

test('--help and --version', async () => {
  const help = await daylater(['--help'])
  assert.equal(help.code, 0)
  assert.match(help.stdout, /daylater <when> <command>/)
  assert.match((await daylater(['-v'])).stdout, /^\d+\.\d+\.\d+\n$/)
})

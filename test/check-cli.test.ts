import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { daylater, finish, startDaylater } from './helpers.ts'

const windows = process.platform === 'win32'

describe('daylater check', { concurrency: true }, () => {
  const project = (name: string) => fileURLToPath(new URL(`projects/${name}`, import.meta.url))
  const bin = (name: string) => fileURLToPath(new URL(`../node_modules/${name}`, import.meta.url))
  const check = (name: string, ...args: string[]) =>
    daylater(['check', '--json', ...args], { cwd: project(name) })
  const TWO_DAYS = ['--on', '2100-03-01,2100-03-02']

  const commands = {
    'node-test': ['node', '--test'],
    vitest: ['node', bin('vitest/vitest.mjs'), 'run'],
    jest: ['node', bin('jest/bin/jest.js')],
  }
  for (const [name, command] of Object.entries(commands)) {
    test(`names the test that will fail, with ${name}`, async () => {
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

  test('works next to the reporters of the project', async () => {
    for (const options of [
      ['--test-reporter=dot'],
      ['--test-reporter=dot', '--test-reporter-destination=stdout'],
    ]) {
      const { code, stdout } = await check('node-test', '--on', '+1d', 'node', '--test', ...options)
      assert.equal(code, 0, stdout)
      assert.equal(JSON.parse(stdout).tests, 2)
    }
  })

  test('never says ok when the date did not reach the tests', { skip: windows }, async () => {
    const { code, stdout } = await check('replaced', '--on', '+1y', 'npm', 'test')
    const { result, reason } = JSON.parse(stdout)
    assert.deepEqual([code, result], [2, 'could-not-test'])
    assert.match(reason, /The "test" script in package\.json replaces NODE_OPTIONS/)
  })

  test('does not take a build for the tests', { skip: windows }, async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'daylater test '))
    t.after(() => rmSync(cwd, { recursive: true }))
    const write = (name: string, text: string) => writeFileSync(join(cwd, name), text)
    write('build.mjs', '')
    write('verify.mjs', '')
    write('a.test.mjs', "import 'node:test'")
    const run = async (scripts: Record<string, string>) => {
      write('package.json', JSON.stringify({ scripts }))
      const command = ['check', '--json', '--on', '+1y', 'npm', 'test']
      const { code, stdout } = await daylater(command, { cwd })
      return { code, reason: JSON.parse(stdout).reason as string | null }
    }
    const replaced = await run({
      test: 'node build.mjs && NODE_OPTIONS=--no-warnings node --test',
    })
    assert.equal(replaced.code, 2)
    assert.match(replaced.reason!, /Only these files did: build\.mjs\. The "test" script/)
    // Any program that is not Node.js, as Bun would be.
    const other = await run({ test: 'node build.mjs && true' })
    assert.equal(other.code, 2)
    assert.match(other.reason!, /no test runner .* Only these files did: build\.mjs$/)

    const ok = { code: 0, reason: null }
    assert.deepEqual(await run({ test: 'node build.mjs && node verify.mjs' }), ok)
    const verify = 'node "./verify.mjs"'
    assert.deepEqual(await run({ test: 'node build.mjs && npm run verify', verify }), ok)
    assert.deepEqual(await run({ test: 'node a.test.mjs && true' }), ok)
  })

  test('sees the tests that a script starts without the date', { skip: windows }, async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'daylater test '))
    t.after(() => rmSync(cwd, { recursive: true }))
    writeFileSync(join(cwd, 'suite.test.mjs'), '')
    const run = async (code: string) => {
      writeFileSync(join(cwd, 'run.mjs'), `import { execSync } from 'node:child_process'\n${code}`)
      const command = ['check', '--json', '--on', '+1y', 'node', 'run.mjs']
      const { code: exit, stdout } = await daylater(command, { cwd })
      return [exit, JSON.parse(stdout).reason]
    }
    assert.deepEqual(
      await run(`execSync('node suite.test.mjs', { env: { PATH: process.env.PATH } })`),
      [
        2,
        'a script of the project started Node.js without the new date: (child process suite.test.mjs)',
      ],
    )
    assert.deepEqual(await run(`execSync('node suite.test.mjs && node -v')`), [0, null])
  })

  test('never says ok when only a part of the suite had the date', { skip: windows }, async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'daylater test '))
    t.after(() => rmSync(cwd, { recursive: true }))
    const write = (name: string, text: string) => writeFileSync(join(cwd, name), text)
    write('a.test.mjs', "import { test } from 'node:test'\ntest('fine', () => {})")
    const expires = "if (Date.now() > Date.parse('2090-01-01')) throw new Error('expired')"
    write('b.test.mjs', `import { test } from 'node:test'\ntest('coupon', () => { ${expires} })`)
    write(
      'run.mjs',
      `import { execSync } from 'node:child_process'
      execSync('node --test a.test.mjs')
      execSync('node --test b.test.mjs', { env: { PATH: process.env.PATH } })`,
    )
    const scripts = {
      both: 'node --test a.test.mjs && NODE_OPTIONS=--no-warnings node --test b.test.mjs',
      nested: 'npm run unit && npm run int',
      unit: 'node --test a.test.mjs',
      int: 'NODE_OPTIONS=--no-warnings node --test b.test.mjs',
      other: 'node --test b.test.mjs && NODE_OPTIONS=--no-warnings node --test a.test.mjs',
    }
    write('package.json', JSON.stringify({ scripts }))
    const run = async (...command: string[]) => {
      const args = ['check', '--json', '--on', '2100-03-01', ...command]
      const { code, stdout } = await daylater(args, { cwd })
      return { code, ...(JSON.parse(stdout) as { result: string; reason: string | null }) }
    }
    const lost = 'a script of the project started Node.js without the new date: '
    const both = await run('npm', 'run', 'both')
    assert.deepEqual([both.code, both.result], [2, 'could-not-test'])
    assert.ok(both.reason!.startsWith(`${lost}(npm script both). The "both" script`), both.reason!)
    const nested = await run('npm', 'run', 'nested')
    assert.deepEqual([nested.code, nested.reason], [2, `${lost}(npm script int)`])
    const script = await run('node', 'run.mjs')
    assert.deepEqual([script.code, script.reason], [2, `${lost}(child process b.test.mjs)`])
    // What had the date is still tested.
    const other = await run('npm', 'run', 'other')
    assert.deepEqual([other.code, other.result], [1, 'will-fail'])
    assert.ok(other.reason!.startsWith(lost), other.reason!)
  })

  /** Waits for a process that was just told to end. The timeout of the test is the limit. */
  const hasEnded = async (file: string) => {
    const pid = Number(readFileSync(file, 'utf8'))
    for (;;) {
      try {
        process.kill(pid, 0)
      } catch {
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
  // Prints the id of a process that it leaves behind, and waits if it is told to.
  const LEAVE = `const { spawn } = require('node:child_process')
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    child.unref()
    require('node:fs').writeFileSync(process.argv[1], String(child.pid))
    if (process.argv[2]) setInterval(() => {}, 1000)`

  test('ends what the suite leaves running', { skip: windows }, async (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'daylater test '))
    t.after(() => rmSync(folder, { recursive: true }))
    const file = join(folder, 'pid')
    await check('node-test', '--on', '+1d', 'node', '-e', LEAVE, file)
    await hasEnded(file)
  })

  test('stops everything when it is told to', { skip: windows }, async (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'daylater test '))
    t.after(() => rmSync(folder, { recursive: true }))
    const file = join(folder, 'pid')
    const args = ['check', 'node', '-e', LEAVE, file, 'wait']
    const child = startDaylater(args, { env: { TMPDIR: folder } })
    const result = finish(child)
    while (!existsSync(file) || readFileSync(file, 'utf8') === '') {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    child.kill('SIGINT')
    assert.equal((await result).signal, 'SIGINT')
    await hasEnded(file)
    assert.deepEqual(readdirSync(folder), ['pid'])
  })

  test('explains itself to a person', async () => {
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

  test('does not say that the days it did not try pass', async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'daylater test '))
    t.after(() => rmSync(cwd, { recursive: true }))
    // Only in 2100, or the test of today would fail every Monday.
    const code =
      "require('node:test')('monday', () => { const d = new Date(); if (d.getFullYear() === 2100 && d.getDay() === 1) throw 1 })"
    writeFileSync(join(cwd, 'a.test.cjs'), code)
    const dates = ['--on', '2100-03-01,2100-03-02']
    const { stdout } = await daylater(['check', ...dates, 'node', '--test'], { cwd })
    assert.match(stdout, /\n {4}on Mon 2100-03-01, but not on every later date that was tried\n/)
  })

  test('knows when only the workers kept the real date', async () => {
    const { code, stdout } = await check('lost-workers', '--on', '+1y', ...commands.vitest)
    const { result, reason, dates } = JSON.parse(stdout)
    assert.deepEqual([code, result], [2, 'could-not-test'])
    assert.match(reason, /these tests ran with the real date: .*a\.test\.mjs/)
    assert.equal(dates[0].result, 'not tested')
  })

  test('a suite that already fails', async () => {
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
    [['there-is-no-such-command'], /There is no command/],
  ]
  for (const [args, message] of refused) {
    test(`refuses: daylater check ${args.join(' ')}`, async () => {
      const { code, stderr } = await daylater(['check', ...args])
      assert.equal(code, 2)
      assert.match(stderr, message)
    })
  }
})

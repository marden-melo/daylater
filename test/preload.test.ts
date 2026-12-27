import assert from 'node:assert/strict'
import { test } from 'node:test'
import { app, daylater, evaluate } from './helpers.ts'

test('every way of asking for the date gives the new one, everywhere', async () => {
  const { stdout, stderr } = await daylater(['2031-06-15T12:00', 'node', app])
  const years = JSON.parse(stdout || assert.fail(stderr)) as Record<string, Record<string, number>>
  const places = ['main', 'vm context', 'vm context from ESM', 'worker', 'child', 'fork']
  assert.deepEqual(
    Object.keys(years).toSorted(),
    [...places, 'worker with its own execArgv'].toSorted(),
  )
  for (const [place, answers] of Object.entries(years)) {
    assert.ok(Object.keys(answers).length >= 8)
    for (const [question, year] of Object.entries(answers)) {
      assert.equal(year, 2031, `${question} in ${place}`)
    }
  }
})

test('performance.timeOrigin goes with the date', async () => {
  const code = `const { performance: imported } = require('node:perf_hooks')
    const origins = [performance.timeOrigin, imported.timeOrigin, performance.toJSON().timeOrigin]
    const { get } = Object.getOwnPropertyDescriptor(Performance.prototype, 'timeOrigin')
    const isNear = (origin) => Math.abs(origin + performance.now() - Date.now()) < 1000
    console.log(JSON.stringify([origins.every(isNear), get.name, new Date().getFullYear()]))`
  assert.equal(await evaluate('2031-06-15', code), '[true,"get timeOrigin",2031]')
  const inWorker = `const { Worker } = require('node:worker_threads')
    new Worker(${JSON.stringify(code)}, { eval: true })`
  assert.equal(await evaluate('2031-06-15', inWorker), '[true,"get timeOrigin",2031]')
})

test('dates that are given explicitly do not move', async () => {
  const output = await evaluate(
    '+10y',
    `const formatter = new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'UTC' })
    console.log(JSON.stringify([
      new Date(0).toISOString(),
      new Date(2020, 0, 2).getFullYear(),
      new Date('2020-05-05').getUTCFullYear(),
      String(new Date(undefined)),
      Date.UTC(2020, 0),
      Date.parse('2020-01-01T00:00Z'),
      formatter.format(0),
      formatter.format(null),
      formatter.formatToParts(new Date(0))[0].value,
    ]))`,
  )
  const start2020 = Date.UTC(2020, 0)
  assert.deepEqual(JSON.parse(output), [
    '1970-01-01T00:00:00.000Z',
    2020,
    2020,
    'Invalid Date',
    start2020,
    start2020,
    '1970',
    '1970',
    '1970',
  ])
})

test('Date still looks like the original one', async () => {
  const output = await evaluate(
    '+1d',
    `const { statSync } = require('node:fs')
    const formatter = new Intl.DateTimeFormat()
    class Mine extends Date {}
    console.log(JSON.stringify({
      name: Date.name,
      length: Date.length,
      now: Date.now.name,
      native: /native code/.test(Function.prototype.toString.call(Date)),
      instance: new Date() instanceof Date,
      fromNode: statSync('.').mtime instanceof Date,
      constructor: new Date().constructor === Date,
      subclass: new Mine() instanceof Mine,
      tag: Object.prototype.toString.call(new Date()),
      clone: structuredClone(new Date()) instanceof Date,
      sameFormat: formatter.format === formatter.format,
      formatsList: [new Date(0), new Date(1)].map(formatter.format).length,
    }))`,
  )
  assert.deepEqual(JSON.parse(output), {
    name: 'Date',
    length: 7,
    now: 'now',
    native: true,
    instance: true,
    fromNode: true,
    constructor: true,
    subclass: true,
    tag: '[object Date]',
    clone: true,
    sameFormat: true,
    formatsList: 2,
  })
})

test('a Date that the app gives to a vm context stays as it is', async () => {
  const output = await evaluate(
    '+10y',
    `const vm = require('node:vm')
    class FakeDate extends Date { static now() { return 0 } }
    const context = vm.createContext({ Date: FakeDate })
    const ask = 'Date.now() + " " + new Intl.DateTimeFormat("en", { year: "numeric" }).format()'
    console.log(FakeDate.now(), FakeDate.prototype.constructor === FakeDate, vm.runInContext(ask, context))`,
  )
  assert.equal(output, `0 true 0 ${new Date().getFullYear() + 10}`)
})

test('time keeps flowing, and timers and performance.now are real', async () => {
  const output = await evaluate(
    '+100d',
    `const date = Date.now()
    const start = performance.now()
    setTimeout(() => {
      console.log(JSON.stringify([Date.now() - date, performance.now() - start]))
    }, 300)`,
  )
  const [byDate, byClock] = JSON.parse(output) as [number, number]
  assert.ok(byClock >= 295 && byClock < 5000, `the timer took ${byClock} ms`)
  assert.ok(Math.abs(byDate - byClock) < 1000, `${byDate} and ${byClock}`)
})

test('a process started with a clean environment keeps the real date', async () => {
  const output = await evaluate(
    '+10y',
    `const { execFileSync } = require('node:child_process')
    const code = 'console.log(new Date().getFullYear())'
    process.stdout.write(execFileSync(process.execPath, ['-e', code], { env: {} }))`,
  )
  assert.equal(Number(output), new Date().getFullYear())
})

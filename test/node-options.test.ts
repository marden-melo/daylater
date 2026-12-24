import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  findScriptThatReplacesOptions,
  REPORTER_ENDINGS,
  watches,
  withoutReporter,
  withPreload,
  withReporter,
} from '../src/node-options.ts'

test('keeps the options that are already there', () => {
  assert.equal(withPreload(undefined, '/a/p.cjs'), '--require /a/p.cjs')
  assert.equal(withPreload('  ', '/a/p.cjs'), '--require /a/p.cjs')
  assert.equal(withPreload('--inspect', '/a/p.cjs'), '--inspect --require /a/p.cjs')
})

test('adds itself only once', () => {
  const once = withPreload('--inspect', '/a/p.cjs')
  assert.equal(withPreload(once, '/a/p.cjs'), once)
})

test('quotes paths with spaces and escapes backslashes inside the quotes', () => {
  assert.equal(withPreload('', '/my app/p.cjs'), '--require "/my app/p.cjs"')
  assert.equal(withPreload('', 'C:\\My App\\p.cjs'), '--require "C:\\\\My App\\\\p.cjs"')
  assert.equal(withPreload('', 'C:\\app\\p.cjs'), '--require C:\\app\\p.cjs')
})

test('finds a script that replaces NODE_OPTIONS', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'daylater test '))
  t.after(() => rmSync(folder, { recursive: true }))
  const scripts = {
    dev: 'NODE_OPTIONS=--inspect next dev',
    cross: 'cross-env NODE_OPTIONS="--max-old-space-size=4096" next dev',
    good: 'NODE_OPTIONS="$NODE_OPTIONS --inspect" next dev',
    plain: 'next dev',
  }
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ scripts }))
  const find = (...command: [string, ...string[]]) => findScriptThatReplacesOptions(command, folder)
  assert.equal(find('pnpm', 'dev'), 'dev')
  assert.equal(find('npm', 'run', 'cross'), 'cross')
  assert.equal(find('pnpm', 'good'), undefined)
  assert.equal(find('pnpm', 'plain'), undefined)
  assert.equal(find('node', 'dev'), undefined)
  assert.equal(findScriptThatReplacesOptions(['pnpm', 'dev'], join(folder, 'missing')), undefined)
})

test('finds commands that wait for changes', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'daylater test '))
  t.after(() => rmSync(folder, { recursive: true }))
  const scripts = { watch: 'jest --watchAll', once: 'vitest --watch=false', test: 'jest' }
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ scripts }))
  assert.equal(watches(['npm', 'run', 'watch'], folder), true)
  assert.equal(watches(['npx', 'jest', '--watch'], folder), true)
  assert.equal(watches(['npx', 'vitest', 'watch'], folder), true)
  assert.equal(watches(['npm', 'run', 'once'], folder), false)
  assert.equal(watches(['npm', 'test'], folder), false)
})

test('the reporter goes away without a trace', () => {
  for (const ending of REPORTER_ENDINGS) {
    for (const own of ['', '--inspect']) {
      const options = withPreload(withReporter(own, ending))
      assert.match(options, /^--test-reporter=file:/)
      assert.equal(withoutReporter(options), withPreload(own))
    }
  }
})

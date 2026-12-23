import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { formatDate, parseWhen, UsageError } from '../src/when.ts'

const originalZone = process.env.TZ
function inZone(zone: string): void {
  process.env.TZ = zone
}
afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ
  else process.env.TZ = originalZone
})

/** Reads `from` and the result in the zone of the test. */
function when(text: string, from = '2026-12-23T10:30:15.250'): string {
  const { date } = parseWhen(text, new Date(from))
  const pad = (value: number, size = 2) => String(value).padStart(size, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `.${pad(date.getMilliseconds(), 3)}`
  )
}

describe('amounts', () => {
  test('move the date and keep the time of day', () => {
    inZone('America/Sao_Paulo')
    assert.equal(when('+31d'), '2027-01-23T10:30:15.250')
    assert.equal(when('-2w'), '2026-12-09T10:30:15.250')
    assert.equal(when('+12h'), '2026-12-23T22:30:15.250')
    assert.equal(when('+90min'), '2026-12-23T12:00:15.250')
    assert.equal(when('+10s'), '2026-12-23T10:30:25.250')
    assert.equal(when('+0d'), '2026-12-23T10:30:15.250')
  })

  test('can be combined and written in full', () => {
    inZone('UTC')
    assert.equal(when('+1y2mo3d4h'), '2028-02-26T14:30:15.250')
    assert.equal(when('+1 month'), '2027-01-23T10:30:15.250')
    assert.equal(when('-1Day'), '2026-12-22T10:30:15.250')
  })

  test('stay in the month when it is shorter', () => {
    inZone('UTC')
    assert.equal(when('+1mo', '2027-01-31T12:00'), '2027-02-28T12:00:00.000')
    assert.equal(when('+1mo', '2028-01-31T12:00'), '2028-02-29T12:00:00.000')
    assert.equal(when('-1mo', '2027-03-31T12:00'), '2027-02-28T12:00:00.000')
    assert.equal(when('+1y', '2028-02-29T12:00'), '2029-02-28T12:00:00.000')
    assert.equal(when('+4y', '2028-02-29T12:00'), '2032-02-29T12:00:00.000')
    assert.equal(when('+1mo1d', '2027-01-31T12:00'), '2027-03-01T12:00:00.000')
    assert.equal(when('+1mo', '2026-12-31T12:00'), '2027-01-31T12:00:00.000')
  })

  test('count days by the calendar and hours by the clock when it changes', () => {
    inZone('America/New_York')
    // On March 14, 2027 the clock goes from 02:00 to 03:00.
    assert.equal(when('+1d', '2027-03-13T12:00'), '2027-03-14T12:00:00.000')
    assert.equal(when('+24h', '2027-03-13T12:00'), '2027-03-14T13:00:00.000')
    // On November 7, 2027 it goes back from 02:00 to 01:00.
    assert.equal(when('+1d', '2027-11-06T12:00'), '2027-11-07T12:00:00.000')
    assert.equal(when('+24h', '2027-11-06T12:00'), '2027-11-07T11:00:00.000')
  })

  test('explain what is wrong', () => {
    const cases = {
      '+31': /needs a unit after 31, such as 31d/,
      '+1m': /minutes or months. Write 1min or 1mo/,
      '+3 fortnights': /"fortnights" is not a unit/,
      '+': /has no amount/,
      '+d': /not an amount of time/,
      '+1.5d': /needs a unit|not an amount/,
      '+999999999y': /too far away/,
    }
    for (const [text, message] of Object.entries(cases)) {
      assert.throws(() => when(text), { constructor: UsageError, message }, text)
    }
  })
})

describe('dates', () => {
  test('are read in the local time zone', () => {
    inZone('America/Sao_Paulo')
    assert.equal(when('2027-02-28'), '2027-02-28T00:00:00.000')
    assert.equal(when('2027-02-28T23:59'), '2027-02-28T23:59:00.000')
    assert.equal(when('2027-02-28 23:59:58.5'), '2027-02-28T23:59:58.500')
    assert.equal(when('2028-02-29'), '2028-02-29T00:00:00.000')
    assert.equal(when('23:59'), '2026-12-23T23:59:00.000')
    assert.equal(when('9:05:07'), '2026-12-23T09:05:07.000')
    assert.equal(when('now'), '2026-12-23T10:30:15.250')
  })

  test('can have a zone of their own', () => {
    inZone('America/Sao_Paulo')
    const iso = (text: string) => parseWhen(text, new Date()).date.toISOString()
    assert.equal(iso('2027-02-28T23:59Z'), '2027-02-28T23:59:00.000Z')
    assert.equal(iso('2027-02-28T23:59-03:00'), '2027-03-01T02:59:00.000Z')
    assert.equal(iso('2027-02-28T23:59:01+0530'), '2027-02-28T18:29:01.000Z')
  })

  test('say when the time does not exist because the clock changes', () => {
    inZone('America/New_York')
    const { note } = parseWhen('2027-03-14T02:30', new Date())
    assert.equal(when('2027-03-14T02:30'), '2027-03-14T03:30:00.000')
    assert.match(note!, /02:30 does not exist on that day/)
    assert.equal(parseWhen('2027-03-14T03:30', new Date()).note, undefined)
  })

  test('explain what is wrong', () => {
    const cases = {
      '2027-02-29': /February 2027 has 28 days/,
      '2100-02-29': /February 2100 has 28 days/,
      '2027-04-31': /April 2027 has 30 days/,
      '2027-13-01': /has month 13/,
      '2027-01-00': /does not exist/,
      '2027-02-28T24:00': /time that does not exist/,
      '2027-02-28T10:00+99:00': /time zone that does not exist/,
      '28/02/2027': /year first: 2027-02-28/,
      tomorrow: /not a date/,
      '': /not a date/,
    }
    for (const [text, message] of Object.entries(cases)) {
      assert.throws(() => when(text), { constructor: UsageError, message }, text)
    }
  })
})

test('the date is printed with its weekday and zone', () => {
  inZone('America/Sao_Paulo')
  assert.equal(formatDate(new Date(2027, 1, 28, 9, 5)), 'Sun 2027-02-28 09:05:00 GMT-3')
})

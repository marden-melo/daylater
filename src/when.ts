/** What the person typed can't be used. The message says how to fix it. */
export class UsageError extends Error {}

export interface When {
  date: Date
  /** Something about the date that the person may not expect. */
  note?: string
}

const EXAMPLES =
  'Use an amount such as +31d or +1mo, or a date such as 2027-02-28 or 2027-02-28T23:59.'

const UNITS = {
  year: ['y', 'yr', 'year', 'years'],
  month: ['mo', 'mon', 'month', 'months'],
  week: ['w', 'week', 'weeks'],
  day: ['d', 'day', 'days'],
  hour: ['h', 'hr', 'hour', 'hours'],
  minute: ['min', 'mins', 'minute', 'minutes'],
  second: ['s', 'sec', 'second', 'seconds'],
}
type Unit = keyof typeof UNITS

/** Finds the date that `text` means when the current date is `from`. */
export function parseWhen(text: string, from: Date): When {
  const input = text.trim()
  const when = /^[+-]/.test(input) ? parseAmount(input, from) : parseDate(input, from)
  if (Number.isNaN(when.date.getTime())) {
    throw new UsageError(`"${input}" is too far away for JavaScript dates.`)
  }
  return when
}

function parseAmount(input: string, from: Date): When {
  const amounts: Partial<Record<Unit, number>> = {}
  let rest = input.slice(1).replaceAll(' ', '').toLowerCase()
  if (rest === '') throw new UsageError(`"${input}" has no amount. ${EXAMPLES}`)
  while (rest !== '') {
    const [part, digits, letters] = /^(\d+)([a-z]*)/.exec(rest) ?? []
    if (!part) throw new UsageError(`"${input}" is not an amount of time. ${EXAMPLES}`)
    if (letters === '') {
      throw new UsageError(`"${input}" needs a unit after ${digits}, such as ${digits}d.`)
    }
    if (letters === 'm') {
      throw new UsageError(
        `"${input}" could be minutes or months. Write ${digits}min or ${digits}mo.`,
      )
    }
    const unit = (Object.keys(UNITS) as Unit[]).find((name) => UNITS[name].includes(letters!))
    if (!unit) {
      throw new UsageError(`"${letters}" is not a unit. Use s, min, h, d, w, mo or y.`)
    }
    amounts[unit] = (amounts[unit] ?? 0) + Number(digits)
    rest = rest.slice(part.length)
  }

  const sign = input.startsWith('-') ? -1 : 1
  const amount = (unit: Unit) => sign * (amounts[unit] ?? 0)

  let result: When = { date: from }
  const months = amount('year') * 12 + amount('month')
  const days = amount('week') * 7 + amount('day')
  if (months !== 0 || days !== 0) {
    // January 31 plus a month is the last day of February, not March 3.
    const month = from.getMonth() + months
    const day = Math.min(from.getDate(), lastDayOf(from.getFullYear(), month))
    result = localDate(from, [from.getFullYear(), month, day + days])
  }
  // Hours are exact: a day with a clock change has 23 or 25 of them.
  const seconds = amount('hour') * 3600 + amount('minute') * 60 + amount('second')
  return { ...result, date: new Date(result.date.getTime() + seconds * 1000) }
}

const DATE =
  /^(\d{4})-(\d\d)-(\d\d)(?:[t ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,3}))?)?(z|[+-]\d\d:?\d\d)?)?$/i
const TIME = /^(\d\d?):(\d\d)(?::(\d\d))?$/

function parseDate(input: string, from: Date): When {
  if (input.toLowerCase() === 'now') return { date: from }

  const time = TIME.exec(input)
  if (time) {
    const [hour, minute, second = 0] = time.slice(1).map((part) => Number(part ?? 0))
    const clock = checkTime(input, hour!, minute!, second)
    return localDate(from, [from.getFullYear(), from.getMonth(), from.getDate()], clock)
  }

  const match = DATE.exec(input)
  if (!match) {
    if (/^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/.test(input)) {
      throw new UsageError(`"${input}" can be read in two ways. Write the year first: 2027-02-28.`)
    }
    throw new UsageError(`"${input}" is not a date. ${EXAMPLES}`)
  }
  const [year, month, day, hour, minute, second] = match
    .slice(1, 7)
    .map((part) => Number(part ?? 0))
  const milliseconds = Number((match[7] ?? '').padEnd(3, '0'))
  if (month! < 1 || month! > 12) {
    throw new UsageError(`"${input}" has month ${match[2]}. Write the date as year-month-day.`)
  }
  const last = lastDayOf(year!, month! - 1)
  if (day! < 1 || day! > last) {
    const name = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' })
    const monthName = name.format(new Date(Date.UTC(2000, month! - 1)))
    throw new UsageError(`"${input}" does not exist. ${monthName} ${match[1]} has ${last} days.`)
  }
  const clock = checkTime(input, hour!, minute!, second!, milliseconds)

  const zone = match[8]
  if (!zone) return localDate(from, [year!, month! - 1, day!], clock)
  const date = new Date(0)
  date.setUTCFullYear(year!, month! - 1, day)
  date.setUTCHours(...clock)
  return { date: new Date(date.getTime() - zoneOffset(input, zone)) }
}

type Clock = [hour: number, minute: number, second: number, milliseconds: number]

function checkTime(input: string, hour: number, minute: number, second: number, ms = 0): Clock {
  if (hour > 23 || minute > 59 || second > 59) {
    throw new UsageError(`"${input}" has a time that does not exist. Use 00:00:00 to 23:59:59.`)
  }
  return [hour, minute, second, ms]
}

function zoneOffset(input: string, zone: string): number {
  if (/^z$/i.test(zone)) return 0
  const hours = Number(zone.slice(1, 3))
  const minutes = Number(zone.slice(-2))
  if (hours > 14 || minutes > 59) {
    throw new UsageError(`"${input}" has a time zone that does not exist. Use one such as -03:00.`)
  }
  return (zone.startsWith('-') ? -1 : 1) * (hours * 60 + minutes) * 60_000
}

/** The date in the local time zone, at `clock` or at the same time of day as `from`. */
function localDate(from: Date, [year, month, day]: [number, number, number], clock?: Clock): When {
  const [hour, minute, second, ms] = clock ?? [
    from.getHours(),
    from.getMinutes(),
    from.getSeconds(),
    from.getMilliseconds(),
  ]
  // The constructor would read the years 0 to 99 as 1900 to 1999.
  const date = new Date(2000, 0, 1, hour, minute, second, ms)
  date.setFullYear(year, month, day)
  if (date.getHours() === hour && date.getMinutes() === minute) return { date }
  const time = `${pad(hour)}:${pad(minute)}`
  return { date, note: `${time} does not exist on that day, because the clock changes.` }
}

function lastDayOf(year: number, month: number): number {
  const date = new Date(0)
  date.setUTCFullYear(year, month + 1, 0)
  return date.getUTCDate()
}

/** The real date, even if this command also runs under daylater. */
export function realNow(): number {
  const shifted = (globalThis as Record<symbol, unknown>)[Symbol.for('daylater')]
  return Date.now() - (typeof shifted === 'function' ? (shifted() as number) : 0)
}

const pad = (value: number) => String(value).padStart(2, '0')

/** For example `Sun 2027-02-28`. */
export function formatDay(date: Date): string {
  const weekday = new Intl.DateTimeFormat('en', { weekday: 'short' }).format(date)
  return `${weekday} ${[date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')}`
}

/** For example `Sun 2027-02-28 23:59:00 GMT-3`. */
export function formatDate(date: Date): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZoneName: 'short',
  }).formatToParts(date)
  const part = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(':')
  return `${formatDay(date)} ${time} ${part('timeZoneName')}`
}

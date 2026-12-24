import { parseWhen, UsageError } from './when.ts'

export interface CheckDate {
  date: Date
  /** Why this date is worth a run. */
  why: string
}

/**
 * The dates that `daylater check` tries. Each one keeps the time of day of `from`, so that a
 * failure comes from the day and not from the hour.
 */
export function defaultDates(from: Date): CheckDate[] {
  const dates = [
    { date: nextDay(from, isNewYear), why: 'new year' },
    { date: nextDay(from, isLongMonthEnd), why: 'the next month is shorter' },
    { date: nextDay(from, isLeapDay), why: 'leap day' },
    { date: parseWhen('+3y', from).date, why: 'in 3 years' },
  ]
  const clockChange = nextClockChange(from)
  if (clockChange) dates.push({ date: clockChange, why: 'the clock changes' })
  return dates.toSorted(byDate)
}

/** Reads a list such as `+7d,+30d,2028-02-29`. */
export function readDates(text: string, from: Date): CheckDate[] {
  const dates = text.split(',').map((part) => {
    const { date } = parseWhen(part, from)
    if (date <= from) throw new UsageError(`"${part.trim()}" is not in the future.`)
    return { date, why: part.trim() }
  })
  return dates.toSorted(byDate)
}

/** The same time of day as `from`, that many days later. */
export const daysAfter = (from: Date, days: number): Date => parseWhen(`+${days}d`, from).date

const byDate = (a: CheckDate, b: CheckDate) => a.date.getTime() - b.date.getTime()

const isNewYear = (date: Date) => date.getMonth() === 0 && date.getDate() === 1
const isLeapDay = (date: Date) => date.getMonth() === 1 && date.getDate() === 29
// A month after January 31 is where date arithmetic goes wrong.
const isLongMonthEnd = (date: Date) =>
  date.getDate() === 31 && new Date(date.getFullYear(), date.getMonth() + 2, 0).getDate() < 31

function nextDay(from: Date, matches: (date: Date) => boolean): Date {
  let days = 1
  while (!matches(daysAfter(from, days))) days++
  return daysAfter(from, days)
}

/** The next day with 23 or 25 hours. Many time zones have none. */
function nextClockChange(from: Date): Date | undefined {
  const midnight = (days: number) =>
    new Date(from.getFullYear(), from.getMonth(), from.getDate() + days)
  for (let days = 1; days <= 366; days++) {
    if (midnight(days).getTimezoneOffset() !== midnight(days + 1).getTimezoneOffset()) {
      return daysAfter(from, days)
    }
  }
  return undefined
}

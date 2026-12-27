// Runs in every Node.js process and worker of the app, before the app's own code.
// It must never break the app: whatever fails here leaves the date as it was.
{
  /** Marks a process that already has the preload, and holds its offset. */
  const LOADED = Symbol.for('daylater')
  const CHECK_EVERY_MS = 100

  /**
   * Shifts the clock of one realm. `node:vm` contexts have a `Date` of their own, so the source
   * of this function runs inside them too. It can only use its parameters and globals.
   */
  const install = (now: () => number, offset: () => number, shifted: WeakSet<object>): void => {
    // Each part is checked on its own, because a context can bring the `Date` of another realm.
    const isNew = (part: object) => !shifted.has(part) && Boolean(shifted.add(part))

    if (isNew(Date)) {
      const RealDate = Date
      const ShiftedDate: DateConstructor = new Proxy(RealDate, {
        construct: (target, args, newTarget) =>
          Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget) as Date,
        apply: () => new RealDate(now()).toString(),
      })
      shifted.add(ShiftedDate)
      RealDate.now = now
      RealDate.prototype.constructor = ShiftedDate
      Object.defineProperty(globalThis, 'Date', {
        value: ShiftedDate,
        writable: true,
        enumerable: false,
        configurable: true,
      })
    }

    const formatter = Intl.DateTimeFormat.prototype
    if (isNew(formatter)) {
      // `format` is a getter that gives each formatter a bound function of its own.
      const { get: getFormat } = Object.getOwnPropertyDescriptor(formatter, 'format')!
      const formats = new WeakMap<object, Intl.DateTimeFormat['format']>()
      Object.defineProperty(formatter, 'format', {
        configurable: true,
        get(this: Intl.DateTimeFormat) {
          const known = formats.get(this)
          if (known) return known
          const format = getFormat!.call(this) as Intl.DateTimeFormat['format']
          const shiftedFormat = (date?: Date | number) => format(date === undefined ? now() : date)
          formats.set(this, shiftedFormat)
          return shiftedFormat
        },
      })
      const { formatToParts } = formatter
      formatter.formatToParts = function (date) {
        return formatToParts.call(this, date === undefined ? now() : date)
      }
    }

    // Older versions of Node.js don't have Temporal.
    if (typeof Temporal === 'object' && isNew(Temporal.Now)) {
      const clock = Temporal.Now
      const realInstant = clock.instant.bind(clock)
      const instant = () => realInstant().add({ milliseconds: offset() })
      const zoned = (zone: Temporal.TimeZoneLike = clock.timeZoneId()) =>
        instant().toZonedDateTimeISO(zone)
      clock.instant = instant
      clock.zonedDateTimeISO = (zone) => zoned(zone)
      clock.plainDateTimeISO = (zone) => zoned(zone).toPlainDateTime()
      clock.plainDateISO = (zone) => zoned(zone).toPlainDate()
      clock.plainTimeISO = (zone) => zoned(zone).toPlainTime()
    }
  }

  /**
   * How far the app's date is from the real one, in ms. The file changes with `daylater jump`.
   * Reading it only when the app asks for the date needs no timer or socket in the app.
   */
  const followSession = (initial: number, file: string | undefined): (() => number) => {
    const { readFileSync } = process.getBuiltinModule('node:fs')
    const realNow = Date.now
    let offset = initial
    let checkedAt = -Infinity
    return () => {
      const real = realNow()
      if (file && Math.abs(real - checkedAt) >= CHECK_EVERY_MS) {
        checkedAt = real
        try {
          const session = JSON.parse(readFileSync(file, 'utf8')) as { offset?: unknown }
          if (Number.isSafeInteger(session.offset)) offset = session.offset as number
        } catch {
          // The daylater command has ended and this process is still running.
        }
      }
      return offset
    }
  }

  const shiftVmContexts = (...clock: Parameters<typeof install>): void => {
    const [, , shifted] = clock
    const vm = process.getBuiltinModule('node:vm')
    const { createContext, runInContext } = vm
    vm.createContext = ((...args: Parameters<typeof createContext>) => {
      const context = createContext(...args)
      try {
        // One that the app brings is its own, such as the fake one of a test.
        const { Date: given } = (args[0] ?? {}) as { Date?: unknown }
        if (typeof given === 'function') shifted.add(given)
        const installInside = runInContext(`(${String(install)})`, context) as typeof install
        installInside(...clock)
      } catch {
        // The app doesn't allow changes to this context.
      }
      return context
    }) as typeof createContext
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  }

  /** Added to `performance.now()`, it gives the date, so it has to move with the date. */
  const shiftTimeOrigin = (offset: () => number): void => {
    const prototype = Object.getPrototypeOf(performance) as typeof performance
    const property = Object.getOwnPropertyDescriptor(prototype, 'timeOrigin')!
    const get = new Proxy(property.get!, {
      apply: (target, self) => (Reflect.apply(target, self, []) as number) + offset(),
    })
    Object.defineProperty(prototype, 'timeOrigin', { ...property, get })
  }

  /** Lets the daylater command know that some process has the new date. */
  const reportStart = (file: string): void => {
    if (!process.getBuiltinModule('node:worker_threads').isMainThread) return
    try {
      process.getBuiltinModule('node:fs').writeFileSync(`${file}.started`, '', { mode: 0o600 })
    } catch {
      // Only the warning about commands that are not Node.js depends on this.
    }
  }

  const { DAYLATER_OFFSET, DAYLATER_SESSION } = process.env
  const initial = Number(DAYLATER_OFFSET || NaN)
  if (Number.isSafeInteger(initial) && !(LOADED in globalThis)) {
    const offset = followSession(initial, DAYLATER_SESSION)
    Object.defineProperty(globalThis, LOADED, { value: offset })
    const realNow = Date.now
    const now = () => realNow() + offset()
    const shifted = new WeakSet<object>()
    install(now, offset, shifted)
    shiftVmContexts(now, offset, shifted)
    shiftTimeOrigin(offset)
    const load = process.getBuiltinModule('node:module').createRequire(__filename)
    if (DAYLATER_SESSION) {
      reportStart(DAYLATER_SESSION)
      try {
        const file = __filename.replace(/preload\.c([jt]s)$/, 'escapes.$1')
        const { watchEscapes } = load(file) as typeof import('./escapes.ts')
        watchEscapes(`${DAYLATER_SESSION}.escapes`, 'DAYLATER_OFFSET')
      } catch {
        // Only the warnings about programs that keep the real date depend on this.
      }
    }
    if (process.env.DAYLATER_CHECK) {
      load(__filename.replace(/preload(\.c[jt]s)$/, 'evidence$1'))
    }
  }
}

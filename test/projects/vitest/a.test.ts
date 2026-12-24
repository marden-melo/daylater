import { describe, test, vi } from 'vitest'
// @ts-expect-error It is shared with projects that have no types.
import addTests from '../shared.cjs'

const freeze = (now: Date) => {
  vi.useFakeTimers({ now })
  return () => vi.useRealTimers()
}
addTests({ describe, test, freeze })

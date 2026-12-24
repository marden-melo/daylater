import { describe, mock, test } from 'node:test'
import addTests from '../shared.cjs'

const freeze = (now) => {
  mock.timers.enable({ apis: ['Date'], now })
  return () => mock.timers.reset()
}
addTests({ describe, test, freeze })

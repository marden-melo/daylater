/* global describe, jest, test */
const addTests = require('../shared.cjs')

const freeze = (now) => {
  jest.useFakeTimers({ now })
  return () => jest.useRealTimers()
}
addTests({ describe, test, freeze })

// The same tests for every runner. The dates are far away, so that they work for a long time.
const assert = require('node:assert/strict')

module.exports = ({ describe, test, freeze }) => {
  describe('coupon', () => {
    test('is accepted', () => {
      assert.ok(new Date() < new Date(2100, 2, 1, 12), 'Coupon expired')
    })
  })
  test('has its own clock', () => {
    const unfreeze = freeze(new Date(2020, 5, 15))
    assert.equal(new Date().getFullYear(), 2020)
    unfreeze()
  })
}

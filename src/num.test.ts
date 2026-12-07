import { test } from 'node:test'
import assert from 'node:assert/strict'
import { num, parseRaw, tokensToRaw, U64_MAX } from './num.js'

test('num accepts decimal strings and finite numbers only', () => {
  assert.equal(num('12.5'), 12.5)
  assert.equal(num(' 3 '), 3)
  assert.equal(num('1e3'), 1000)
  assert.equal(num(0), 0)
  for (const bad of ['', ' ', 'NaN', 'nan', 'Infinity', '-Infinity', '0x10', '1,000', 'null', 'undefined', '1.2.3', null, undefined, NaN, Infinity, {}, [], true, '1e999'])
    assert.equal(num(bad), null, String(bad))
})

test('parseRaw is an unsigned integer within u64', () => {
  assert.equal(parseRaw('123'), 123n)
  assert.equal(parseRaw(String(U64_MAX)), U64_MAX)
  assert.equal(parseRaw(String(U64_MAX + 1n)), null)
  for (const bad of ['-1', '1.5', '', 'abc', '0x10', '1e3', null, undefined]) assert.equal(parseRaw(bad), null, String(bad))
})

test('tokensToRaw refuses non-finite and negative', () => {
  assert.equal(tokensToRaw(1.5, 6), 1_500_000n)
  assert.equal(tokensToRaw(NaN, 6), null)
  assert.equal(tokensToRaw(-1, 6), null)
  assert.equal(tokensToRaw(Infinity, 6), null)
  assert.equal(tokensToRaw(1e308, 9), null)
})

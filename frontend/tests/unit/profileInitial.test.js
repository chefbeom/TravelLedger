import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { profileInitial } from '../../src/lib/profileInitial.js'

test('default picture letter keeps Korean, emoji and markup characters whole', () => {
  assert.equal(profileInitial('홍길동'), '홍')
  assert.equal(profileInitial('홍길동'.normalize('NFD')), '홍')
  assert.equal(profileInitial('kim'), 'K')
  assert.equal(profileInitial('👨‍👩‍👧 가족'), '👨‍👩‍👧')
  assert.equal(profileInitial('🇰🇷 여행'), '🇰🇷')
  assert.equal(profileInitial('👍🏽'), '👍🏽')
  assert.equal(profileInitial('<img src=x>'), '<')
  assert.equal(profileInitial('&친구'), '&')
})

test('default picture letter skips blank names and ends in a fixed sign', () => {
  assert.equal(profileInitial('', '  민수'), '민')
  assert.equal(profileInitial(' \n', null, undefined, 'login'), 'L')
  // Invisible characters people use as a blank name.
  assert.equal(profileInitial('\u3164\u200B', '민수'), '민')
  assert.equal(profileInitial('\u200B민수'), '민')
  assert.equal(profileInitial(), '?')
  assert.equal(profileInitial('', ' ', null), '?')
})

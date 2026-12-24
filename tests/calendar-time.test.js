import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidLocalDateTime } from '../src/worker.js';

test('rejects local wall-clock times skipped by the spring DST transition', () => {
  assert.equal(isValidLocalDateTime('2027-03-14', '02:30', 'America/New_York'), false);
  assert.equal(isValidLocalDateTime('2027-03-14', '03:30', 'America/New_York'), true);
});

test('accepts valid local times on ordinary dates and the repeated fall-back hour', () => {
  assert.equal(isValidLocalDateTime('2027-03-15', '02:30', 'America/New_York'), true);
  assert.equal(isValidLocalDateTime('2027-11-07', '01:30', 'America/New_York'), true);
});

test('rejects malformed dates, clock values, and unknown time zones', () => {
  assert.equal(isValidLocalDateTime('2027-02-30', '19:00', 'America/New_York'), false);
  assert.equal(isValidLocalDateTime('2027-03-14', '24:00', 'America/New_York'), false);
  assert.equal(isValidLocalDateTime('2027-03-14', '19:00', 'Not/A_Zone'), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidLocalDateTime, validDate } from '../src/worker.js';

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


function calendarSettingsEnv(values={}){
  return {DB:{prepare(sql){return{args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes('FROM settings')){const value=values[this.args[0]];return value===undefined?null:{value:JSON.stringify(value)}}return null}}}}};
}

test('circle date validation rejects dates in the admin excluded-date list',async()=>{
  const date='2027-01-04';
  assert.equal(await validDate(date,calendarSettingsEnv({excluded_dates:[date]}),'Monday','19:00',40.65,-73.95,'America/New_York'),false);
});

test('Motzaei Shabbos date validation honors the admin toggle and requires nightfall',async()=>{
  const env=calendarSettingsEnv({allow_motzaei:false,excluded_dates:[]});
  assert.equal(await validDate('2027-01-02',env,'Motzaei Shabbos','19:00',40.65,-73.95,'America/New_York'),false);
  const enabled=calendarSettingsEnv({allow_motzaei:true,excluded_dates:[]});
  assert.equal(await validDate('2027-01-02',enabled,'Motzaei Shabbos','19:00',40.65,-73.95,'America/New_York'),true);
  assert.equal(await validDate('2027-01-02',enabled,'Motzaei Shabbos','15:00',40.65,-73.95,'America/New_York'),false);
});

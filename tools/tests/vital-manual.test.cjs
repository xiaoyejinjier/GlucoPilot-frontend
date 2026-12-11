const assert = require('node:assert/strict')
const {
  sleepHoursToMinutes,
  buildCreateVitalBody,
  toRecordedAt
} = require('../../utils/vital-manual')

assert.equal(sleepHoursToMinutes('7.5'), 450)
assert.equal(sleepHoursToMinutes('8'), 480)
assert.equal(toRecordedAt('2026-12-11', '09:30'), '2026-12-11T09:30:00')
assert.equal(toRecordedAt('2026-12-11', '9:30'), null)

const bp = buildCreateVitalBody({
  metricType: 'BP',
  date: '2026-12-11',
  time: '08:00',
  systolic: '120',
  diastolic: '80',
  clientRequestId: 'abc'
})
assert.equal(bp.ok, true)
assert.deepEqual(bp.body, {
  metricType: 'BP',
  recordedAt: '2026-12-11T08:00:00',
  clientRequestId: 'abc',
  systolic: 120,
  diastolic: 80
})

const badBp = buildCreateVitalBody({
  metricType: 'BP',
  date: '2026-12-11',
  time: '08:00',
  systolic: '80',
  diastolic: '90'
})
assert.equal(badBp.ok, false)

const sleep = buildCreateVitalBody({
  metricType: 'SLEEP',
  date: '2026-12-11',
  time: '07:00',
  sleepHours: '7.5',
  sleepDeepMin: '90'
})
assert.equal(sleep.ok, true)
assert.equal(sleep.body.sleepTotalMin, 450)
assert.equal(sleep.body.sleepDeepMin, 90)

const missing = buildCreateVitalBody({ metricType: 'HR', date: '', time: '' })
assert.equal(missing.ok, false)

console.log('vital-manual.test.cjs ok')

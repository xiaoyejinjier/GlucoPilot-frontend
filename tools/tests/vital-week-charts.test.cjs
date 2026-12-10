const test = require('node:test')
const assert = require('node:assert/strict')
const week = require('../../utils/vital-week-charts')

test('buildWeekDays returns Mon-Sun slots for a natural week', () => {
  const days = week.buildWeekDays('2026-12-07', '2026-12-13')
  assert.equal(days.length, 7)
  assert.deepEqual(days.map((d) => d.weekday), ['一', '二', '三', '四', '五', '六', '日'])
  assert.equal(days[0].date, '2026-12-07')
  assert.equal(days[6].date, '2026-12-13')
})

test('buildVitalWeekCards maps five chart types and skips empty metrics', () => {
  const cards = week.buildVitalWeekCards('2026-12-07', '2026-12-13', [
    {
      metricType: 'HR',
      unit: 'bpm',
      deviceName: '手表',
      points: [
        { recordedAt: '2026-12-07T00:00:00', value: 70 },
        { recordedAt: '2026-12-09T00:00:00', value: 78 },
        { recordedAt: '2026-12-12T00:00:00', value: 72 }
      ]
    },
    {
      metricType: 'BP',
      unit: 'mmHg',
      deviceName: '血压计',
      points: [
        { recordedAt: '2026-12-08T00:00:00', value: 120, secondaryValue: 80 },
        { recordedAt: '2026-12-11T00:00:00', value: 118, secondaryValue: 76 }
      ]
    },
    {
      metricType: 'SPO2',
      unit: '%',
      points: [{ recordedAt: '2026-12-10T00:00:00', value: 97 }]
    },
    {
      metricType: 'SLEEP',
      unit: 'h',
      points: [
        { recordedAt: '2026-12-07T00:00:00', value: 7 },
        { recordedAt: '2026-12-13T00:00:00', value: 8 }
      ]
    },
    {
      metricType: 'WEIGHT',
      unit: 'kg',
      points: [{ recordedAt: '2026-12-09T00:00:00', value: 68.5 }]
    }
  ])
  assert.deepEqual(cards.map((c) => c.chartType), ['area', 'dualBar', 'gauge', 'pie', 'bullet'])
  assert.equal(cards[0].chart.points.length, 3)
  assert.equal(cards[0].chart.points[0].label, '一')
  assert.equal(cards[1].chart.groups.length, 2)
  assert.equal(cards[1].chart.groups[0].label, '二')
  assert.ok(Array.isArray(cards[2].chart.dayBars) && cards[2].chart.dayBars.length === 7)
  assert.ok(cards[3].chart.sleepDeg > 0)
  assert.ok(cards[4].chart.markerLeft > 0)
  assert.match(cards[0].trendHint, /天有数据/)
})

test('missing days are not invented as zero points', () => {
  const cards = week.buildVitalWeekCards('2026-12-07', '2026-12-13', [
    {
      metricType: 'HR',
      points: [{ recordedAt: '2026-12-08T00:00:00', value: 75 }]
    }
  ])
  assert.equal(cards.length, 1)
  assert.equal(cards[0].chart.points.length, 1)
  assert.equal(cards[0].chart.points[0].label, '二')
})

test('metrics with no points are omitted', () => {
  const cards = week.buildVitalWeekCards('2026-12-07', '2026-12-13', [
    { metricType: 'HR', points: [] },
    { metricType: 'WEIGHT', points: [{ recordedAt: '2026-12-07T00:00:00', value: 70 }] }
  ])
  assert.deepEqual(cards.map((c) => c.metricType), ['WEIGHT'])
})

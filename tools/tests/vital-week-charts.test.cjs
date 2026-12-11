const test = require('node:test')
const assert = require('node:assert/strict')
const week = require('../../utils/vital-week-charts')

test('buildWeekDays returns Mon-Sun slots for a natural week', () => {
  const days = week.buildWeekDays('2026-12-07', '2026-12-13', '2026-12-11')
  assert.equal(days.length, 7)
  assert.deepEqual(days.map((d) => d.weekday), ['一', '二', '三', '四', '五', '六', '日'])
  assert.equal(days[0].date, '2026-12-07')
  assert.equal(days[6].date, '2026-12-13')
  assert.equal(days[3].future, false)
  assert.equal(days[5].future, true)
  assert.equal(days[6].future, true)
})

test('buildVitalWeekCards maps five chart types and keeps 7 slots without bridging gaps', () => {
  const cards = week.buildVitalWeekCards('2026-12-07', '2026-12-13', [
    {
      metricType: 'HR',
      unit: 'bpm',
      deviceName: '手表',
      deviceId: '1',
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
      points: [
        { recordedAt: '2026-12-09T00:00:00', value: 68.5 },
        { recordedAt: '2026-12-11T00:00:00', value: 69.2 }
      ]
    }
  ], '2026-12-13')
  assert.deepEqual(cards.map((c) => c.chartType), ['dayBar', 'dualBar', 'gauge', 'pie', 'bullet'])
  assert.equal(cards[0].chart.columns.length, 7)
  assert.equal(cards[0].chart.columns[0].weekday, '一')
  assert.equal(cards[0].chart.columns[0].valueText, '70')
  assert.equal(cards[0].chart.columns[1].empty, true)
  assert.equal(cards[0].chart.columns[1].missed, true)
  assert.equal(cards[0].chart.minLabel, '40')
  assert.equal(cards[0].chart.maxLabel, '140')
  assert.equal(cards[1].chart.groups.length, 7)
  assert.equal(cards[1].chart.groups[0].empty, true)
  assert.equal(cards[1].chart.groups[1].label, '二')
  assert.ok(Array.isArray(cards[2].chart.dayBars) && cards[2].chart.dayBars.length === 7)
  assert.equal(cards[3].displayValue, '8')
  assert.equal(cards[3].chart.valueText, '8')
  assert.match(cards[3].chart.sideHint, /周均/)
  assert.match(cards[0].sourceText, /^末日来源/)
  assert.match(cards[4].chart.rangeText, /标尺/)
  assert.ok(cards[4].chart.dayMarks.length === 7)
  assert.match(cards[0].trendHint, /天有数据/)
})

test('sleep pie uses last-day representative value not weekly average', () => {
  const cards = week.buildVitalWeekCards('2026-12-07', '2026-12-13', [
    {
      metricType: 'SLEEP',
      points: [
        { recordedAt: '2026-12-07T00:00:00', value: 6 },
        { recordedAt: '2026-12-08T00:00:00', value: 6 },
        { recordedAt: '2026-12-13T00:00:00', value: 9 }
      ]
    }
  ], '2026-12-13')
  assert.equal(cards[0].displayValue, '9')
  assert.equal(cards[0].chart.valueText, '9')
  assert.match(cards[0].chart.sideHint, /周均 7/)
})

test('future empty slots are marked differently from missed days', () => {
  const cards = week.buildVitalWeekCards('2026-12-07', '2026-12-13', [
    {
      metricType: 'HR',
      points: [{ recordedAt: '2026-12-08T00:00:00', value: 75 }]
    }
  ], '2026-12-10')
  assert.equal(cards[0].chart.columns.length, 7)
  assert.equal(cards[0].chart.columns[0].missed, true)
  assert.equal(cards[0].chart.columns[0].future, false)
  assert.equal(cards[0].chart.columns[5].future, true)
  assert.equal(cards[0].chart.columns[5].missed, false)
})

test('metrics with no points are omitted', () => {
  const cards = week.buildVitalWeekCards('2026-12-07', '2026-12-13', [
    { metricType: 'HR', points: [] },
    { metricType: 'WEIGHT', points: [{ recordedAt: '2026-12-07T00:00:00', value: 70 }] }
  ], '2026-12-13')
  assert.deepEqual(cards.map((c) => c.metricType), ['WEIGHT'])
})

test('weight scale expands around week values instead of fixed 40-120', () => {
  const scale = week.resolveWeightScale([68.5, 69.2])
  assert.ok(scale.min < 68.5)
  assert.ok(scale.max > 69.2)
  assert.ok(scale.max - scale.min >= 4)
  assert.ok(scale.min > 40 || scale.max < 120)
})

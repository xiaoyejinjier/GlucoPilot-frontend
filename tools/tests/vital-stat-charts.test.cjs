const test = require('node:test')
const assert = require('node:assert/strict')
const charts = require('../../utils/vital-stat-charts')

test('buildVitalStatCards maps five distinct chart types and skips missing metrics', () => {
  const cards = charts.buildVitalStatCards(
    [
      { metricType: 'HR', displayValue: '78', unit: 'bpm', sourceText: '来源 · 手表' },
      { metricType: 'BP', displayValue: '120/80', unit: 'mmHg', sourceText: '来源 · 血压计' },
      { metricType: 'SPO2', displayValue: '97', unit: '%', sourceText: '来源 · 戒指' },
      { metricType: 'WEIGHT', displayValue: '68.5', unit: 'kg', sourceText: '来源 · 体脂秤' },
      { metricType: 'SLEEP', displayValue: '7.5', unit: 'h', sourceText: '来源 · 手表' }
    ],
    [
      {
        metricType: 'HR',
        sampleCount: 3,
        points: [
          { recordedAt: '2026-12-10T08:00:00', value: 72 },
          { recordedAt: '2026-12-10T12:00:00', value: 88 },
          { recordedAt: '2026-12-10T18:00:00', value: 78 }
        ]
      },
      {
        metricType: 'BP',
        sampleCount: 2,
        points: [
          { recordedAt: '2026-12-10T09:00:00', value: 118, secondaryValue: 76 },
          { recordedAt: '2026-12-10T21:00:00', value: 122, secondaryValue: 82 }
        ]
      }
    ]
  )
  assert.deepEqual(cards.map((card) => card.chartType), ['area', 'dualBar', 'gauge', 'pie', 'bullet'])
  assert.deepEqual(cards.map((card) => card.metricType), ['HR', 'BP', 'SPO2', 'SLEEP', 'WEIGHT'])
  assert.equal(cards[0].chart.empty, false)
  assert.ok(cards[0].chart.segments.length >= 1)
  assert.equal(cards[1].chart.groups.length, 2)
  assert.equal(cards[1].chart.groups[0].hasDia, true)
  assert.ok(cards[2].chart.style.includes('conic-gradient'))
  assert.equal(cards[2].chart.statusLabel, '正常')
  assert.equal(cards[2].chart.hint, '参考 ≥95')
  assert.ok(cards[3].chart.sleepDeg > 0)
  assert.equal(cards[3].chart.restHours, '16.5')
  assert.ok(cards[4].chart.markerLeft > 0)
  assert.ok(Array.isArray(cards[4].chart.ticks) && cards[4].chart.ticks.length >= 3)
  assert.ok(cards[0].sourceText)
  assert.ok(cards[0].trendHint)
})

test('empty trend falls back to summary single value without inventing a series', () => {
  const cards = charts.buildVitalStatCards(
    [{ metricType: 'WEIGHT', displayValue: '70', unit: 'kg', sourceText: '来源 · 秤' }],
    []
  )
  assert.equal(cards.length, 1)
  assert.equal(cards[0].chartType, 'bullet')
  assert.equal(cards[0].trendHint, '当日仅汇总值')
  assert.equal(cards[0].chart.empty, false)
  assert.equal(cards[0].displayValue, '70')
})

test('BP dual bar keeps systolic and diastolic from secondaryValue', () => {
  const chart = charts.buildDualBarChart([
    { recordedAt: '2026-12-10T08:00:00', value: 130, secondaryValue: 85 }
  ])
  assert.equal(chart.empty, false)
  assert.equal(chart.groups[0].sysText, '130')
  assert.equal(chart.groups[0].diaText, '85')
  assert.ok(chart.groups[0].sysHeight >= chart.groups[0].diaHeight)
})

test('gauge and pie ignore invalid values', () => {
  assert.equal(charts.buildGaugeChart(null).empty, true)
  assert.equal(charts.buildPieChart(null).empty, true)
  const gauge = charts.buildGaugeChart(96)
  assert.equal(gauge.status, 'ok')
  assert.ok(gauge.percent > 70)
  const pie = charts.buildPieChart(8)
  assert.equal(pie.valueText, '8')
  assert.equal(pie.sleepDeg, 120)
})

test('area chart clamps labels and builds fill columns', () => {
  const chart = charts.buildAreaChart([
    { recordedAt: '2026-12-10T07:00:00', value: 60 },
    { recordedAt: '2026-12-10T15:00:00', value: 100 }
  ])
  assert.equal(chart.points.length, 2)
  assert.equal(chart.fills.length, 2)
  assert.equal(chart.segments.length, 1)
  assert.ok(chart.fills.every((item) => item.height >= 0 && item.height <= 100))
})

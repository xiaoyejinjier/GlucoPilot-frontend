const test = require('node:test')
const assert = require('node:assert/strict')
const charts = require('../../utils/vital-stat-charts')
const sim = require('../../services/device-sim-generator')

function denseHrPoints(day) {
  const hours = [7, 9, 11, 13, 15, 17, 19, 21]
  return hours.map((hour, index) => ({
    recordedAt: `${day}T${String(hour).padStart(2, '0')}:1${index}:00`,
    value: 70 + index * 2
  }))
}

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
        sampleCount: 8,
        points: denseHrPoints('2026-12-10')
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
  assert.equal(cards[0].chart.sparse, false)
  assert.ok(cards[0].chart.segments.length >= 1)
  assert.equal(cards[1].chart.groups.length, 1)
  assert.equal(cards[1].chart.groups[0].sysText, '122')
  assert.equal(cards[1].chart.groups[0].hasDia, true)
  assert.match(cards[1].trendHint, /今日 2 次/)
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

test('short-span or sparse HR uses summary state without line segments', () => {
  const sparse = charts.buildAreaChart([
    { recordedAt: '2026-12-10T08:30:00', value: 87 },
    { recordedAt: '2026-12-10T08:33:00', value: 67 }
  ])
  assert.equal(sparse.sparse, true)
  assert.equal(sparse.empty, false)
  assert.equal(sparse.segments.length, 0)
  assert.equal(sparse.points.length, 0)
  assert.equal(sparse.stats.maxText, '87')
  assert.equal(sparse.stats.minText, '67')
  assert.equal(sparse.stats.avgText, '77')
  assert.equal(sparse.hint, '今日采样不足，暂无全日曲线')

  const fewWide = charts.buildAreaChart([
    { recordedAt: '2026-12-10T08:00:00', value: 72 },
    { recordedAt: '2026-12-10T12:00:00', value: 88 },
    { recordedAt: '2026-12-10T18:00:00', value: 78 }
  ])
  assert.equal(fewWide.sparse, true)
  assert.equal(fewWide.segments.length, 0)
})

test('dense HR curve uses 24h time axis and fixed physiological Y band', () => {
  const chart = charts.buildAreaChart(denseHrPoints('2026-12-10'))
  assert.equal(chart.sparse, false)
  assert.equal(chart.empty, false)
  assert.ok(chart.segments.length >= 1)
  assert.equal(chart.points.length, 8)
  // 07:10 ≈ 7.166/24 ≈ 29.86%
  assert.ok(chart.points[0].left > 28 && chart.points[0].left < 32)
  // 21:17 ≈ 21.283/24 ≈ 88.7%
  assert.ok(chart.points[7].left > 86 && chart.points[7].left < 91)
  assert.equal(chart.yTicks[0].label, '40')
  assert.equal(chart.yTicks[chart.yTicks.length - 1].label, '140')
})

test('BP dual bar keeps only latest reading on clinical scale', () => {
  const chart = charts.buildDualBarChart([
    { recordedAt: '2026-12-10T08:00:00', value: 116, secondaryValue: 73 },
    { recordedAt: '2026-12-10T08:00:00', value: 112, secondaryValue: 76 }
  ])
  assert.equal(chart.empty, false)
  assert.equal(chart.readingCount, 2)
  assert.equal(chart.groups.length, 1)
  assert.equal(chart.groups[0].sysText, '112')
  assert.equal(chart.groups[0].diaText, '76')
  assert.equal(chart.maxLabel, '180')
  assert.equal(chart.minLabel, '70')
  assert.ok(chart.groups[0].sysHeight >= chart.groups[0].diaHeight)
  // clinical scale: (112-70)/110 ≈ 38%, not near 100%
  assert.ok(chart.groups[0].sysHeight < 50)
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

test('simulated vitals generate many HR samples across the day', () => {
  const now = new Date(2026, 11, 10, 22, 30, 0)
  const vitals = sim.buildVitalsRandom('2026-12-10', now)
  const hrRows = vitals.filter((row) => row.metricType === 'HR')
  assert.ok(hrRows.length >= 6, `expected ≥6 HR samples, got ${hrRows.length}`)
  const times = hrRows.map((row) => String(row.recordedAt))
  assert.equal(new Set(times).size, times.length)
  assert.ok(hrRows.every((row) => row.externalId && row.hrBpm >= 52 && row.hrBpm <= 110))
})

test('week and month sim payloads include multi-day vitals for all metric types', () => {
  const week = sim.buildRandomPayload('MOCK', 'week')
  const month = sim.buildRandomPayload('HUAWEI', 'month')
  const daysOf = (rows) => [...new Set(rows.map((row) => String(row.recordedAt).slice(0, 10)))]
  assert.ok(week.vitals.length >= 20)
  assert.ok(daysOf(week.vitals).length >= 5)
  assert.deepEqual(
    [...new Set(week.vitals.map((row) => row.metricType))].sort(),
    ['BP', 'HR', 'SLEEP', 'SPO2', 'WEIGHT']
  )
  assert.ok(month.vitals.length >= 100)
  assert.ok(daysOf(month.vitals).length >= 20)
  assert.ok(month.vitals.some((row) => row.metricType === 'BP' && row.systolic && row.diastolic))
})

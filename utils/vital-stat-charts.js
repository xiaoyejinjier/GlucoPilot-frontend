/** 记录页「其它体征」五种互异统计图布局（纯 WXML/CSS 百分比，不伪造时间序列）。 */

const METRIC_ORDER = ['HR', 'BP', 'SPO2', 'SLEEP', 'WEIGHT']

const METRIC_LABELS = {
  HR: '心率',
  BP: '血压',
  SPO2: '血氧',
  WEIGHT: '体重',
  SLEEP: '睡眠'
}

const METRIC_UNITS = {
  HR: 'bpm',
  BP: 'mmHg',
  SPO2: '%',
  WEIGHT: 'kg',
  SLEEP: 'h'
}

const CHART_TYPES = {
  HR: 'area',
  BP: 'dualBar',
  SPO2: 'gauge',
  WEIGHT: 'bullet',
  SLEEP: 'pie'
}

const AREA_ASPECT = 2.4
/** 今日心率：足量才画全日曲线，否则走摘要态。 */
const HR_CURVE_MIN_POINTS = 6
const HR_CURVE_MIN_SPAN_MS = 4 * 60 * 60 * 1000
const HR_SCALE_MIN = 40
const HR_SCALE_MAX = 140
/** 今日血压双柱用临床刻度，避免微小波动占满高度。 */
const BP_SCALE_MIN = 70
const BP_SCALE_MAX = 180

function toNumber(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function formatTimeLabel(value) {
  const text = String(value || '').replace('T', ' ')
  const match = /^(\d{4}-\d{2}-\d{2})\s(\d{2}:\d{2})/.exec(text)
  if (match) return match[2]
  return text.slice(11, 16) || text.slice(0, 16) || '—'
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min
  if (value < min) return min
  if (value > max) return max
  return value
}

function round(value, digits) {
  const factor = 10 ** (digits || 0)
  return Math.round(value * factor) / factor
}

function parseSummaryValue(metricType, displayValue) {
  const text = String(displayValue == null ? '' : displayValue).trim()
  if (!text || text === '--') return { value: null, secondaryValue: null }
  if (metricType === 'BP') {
    const match = text.match(/(\d+(?:\.\d+)?)\s*[/／]\s*(\d+(?:\.\d+)?)/)
    if (match) return { value: Number(match[1]), secondaryValue: Number(match[2]) }
  }
  const num = toNumber(String(text).replace(/[^\d.-]/g, ''))
  return { value: num, secondaryValue: null }
}

function formatDisplay(metricType, value, secondaryValue) {
  if (value == null) return '--'
  if (metricType === 'BP' && secondaryValue != null) {
    return `${Math.round(value)}/${Math.round(secondaryValue)}`
  }
  if (metricType === 'SLEEP' || metricType === 'WEIGHT') return String(round(value, 1))
  if (metricType === 'SPO2') return String(round(value, 0))
  return String(Math.round(value))
}

function normalizePoints(points) {
  return (points || [])
    .map((point) => ({
      recordedAt: point && point.recordedAt,
      value: toNumber(point && point.value),
      secondaryValue: toNumber(point && point.secondaryValue)
    }))
    .filter((point) => point.value != null)
}

function parseRecordedMs(value) {
  const text = String(value || '').replace('T', ' ').trim()
  const match = /^(\d{4})-(\d{2})-(\d{2})[ ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(text)
  if (!match) return null
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6] || 0)
  ).getTime()
}

function minutesOfDay(value) {
  const text = String(value || '').replace('T', ' ').trim()
  const match = /(\d{2}):(\d{2})/.exec(text)
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

function seriesSpanMs(series) {
  const times = series.map((point) => parseRecordedMs(point.recordedAt)).filter((t) => t != null)
  if (times.length < 2) return 0
  return Math.max(...times) - Math.min(...times)
}

function canDrawHrCurve(series) {
  return series.length >= HR_CURVE_MIN_POINTS && seriesSpanMs(series) >= HR_CURVE_MIN_SPAN_MS
}

function resolveHrScale(values) {
  const list = (values || []).filter((v) => v != null && Number.isFinite(v))
  let min = HR_SCALE_MIN
  let max = HR_SCALE_MAX
  if (list.length) {
    const low = Math.min(...list)
    const high = Math.max(...list)
    if (low < min) min = Math.floor(low - 5)
    if (high > max) max = Math.ceil(high + 5)
  }
  return { min, max, span: Math.max(max - min, 1) }
}

function buildHrSparseChart(series) {
  const values = series.map((point) => point.value)
  const max = Math.max(...values)
  const min = Math.min(...values)
  const avg = values.reduce((sum, v) => sum + v, 0) / values.length
  return {
    kind: 'area',
    sparse: true,
    empty: false,
    yTicks: [],
    grid: [],
    segments: [],
    fills: [],
    points: [],
    stats: {
      maxText: String(Math.round(max)),
      minText: String(Math.round(min)),
      avgText: String(Math.round(avg))
    },
    hint: '今日采样不足，暂无全日曲线'
  }
}

function buildHrDayCurveChart(series) {
  const { min, span } = resolveHrScale(series.map((p) => p.value))
  const dayMinutes = 24 * 60
  const withTime = series
    .map((point) => ({
      ...point,
      minute: minutesOfDay(point.recordedAt)
    }))
    .filter((point) => point.minute != null)
    .sort((a, b) => a.minute - b.minute)
  if (!withTime.length) return buildHrSparseChart(series)

  const labelStep = Math.max(1, Math.ceil(withTime.length / 4))
  const plotted = withTime.map((point, index) => {
    const left = (point.minute / dayMinutes) * 100
    const top = 100 - ((point.value - min) / span) * 100
    return {
      left: round(clamp(left, 0, 100), 2),
      top: round(clamp(top, 0, 100), 2),
      height: round(clamp(100 - top, 0, 100), 2),
      label: formatTimeLabel(point.recordedAt),
      valueText: String(Math.round(point.value)),
      showLabel: index % labelStep === 0 || index === withTime.length - 1
    }
  })
  const segments = []
  for (let i = 0; i < plotted.length - 1; i += 1) {
    const a = plotted[i]
    const b = plotted[i + 1]
    const dx = ((b.left - a.left) / 100) * AREA_ASPECT
    const dy = (b.top - a.top) / 100
    const length = Math.sqrt(dx * dx + dy * dy)
    if (length < 0.001) continue
    const angle = Math.atan2(dy, dx) * (180 / Math.PI)
    segments.push({
      left: a.left,
      top: a.top,
      width: round((length / AREA_ASPECT) * 100, 2),
      angle: round(angle, 2)
    })
  }
  const tickCount = 3
  const yTicks = []
  for (let i = 0; i <= tickCount; i += 1) {
    const value = min + (span * i) / tickCount
    const top = 100 - ((value - min) / span) * 100
    yTicks.push({ label: String(round(value, 0)), top: round(top, 2) })
  }
  return {
    kind: 'area',
    sparse: false,
    empty: false,
    yTicks,
    grid: yTicks.map((tick) => ({ top: tick.top })),
    segments,
    fills: plotted,
    points: plotted
  }
}

/** 今日心率面积图：足量走 0–24h 时轴，否则摘要态。 */
function buildAreaChart(points) {
  let series = normalizePoints(points)
  if (series.length > 48) series = series.slice(-48)
  if (!series.length) {
    return {
      kind: 'area',
      sparse: false,
      empty: true,
      yTicks: [],
      grid: [],
      segments: [],
      fills: [],
      points: []
    }
  }
  if (!canDrawHrCurve(series)) return buildHrSparseChart(series)
  return buildHrDayCurveChart(series)
}

/** 今日血压：仅最新一次 sys/dia，临床刻度 70–180。 */
function buildDualBarChart(points, fallback) {
  let series = normalizePoints(points)
  if (!series.length && fallback && fallback.value != null) {
    series = [{ recordedAt: '', value: fallback.value, secondaryValue: fallback.secondaryValue }]
  }
  if (!series.length) {
    return { kind: 'dualBar', empty: true, groups: [], maxLabel: '', legend: [], readingCount: 0 }
  }
  const latest = series[series.length - 1]
  const span = Math.max(BP_SCALE_MAX - BP_SCALE_MIN, 1)
  const sysHeight = clamp(((latest.value - BP_SCALE_MIN) / span) * 100, 8, 100)
  const diaValue = latest.secondaryValue
  const diaHeight = diaValue == null ? 0 : clamp(((diaValue - BP_SCALE_MIN) / span) * 100, 8, 100)
  return {
    kind: 'dualBar',
    empty: false,
    readingCount: series.length,
    groups: [{
      label: formatTimeLabel(latest.recordedAt) || '最新',
      sysHeight: round(sysHeight, 1),
      diaHeight: round(diaHeight, 1),
      sysText: String(Math.round(latest.value)),
      diaText: diaValue == null ? '—' : String(Math.round(diaValue)),
      hasDia: diaValue != null
    }],
    maxLabel: String(BP_SCALE_MAX),
    minLabel: String(BP_SCALE_MIN),
    legend: [
      { key: 'sys', label: '收缩压', tone: 'sys' },
      { key: 'dia', label: '舒张压', tone: 'dia' }
    ]
  }
}

function buildGaugeChart(value) {
  if (value == null) {
    return {
      kind: 'gauge',
      empty: true,
      percent: 0,
      angle: 0,
      valueText: '--',
      hint: '参考 ≥95',
      status: '',
      statusLabel: ''
    }
  }
  const min = 85
  const max = 100
  const percent = clamp(((value - min) / (max - min)) * 100, 0, 100)
  const status = value >= 95 ? 'ok' : value >= 90 ? 'warn' : 'danger'
  return {
    kind: 'gauge',
    empty: false,
    percent: round(percent, 1),
    angle: round(percent * 3.6, 1),
    valueText: String(round(value, 0)),
    hint: '参考 ≥95',
    status,
    statusLabel: status === 'ok' ? '正常' : '偏低',
    style: `background: conic-gradient(${statusColor(status)} 0deg ${percent * 3.6}deg, #e8eef3 ${percent * 3.6}deg 360deg);`
  }
}

function statusColor(status) {
  if (status === 'warn') return '#fa9d3b'
  if (status === 'danger') return '#fa5151'
  return '#2770cf'
}

function buildBulletChart(value, options) {
  const scaleMin = options && options.scaleMin != null ? Number(options.scaleMin) : 40
  const scaleMax = options && options.scaleMax != null ? Number(options.scaleMax) : 120
  const span = Math.max(scaleMax - scaleMin, 0.1)
  if (value == null) {
    return {
      kind: 'bullet',
      empty: true,
      markerLeft: 0,
      ticks: [],
      valueText: '--',
      rangeText: `标尺 ${round(scaleMin, 1)}–${round(scaleMax, 1)} kg`
    }
  }
  const left = clamp(((value - scaleMin) / span) * 100, 0, 100)
  const tickCount = 4
  const ticks = []
  for (let i = 0; i <= tickCount; i += 1) {
    const tick = scaleMin + (span * i) / tickCount
    ticks.push({
      label: String(round(tick, Math.abs(tick - Math.round(tick)) < 1e-6 ? 0 : 1)),
      left: round(((tick - scaleMin) / span) * 100, 1)
    })
  }
  return {
    kind: 'bullet',
    empty: false,
    markerLeft: round(left, 1),
    ticks,
    valueText: String(round(value, 1)),
    unit: 'kg',
    rangeText: `标尺 ${round(scaleMin, 1)}–${round(scaleMax, 1)} kg`
  }
}

function buildPieChart(hours) {
  if (hours == null) {
    return { kind: 'pie', empty: true, sleepDeg: 0, valueText: '--', restText: '', style: '' }
  }
  const sleep = clamp(hours, 0, 24)
  const sleepDeg = round((sleep / 24) * 360, 1)
  const restHours = round(24 - sleep, 1)
  return {
    kind: 'pie',
    empty: false,
    sleepDeg,
    valueText: String(round(sleep, 1)),
    restHours: String(restHours),
    percentText: `${round((sleep / 24) * 100, 0)}%`,
    style: `background: conic-gradient(#8375c6 0deg ${sleepDeg}deg, #e8eef3 ${sleepDeg}deg 360deg);`
  }
}

function pickTrend(trends, metricType) {
  const list = Array.isArray(trends) ? trends : []
  return list.find((item) => String(item.metricType || '').toUpperCase() === metricType) || null
}

/**
 * 合并 summary 最新值与 trends 点列，生成第二屏卡片列表。
 * @param {Array} summaryMetrics mapVitalMetric 结果或原始 metrics
 * @param {Array} trendMetrics fetchVitalTrends().metrics
 */
function buildVitalStatCards(summaryMetrics, trendMetrics) {
  const summaryMap = new Map()
  ;(summaryMetrics || []).forEach((item) => {
    const type = String((item && item.metricType) || '').toUpperCase()
    if (!type) return
    summaryMap.set(type, item)
  })

  const cards = []
  METRIC_ORDER.forEach((metricType) => {
    const summary = summaryMap.get(metricType)
    const trend = pickTrend(trendMetrics, metricType)
    const points = trend && Array.isArray(trend.points) ? trend.points : []
    const parsed = summary
      ? parseSummaryValue(metricType, summary.displayValue)
      : { value: null, secondaryValue: null }
    const latestPoint = points.length ? points[points.length - 1] : null
    const value = latestPoint && latestPoint.value != null
      ? toNumber(latestPoint.value)
      : parsed.value
    const secondaryValue = metricType === 'BP'
      ? (latestPoint && latestPoint.secondaryValue != null
        ? toNumber(latestPoint.secondaryValue)
        : parsed.secondaryValue)
      : null
    if (value == null && !points.length && !summary) return

    const chartType = CHART_TYPES[metricType]
    let chart = null
    if (chartType === 'area') {
      chart = buildAreaChart(points.length ? points : (value != null ? [{ recordedAt: '', value }] : []))
    }
    if (chartType === 'dualBar') chart = buildDualBarChart(points, { value, secondaryValue })
    if (chartType === 'gauge') chart = buildGaugeChart(value)
    if (chartType === 'bullet') chart = buildBulletChart(value)
    if (chartType === 'pie') chart = buildPieChart(value)

    const unit = (summary && summary.unit) || (trend && trend.unit) || METRIC_UNITS[metricType] || ''
    let trendHint = ''
    if (metricType === 'HR') {
      if (chart && chart.sparse) trendHint = chart.hint
      else if (!points.length && value != null) trendHint = '当日仅汇总值'
      else if (points.length > 1) trendHint = `今日 ${points.length} 点 · 全日曲线`
      else trendHint = '今日采样不足，暂无全日曲线'
    } else if (metricType === 'BP') {
      const count = chart && chart.readingCount ? chart.readingCount : (points.length || (value != null ? 1 : 0))
      const latestLabel = points.length
        ? formatTimeLabel(points[points.length - 1].recordedAt)
        : ''
      if (count > 1 && latestLabel) trendHint = `今日 ${count} 次 · 最新 ${latestLabel}`
      else if (count === 1 && latestLabel) trendHint = `最新 ${latestLabel}`
      else if (!points.length && value != null) trendHint = '当日仅汇总值'
    } else if (!points.length && value != null) {
      trendHint = '当日仅汇总值'
    } else if (points.length === 1) {
      trendHint = '当日仅一条'
    } else if (points.length > 1) {
      trendHint = '多点趋势'
    }

    cards.push({
      metricType,
      chartType,
      label: METRIC_LABELS[metricType] || metricType,
      displayValue: summary && summary.displayValue && summary.displayValue !== '--'
        ? String(summary.displayValue)
        : formatDisplay(metricType, value, secondaryValue),
      unit,
      sourceText: (summary && summary.sourceText)
        || (trend && trend.deviceName ? `来源 · ${trend.deviceName}` : '来源 · 已同步设备'),
      trendHint,
      chart
    })
  })
  return cards
}

module.exports = {
  METRIC_ORDER,
  METRIC_LABELS,
  METRIC_UNITS,
  CHART_TYPES,
  HR_CURVE_MIN_POINTS,
  HR_CURVE_MIN_SPAN_MS,
  buildVitalStatCards,
  buildAreaChart,
  buildDualBarChart,
  buildGaugeChart,
  buildBulletChart,
  buildPieChart,
  parseSummaryValue,
  formatDisplay,
  canDrawHrCurve
}

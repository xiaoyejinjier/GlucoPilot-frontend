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

function resolveScale(values, padRatio) {
  const list = (values || []).filter((v) => v != null && Number.isFinite(v))
  if (!list.length) return { min: 0, max: 1, span: 1 }
  const low = Math.min(...list)
  const high = Math.max(...list)
  const pad = Math.max((high - low) * (padRatio == null ? 0.15 : padRatio), Math.abs(high) * 0.05, 1)
  const min = Math.max(0, Math.floor((low - pad) * 10) / 10)
  const max = Math.ceil((high + pad) * 10) / 10
  return { min, max, span: Math.max(max - min, 1) }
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

function buildAreaChart(points) {
  let series = normalizePoints(points)
  if (series.length > 12) series = series.slice(-12)
  if (!series.length) {
    return { kind: 'area', empty: true, yTicks: [], grid: [], segments: [], fills: [], points: [] }
  }
  const { min, max, span } = resolveScale(series.map((p) => p.value))
  const count = series.length
  const stepX = count > 1 ? 100 / (count - 1) : 0
  const labelStep = Math.max(1, Math.ceil(count / 4))
  const plotted = series.map((point, index) => {
    const left = count > 1 ? index * stepX : 50
    const top = 100 - ((point.value - min) / span) * 100
    return {
      left: round(left, 2),
      top: round(top, 2),
      height: round(100 - top, 2),
      label: formatTimeLabel(point.recordedAt),
      valueText: String(Math.round(point.value)),
      showLabel: index % labelStep === 0 || index === count - 1
    }
  })
  const segments = []
  for (let i = 0; i < plotted.length - 1; i += 1) {
    const a = plotted[i]
    const b = plotted[i + 1]
    const dx = ((b.left - a.left) / 100) * AREA_ASPECT
    const dy = (b.top - a.top) / 100
    const length = Math.sqrt(dx * dx + dy * dy)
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
    empty: false,
    yTicks,
    grid: yTicks.map((tick) => ({ top: tick.top })),
    segments,
    fills: plotted,
    points: plotted
  }
}

function buildDualBarChart(points, fallback) {
  let series = normalizePoints(points)
  if (!series.length && fallback && fallback.value != null) {
    series = [{ recordedAt: '', value: fallback.value, secondaryValue: fallback.secondaryValue }]
  }
  if (series.length > 3) series = series.slice(-3)
  if (!series.length) {
    return { kind: 'dualBar', empty: true, groups: [], maxLabel: '', legend: [] }
  }
  const values = series.flatMap((point) => (
    point.secondaryValue != null ? [point.value, point.secondaryValue] : [point.value]
  ))
  const { min, max, span } = resolveScale(values, 0.1)
  const groups = series.map((point) => {
    const sysHeight = clamp(((point.value - min) / span) * 100, 8, 100)
    const diaValue = point.secondaryValue
    const diaHeight = diaValue == null ? 0 : clamp(((diaValue - min) / span) * 100, 8, 100)
    return {
      label: formatTimeLabel(point.recordedAt) || '此刻',
      sysHeight: round(sysHeight, 1),
      diaHeight: round(diaHeight, 1),
      sysText: String(Math.round(point.value)),
      diaText: diaValue == null ? '—' : String(Math.round(diaValue)),
      hasDia: diaValue != null
    }
  })
  return {
    kind: 'dualBar',
    empty: false,
    groups,
    maxLabel: String(round(max, 0)),
    minLabel: String(round(min, 0)),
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

function buildBulletChart(value) {
  const scaleMin = 40
  const scaleMax = 120
  if (value == null) {
    return { kind: 'bullet', empty: true, markerLeft: 0, ticks: [], valueText: '--' }
  }
  const left = clamp(((value - scaleMin) / (scaleMax - scaleMin)) * 100, 0, 100)
  const ticks = [40, 60, 80, 100, 120].map((tick) => ({
    label: String(tick),
    left: round(((tick - scaleMin) / (scaleMax - scaleMin)) * 100, 1)
  }))
  return {
    kind: 'bullet',
    empty: false,
    markerLeft: round(left, 1),
    ticks,
    valueText: String(round(value, 1)),
    unit: 'kg',
    rangeText: '标尺 40–120 kg'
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
    if (chartType === 'area') chart = buildAreaChart(points.length ? points : (value != null ? [{ recordedAt: '', value }] : []))
    if (chartType === 'dualBar') chart = buildDualBarChart(points, { value, secondaryValue })
    if (chartType === 'gauge') chart = buildGaugeChart(value)
    if (chartType === 'bullet') chart = buildBulletChart(value)
    if (chartType === 'pie') chart = buildPieChart(value)

    const unit = (summary && summary.unit) || (trend && trend.unit) || METRIC_UNITS[metricType] || ''
    let trendHint = ''
    if (!points.length && value != null) trendHint = '当日仅汇总值'
    else if (points.length === 1) trendHint = '当日仅一条'
    else if (points.length > 1) trendHint = '多点趋势'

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
  buildVitalStatCards,
  buildAreaChart,
  buildDualBarChart,
  buildGaugeChart,
  buildBulletChart,
  buildPieChart,
  parseSummaryValue,
  formatDisplay
}

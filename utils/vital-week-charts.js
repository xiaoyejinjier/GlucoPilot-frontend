/** 统计页「其它体征一周」：五种互异图，横轴周一至周日，缺天不补零。 */

const charts = require('./vital-stat-charts')

const {
  METRIC_ORDER,
  METRIC_LABELS,
  METRIC_UNITS,
  CHART_TYPES,
  buildAreaChart,
  buildGaugeChart,
  buildBulletChart,
  buildPieChart,
  formatDisplay
} = charts

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']

function toNumber(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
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

function dateKeyFrom(value) {
  const text = String(value || '').replace('T', ' ')
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text)
  return match ? match[1] : ''
}

function parseLocalDate(value) {
  const key = dateKeyFrom(value)
  if (!key) return null
  const parts = key.split('-').map(Number)
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null
  return new Date(parts[0], parts[1] - 1, parts[2])
}

function formatDateKey(date) {
  const y = date.getFullYear()
  const m = date.getMonth() + 1
  const d = date.getDate()
  return `${y}-${m < 10 ? '0' : ''}${m}-${d < 10 ? '0' : ''}${d}`
}

function buildWeekDays(startDate, endDate) {
  const start = parseLocalDate(startDate)
  const end = parseLocalDate(endDate)
  if (!start || !end) return []
  const days = []
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate())
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate())
  let index = 0
  while (cursor.getTime() <= last.getTime() && index < 7) {
    days.push({
      date: formatDateKey(cursor),
      weekday: WEEKDAY_LABELS[index] || String(index + 1),
      index
    })
    cursor.setDate(cursor.getDate() + 1)
    index += 1
  }
  return days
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

function mapPointsByDay(points) {
  const map = new Map()
  ;(points || []).forEach((point) => {
    const key = dateKeyFrom(point && point.recordedAt)
    const value = toNumber(point && point.value)
    if (!key || value == null) return
    map.set(key, {
      recordedAt: point.recordedAt,
      value,
      secondaryValue: toNumber(point && point.secondaryValue)
    })
  })
  return map
}

function buildWeekAreaChart(weekDays, dayMap) {
  const series = weekDays
    .filter((day) => dayMap.has(day.date))
    .map((day) => {
      const point = dayMap.get(day.date)
      return {
        recordedAt: `${day.date} 00:00:00`,
        value: point.value,
        labelOverride: day.weekday
      }
    })
  const chart = buildAreaChart(series)
  if (chart.empty) return chart
  chart.points = chart.points.map((pt, index) => ({
    ...pt,
    label: series[index] && series[index].labelOverride ? series[index].labelOverride : pt.label,
    showLabel: true
  }))
  return chart
}

function buildWeekDualBarChart(weekDays, dayMap) {
  const series = weekDays
    .filter((day) => dayMap.has(day.date))
    .map((day) => {
      const point = dayMap.get(day.date)
      return {
        weekday: day.weekday,
        value: point.value,
        secondaryValue: point.secondaryValue
      }
    })
  if (!series.length) {
    return { kind: 'dualBar', empty: true, groups: [], legend: [] }
  }
  const values = series.flatMap((point) => (
    point.secondaryValue != null ? [point.value, point.secondaryValue] : [point.value]
  ))
  const { min, span } = resolveScale(values, 0.1)
  const groups = series.map((point) => {
    const sysHeight = clamp(((point.value - min) / span) * 100, 8, 100)
    const diaValue = point.secondaryValue
    const diaHeight = diaValue == null ? 0 : clamp(((diaValue - min) / span) * 100, 8, 100)
    return {
      label: point.weekday,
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
    legend: [
      { key: 'sys', label: '收缩压', tone: 'sys' },
      { key: 'dia', label: '舒张压', tone: 'dia' }
    ]
  }
}

function buildWeekGaugeChart(weekDays, dayMap) {
  const values = weekDays
    .map((day) => (dayMap.has(day.date) ? dayMap.get(day.date).value : null))
    .filter((v) => v != null)
  const latest = values.length ? values[values.length - 1] : null
  const chart = buildGaugeChart(latest)
  const avg = values.length ? round(values.reduce((sum, v) => sum + v, 0) / values.length, 0) : null
  const scale = resolveScale(values.length ? values : [95], 0.05)
  chart.dayBars = weekDays.map((day) => {
    const point = dayMap.get(day.date)
    if (!point) {
      return { weekday: day.weekday, height: 0, empty: true }
    }
    return {
      weekday: day.weekday,
      height: round(clamp(((point.value - scale.min) / scale.span) * 100, 8, 100), 1),
      empty: false
    }
  })
  chart.avgText = avg == null ? '--' : String(avg)
  chart.daysWithData = values.length
  chart.sideHint = avg == null ? '本周暂无' : `周均 ${avg} · ${values.length} 天`
  return chart
}

function buildWeekBulletChart(weekDays, dayMap) {
  const scaleMin = 40
  const scaleMax = 120
  const values = weekDays
    .map((day) => (dayMap.has(day.date) ? dayMap.get(day.date).value : null))
    .filter((v) => v != null)
  const latest = values.length ? values[values.length - 1] : null
  const chart = buildBulletChart(latest)
  chart.dayMarks = weekDays.map((day) => {
    const point = dayMap.get(day.date)
    if (!point) {
      return { weekday: day.weekday, left: 0, empty: true }
    }
    return {
      weekday: day.weekday,
      left: round(clamp(((point.value - scaleMin) / (scaleMax - scaleMin)) * 100, 0, 100), 1),
      empty: false
    }
  })
  chart.daysWithData = values.length
  chart.sideHint = values.length ? `本周 ${values.length} 天有记录` : '本周暂无'
  return chart
}

function buildWeekPieChart(weekDays, dayMap) {
  const values = weekDays
    .map((day) => (dayMap.has(day.date) ? dayMap.get(day.date).value : null))
    .filter((v) => v != null)
  const avg = values.length ? round(values.reduce((sum, v) => sum + v, 0) / values.length, 1) : null
  const chart = buildPieChart(avg)
  chart.dayBars = weekDays.map((day) => {
    const point = dayMap.get(day.date)
    if (!point) {
      return { weekday: day.weekday, height: 0, empty: true }
    }
    return {
      weekday: day.weekday,
      height: round(clamp((point.value / 12) * 100, 8, 100), 1),
      empty: false
    }
  })
  chart.daysWithData = values.length
  chart.sideHint = avg == null ? '本周暂无' : `周均 ${avg}h · ${values.length} 天`
  return chart
}

/**
 * @param {string} startDate
 * @param {string} endDate
 * @param {Array} trendMetrics
 */
function buildVitalWeekCards(startDate, endDate, trendMetrics) {
  const weekDays = buildWeekDays(startDate, endDate)
  const cards = []
  METRIC_ORDER.forEach((metricType) => {
    const trend = (trendMetrics || []).find(
      (item) => String((item && item.metricType) || '').toUpperCase() === metricType
    )
    const points = trend && Array.isArray(trend.points) ? trend.points : []
    const dayMap = mapPointsByDay(points)
    if (!dayMap.size) return

    const ordered = weekDays.map((day) => dayMap.get(day.date)).filter(Boolean)
    const latest = ordered.length ? ordered[ordered.length - 1] : null
    const chartType = CHART_TYPES[metricType]
    let chart = null
    if (chartType === 'area') chart = buildWeekAreaChart(weekDays, dayMap)
    if (chartType === 'dualBar') chart = buildWeekDualBarChart(weekDays, dayMap)
    if (chartType === 'gauge') chart = buildWeekGaugeChart(weekDays, dayMap)
    if (chartType === 'bullet') chart = buildWeekBulletChart(weekDays, dayMap)
    if (chartType === 'pie') chart = buildWeekPieChart(weekDays, dayMap)

    cards.push({
      metricType,
      chartType,
      label: METRIC_LABELS[metricType] || metricType,
      displayValue: formatDisplay(
        metricType,
        latest && latest.value,
        metricType === 'BP' ? latest && latest.secondaryValue : null
      ),
      unit: (trend && trend.unit) || METRIC_UNITS[metricType] || '',
      sourceText: trend && trend.deviceName ? `来源 · ${trend.deviceName}` : '来源 · 已同步设备',
      trendHint: `${dayMap.size} 天有数据`,
      chart
    })
  })
  return cards
}

module.exports = {
  WEEKDAY_LABELS,
  buildWeekDays,
  buildVitalWeekCards,
  mapPointsByDay
}

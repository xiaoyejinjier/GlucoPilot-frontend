/** 统计页「其它体征一周」：五种互异图；周一至周日固定 7 槽；缺天断开；区分未测/未到。 */

const charts = require('./vital-stat-charts')

const {
  METRIC_ORDER,
  METRIC_LABELS,
  METRIC_UNITS,
  CHART_TYPES,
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

function todayKey(today) {
  if (today) return dateKeyFrom(today) || formatDateKey(new Date())
  return formatDateKey(new Date())
}

/**
 * @param {string} startDate
 * @param {string} endDate
 * @param {string} [today] yyyy-MM-dd，缺省用本地今天
 */
function buildWeekDays(startDate, endDate, today) {
  const start = parseLocalDate(startDate)
  const end = parseLocalDate(endDate)
  if (!start || !end) return []
  const todayStr = todayKey(today)
  const days = []
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate())
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate())
  let index = 0
  while (cursor.getTime() <= last.getTime() && index < 7) {
    const date = formatDateKey(cursor)
    days.push({
      date,
      weekday: WEEKDAY_LABELS[index] || String(index + 1),
      index,
      future: date > todayStr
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

function resolveWeightScale(values) {
  const list = (values || []).filter((v) => v != null && Number.isFinite(v))
  if (!list.length) return { min: 40, max: 120, span: 80 }
  const low = Math.min(...list)
  const high = Math.max(...list)
  const pad = Math.max((high - low) * 0.15, 2)
  let min = Math.floor((low - pad) * 10) / 10
  let max = Math.ceil((high + pad) * 10) / 10
  if (max - min < 4) {
    const mid = (min + max) / 2
    min = round(mid - 2, 1)
    max = round(mid + 2, 1)
  }
  return { min, max, span: Math.max(max - min, 0.1) }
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
      secondaryValue: toNumber(point && point.secondaryValue),
      deviceId: point && point.deviceId != null ? String(point.deviceId) : ''
    })
  })
  return map
}

function slotFlags(day, hasPoint) {
  return {
    empty: !hasPoint,
    future: !!day.future,
    missed: !hasPoint && !day.future
  }
}

/** 周心率：七日日柱（非折线），固定生理纵轴 40–140，缺天断开。 */
function buildWeekDayBarChart(weekDays, dayMap) {
  const present = weekDays.map((day) => dayMap.get(day.date)).filter(Boolean)
  if (!present.length) {
    return { kind: 'dayBar', empty: true, columns: [], yTicks: [], maxLabel: '', minLabel: '' }
  }
  let min = 40
  let max = 140
  const values = present.map((point) => point.value)
  const low = Math.min(...values)
  const high = Math.max(...values)
  if (low < min) min = Math.floor(low - 5)
  if (high > max) max = Math.ceil(high + 5)
  const span = Math.max(max - min, 1)
  const columns = weekDays.map((day) => {
    const point = dayMap.get(day.date)
    const flags = slotFlags(day, !!point)
    if (!point) {
      return {
        weekday: day.weekday,
        valueText: '',
        height: 8,
        empty: true,
        future: flags.future,
        missed: flags.missed,
        stateLabel: flags.future ? '未到' : '未测'
      }
    }
    return {
      weekday: day.weekday,
      valueText: String(Math.round(point.value)),
      height: round(clamp(((point.value - min) / span) * 100, 10, 100), 1),
      empty: false,
      future: false,
      missed: false,
      stateLabel: ''
    }
  })
  const tickCount = 3
  const yTicks = []
  for (let i = 0; i <= tickCount; i += 1) {
    const value = min + (span * i) / tickCount
    const top = 100 - ((value - min) / span) * 100
    yTicks.push({ label: String(round(value, 0)), top: round(top, 2) })
  }
  return {
    kind: 'dayBar',
    empty: false,
    columns,
    yTicks,
    maxLabel: String(max),
    minLabel: String(min)
  }
}

function buildWeekDualBarChart(weekDays, dayMap) {
  const present = weekDays
    .map((day) => dayMap.get(day.date))
    .filter(Boolean)
  if (!present.length) {
    return { kind: 'dualBar', empty: true, groups: [], legend: [] }
  }
  const values = present.flatMap((point) => (
    point.secondaryValue != null ? [point.value, point.secondaryValue] : [point.value]
  ))
  const { min, span } = resolveScale(values, 0.1)
  const groups = weekDays.map((day) => {
    const point = dayMap.get(day.date)
    const flags = slotFlags(day, !!point)
    if (!point) {
      return {
        label: day.weekday,
        sysHeight: 0,
        diaHeight: 0,
        sysText: '',
        diaText: '',
        hasDia: false,
        empty: true,
        future: flags.future,
        missed: flags.missed
      }
    }
    const diaValue = point.secondaryValue
    return {
      label: day.weekday,
      sysHeight: round(clamp(((point.value - min) / span) * 100, 8, 100), 1),
      diaHeight: diaValue == null ? 0 : round(clamp(((diaValue - min) / span) * 100, 8, 100), 1),
      sysText: String(Math.round(point.value)),
      diaText: diaValue == null ? '—' : String(Math.round(diaValue)),
      hasDia: diaValue != null,
      empty: false,
      future: false,
      missed: false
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

function buildDayBars(weekDays, dayMap, heightOf) {
  return weekDays.map((day) => {
    const point = dayMap.get(day.date)
    const flags = slotFlags(day, !!point)
    if (!point) {
      return {
        weekday: day.weekday,
        height: 0,
        empty: true,
        future: flags.future,
        missed: flags.missed,
        stateLabel: flags.future ? '未到' : '未测'
      }
    }
    return {
      weekday: day.weekday,
      height: heightOf(point.value),
      empty: false,
      future: false,
      missed: false,
      stateLabel: ''
    }
  })
}

function buildWeekGaugeChart(weekDays, dayMap) {
  const values = weekDays
    .map((day) => (dayMap.has(day.date) ? dayMap.get(day.date).value : null))
    .filter((v) => v != null)
  const latest = values.length ? values[values.length - 1] : null
  const chart = buildGaugeChart(latest)
  const avg = values.length ? round(values.reduce((sum, v) => sum + v, 0) / values.length, 0) : null
  const scale = resolveScale(values.length ? values : [95], 0.05)
  chart.dayBars = buildDayBars(weekDays, dayMap, (value) => (
    round(clamp(((value - scale.min) / scale.span) * 100, 8, 100), 1)
  ))
  chart.avgText = avg == null ? '--' : String(avg)
  chart.daysWithData = values.length
  chart.sideHint = avg == null ? '本周暂无' : `周均 ${avg} · ${values.length} 天`
  return chart
}

function buildWeekBulletChart(weekDays, dayMap) {
  const values = weekDays
    .map((day) => (dayMap.has(day.date) ? dayMap.get(day.date).value : null))
    .filter((v) => v != null)
  const latest = values.length ? values[values.length - 1] : null
  const scale = resolveWeightScale(values)
  const chart = buildBulletChart(latest, { scaleMin: scale.min, scaleMax: scale.max })
  const count = Math.max(weekDays.length - 1, 1)
  chart.dayMarks = weekDays.map((day, index) => {
    const point = dayMap.get(day.date)
    const flags = slotFlags(day, !!point)
    return {
      weekday: day.weekday,
      left: round((index / count) * 100, 1),
      empty: !point,
      future: flags.future,
      missed: flags.missed,
      hasValue: !!point,
      stateLabel: flags.future ? '未到' : (!point ? '未测' : '')
    }
  })
  chart.daysWithData = values.length
  chart.sideHint = values.length
    ? `本周 ${values.length} 天有记录 · ${chart.rangeText || ''}`
    : '本周暂无'
  return chart
}

function buildWeekPieChart(weekDays, dayMap) {
  const values = weekDays
    .map((day) => (dayMap.has(day.date) ? dayMap.get(day.date).value : null))
    .filter((v) => v != null)
  const latest = values.length ? values[values.length - 1] : null
  const avg = values.length ? round(values.reduce((sum, v) => sum + v, 0) / values.length, 1) : null
  // 扇形与卡面大数字一致：末日有数日的日代表值；周均仅作旁注
  const chart = buildPieChart(latest)
  chart.dayBars = buildDayBars(weekDays, dayMap, (value) => (
    round(clamp((value / 12) * 100, 8, 100), 1)
  ))
  chart.daysWithData = values.length
  chart.sideHint = avg == null ? '本周暂无' : `周均 ${avg}h · ${values.length} 天`
  return chart
}

function buildSourceText(trend, dayMap) {
  const name = trend && trend.deviceName ? String(trend.deviceName) : ''
  const base = name ? `末日来源 · ${name}` : '末日来源 · 已同步设备'
  const ids = new Set()
  dayMap.forEach((point) => {
    if (point.deviceId) ids.add(point.deviceId)
  })
  if (trend && trend.deviceId != null && trend.deviceId !== '') {
    ids.add(String(trend.deviceId))
  }
  if (ids.size >= 2) return `${base} · 本周多设备`
  return base
}

/**
 * @param {string} startDate 展示用自然周起（周一）
 * @param {string} endDate 展示用自然周止（周日，可含未来）
 * @param {Array} trendMetrics
 * @param {string} [today]
 */
function buildVitalWeekCards(startDate, endDate, trendMetrics, today) {
  const weekDays = buildWeekDays(startDate, endDate, today)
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
    // 周心率用日柱，不用折线面积图（日代表值连线易断、不易读）
    const chartType = metricType === 'HR' ? 'dayBar' : CHART_TYPES[metricType]
    let chart = null
    if (chartType === 'dayBar') chart = buildWeekDayBarChart(weekDays, dayMap)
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
      sourceText: buildSourceText(trend, dayMap),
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
  buildWeekDayBarChart,
  mapPointsByDay,
  resolveWeightScale
}

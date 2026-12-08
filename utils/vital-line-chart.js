/** 记录页的固定轮播顺序与折线数据；数值均来自日趋势接口，不用汇总值补造历史。 */
const METRIC_CHARTS = [
  { metricType: 'HR', title: '今日心率折线图', label: '心率', unit: 'bpm', color: '#e16d82' },
  { metricType: 'SLEEP', title: '今日睡眠折线图', label: '睡眠', unit: 'h', color: '#8375c6' },
  { metricType: 'SPO2', title: '今日血氧折线图', label: '血氧', unit: '%', color: '#438acb' },
  { metricType: 'BP', title: '今日血压折线图', label: '血压', unit: 'mmHg', color: '#d58a47' },
  { metricType: 'WEIGHT', title: '今日体重折线图', label: '体重', unit: 'kg', color: '#419c86' }
]

function number(value) {
  if (value == null || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function dayMinute(value) {
  const match = /^\d{4}-\d{2}-\d{2}[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(value || ''))
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59 || Number(match[3] || 0) > 59) return null
  return Number(match[1]) * 60 + Number(match[2]) + Number(match[3] || 0) / 60
}

/** 缺少某类指标也保留轮播位置；空值和非法时间不作为0点绘制。 */
function buildMetricSlides(payload) {
  const metrics = Array.isArray(payload && payload.metrics) ? payload.metrics : []
  return METRIC_CHARTS.map(spec => {
    const metric = metrics.find(item => item && item.metricType === spec.metricType) || {}
    const points = (Array.isArray(metric.points) ? metric.points : []).map(point => ({
      minute: dayMinute(point.recordedAt), value: number(point.value), secondaryValue: number(point.secondaryValue)
    })).filter(point => point.minute != null && point.value != null).sort((a, b) => a.minute - b.minute)
    return { ...spec, points, deviceName: metric.deviceName || '', deviceId: metric.deviceId || '',
      sampleCount: Number(metric.sampleCount) || points.length }
  })
}

/** 画当天00:00～24:00的折线；单点画点，血压共用纵轴分别画收缩压和舒张压。 */
function drawVitalChart(ctx, width, height, chart, translate = value => value) {
  const points = chart.points || []
  const pad = { left: 42, right: 16, top: 24, bottom: 24 }
  const w = width - pad.left - pad.right, h = height - pad.top - pad.bottom
  if (w <= 0 || h <= 0) return
  ctx.clearRect(0, 0, width, height)
  const values = points.flatMap(point => chart.metricType === 'BP' && point.secondaryValue != null
    ? [point.value, point.secondaryValue] : [point.value])
  const low = values.length ? Math.min(...values) : 0
  const high = values.length ? Math.max(...values) : 10
  const span = Math.max(high - low, Math.abs(high) * 0.1, 1)
  const min = Math.max(0, Math.floor((low - span * 0.15) * 10) / 10)
  const max = Math.ceil((high + span * 0.15) * 10) / 10
  ctx.font = '10px sans-serif'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  for (let i = 0; i <= 3; i++) {
    const value = min + (max - min) * i / 3
    const y = pad.top + h - h * i / 3
    ctx.strokeStyle = '#e7edf5'; ctx.lineWidth = 1; ctx.setLineDash([])
    ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(pad.left + w, y); ctx.stroke()
    ctx.fillStyle = '#7b8ba3'
    ctx.fillText(String(Number(value.toFixed(1))), pad.left - 6, y)
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'
  ctx.fillText(chart.unit, pad.left, pad.top - 6)
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'
  for (let hour = 0; hour <= 24; hour += 6) {
    ctx.fillText(String(hour).padStart(2, '0') + ':00', pad.left + hour / 24 * w, height - 6)
  }
  const series = [{ field: 'value', color: chart.color }]
  if (chart.metricType === 'BP') series.push({ field: 'secondaryValue', color: '#7973bd', dashed: true })
  series.forEach(line => {
    const plotted = points.filter(point => point[line.field] != null).map(point => ({
      x: pad.left + point.minute / 1440 * w,
      y: pad.top + h - (point[line.field] - min) / (max - min) * h
    }))
    ctx.strokeStyle = line.color; ctx.lineWidth = 2; ctx.setLineDash(line.dashed ? [4, 3] : [])
    if (plotted.length > 1) {
      ctx.beginPath()
      plotted.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y))
      ctx.stroke()
    }
    ctx.setLineDash([])
    plotted.forEach(point => {
      ctx.beginPath(); ctx.arc(point.x, point.y, 3, 0, Math.PI * 2)
      ctx.fillStyle = line.color; ctx.fill()
    })
  })
  if (!points.length) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#7b8ba3'
    ctx.fillText(translate('暂无今日测量数据'), pad.left + w / 2, pad.top + h / 2)
  }
}

module.exports = { METRIC_CHARTS, buildMetricSlides, drawVitalChart }

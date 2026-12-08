const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const charts = require('../../utils/vital-line-chart')

/** 用可推进的时钟执行真实页面方法，验证轮播和异步数据边界。 */
function harness(fetcher = async () => ({ metrics: [] })) {
  let definition, clock = 0, sequence = 0
  const timers = new Map(), queries = []
  const state = { token: 'account-a', date: '2026-12-08' }
  const root = path.resolve(__dirname, '../..')
  const dependencies = {
    '../../services/api': {
      fetchVitalTrends: (...args) => { queries.push(args); return fetcher(...args) },
      fetchVitalsSummary: async () => ({ metrics: [], devices: [], selectedDeviceId: '' })
    },
    '../../utils/request': { getToken: () => state.token },
    '../../utils/storage': { getTodayKey: () => state.date },
    '../../utils/display': {}, '../../utils/record-window': {}
  }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/ai/ai.js'), 'utf8'), {
    Page: value => { definition = value },
    require: name => dependencies[name] || require(path.resolve(root, 'pages/ai', name)),
    wx: { nextTick: () => {} }, console,
    setTimeout: (fn, delay) => { const id = ++sequence; timers.set(id, { fn, time: clock + delay }); return id },
    clearTimeout: id => timers.delete(id), clearInterval: () => {}
  })
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)), _visible: true }
  page.setData = (values, callback) => { Object.assign(page.data, values); if (callback) callback() }
  page.scheduleChartDraw = () => {}
  const advance = duration => {
    const end = clock + duration
    while (true) {
      const next = [...timers.entries()].filter(([, timer]) => timer.time <= end).sort((a, b) => a[1].time - b[1].time)[0]
      if (!next) break
      clock = next[1].time; timers.delete(next[0]); next[1].fn()
    }
    clock = end
  }
  return { page, state, timers, queries, advance }
}

test('六项指标每4秒循环，切换图表不重复请求数据', async () => {
  const { page, queries, advance, timers } = harness()
  await page.loadMetricTrends(true)
  page.scheduleMetricRotation(); page.scheduleMetricRotation()
  assert.equal(timers.size, 1)
  advance(3999); assert.equal(page.data.metricChartIndex, 0)
  advance(1); assert.equal(page.data.metricChartIndex, 1)
  advance(4 * 4000); assert.equal(page.data.metricChartIndex, 5)
  advance(4000); assert.equal(page.data.metricChartIndex, 0)
  assert.equal(queries.length, 1)
})

test('触摸含多指期间暂停，手动切换结束后重新等待4秒', () => {
  const { page, advance } = harness()
  page.scheduleMetricRotation(); advance(3000)
  page.onMetricTouchStart(); advance(10000)
  assert.equal(page.data.metricChartIndex, 0)
  page.onMetricTouchEnd({ touches: [{}] }); advance(10000)
  assert.equal(page.data.metricChartIndex, 0)
  page.onMetricSwiperChange({ detail: { current: 4 } })
  page.onMetricTouchEnd({ touches: [] }); advance(280)
  page.onMetricAnimationFinish(); advance(3999)
  assert.equal(page.data.metricChartIndex, 4)
  advance(1); assert.equal(page.data.metricChartIndex, 5)
})

test('全部指标按钮和返回入口切换现有汇总页，汇总页不自动切换', () => {
  const { page, advance } = harness()
  page.loadVitalSummary = () => Promise.resolve()
  page.scheduleMetricRotation(); page.onViewAllMetrics(); advance(12000)
  assert.equal(page.data.recordPageIndex, 1)
  assert.equal(page.data.metricChartIndex, 0)
  page.onBackToRecords(); advance(4000)
  assert.equal(page.data.recordPageIndex, 0)
  assert.equal(page.data.metricChartIndex, 1)
})

test('弹窗和后台停止轮播，后台的动画回调不能重启定时器', () => {
  const { page, advance, timers } = harness()
  page.scheduleMetricRotation()
  page.onReminderVisibilityChange({ detail: { visible: true } }); advance(12000)
  assert.equal(page.data.metricChartIndex, 0)
  page.onReminderVisibilityChange({ detail: { visible: false } }); advance(4000)
  assert.equal(page.data.metricChartIndex, 1)
  page.onHide(); page.onMetricAnimationFinish(); advance(12000)
  assert.equal(timers.size, 0)
  assert.equal(page.data.chartPageVisible, false)
  assert.equal(page.data.metricChartIndex, 1)
})

test('内部图表手势不切换汇总页，外部水平滑动和取消手势正确处理', () => {
  const { page } = harness()
  page.loadVitalSummary = () => Promise.resolve()
  const start = { touches: [{ clientX: 300, clientY: 100 }] }
  const end = { changedTouches: [{ clientX: 100, clientY: 100 }] }
  page.onRecordTouchStart(start); page.onMetricTouchStart(); page.onRecordTouchEnd(end)
  assert.equal(page.data.recordPageIndex, 0)
  page.onMetricTouchEnd(); page.onRecordTouchStart(start); page.onRecordTouchCancel(); page.onRecordTouchEnd(end)
  assert.equal(page.data.recordPageIndex, 0)
  page.onRecordTouchStart(start); page.onRecordTouchEnd(end)
  assert.equal(page.data.recordPageIndex, 1)
  page.onRecordTouchStart({ touches: [{ clientX: 100, clientY: 100 }] })
  page.onRecordTouchEnd({ changedTouches: [{ clientX: 100, clientY: 300 }] })
  assert.equal(page.data.recordPageIndex, 1)
})

for (const change of ['account', 'date', 'device', 'hide']) {
  test(`趋势请求未返回时改变${change}，旧响应不能回写`, async () => {
    let resolve
    const { page, state } = harness(() => new Promise(done => { resolve = done }))
    const pending = page.loadMetricTrends(true)
    if (change === 'account') state.token = 'account-b'
    if (change === 'date') state.date = '2026-12-09'
    if (change === 'device') page.data.vitalSelectedDeviceId = '9007199254740993'
    if (change === 'hide') page.onHide()
    resolve({ metrics: [{ metricType: 'HR', points: [{ recordedAt: '2026-12-08T09:00:00', value: 88 }] }] })
    await pending
    assert.equal(page.data.metricSlides[0].points.length, 0)
  })
}

test('设备ID保持字符串精度；请求失败有重试，成功空数据不伪造折线', async () => {
  let fails = true
  const { page, queries } = harness(async () => { if (fails) throw new Error('network'); return { metrics: [] } })
  page.data.vitalSelectedDeviceId = '9007199254740993'
  await page.loadMetricTrends(true)
  assert.equal(page.data.metricTrendStatus, 'error')
  fails = false; await page.onRetryMetricTrends()
  assert.equal(queries[1][1], '9007199254740993')
  assert.equal(page.data.metricTrendStatus, 'ready')
  assert.equal(page.data.metricSlides.length, 5)
  assert.ok(page.data.metricSlides.every(item => item.points.length === 0))
})

test('账号或日期在定时期间改变，旧轮播回调不触发', () => {
  const { page, state, advance } = harness()
  page.scheduleMetricRotation(); state.token = 'other'; advance(4000)
  assert.equal(page.data.metricChartIndex, 0)
  page.scheduleMetricRotation(); state.date = '2026-12-09'; advance(4000)
  assert.equal(page.data.metricChartIndex, 0)
})

test('趋势按实际时间排序，保留零睡眠，丢弃无效时间和数值', () => {
  const slides = charts.buildMetricSlides({ metrics: [{ metricType: 'SLEEP', points: [
    { recordedAt: '2026-12-08T09:00:00', value: '7.5' },
    { recordedAt: '2026-12-08T07:00:00', value: 0 },
    { recordedAt: '2026-12-08T25:00:00', value: 9 },
    { recordedAt: '2026-12-08T08:00:00', value: null }
  ] }] })
  assert.deepEqual(slides[1].points.map(p => p.value), [0, 7.5])
})

test('血压绘制两条真实折线，单个测量画点；空数据没有数据点', () => {
  const calls = []
  const ctx = new Proxy({}, { get: (_, key) => (...args) => calls.push([key, ...args]), set: () => true })
  const bp = charts.buildMetricSlides({ metrics: [{ metricType: 'BP', points: [
    { recordedAt: '2026-12-08T08:00:00', value: 120, secondaryValue: 80 },
    { recordedAt: '2026-12-08T10:00:00', value: 130, secondaryValue: 85 }
  ] }] })[3]
  charts.drawVitalChart(ctx, 320, 120, bp)
  assert.equal(calls.filter(c => c[0] === 'arc').length, 4)
  assert.equal(calls.filter(c => c[0] === 'lineTo').length, 6) // 四条网格线和两条数据线
  assert.ok(calls.some(c => c[0] === 'setLineDash' && c[1].length === 2))
  calls.length = 0
  charts.drawVitalChart(ctx, 320, 120, { ...bp, points: [bp.points[0]] })
  assert.equal(calls.filter(c => c[0] === 'arc').length, 2)
  calls.length = 0
  charts.drawVitalChart(ctx, 320, 120, { ...bp, points: [] })
  assert.equal(calls.filter(c => c[0] === 'arc').length, 0)
  assert.ok(calls.some(c => c[0] === 'fillText' && c[1] === '暂无今日测量数据'))
})

test('同一天同设备并发加载复用请求，汇总设备回退后重新加载正确曲线', async () => {
  const resolves = []
  const { page, queries } = harness(() => new Promise(done => { resolves.push(done) }))
  page.data.vitalSelectedDeviceId = '9007199254740993'
  const first = page.loadMetricTrends()
  assert.equal(first, page.loadMetricTrends())
  assert.equal(queries.length, 1)
  await page.loadVitalSummary(true)
  assert.equal(page.data.vitalSelectedDeviceId, '')
  assert.equal(queries.length, 2)
  assert.equal(queries[1][1], undefined)
  resolves.forEach(resolve => resolve({ metrics: [] }))
  await first
  await page._metricRequest
  assert.equal(page.data.metricTrendStatus, 'ready')
})

test('真实API函数通过统一请求封装携带日期、鉴权和字符串设备ID', async () => {
  const module = { exports: {} }, calls = []
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../../services/api.js'), 'utf8'), {
    module, require: name => name === '../utils/request'
      ? { get: (...args) => { calls.push(args); return Promise.resolve({ metrics: [] }) } } : {}
  })
  await module.exports.fetchVitalTrends('2026-12-08', '9007199254740993')
  assert.equal(calls[0][0], '/vitals/trends')
  assert.equal(calls[0][1].date, '2026-12-08')
  assert.equal(calls[0][1].deviceId, '9007199254740993')
  assert.equal(calls[0][2].auth, true)
  await module.exports.fetchVitalTrends('2026-12-08')
  assert.equal(Object.hasOwn(calls[1][1], 'deviceId'), false)
})

test('体征组件绘制延迟返回时，切换、弹窗、后台和卸载都取消旧Canvas写入', () => {
  for (const boundary of ['inactive', 'blocked', 'hide', 'detached']) {
    let definition, callback, drawn = 0
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../../components/vital-line-chart/vital-line-chart.js'), 'utf8'), {
      Component: value => { definition = value },
      require: name => name.endsWith('vital-line-chart') ? { drawVitalChart: () => { drawn++ } } : { t: value => value },
      wx: { createSelectorQuery: () => ({ in() { return this }, select() { return this }, fields() { return this }, exec(fn) { callback = fn } }), getWindowInfo: () => ({ pixelRatio: 3 }) },
      clearTimeout() {}
    })
    const component = { ...definition.methods, data: { active: true, blocked: false, chart: {} }, _ready: true, _version: 1 }
    component.draw(1, 0)
    if (boundary === 'inactive') component.data.active = false
    if (boundary === 'blocked') component.data.blocked = true
    if (boundary === 'hide') definition.pageLifetimes.hide.call(component)
    if (boundary === 'detached') definition.lifetimes.detached.call(component)
    callback([{ width: 320, height: 120, node: { getContext: () => ({ setTransform() {}, scale() {} }) } }])
    assert.equal(drawn, 0, boundary)
  }
})

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '../..')
const source = fs.readFileSync(path.join(root, 'pages/ai/ai.js'), 'utf8')
const markup = fs.readFileSync(path.join(root, 'pages/ai/ai.wxml'), 'utf8')

function deferred() {
  let resolve
  let reject
  const promise = new Promise((ok, fail) => {
    resolve = ok
    reject = fail
  })
  return { promise, resolve, reject }
}

function createPage() {
  let definition
  const state = { date: '2026-12-08', token: 'test-token' }
  const calls = { glucoseDay: [], reloads: 0, scrollTo: [] }
  const glucoseDayRequests = []
  const itemHeight = 375 / 750 * 72
  const scrollNode = {
    scrollTo(payload) { calls.scrollTo.push(payload) }
  }

  const dependencies = {
    '../../utils/vital-manual': require('../../utils/vital-manual'),
    '../../utils/locales/en': require('../../utils/locales/en'),
    '../../utils/vital-stat-charts': require('../../utils/vital-stat-charts'),
    '../../utils/constants': require('../../utils/constants'),
    '../../services/api': {
      fetchDayBoard: async () => ({ nodes: [] }),
      fetchDayMeals: async () => ({ meals: [] }),
      fetchGlucoseRecords: async () => ({ records: [] }),
      fetchMyDevices: async () => ([
        { id: '1', deviceName: '模拟血糖仪1', deviceCategory: 'BGM' },
        { id: '2', deviceName: '模拟血糖仪2', deviceCategory: 'BGM' }
      ]),
      fetchGlucoseDeviceDay: (recordDate, deviceId) => {
        const request = deferred()
        const entry = { recordDate, deviceId: deviceId || '', ...request }
        calls.glucoseDay.push(entry)
        glucoseDayRequests.push(entry)
        return request.promise
      },
      fetchVitalsSummary: async () => ({ metrics: [], deviceOptions: [], selectedDeviceId: null }),
      fetchVitalTrends: async () => ({ metrics: [] })
    },
    '../../utils/request': { getToken: () => state.token },
    '../../utils/storage': {
      getTodayKey: () => state.date,
      getRecords: () => ({}),
      getRecordCount: () => 0,
      replaceDayRecords() {}
    },
    '../../utils/display': {
      applyDisplayToCurrentPage() {},
      getTheme: () => ({ brand: '#07c160' }),
      getDisplaySettings: () => ({})
    },
    '../../utils/record-window': {
      getNodeRecordWindow: () => ({ locked: true }),
      getRecordWindowHint: () => ''
    },
    '../../utils/glucose-chart': require('../../utils/glucose-chart')
  }

  const timers = []
  vm.runInNewContext(source, {
    getApp: () => ({
      checkLogin: () => true,
      getNavigationGuideToken: () => ''
    }),
    Page: (value) => { definition = value },
    require: (name) => {
      if (!dependencies[name]) throw new Error(name)
      return dependencies[name]
    },
    wx: {
      nextTick: (callback) => callback(),
      getWindowInfo: () => ({ pixelRatio: 2, windowWidth: 375 }),
      getSystemInfoSync: () => ({ windowWidth: 375 }),
      showToast() {},
      createSelectorQuery: () => {
        const rects = []
        let mode = 'rect'
        const api = {
          in() { return this },
          select(selector) {
            this._selector = selector
            return this
          },
          fields() { return this },
          node() {
            mode = 'node'
            return this
          },
          boundingClientRect() {
            mode = 'rect'
            if (this._selector === '.device-picker-item' || String(this._selector || '').startsWith('#device-picker-item-')) {
              rects.push({ top: 200, height: itemHeight })
            } else if (this._selector === '.device-picker-indicator') {
              rects.push({ top: 200, height: itemHeight })
            } else {
              rects.push(null)
            }
            return this
          },
          scrollOffset() {
            mode = 'rect'
            rects.push({ scrollTop: 0 })
            return this
          },
          exec(callback) {
            if (mode === 'node') callback([{ node: scrollNode }])
            else callback(rects.slice())
          }
        }
        return api
      }
    },
    setTimeout: (fn, ms) => {
      const id = timers.length + 1
      timers.push({ id, fn, ms: ms || 0 })
      return id
    },
    clearTimeout(id) {
      const index = timers.findIndex((item) => item.id === id)
      if (index >= 0) timers.splice(index, 1)
    },
    setInterval: () => 2,
    clearInterval() {},
    console: { warn() {} }
  })

  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)) }
  page.setData = function (values, callback) {
    Object.assign(this.data, values)
    if (callback) callback()
  }
  page._visible = true
  const originalReload = page.reloadGlucoseForDevice.bind(page)
  page.reloadGlucoseForDevice = function () {
    calls.reloads += 1
    return originalReload()
  }
  const flushTimers = () => {
    while (timers.length) {
      const batch = timers.splice(0, timers.length)
      batch.forEach((item) => item.fn())
    }
  }
  return { page, calls, glucoseDayRequests, flushTimers, itemHeight }
}

test('切换设备面板用节点 scrollTo 做松手吸附，点选确认', () => {
  assert.match(markup, /catchtap="onDevicePickerItemTap"/)
  assert.match(markup, /上下滑动，松手对齐；点击确认/)
  assert.match(markup, /binddragend="onDevicePickerDragEnd"/)
  assert.match(markup, /bindscrollend="onDevicePickerScrollEnd"/)
  assert.match(markup, /type="list"/)
  assert.match(markup, /enhanced="\{\{true\}\}"/)
  assert.doesNotMatch(markup, /scroll-top=/)
  assert.doesNotMatch(markup, /picker-view/)
  assert.match(source, /scrollDevicePickerTo\(/)
  assert.match(source, /snapDevicePickerToNearest\(/)
  assert.match(source, /node\.scrollTo/)
})

test('滚动停稳后会吸附到最近设备，点选设备2会切换并重载', async () => {
  const { page, calls, glucoseDayRequests, flushTimers, itemHeight } = createPage()
  page.setData({
    glucoseSelectedDeviceId: '1',
    glucoseDeviceOptions: [
      { deviceId: '1', deviceName: '模拟血糖仪1', deviceCategory: 'BGM' },
      { deviceId: '2', deviceName: '模拟血糖仪2', deviceCategory: 'BGM' }
    ]
  })

  await page.openGlucoseDevicePicker()
  flushTimers()
  assert.equal(page.data.devicePickerVisible, true)
  assert.equal(page.data.devicePickerSelectedId, '1')
  assert.equal(page.data.devicePickerFocusId, '1')
  assert.ok(calls.scrollTo.length >= 1)

  page._devicePickerSnapping = false
  page.onDevicePickerScroll({ detail: { scrollTop: itemHeight * 0.6 } })
  flushTimers()
  assert.equal(page.data.devicePickerFocusId, '2')
  const snapped = calls.scrollTo.some((item) => Math.abs(Number(item.top) - itemHeight) < 0.01)
  assert.equal(snapped, true)
  assert.equal(page.data.glucoseSelectedDeviceId, '1')

  page.onDevicePickerItemTap({
    currentTarget: { dataset: { deviceId: '2' } }
  })

  assert.equal(page.data.devicePickerVisible, false)
  assert.equal(page.data.devicePickerSelectedId, '2')
  assert.equal(page.data.glucoseSelectedDeviceId, '2')
  assert.equal(calls.reloads, 1)
  assert.equal(glucoseDayRequests.length, 1)
  assert.equal(glucoseDayRequests[0].deviceId, '2')

  glucoseDayRequests[0].resolve({
    selectedDeviceId: '2',
    deviceOptions: [
      { deviceId: '1', deviceName: '模拟血糖仪1', deviceCategory: 'BGM' },
      { deviceId: '2', deviceName: '模拟血糖仪2', deviceCategory: 'BGM' }
    ],
    nodes: [{
      nodeCode: 'before_breakfast',
      glucoseValue: 6.4,
      recordedAt: '2026-12-08T07:10:00'
    }]
  })
  await Promise.resolve()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(page.data.glucoseSelectedDeviceId, '2')
  assert.equal(page.data.nodes.find((node) => node.id === 'before_breakfast').value, 6.4)
})

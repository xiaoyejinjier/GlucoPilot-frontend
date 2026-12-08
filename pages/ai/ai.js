const { GLUCOSE_NODES, getGlucoseStatus } = require('../../utils/constants')
const { t } = require('../../utils/locales/en')
const {
  fetchDayBoard,
  fetchDayMeals,
  fetchGlucoseRecords,
  fetchGlucoseDeviceDay,
  fetchMyDevices,
  fetchVitalsSummary,
  fetchVitalTrends
} = require('../../services/api')

const VITAL_METRIC_LABELS = {
  BP: '血压',
  HR: '心率',
  SPO2: '血氧',
  WEIGHT: '体重',
  SLEEP: '睡眠'
}

/** 展示用参考区间（仅 UI，非医疗诊断）。 */
const VITAL_BAR_SPECS = {
  BP: { scaleMin: 70, scaleMax: 180, okMin: 90, okMax: 140, hint: '参考 90–140' },
  HR: { scaleMin: 40, scaleMax: 140, okMin: 50, okMax: 100, hint: '参考 50–100' },
  SPO2: { scaleMin: 85, scaleMax: 100, okMin: 95, okMax: 100, hint: '参考 ≥95' },
  SLEEP: { scaleMin: 0, scaleMax: 12, okMin: 7, okMax: 9, hint: '参考 7–9' },
  WEIGHT: { scaleMin: 40, scaleMax: 120, okMin: null, okMax: null, hint: '' }
}

const DEVICE_CATEGORY_LABELS = {
  CGM: '连续血糖',
  BGM: '指尖血糖',
  PUMP: '胰岛素泵',
  PEN: '胰岛素笔',
  BAND: '运动手环',
  WATCH: '智能手表',
  RING: '智能戒指',
  HUB: '数据网关',
  SCALE: '体脂秤',
  BP: '血压计',
  OXIMETER: '血氧仪',
  OTHER: '其他'
}

function clampPercent(value) {
  if (!Number.isFinite(value)) return 0
  if (value < 0) return 0
  if (value > 100) return 100
  return Math.round(value)
}

function parseVitalBarValue(metricType, displayValue) {
  const text = String(displayValue == null ? '' : displayValue).trim()
  if (!text || text === '--') return null
  if (metricType === 'BP') {
    const match = text.match(/(\d+(?:\.\d+)?)\s*[/／]/)
    if (match) return Number(match[1])
    const alone = Number(text)
    return Number.isFinite(alone) ? alone : null
  }
  const num = Number(String(text).replace(/[^\d.-]/g, ''))
  return Number.isFinite(num) ? num : null
}

function buildVitalBar(metricType, displayValue) {
  const spec = VITAL_BAR_SPECS[metricType]
  const value = parseVitalBarValue(metricType, displayValue)
  if (!spec || value == null) {
    return { barPercent: 0, barStatus: 'neutral', barHint: '' }
  }
  const span = spec.scaleMax - spec.scaleMin
  const barPercent = span > 0 ? clampPercent(((value - spec.scaleMin) / span) * 100) : 0
  if (spec.okMin == null || spec.okMax == null) {
    return { barPercent, barStatus: 'neutral', barHint: spec.hint || '' }
  }
  let barStatus = 'ok'
  if (value < spec.okMin) barStatus = 'low'
  else if (value > spec.okMax) barStatus = 'high'
  return { barPercent, barStatus, barHint: spec.hint || '' }
}

function mapVitalMetric(item) {
  const metricType = String((item && item.metricType) || '').toUpperCase()
  const deviceName = (item && item.deviceName) || ''
  const category = String((item && item.deviceCategory) || '').toUpperCase()
  const categoryLabel = DEVICE_CATEGORY_LABELS[category] || ''
  const sourceParts = [deviceName, categoryLabel].filter(Boolean)
  const displayValue = (item && item.displayValue) != null && item.displayValue !== '' ? String(item.displayValue) : '--'
  const bar = buildVitalBar(metricType, displayValue)
  return {
    metricType,
    label: VITAL_METRIC_LABELS[metricType] || metricType || '体征',
    displayValue,
    unit: (item && item.unit) || '',
    recordedAt: (item && item.recordedAt) || '',
    deviceId: (item && item.deviceId) || '',
    deviceName,
    deviceCategory: category,
    sourceText: sourceParts.length ? ('来源 · ' + sourceParts.join(' · ')) : '来源 · 已同步设备',
    barPercent: bar.barPercent,
    barStatus: bar.barStatus,
    barHint: bar.barHint
  }
}
const { getToken } = require('../../utils/request')
const { getTodayKey, getRecords, replaceDayRecords } = require('../../utils/storage')
const { applyDisplayToCurrentPage, getTheme, getDisplaySettings } = require('../../utils/display')
const { getNodeRecordWindow, getRecordWindowHint } = require('../../utils/record-window')
const { hasMeasuredGlucose, getRecommendedPrediction, getChartPointDetails, drawPredictionSeries,
  PREDICTION_COLOR, getTouchPosition, findChartPoint } = require('../../utils/glucose-chart')
const { METRIC_CHARTS, buildMetricSlides } = require('../../utils/vital-line-chart')

const METRIC_ROTATION_MS = 4000

const HUNGER_LEVEL_TEXT = ['', '饱腹', '一般', '微饿']

function gesturePosition(touch) {
  return getTouchPosition(touch) || (touch && Number.isFinite(touch.clientX) && Number.isFinite(touch.clientY)
    ? { x: touch.clientX, y: touch.clientY } : null)
}

function settled(promise) {
  return promise
    .then((value) => ({ value }))
    .catch((error) => ({ error }))
}

Page({
  data: {
    displayStyle: '',
    nodes: [],
    recordCount: 0,
    /** 六个实测和三个已保存正餐，共九时段。 */
    glucoseTotalNodes: 9,
    timeRuleHint: '',
    selectedChartNodeId: '',
    chartSelection: null,
    noticeVisible: false,
    navigationGuideVisible: false,
    recordPageIndex: 0,
    hasBoundDevices: false,
    glucoseSelectedDeviceId: '',
    glucoseDeviceOptions: [],
    vitalMetrics: [],
    vitalDeviceOptions: [],
    vitalSelectedDeviceId: '',
    vitalLoading: false,
    vitalLoadFailed: false,
    devicePickerVisible: false,
    devicePickerMode: 'glucose',
    devicePickerOptions: [],
    devicePickerSelectedId: '',
    devicePickerFocusId: '',
    metricChartIndex: 0,
    metricChartTitle: '今日血糖折线图',
    metricChartLabel: '血糖',
    metricSlides: buildMetricSlides(),
    metricTrendStatus: 'loading',
    chartPageVisible: false
  },

  onShow() {
    this._visible = true
    const app = getApp()
    if (typeof app.checkLogin === 'function' && !app.checkLogin()) { this._visible = false; return }
    const accountChanged = this._metricAccount !== getToken()
    this._metricAccount = getToken()
    this.setData({
      ...(accountChanged ? { vitalSelectedDeviceId: '', vitalMetrics: [], metricSlides: buildMetricSlides() } : {}),
      navigationGuideVisible: !!(app.getNavigationGuideToken && app.getNavigationGuideToken()),
      // 每次进入先回到最新汇览数据源，避免上次选中空设备后曲线一直空白。
      glucoseSelectedDeviceId: '',
      devicePickerVisible: false,
      chartPageVisible: true
    })
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 0 })
      if (this.getTabBar().refreshGuide) this.getTabBar().refreshGuide()
    }
    applyDisplayToCurrentPage()
    // 先用本地缓存立即渲染，再用数据库中的当天记录校准页面。
    this.loadData()
    this.refreshBoundDevices()
    this.syncTodayFromServer()
    this.loadMetricTrends(true)
    this.scheduleMetricRotation()
    if (this.data.recordPageIndex === 1) this.loadVitalSummary()
    this.startRecordWindowTimer()
  },

  onReady() {
    if (this.getTabBar && this.getTabBar() && this.getTabBar().refreshGuide) this.getTabBar().refreshGuide()
    if (this.data.recordPageIndex === 0) this.scheduleChartDraw(this.data.nodes)
    this.scheduleMetricRotation()
  },

  onNavigationGuideComplete() {
    this.setData({ navigationGuideVisible: false }, () => {
      if (this.data.recordPageIndex === 0) this.scheduleChartDraw(this.data.nodes)
      this.scheduleMetricRotation()
    })
  },

  onHide() {
    this._visible = false
    this.stopMetricCarousel()
    this._syncVersion = (this._syncVersion || 0) + 1
    this._chartGeometry = null
    this._chartTouch = null
    this.stopRecordWindowTimer()
    this.cancelChartDraw()
    if (this.data.devicePickerVisible) this.setData({ devicePickerVisible: false })
  },

  onUnload() {
    this._visible = false
    this.stopMetricCarousel()
    this._syncVersion = (this._syncVersion || 0) + 1
    this._chartGeometry = null
    this._chartTouch = null
    this.stopRecordWindowTimer()
    this.cancelChartDraw()
  },

  onResize() {
    if (this.data.recordPageIndex === 0) this.scheduleChartDraw(this.data.nodes)
  },

  onAddDevice() { wx.navigateTo({ url: '/pages/device-add/device-add' }) },

  refreshBoundDevices() {
    const token = getToken()
    if (!token) {
      this.setData({ hasBoundDevices: false })
      return Promise.resolve([])
    }
    return fetchMyDevices()
      .then((list) => {
        const devices = Array.isArray(list) ? list : []
        this._boundDevices = devices
        this.setData({ hasBoundDevices: devices.length > 0 })
        return devices
      })
      .catch((err) => {
        this._boundDevices = []
        this.setData({ hasBoundDevices: false })
        if (err && err.code !== 40100) console.warn('加载已绑定设备失败', err)
        return []
      })
  },

  onDeviceEntryTap() {
    if (!this.data.hasBoundDevices) {
      this.onAddDevice()
      return
    }
    if (this.data.recordPageIndex === 1) {
      this.openVitalDevicePicker()
      return
    }
    this.openGlucoseDevicePicker()
  },

  labelText(zh) {
    return t(zh, this.data.locale) || zh
  },

  noop() {},

  /** 轮播只在记录首屏可见且没有遮罩/触摸时运行，每次交互后重新等待4秒。 */
  scheduleMetricRotation() {
    this.cancelMetricRotation()
    if (this._visible === false || this.data.recordPageIndex !== 0 || this._metricTouching
      || this.data.noticeVisible || this.data.navigationGuideVisible || this.data.devicePickerVisible) return
    const token = getToken(), date = getTodayKey()
    this._metricTimer = setTimeout(() => {
      this._metricTimer = null
      if (this._visible === false || this._metricTouching || this.data.recordPageIndex !== 0
        || token !== getToken() || date !== getTodayKey()
        || this.data.noticeVisible || this.data.navigationGuideVisible || this.data.devicePickerVisible) return
      this.changeMetricChart((this.data.metricChartIndex + 1) % (METRIC_CHARTS.length + 1))
    }, METRIC_ROTATION_MS)
  },

  cancelMetricRotation() {
    if (this._metricTimer) clearTimeout(this._metricTimer)
    this._metricTimer = null
  },

  stopMetricCarousel() {
    this.cancelMetricRotation()
    this._metricTouching = false
    this._metricSyncVersion = (this._metricSyncVersion || 0) + 1
    this.setData({ chartPageVisible: false })
  },

  onMetricTouchStart() {
    this._metricTouching = true
    this._recordTouch = null
    this.cancelMetricRotation()
  },

  onMetricTouchEnd(e) {
    if (e && e.touches && e.touches.length > 0) return
    this._metricTouching = false
    this.scheduleMetricRotation()
  },

  onMetricSwiperChange(e) { this.changeMetricChart(Number(e.detail.current)) },
  onMetricAnimationFinish() { this.scheduleMetricRotation() },

  changeMetricChart(index) {
    if (!Number.isInteger(index) || index < 0 || index > METRIC_CHARTS.length) return
    const spec = METRIC_CHARTS[index - 1]
    this.cancelChartDraw()
    this._chartGeometry = null
    this._chartTouch = null
    this._chartTapVersion = (this._chartTapVersion || 0) + 1
    this.setData({ metricChartIndex: index, metricChartTitle: spec ? spec.title : '今日血糖折线图',
      metricChartLabel: spec ? spec.label : '血糖', chartSelection: null, selectedChartNodeId: '' }, () => {
      if (index === 0) this.scheduleChartDraw(this.data.nodes)
      this.scheduleMetricRotation()
    })
  },

  onMetricDotTap(e) { this.changeMetricChart(Number(e.currentTarget.dataset.index)) },

  /** 内层轮播停止事件冒泡；其余区域仍支持原先左右切换记录/体征页。 */
  onRecordTouchStart(e) {
    const touches = e.touches || []
    this._recordTouch = touches.length === 1 ? gesturePosition(touches[0]) : null
  },
  onRecordTouchEnd(e) {
    const start = this._recordTouch
    this._recordTouch = null
    const touches = e.changedTouches || []
    const end = touches.length === 1 ? gesturePosition(touches[0]) : null
    if (!start || !end || this.data.devicePickerVisible || this.data.noticeVisible) return
    const dx = end.x - start.x, dy = end.y - start.y
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return
    this.onRecordSwiperChange({ detail: { current: dx < 0 ? 1 : 0 } })
  },
  onRecordTouchCancel() { this._recordTouch = null },
  onViewAllMetrics() { this.onRecordSwiperChange({ detail: { current: 1 } }) },
  onBackToRecords() { this.onRecordSwiperChange({ detail: { current: 0 } }) },
  onRecordDotTap(e) { this.onRecordSwiperChange({ detail: { current: Number(e.currentTarget.dataset.index) } }) },

  /** 日趋势一次加载供五张图复用；账号、日期、设备变化后旧响应不能回写。 */
  loadMetricTrends(force) {
    const token = getToken(), date = getTodayKey(), device = this.data.vitalSelectedDeviceId || ''
    const key = token + '|' + date + '|' + device
    if (!token) {
      this._metricSyncVersion = (this._metricSyncVersion || 0) + 1
      this.setData({ metricSlides: buildMetricSlides(), metricTrendStatus: 'ready' })
      return Promise.resolve()
    }
    if (!force && key === this._metricCacheKey && this.data.metricTrendStatus === 'ready') return Promise.resolve()
    if (!force && key === this._metricCacheKey && this.data.metricTrendStatus === 'loading' && this._metricRequest) return this._metricRequest
    this._metricCacheKey = key
    const version = (this._metricSyncVersion || 0) + 1
    this._metricSyncVersion = version
    this.setData({ metricSlides: buildMetricSlides(), metricTrendStatus: 'loading' })
    const current = () => version === this._metricSyncVersion && this._visible !== false
      && getToken() === token && getTodayKey() === date && (this.data.vitalSelectedDeviceId || '') === device
    this._metricRequest = fetchVitalTrends(date, device || undefined).then(payload => {
      if (current()) this.setData({ metricSlides: buildMetricSlides(payload), metricTrendStatus: 'ready' })
    }).catch(() => {
      if (current()) this.setData({ metricSlides: buildMetricSlides(), metricTrendStatus: 'error' })
    })
    return this._metricRequest
  },
  onRetryMetricTrends() { return this.loadMetricTrends(true) },

  mapBoundDevicesFallback() {
    return (this._boundDevices || []).map((device) => ({
      deviceId: String(device.id || ''),
      deviceName: device.deviceName || '未命名设备',
      deviceCategory: String(device.deviceCategory || '').toUpperCase()
    })).filter((device) => device.deviceId)
  },

  ensureGlucoseDeviceOptions() {
    if ((this.data.glucoseDeviceOptions || []).length) {
      return Promise.resolve(this.data.glucoseDeviceOptions)
    }
    const recordDate = getTodayKey()
    return fetchGlucoseDeviceDay(recordDate)
      .then((payload) => {
        const options = (payload.deviceOptions || []).map((device) => ({
          deviceId: String(device.deviceId || ''),
          deviceName: device.deviceName || '未命名设备',
          deviceCategory: String(device.deviceCategory || '').toUpperCase()
        })).filter((device) => device.deviceId)
        const next = options.length ? options : this.mapBoundDevicesFallback()
        this.setData({ glucoseDeviceOptions: next })
        return next
      })
      .catch(() => {
        const fallback = this.mapBoundDevicesFallback()
        this.setData({ glucoseDeviceOptions: fallback })
        return fallback
      })
  },

  devicePickerItemHeightPx() {
    if (this._devicePickerItemPx) return this._devicePickerItemPx
    const info = (wx.getWindowInfo && wx.getWindowInfo()) || wx.getSystemInfoSync() || {}
    const width = Number(info.windowWidth) || 375
    this._devicePickerItemPx = width / 750 * 72
    return this._devicePickerItemPx
  },

  clearDevicePickerTimers() {
    if (this._devicePickerFocusTimer) {
      clearTimeout(this._devicePickerFocusTimer)
      this._devicePickerFocusTimer = null
    }
    if (this._devicePickerSnapTimer) {
      clearTimeout(this._devicePickerSnapTimer)
      this._devicePickerSnapTimer = null
    }
    if (this._devicePickerSnapUnlockTimer) {
      clearTimeout(this._devicePickerSnapUnlockTimer)
      this._devicePickerSnapUnlockTimer = null
    }
  },

  /** enhanced scroll-view 用节点 scrollTo，才能真正松手吸附。 */
  scrollDevicePickerTo(scrollTop, animated, callback) {
    const nextTop = Math.max(0, Number(scrollTop) || 0)
    this._devicePickerSnapping = true
    this._devicePickerLastScrollTop = nextTop
    const done = () => {
      if (this._devicePickerSnapUnlockTimer) clearTimeout(this._devicePickerSnapUnlockTimer)
      this._devicePickerSnapUnlockTimer = setTimeout(() => {
        this._devicePickerSnapUnlockTimer = null
        this._devicePickerSnapping = false
        if (callback) callback(nextTop)
      }, animated ? 260 : 40)
    }
    wx.createSelectorQuery().in(this).select('.device-picker-list').node().exec((res) => {
      const node = res && res[0] && res[0].node
      if (node && typeof node.scrollTo === 'function') {
        node.scrollTo({ top: nextTop, animated: !!animated })
      }
      done()
    })
  },

  resolveDevicePickerIndex(scrollTop) {
    const itemPx = this.devicePickerItemHeightPx()
    const list = this.data.devicePickerOptions || []
    if (!list.length || !itemPx) return 0
    return Math.max(0, Math.min(list.length - 1, Math.round(Number(scrollTop || 0) / itemPx)))
  },

  resolveDevicePickerFocus(scrollTop) {
    const list = this.data.devicePickerOptions || []
    const index = this.resolveDevicePickerIndex(scrollTop)
    const focusId = String((list[index] && list[index].deviceId) || '')
    if (!focusId || focusId === String(this.data.devicePickerFocusId || '')) return index
    this.setData({ devicePickerFocusId: focusId })
    return index
  },

  /** 实测校正行高，并把中间框对准文字正中。 */
  calibrateDevicePickerMetrics(index) {
    return new Promise((resolve) => {
      const query = wx.createSelectorQuery().in(this)
      query.select('.device-picker-item').boundingClientRect()
      query.select('.device-picker-indicator').boundingClientRect()
      query.select('#device-picker-item-' + index).boundingClientRect()
      query.select('.device-picker-list').scrollOffset()
      query.exec((res) => {
        const item = res && res[0]
        const indicator = res && res[1]
        const focusItem = res && res[2]
        const scroll = res && res[3]
        if (item && item.height > 0) this._devicePickerItemPx = item.height
        if (!indicator || !focusItem || !scroll) {
          resolve(false)
          return
        }
        const delta = (focusItem.top + focusItem.height / 2) - (indicator.top + indicator.height / 2)
        if (Math.abs(delta) < 0.6) {
          resolve(true)
          return
        }
        this.scrollDevicePickerTo(scroll.scrollTop + delta, true, () => resolve(true))
      })
    })
  },

  scheduleDevicePickerSnap(scrollTop) {
    if (this._devicePickerSnapping) return
    const top = scrollTop == null ? this._devicePickerLastScrollTop : scrollTop
    if (this._devicePickerSnapTimer) clearTimeout(this._devicePickerSnapTimer)
    this._devicePickerSnapTimer = setTimeout(() => {
      this._devicePickerSnapTimer = null
      if (this._devicePickerSnapping || !this.data.devicePickerVisible) return
      this.snapDevicePickerToNearest(top)
    }, 80)
  },

  /** 滚动停稳后吸附到最近一项，避免停在两格中间。 */
  snapDevicePickerToNearest(scrollTop) {
    if (this._devicePickerSnapping) return
    const list = this.data.devicePickerOptions || []
    if (!list.length) return
    const currentTop = Number(scrollTop == null ? this._devicePickerLastScrollTop : scrollTop) || 0
    const itemPx = this.devicePickerItemHeightPx()
    const index = this.resolveDevicePickerIndex(currentTop)
    const focusId = String((list[index] && list[index].deviceId) || '')
    const targetTop = index * itemPx
    if (focusId && focusId !== String(this.data.devicePickerFocusId || '')) {
      this.setData({ devicePickerFocusId: focusId })
    }
    const finish = () => {
      this.calibrateDevicePickerMetrics(index)
    }
    if (Math.abs(currentTop - targetTop) < 0.8) {
      finish()
      return
    }
    this.scrollDevicePickerTo(targetTop, true, finish)
  },

  showDevicePicker(mode, options, selectedDeviceId) {
    const list = (options || []).filter((device) => device && device.deviceId)
    if (!list.length) {
      wx.showToast({ title: this.labelText('暂无可用设备'), icon: 'none' })
      return
    }
    const selectedId = String(selectedDeviceId || '')
    let index = list.findIndex((device) => String(device.deviceId) === selectedId)
    if (index < 0) index = 0
    const focusId = String(list[index].deviceId || '')
    this._devicePickerLastScrollTop = index * this.devicePickerItemHeightPx()
    this.clearDevicePickerTimers()
    this._devicePickerSnapping = false
    this.setData({
      devicePickerVisible: true,
      devicePickerMode: mode,
      devicePickerOptions: list,
      devicePickerSelectedId: selectedId && list.some((device) => String(device.deviceId) === selectedId) ? selectedId : '',
      devicePickerFocusId: focusId
    }, () => {
      // 先滚到目标项，再按真实布局把框对准文字中心。
      this.scrollDevicePickerTo(this._devicePickerLastScrollTop, false, () => {
        this.calibrateDevicePickerMetrics(index)
      })
      this.scheduleMetricRotation()
    })
  },

  applyPickedDevice(mode, deviceId) {
    const id = String(deviceId || '')
    if (!id) return
    if (mode === 'vital') {
      if (id === String(this.data.vitalSelectedDeviceId || '')) return
      this.setData({ vitalSelectedDeviceId: id }, () => this.loadVitalSummary(true))
      return
    }
    if (id === String(this.data.glucoseSelectedDeviceId || '')) return
    this.setData({ glucoseSelectedDeviceId: id }, () => this.reloadGlucoseForDevice())
  },

  openGlucoseDevicePicker() {
    this.ensureGlucoseDeviceOptions().then((options) => {
      this.showDevicePicker('glucose', options, this.data.glucoseSelectedDeviceId)
    })
  },

  openVitalDevicePicker() {
    const show = (options) => {
      this.showDevicePicker('vital', options, this.data.vitalSelectedDeviceId)
    }
    if ((this.data.vitalDeviceOptions || []).length) {
      show(this.data.vitalDeviceOptions)
      return
    }
    this.loadVitalSummary(true).then(() => {
      const options = (this.data.vitalDeviceOptions || []).length
        ? this.data.vitalDeviceOptions
        : this.mapBoundDevicesFallback()
      show(options)
    })
  },

  closeDevicePicker() {
    this.clearDevicePickerTimers()
    this._devicePickerSnapping = false
    if (!this.data.devicePickerVisible) return
    this.setData({ devicePickerVisible: false }, () => {
      this.scheduleMetricRotation()
      this.scheduleChartDraw(this.data.nodes)
    })
  },

  onDevicePickerScroll(e) {
    const scrollTop = e && e.detail ? Number(e.detail.scrollTop || 0) : 0
    this._devicePickerLastScrollTop = scrollTop
    if (this._devicePickerSnapping) return
    if (this._devicePickerFocusTimer) clearTimeout(this._devicePickerFocusTimer)
    this._devicePickerFocusTimer = setTimeout(() => {
      this._devicePickerFocusTimer = null
      this.resolveDevicePickerFocus(this._devicePickerLastScrollTop)
    }, 16)
    // 惯性停稳后也会停 scroll，用短防抖实现可靠松手吸附。
    this.scheduleDevicePickerSnap(scrollTop)
  },

  onDevicePickerDragEnd(e) {
    if (this._devicePickerSnapping) return
    const scrollTop = e && e.detail && e.detail.scrollTop != null
      ? Number(e.detail.scrollTop)
      : this._devicePickerLastScrollTop
    this.scheduleDevicePickerSnap(scrollTop)
  },

  onDevicePickerScrollEnd(e) {
    if (this._devicePickerSnapping) return
    const scrollTop = e && e.detail && e.detail.scrollTop != null
      ? Number(e.detail.scrollTop)
      : this._devicePickerLastScrollTop
    this.scheduleDevicePickerSnap(scrollTop)
  },

  /** 点选设备后立即切换并关闭面板；滑动松手吸附到最近一项。 */
  onDevicePickerItemTap(e) {
    const deviceId = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.deviceId) || '')
    if (!deviceId) return
    const mode = this.data.devicePickerMode
    this.clearDevicePickerTimers()
    this.setData({
      devicePickerSelectedId: deviceId,
      devicePickerFocusId: deviceId,
      devicePickerVisible: false
    }, () => {
      this.applyPickedDevice(mode, deviceId)
      this.scheduleMetricRotation()
      this.scheduleChartDraw(this.data.nodes)
    })
  },

  reloadGlucoseForDevice() {
    const token = getToken()
    if (!token) return Promise.resolve()
    const recordDate = getTodayKey()
    const deviceId = this.data.glucoseSelectedDeviceId || ''
    const syncVersion = (this._syncVersion || 0) + 1
    this._syncVersion = syncVersion
    if (!deviceId) {
      return this.syncTodayFromServerLatest()
    }
    return Promise.all([
      settled(fetchGlucoseDeviceDay(recordDate, deviceId)),
      settled(fetchDayMeals(recordDate))
    ]).then(([deviceResult, mealResult]) => {
      if (syncVersion !== this._syncVersion || this._visible === false || recordDate !== getTodayKey() || getToken() !== token) return
      if (!deviceResult.value) {
        if (deviceResult.error && deviceResult.error.code !== 40100) {
          console.warn('按设备加载血糖失败', deviceResult.error)
          wx.showToast({ title: this.labelText('加载失败，请重试'), icon: 'none' })
        }
        return
      }
      this.applyGlucoseDeviceDay(deviceResult.value, mealResult.value || null, recordDate)
    })
  },

  applyGlucoseDeviceDay(deviceDay, mealDay, recordDate) {
    const day = recordDate || getTodayKey()
    const now = new Date()
    const options = (deviceDay.deviceOptions || []).map((device) => ({
      deviceId: String(device.deviceId || ''),
      deviceName: device.deviceName || '未命名设备',
      deviceCategory: String(device.deviceCategory || '').toUpperCase()
    }))
    const glucoseByNode = {}
    ;(deviceDay.nodes || []).forEach((node) => {
      if (!node || !node.nodeCode) return
      glucoseByNode[node.nodeCode] = node
    })
    const mealByNode = {}
    ;((mealDay && mealDay.meals) || []).forEach((meal) => {
      mealByNode[meal.nodeCode] = meal
    })
    // 正餐仍写入本地缓存；实测点仅展示所选设备快照，避免盖掉「最新汇览」缓存。
    if (mealDay) {
      const cached = getRecords(day)
      const records = { ...cached }
      GLUCOSE_NODES.filter((node) => node.isMeal).forEach((node) => delete records[node.id])
      ;(mealDay.meals || []).forEach((meal) => {
        records[meal.nodeCode] = {
          id: meal.id,
          type: 'meal',
          foods: meal.foodsText || '',
          carbs: meal.carbsG,
          hunger: HUNGER_LEVEL_TEXT[meal.hungerLevel] || '',
          predictedGlucose: meal.predictNow,
          suggestedGlucose: meal.predictSuggest,
          supplement: meal.supplementText || '',
          imageUrl: meal.mediaUrl || ''
        }
      })
      replaceDayRecords(day, records)
    }
    this._displayRecordDate = day
    this._chartTapVersion = (this._chartTapVersion || 0) + 1
    this._chartTouch = null
    const nodes = GLUCOSE_NODES.map((n) => {
      if (n.isMeal) {
        const meal = mealByNode[n.id]
        return {
          ...n,
          ...getNodeRecordWindow(n.id, now),
          value: null,
          predictionValue: meal ? meal.predictSuggest : null,
          recordedAt: '',
          sourceType: undefined,
          remark: '',
          status: getGlucoseStatus(null),
          hasRecord: !!meal
        }
      }
      const row = glucoseByNode[n.id]
      const raw = row && row.glucoseValue != null ? row.glucoseValue : null
      const value = raw == null || raw === '' ? null : Number(raw)
      return {
        ...n,
        ...getNodeRecordWindow(n.id, now),
        value: Number.isFinite(value) ? value : null,
        predictionValue: null,
        recordedAt: row && row.recordedAt ? row.recordedAt : '',
        sourceType: 'DEVICE',
        remark: '',
        status: getGlucoseStatus(Number.isFinite(value) ? value : null),
        hasRecord: Number.isFinite(value)
      }
    })
    const measuredCount = nodes.filter((node) => !node.isMeal && hasMeasuredGlucose(node)).length
    if (!measuredCount) {
      // 选中设备但当日无 device_sync_sample 时，勿把曲线清空成空轴。
      wx.showToast({ title: this.labelText('该设备今日暂无血糖快照'), icon: 'none' })
      this.setData({ glucoseSelectedDeviceId: '', glucoseDeviceOptions: options }, () => {
        this.syncTodayFromServerLatest()
      })
      return
    }
    const selected = nodes.find((node) => node.id === this.data.selectedChartNodeId)
    const chartSelection = getChartPointDetails(selected)
    this.setData({
      nodes,
      chartSelection,
      selectedChartNodeId: chartSelection ? chartSelection.nodeId : '',
      recordCount: nodes.filter((node) => (node.isMeal ? node.hasRecord : hasMeasuredGlucose(node))).length,
      glucoseTotalNodes: 9,
      timeRuleHint: getRecordWindowHint(now),
      glucoseDeviceOptions: options,
      glucoseSelectedDeviceId: deviceDay.selectedDeviceId ? String(deviceDay.selectedDeviceId) : (this.data.glucoseSelectedDeviceId || '')
    }, () => this.scheduleChartDraw(nodes))
  },

  onOpenStats() {
    if (this._openingStats) return
    this._openingStats = true
    wx.navigateTo({ url: '/pages/stats/stats', complete: () => { this._openingStats = false } })
  },

  onReminderVisibilityChange(e) {
    const visible = !!e.detail.visible
    this._chartGeometry = null
    this._chartTouch = null
    this._chartTapVersion = (this._chartTapVersion || 0) + 1
    this.cancelChartDraw()
    this.setData({ noticeVisible: visible }, () => {
      this.scheduleMetricRotation()
      if (!visible && this._visible !== false && this.data.recordPageIndex === 0) {
        this.scheduleChartDraw(this.data.nodes)
      }
    })
  },

  onRecordSwiperChange(e) {
    const index = Number(e.detail && e.detail.current)
    const recordPageIndex = Number.isFinite(index) ? index : 0
    this._chartGeometry = null
    this._chartTouch = null
    this._chartTapVersion = (this._chartTapVersion || 0) + 1
    this.cancelChartDraw()
    this.setData({
      recordPageIndex,
      chartSelection: null,
      selectedChartNodeId: ''
    }, () => {
      this.scheduleMetricRotation()
      if (recordPageIndex === 1) {
        this.loadVitalSummary()
        return
      }
      if (this._visible !== false) this.scheduleChartDraw(this.data.nodes)
    })
  },

  onRetryVitals() {
    return this.loadVitalSummary(true)
  },

  loadVitalSummary(force) {
    const token = getToken()
    if (!token) {
      this.setData({
        vitalMetrics: [],
        vitalDeviceOptions: [],
        vitalSelectedDeviceId: '',
        vitalLoading: false,
        vitalLoadFailed: false
      })
      return Promise.resolve()
    }
    if (!force && this.data.vitalLoading) return Promise.resolve()
    const recordDate = getTodayKey()
    const selectedDeviceId = this.data.vitalSelectedDeviceId || ''
    const syncVersion = (this._vitalSyncVersion || 0) + 1
    this._vitalSyncVersion = syncVersion
    this.setData({ vitalLoading: true, vitalLoadFailed: false })
    return fetchVitalsSummary(recordDate, selectedDeviceId || undefined)
      .then((payload) => {
        if (syncVersion !== this._vitalSyncVersion || this._visible === false || getToken() !== token || recordDate !== getTodayKey()) return
        const metrics = Array.isArray(payload.metrics) ? payload.metrics.map(mapVitalMetric) : []
        const devices = (payload.devices || []).map((device) => {
          const category = String(device.deviceCategory || '').toUpperCase()
          return {
            deviceId: String(device.deviceId || ''),
            deviceName: device.deviceName || '未命名设备',
            deviceCategory: category,
            categoryLabel: DEVICE_CATEGORY_LABELS[category] || category || '设备'
          }
        })
        const nextDeviceId = payload.selectedDeviceId ? String(payload.selectedDeviceId) : ''
        this.setData({
          vitalMetrics: metrics,
          vitalDeviceOptions: devices,
          vitalSelectedDeviceId: nextDeviceId,
          vitalLoading: false,
          vitalLoadFailed: false
        }, () => {
          if (nextDeviceId !== selectedDeviceId) this.loadMetricTrends(true)
        })
      })
      .catch((err) => {
        if (syncVersion !== this._vitalSyncVersion || this._visible === false || getToken() !== token || recordDate !== getTodayKey()) return
        this.setData({ vitalMetrics: [], vitalLoading: false, vitalLoadFailed: true })
        if (err && err.code !== 40100) console.warn('加载体征汇总失败', err)
      })
  },

  syncTodayFromServer() {
    if (this.data.glucoseSelectedDeviceId) {
      return this.reloadGlucoseForDevice()
    }
    return this.syncTodayFromServerLatest()
  },

  syncTodayFromServerLatest() {
    const token = getToken()
    if (!token) return Promise.resolve()

    const recordDate = getTodayKey()
    const syncVersion = (this._syncVersion || 0) + 1
    this._syncVersion = syncVersion
    return Promise.all([
      settled(fetchDayBoard(recordDate)),
      settled(fetchDayMeals(recordDate)),
      settled(fetchGlucoseRecords({ startDate: recordDate, endDate: recordDate, pageSize: 100 })),
      settled(fetchGlucoseDeviceDay(recordDate))
    ])
      .then(([boardResult, mealResult, glucoseResult, deviceDayResult]) => {
        if (syncVersion !== this._syncVersion || this._visible === false || recordDate !== getTodayKey() || getToken() !== token) return
        const cached = getRecords(recordDate)
        const records = { ...cached }

        // 两类接口分别覆盖自己的节点；其中一个接口失败时，另一类缓存仍可保留并展示。
        if (glucoseResult.value && Array.isArray(glucoseResult.value.records)) {
          GLUCOSE_NODES.filter((node) => !node.isMeal).forEach((node) => delete records[node.id])
          glucoseResult.value.records.forEach((record) => {
            const node = GLUCOSE_NODES.find((item) => item.id === record.nodeCode && !item.isMeal)
            if (!node || (record.recordDate && record.recordDate !== recordDate)) return
            records[node.id] = { id: record.id, value: record.value, type: 'glucose',
              recordedAt: record.recordedAt || '', sourceType: record.sourceType,
              remark: record.remark || '' }
          })
        } else if (boardResult.value && Array.isArray(boardResult.value.nodes) && boardResult.value.nodes.length) {
          // 旧后端可能返回缺少 nodes 的看板体；nodes 为空时不得清空本地血糖缓存。
          GLUCOSE_NODES.filter((node) => !node.isMeal).forEach((node) => delete records[node.id])
          ;(boardResult.value.nodes).forEach((node) => {
            if (!node.hasRecord || node.isMeal) return
            const id = node.nodeCode || node.id
            const previous = cached[id]
            const sameValue = previous && previous.type === 'glucose' && Number(previous.value) === Number(node.value)
            records[id] = {
              value: node.value,
              type: node.recordKind || 'glucose',
              remark: node.remark || '',
              recordedAt: sameValue ? previous.recordedAt || '' : '',
              sourceType: node.sourceType || (sameValue ? previous.sourceType : undefined)
            }
          })
        }

        if (mealResult.value) {
          GLUCOSE_NODES.filter((node) => node.isMeal).forEach((node) => delete records[node.id])
          ;(mealResult.value.meals || []).forEach((meal) => {
            records[meal.nodeCode] = {
              id: meal.id,
              type: 'meal',
              foods: meal.foodsText || '',
              carbs: meal.carbsG,
              hunger: HUNGER_LEVEL_TEXT[meal.hungerLevel] || '',
              predictedGlucose: meal.predictNow,
              suggestedGlucose: meal.predictSuggest,
              supplement: meal.supplementText || '',
              imageUrl: meal.mediaUrl || ''
            }
          })
        }

        replaceDayRecords(recordDate, records)
        const deviceOptions = ((deviceDayResult.value && deviceDayResult.value.deviceOptions) || []).map((device) => ({
          deviceId: String(device.deviceId || ''),
          deviceName: device.deviceName || '未命名设备',
          deviceCategory: String(device.deviceCategory || '').toUpperCase()
        }))
        if (deviceOptions.length) {
          this.setData({
            glucoseDeviceOptions: deviceOptions,
            glucoseSelectedDeviceId: ''
          })
        } else {
          this.setData({ glucoseSelectedDeviceId: '' })
        }
        this.loadData()

        const errors = [boardResult.error, mealResult.error, glucoseResult.error].filter(Boolean)
        errors.forEach((err) => {
          // 网络异常时继续展示对应类型的本地缓存；登录失效由统一请求层处理。
          if (err && err.code !== 40100) {
            console.warn('同步今日记录失败', err)
          }
        })
      })
      .catch((err) => {
        if (err && err.code !== 40100) {
          console.warn('合并今日记录失败', err)
        }
      })
  },

  loadData() {
    const records = getRecords()
    this._displayRecordDate = getTodayKey()
    this._chartTapVersion = (this._chartTapVersion || 0) + 1
    this._chartTouch = null
    const now = new Date()
    const nodes = GLUCOSE_NODES.map(n => {
      const rec = records[n.id]
      // 正餐计入九时段完成度，推荐预测与实测值仍分别绘制。
      const value = !n.isMeal && rec && rec.value != null ? rec.value : null
      return {
        ...n,
        ...getNodeRecordWindow(n.id, now),
        value,
        predictionValue: n.isMeal && rec ? rec.suggestedGlucose : null,
        recordedAt: rec ? rec.recordedAt || '' : '',
        sourceType: rec ? rec.sourceType : undefined,
        remark: rec ? rec.remark || '' : '',
        status: getGlucoseStatus(value),
        hasRecord: !!rec
      }
    })
    const selected = nodes.find((node) => node.id === this.data.selectedChartNodeId)
    const chartSelection = getChartPointDetails(selected)
    this.setData({
      nodes,
      chartSelection,
      selectedChartNodeId: chartSelection ? chartSelection.nodeId : '',
      recordCount: nodes.filter((node) => node.isMeal ? node.hasRecord : hasMeasuredGlucose(node)).length,
      glucoseTotalNodes: 9,
      timeRuleHint: getRecordWindowHint(now)
    })
    // 等 setData 与页面布局都稳定后再绘制，避免首次进入时 Canvas 尺寸错位。
    this.scheduleChartDraw(nodes)
  },

  scheduleChartDraw(nodes, retryCount) {
    // Canvas节点保持挂载，只在首屏血糖项绘制；切换时通过版本号取消旧回调。
    if (this._visible === false || this.data.metricChartIndex !== 0 || this.data.recordPageIndex !== 0
      || this.data.noticeVisible || this.data.navigationGuideVisible || this.data.devicePickerVisible) return
    this._chartGeometry = null
    this._pendingChartNodes = nodes || this._pendingChartNodes || this.data.nodes || []
    this.cancelChartDraw()
    const drawVersion = (this._chartDrawVersion || 0) + 1
    this._chartDrawVersion = drawVersion
    const attempt = Number(retryCount) > 0 ? Number(retryCount) : 0
    wx.nextTick(() => {
      if (drawVersion !== this._chartDrawVersion) return
      this._chartDrawTimer = setTimeout(() => {
        if (drawVersion !== this._chartDrawVersion) return
        this._chartDrawTimer = null
        this.drawChart(this._pendingChartNodes || this.data.nodes || [], drawVersion, attempt)
      }, attempt === 0 ? 80 : 200)
    })
  },

  cancelChartDraw() {
    this._chartDrawVersion = (this._chartDrawVersion || 0) + 1
    if (this._chartDrawTimer) {
      clearTimeout(this._chartDrawTimer)
      this._chartDrawTimer = null
    }
  },

  startRecordWindowTimer() {
    this.stopRecordWindowTimer()
    this._recordWindowTimer = setInterval(() => this.refreshRecordWindows(), 30000)
  },

  stopRecordWindowTimer() {
    if (this._recordWindowTimer) {
      clearInterval(this._recordWindowTimer)
      this._recordWindowTimer = null
    }
  },

  refreshRecordWindows() {
    if (this._displayRecordDate !== getTodayKey()) {
      this.loadData()
      this.syncTodayFromServer()
      this.loadMetricTrends(true)
      this.scheduleMetricRotation()
      return
    }
    const now = new Date()
    this.setData({
      nodes: (this.data.nodes || []).map((node) => ({
        ...node,
        ...getNodeRecordWindow(node.id, now)
      })),
      timeRuleHint: getRecordWindowHint(now)
    })
  },

  drawChart(nodes, drawVersion = this._chartDrawVersion, retryCount = 0) {
    if (drawVersion !== this._chartDrawVersion || this._visible === false
      || this.data.metricChartIndex !== 0 || this.data.recordPageIndex !== 0
      || this.data.noticeVisible || this.data.navigationGuideVisible || this.data.devicePickerVisible) return
    const query = wx.createSelectorQuery().in(this)
    query.select('#glucoseChart').fields({ node: true, size: true }).exec(res => {
      if (drawVersion !== this._chartDrawVersion || this._visible === false
        || this.data.metricChartIndex !== 0 || this.data.recordPageIndex !== 0
        || this.data.noticeVisible || this.data.navigationGuideVisible || this.data.devicePickerVisible) return
      if (!res[0] || !res[0].node || !res[0].width || !res[0].height) {
        if (retryCount < 5) this.scheduleChartDraw(nodes, retryCount + 1)
        return
      }
      const canvas = res[0].node
      const ctx = canvas.getContext('2d')
      const dpr = wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : wx.getSystemInfoSync().pixelRatio
      const width = res[0].width
      const height = res[0].height
      canvas.width = width * dpr
      canvas.height = height * dpr
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.scale(dpr, dpr)

      // 左侧为 Y 轴数值留空间，右侧避免最后一个中文标签被 Canvas 裁掉。
      const padding = { left: 42, right: 24, top: 28, bottom: 26 }
      const chartW = width - padding.left - padding.right
      const chartH = height - padding.top - padding.bottom
      if (chartW <= 0 || chartH <= 0) return

      ctx.clearRect(0, 0, width, height)

      // 坐标轴
      ctx.strokeStyle = '#ddd'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(padding.left, padding.top)
      ctx.lineTo(padding.left, padding.top + chartH)
      ctx.lineTo(padding.left + chartW, padding.top + chartH)
      ctx.stroke()

      const measuredNodes = nodes.filter((node) => !node.isMeal)
      const mealNodes = nodes.filter((node) => getRecommendedPrediction(node) != null)
      const count = measuredNodes.length || 6
      const stepX = count > 1 ? chartW / (count - 1) : 0
      const glucoseValues = nodes
        .filter(hasMeasuredGlucose)
        .map((node) => Number(node.value))
        .concat(mealNodes.map(getRecommendedPrediction))
      const smallestValue = glucoseValues.length ? Math.min(...glucoseValues) : 3
      const largestValue = glucoseValues.length ? Math.max(...glucoseValues) : 12
      const minY = smallestValue < 3 ? 0 : 3
      let tickStep = 3
      if (largestValue > 21) tickStep = 6
      if (largestValue > 33) tickStep = 9
      const maxY = Math.max(12, minY + Math.ceil((largestValue - minY) / tickStep) * tickStep)
      const yTicks = []
      for (let value = minY; value <= maxY; value += tickStep) yTicks.push(value)

      // 单位置于纵轴最高刻度正上方，预留顶部空间，避免占用图表下方两行。
      ctx.font = '10px sans-serif'
      ctx.fillStyle = '#888'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'bottom'
      ctx.fillText('mmol/L', padding.left - 12, padding.top - 10)

      // Y 轴刻度与数值
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      yTicks.forEach((val) => {
        const y = padding.top + chartH - ((val - minY) / (maxY - minY)) * chartH
        ctx.strokeStyle = '#eee'
        ctx.beginPath()
        ctx.moveTo(padding.left, y)
        ctx.lineTo(padding.left + chartW, y)
        ctx.stroke()
        ctx.fillStyle = '#888'
        ctx.fillText(String(val), padding.left - 6, y)
      })

      // 六个实测横轴；正餐预测位于对应的餐后位置。
      const allPoints = measuredNodes.map((n, i) => {
        const x = padding.left + i * stepX
        const numericValue = Number(n.value)
        const has = hasMeasuredGlucose(n)
        const plottedValue = Math.max(minY, Math.min(maxY, numericValue))
        const y = has
          ? padding.top + chartH - ((plottedValue - minY) / (maxY - minY)) * chartH
          : padding.top + chartH * 0.55
        return { x, y, has, nodeId: n.id, isMeal: n.isMeal,
          value: has ? numericValue : null, status: n.status, short: n.short }
      })
      const predictionPoints = mealNodes.map((node) => {
        const target = allPoints.find((point) => point.nodeId === 'after_' + node.id)
        if (!target) return null
        const value = getRecommendedPrediction(node)
        return { x: target.x, y: padding.top + chartH - ((value - minY) / (maxY - minY)) * chartH,
          has: true, nodeId: node.id, value, isPrediction: true }
      }).filter(Boolean)
      this._chartGeometry = { width, height, points: allPoints, predictionPoints }
      // 六时段连续参考线：餐前实测与餐后推荐预测交替，包含两处跨餐连接。
      const referencePoints = predictionPoints.length ? allPoints.map((point) => {
        if (point.nodeId.startsWith('before_')) return point.has ? point : null
        return predictionPoints.find((prediction) => prediction.x === point.x) || null
      }).filter(Boolean) : []
      drawPredictionSeries(ctx, predictionPoints, [referencePoints])

      // 折线连接有值点；单点时仍画出圆点（下方统一绘制）。
      const valued = allPoints.filter(p => p.has)
      const brand = getTheme(getDisplaySettings().theme).brand
      if (valued.length > 1) {
        ctx.strokeStyle = brand
        ctx.lineWidth = 2.5
        ctx.beginPath()
        valued.forEach((p, i) => {
          if (i === 0) ctx.moveTo(p.x, p.y)
          else ctx.lineTo(p.x, p.y)
        })
        ctx.stroke()
      }

      const colors = { ok: brand, warn: '#fa9d3b', danger: '#fa5151', empty: '#c8c8c8' }
      allPoints.forEach(p => {
        if (p.has) {
          ctx.fillStyle = colors[p.status] || brand
          ctx.beginPath()
          ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2)
          ctx.fill()
        } else {
          // 缺测位置使用灰色占位，预测值不会被当成实测。
          if (predictionPoints.some((point) => point.x === p.x)) return
          ctx.strokeStyle = '#c8c8c8'
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.arc(p.x, p.y, 4, 0, Math.PI * 2)
          ctx.stroke()
        }
      })

      const selected = valued.concat(predictionPoints).find((point) => point.nodeId === this.data.selectedChartNodeId)
      if (selected) {
        ctx.strokeStyle = selected.isPrediction ? PREDICTION_COLOR : colors[selected.status] || brand
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(selected.x, selected.y, 8, 0, Math.PI * 2)
        ctx.stroke()
      }

      // X 轴六个餐前/餐后标签全显示。
      ctx.fillStyle = '#888'
      ctx.font = '10px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'alphabetic'
      allPoints.forEach(p => {
        ctx.fillText(t(p.short, this.data.locale), p.x, height - 8)
      })
    })
  },

  onChartTouchStart(e) {
    this._chartTapVersion = (this._chartTapVersion || 0) + 1
    const touches = e.touches || []
    const position = touches.length === 1 ? gesturePosition(touches[0]) : null
    this._chartTouch = position ? { position, moved: false } : null
  },

  onChartTouchMove(e) {
    if (!this._chartTouch) return
    const touches = e.touches || []
    const position = touches.length === 1 ? gesturePosition(touches[0]) : null
    if (!position || Math.hypot(position.x - this._chartTouch.position.x,
      position.y - this._chartTouch.position.y) > 12) this._chartTouch.moved = true
  },

  onChartTouchCancel() { this._chartTouch = null },

  onChartTouchEnd(e) {
    const gesture = this._chartTouch
    this._chartTouch = null
    const touches = e.changedTouches || []
    const touch = touches.length === 1 ? touches[0] : null
    const finalPosition = gesturePosition(touch)
    const geometry = this._chartGeometry
    if (!gesture || gesture.moved || !geometry || !finalPosition || this._visible === false
      || Math.hypot(finalPosition.x - gesture.position.x, finalPosition.y - gesture.position.y) > 12) return
    const position = getTouchPosition(touch)
    if (position) { this.selectChartPoint(position, geometry); return }
    const tapVersion = this._chartTapVersion
    wx.createSelectorQuery().in(this).select('#glucoseChart').boundingClientRect().exec((result) => {
      if (tapVersion !== this._chartTapVersion || geometry !== this._chartGeometry || this._visible === false) return
      this.selectChartPoint(getTouchPosition(touch, result[0], geometry), geometry)
    })
  },

  selectChartPoint(position, geometry) {
    if (geometry !== this._chartGeometry || this._visible === false || !position) return
    // 重合时优先选实测，预测也能查看明确标注的推荐依据。
    const point = findChartPoint((geometry.predictionPoints || []).concat(geometry.points.filter((p) => p.has)), position)
      || findChartPoint(geometry.points, position)
    if (!point || !point.has) {
      this.onCloseChartDetails()
      if (point) wx.showToast({ title: '该时段暂无实测血糖', icon: 'none' })
      return
    }
    const node = this.data.nodes.find((item) => item.id === point.nodeId)
    const details = getChartPointDetails(node)
    if (!details) return
    if (this.data.chartSelection && this.data.selectedChartNodeId === point.nodeId) {
      this.onCloseChartDetails()
      return
    }
    this.setData({ selectedChartNodeId: point.nodeId, chartSelection: details }, () => {
      this.scheduleChartDraw(this.data.nodes)
    })
  },

  onCloseChartDetails() {
    this._chartTapVersion = (this._chartTapVersion || 0) + 1
    this.setData({ selectedChartNodeId: '', chartSelection: null }, () => this.scheduleChartDraw(this.data.nodes))
  },

  onNodeTap(e) {
    const { id } = e.currentTarget.dataset
    const node = GLUCOSE_NODES.find(n => n.id === id)
    const recordWindow = getNodeRecordWindow(id, new Date())
    if (recordWindow.locked) {
      this.refreshRecordWindows()
      wx.showModal({
        title: '该时段已截止',
        content: recordWindow.lockReason,
        showCancel: false,
        confirmText: '知道了'
      })
      return
    }
    const isMeal = !!(node && node.isMeal)
    wx.navigateTo({
      url: `/pages/camera/camera?nodeId=${id}&isMeal=${isMeal ? 1 : 0}&nodeName=${encodeURIComponent(node ? node.name : '')}`
    })
  }
})

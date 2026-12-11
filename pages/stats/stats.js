const {
  fetchGlucoseSummary,
  fetchDayMeals,
  fetchVitalsDay,
  fetchVitalTrends,
  fetchGlucoseDeviceDay,
  fetchMyDevices
} = require('../../services/api')
const { buildVitalWeekCards } = require('../../utils/vital-week-charts')

function settled(promise) {
  return promise.then((value) => ({ value, error: null })).catch((error) => ({ value: null, error }))
}

const DEVICE_CATEGORY_TABS = [
  { key: 'ALL', label: '全部', category: '' },
  { key: 'WATCH', label: '手表', category: 'WATCH' },
  { key: 'SCALE', label: '体脂秤', category: 'SCALE' },
  { key: 'BP', label: '血压计', category: 'BP' },
  { key: 'GLUCOSE', label: '血糖', category: '' }
]

const DEVICE_CATEGORY_LABELS = {
  WATCH: '智能手表',
  BAND: '运动手环',
  RING: '智能戒指',
  SCALE: '体脂秤',
  BP: '血压计',
  OXIMETER: '血氧仪',
  HUB: '数据网关',
  OTHER: '其他'
}
const { GLUCOSE_NODES } = require('../../utils/constants')
const { t } = require('../../utils/locales/en')
const { applyDisplayToCurrentPage, getTheme, getDisplaySettings } = require('../../utils/display')
const { parseLocalDate, getNaturalWeek, getWeekRangeText, getMonthWeeks } = require('../../utils/stats-week')
const { buildMealDetails } = require('../../utils/meal-details')

function pad2(n) {
  return n < 10 ? '0' + n : '' + n
}

function dateKey(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`
}

/** 去掉「最新汇览」后：优先沿用已选设备，否则取列表第一台。 */
function pickGlucoseDeviceId(options, preferred) {
  const list = Array.isArray(options) ? options : []
  const preferredId = preferred != null && preferred !== '' ? String(preferred) : ''
  if (preferredId && list.some((device) => String(device.deviceId) === preferredId)) return preferredId
  return list.length ? String(list[0].deviceId || '') : ''
}

/** 实测日均值曲线使用的纵轴范围。 */
function getWeekYAxis(points) {
  const values = []
  ;(points || []).forEach((point) => {
    const value = point.value
    if (value != null && value !== '' && Number.isFinite(Number(value))) values.push(Number(value))
  })
  const dataMin = values.length ? Math.min(...values) : 4
  const dataMax = values.length ? Math.max(...values) : 10
  const min = Math.max(0, Math.min(4, Math.floor(dataMin)))
  const max = Math.max(10, Math.ceil(dataMax))
  const range = Math.max(1, max - min)
  const ticks = Array.from({ length: 4 }, (_, index) => {
    const value = min + (range * index) / 3
    return Number(value.toFixed(1))
  })
  return { min, max, ticks, values }
}

Page({
  data: {
    displayStyle: '',
    reminderNodeCode: '',
    year: 2026,
    month: 9,
    activeView: 'calendar',
    viewMode: 'day',
    selectedDay: 4,
    selectedCount: 0,
    months: Array.from({ length: 12 }, (_, index) => ({ month: index + 1 })),
    weekdays: ['一', '二', '三', '四', '五', '六', '日'],
    calendarDays: [],
    dayRecords: [],
    expandedMealId: '',
    dayLoading: false,
    dayLoadFailed: false,
    dayCompleted: 0,
    dayCompletion: 0,
    dayGlucoseAvg: '--',
    deviceCategoryTabs: DEVICE_CATEGORY_TABS,
    deviceCategoryKey: 'ALL',
    deviceCategoryAnchor: 'device-category-ALL',
    vitalDeviceOptions: [],
    vitalSelectedDeviceId: '',
    vitalDevices: [],
    vitalOverview: { deviceCount: 0, sampleCount: 0, metricKinds: 0 },
    vitalLoading: false,
    vitalLoadFailed: false,
    glucoseDeviceOptions: [],
    glucoseViewDeviceOptions: [],
    glucoseSelectedDeviceId: '',
    glucoseDeviceSource: 'LATEST',
    dayDeviceOptions: [],
    daySelectedDeviceId: '',
    monthRecordDays: 0,
    monthTotal: 0,
    compliance: 0,
    weekAvg: '--',
    weekMax: '--',
    weekMin: '--',
    slotStats: [],
    weekPoints: [],
    weekRangeText: '',
    weekAnchorDate: '',
    weekLoadFailed: false,
    showWeekPicker: false,
    weekPickerYear: 2026,
    weekPickerMonth: 9,
    weekPickerMonthValue: '',
    weekPickerOptions: [],
    weekChartError: false,
    loading: false,
    vitalWeekCards: [],
    vitalWeekLoading: false,
    vitalWeekLoadFailed: false
  },

  onLoad(options = {}) {
    const date = parseLocalDate(options.date)
    if (!date || !GLUCOSE_NODES.some(node => node.id === options.nodeCode && !node.isMeal)) return
    this._inited = true
    this._reminderFocusPending = true
    this.setData({ year: date.getFullYear(), month: date.getMonth() + 1, selectedDay: date.getDate(),
      activeView: 'calendar', viewMode: 'day', deviceCategoryKey: 'GLUCOSE', deviceCategoryAnchor: 'device-category-GLUCOSE', reminderNodeCode: options.nodeCode })
  },

  onShow() {
    applyDisplayToCurrentPage()
    const now = new Date()
    if (!this._inited) {
      this.setData({ year: now.getFullYear(), month: now.getMonth() + 1, selectedDay: now.getDate() })
      this._inited = true
    }
    this.loadBoundDeviceOptions()
    this.loadSummary()
    if (this.data.activeView === 'glucose') this.scheduleWeekChart()
  },

  onHide() {
    this._glucoseOptionsRequestVersion = (this._glucoseOptionsRequestVersion || 0) + 1
    this._deviceCatalogRequestVersion = (this._deviceCatalogRequestVersion || 0) + 1
    this.setData({ expandedMealId: '' })
    this.cancelWeekChartDraw()
    this._summaryRequestVersion = (this._summaryRequestVersion || 0) + 1
    this._dayRequestVersion = (this._dayRequestVersion || 0) + 1
    this._vitalDayRequestVersion = (this._vitalDayRequestVersion || 0) + 1
    if (this.data.showWeekPicker) this.setData({ showWeekPicker: false })
  },

  onUnload() {
    this._glucoseOptionsRequestVersion = (this._glucoseOptionsRequestVersion || 0) + 1
    this._deviceCatalogRequestVersion = (this._deviceCatalogRequestVersion || 0) + 1
    this.cancelWeekChartDraw()
    this._summaryRequestVersion = (this._summaryRequestVersion || 0) + 1
    this._dayRequestVersion = (this._dayRequestVersion || 0) + 1
    this._vitalDayRequestVersion = (this._vitalDayRequestVersion || 0) + 1
  },

  onResize() {
    if (this.data.activeView === 'glucose') this.scheduleWeekChart()
  },

  getSelectedWeek() {
    const { year, month, selectedDay } = this.data
    const override = parseLocalDate(this.data.weekAnchorDate)
    return override
      ? getNaturalWeek(override.getFullYear(), override.getMonth() + 1, override.getDate())
      : getNaturalWeek(year, month, selectedDay)
  },

  loadSummary() {
    this.setData({ expandedMealId: '' })
    const { year, month } = this.data
    if (this.data.activeView === 'glucose') this.refreshGlucoseDeviceOptions()
    const weekRange = this.getSelectedWeek()
    const requestVersion = (this._summaryRequestVersion || 0) + 1
    this._summaryRequestVersion = requestVersion
    this.cancelWeekChartDraw()
    // 同月选日保留日期格，只有换月/换年才移除旧月历，避免日历闪烁或错月。
    if (this._calendarMonthKey !== `${year}-${month}`) this.setData({ calendarDays: [] })
    this.setData({ loading: true, weekLoadFailed: false, weekPoints: [],
      weekAvg: '--', weekMax: '--', weekMin: '--',
      weekRangeText: getWeekRangeText(weekRange.startDate, weekRange.endDate),
      vitalWeekCards: [],
      vitalWeekLoading: this.data.activeView === 'glucose',
      vitalWeekLoadFailed: false
    })
    // 日期明细独立加载，月历汇总失败时仍能展示已成功读取的真实日记录。
    if (this.data.activeView === 'calendar' && this.data.viewMode === 'day') {
      this.buildDayRecords(this.data.selectedDay)
    }
    // 日历始终展示本人整月记录；当天自动选出的设备不能改变整月日期标记。
    // 仅血糖视图使用设备筛选，日历下方的日明细继续按所选设备读取。
    const glucoseDeviceId = this.data.activeView === 'glucose'
      ? this.data.glucoseSelectedDeviceId || undefined : undefined
    if (this.data.activeView === 'glucose') {
      this.loadVitalWeek(weekRange.startDate, weekRange.endDate, requestVersion)
    }
    return fetchGlucoseSummary({ year, month, ...weekRange, ...(glucoseDeviceId ? { deviceId: glucoseDeviceId } : {}) })
      .then((summary) => {
        if (requestVersion !== this._summaryRequestVersion) return
        this._summary = summary
        const startDate = summary.week.startDate || weekRange.startDate
        const endDate = summary.week.endDate || weekRange.endDate
        this.setData({
          loading: false,
          monthRecordDays: summary.monthRecordDays,
          monthTotal: summary.monthTotal,
          compliance: summary.compliance,
          weekAvg: summary.week.avg == null ? '--' : String(summary.week.avg),
          weekMax: summary.week.max == null ? '--' : String(summary.week.max),
          weekMin: summary.week.min == null ? '--' : String(summary.week.min),
          slotStats: summary.slotStats,
          weekPoints: summary.week.points,
          weekRangeText: getWeekRangeText(startDate, endDate)
        }, () => {
          if (requestVersion !== this._summaryRequestVersion) return
          this.buildCalendar(summary.calendarMap)
          if (this.data.activeView === 'glucose') this.scheduleWeekChart()
        })
      })
      .catch((err) => {
        if (requestVersion !== this._summaryRequestVersion) return
        this.setData({ loading: false, weekLoadFailed: true })
        wx.showToast({ title: err.message || '统计加载失败', icon: 'none' })
      })
  },

  loadVitalWeek(startDate, endDate, requestVersion) {
    const version = requestVersion || this._summaryRequestVersion || 0
    this.setData({ vitalWeekLoading: true, vitalWeekLoadFailed: false })
    // 后端拒未来 endDate：查询上界 clamp 到今天；展示仍用完整自然周（后段标未到）
    const today = this.formatLocalDateKey(new Date())
    const queryEnd = endDate > today ? today : endDate
    // 周体征与血糖共用「全部设备」时不过滤；选中设备时只看该设备主源。
    const deviceId = this.data.glucoseSelectedDeviceId || undefined
    return settled(fetchVitalTrends({
      startDate,
      endDate: queryEnd,
      ...(deviceId ? { deviceId } : {})
    })).then((result) => {
      if (version !== this._summaryRequestVersion) return
      if (result.error) {
        this.setData({
          vitalWeekCards: [],
          vitalWeekLoading: false,
          vitalWeekLoadFailed: true
        })
        if (result.error.code !== 40100) console.warn('加载其它体征一周失败', result.error)
        return
      }
      const payload = result.value || {}
      this.setData({
        vitalWeekCards: buildVitalWeekCards(startDate, endDate, payload.metrics || [], today),
        vitalWeekLoading: false,
        vitalWeekLoadFailed: false
      })
    })
  },

  formatLocalDateKey(date) {
    const y = date.getFullYear()
    const m = date.getMonth() + 1
    const d = date.getDate()
    return `${y}-${m < 10 ? '0' : ''}${m}-${d < 10 ? '0' : ''}${d}`
  },

  onRetryVitalWeek() {
    const weekRange = this.getSelectedWeek()
    const version = (this._summaryRequestVersion || 0)
    return this.loadVitalWeek(weekRange.startDate, weekRange.endDate, version)
  },

  buildCalendar(calendarMap) {
    const { year, month, selectedDay } = this.data
    const firstDay = new Date(year, month - 1, 1).getDay()
    const offset = firstDay === 0 ? 6 : firstDay - 1
    const daysInMonth = new Date(year, month, 0).getDate()
    const days = []

    for (let i = 0; i < offset; i++) days.push({ day: null })
    for (let d = 1; d <= daysInMonth; d++) {
      const info = calendarMap[d] || {}
      days.push({ day: d, level: info.level || '', count: info.count || 0 })
    }

    const selected = days.find((d) => d.day === selectedDay)
    this._calendarMonthKey = `${year}-${month}`
    this.setData({
      calendarDays: days,
      selectedCount: selected ? selected.count : 0
    })
  },

  buildDayRecords(day) {
    this.setData({ expandedMealId: '' })
    if (!day) {
      this.setData({
        dayRecords: [],
        dayCompleted: 0,
        dayCompletion: 0,
        dayGlucoseAvg: '--',
        vitalDevices: [],
        vitalOverview: { deviceCount: 0, sampleCount: 0, metricKinds: 0 }
      })
      return
    }
    const key = this.data.deviceCategoryKey
    // 「全部」同时展示血糖九时段与其它体征；仅「血糖」走血糖明细。
    if (key === 'GLUCOSE') {
      return this.loadGlucoseDayRecords(day)
    }
    if (key === 'ALL') {
      return Promise.all([this.loadGlucoseDayRecords(day), this.loadVitalDayRecords(day)])
    }
    this.setData({
      dayRecords: [],
      dayCompleted: 0,
      dayCompletion: 0,
      dayGlucoseAvg: '--'
    })
    return this.loadVitalDayRecords(day)
  },

  loadGlucoseDayRecords(day) {
    const { year, month, glucoseSelectedDeviceId } = this.data
    const calendarView = this.data.activeView === 'calendar'
    const preferredDeviceId = calendarView ? this.data.daySelectedDeviceId : glucoseSelectedDeviceId
    const date = dateKey(year, month, day)
    const requestVersion = (this._dayRequestVersion || 0) + 1
    this._dayRequestVersion = requestVersion
    this.setData({ dayLoading: true, dayLoadFailed: false, dayRecords: [],
      dayCompleted: 0, dayCompletion: 0, dayGlucoseAvg: '--' })

    const applyDayPayload = (deviceDay, mealDay, options, selectedDeviceId) => {
      this._glucoseOptionsDate = date
      const glucoseByNode = {}
      ;(deviceDay.nodes || []).forEach((node) => {
        if (!node || !node.nodeCode) return
        glucoseByNode[node.nodeCode] = {
          nodeCode: node.nodeCode,
          value: node.glucoseValue,
          recordedAt: node.recordedAt
        }
      })
      const mealByNode = {}
      ;((mealDay && mealDay.meals) || []).forEach((meal) => { mealByNode[meal.nodeCode] = meal })

      const glucoseValues = (deviceDay.nodes || [])
        .map((node) => node.glucoseValue)
        // 空值是「没测」，不是 0：Number(null) === 0 会把均值往下拽
        .filter((value) => value !== null && value !== undefined && value !== '')
        .map((value) => Number(value))
        .filter((value) => Number.isFinite(value))
      const dayRecords = GLUCOSE_NODES.map((node) => {
        if (node.isMeal) {
          const meal = mealByNode[node.id]
          return {
            id: node.id,
            name: node.name,
            kind: 'meal',
            recorded: !!meal,
            detail: meal ? buildMealDetails(meal, date) : null,
            text: meal
              ? (meal.foodsText ? `已记录 · ${meal.foodsText}` : '正餐已记录')
              : '未记录'
          }
        }
        const record = glucoseByNode[node.id]
        return {
          id: node.id,
          name: node.name,
          kind: 'glucose',
          recorded: !!record && record.value != null && record.value !== '',
          text: record && record.value != null && record.value !== ''
            ? `${record.value} mmol/L`
            : '未记录'
        }
      })
      const completed = dayRecords.filter((record) => record.recorded).length
      const average = glucoseValues.length
        ? (glucoseValues.reduce((sum, value) => sum + value, 0) / glucoseValues.length).toFixed(1)
        : '--'
      this.setData({
        glucoseDeviceOptions: options,
        glucoseSelectedDeviceId: calendarView ? this.data.glucoseSelectedDeviceId : selectedDeviceId,
        glucoseDeviceSource: deviceDay.source || 'DEVICE',
        dayRecords,
        selectedCount: completed,
        dayCompleted: completed,
        dayCompletion: Math.round(completed * 100 / GLUCOSE_NODES.length),
        dayGlucoseAvg: average,
        dayLoading: false,
        dayLoadFailed: false
      }, () => {
        this.refreshDayDeviceOptions()
        this.refreshGlucoseViewDeviceOptions()
        if (this._reminderFocusPending && this.data.reminderNodeCode && requestVersion === this._dayRequestVersion) {
          this._reminderFocusPending = false
          wx.pageScrollTo({ selector: '#reminder-node-' + this.data.reminderNodeCode, duration: 250 })
        }
      })
    }

    const fetchDay = (deviceId, allowReselect) =>
      Promise.all([
        fetchGlucoseDeviceDay(date, deviceId || undefined),
        fetchDayMeals(date)
      ]).then(([deviceDay, mealDay]) => {
        if (requestVersion !== this._dayRequestVersion) return
        const options = (deviceDay.deviceOptions || []).map((device) => ({
          deviceId: String(device.deviceId || ''),
          deviceName: device.deviceName || '未命名设备',
          deviceCategory: String(device.deviceCategory || '').toUpperCase()
        }))
        const nextId = calendarView ? String(deviceId || '') : pickGlucoseDeviceId(
          options,
          deviceId || (deviceDay.selectedDeviceId ? String(deviceDay.selectedDeviceId) : '')
        )
        if (!calendarView && allowReselect && nextId && nextId !== String(deviceId || '')) {
          return fetchDay(nextId, false)
        }
        // 日历统一设备筛选不允许服务端回退到其它设备的汇览数据。
        const selectedExists = !calendarView || !nextId || options.some(item => item.deviceId === nextId)
        applyDayPayload(selectedExists ? deviceDay : { ...deviceDay, nodes: [] }, mealDay, options, nextId)
      })

    return fetchDay(preferredDeviceId || '', true).catch((err) => {
      if (requestVersion !== this._dayRequestVersion) return
      this.setData({
        glucoseDeviceOptions: [],
        dayRecords: [],
        dayCompleted: 0,
        dayCompletion: 0,
        dayGlucoseAvg: '--',
        dayLoading: false,
        dayLoadFailed: true
      }, () => this.refreshDayDeviceOptions())
      if (!err || err.code !== 40100) {
        wx.showToast({ title: (err && err.message) || '当日记录加载失败', icon: 'none' })
      }
    })
  },

  onGlucoseDeviceTap(e) {
    if (this.data.activeView === 'calendar') return this.onDayDeviceTap(e)
    const deviceId = e.currentTarget.dataset.id == null ? '' : String(e.currentTarget.dataset.id)
    if (deviceId === String(this.data.glucoseSelectedDeviceId || '')) return
    if (deviceId && !this.data.glucoseViewDeviceOptions.some(item => item.deviceId === deviceId)) return
    this.setData({ glucoseSelectedDeviceId: deviceId }, () => {
      if (this.data.activeView === 'calendar' && this.data.viewMode === 'day') {
        this.loadGlucoseDayRecords(this.data.selectedDay)
      }
      this.loadSummary()
    })
  },

  loadVitalDayRecords(day) {
    if (!day) {
      this.setData({
        vitalDevices: [],
        vitalDeviceOptions: [],
        vitalSelectedDeviceId: '',
        vitalOverview: { deviceCount: 0, sampleCount: 0, metricKinds: 0 },
        vitalLoading: false,
        vitalLoadFailed: false
      })
      return Promise.resolve()
    }
    const { year, month, deviceCategoryKey } = this.data
    const vitalSelectedDeviceId = this.data.daySelectedDeviceId
    const tab = this.data.deviceCategoryTabs.find((item) => item.key === deviceCategoryKey) || DEVICE_CATEGORY_TABS[0]
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    const requestVersion = (this._vitalDayRequestVersion || 0) + 1
    this._vitalDayRequestVersion = requestVersion
    this.setData({
      vitalLoading: true,
      vitalLoadFailed: false,
      vitalDevices: [],
      vitalOverview: { deviceCount: 0, sampleCount: 0, metricKinds: 0 }
    })
    return fetchVitalsDay(date, tab.category || undefined, vitalSelectedDeviceId || undefined)
      .then((payload) => {
        if (requestVersion !== this._vitalDayRequestVersion) return
        const options = (payload.deviceOptions || []).map((device) => {
          const category = String(device.deviceCategory || '').toUpperCase()
          return {
            deviceId: String(device.deviceId || ''),
            deviceName: device.deviceName || '未命名设备',
            deviceCategory: category,
            categoryLabel: DEVICE_CATEGORY_LABELS[category] || category || '设备'
          }
        })
        const selectedExists = !vitalSelectedDeviceId || options.some(item => item.deviceId === vitalSelectedDeviceId)
        const devices = (selectedExists ? payload.devices || [] : []).map((device) => {
          const category = String(device.deviceCategory || '').toUpperCase()
          return {
            ...device,
            categoryLabel: DEVICE_CATEGORY_LABELS[category] || category || '设备',
            fields: Array.isArray(device.fields) ? device.fields : []
          }
        })
        this.setData({
          vitalDeviceOptions: options,
          vitalSelectedDeviceId,
          vitalDevices: devices,
          vitalOverview: selectedExists && payload.overview ? payload.overview : { deviceCount: devices.length, sampleCount: 0, metricKinds: 0 },
          vitalLoading: false,
          vitalLoadFailed: false
        }, () => {
          this._vitalOptionsDate = date
          this.refreshDayDeviceOptions()
        })
      })
      .catch((err) => {
        if (requestVersion !== this._vitalDayRequestVersion) return
        this.setData({
          vitalDevices: [],
          vitalDeviceOptions: [],
          vitalOverview: { deviceCount: 0, sampleCount: 0, metricKinds: 0 },
          vitalLoading: false,
          vitalLoadFailed: true
        }, () => this.refreshDayDeviceOptions())
        if (!err || err.code !== 40100) {
          wx.showToast({ title: (err && err.message) || '体征加载失败', icon: 'none' })
        }
      })
  },

  onDeviceCategoryTap(e) {
    return this.selectDeviceCategory(e.currentTarget.dataset.key)
  },

  onPrevDeviceCategory() { return this.shiftDeviceCategory(-1) },
  onNextDeviceCategory() { return this.shiftDeviceCategory(1) },

  /** 设备区域的左右箭头仅切换类型，不改变日历选中的日期。 */
  shiftDeviceCategory(offset) {
    if (offset !== -1 && offset !== 1) return
    const tabs = this.data.deviceCategoryTabs || []
    if (!tabs.length) return
    const index = Math.max(0, tabs.findIndex(item => item.key === this.data.deviceCategoryKey))
    const next = (index + offset + tabs.length) % tabs.length
    return this.selectDeviceCategory(tabs[next].key)
  },

  /** 分类按钮与左右箭头共用入口；旧分类请求失效，已选标签自动滚动到可见区域。 */
  selectDeviceCategory(key) {
    if (!(this.data.deviceCategoryTabs || []).some(item => item.key === key) || key === this.data.deviceCategoryKey) return
    this._vitalDayRequestVersion = (this._vitalDayRequestVersion || 0) + 1
    this._dayRequestVersion = (this._dayRequestVersion || 0) + 1
    this.setData({
      deviceCategoryKey: key, deviceCategoryAnchor: 'device-category-' + key,
      daySelectedDeviceId: '', dayDeviceOptions: [],
      vitalSelectedDeviceId: '', vitalDeviceOptions: [], vitalDevices: [],
      vitalOverview: { deviceCount: 0, sampleCount: 0, metricKinds: 0 },
      vitalLoading: false, vitalLoadFailed: false, expandedMealId: ''
    }, () => {
      this.buildDayRecords(this.data.selectedDay)
    })
  },

  onVitalDeviceTap(e) {
    return this.onDayDeviceTap(e)
  },

  /** 设备名称取自完整绑定列表，不因当天无数据或当前筛选而消失。 */
  loadBoundDeviceOptions() {
    const version = this._deviceCatalogRequestVersion = (this._deviceCatalogRequestVersion || 0) + 1
    this._boundDeviceOptions = []
    this._dayOptionsScope = ''
    this._glucoseViewOptionScope = ''
    return fetchMyDevices().then(list => {
      if (version !== this._deviceCatalogRequestVersion) return
      this._boundDeviceOptions = (Array.isArray(list) ? list : []).filter(item => item.bound !== false).map(item => ({
        deviceId: String(item.id), deviceName: item.deviceName || '未命名设备',
        deviceCategory: String(item.deviceCategory || '').toUpperCase()
      }))
      this.refreshDayDeviceOptions()
      this.refreshGlucoseViewDeviceOptions()
    }).catch(() => {
      // 设备目录不可用时仍保留从日记录中获取的真实设备选项。
      if (version === this._deviceCatalogRequestVersion) {
        this.refreshDayDeviceOptions()
        this.refreshGlucoseViewDeviceOptions()
      }
    })
  },

  /** 合并完整绑定设备和历史快照；同日筛选返回的缩小列表不能移除其它选项。 */
  refreshDayDeviceOptions() {
    const key = this.data.deviceCategoryKey
    const scope = `${this.data.year}-${this.data.month}-${this.data.selectedDay}-${key}`
    if (this._dayOptionsScope !== scope) {
      this._dayOptionsScope = scope
      this._dayOptionCache = new Map()
    }
    const date = dateKey(this.data.year, this.data.month, this.data.selectedDay)
    const glucoseOptions = this._glucoseOptionsDate === date ? this.data.glucoseDeviceOptions : []
    const vitalOptions = this._vitalOptionsDate === date ? this.data.vitalDeviceOptions : []
    const sources = key === 'ALL' ? [...glucoseOptions, ...vitalOptions]
      : key === 'GLUCOSE' ? glucoseOptions : vitalOptions
    const snapshotIds = new Set(sources.map(item => item.deviceId))
    const catalog = (this._boundDeviceOptions || []).filter(item => key === 'ALL' || snapshotIds.has(item.deviceId)
      || (key === 'GLUCOSE' ? ['CGM', 'BGM', 'PUMP', 'PEN'].includes(item.deviceCategory) : item.deviceCategory === key))
    const unique = this._dayOptionCache
    ;[...catalog, ...sources].forEach(item => { if (item.deviceId) unique.set(item.deviceId, item) })
    this.setData({ dayDeviceOptions: [...unique.values()] })
  },

  /** 统一筛选当日的血糖及其它体征；空ID代表全部设备，不影响整月标记。 */
  onDayDeviceTap(e) {
    const deviceId = e.currentTarget.dataset.id == null ? '' : String(e.currentTarget.dataset.id)
    if (deviceId === this.data.daySelectedDeviceId) return
    if (deviceId && !this.data.dayDeviceOptions.some(item => item.deviceId === deviceId)) return
    this.setData({ daySelectedDeviceId: deviceId, expandedMealId: '' })
    return this.buildDayRecords(this.data.selectedDay)
  },

  onRetryVitals() {
    return this.loadVitalDayRecords(this.data.selectedDay)
  },

  onMealDetailTap(e) {
    // 「血糖」与「全部」两种分类下都渲染正餐行（wxml 的 meal-clickable 同样按这两种分类给），
    // 守卫必须跟着放宽，否则「全部」下点「详情 ›」没反应
    const categoryShowsMeals = this.data.deviceCategoryKey === 'GLUCOSE' || this.data.deviceCategoryKey === 'ALL'
    if (this.data.activeView !== 'calendar' || this.data.viewMode !== 'day'
      || !categoryShowsMeals
      || this.data.dayLoading || this.data.dayLoadFailed) return
    const id = e.currentTarget.dataset.id
    const record = this.data.dayRecords.find((item) => item.id === id)
    if (!record || record.kind !== 'meal' || !record.recorded || !record.detail) return
    this.setData({ expandedMealId: this.data.expandedMealId === id ? '' : id })
  },

  onSwitchView(e) {
    const view = e.currentTarget.dataset.view
    if (view === 'calendar') return this.onSwitchToCalendar()
    if (view === 'glucose') return this.onSwitchToGlucose()
  },

  onSwitchToCalendar() {
    this._glucoseOptionsRequestVersion = (this._glucoseOptionsRequestVersion || 0) + 1
    this.setData({ activeView: 'calendar', viewMode: 'day', showWeekPicker: false, expandedMealId: '' })
    this.cancelWeekChartDraw()
    // 返回日历时重新读取整月汇总，同时废弃血糖视图尚未返回的设备统计。
    return this.loadSummary()
  },

  onSwitchToGlucose() {
    this.setData({ activeView: 'glucose', showWeekPicker: false, expandedMealId: '' })
    return this.loadSummary()
  },

  /** 血糖视图用完整绑定目录补足设备，不因所选日无快照而移除选项。 */
  refreshGlucoseViewDeviceOptions() {
    const scope = `${this.data.year}-${this.data.month}`
    if (this._glucoseViewOptionScope !== scope) {
      this._glucoseViewOptionScope = scope
      this._glucoseViewOptionCache = new Map()
    }
    const date = dateKey(this.data.year, this.data.month, this.data.selectedDay || 1)
    const snapshots = this._glucoseOptionsDate === date ? this.data.glucoseDeviceOptions : []
    ;[...(this._boundDeviceOptions || []), ...snapshots].forEach(item => {
      if (item.deviceId) this._glucoseViewOptionCache.set(item.deviceId, item)
    })
    this.setData({ glucoseViewDeviceOptions: [...this._glucoseViewOptionCache.values()] })
  },

  /** 仅补充所选日期的历史设备，保留用户选择与“全部设备”，不自动切换第一台。 */
  refreshGlucoseDeviceOptions() {
    const { year, month, selectedDay } = this.data
    const day = selectedDay || 1
    const date = dateKey(year, month, day)
    const version = this._glucoseOptionsRequestVersion = (this._glucoseOptionsRequestVersion || 0) + 1
    this.refreshGlucoseViewDeviceOptions()
    return fetchGlucoseDeviceDay(date).then((payload) => {
        if (version !== this._glucoseOptionsRequestVersion || this.data.activeView !== 'glucose'
          || date !== dateKey(this.data.year, this.data.month, this.data.selectedDay || 1)) return
        const options = (payload.deviceOptions || []).map((device) => ({
          deviceId: String(device.deviceId || ''),
          deviceName: device.deviceName || '未命名设备',
          deviceCategory: String(device.deviceCategory || '').toUpperCase()
        }))
        this._glucoseOptionsDate = date
        this.setData({ glucoseDeviceOptions: options }, () => this.refreshGlucoseViewDeviceOptions())
      }).catch(() => {})
  },

  onPrevMonth() {
    let { year, month } = this.data
    month -= 1
    if (month < 1) {
      month = 12
      year -= 1
    }
    this.setData({ year, month, selectedDay: 1, weekAnchorDate: '', viewMode: 'day' })
    return this.loadSummary()
  },

  onNextMonth() {
    let { year, month } = this.data
    month += 1
    if (month > 12) {
      month = 1
      year += 1
    }
    this.setData({ year, month, selectedDay: 1, weekAnchorDate: '', viewMode: 'day' })
    return this.loadSummary()
  },

  onPrevYear() { return this.shiftCalendarYear(-1) },
  onNextYear() { return this.shiftCalendarYear(1) },
  shiftCalendarYear(offset) {
    const year = this.data.year + offset
    if (year < 1970 || year > 2099) return
    const selectedDay = Math.min(this.data.selectedDay, new Date(year, this.data.month, 0).getDate())
    this._dayRequestVersion = (this._dayRequestVersion || 0) + 1
    this._vitalDayRequestVersion = (this._vitalDayRequestVersion || 0) + 1
    this.setData({ year, selectedDay, viewMode: 'month', weekAnchorDate: '', dayLoading: false })
    return this.loadSummary()
  },

  onMonthTap(e) {
    const month = Number(e.currentTarget.dataset.month)
    if (!Number.isInteger(month) || month < 1 || month > 12) return
    const now = new Date()
    const isCurrentMonth = this.data.year === now.getFullYear() && month === now.getMonth() + 1
    const preferredDay = month === this.data.month ? this.data.selectedDay : isCurrentMonth ? now.getDate() : 1
    const selectedDay = Math.min(preferredDay, new Date(this.data.year, month, 0).getDate())
    this.setData({ month, selectedDay, viewMode: 'day', weekAnchorDate: '' })
    return this.loadSummary()
  },

  onRetryDay() { return this.buildDayRecords(this.data.selectedDay) },
  onRetryCalendar() { return this.loadSummary() },

  onOpenWeekPicker() {
    this.cancelWeekChartDraw()
    const anchor = parseLocalDate(this.data.weekAnchorDate)
      || new Date(this.data.year, this.data.month - 1, this.data.selectedDay, 12)
    this.updateWeekPickerMonth(anchor.getFullYear(), anchor.getMonth() + 1)
    this.setData({ showWeekPicker: true })
  },

  onCloseWeekPicker() {
    this.setData({ showWeekPicker: false }, () => this.scheduleWeekChart())
  },
  onWeekPickerContentTap() {},

  updateWeekPickerMonth(year, month) {
    const selectedWeek = this.getSelectedWeek()
    this.setData({
      weekPickerYear: year, weekPickerMonth: month,
      weekPickerMonthValue: `${year}-${String(month).padStart(2, '0')}`,
      weekPickerOptions: getMonthWeeks(year, month, selectedWeek.startDate)
    })
  },

  shiftWeekPickerMonth(offset) {
    const month = new Date(this.data.weekPickerYear, this.data.weekPickerMonth - 1 + offset, 1, 12)
    if (month.getFullYear() < 1970 || month.getFullYear() > 2099) return
    this.updateWeekPickerMonth(month.getFullYear(), month.getMonth() + 1)
  },
  onPrevWeekPickerMonth() { this.shiftWeekPickerMonth(-1) },
  onNextWeekPickerMonth() { this.shiftWeekPickerMonth(1) },

  onWeekPickerMonthChange(e) {
    const match = /^(\d{4})-(\d{2})$/.exec(e.detail.value || '')
    if (!match) return
    const year = Number(match[1])
    const month = Number(match[2])
    if (year < 1970 || year > 2099 || month < 1 || month > 12) return
    this.updateWeekPickerMonth(year, month)
  },

  onSelectWeek(e) {
    const startDate = e.currentTarget.dataset.start
    const option = this.data.weekPickerOptions.find((week) => week.startDate === startDate)
    if (!option) return
    const previousWeek = this.getSelectedWeek()
    const reload = previousWeek.startDate !== option.startDate || this.data.weekLoadFailed
    this.setData({ weekAnchorDate: option.startDate, showWeekPicker: false }, () => {
      if (!reload) this.scheduleWeekChart()
    })
    if (reload) return this.loadSummary()
  },

  onFollowCalendarWeek() {
    const previousWeek = this.getSelectedWeek()
    const calendarWeek = getNaturalWeek(this.data.year, this.data.month, this.data.selectedDay)
    const reload = previousWeek.startDate !== calendarWeek.startDate || this.data.weekLoadFailed
    this.setData({ weekAnchorDate: '', showWeekPicker: false }, () => {
      if (!reload) this.scheduleWeekChart()
    })
    if (reload) return this.loadSummary()
  },

  onRetryWeek() { return this.loadSummary() },

  cancelWeekChartDraw() {
    this._chartDrawVersion = (this._chartDrawVersion || 0) + 1
    if (this._chartDrawTimer) {
      clearTimeout(this._chartDrawTimer)
      this._chartDrawTimer = null
    }
  },

  /** 等 setData 和 wx:if 完成布局后再测量 Canvas，并使旧绘制任务失效。 */
  scheduleWeekChart() {
    if (this.data.activeView !== 'glucose' || this.data.loading || this.data.weekLoadFailed || this.data.showWeekPicker) return
    this.cancelWeekChartDraw()
    if (this.data.weekChartError) this.setData({ weekChartError: false })
    const drawVersion = this._chartDrawVersion
    const draw = () => this.drawWeekChart(drawVersion, 0)
    if (typeof wx.nextTick === 'function') wx.nextTick(draw)
    else this._chartDrawTimer = setTimeout(draw, 16)
  },

  /** 周曲线：保留每天的横轴位置，并按日期连接实际记录点。 */
  drawWeekChart(drawVersion, attempt) {
    if (drawVersion !== this._chartDrawVersion || this.data.activeView !== 'glucose'
      || this.data.showWeekPicker || this.data.loading || this.data.weekLoadFailed) return

    const points = (this.data.weekPoints || []).map((point) => {
      const value = point.value == null || point.value === '' ? null : Number(point.value)
      return { ...point, value: Number.isFinite(value) ? value : null }
    })
    const labels = points.map((p) => p.label)
    const brand = getTheme(getDisplaySettings().theme).brand

    const query = wx.createSelectorQuery()
    query.select('#weekChart').fields({ node: true, size: true }).exec((res) => {
      if (drawVersion !== this._chartDrawVersion || this.data.activeView !== 'glucose'
        || this.data.showWeekPicker || this.data.loading || this.data.weekLoadFailed) return
      if (!res[0] || !res[0].node || res[0].width <= 0 || res[0].height <= 0) {
        if (attempt < 4) {
          this._chartDrawTimer = setTimeout(() => this.drawWeekChart(drawVersion, attempt + 1), 50)
        } else {
          this.setData({ weekChartError: true })
        }
        return
      }
      if (this.data.weekChartError) this.setData({ weekChartError: false })
      const canvas = res[0].node
      const ctx = canvas.getContext('2d')
      const dpr = wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : wx.getSystemInfoSync().pixelRatio
      const width = res[0].width
      const height = res[0].height
      canvas.width = width * dpr
      canvas.height = height * dpr
      ctx.scale(dpr, dpr)

      const pad = { l: 40, r: 12, t: 16, b: 28 }
      const cw = width - pad.l - pad.r
      const ch = height - pad.t - pad.b

      ctx.clearRect(0, 0, width, height)
      ctx.strokeStyle = '#ddd'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(pad.l, pad.t)
      ctx.lineTo(pad.l, pad.t + ch)
      ctx.lineTo(pad.l + cw, pad.t + ch)
      ctx.stroke()

      const yAxis = getWeekYAxis(points)
      const minY = yAxis.min
      const maxY = yAxis.max
      const yTicks = yAxis.ticks

      ctx.font = '10px sans-serif'
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      yTicks.forEach((val) => {
        const y = pad.t + ch - ((val - minY) / (maxY - minY)) * ch
        ctx.strokeStyle = '#eee'
        ctx.beginPath()
        ctx.moveTo(pad.l, y)
        ctx.lineTo(pad.l + cw, y)
        ctx.stroke()
        ctx.fillStyle = '#888'
        ctx.fillText(String(val), pad.l - 6, y)
      })

      const stepX = points.length > 1 ? cw / (points.length - 1) : 0
      const toPoint = (value, i) => ({
        x: pad.l + i * stepX,
        y: pad.t + ch - ((value - minY) / (maxY - minY)) * ch
      })

      if (yAxis.values.length === 0) {
        ctx.fillStyle = '#aaa'
        ctx.textAlign = 'center'
        ctx.fillText(t('本周暂无记录', this.data.locale), pad.l + cw / 2, pad.t + ch / 2)
      } else {
        // 裁剪到坐标区域，异常值也不会覆盖横轴标签或相邻布局。
        ctx.save()
        ctx.beginPath()
        ctx.rect(pad.l - 6, pad.t - 6, cw + 12, ch + 12)
        ctx.clip()

        // 跳过无记录日，按日期顺序连接已有值；稀疏数据也能形成可见趋势。
        ctx.strokeStyle = brand
        ctx.lineWidth = 2.5
        const valuedPoints = []
        points.forEach((p, i) => {
          if (p.value != null) valuedPoints.push(toPoint(p.value, i))
        })
        if (valuedPoints.length > 1) {
          ctx.beginPath()
          valuedPoints.forEach((point, index) => {
            if (index === 0) ctx.moveTo(point.x, point.y)
            else ctx.lineTo(point.x, point.y)
          })
          ctx.stroke()
        }

        valuedPoints.forEach((point) => {
          ctx.fillStyle = brand
          ctx.beginPath()
          ctx.arc(point.x, point.y, 5, 0, Math.PI * 2)
          ctx.fill()
        })
        ctx.restore()
      }

      ctx.fillStyle = '#888'
      ctx.font = '11px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'alphabetic'
      labels.forEach((label, i) => {
        ctx.fillText(t(label, this.data.locale), pad.l + i * stepX, height - 8)
      })
    })
  },

  onViewMode(e) {
    const mode = e.currentTarget.dataset.mode
    if (mode !== 'month' && mode !== 'day') return
    if (mode === this.data.viewMode) return
    if (mode === 'month') {
      this._dayRequestVersion = (this._dayRequestVersion || 0) + 1
      this._vitalDayRequestVersion = (this._vitalDayRequestVersion || 0) + 1
      this.setData({ viewMode: mode, dayLoading: false, expandedMealId: '' })
      return
    }
    this.setData({ viewMode: mode }, () => {
      this.buildDayRecords(this.data.selectedDay)
    })
  },

  onDayTap(e) {
    const day = Number(e.currentTarget.dataset.day)
    if (!Number.isInteger(day) || day < 1 || day > new Date(this.data.year, this.data.month, 0).getDate()) return
    const selected = this.data.calendarDays.find((d) => d.day === day)
    this.setData({
      selectedDay: day,
      weekAnchorDate: '',
      selectedCount: selected ? selected.count : 0,
      viewMode: 'day'
    }, () => this.loadSummary())
  },

  onPrevDay() {
    this.shiftSelectedDay(-1)
  },

  onNextDay() {
    this.shiftSelectedDay(1)
  },

  shiftSelectedDay(offset) {
    const date = new Date(this.data.year, this.data.month - 1, this.data.selectedDay)
    date.setDate(date.getDate() + offset)
    const year = date.getFullYear()
    const month = date.getMonth() + 1
    const selectedDay = date.getDate()
    this.setData({ year, month, selectedDay, viewMode: 'day', weekAnchorDate: '' }, () => {
      this.loadSummary()
    })
  },

  onExport() {
    wx.navigateTo({ url: '/pages/export-data/export-data' })
  },

  onGoAi() {
    wx.switchTab({ url: '/pages/ai/ai' })
  }
})

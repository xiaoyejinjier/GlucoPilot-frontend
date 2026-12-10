const { applyDisplayToCurrentPage, getDisplaySettings, getTheme } = require('../../utils/display')
const { listDeviceDrafts, removeDeviceDraft, updateDeviceDraftSn, validateSerial } = require('../../utils/device-drafts')
const {
  fetchMyDevices,
  bindDevice,
  unbindDevice,
  clearDeviceHistory,
  syncDeviceGlucose,
  pullDeviceCloud,
  revokeDeviceCloudAuth,
  createSimDeviceAndSync,
  fetchDeviceSyncLogs,
  fetchDeviceSyncSamples
} = require('../../services/api')
const { buildRandomPayload } = require('../../services/device-sim-generator')
const { tryAutoCloudPull } = require('../../utils/device-cloud-sync')
const { getToken } = require('../../utils/request')
const { summarizePoints, buildLineSeries } = require('../../utils/sync-sample-chart')

function emptySyncSampleChart() {
  return buildLineSeries([])
}

function brandColor() {
  try {
    return getTheme(getDisplaySettings().theme).brand || '#2770cf'
  } catch (_) {
    return '#2770cf'
  }
}

const PROVIDERS = [
  { code: 'MOCK', name: '测试设备' },
  { code: 'HUAWEI', name: '华为健康' },
  { code: 'HEALTH_CONNECT', name: 'Health Connect' },
  { code: 'APPLE_HEALTH', name: '苹果健康' },
  { code: 'NIGHTSCOUT', name: 'Nightscout' }
]
const SYNC_PROVIDERS = new Set(PROVIDERS.map((p) => p.code))

function parseTime(value) {
  if (!value) return null
  const time = Date.parse(String(value).replace(' ', 'T'))
  return Number.isFinite(time) ? time : null
}

function enrichDevice(device) {
  const enabled = Number(device.deviceStatus) === 1
  const lastSyncDisplay = device.lastSyncAt
    ? String(device.lastSyncAt).replace('T', ' ').slice(0, 19)
    : '暂无同步记录'
  const provider = String(device.provider || '').toUpperCase()
  const cloudLinked = device.cloudLinked === true
  const isHuawei = provider === 'HUAWEI'
  let syncActionText = '演示同步'
  if (isHuawei && cloudLinked) syncActionText = '云同步'
  let syncText = device.lastSyncAt ? '最近同步：' + lastSyncDisplay : '尚未同步 · 可同步演示读数'
  if (isHuawei && cloudLinked) {
    syncText = device.lastSyncAt
      ? '云已授权 · 最近同步：' + lastSyncDisplay
      : '云已授权 · 可拉取厂商血糖'
  } else if (isHuawei) {
    syncText = device.lastSyncAt
      ? '未授权云 · 最近同步：' + lastSyncDisplay
      : '未授权云 · 可先授权或演示同步'
  }
  const categoryCode = String(device.deviceCategory || '').toUpperCase()
  const categoryLabel = ({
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
  })[categoryCode] || ''
  const modelLabel = device.deviceModel ? String(device.deviceModel) : ''
  return {
    ...device,
    id: String(device.id),
    online: enabled,
    statusText: enabled ? '已绑定' : '已停用',
    providerName: PROVIDERS.find((p) => p.code === device.provider)?.name || '其他设备',
    categoryLabel,
    modelLabel,
    cloudLinked,
    showCloudAuth: isHuawei && !cloudLinked,
    showCloudRevoke: isHuawei && cloudLinked,
    syncActionText,
    syncText,
    lastSyncDisplay
  }
}

function computeLastSyncLabel(devices) {
  const times = devices.map((d) => parseTime(d.lastSyncAt)).filter((t) => t != null)
  if (!times.length) return '—'
  const diff = Math.max(0, Date.now() - Math.max(...times))
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return Math.floor(diff / 60000) + '分钟'
  if (diff < 86400000) return Math.floor(diff / 3600000) + '小时'
  return Math.floor(diff / 86400000) + '天'
}

Page({
  data: {
    displayStyle: '',
    loading: false,
    loadError: '',
    boundDevices: [],
    boundCount: 0,
    drafts: [],
    lastSyncLabel: '—',
    providers: PROVIDERS,
    detailVisible: false,
    detail: {},
    snVisible: false,
    snDraftId: '',
    snInput: '',
    snError: '',
    bindVisible: false,
    bindDraft: {},
    bindProvider: 'HUAWEI',
    bindName: '',
    binding: false,
    unbinding: false,
    unbindVisible: false,
    unbindDevice: null,
    unbindNote: '',
    unbindDeleteHistory: false,
    clearingHistory: false,
    simVisible: false,
    simProvider: 'MOCK',
    simRange: 'day',
    simRanges: [
      { code: 'day', name: '今日' },
      { code: 'week', name: '近一周' },
      { code: 'month', name: '近一月' }
    ],
    simCreating: false,
    syncLogsExpanded: false,
    syncLogsLoading: false,
    syncLogs: [],
    selectedSyncLogId: '',
    syncSampleLoading: false,
    syncSampleEmpty: false,
    syncSampleError: '',
    syncSampleStats: { count: 0, avgText: '—', minText: '—', maxText: '—' },
    syncSampleChart: emptySyncSampleChart(),
    syncSampleSyncedAt: ''
  },

  onShow() {
    this._active = true
    // 设备管理是从「我的」压栈进入的普通页（不在 tabBar 里），不要再回写 tab 选中索引
    applyDisplayToCurrentPage()
    const token = getToken()
    if (this._token !== token) {
      this.setData({
        boundDevices: [],
        boundCount: 0,
        drafts: [],
        lastSyncLabel: '—',
        detailVisible: false,
        detail: {},
        snVisible: false,
        snInput: '',
        snDraftId: '',
        bindVisible: false,
        bindDraft: {},
        binding: false,
        unbinding: false,
        unbindVisible: false,
        unbindDevice: null,
        unbindNote: '',
        unbindDeleteHistory: false,
        clearingHistory: false,
        simVisible: false,
        simCreating: false,
        syncLogsExpanded: false,
        syncLogs: [],
        selectedSyncLogId: '',
        syncSampleLoading: false,
        syncSampleEmpty: false,
        syncSampleError: '',
        syncSampleStats: { count: 0, avgText: '—', minText: '—', maxText: '—' },
        syncSampleChart: emptySyncSampleChart(),
        syncSampleSyncedAt: ''
      })
    }
    this._token = token
    if (!token) {
      wx.reLaunch({ url: '/pages/login/login' })
      return
    }
    return this.refresh().then((ok) => {
      if (!ok || !this.current()) return
      return tryAutoCloudPull({ reason: 'devices-onShow' }).then((result) => {
        if (result && this.current()) return this.refresh()
      })
    })
  },

  onHide() {
    this.invalidate()
  },
  onUnload() {
    this.invalidate()
  },

  invalidate() {
    this._active = false
    this._run = (this._run || 0) + 1
    this._lifecycle = (this._lifecycle || 0) + 1
    this.setData({
      loading: false,
      binding: false,
      unbinding: false,
      unbindVisible: false,
      unbindDevice: null,
      unbindNote: '',
      unbindDeleteHistory: false,
      clearingHistory: false,
      bindVisible: false,
      snVisible: false,
      detailVisible: false,
      simVisible: false,
      simCreating: false
    })
  },

  current(token = this._token, lifecycle = this._lifecycle) {
    return this._active && !!token && getToken() === token && this._token === token && lifecycle === this._lifecycle
  },

  applyList(boundDevices, drafts) {
    this.setData({
      boundDevices,
      boundCount: boundDevices.length,
      drafts,
      lastSyncLabel: computeLastSyncLabel(boundDevices)
    })
  },

  async refresh() {
    if (!this.current()) return false
    const token = this._token
    const lifecycle = this._lifecycle
    const run = (this._run = (this._run || 0) + 1)
    this.setData({ loading: true, loadError: '', drafts: listDeviceDrafts(token) })
    try {
      const list = await fetchMyDevices()
      if (!this.current(token, lifecycle) || run !== this._run) return false
      this.applyList((list || []).map(enrichDevice), listDeviceDrafts(token))
      return true
    } catch (error) {
      if (this.current(token, lifecycle) && run === this._run) {
        this.setData({ loadError: error.message || '设备加载失败，请重试' })
      }
      return false
    } finally {
      if (this.current(token, lifecycle) && run === this._run) this.setData({ loading: false })
    }
  },

  onAddDevice() {
    if (this.current()) wx.navigateTo({ url: '/pages/device-add/device-add' })
  },

  onOpenSim() {
    if (!this.current() || this.data.simCreating) return
    this.setData({ simVisible: true, simProvider: 'MOCK', simRange: 'day', simCreating: false })
  },

  onCloseSim() {
    if (this.data.simCreating) return
    this.setData({ simVisible: false })
  },

  onPickSimProvider(event) {
    const code = event.currentTarget.dataset.provider
    if (!this.data.simCreating && SYNC_PROVIDERS.has(code)) this.setData({ simProvider: code })
  },

  onPickSimRange(event) {
    const code = event.currentTarget.dataset.range
    if (!this.data.simCreating && (code === 'day' || code === 'week' || code === 'month')) {
      this.setData({ simRange: code })
    }
  },

  async onSubmitSim() {
    if (!this.current() || !this.data.simVisible || this.data.simCreating) return
    const provider = this.data.simProvider
    const range = this.data.simRange || 'day'
    const token = this._token
    const lifecycle = this._lifecycle
    this.setData({ simCreating: true })
    wx.showLoading({ title: '生成中', mask: true })
    try {
      await createSimDeviceAndSync(provider, range)
      if (!this.current(token, lifecycle)) return
      this.setData({ simCreating: false, simVisible: false })
      wx.showToast({ title: '已生成并同步', icon: 'success' })
      await this.refresh()
    } catch (error) {
      if (this.current(token, lifecycle)) {
        this.setData({ simCreating: false })
        wx.showToast({ title: error.message || '生成失败', icon: 'none' })
      }
    } finally {
      wx.hideLoading()
    }
  },

  onAuthorizeCloud(event) {
    if (!this.current()) return
    const id = String(event.currentTarget.dataset.id || '')
    if (!id) return
    wx.navigateTo({
      url: '/pages/device-cloud-auth/device-cloud-auth?deviceId=' + encodeURIComponent(id)
    })
  },

  async onRevokeCloud(event) {
    if (!this.current()) return
    const id = String(event.currentTarget.dataset.id || '')
    const device = this.data.boundDevices.find((d) => d.id === id)
    if (!device) return
    const token = this._token
    const lifecycle = this._lifecycle
    wx.showModal({
      title: '撤销云授权',
      content: '确定撤销「' + device.deviceName + '」的华为健康授权？',
      confirmText: '撤销',
      success: async (result) => {
        if (!result.confirm || !this.current(token, lifecycle)) return
        wx.showLoading({ title: '处理中', mask: true })
        try {
          await revokeDeviceCloudAuth(id)
          if (!this.current(token, lifecycle)) return
          wx.showToast({ title: '已撤销', icon: 'success' })
          await this.refresh()
        } catch (error) {
          if (this.current(token, lifecycle)) {
            wx.showToast({ title: error.message || '撤销失败', icon: 'none' })
          }
        } finally {
          wx.hideLoading()
        }
      }
    })
  },

  async onSync(event) {
    if (!this.current() || this.data.loading) return
    const id = String(event.currentTarget.dataset.id)
    const device = this.data.boundDevices.find((d) => d.id === id)
    if (!device || !device.deviceSn) {
      wx.showToast({ title: '设备信息无效', icon: 'none' })
      return
    }
    const provider = String(device.provider || '').toUpperCase()
    if (!SYNC_PROVIDERS.has(provider)) {
      wx.showToast({ title: '不支持的厂商', icon: 'none' })
      return
    }
    const token = this._token
    const lifecycle = this._lifecycle
    wx.showLoading({ title: '同步中', mask: true })
    try {
      if (provider === 'HUAWEI' && device.cloudLinked) {
        await pullDeviceCloud({ deviceId: device.id })
      } else {
        let payload
        try {
          payload = buildRandomPayload(provider)
        } catch (error) {
          wx.showToast({ title: (error && error.message) || '无法生成同步数据', icon: 'none' })
          return
        }
        await syncDeviceGlucose({ provider, deviceSn: device.deviceSn, payload })
      }
      if (!this.current(token, lifecycle)) return
      wx.showToast({ title: '同步完成', icon: 'success' })
      await this.refresh()
    } catch (error) {
      if (this.current(token, lifecycle)) {
        wx.showToast({ title: error.message || '同步失败', icon: 'none' })
      }
    } finally {
      wx.hideLoading()
    }
  },

  onDetail(event) {
    if (!this.current()) return
    const device = this.data.boundDevices.find((d) => d.id === String(event.currentTarget.dataset.id))
    if (!device) return
    this.setData({
      detailVisible: true,
      detail: device,
      syncLogsExpanded: false,
      syncLogsLoading: false,
      syncLogs: [],
      selectedSyncLogId: '',
      syncSampleLoading: false,
      syncSampleEmpty: false,
      syncSampleError: '',
      syncSampleStats: { count: 0, avgText: '—', minText: '—', maxText: '—' },
      syncSampleChart: emptySyncSampleChart(),
      syncSampleSyncedAt: ''
    })
  },

  onCloseDetail() {
    this.setData({
      detailVisible: false,
      syncLogsExpanded: false,
      syncLogsLoading: false,
      syncLogs: [],
      selectedSyncLogId: '',
      syncSampleLoading: false,
      syncSampleEmpty: false,
      syncSampleError: '',
      syncSampleStats: { count: 0, avgText: '—', minText: '—', maxText: '—' },
      syncSampleChart: emptySyncSampleChart(),
      syncSampleSyncedAt: ''
    })
  },

  onToggleSyncLogs() {
    if (!this.current() || !this.data.detailVisible) return
    const next = !this.data.syncLogsExpanded
    this.setData({
      syncLogsExpanded: next,
      selectedSyncLogId: next ? this.data.selectedSyncLogId : '',
      syncSampleEmpty: next ? this.data.syncSampleEmpty : false,
      syncSampleError: next ? this.data.syncSampleError : '',
      syncSampleStats: next
        ? this.data.syncSampleStats
        : { count: 0, avgText: '—', minText: '—', maxText: '—' },
      syncSampleChart: next ? this.data.syncSampleChart : emptySyncSampleChart(),
      syncSampleSyncedAt: next ? this.data.syncSampleSyncedAt : ''
    })
    if (next && this.data.detail && this.data.detail.id) this.loadSyncLogs(this.data.detail.id)
  },

  async loadSyncLogs(deviceId) {
    if (!this.current()) return
    const token = this._token
    const lifecycle = this._lifecycle
    this.setData({ syncLogsLoading: true })
    try {
      const list = await fetchDeviceSyncLogs(deviceId, 10)
      if (!this.current(token, lifecycle)) return
      const rows = (list || []).map((row) => ({
        id: String(row.id),
        provider: row.provider || '',
        sampleCount: row.sampleCount == null ? 0 : Number(row.sampleCount),
        createdCount: row.createdCount == null ? 0 : Number(row.createdCount),
        remark: row.remark || '',
        syncedAt: row.syncedAt ? String(row.syncedAt).replace('T', ' ').slice(0, 19) : '—'
      }))
      this.setData({ syncLogsLoading: false, syncLogs: rows })
      if (rows.length) {
        const keep = rows.some((row) => row.id === this.data.selectedSyncLogId)
        this.onSelectSyncLog({ currentTarget: { dataset: { id: keep ? this.data.selectedSyncLogId : rows[0].id } } })
      } else {
        this.setData({
          selectedSyncLogId: '',
          syncSampleEmpty: true,
          syncSampleError: '',
          syncSampleStats: { count: 0, avgText: '—', minText: '—', maxText: '—' },
          syncSampleChart: emptySyncSampleChart(),
          syncSampleSyncedAt: ''
        })
      }
    } catch (error) {
      if (this.current(token, lifecycle)) {
        this.setData({
          syncLogsLoading: false,
          syncLogs: [],
          selectedSyncLogId: '',
          syncSampleEmpty: false,
          syncSampleError: '',
          syncSampleChart: emptySyncSampleChart()
        })
        wx.showToast({ title: error.message || '加载同步记录失败', icon: 'none' })
      }
    }
  },

  async onSelectSyncLog(event) {
    if (!this.current() || !this.data.detailVisible || !this.data.detail || !this.data.detail.id) return
    const logId = String((event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.id) || '')
    if (!logId) return
    const token = this._token
    const lifecycle = this._lifecycle
    const run = (this._sampleRun = (this._sampleRun || 0) + 1)
    this.setData({
      selectedSyncLogId: logId,
      syncSampleLoading: true,
      syncSampleEmpty: false,
      syncSampleError: '',
      syncSampleSyncedAt: ''
    })
    try {
      const data = await fetchDeviceSyncSamples(this.data.detail.id, logId)
      if (!this.current(token, lifecycle) || run !== this._sampleRun) return
      const points = data.points || []
      const stats = summarizePoints(points)
      this.setData({
        syncSampleLoading: false,
        syncSampleEmpty: stats.count === 0,
        syncSampleError: '',
        syncSampleStats: stats,
        syncSampleChart: buildLineSeries(points, brandColor()),
        syncSampleSyncedAt: data.syncedAt || ''
      })
    } catch (error) {
      if (this.current(token, lifecycle) && run === this._sampleRun) {
        this.setData({
          syncSampleLoading: false,
          syncSampleEmpty: false,
          syncSampleError: error.message || '加载同步样本失败',
          syncSampleStats: { count: 0, avgText: '—', minText: '—', maxText: '—' },
          syncSampleChart: emptySyncSampleChart(),
          syncSampleSyncedAt: ''
        })
      }
    }
  },

  onUnbind(event) {
    if (!this.current() || this.data.unbinding) return
    const id = event.currentTarget.dataset.id
    if (id == null || id === '') {
      wx.showToast({ title: '设备 ID 无效', icon: 'none' })
      return
    }
    const device = this.data.boundDevices.find((d) => d.id === String(id))
    if (!device) return
    this.setData({
      unbindVisible: true,
      unbindDevice: device,
      unbindNote: '确定解绑「' + device.deviceName + '」？',
      unbindDeleteHistory: false
    })
  },

  onCloseUnbind() {
    if (this.data.unbinding) return
    this.setData({ unbindVisible: false, unbindDevice: null, unbindNote: '', unbindDeleteHistory: false })
  },

  onToggleUnbindDeleteHistory() {
    if (this.data.unbinding) return
    this.setData({ unbindDeleteHistory: !this.data.unbindDeleteHistory })
  },

  async onConfirmUnbind() {
    if (!this.current() || this.data.unbinding || !this.data.unbindDevice) return
    const device = this.data.unbindDevice
    const deleteHistory = !!this.data.unbindDeleteHistory
    if (deleteHistory) {
      const confirmed = await new Promise((resolve) => {
        wx.showModal({
          title: '确认删除历史',
          content: '将永久删除该设备同步的体征、同步样本，以及本设备写入的九时段血糖（手填/OCR 保留），且不可恢复。确定继续？',
          // 微信 confirmText 最多 4 个汉字，超长会直接 fail
          confirmText: '确认删除',
          confirmColor: '#cf222e',
          success: (res) => resolve(!!res.confirm),
          fail: () => resolve(false)
        })
      })
      if (!confirmed || !this.current()) return
    }
    const token = this._token
    const lifecycle = this._lifecycle
    this.setData({ unbinding: true })
    try {
      await unbindDevice(device.id, { deleteHistory })
      if (!this.current(token, lifecycle)) return
      this.applyList(
        this.data.boundDevices.filter((d) => d.id !== device.id),
        this.data.drafts
      )
      this.setData({
        unbindVisible: false,
        unbindDevice: null,
        unbindNote: '',
        unbindDeleteHistory: false
      })
      if (this.data.detailVisible && this.data.detail && this.data.detail.id === device.id) {
        this.setData({ detailVisible: false, syncLogsExpanded: false, syncLogs: [] })
      }
      wx.showToast({
        title: deleteHistory ? '已解绑并清除历史' : '已解绑',
        icon: 'success'
      })
      await this.refresh()
    } catch (error) {
      if (this.current(token, lifecycle)) {
        wx.showToast({ title: error.message || '解绑失败', icon: 'none' })
      }
    } finally {
      if (this.current(token, lifecycle)) this.setData({ unbinding: false })
    }
  },

  onClearDeviceHistory() {
    if (!this.current() || this.data.clearingHistory || !this.data.detail || !this.data.detail.id) return
    const device = this.data.detail
    const token = this._token
    const lifecycle = this._lifecycle
    wx.showModal({
      title: '清除该设备历史',
      content: '删除该设备同步的体征、同步样本/流水，以及本设备写入的九时段血糖（手填/OCR 保留）。设备保持绑定。此操作不可恢复。',
      confirmText: '清除',
      confirmColor: '#cf222e',
      success: async (result) => {
        if (!result.confirm || !this.current(token, lifecycle) || this.data.clearingHistory) return
        this.setData({ clearingHistory: true })
        try {
          await clearDeviceHistory(device.id)
          if (!this.current(token, lifecycle)) return
          this.setData({
            syncLogs: [],
            syncLogsExpanded: false,
            syncSampleStats: { count: 0, avgText: '—', minText: '—', maxText: '—' },
            syncSampleChart: emptySyncSampleChart(),
            syncSampleSyncedAt: '',
            syncSampleEmpty: true,
            syncSampleError: ''
          })
          wx.showToast({ title: '历史已清除', icon: 'success' })
          await this.refresh()
        } catch (error) {
          if (this.current(token, lifecycle)) {
            wx.showToast({ title: error.message || '清除失败', icon: 'none' })
          }
        } finally {
          if (this.current(token, lifecycle)) this.setData({ clearingHistory: false })
        }
      }
    })
  },

  onRemoveDraft(event) {
    if (this.current() && !this.data.binding) {
      this.applyList(this.data.boundDevices, removeDeviceDraft(this._token, event.currentTarget.dataset.id))
    }
  },

  onSupplementSn(event) {
    if (!this.current()) return
    const draft = this.data.drafts.find((d) => d.id === event.currentTarget.dataset.id)
    if (draft) this.setData({ snVisible: true, snDraftId: draft.id, snInput: draft.sn || '', snError: '' })
  },

  onCloseSn() {
    this.setData({ snVisible: false, snDraftId: '', snInput: '', snError: '' })
  },

  onSnInput(event) {
    this.setData({ snInput: event.detail.value, snError: '' })
  },

  onSaveSn() {
    if (!this.current()) return
    try {
      validateSerial(this.data.snInput)
      const drafts = updateDeviceDraftSn(this._token, this.data.snDraftId, this.data.snInput)
      this.onCloseSn()
      this.applyList(this.data.boundDevices, drafts)
      wx.showToast({ title: '已补充 SN', icon: 'success' })
    } catch (error) {
      this.setData({ snError: error.message || 'SN 无效' })
    }
  },

  onConfirmBind(event) {
    if (!this.current() || this.data.binding) return
    const draft = this.data.drafts.find((d) => d.id === event.currentTarget.dataset.id)
    if (!draft || !draft.sn) {
      wx.showToast({ title: '请先补充 SN', icon: 'none' })
      return
    }
    this.setData({
      bindVisible: true,
      bindDraft: draft,
      bindProvider: 'HUAWEI',
      bindName: draft.name || ''
    })
  },

  onCloseBind() {
    if (!this.data.binding) this.setData({ bindVisible: false })
  },

  onBindNameInput(event) {
    if (!this.data.binding) this.setData({ bindName: event.detail.value })
  },

  onPickProvider(event) {
    const code = event.currentTarget.dataset.provider
    if (!this.data.binding && PROVIDERS.some((p) => p.code === code)) this.setData({ bindProvider: code })
  },

  async onSubmitBind() {
    if (!this.current() || !this.data.bindVisible || this.data.binding) return
    const draft = this.data.bindDraft
    const token = this._token
    const lifecycle = this._lifecycle
    if (!draft || !draft.sn) return
    this.setData({ binding: true })
    try {
      const result = await bindDevice({
        deviceSn: draft.sn,
        provider: this.data.bindProvider,
        deviceName: this.data.bindName
      })
      if (!this.current(token, lifecycle)) return
      const drafts = removeDeviceDraft(token, draft.id)
      const item = enrichDevice(result)
      this.applyList([item, ...this.data.boundDevices.filter((d) => d.id !== item.id)], drafts)
      this.setData({ bindVisible: false, bindDraft: {} })
      wx.showToast({ title: '绑定成功', icon: 'success' })
      await this.refresh()
    } catch (error) {
      if (this.current(token, lifecycle)) {
        wx.showToast({ title: error.message || '绑定失败', icon: 'none' })
      }
    } finally {
      if (this.current(token, lifecycle)) this.setData({ binding: false })
    }
  },

  noop() {},

  async onPullDownRefresh() {
    try {
      await this.refresh()
    } finally {
      wx.stopPullDownRefresh()
    }
  }
})

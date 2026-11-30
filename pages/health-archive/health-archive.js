const { fetchMe } = require('../../services/api')
const records = require('../../services/health-records')
const { getUserInfo, saveUserInfo } = require('../../utils/storage')
const social = require('../../utils/community')
const { applyDisplayToCurrentPage } = require('../../utils/display')

Page({
  data: {
    userInfo: {}, displayStyle: '', source: 'ALL', records: [],
    loading: false, error: '', pageNum: 0, hasMore: false,
    sources: [{ code: 'ALL', label: '全部病例' }, { code: 'MINI', label: '小程序问诊' }, { code: 'HOSPITAL', label: '医院问诊' }]
  },
  onShow() {
    if (!getApp().checkLogin()) { social.end(this); this.setData({ userInfo: {}, records: [] }); return }
    if (this._communityToken && !social.sameAccount(this)) this.setData({ userInfo: {}, records: [], source: 'ALL' })
    social.begin(this)
    applyDisplayToCurrentPage()
    this.loadUserInfo()
    this.load(true)
  },
  onHide() { social.end(this); this._run = (this._run || 0) + 1 },
  onUnload() { this.onHide() },
  onEditProfile() { if (social.active(this)) wx.navigateTo({ url: '/pages/profile-edit/profile-edit' }) },
  async loadUserInfo() {
    const version = this._communityVersion
    const cached = getUserInfo()
    if (cached) this.setData({ userInfo: cached })
    try {
      const userInfo = await fetchMe()
      if (!social.active(this, version)) return
      saveUserInfo(userInfo)
      this.setData({ userInfo })
    } catch (error) { if (social.active(this, version)) social.failure(this, error, version) }
  },
  async load(reset = true) {
    if (!social.active(this) || (!reset && (this.data.loading || !this.data.hasMore))) return
    const version = this._communityVersion, run = this._run = (this._run || 0) + 1
    const pageNum = reset ? 1 : this.data.pageNum + 1
    this.setData({ loading: true, error: '', ...(reset ? { records: [], hasMore: false } : {}) })
    try {
      const page = await records.list({ source: this.data.source, pageNum, pageSize: 10 })
      if (!social.active(this, version) || run !== this._run) return
      const incoming = (page.records || []).map(item => ({
        ...item, id: String(item.id), key: `${item.source}_${item.id}`,
        dateLabel: String(item.occurredAt || '').slice(0, 10),
        sourceLabel: item.source === 'MINI' ? '小程序问诊' : '医院问诊',
        statusLabel: item.status === 'REPORT_READY' ? '已出具问诊单' : item.status === 'CLOSED' ? '已结束' : item.source === 'MINI' ? '接诊中' : '已归档'
      }))
      const merged = new Map((reset ? [] : this.data.records).map(row => [row.key, row]))
      incoming.forEach(row => merged.set(row.key, row))
      this.setData({ records: Array.from(merged.values()), pageNum, loading: false, hasMore: pageNum < Number(page.pages) })
    } catch (error) {
      if (social.active(this, version) && run === this._run) {
        this.setData({ loading: false, error: error.message || '病例加载失败，请重试' })
        social.failure(this, error, version)
      }
    }
  },
  onSource(event) {
    const source = event.currentTarget.dataset.code
    if (!social.active(this) || !['ALL', 'MINI', 'HOSPITAL'].includes(source) || source === this.data.source) return
    this.setData({ source })
    return this.load(true)
  },
  onOpen(event) {
    const row = this.data.records.find(item => item.key === event.currentTarget.dataset.key)
    if (!social.active(this) || !row || !/^[1-9]\d*$/.test(row.id)) return
    const page = row.source === 'MINI' ? 'consultation-detail' : 'hospital-record'
    wx.navigateTo({ url: `/pages/${page}/${page}?id=${row.id}` })
  },
  onAddHospital() { if (social.active(this)) wx.navigateTo({ url: '/pages/hospital-record/hospital-record' }) },
  onRetry() { return this.load(!this.data.records.length) },
  onReachBottom() { return this.load(false) },
  async onPullDownRefresh() { try { await this.load(true) } finally { wx.stopPullDownRefresh() } }
})

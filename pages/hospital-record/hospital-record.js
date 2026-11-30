const api = require('../../services/health-records')
const { getToken } = require('../../utils/request')
const { getTodayKey } = require('../../utils/storage')
const { requestId } = require('../../utils/community')
const { BIZ_TYPE, MAX_IMAGE_BYTES, uploadMediaFile } = require('../../utils/media')
const { loadPhoto } = require('../../utils/health-record-media')
const { applyDisplayToCurrentPage } = require('../../utils/display')
const { formatHospitalRecord } = require('../../utils/hospital-record-format')

function emptyForm() { return { title: '', hospital: '', doctorName: '', visitDate: '', recordText: '' } }

Page({
  data: {
    displayStyle: '', readonly: false, form: emptyForm(), mediaId: '', photo: '',
    loading: false, uploading: false, recognizing: false, saving: false,
    error: '', recognitionError: '', imageError: '', today: '',
    formattedBlocks: [], textEditing: true, showOriginal: false
  },
  onLoad(options = {}) { this._id = /^[1-9]\d*$/.test(String(options.id || '')) ? String(options.id) : '' },
  onShow() {
    if (!getApp().checkLogin()) {
      this._owner = ''
      this.setData({ form: emptyForm(), photo: '', mediaId: '', loading: false, error: '', formattedBlocks: [], textEditing: true, showOriginal: false })
      return
    }
    const token = getToken()
    if (this._owner !== token) {
      this._owner = token
      this._generation = (this._generation || 0) + 1
      this._loaded = false
      this._requestId = ''
      this.setData({ form: emptyForm(), mediaId: '', photo: '', readonly: !!this._id,
        loading: false, uploading: false, recognizing: false, saving: false, error: '', recognitionError: '', imageError: '',
        formattedBlocks: [], textEditing: true, showOriginal: false })
    }
    this._unloaded = false
    this.setData({ today: getTodayKey(new Date()) })
    applyDisplayToCurrentPage()
    if (this._id && !this._loaded) this.loadDetail()
  },
  onUnload() { this._unloaded = true; this._generation = (this._generation || 0) + 1 },
  current(generation = this._generation) { return !this._unloaded && !!this._owner && this._owner === getToken() && generation === this._generation },
  busy() { return this.data.uploading || this.data.recognizing || this.data.saving || this.data.loading },
  dirty() {
    this._requestId = ''
    if (wx.enableAlertBeforeUnload) wx.enableAlertBeforeUnload({ message: '病例尚未保存，确定离开吗？' })
  },
  async loadDetail() {
    if (!this.current() || this.data.loading) return
    const generation = this._generation
    this.setData({ loading: true, error: '' })
    try {
      const row = await api.detail(this._id)
      if (!this.current(generation)) return
      this._loaded = true
      this.setData({ form: { title: row.title, hospital: row.hospital, doctorName: row.doctorName,
        visitDate: row.visitDate, recordText: row.recordText }, mediaId: String(row.mediaId), readonly: true, loading: false,
        formattedBlocks: formatHospitalRecord(row.recordText), showOriginal: false })
      this.loadImage(row.imagePath)
    } catch (error) { if (this.current(generation)) this.setData({ loading: false, error: error.message || '病例加载失败，请重试' }) }
  },
  async loadImage(path) {
    const generation = this._generation
    this.setData({ imageError: '' })
    try {
      const photo = await loadPhoto(path || `/api/v1/health-record-media/${this.data.mediaId}`)
      if (this.current(generation)) this.setData({ photo })
    } catch (error) { if (this.current(generation)) this.setData({ imageError: error.message || '医院单据图片加载失败' }) }
  },
  async onChoosePhoto() {
    if (!this.current() || this.data.readonly || this.busy()) return
    const generation = this._generation, current = () => this.current(generation)
    this.setData({ uploading: true, error: '', recognitionError: '' })
    try {
      const selected = await new Promise((resolve, reject) => wx.chooseMedia({
        count: 1, mediaType: ['image'], sourceType: ['camera', 'album'], sizeType: ['compressed'], success: resolve, fail: reject
      }))
      if (!current()) return
      const file = (selected.tempFiles || [])[0]
      if (!file) return
      const saved = await uploadMediaFile(BIZ_TYPE.HOSPITAL_RECORD, file.tempFilePath,
        { maxBytes: MAX_IMAGE_BYTES, label: '医院单据图片', isCurrent: current })
      if (!current()) return
      this.dirty()
      this.setData({ mediaId: String(saved.id), photo: file.tempFilePath, form: emptyForm(), imageError: '', uploading: false,
        formattedBlocks: [], textEditing: true })
      await this.onRecognize()
    } catch (error) {
      if (current() && !/cancel/i.test(error.errMsg || '')) this.setData({ error: error.message || '图片上传失败，请重试' })
    } finally { if (current()) this.setData({ uploading: false }) }
  },
  async onRecognize() {
    if (!this.current() || this.data.readonly || this.busy() || !this.data.mediaId) return
    const generation = this._generation
    this.setData({ recognizing: true, recognitionError: '' })
    try {
      const draft = await api.recognize(this.data.mediaId)
      if (!this.current(generation)) return
      this.dirty()
      this.setData({ form: { title: draft.title || '医院问诊记录', hospital: draft.hospital || '', doctorName: draft.doctorName || '',
        visitDate: draft.visitDate || '', recordText: draft.recordText || '' },
        formattedBlocks: formatHospitalRecord(draft.recordText), textEditing: !draft.recordText })
    } catch (error) {
      if (this.current(generation)) this.setData({ recognitionError: error.message || '识别失败，可以重试或手动填写' })
    } finally { if (this.current(generation)) this.setData({ recognizing: false }) }
  },
  onInput(event) {
    if (!this.current() || this.data.readonly || this.busy()) return
    const field = event.currentTarget.dataset.field
    if (!['title', 'hospital', 'doctorName', 'recordText'].includes(field)) return
    this.dirty()
    this.setData({ [`form.${field}`]: event.detail.value, error: '' })
  },
  onDate(event) {
    if (!this.current() || this.data.readonly || this.busy()) return
    this.dirty()
    this.setData({ 'form.visitDate': event.detail.value, error: '' })
  },
  onToggleText() {
    if (!this.current() || this.data.readonly || this.busy()) return
    this.setData({ textEditing: !this.data.textEditing, formattedBlocks: formatHospitalRecord(this.data.form.recordText) })
  },
  onToggleOriginal() {
    if (this.current() && this.data.readonly) this.setData({ showOriginal: !this.data.showOriginal })
  },
  async onSave() {
    if (!this.current() || this.data.readonly || this.busy()) return
    const form = this.data.form
    let error = ''
    if (!this.data.mediaId) error = '请先上传医院单据图片'
    else if (!form.title.trim()) error = '请填写病例标题'
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(form.visitDate) || form.visitDate < '1900-01-01' || form.visitDate > this.data.today) error = '请选择有效的就诊日期'
    else if (!form.recordText.trim()) error = '请核对并填写单据文字'
    if (error) { this.setData({ error }); wx.showToast({ title: error, icon: 'none' }); return }
    const generation = this._generation
    this._requestId = this._requestId || requestId()
    this.setData({ saving: true, error: '' })
    try {
      const row = await api.save({ ...form, mediaId: this.data.mediaId, clientRequestId: this._requestId })
      if (!this.current(generation)) return
      this._id = String(row.id)
      this._loaded = true
      this.setData({ readonly: true, form: { title: row.title, hospital: row.hospital, doctorName: row.doctorName,
        visitDate: row.visitDate, recordText: row.recordText }, formattedBlocks: formatHospitalRecord(row.recordText), showOriginal: false })
      if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload()
      wx.showToast({ title: '病例已保存', icon: 'success' })
    } catch (error) { if (this.current(generation)) this.setData({ error: error.message || '保存失败，内容已保留，请重试' }) }
    finally { if (this.current(generation)) this.setData({ saving: false }) }
  },
  onPreviewPhoto() { if (this.current() && this.data.photo) wx.previewImage({ urls: [this.data.photo], current: this.data.photo }) },
  onRetryImage() { return this.loadImage() },
  onRetry() { return this.loadDetail() }
})

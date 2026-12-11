const { readBody, toEditorDelta, fromEditorDelta } = require('../../utils/article-body')
const { getToken } = require('../../utils/request')

/** 文章正文编辑器：原生选区加粗，受控格式保存，父页负责草稿及发布。 */
Component({
  properties: {
    value: { type: String, value: '', observer(value) { this.syncValue(value) } },
    disabled: { type: Boolean, value: false },
    placeholder: { type: String, value: '' }
  },
  data: { ready: false, bold: false, textLength: 0 },
  lifetimes: {
    attached() { this._alive = true },
    detached() { this._alive = false; this._context = null; this._syncRun = (this._syncRun || 0) + 1 }
  },
  methods: {
    /** 父页读取草稿、清空正文或切换账号时同步内容；不回写成用户输入。 */
    syncValue(value) {
      const body = String(value || '')
      this.setData({ textLength: readBody(body).text.length })
      if (body === this._accepted && this._contextToken === getToken()) return
      this._accepted = body
      this._contextToken = getToken()
      if (!this._context || !this._alive) return
      const run = this._syncRun = (this._syncRun || 0) + 1
      this._syncing = true
      this._context.setContents({
        delta: toEditorDelta(body),
        complete: () => { if (this._alive && run === this._syncRun) this._syncing = false }
      })
    },
    /** 获取本组件内的原生编辑器上下文，页面销毁后忽略迟到回调。 */
    onEditorReady() {
      this.createSelectorQuery().select('#body-editor').context(result => {
        if (!this._alive || !result || !result.context) return
        this._context = result.context
        this._accepted = null
        this.syncValue(this.data.value)
        this.setData({ ready: true })
      }).exec()
    },
    onEditorFocus() { this._focusToken = getToken() },
    onEditorStatus(event) { this.setData({ bold: !!(event.detail && event.detail.bold) }) },
    /** 保留选区触发加粗；兼容触摸与电脑点击，避免一次触摸切换两次。 */
    onBoldTouch() { this._lastBoldTouch = Date.now(); this.toggleBold() },
    onBoldTap() { if (!this._lastBoldTouch || Date.now() - this._lastBoldTouch > 400) this.toggleBold() },
    toggleBold() {
      if (this.data.disabled || !this._context || !getToken() || this._contextToken !== getToken()) return
      this._context.format('bold')
    },
    /** 输入只接收本账号的文字和bold；保留既有8000字符存储上限。 */
    onEditorInput(event) {
      if (!this._alive || this._syncing || this.data.disabled || !this._focusToken || this._focusToken !== getToken()) return
      const result = fromEditorDelta(event.detail && event.detail.delta)
      if (result.body.length > 8000) {
        wx.showToast({ title: '正文格式和文字合计最多8000字，请适当精简', icon: 'none' })
        const accepted = this._accepted
        this._accepted = null
        this.syncValue(accepted)
        return
      }
      if (result.body === this._accepted) return
      this._accepted = result.body
      this.setData({ textLength: result.text.length })
      this.triggerEvent('change', { value: result.body })
    }
  }
})

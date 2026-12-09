const { getToken } = require('../../utils/request')
const { applyDisplayToCurrentPage } = require('../../utils/display')

/** 个性签名编辑页：通过页面事件通道接收和回传草稿，不单独修改服务端资料。 */
Page({
  data: { displayStyle: '', bio: '', ready: false },

  /** 从资料页接收原文；身份变化或返回后不再接受迟到草稿。 */
  onLoad() {
    this._token = getToken()
    this._disposed = false
    this._channel = this.getOpenerEventChannel()
    this._onInitial = value => {
      if (!this.current() || this._returning || this.data.ready) return
      const bio = value && typeof value.bio === 'string' ? value.bio.slice(0, 160) : ''
      this.setData({ bio, ready: true })
    }
    this._channel.on('initBio', this._onInitial)
  },

  /** 主题和字号沿用系统设置，切换账号后清空旧草稿并退出编辑。 */
  onShow() {
    applyDisplayToCurrentPage()
    if (!this.current()) {
      this.setData({ bio: '', ready: false })
      wx.navigateBack()
    }
  },

  /** 页面退出时移除监听，草稿不写入本地持久化存储。 */
  onUnload() {
    this._disposed = true
    if (this._channel && this._channel.off) this._channel.off('initBio', this._onInitial)
  },

  /** 编辑会话仅对打开页面时的当前账号有效。 */
  current() { return !this._disposed && !!this._token && this._token === getToken() },

  /** 更新原文和实时字数，清空签名也是有效操作。 */
  onInput(event) {
    if (!this.current() || !this.data.ready || this._returning) return
    this.setData({ bio: event.detail.value.slice(0, 160) })
  },

  /** 完成后回填资料草稿；取消返回不会改变原签名。 */
  onDone() {
    if (!this.current() || !this.data.ready || this._returning) return
    this._returning = true
    this._channel.emit('bioUpdated', { bio: this.data.bio })
    wx.navigateBack({ fail: () => { this._returning = false } })
  }
})

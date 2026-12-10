const api = require('../../services/api')
const player = require('../../utils/speech-player')

/**
 * 播报按钮：挂在一条回答下面，点一下把这条回答念出来。
 *
 * <h2>为什么把状态放在组件里而不是页面里</h2>
 * 每条回答都有自己的「播报 / 停止」两态。页面只需要知道「当前在念哪一条」，
 * 由播放器统一广播；组件订阅广播后只认自己的资产键，别人的声音与自己无关。
 * 这样加多少条消息都不会让页面状态膨胀。
 *
 * @property {string} text 要念的正文（可含 Markdown，服务端清洗）
 * @property {string} voice 音色编码，空表示用服务端默认
 */
Component({
  properties: {
    /** 待播报文本；空文本时按钮置灰不可点。 */
    text: { type: String, value: '' },
    /** 音色编码，仅做透传；真正的校验在服务端。 */
    voice: { type: String, value: '' },
    /** 按钮文案（由页面传入翻译后的字符串）。 */
    label: { type: String, value: '播报' },
    /** 播放中的文案。 */
    stopLabel: { type: String, value: '停止' }
  },

  data: {
    /** idle | loading | playing */
    phase: 'idle'
  },

  lifetimes: {
    attached() {
      this._assetKey = ''
      this._unsubscribe = player.subscribe((state) => {
        // 一条回答可能被切成多段：groupKey 是本条回答的首段，key 是当前正在播的段
        const mine =
          this._assetKey && (state.groupKey === this._assetKey || state.key === this._assetKey)
        if (state.phase === 'playing' && mine) {
          this.setData({ phase: 'playing' })
        } else if (state.phase === 'idle') {
          // 播放结束、被停掉、或别的回答开始播：本按钮都回到待播
          this.setData({ phase: 'idle' })
        } else if (state.phase === 'loading' && mine) {
          this.setData({ phase: 'loading' })
        } else {
          this.setData({ phase: 'idle' })
        }
      })
    },
    detached() {
      if (this._unsubscribe) this._unsubscribe()
      this._unsubscribe = null
    }
  },

  methods: {
    onTap() {
      const text = String(this.data.text || '').trim()
      if (!text) return
      if (this.data.phase === 'playing') {
        player.stop()
        return
      }
      if (this.data.phase === 'loading') return
      this.setData({ phase: 'loading' })
      api
        .synthesizeSpeech({ text, voice: this.data.voice || undefined })
        .then((data) => {
          this._assetKey = (data && data.assetKey) || ''
          // speak 支持 segments：长回答会按段连播，而不是只念前 120 字
          return player.speak(data)
        })
        .catch((err) => {
          this.setData({ phase: 'idle' })
          wx.showToast({ title: (err && err.message) || '播报失败，稍后再试', icon: 'none' })
        })
    }
  }
})

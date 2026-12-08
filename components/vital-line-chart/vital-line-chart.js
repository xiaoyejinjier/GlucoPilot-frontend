const { drawVitalChart } = require('../../utils/vital-line-chart')
const { t } = require('../../utils/locales/en')

/** 独立Canvas只绘制当前轮播项；切换后重取尺寸，异步绘制不能越过隐藏/卸载边界。 */
Component({
  properties: {
    chart: { type: Object, value: {} }, active: { type: Boolean, value: false },
    blocked: { type: Boolean, value: false }, status: { type: String, value: 'loading' },
    locale: { type: String, value: 'zh-CN' }
  },
  observers: { 'chart, active, blocked, status, locale': function () { this.scheduleDraw() } },
  lifetimes: {
    ready() { this._ready = true; this.scheduleDraw() },
    detached() { this._ready = false; this.cancelDraw() }
  },
  pageLifetimes: {
    hide() { this._hidden = true; this.cancelDraw() },
    show() { this._hidden = false; this.scheduleDraw() },
    resize() { this.scheduleDraw() }
  },
  methods: {
    cancelDraw() {
      this._version = (this._version || 0) + 1
      if (this._timer) clearTimeout(this._timer)
      this._timer = null
    },
    scheduleDraw(attempt = 0) {
      this.cancelDraw()
      if (!this._ready || this._hidden || !this.data.active || this.data.blocked) return
      const version = this._version
      wx.nextTick(() => {
        if (version !== this._version) return
        this._timer = setTimeout(() => this.draw(version, attempt), attempt ? 160 : 40)
      })
    },
    draw(version, attempt) {
      if (version !== this._version || !this._ready || this._hidden || !this.data.active || this.data.blocked) return
      wx.createSelectorQuery().in(this).select('#vitalTrendCanvas').fields({ node: true, size: true }).exec(result => {
        if (version !== this._version || !this.data.active || this.data.blocked || this._hidden || !this._ready) return
        const field = result[0]
        if (!field || !field.node || !field.width || !field.height) {
          if (attempt < 5) this.scheduleDraw(attempt + 1)
          return
        }
        const canvas = field.node, ctx = canvas.getContext('2d')
        const dpr = wx.getWindowInfo().pixelRatio || 1
        canvas.width = field.width * dpr; canvas.height = field.height * dpr
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.scale(dpr, dpr)
        drawVitalChart(ctx, field.width, field.height, this.data.chart, value => t(value, this.data.locale) || value)
      })
    }
  }
})

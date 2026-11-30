const { daysInMonth, formatBirth, validateBirthInput, todayISO } = require('../../utils/birth-date')

const MIN_DATE = '1900-01-01'
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']
const MONTH_NAMES = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月']

function pad2(value) {
  return String(value).padStart(2, '0')
}

function dateOf(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`
}

/** 按月生成 7 列日历（周一起始），整月天数按真实月份取，31 号不再被截断。 */
function buildWeeks(year, month, draft, today) {
  const cells = []
  const offset = (new Date(year, month - 1, 1).getDay() + 6) % 7
  for (let i = 0; i < offset; i++) cells.push({ key: `blank-${i}`, blank: true })
  const total = daysInMonth(year, month)
  for (let day = 1; day <= total; day++) {
    const date = dateOf(year, month, day)
    cells.push({
      key: date,
      day,
      date,
      selected: date === draft,
      disabled: date < MIN_DATE || date > today
    })
  }
  // 固定补满 6 行：切换月份/年份时面板高度不变，避免日历跳动
  while (cells.length % 7 || cells.length < 42) cells.push({ key: `tail-${cells.length}`, blank: true })
  const weeks = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

/**
 * 出生日期输入：手输 + 日历面板（周一起始，可选真实月末 31 号）。
 * 对外只收发标准值（YYYY-MM / YYYY-MM-DD）与精度，不持久化、不调接口。
 */
Component({
  properties: {
    /** 标准值：YYYY-MM 或 YYYY-MM-DD，空串表示未填写 */
    value: { type: String, value: '' },
    /** 0 年月 / 1 年月日 */
    precision: { type: Number, value: 0 },
    /** 可选上限，缺省当天；页面 onShow 重算后传入，避免跨天仍可选未来 */
    maxDate: { type: String, value: '' },
    disabled: { type: Boolean, value: false }
  },
  data: {
    text: '',
    error: '',
    hintToday: false,
    today: '',
    weekdays: WEEKDAYS,
    showPanel: false,
    draft: '',
    draftIsToday: false,
    viewYear: 0,
    viewMonth: 1,
    monthName: '',
    weeks: []
  },
  observers: {
    'value, precision': function (value, precision) {
      // 输入过程中不打断用户，失焦归一化后再由页面回填
      if (this._typing) return
      this.sync(value, precision)
    },
    maxDate(maxDate) {
      this.setData({ today: maxDate || todayISO() })
    }
  },
  lifetimes: {
    attached() {
      this.setData({ today: this.data.maxDate || todayISO() })
      this.sync(this.data.value, this.data.precision)
    }
  },
  methods: {
    sync(value, precision) {
      const text = formatBirth(value, precision)
      this.setData({
        text,
        error: '',
        hintToday: !!text && text === this.data.today
      })
    },
    apply(value) {
      this.setData({ text: value, error: '', hintToday: !!value && value === this.data.today })
    },
    onInput(e) {
      this._typing = true
      this.setData({ text: e.detail.value, error: '' })
    },
    onBlur() {
      this._typing = false
      const result = validateBirthInput(this.data.text, this.data.today)
      if (!result.ok) {
        this.setData({ error: result.message, hintToday: false })
        this.triggerEvent('invalid', { reason: result.reason, message: result.message })
        return
      }
      this.apply(result.value)
      this.triggerEvent('change', { value: result.value, precision: result.precision })
    },

    onOpenCalendar() {
      if (this.data.disabled) return
      const today = this.data.today || todayISO()
      const current = formatBirth(this.data.value, 1) || formatBirth(this.data.text, 1)
      const base = current || today
      const year = Number(base.slice(0, 4))
      const month = Number(base.slice(5, 7))
      const view = this.calendarOf(year, month, current, today)
      this.setData({
        showPanel: true,
        draft: current,
        draftIsToday: !!current && current === today,
        viewYear: year,
        viewMonth: month,
        ...view
      })
    },
    onCloseCalendar() {
      this.setData({ showPanel: false })
    },
    /** 阻止面板内的点击穿透到遮罩 */
    noop() {},
    calendarOf(year, month, draft, today) {
      return {
        weeks: buildWeeks(year, month, draft, today),
        monthName: MONTH_NAMES[month - 1]
      }
    },
    onStep(e) {
      const step = Number(e.currentTarget.dataset.step) || 0
      const today = this.data.today || todayISO()
      const min = 1900 * 12
      const max = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1
      const index = Math.min(max, Math.max(min, this.data.viewYear * 12 + this.data.viewMonth - 1 + step))
      const year = Math.floor(index / 12)
      const month = (index % 12) + 1
      const view = this.calendarOf(year, month, this.data.draft, today)
      this.setData({ viewYear: year, viewMonth: month, ...view })
    },
    onDayTap(e) {
      const date = e.currentTarget.dataset.date
      if (!date) return
      const today = this.data.today || todayISO()
      if (date < MIN_DATE || date > today) return
      const view = this.calendarOf(this.data.viewYear, this.data.viewMonth, date, today)
      this.setData({ draft: date, draftIsToday: date === today, ...view })
    },
    onConfirm() {
      const draft = this.data.draft
      if (!draft) {
        this.setData({ showPanel: false })
        return
      }
      const result = validateBirthInput(draft, this.data.today)
      if (!result.ok) {
        this.setData({ showPanel: false, error: result.message })
        this.triggerEvent('invalid', { reason: result.reason, message: result.message })
        return
      }
      this.setData({ showPanel: false })
      this.apply(result.value)
      this.triggerEvent('change', { value: result.value, precision: result.precision })
    }
  }
})

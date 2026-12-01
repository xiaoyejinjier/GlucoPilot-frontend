/**
 * 出生日期归一化 / 校验 / 格式化 / 年龄计算。
 *
 * 与后端 profile/health/support/AgeCalculator 保持同一算法：
 * - YYYY-MM 按当月 1 日参与比较（生日月份到达当月即长一岁）；
 * - 2 月 29 日出生在非闰年按 3 月 1 日长一岁；
 * - 下限 1900-01-01，上限为「今天」（含当天）。
 * 禁止使用 new Date('1990-06') 这类字符串解析（iOS 与微信解析结果不一致），只用数字比较。
 */

const BIRTH_MIN = { y: 1900, m: 1, d: 1 }
const MESSAGE_FORMAT = '请输入正确的日期'
const MESSAGE_FUTURE = '出生日期不能晚于今天'

function pad2(value) {
  return String(value).padStart(2, '0')
}

/** 今天的 {y,m,d}；传入 Date 或 'YYYY-MM-DD' 便于测试与跨天重算。 */
function todayParts(now) {
  if (typeof now === 'string') {
    const parsed = parseBirth(now)
    if (parsed) return { y: parsed.y, m: parsed.m, d: parsed.d }
  }
  const date = now instanceof Date ? now : new Date()
  return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() }
}

/** 纯数字比较两个 {y,m,d}：a 早于 b 返回 -1，相同 0，晚于返回 1。 */
function ymdCompare(a, b) {
  if (a.y !== b.y) return a.y < b.y ? -1 : 1
  if (a.m !== b.m) return a.m < b.m ? -1 : 1
  if (a.d !== b.d) return a.d < b.d ? -1 : 1
  return 0
}

function daysInMonth(year, month) {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30
  return 31
}

/**
 * 把 1990/6、1990年6月、199006、1990-6-5、19900615 归一化为标准写法。
 * 无法识别的输入原样返回（交给 validateBirthInput 报错，不在这里猜）。
 */
function normalizeBirthInput(raw) {
  if (raw == null) return ''
  const text = String(raw).trim()
  if (!text) return ''
  let matched = text.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/)
  if (matched) return `${matched[1]}-${pad2(matched[2])}-${pad2(matched[3])}`
  matched = text.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*月?$/)
  if (matched) return `${matched[1]}-${pad2(matched[2])}`
  const digits = text.replace(/\D/g, '')
  if (digits.length === 8) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
  if (digits.length === 6) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}`
  return text
}

/** 标准值 → { y, m, d, precision }；结构或真实日期非法返回 null。 */
function parseBirth(value) {
  const matched = normalizeBirthInput(value).match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/)
  if (!matched) return null
  const y = Number(matched[1])
  const m = Number(matched[2])
  const precision = matched[3] == null ? 0 : 1
  const d = precision === 0 ? 1 : Number(matched[3])
  if (m < 1 || m > 12) return null
  if (d < 1 || d > daysInMonth(y, m)) return null
  return { y, m, d, precision }
}

/**
 * 校验并归一化出生日期。
 * @returns {{ok: boolean, value: string, precision: number, reason: string, message: string}}
 *   ok=false 时 value/precision 为占位值，message 可直接展示。
 */
function validateBirthInput(raw, today) {
  const text = String(raw == null ? '' : raw).trim()
  if (!text) return { ok: true, value: '', precision: 0, reason: '', message: '' }
  const parsed = parseBirth(text)
  if (!parsed) return { ok: false, value: '', precision: 0, reason: 'format', message: MESSAGE_FORMAT }
  if (ymdCompare(parsed, BIRTH_MIN) < 0) {
    return { ok: false, value: '', precision: 0, reason: 'format', message: MESSAGE_FORMAT }
  }
  if (ymdCompare(parsed, todayParts(today)) > 0) {
    return { ok: false, value: '', precision: 0, reason: 'future', message: MESSAGE_FUTURE }
  }
  const value = parsed.precision === 1
    ? `${parsed.y}-${pad2(parsed.m)}-${pad2(parsed.d)}`
    : `${parsed.y}-${pad2(parsed.m)}`
  return { ok: true, value, precision: parsed.precision, reason: '', message: '' }
}

/** 标准值按精度格式化：precision=0 输出 YYYY-MM，否则 YYYY-MM-DD；空/非法返回空串。 */
function formatBirth(value, precision) {
  const parsed = parseBirth(value)
  if (!parsed) return ''
  const p = precision == null ? parsed.precision : Number(precision)
  const ym = `${parsed.y}-${pad2(parsed.m)}`
  return p === 0 ? ym : `${ym}-${pad2(parsed.d)}`
}

/** 周岁；年月精度按当月 1 日计算。空/非法/未来日期返回 null。 */
function computeAge(value, precision, today) {
  const parsed = parseBirth(value)
  if (!parsed) return null
  const p = precision == null ? parsed.precision : Number(precision)
  const birth = p === 0 ? { y: parsed.y, m: parsed.m, d: 1 } : parsed
  const now = todayParts(today)
  let age = now.y - birth.y
  if (now.m < birth.m || (now.m === birth.m && now.d < birth.d)) age -= 1
  return age < 0 ? null : age
}

/** 当天日期（YYYY-MM-DD），作为 picker 的 end 与组件默认上限。 */
function todayISO(now) {
  const parts = todayParts(now)
  return `${parts.y}-${pad2(parts.m)}-${pad2(parts.d)}`
}

module.exports = {
  BIRTH_MIN,
  MESSAGE_FORMAT,
  MESSAGE_FUTURE,
  todayParts,
  todayISO,
  ymdCompare,
  daysInMonth,
  normalizeBirthInput,
  validateBirthInput,
  formatBirth,
  computeAge
}

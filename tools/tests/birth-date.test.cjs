const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const birth = require(path.join(__dirname, '../../utils/birth-date.js'))

test('常见手输写法归一化为标准年月或年月日', () => {
  assert.equal(birth.normalizeBirthInput('1990/6'), '1990-06')
  assert.equal(birth.normalizeBirthInput('1990.6'), '1990-06')
  assert.equal(birth.normalizeBirthInput('1990年6月'), '1990-06')
  assert.equal(birth.normalizeBirthInput('199006'), '1990-06')
  assert.equal(birth.normalizeBirthInput('1990-6-5'), '1990-06-05')
  assert.equal(birth.normalizeBirthInput('1990/6/5'), '1990-06-05')
  assert.equal(birth.normalizeBirthInput('1990年6月5日'), '1990-06-05')
  assert.equal(birth.normalizeBirthInput('19900615'), '1990-06-15')
  assert.equal(birth.normalizeBirthInput('1990-06-15'), '1990-06-15')
  assert.equal(birth.normalizeBirthInput(''), '')
  assert.equal(birth.normalizeBirthInput(null), '')
  // 无法识别的输入原样返回，由校验层报错，不在归一化里猜
  assert.equal(birth.normalizeBirthInput('下个月'), '下个月')
})

test('格式、真实日期、上下限校验', () => {
  const today = '2026-11-30'
  assert.deepEqual(birth.validateBirthInput('', today), { ok: true, value: '', precision: 0, reason: '', message: '' })
  assert.equal(birth.validateBirthInput('1990-06', today).value, '1990-06')
  assert.equal(birth.validateBirthInput('1990-06', today).precision, 0)
  assert.equal(birth.validateBirthInput('1990-06-15', today).value, '1990-06-15')
  assert.equal(birth.validateBirthInput('1990-06-15', today).precision, 1)

  const formatError = birth.validateBirthInput('1990-02-30', today)
  assert.equal(formatError.ok, false)
  assert.equal(formatError.reason, 'format')
  assert.equal(formatError.message, '请输入正确的日期')

  assert.equal(birth.validateBirthInput('1990-04-31', today).ok, false)
  assert.equal(birth.validateBirthInput('1991-02-29', today).ok, false, '非闰年 2 月 29 日必须报错')
  assert.equal(birth.validateBirthInput('1992-02-29', today).ok, true)
  assert.equal(birth.validateBirthInput('1990-13', today).ok, false)
  assert.equal(birth.validateBirthInput('1899-12-31', today).ok, false)

  assert.equal(birth.validateBirthInput('1900-01-01', today).ok, true, '下限当天可用')
  assert.equal(birth.validateBirthInput('2026-11-30', today).ok, true, '今天可用')
  const future = birth.validateBirthInput('2026-12-01', today)
  assert.equal(future.ok, false)
  assert.equal(future.reason, 'future')
  assert.equal(future.message, '出生日期不能晚于今天')
})

test('格式化按精度截断，非标准值返回空串', () => {
  assert.equal(birth.formatBirth('1990-06-15', 0), '1990-06')
  assert.equal(birth.formatBirth('1990-06-15', 1), '1990-06-15')
  assert.equal(birth.formatBirth('1990-06', 1), '1990-06-01')
  assert.equal(birth.formatBirth('1990-06'), '1990-06')
  assert.equal(birth.formatBirth('', 0), '')
  assert.equal(birth.formatBirth('1990-02-30', 0), '')
})

test('周岁按天计算，当天生日才长一岁', () => {
  assert.equal(birth.computeAge('1990-06-15', 1, '2026-06-14'), 35)
  assert.equal(birth.computeAge('1990-06-15', 1, '2026-06-15'), 36)
  assert.equal(birth.computeAge('1990-06-15', 1, '2026-11-30'), 36)
})

test('年月精度按当月 1 日计算，2 月 29 日按 3 月 1 日长一岁', () => {
  assert.equal(birth.computeAge('1990-06', 0, '2026-05-31'), 35)
  assert.equal(birth.computeAge('1990-06', 0, '2026-06-01'), 36)
  assert.equal(birth.computeAge('2000-02-29', 1, '2021-02-28'), 20)
  assert.equal(birth.computeAge('2000-02-29', 1, '2021-03-01'), 21)
})

test('空值、非法值与未来日期不产生年龄，日期比较为纯数字比较', () => {
  assert.equal(birth.computeAge('', 0, '2026-11-30'), null)
  assert.equal(birth.computeAge('1990-02-30', 1, '2026-11-30'), null)
  assert.equal(birth.computeAge('2030-01-01', 1, '2026-11-30'), null)
  assert.equal(birth.ymdCompare({ y: 1990, m: 6, d: 1 }, { y: 1990, m: 6, d: 15 }), -1)
  assert.equal(birth.ymdCompare({ y: 1990, m: 6, d: 15 }, { y: 1990, m: 6, d: 15 }), 0)
  assert.equal(birth.ymdCompare({ y: 1991, m: 1, d: 1 }, { y: 1990, m: 12, d: 31 }), 1)
})

test('todayParts 支持 Date 与标准日期字符串，todayISO 输出补零日期', () => {
  assert.deepEqual(birth.todayParts(new Date(2026, 10, 30)), { y: 2026, m: 11, d: 30 })
  assert.deepEqual(birth.todayParts('2026-06-05'), { y: 2026, m: 6, d: 5 })
  assert.equal(birth.todayISO(new Date(2026, 0, 9)), '2026-01-09')
})

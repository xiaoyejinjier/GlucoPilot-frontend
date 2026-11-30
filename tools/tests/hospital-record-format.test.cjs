const test = require('node:test'), assert = require('node:assert/strict')
const { formatHospitalRecord } = require('../../utils/hospital-record-format')

test('检验报告拆为标题、信息和结果项目，跨行参考范围只归到对应项目', () => {
  const blocks = formatHospitalRecord('测试医院检验报告单\n仪器型号:化学发光A2000\n样本号:941\n序 代码 项目名称 结果 单位 参考\n范围\n1 INS 0h 胰岛素 空腹 10.09 uIU/ml\n2.6--24.9\n2 INS 1h 胰岛素 一小时 55.92 uIU/ml\n3 CPE 0h C肽 空腹 2.64 ng/ml\n0.4--5.7\n检验意见:')
  assert.equal(blocks[0].kind, 'heading')
  const labs = blocks.find(block => block.kind === 'labs').rows
  assert.equal(labs.length, 3)
  assert.deepEqual(labs.map(row => [row.code, row.name, row.result, row.unit, row.reference]), [
    ['INS 0h', '胰岛素 空腹', '10.09', 'uIU/ml', '2.6--24.9'],
    ['INS 1h', '胰岛素 一小时', '55.92', 'uIU/ml', ''],
    ['CPE 0h', 'C肽 空腹', '2.64', 'ng/ml', '0.4--5.7']
  ])
  assert.equal(blocks.at(-1).kind, 'section')
})

test('字段按已识别标签拆分，姓名、病历号、日期时间和残缺文字都保留', () => {
  const blocks = formatHospitalRecord('姓名:测试用户  病历号:FIXTURE-123  病人类型:门诊\n采样时间:2021-04-24 08:16\n姓  病历号:FIXTURE-456\n年 :37岁 床 号: 诊 断:2型糖尿病')
  const fields = blocks.filter(block => block.kind === 'fields').flatMap(block => block.fields)
  assert.ok(fields.some(field => field.label === '病历号' && field.value === 'FIXTURE-123'))
  assert.ok(fields.some(field => field.label === '采样时间' && field.value === '2021-04-24 08:16'))
  assert.ok(blocks.some(block => block.kind === 'paragraph' && block.text === '姓'))
  assert.ok(blocks.some(block => block.kind === 'paragraph' && block.text.includes('37岁')))
  assert.ok(fields.some(field => field.label === '诊断' && field.value === '2型糖尿病'))
})

test('Markdown检验表按表头列顺序识别，数值和单位不会互换', () => {
  const blocks = formatHospitalRecord('## 检验报告单\n|序号|代码|项目名称|结果|单位|参考范围|\n|---|---|---|---|---|---|\n|1|GLU|葡萄糖|6.8 ↑|mmol/L|3.9–6.1|\n|2|HB|血红蛋白|130|g/L||')
  const rows = blocks.find(block => block.kind === 'labs').rows
  assert.equal(rows.length, 2)
  assert.equal(rows[0].result, '6.8 ↑'); assert.equal(rows[0].unit, 'mmol/L')
  assert.equal(rows[0].reference, '3.9–6.1'); assert.equal(rows[1].reference, '')
})

test('无法确定列结构或缺失结果时保留普通原文，不补值、不补单位、不判断高低', () => {
  const raw = '患者自述头晕\n胰岛素 [无法辨认]\n1 血糖 6.1\n2 尿糖 阴性\n请结合临床。'
  const blocks = formatHospitalRecord(raw)
  assert.ok(blocks.every(block => block.kind === 'paragraph'))
  assert.equal(blocks.map(block => block.text).join('\n'), raw)
})

test('单个数字不会被擅自当成上一项参考范围，箭头和微量单位保持原样', () => {
  const blocks = formatHospitalRecord('1 INS 胰岛素 > 10.09 ↑ μIU/ml\n2021\n2 CPE C肽 2.64 ng/ml')
  const groups = blocks.filter(block => block.kind === 'labs')
  assert.equal(groups[0].rows[0].result, '> 10.09 ↑')
  assert.equal(groups[0].rows[0].unit, 'μIU/ml')
  assert.equal(groups[0].rows[0].reference, '')
  assert.ok(blocks.some(block => block.kind === 'paragraph' && block.text === '2021'))
})

test('长文本及特殊标签作为纯文字保留，空内容不生成示例', () => {
  assert.deepEqual(formatHospitalRecord(''), [])
  const raw = '<script>example()</script>\n' + '无法辨认'.repeat(1000)
  assert.equal(formatHospitalRecord(raw).map(block => block.text).join('\n'), raw)
})

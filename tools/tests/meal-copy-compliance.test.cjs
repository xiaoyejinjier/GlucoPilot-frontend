const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const pageDirectory = path.resolve(__dirname, '../../pages/food-analysis')
const read = (file) => fs.readFileSync(path.join(pageDirectory, file), 'utf8')

// 2026-11-27 产品决策：饮食分析不再分析量，档位直接表达建议（建议食用 / 适量食用 / 不建议食用），
// 所以旧的「绝对结论文案」黑名单（含「不建议」）已经失效——它不是不管了，而是换了一个更贴合的靶子：
// 禁止任何「按份量调结论」的表述与医疗断言，档位标签本身受后端驱动、允许出现。
const FORBIDDEN_TERMS = [
  '放心吃', '会导致血糖', '不宜食用', '推荐食用', '可以吃',
  '控制份量', '减少份量', '增加份量', '注意份量', '随份量变化', '半碗', '一小碗'
]

function findForbidden(source) {
  return FORBIDDEN_TERMS.filter((term) => source.includes(term))
}

test('餐食页模板不出现份量判定与医疗结论文案', () => {
  const wxml = read('food-analysis.wxml')
  assert.deepEqual(findForbidden(wxml), [], 'food-analysis.wxml 含禁用文案')
})

test('餐食页脚本不出现份量判定与医疗结论文案', () => {
  const script = read('food-analysis.js')
  assert.deepEqual(findForbidden(script), [], 'food-analysis.js 含禁用文案')
})

test('餐食页展示文案由后端档位标签驱动，不自造结论', () => {
  const wxml = read('food-analysis.wxml')
  // 2026-12-08：饮食建议改为「1 主 + 2 次折叠」，主结论/次要建议/结构依据/免责声明全部来自预览接口，
  // 页面只渲染派生后的 diet / dietSecondary / dietStructures 视图模型，不硬编码判断
  assert.match(wxml, /diet\.leadText/)
  assert.match(wxml, /diet\.actionText/)
  assert.match(wxml, /dietSecondary/)
  assert.match(wxml, /dietStructures/)
  // 免责声明仍只来自接口（diet.noteText 由 preview.disclaimer 派生）
  assert.match(wxml, /diet\.noteText/)
  assert.equal(wxml.includes('升糖负担较高'), false)
})

test('餐食页不再出现预测相关文案', () => {
  const wxml = read('food-analysis.wxml')
  assert.equal(wxml.includes('预测'), false, 'food-analysis.wxml 仍有预测字样')
  assert.equal(wxml.includes('预测值'), false)
})

test('餐食页 i18n 词条不含禁用文案', () => {
  const wxml = read('food-analysis.wxml')
  const keys = []
  const pattern = /i18n\.t\(\s*["']([^"']+)["']/g
  let match = pattern.exec(wxml)
  while (match) {
    keys.push(match[1])
    match = pattern.exec(wxml)
  }
  assert.ok(keys.length > 0, '未解析到 i18n.t 字面量')
  const offenders = keys.filter((key) => FORBIDDEN_TERMS.some((term) => key.includes(term)))
  assert.deepEqual(offenders, [], '页面 i18n 词条含禁用文案')
})

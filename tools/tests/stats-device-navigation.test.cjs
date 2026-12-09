const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.resolve(__dirname, '../..')
const flush = () => new Promise(resolve => setImmediate(resolve))

/** 执行真实统计页和设备数据映射，仅隔离API，验证分类切换不会变更日期或接受旧响应。 */
function mount(fetcher = async () => ({ devices: [], deviceOptions: [] })) {
  let definition
  const calls = { vitals: [], glucose: [] }
  const api = {
    fetchVitalsDay: (...args) => { calls.vitals.push(args); return fetcher(...args) },
    fetchGlucoseDeviceDay: async date => { calls.glucose.push(date); return { nodes: [], deviceOptions: [] } },
    fetchDayMeals: async () => ({ meals: [] })
  }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/stats/stats.js'), 'utf8'), {
    Page: value => { definition = value },
    require: name => name === '../../services/api' ? api : name === '../../utils/display' ? {} : require(path.resolve(root, 'pages/stats', name)),
    wx: { showToast() {} }, clearTimeout() {}
  })
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)) }
  page.setData = (value, callback) => { Object.assign(page.data, value); if (callback) callback() }
  Object.assign(page.data, { year: 2026, month: 12, selectedDay: 8 })
  return { page, calls }
}

test('左右箭头循环切换设备类型，始终保留统计日期', async () => {
  const { page, calls } = mount()
  for (const key of ['WATCH', 'SCALE', 'BP', 'GLUCOSE', 'ALL']) {
    page.onNextDeviceCategory(); await flush()
    assert.equal(page.data.deviceCategoryKey, key)
    assert.equal(page.data.deviceCategoryAnchor, 'device-category-' + key)
    assert.deepEqual([page.data.year, page.data.month, page.data.selectedDay], [2026, 12, 8])
  }
  assert.deepEqual(calls.vitals.map(args => args[1]), ['WATCH', 'SCALE', 'BP', undefined])
  assert.ok(calls.vitals.every(args => args[0] === '2026-12-08'))
  page.onPrevDeviceCategory(); await flush()
  assert.equal(page.data.deviceCategoryKey, 'GLUCOSE')
  assert.ok(calls.glucose.every(date => date === '2026-12-08'))
})

test('分类点击与箭头共用选择入口，清除上一个分类的具体设备', async () => {
  const { page, calls } = mount()
  page.data.vitalSelectedDeviceId = '9007199254740993'
  page.onDeviceCategoryTap({ currentTarget: { dataset: { key: 'SCALE' } } }); await flush()
  assert.equal(page.data.deviceCategoryKey, 'SCALE')
  assert.equal(page.data.vitalSelectedDeviceId, '')
  assert.equal(calls.vitals[0][2], undefined)
  page.onDeviceCategoryTap({ currentTarget: { dataset: { key: 'invalid' } } })
  page.onDeviceCategoryTap({ currentTarget: { dataset: { key: 'SCALE' } } })
  page.shiftDeviceCategory(10)
  assert.equal(calls.vitals.length, 1)
  assert.equal(page.data.deviceCategoryKey, 'SCALE')
})

test('快速切换手表与体脂秤时，较晚返回的手表结果不能覆盖当前分类', async () => {
  const pending = []
  const { page } = mount(() => new Promise(resolve => pending.push(resolve)))
  page.onNextDeviceCategory(); page.onNextDeviceCategory()
  pending[1]({ devices: [{ deviceId: 'scale', deviceCategory: 'SCALE', fields: [] }], deviceOptions: [] })
  await flush()
  pending[0]({ devices: [{ deviceId: 'watch', deviceCategory: 'WATCH', fields: [] }], deviceOptions: [] })
  await flush()
  assert.equal(page.data.deviceCategoryKey, 'SCALE')
  assert.equal(page.data.vitalDevices[0].deviceId, 'scale')
})

test('从体征类型切到血糖后，旧体征响应不能回写', async () => {
  let resolve
  const { page } = mount(() => new Promise(done => { resolve = done }))
  page.onNextDeviceCategory()
  page.selectDeviceCategory('GLUCOSE'); await flush()
  resolve({ devices: [{ deviceId: 'old-watch', fields: [] }], deviceOptions: [] }); await flush()
  assert.equal(page.data.deviceCategoryKey, 'GLUCOSE')
  assert.equal(page.data.vitalDevices.length, 0)
  assert.equal(page.data.dayRecords.length, 9)
})

test('隐藏统计页时废弃未完成的体征请求', async () => {
  let resolve
  const { page } = mount(() => new Promise(done => { resolve = done }))
  page.onNextDeviceCategory(); page.onHide()
  resolve({ devices: [{ deviceId: 'late', fields: [] }], deviceOptions: [] }); await flush()
  assert.equal(page.data.vitalDevices.length, 0)
})

test('血糖提醒入口定位正确的设备分类，仍保留提醒日期', () => {
  const { page } = mount()
  page.onLoad({ date: '2026-12-07', nodeCode: 'before_breakfast' })
  assert.equal(page.data.deviceCategoryAnchor, 'device-category-GLUCOSE')
  assert.equal(page.data.selectedDay, 7)
})

test('增加设备类型后箭头仍逐项切换，并按新类型加载数据', async () => {
  const { page, calls } = mount()
  page.data.deviceCategoryTabs.push({ key: 'BAND', label: '手环', category: 'BAND' })
  page.data.deviceCategoryTabs.push({ key: 'OXIMETER', label: '血氧仪', category: 'OXIMETER' })
  page.data.deviceCategoryKey = 'GLUCOSE'
  page.onNextDeviceCategory(); await flush()
  assert.equal(page.data.deviceCategoryKey, 'BAND')
  assert.equal(page.data.deviceCategoryAnchor, 'device-category-BAND')
  assert.equal(calls.vitals.at(-1)[1], 'BAND')
  page.onNextDeviceCategory(); await flush()
  assert.equal(page.data.deviceCategoryKey, 'OXIMETER')
  assert.equal(calls.vitals.at(-1)[1], 'OXIMETER')
  page.onPrevDeviceCategory(); await flush()
  assert.equal(page.data.deviceCategoryKey, 'BAND')
  assert.equal(page.data.selectedDay, 8)
})

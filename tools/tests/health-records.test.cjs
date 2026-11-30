const test = require('node:test'), assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const root = path.resolve(__dirname, '../..')
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const event = (key, value) => ({ currentTarget: { dataset: { [key]: value } } })

function harness(name, api = {}) {
  let definition
  const state = { token: 'one', navs: [], saves: [], recognitions: [], uploads: [], notices: [], requests: [], dirty: 0 }
  const request = { getToken: () => state.token }
  const socialModule = { exports: {} }
  const wx = {
    navigateTo: options => state.navs.push(options.url), showToast: options => state.notices.push(options),
    stopPullDownRefresh() {}, enableAlertBeforeUnload() { state.dirty++ }, disableAlertBeforeUnload() { state.dirty = 0 },
    chooseMedia: args => args.success({ tempFiles: [{ tempFilePath: 'private-photo.png' }] }), previewImage() {}
  }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/community.js'), 'utf8'), { module: socialModule, require: () => request, wx })
  const service = {
    list: async query => { state.requests.push(query); return { records: [], pages: 0 } },
    recognize: async id => { state.recognitions.push(id); return { title: '复诊', visitDate: null, recordText: '原始单据文字' } },
    save: async form => { state.saves.push(form); return { id: '77', ...form } },
    ...api
  }
  const dependencies = {
    '../../services/health-records': service,
    '../../services/api': { fetchMe: async () => ({ name: state.token }) },
    '../../utils/storage': { getUserInfo: () => ({}), saveUserInfo() {}, getTodayKey: () => '2026-11-27' },
    '../../utils/birth-date': require('../../utils/birth-date'),
    '../../utils/community': socialModule.exports,
    '../../utils/request': request,
    '../../utils/display': { applyDisplayToCurrentPage() {} },
    '../../utils/hospital-record-format': require('../../utils/hospital-record-format'),
    '../../utils/media': { BIZ_TYPE: { HOSPITAL_RECORD: 10 }, MAX_IMAGE_BYTES: 5242880,
      uploadMediaFile: async (...args) => { state.uploads.push(args); return { id: '10' } } },
    '../../utils/health-record-media': { loadPhoto: async () => 'loaded-private-photo.png' }
  }
  vm.runInNewContext(fs.readFileSync(path.join(root, `pages/${name}/${name}.js`), 'utf8'), {
    Page: value => { definition = value }, require: key => dependencies[key], wx, getApp: () => ({ checkLogin: () => !!state.token })
  })
  const page = { ...definition, data: structuredClone(definition.data), setData(patch) {
    for (const [key, value] of Object.entries(patch)) {
      const parts = key.split('.'); let at = this.data
      for (const part of parts.slice(0, -1)) at = at[part]
      at[parts.at(-1)] = value
    }
  } }
  return { page, state, service }
}

test('病例保留服务器混排，不按来源拆组；同ID不同来源可分别跳转', async () => {
  const h = harness('health-archive', { list: async () => ({ pages: 1, records: [
    { id: '1', source: 'MINI', occurredAt: '2026-11-25T10:00:00', status: 'REPORT_READY' },
    { id: '1', source: 'HOSPITAL', occurredAt: '2026-11-23T00:00:00', status: 'SAVED' }
  ] }) })
  h.page.onShow(); await flush()
  assert.deepEqual(Array.from(h.page.data.records, row => row.key), ['MINI_1', 'HOSPITAL_1'])
  h.page.onOpen(event('key', 'MINI_1')); h.page.onOpen(event('key', 'HOSPITAL_1'))
  assert.deepEqual(h.state.navs, ['/pages/consultation-detail/consultation-detail?id=1', '/pages/hospital-record/hospital-record?id=1'])
  assert.equal(h.page.data.records[0].statusLabel, '已出具问诊单')
})

test('切换来源和账号后迟到病例不能覆盖新结果', async () => {
  const requests = []
  const h = harness('health-archive', { list: query => new Promise(resolve => requests.push({ query, resolve })) })
  h.page.onShow()
  h.page.onSource(event('code', 'HOSPITAL'))
  requests[1].resolve({ pages: 1, records: [{ id: '2', source: 'HOSPITAL' }] }); await flush()
  requests[0].resolve({ pages: 1, records: [{ id: '1', source: 'MINI' }] }); await flush()
  assert.equal(h.page.data.records[0].id, '2')
  h.page.load(true); h.state.token = 'two'; h.page.onShow()
  assert.equal(h.page.data.records.length, 0); assert.equal(h.page.data.source, 'ALL')
  requests[2].resolve({ pages: 1, records: [{ id: 'secret', source: 'HOSPITAL' }] }); await flush()
  assert.equal(h.page.data.records.length, 0)
})

test('分页失败保留已加载病例，重试仍加载失败的下一页并去重', async () => {
  let fail = true
  const h = harness('health-archive', { list: async query => {
    if (query.pageNum === 2 && fail) throw new Error('offline')
    return { pages: 2, records: [{ id: String(query.pageNum), source: 'MINI' }] }
  } })
  h.page.onShow(); await flush()
  await h.page.onReachBottom()
  assert.equal(h.page.data.records.length, 1); assert.equal(h.page.data.pageNum, 1)
  fail = false; await h.page.onRetry()
  assert.deepEqual(Array.from(h.page.data.records, row => row.id), ['1', '2'])
})

test('上传识别仅产生可编辑草稿，缺失日期不使用当天，确认保存才写入', async () => {
  const h = harness('hospital-record'); h.page.onLoad({}); h.page.onShow()
  await h.page.onChoosePhoto()
  assert.equal(h.state.uploads[0][0], 10)
  assert.equal(h.page.data.form.visitDate, '')
  assert.equal(h.state.saves.length, 0)
  await h.page.onSave(); assert.equal(h.state.saves.length, 0)
  h.page.onDate({ detail: { value: '2026-11-01' } })
  await h.page.onSave()
  assert.equal(h.state.saves.length, 1); assert.equal(h.state.saves[0].visitDate, '2026-11-01')
  assert.equal(h.page.data.readonly, true); assert.equal(h.state.dirty, 0)
  await h.page.onSave(); assert.equal(h.state.saves.length, 1)
})

test('识别后先展示排版，编辑和预览切换不修改原文或另建请求', async () => {
  const original = '检验报告单\n1 INS 0h 胰岛素 空腹 10.09 uIU/ml\n2.6--24.9'
  const h = harness('hospital-record', { recognize: async () => ({ title: '检验报告', recordText: original }) })
  h.page.onLoad({}); h.page.onShow(); await h.page.onChoosePhoto()
  assert.equal(h.page.data.textEditing, false)
  assert.equal(h.page.data.form.recordText, original)
  assert.ok(h.page.data.formattedBlocks.some(block => block.kind === 'labs'))
  const dirty = h.state.dirty
  h.page.onToggleText(); assert.equal(h.page.data.textEditing, true)
  h.page.onToggleText(); assert.equal(h.page.data.textEditing, false)
  assert.equal(h.page.data.form.recordText, original); assert.equal(h.state.dirty, dirty)
  h.page.onDate({ detail: { value: '2026-11-01' } }); await h.page.onSave()
  assert.equal(h.state.saves[0].recordText, original)
  h.page.onToggleOriginal(); assert.equal(h.page.data.showOriginal, true)
  h.page.onToggleOriginal(); assert.equal(h.page.data.showOriginal, false)
})

test('识别失败保留图片，允许手动输入后确认保存', async () => {
  const h = harness('hospital-record', { recognize: async () => { throw new Error('unavailable') } })
  h.page.onLoad({}); h.page.onShow(); await h.page.onChoosePhoto()
  assert.equal(h.page.data.photo, 'private-photo.png'); assert.equal(h.page.data.mediaId, '10')
  assert.equal(h.page.data.recognizing, false)
  for (const [field, value] of [['title', '复诊单'], ['recordText', '用户核对的原文']])
    h.page.onInput({ ...event('field', field), detail: { value } })
  h.page.onDate({ detail: { value: '2026-11-01' } }); await h.page.onSave()
  assert.equal(h.state.saves[0].recordText, '用户核对的原文')
})

test('保存网络失败使用同一请求编号重试，修改内容后更新编号', async () => {
  const calls = []
  const h = harness('hospital-record', { save: async form => { calls.push(form); throw new Error('network') } })
  h.page.onLoad({}); h.page.onShow(); await h.page.onChoosePhoto()
  h.page.onDate({ detail: { value: '2026-11-01' } }); await h.page.onSave(); await h.page.onSave()
  assert.equal(calls[0].clientRequestId, calls[1].clientRequestId)
  h.page.onInput({ ...event('field', 'recordText'), detail: { value: '更正后的内容' } }); await h.page.onSave()
  assert.notEqual(calls[1].clientRequestId, calls[2].clientRequestId)
})

test('切换账号丢弃未完成的识别结果，详情按当前本人身份重新请求', async () => {
  let finish
  const h = harness('hospital-record', { recognize: () => new Promise(resolve => { finish = resolve }) })
  h.page.onLoad({}); h.page.onShow()
  const pending = h.page.onChoosePhoto(); await flush()
  h.state.token = 'two'; h.page.onShow()
  finish({ title: 'private title', recordText: 'private' }); await pending
  assert.equal(h.page.data.form.recordText, ''); assert.equal(h.page.data.photo, '')
})

test('医院图片只向当前后端发送Token，拒绝外部地址和旧账号下载结果', async () => {
  const state = { token: 'one', calls: [] }, config = { baseUrl: 'https://api.example.test/api/v1' }, mod = { exports: {} }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/health-record-media.js'), 'utf8'), {
    module: mod, require: key => key === './config' ? config : { getToken: () => state.token }, wx: { downloadFile: args => state.calls.push(args) }
  })
  await assert.rejects(mod.exports.loadPhoto('https://outside.example/test.png'), /地址无效/)
  assert.equal(state.calls.length, 0)
  const pending = mod.exports.loadPhoto('/api/v1/health-record-media/10')
  assert.equal(state.calls[0].url, 'https://api.example.test/api/v1/health-record-media/10')
  state.token = 'two'; state.calls[0].success({ statusCode: 200, tempFilePath: 'secret.png' })
  await assert.rejects(pending, /登录状态已变化/)
})

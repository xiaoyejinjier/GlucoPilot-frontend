const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '../..')

/** 加载真实请求封装、API与登录页，仅替换微信运行环境，验证模块导出和失败处理链路。 */
function mount(response) {
  const state = { storage: new Map(), requests: [], toasts: [], finished: 0 }
  const app = { globalData: {} }
  const config = { baseUrl: 'https://login.example.test/api/v1', connectionIssue: () => '' }
  const wx = {
    getStorageSync: key => state.storage.get(key),
    setStorageSync: (key, value) => state.storage.set(key, value),
    removeStorageSync: key => state.storage.delete(key),
    showLoading() {}, hideLoading() {},
    showToast: options => state.toasts.push(options),
    request(options) {
      state.requests.push(options)
      options.success({ statusCode: response.status, data: response.body })
    }
  }
  function load(relative, dependencies, extra = {}) {
    const module = { exports: {} }
    vm.runInNewContext(fs.readFileSync(path.join(root, relative), 'utf8'), {
      module, wx, getApp: () => app,
      require(name) {
        assert.ok(Object.hasOwn(dependencies, name), name)
        return dependencies[name]
      }, ...extra
    }, { filename: relative })
    return module.exports
  }
  const request = load('utils/request.js', { './config': config })
  const api = load('services/api.js', {
    '../utils/request': request,
    '../utils/config': config,
    '../utils/mappers': {},
    '../utils/food-images': { getFoodImage() {} },
    '../utils/sse': { openSse() {} },
    '../utils/chat-sessions': require('../../utils/chat-sessions')
  })
  let definition
  load('pages/login/login.js', {
    '../../utils/storage': { login() {}, saveLoginChannel() {} },
    '../../utils/request': request,
    '../../utils/display': { applyDisplayToCurrentPage() {}, getDisplayStyle: () => '' },
    '../../services/api': api,
    '../../utils/config': config,
    '../../utils/account-vault': {}
  }, { Page: value => { definition = value } })
  const page = {
    ...definition, data: { ...definition.data },
    setData(patch) { Object.assign(this.data, patch) },
    finishLogin() { state.finished++ }
  }
  return { api, page, state }
}

for (const [method, args, endpoint] of [
  ['wechatLogin', ['fresh-wechat-code'], '/auth/wechat/sessions'],
  ['phoneLogin', ['13800000000', '123456'], '/auth/phone/sessions'],
  ['emailLogin', ['user@example.test', '123456'], '/auth/email/sessions']
]) {
  test(`${method}失败时真实API与登录页保留服务端提示，不因缺少恢复判断函数崩溃`, async () => {
    const message = '微信登录凭证已失效，请重新点击登录'
    const flow = mount({ status: 400, body: { code: 40001, message, data: null, requestId: 'login-test' } })
    const error = await flow.api[method](...args).then(() => assert.fail('Expected rejection'), err => err)
    assert.doesNotThrow(() => flow.page.handleLoginFailure(error))
    assert.equal(flow.state.toasts.at(-1).title, message)
    assert.ok(flow.state.requests[0].url.endsWith(endpoint))
    assert.equal(flow.state.storage.has('accessToken'), false)
    assert.equal(flow.page.data.recoverModalVisible, false)
  })
}

test('普通错误与空错误不误判为注销恢复，兜底提示正常显示', () => {
  const flow = mount({ status: 400, body: {} })
  assert.equal(typeof flow.api.isRecoverConfirm, 'function')
  for (const error of [null, undefined, { code: 40901 }, { code: 40001, body: { data: {} } }]) {
    assert.equal(flow.api.isRecoverConfirm(error), false)
  }
  assert.doesNotThrow(() => flow.page.handleLoginFailure(null))
  assert.equal(flow.state.toasts.at(-1).title, '登录失败')
})

test('注销冷静期只展示确认弹窗，不提前消费票据或写入登录态', async () => {
  const payload = { recoverTicket: 'one-time-ticket', remainingDays: 3 }
  const flow = mount({ status: 409, body: { code: 40901, message: '需要确认恢复', data: payload } })
  const error = await flow.api.wechatLogin('fresh-code').catch(err => err)
  flow.page.handleLoginFailure(error)
  assert.equal(flow.page.data.recoverModalVisible, true)
  assert.equal(flow.page.data.recoverPayload.recoverTicket, payload.recoverTicket)
  assert.equal(flow.state.requests.length, 1)
  assert.equal(flow.state.storage.has('accessToken'), false)
  assert.equal(flow.state.toasts.length, 0)
})

test('确认恢复通过真实导出方法提交票据，成功后才保存会话', async () => {
  const flow = mount({ status: 200, body: { code: 0, message: 'ok', data: {
    accessToken: 'restored-test-token', recoveredFromCancellation: true
  } } })
  await flow.api.confirmCancelRecovery('one-time-ticket')
  const request = flow.state.requests[0]
  assert.ok(request.url.endsWith('/auth/cancel-recovery/sessions'))
  assert.equal(request.method, 'POST')
  assert.equal(request.data.ticket, 'one-time-ticket')
  assert.equal(request.header.Authorization, undefined)
  assert.equal(flow.state.storage.get('accessToken'), 'restored-test-token')
  assert.equal(flow.state.storage.get('isLoggedIn'), true)
})

test('恢复票据失效时保留原始错误，不创建会话', async () => {
  const flow = mount({ status: 400, body: { code: 40001, message: '恢复确认已失效，请重新登录', data: null } })
  await assert.rejects(() => flow.api.confirmCancelRecovery('expired-ticket'), /恢复确认已失效/)
  assert.equal(flow.state.storage.has('accessToken'), false)
  assert.equal(flow.state.storage.has('isLoggedIn'), false)
})

// 播报按钮 + 播放器：单例、鉴权下载、失败提示
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.resolve(__dirname, '../..')

const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

/** 造一个假的 InnerAudioContext：记录 stop/play/pause 的调用顺序。 */
function audioContext(calls) {
  return {
    src: '',
    obeyMuteSwitch: true,
    onEnded(fn) {
      this._ended = fn
    },
    onStop(fn) {
      this._stop = fn
    },
    onError(fn) {
      this._error = fn
    },
    play() {
      calls.push(`play:${path.basename(this.src)}`)
    },
    stop() {
      calls.push('stop')
    },
    pause() {
      calls.push('pause')
    }
  }
}

function harness(options = {}) {
  const calls = []
  const downloads = []
  const toasts = []
  const contexts = []
  const pending = []
  let contextCount = 0
  let lastContext = null
  const wx = {
    getStorageSync: () => 'token-1',
    createInnerAudioContext() {
      contextCount += 1
      const ctx = audioContext(calls)
      const rawPlay = ctx.play
      // 记录「最近一次真正起播的实例」：A/B 交替后，结束信号要打在它身上
      ctx.play = function play() {
        lastContext = ctx
        rawPlay.call(this)
      }
      contexts.push(ctx)
      return ctx
    },
    downloadFile(option) {
      downloads.push(option)
      if (options.downloadFails) {
        option.fail({ errMsg: 'download fail' })
        return
      }
      if (options.manual) {
        pending.push({ option, file: `/tmp/${downloads.length}.mp3` })
        return
      }
      option.success({ statusCode: 200, tempFilePath: `/tmp/${downloads.length}.mp3` })
    },
    showToast: (item) => toasts.push(item)
  }

  const modules = {
    '/config': { baseUrl: 'http://localhost:8091/api/v1' },
    '/request': { getToken: () => 'token-1' }
  }
  function load(relative) {
    const cache = {}
    const code = fs.readFileSync(path.join(root, relative), 'utf8')
    if (relative.endsWith('speech-player.js')) {
      const module = { exports: {} }
      vm.runInNewContext(code, {
        module,
        exports: module.exports,
        wx,
        console,
        Promise,
        // 播放器的失败重试与落盘淘汰都用计时器
        setTimeout,
        clearTimeout,
        require: (name) =>
          name.endsWith('/config') ? modules['/config'] : modules['/request']
      })
      return module.exports
    }
    return code
  }

  return { wx, calls, downloads, toasts, contexts, pending, load, contextCount: () => contextCount, lastContext: () => lastContext }
}

test('下载地址不能重复拼接 /api/v1（否则 404：「音频下载失败」）', async () => {
  const env = harness()
  const player = env.load('utils/speech-player.js')

  await player.play({ assetKey: 'k1', audioUrl: '/api/v1/speech-syntheses/k1' })

  assert.equal(
    env.downloads[0].url,
    'http://localhost:8091/api/v1/speech-syntheses/k1',
    'baseUrl 已带 /api/v1，后端路径里的 /api/v1 要削掉'
  )
})

test('播放器用两个实例交替：新的一段先起播，再停掉上一段', async () => {
  const env = harness()
  const player = env.load('utils/speech-player.js')

  await player.play({ assetKey: 'k1', audioUrl: '/api/v1/speech-syntheses/k1' })
  await player.play({ assetKey: 'k2', audioUrl: '/api/v1/speech-syntheses/k2' })

  // 两个实例轮流：同一个实例上 stop→换 src→play 会被部分机型吞掉（段间卡住不动）
  assert.equal(env.contextCount(), 2, 'A/B 两个实例，不是每次新建')
  assert.deepEqual(
    env.calls,
    ['play:1.mp3', 'play:2.mp3', 'stop'],
    '先起播新的一段，再停掉上一段'
  )
  // header 对象来自 vm 沙箱，原型不同，转成普通对象再比较
  assert.deepEqual(JSON.parse(JSON.stringify(env.downloads[0].header)), { Authorization: 'Bearer token-1' })
})

test('预取窗口：起播后立即下载后面几段，且同一段不重复下载', async () => {
  const env = harness()
  const player = env.load('utils/speech-player.js')
  const segments = [0, 1, 2, 3, 4].map((i) => ({
    assetKey: `s${i}`,
    audioUrl: `/api/v1/speech-syntheses/s${i}`
  }))

  await player.speak({ segments })

  // 首段 + 窗口 3（s1..s3）：s4 不预取，避免一条长回答一次打满网络
  assert.equal(env.downloads.length, 4, '首段 + 预取 3 段')
  assert.equal(new Set(env.downloads.map((d) => d.url)).size, 4, '同一段只下载一次')
})

test('同一条音频第二次播放不再下载（复用临时文件）', async () => {
  const env = harness()
  const player = env.load('utils/speech-player.js')

  await player.play({ assetKey: 'same', audioUrl: '/api/v1/speech-syntheses/same' })
  await player.play({ assetKey: 'same', audioUrl: '/api/v1/speech-syntheses/same' })

  assert.equal(env.downloads.length, 1, '临时文件命中后不再走网络')
  assert.equal(env.calls.filter((c) => c.startsWith('play:')).length, 2)
})

test('下载失败时抛出错误并广播，不会静默卡在 loading', async () => {
  const env = harness({ downloadFails: true })
  const player = env.load('utils/speech-player.js')
  const phases = []
  player.subscribe((state) => phases.push(state.phase))

  await assert.rejects(player.play({ assetKey: 'bad', audioUrl: '/x' }), /download fail/)

  assert.deepEqual(phases, ['idle', 'loading', 'idle'])
})

test('subscribe 返回取消订阅函数，取消后不再收到广播', async () => {
  const env = harness()
  const player = env.load('utils/speech-player.js')
  const seen = []
  const off = player.subscribe((state) => seen.push(state.phase))
  off()

  await player.play({ assetKey: 'k', audioUrl: '/y' })

  assert.deepEqual(seen, ['idle'], '只收到订阅当时的初始状态')
})

test('播报按钮：点击 → 合成 → 播放；再点一次停止', async () => {
  const synthesized = []
  let definition
  const calls = []
  const wx = {
    showToast: (item) => calls.push({ toast: item }),
    createInnerAudioContext: () => audioContext([]),
    getStorageSync: () => 'token',
    downloadFile: (option) => option.success({ statusCode: 200, tempFilePath: '/tmp/a.mp3' })
  }
  const moduleCache = {}
  function loadModule(relative) {
    if (moduleCache[relative]) return moduleCache[relative]
    const module = { exports: {} }
    vm.runInNewContext(fs.readFileSync(path.join(root, relative), 'utf8'), {
      module,
      exports: module.exports,
      wx,
      console,
      Promise,
      setTimeout,
      clearTimeout,
      require: (name) =>
        name.endsWith('/config')
          ? { baseUrl: 'http://localhost' }
          : name.endsWith('/request')
            ? { getToken: () => 'token' }
            : {}
    })
    moduleCache[relative] = module.exports
    return module.exports
  }
  const player = loadModule('utils/speech-player.js')
  const apiStub = {
    synthesizeSpeech(payload) {
      synthesized.push(payload)
      return Promise.resolve({ assetKey: 'k1', audioUrl: '/a' })
    }
  }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'components/speech-play/speech-play.js'), 'utf8'), {
    Component: (value) => {
      definition = value
    },
    wx,
    console,
    Promise,
    setTimeout,
    clearTimeout,
    require: (name) => {
      if (name.endsWith('/api')) return apiStub
      if (name.endsWith('/speech-player')) return player
      return {}
    }
  })

  const component = {
    ...definition.methods,
    data: { ...definition.data },
    setData(value) {
      Object.assign(this.data, value)
    }
  }
  component.data.text = '## 结论\n少吃主食。'
  definition.lifetimes.attached.call(component)

  component.onTap()
  await flush()
  assert.equal(synthesized.length, 1)
  assert.equal(synthesized[0].text, '## 结论\n少吃主食。', '清洗在服务端做，前端原样传')
  assert.equal(component.data.phase, 'playing')

  component.onTap()
  assert.equal(component.data.phase, 'idle', '再点一次停止')
})

test('播报按钮：空文本不触发合成，失败时提示', async () => {
  let definition
  const toasts = []
  const wx = { showToast: (item) => toasts.push(item) }
  const moduleCache = {}
  function loadModule(relative) {
    if (moduleCache[relative]) return moduleCache[relative]
    const module = { exports: {} }
    vm.runInNewContext(fs.readFileSync(path.join(root, relative), 'utf8'), {
      module,
      exports: module.exports,
      wx,
      console,
      Promise,
      setTimeout,
      clearTimeout,
      require: (name) =>
        name.endsWith('/config')
          ? { baseUrl: 'http://localhost' }
          : name.endsWith('/request')
            ? { getToken: () => 'token' }
            : {}
    })
    moduleCache[relative] = module.exports
    return module.exports
  }
  const player = loadModule('utils/speech-player.js')
  const apiStub = {
    synthesizeSpeech() {
      return Promise.reject(new Error('今天的语音播报次数已用完'))
    }
  }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'components/speech-play/speech-play.js'), 'utf8'), {
    Component: (value) => {
      definition = value
    },
    wx,
    console,
    Promise,
    setTimeout,
    clearTimeout,
    require: (name) => {
      if (name.endsWith('/api')) return apiStub
      if (name.endsWith('/speech-player')) return player
      return {}
    }
  })

  const component = {
    ...definition.methods,
    data: { ...definition.data },
    setData(value) {
      Object.assign(this.data, value)
    }
  }
  definition.lifetimes.attached.call(component)

  component.onTap()
  await flush()
  assert.equal(toasts.length, 0, '空文本连请求都不发')

  component.data.text = '有内容'
  component.onTap()
  await flush()
  assert.equal(component.data.phase, 'idle', '失败回到待播')
  assert.equal(toasts[0].title, '今天的语音播报次数已用完', '把服务端的额度文案透出')
})

test('多段回答：一段播完自动播下一段，顺序与返回一致', async () => {
  const env = harness()
  const player = env.load('utils/speech-player.js')

  await player.speak({
    assetKey: 'a1',
    audioUrl: '/api/v1/speech-syntheses/a1',
    segments: [
      { assetKey: 'a1', audioUrl: '/api/v1/speech-syntheses/a1' },
      { assetKey: 'a2', audioUrl: '/api/v1/speech-syntheses/a2' },
      { assetKey: 'a3', audioUrl: '/api/v1/speech-syntheses/a3' }
    ]
  })
  assert.deepEqual(env.calls.filter((c) => c.startsWith('play:')), ['play:1.mp3'], '先播第一段')

  // A/B 实例交替：结束信号要打在「刚起播的那个实例」上
  env.lastContext()._ended()
  await flush()
  env.lastContext()._ended()
  await flush()
  env.lastContext()._ended()
  await flush()

  assert.deepEqual(
    env.calls.filter((c) => c.startsWith('play:')),
    ['play:1.mp3', 'play:2.mp3', 'play:3.mp3'],
    '按返回顺序连播，且每段之间先 stop 再设 src'
  )
  assert.equal(player.currentPhase(), 'idle', '最后一段播完回到 idle')
})

test('停止后过期的下载回调不能再出声', async () => {
  const env = harness({ manual: true })
  const player = env.load('utils/speech-player.js')
  const speaking = player.speak({
    segments: [
      { assetKey: 'b1', audioUrl: '/api/v1/speech-syntheses/b1' },
      { assetKey: 'b2', audioUrl: '/api/v1/speech-syntheses/b2' }
    ]
  })

  player.stop()
  env.pending[0].option.success({ statusCode: 200, tempFilePath: env.pending[0].file })
  await flush()
  await speaking

  assert.deepEqual(env.calls.filter((c) => c.startsWith('play:')), [], '停止之后到达的下载不该播放')
  assert.equal(player.currentPhase(), 'idle')
})

test('isPlayingKey 命中队列里任意一段，停止后全部为假', async () => {
  const env = harness()
  const player = env.load('utils/speech-player.js')

  await player.speak({
    segments: [
      { assetKey: 'c1', audioUrl: '/api/v1/speech-syntheses/c1' },
      { assetKey: 'c2', audioUrl: '/api/v1/speech-syntheses/c2' }
    ]
  })

  assert.equal(player.isPlayingKey('c1'), true, '首段正在播')
  assert.equal(player.isPlayingKey('c2'), true, '同一条回答的其它段也算「在播」')
  assert.equal(player.isPlayingKey('other'), false)

  player.stop()
  assert.equal(player.isPlayingKey('c1'), false)
  assert.equal(player.isPlayingKey('c2'), false)
})

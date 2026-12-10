/**
 * 语音播报播放器：全应用只有一个 InnerAudioContext 实例，一条回答的多段音频排队连播。
 *
 * <h2>为什么必须单例</h2>
 * 聊天页里每条回答都挂了一个「播报」按钮。如果每个按钮各自 new 一个 InnerAudioContext，
 * 同时点两条就会出现两段声音叠在一起；而且小程序对同时存在的音频实例有上限，
 * 列表长了会直接创建失败。所以这里统一成一个实例，谁播谁把上一条停掉。
 *
 * <h2>为什么要先下载再播</h2>
 * InnerAudioContext 的 src 不能带请求头，而音频接口是需要 Bearer 鉴权的。
 * 因此先用 wx.downloadFile 带 Authorization 换一个临时文件路径，再把该路径交给播放器；
 * 临时文件在本次启动内可重复播放，不再走网络。
 *
 * <h2>为什么要做队列</h2>
 * 服务端按 120 字把长回答切成多段（每段一条独立资产）。如果只播第一段，用户会以为
 * 「播报只念了一半」；如果并发播多段，声音会叠在一起。所以这里维护一个按返回顺序的队列，
 * 一段播完（onEnded）再播下一段，并在当前段播放时**预取**下一段，让段与段之间几乎没有空隙。
 *
 * <h2>为什么用 session 计数而不是布尔标记</h2>
 * 下载是异步的：用户点了「停止」之后，之前那次下载仍会 success 并回调。
 * 如果只用一个 playing 布尔量，回调里无法判断「这次回调属于哪一次播放」，
 * 就会出现「已经停止了却又冒出声音」。每次 speak/stop 都 +1 生成新的 session，
 * 回调里 `mine !== session` 直接丢弃，竞态自然消失。
 */
const { baseUrl } = require('./config')
const { getToken } = require('./request')

/** 全局唯一的播放上下文。 */
let context = null

/** 已下载的临时文件（assetKey → 本地路径），队列连播时避免重复下载。 */
const cache = new Map()
/** 临时文件缓存上限：一条长回答最多十来段，超过就丢最早的。 */
const CACHE_LIMIT = 12

/** 当前队列与播放位置。 */
let queue = []
let queueKeys = []
let groupKey = ''
let index = 0
/** 每次 speak/stop 都 +1；异步回调靠它判断自己是否已过期。 */
let session = 0
/** 当前生效的播放轮次，供 onEnded/onError 推进到下一段。 */
let run = null

/** 状态回调集合：组件通过 subscribe 订阅，避免每个组件各自轮询。 */
let listeners = []
let phase = 'idle' // idle | loading | playing

function ensureContext() {
  if (context) return context
  context = wx.createInnerAudioContext({ useWebAudioImplement: false })
  context.obeyMuteSwitch = false
  context.onEnded(() => {
    const current = run
    if (!current || current.session !== session) return
    playSegment(current.session, current.index + 1).catch(() => {})
  })
  context.onStop(() => {
    // 主动 stop 已经改过 phase；这里只兜底被系统打断的情况
    if (!run) {
      phase = 'idle'
      emit()
    }
  })
  context.onError((error) => {
    console.warn('[speech-player] 播放失败', error)
    const current = run
    if (!current || current.session !== session) return
    // 单段损坏不该让整条回答哑掉：记一次错，继续下一段
    emit(error)
    playSegment(current.session, current.index + 1).catch(() => {})
  })
  return context
}

function emit(error) {
  listeners.slice().forEach((fn) => {
    try {
      fn({ phase, key: queue[index] ? queue[index].assetKey : '', groupKey, error: error || null })
    } catch (e) {
      console.warn('[speech-player] 订阅回调异常', e)
    }
  })
}

/** 订阅状态变化，返回取消订阅函数（页面 onUnload 时调用）。 */
function subscribe(fn) {
  if (typeof fn !== 'function') return () => {}
  listeners.push(fn)
  fn({ phase, key: queue[index] ? queue[index].assetKey : '', groupKey, error: null })
  return () => {
    listeners = listeners.filter((item) => item !== fn)
  }
}

/**
 * 把后端返回的路径拼成可下载的绝对地址。
 *
 * <h2>为什么要削掉 /api/v1</h2>
 * 后端返回的 `audioUrl` 形如 `/api/v1/speech-syntheses/<key>`，而 `config.baseUrl` 本身就以
 * `/api/v1` 结尾（见 config.js 的 normalizeBaseUrl），直接相加会变成
 * `/api/v1/api/v1/speech-syntheses/<key>` → 404，表现就是「点播报报音频下载失败」。
 * `consultation-media.js`、`food-images.js` 早就是这个写法（`slice('/api/v1'.length)`），这里对齐。
 */
function absoluteUrl(path) {
  if (!path) return ''
  if (/^https?:\/\//i.test(path)) return path
  const base = String(baseUrl).replace(/\/+$/, '')
  const tail = path.startsWith('/api/v1') ? path.slice('/api/v1'.length) : path
  return base + (tail.startsWith('/') ? tail : '/' + tail)
}

function remember(assetKey, path) {
  if (!assetKey || !path) return
  cache.set(assetKey, path)
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest !== assetKey) cache.delete(oldest)
  }
}

/** 下载音频到临时文件；命中缓存直接返回本地路径。 */
function download(assetKey, audioUrl) {
  if (assetKey && cache.has(assetKey)) return Promise.resolve(cache.get(assetKey))
  return new Promise((resolve, reject) => {
    const token = getToken()
    wx.downloadFile({
      url: absoluteUrl(audioUrl),
      header: token ? { Authorization: `Bearer ${token}` } : {},
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.tempFilePath) {
          remember(assetKey, res.tempFilePath)
          resolve(res.tempFilePath)
        } else {
          reject(new Error(`音频下载失败 HTTP ${res.statusCode}`))
        }
      },
      fail: (err) => reject(new Error(err && err.errMsg ? err.errMsg : '音频下载失败'))
    })
  })
}

/** 预取下一段：失败静默（真正播到它时会再试一次并报错）。 */
function prefetch(nextIndex) {
  const item = queue[nextIndex]
  if (!item || cache.has(item.assetKey)) return
  download(item.assetKey, item.audioUrl).catch(() => {})
}

/**
 * 播放队列中的第 i 段；i 越界表示整条播完。
 *
 * @param {number} mine 发起时的 session，用于丢弃过期回调
 * @param {number} i 段序号
 * @returns {Promise<void>} 该段开始播放时 resolve；下载失败 reject（整条播完/被停止时 resolve）
 */
function playSegment(mine, i) {
  if (mine !== session) return Promise.resolve()
  if (i >= queue.length) {
    run = null
    queue = []
    queueKeys = []
    groupKey = ''
    index = 0
    phase = 'idle'
    emit()
    return Promise.resolve()
  }
  const item = queue[i]
  index = i
  run = { session: mine, index: i }
  phase = cache.has(item.assetKey) ? 'playing' : 'loading'
  emit()
  return download(item.assetKey, item.audioUrl)
    .then((path) => {
      if (mine !== session) return
      const ctx = ensureContext()
      ctx.stop()
      ctx.src = path
      ctx.play()
      phase = 'playing'
      run = { session: mine, index: i }
      emit()
      prefetch(i + 1)
    })
    .catch((err) => {
      if (mine !== session) return
      phase = 'idle'
      run = null
      emit(err)
      throw err
    })
}

/** 把入参规整成 [{assetKey, audioUrl}]：兼容「单个结果」与「结果里的 segments」。 */
function normalize(audio) {
  if (!audio) return []
  if (Array.isArray(audio)) return audio.filter((item) => item && item.audioUrl)
  if (Array.isArray(audio.segments) && audio.segments.length) {
    return audio.segments.filter((item) => item && item.audioUrl)
  }
  return audio.audioUrl ? [audio] : []
}

/**
 * 播报一条回答（可能多段）。
 *
 * @param {object|Array} audio 合成接口返回（可含 segments），或直接的段数组
 * @returns {Promise<void>} 开始加载即 resolve；下载失败时 reject，由调用方提示
 */
function speak(audio) {
  const list = normalize(audio)
  if (!list.length) return Promise.reject(new Error('缺少音频地址'))
  session += 1
  const mine = session
  queue = list
  queueKeys = list.map((item) => item.assetKey).filter(Boolean)
  groupKey = queueKeys[0] || ''
  index = 0
  phase = 'loading'
  // 只把「第一段没播起来」当成整体失败；后续段失败由 onError 跳过并继续。
  // 注意这里不 emit：playSegment 会立刻广播一次 loading，重复广播会让订阅方状态抖动。
  return playSegment(mine, 0)
}

/**
 * 播放一条已经合成好的音频（单段场景的兼容入口）。
 *
 * @param {{assetKey: string, audioUrl: string}} audio 合成接口的返回
 * @returns {Promise<void>} 同上
 */
function play(audio) {
  return speak(audio)
}

/** 停止播放并清空队列（切会话、发送新消息、页面隐藏时调用）。 */
function stop() {
  session += 1
  run = null
  queue = []
  queueKeys = []
  groupKey = ''
  index = 0
  if (context) context.stop()
  phase = 'idle'
  emit()
}

/** 仅仅暂停但保留已下载的临时文件与队列：用户可能马上又点同一句。 */
function pause() {
  if (context) context.pause()
  phase = 'idle'
  emit()
}

function currentPhase() {
  return phase
}

/**
 * 某个资产键或某条回答是否正在播。
 *
 * 队列连播时，每个按钮只知道自己的资产键：单段命中「当前段」，多段则命中队列里任意一段，
 * 或者直接比整条回答的首段键（groupKey）。
 */
function isPlayingKey(assetKey) {
  if (phase === 'idle') return false
  if (!assetKey) return false
  if (assetKey === groupKey) return true
  return queueKeys.indexOf(assetKey) >= 0
}

module.exports = { speak, play, stop, pause, subscribe, currentPhase, isPlayingKey }

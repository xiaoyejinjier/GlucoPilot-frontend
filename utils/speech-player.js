/**
 * 语音播报播放器：两个 InnerAudioContext 交替使用，一条回答的多段音频排队连播。
 *
 * <h2>为什么必须单例</h2>
 * 聊天页里每条回答都挂了一个「播报」按钮。如果每个按钮各自 new 一个 InnerAudioContext，
 * 同时点两条就会出现两段声音叠在一起；而且小程序对同时存在的音频实例有上限，
 * 列表长了会直接创建失败。所以这里统一管理实例，谁播谁把上一条停掉。
 *
 * <h2>为什么要先下载再播</h2>
 * InnerAudioContext 的 src 不能带请求头，而音频接口是需要 Bearer 鉴权的。
 * 因此先用 wx.downloadFile 带 Authorization 换一个本地文件路径，再把该路径交给播放器。
 * 下载到的文件会**落到 USER_DATA_PATH 长期保留**：同一句话第二次播不重新下载
 * （一条 600 字的回答约 1.9MB，重复点播很常见）。
 *
 * <h2>为什么要两个实例交替</h2>
 * 小程序拿不到 Web Audio 的绝对时钟调度（那是真正 gapless 的做法），
 * 只能靠 InnerAudioContext。若在同一个实例上 `stop()` 再换 src，
 * 部分机型会吞掉紧接着的 `play()`，表现为「段与段之间卡住不动」。
 * 微信官方社区的建议也是「不要 pause→play，换实例直接播」。
 * 所以这里 A/B 两个实例轮流：B 起播后再停 A，段间只剩几十毫秒的空隙。
 *
 * <h2>为什么要预取窗口</h2>
 * 服务端按「首段 80 字、其余 240 字」切段，一段合成要 3~6 秒、下载几百 KB。
 * 如果只在「上一段开播时」才去下下一段，网络一慢就会在段尾静音。
 * 这里在每段起播时**向前预取 3 段**，用并发换掉静音（下载带去重，同一段只下一次）。
 *
 * <h2>失败语义</h2>
 * 非首段下载失败：退避重试 2 次，仍失败就**跳过这一段继续播**（一句话坏掉不该让整条回答哑掉）；
 * 首段失败才算整体失败，reject 给页面提示。
 *
 * <h2>为什么用 session 计数而不是布尔标记</h2>
 * 下载是异步的：用户点了「停止」之后，之前那次下载仍会 success 并回调。
 * 如果只用一个 playing 布尔量，回调里无法判断「这次回调属于哪一次播放」，
 * 就会出现「已经停止了却又冒出声音」。每次 speak/stop 都 +1 生成新的 session，
 * 回调里 `mine !== session` 直接丢弃，竞态自然消失。
 */
const { baseUrl } = require('./config')
const { getToken } = require('./request')

/** 预取窗口：当前段起播时，向下预取几段（并发上限也由它决定）。 */
const PREFETCH_WINDOW = 3
/** 单段下载失败的重试次数（不含首次）。 */
const MAX_RETRY = 2
/** 重试退避基数（毫秒）：300 → 900。 */
const RETRY_BASE = 300
/** 内存里记的段数上限；磁盘文件的清理按同样的顺序。 */
const CACHE_LIMIT = 24

/** 两个播放实例；首次播放时创建。 */
const players = []
/** 当前在用哪个实例（0/1），-1 表示还没开始。 */
let activeSlot = -1

/** 已下载的本地路径（assetKey → 路径）。 */
const cache = new Map()
/** 正在下载的段（assetKey → Promise），避免预取与播放重复下载同一段。 */
const inflight = new Map()
/** 落盘过的段，按落盘顺序保存，用于淘汰旧文件。 */
const savedKeys = []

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
 * 造一个播放实例（每个槽位只造一次）。
 *
 * @param {number} slot 槽位下标（0/1）
 * @returns {object} InnerAudioContext
 */
function createPlayer(slot) {
  const ctx = wx.createInnerAudioContext({ useWebAudioImplement: false })
  ctx.obeyMuteSwitch = false
  ctx.onEnded(() => {
    if (slot !== activeSlot) return
    const current = run
    if (!current || current.session !== session) return
    playSegment(current.session, current.index + 1).catch(() => {})
  })
  ctx.onStop(() => {
    // 主动 stop 已经改过 phase；这里只兜底被系统打断的情况
    if (slot !== activeSlot) return
    if (!run) {
      phase = 'idle'
      emit()
    }
  })
  ctx.onError((error) => {
    console.warn('[speech-player] 播放失败', error)
    if (slot !== activeSlot) return
    const current = run
    if (!current || current.session !== session) return
    // 单段损坏不该让整条回答哑掉：记一次错，继续下一段
    emit(error)
    playSegment(current.session, current.index + 1).catch(() => {})
  })
  return ctx
}

/**
 * 取指定槽位的实例。
 *
 * @param {number} slot 槽位下标（0/1）
 * @returns {object} InnerAudioContext
 */
function playerAt(slot) {
  if (!players[slot]) players[slot] = createPlayer(slot)
  return players[slot]
}

/**
 * 把后端返回的路径拼成可下载的绝对地址。
 *
 * <h2>为什么要削掉 /api/v1</h2>
 * 后端返回的 `audioUrl` 形如 `/api/v1/speech-syntheses/<key>`，而 `config.baseUrl` 本身就以
 * `/api/v1` 结尾（见 config.js 的 normalizeBaseUrl），直接相加会变成
 * `/api/v1/api/v1/speech-syntheses/<key>` → 404，表现就是「点播报报音频下载失败」。
 * `consultation-media.js`、`food-images.js` 早就是这个写法（`slice('/api/v1'.length)`），这里对齐。
 *
 * @param {string} path 相对或绝对地址
 * @returns {string} 可直接下载的地址
 */
function absoluteUrl(path) {
  if (!path) return ''
  if (/^https?:\/\//i.test(path)) return path
  const base = String(baseUrl).replace(/\/+$/, '')
  const tail = path.startsWith('/api/v1') ? path.slice('/api/v1'.length) : path
  return base + (tail.startsWith('/') ? tail : '/' + tail)
}

/** 本地文件系统句柄（拿不到就算了，纯内存缓存也能工作）。 */
function fileSystem() {
  try {
    return wx.getFileSystemManager()
  } catch (e) {
    return null
  }
}

/** 长期缓存目录：小程序给每个用户独立的 USER_DATA_PATH。 */
function cacheDir() {
  try {
    return `${wx.env.USER_DATA_PATH}/tts`
  } catch (e) {
    return ''
  }
}

/**
 * 本地文件的落盘路径。
 *
 * @param {object} item 段（含 assetKey / audioUrl）
 * @returns {string} 绝对路径；环境不支持时返回空串
 */
function localPath(item) {
  const dir = cacheDir()
  if (!dir || !item || !item.assetKey) return ''
  const matched = /\.([a-z0-9]{2,5})(\?|$)/i.exec(item.audioUrl || '')
  const ext = matched ? matched[1].toLowerCase() : 'mp3'
  return `${dir}/${item.assetKey}.${ext}`
}

/**
 * 落盘：把下载到的临时文件复制到长期目录，按 CACHE_LIMIT 淘汰最旧的。
 *
 * <p>复制而不是移动：临时文件还要立刻交给播放器，移动会让播放器读到空路径。
 *
 * @param {object} item 段
 * @param {string} tempPath 下载得到的临时路径
 */
function persist(item, tempPath) {
  const target = localPath(item)
  const fs = fileSystem()
  if (!target || !fs || !tempPath) return
  const dir = cacheDir()
  try {
    if (!fs.accessSync(dir)) fs.mkdirSync(dir, true)
  } catch (e) {
    // 目录已存在时 accessSync 会抛错，继续复制
  }
  fs.copyFile({
    srcPath: tempPath,
    destPath: target,
    fail: () => {}
  })
  savedKeys.push(item.assetKey)
  while (savedKeys.length > CACHE_LIMIT) {
    const oldest = savedKeys.shift()
    const stale = cache.get(oldest)
    if (stale && fs) fs.unlink({ filePath: stale, fail: () => {} })
    cache.delete(oldest)
  }
}

/**
 * 先在长期目录里找：找到就不下载。
 *
 * @param {object} item 段
 * @returns {string} 本地路径；没有则空串
 */
function findLocal(item) {
  const target = localPath(item)
  if (!target) return ''
  const fs = fileSystem()
  if (!fs) return ''
  try {
    fs.accessSync(target)
    return target
  } catch (e) {
    return ''
  }
}

/** 一次下载（不带重试）。 */
function downloadOnce(item) {
  return new Promise((resolve, reject) => {
    const token = getToken()
    wx.downloadFile({
      url: absoluteUrl(item.audioUrl),
      header: token ? { Authorization: `Bearer ${token}` } : {},
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.tempFilePath) {
          persist(item, res.tempFilePath)
          resolve(res.tempFilePath)
        } else {
          reject(new Error(`音频下载失败 HTTP ${res.statusCode}`))
        }
      },
      fail: (err) => reject(new Error(err && err.errMsg ? err.errMsg : '音频下载失败'))
    })
  })
}

/**
 * 取某段的本地路径：内存 → 磁盘 → 下载（失败退避重试）。
 *
 * @param {object} item 段
 * @param {number} [attempt] 当前是第几次尝试
 * @returns {Promise<string>} 本地路径
 */
function fetchSegment(item, attempt) {
  const tries = attempt || 0
  const key = item.assetKey
  if (key && cache.has(key)) return Promise.resolve(cache.get(key))
  const local = findLocal(item)
  if (local) {
    if (key) cache.set(key, local)
    return Promise.resolve(local)
  }
  if (key && inflight.has(key)) return inflight.get(key)
  const pending = downloadOnce(item)
    .then((path) => {
      if (key) cache.set(key, path)
      return path
    })
    .catch((err) => {
      // 递归前必须把在途标记清掉，否则下一次尝试会等到自己
      if (key) inflight.delete(key)
      if (tries >= MAX_RETRY) throw err
      const wait = RETRY_BASE * (tries + 1)
      return new Promise((resolve) => setTimeout(resolve, wait))
        .then(() => fetchSegment(item, tries + 1))
    })
  if (key) {
    inflight.set(key, pending)
    const clear = () => inflight.delete(key)
    pending.then(clear, clear)
  }
  return pending
}

/**
 * 向前预取若干段。
 *
 * @param {number} from 起始段序号（含）
 */
function prefetchFrom(from) {
  for (let i = from; i < Math.min(queue.length, from + PREFETCH_WINDOW); i++) {
    const item = queue[i]
    if (!item) continue
    if (item.assetKey && (cache.has(item.assetKey) || inflight.has(item.assetKey))) continue
    fetchSegment(item).catch(() => {})
  }
}

/**
 * 播放队列中的第 i 段；i 越界表示整条播完。
 *
 * @param {number} mine 发起时的 session，用于丢弃过期回调
 * @param {number} i 段序号
 * @returns {Promise<void>} 该段开始播放时 resolve；首段失败 reject（其余段失败会跳过）
 */
function playSegment(mine, i) {
  if (mine !== session) return Promise.resolve()
  if (i >= queue.length) {
    run = null
    queue = []
    queueKeys = []
    groupKey = ''
    index = 0
    if (activeSlot >= 0 && players[activeSlot]) players[activeSlot].stop()
    phase = 'idle'
    emit()
    return Promise.resolve()
  }
  const item = queue[i]
  index = i
  run = { session: mine, index: i }
  phase = cache.has(item.assetKey) || findLocal(item) ? 'playing' : 'loading'
  emit()
  return fetchSegment(item)
    .then((path) => {
      if (mine !== session) return
      const nextSlot = activeSlot === 0 ? 1 : 0
      const ctx = playerAt(nextSlot)
      ctx.src = path
      ctx.play()
      const previous = activeSlot >= 0 ? players[activeSlot] : null
      activeSlot = nextSlot
      if (previous && previous !== ctx) previous.stop()
      phase = 'playing'
      run = { session: mine, index: i }
      emit()
      prefetchFrom(i + 1)
    })
    .catch((err) => {
      if (mine !== session) return
      if (i > 0) {
        // 非首段：跳过这段继续播，用户至少能听完剩下的
        console.warn('[speech-player] 第', i, '段失败，已跳过', err)
        emit(err)
        return playSegment(mine, i + 1)
      }
      phase = 'idle'
      run = null
      emit(err)
      throw err
    })
}

/**
 * 把入参规整成 [{assetKey, audioUrl}]：兼容「单个结果」与「结果里的 segments」。
 *
 * @param {object|Array} audio 合成接口返回或段数组
 * @returns {Array} 规整后的段数组
 */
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
 * @returns {Promise<void>} 开始加载即 resolve；首段下载失败时 reject，由调用方提示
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
  // 先按窗口预取，再播第一段：首段已经在下载队列里，不额外多一次请求
  prefetchFrom(0)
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
  players.forEach((ctx) => ctx && ctx.stop())
  phase = 'idle'
  emit()
}

/** 仅仅暂停但保留已下载的本地文件与队列：用户可能马上又点同一句。 */
function pause() {
  if (activeSlot >= 0 && players[activeSlot]) players[activeSlot].pause()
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
 *
 * @param {string} assetKey 资产键
 * @returns {boolean} 是否正在播
 */
function isPlayingKey(assetKey) {
  if (phase === 'idle') return false
  if (!assetKey) return false
  if (assetKey === groupKey) return true
  return queueKeys.indexOf(assetKey) >= 0
}

module.exports = { speak, play, stop, pause, subscribe, currentPhase, isPlayingKey }

/**
 * 语音播报播放器：全应用只有一个 InnerAudioContext 实例。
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
 */
const { baseUrl } = require('./config')
const { getToken } = require('./request')

/** 全局唯一的播放上下文。 */
let context = null

/** 当前正在播的资产键与临时文件，用于「同一条再点一次」时直接复用。 */
let currentKey = ''
let currentPath = ''

/** 状态回调集合：组件通过 subscribe 订阅，避免每个组件各自轮询。 */
let listeners = []
let phase = 'idle' // idle | loading | playing

function ensureContext() {
  if (context) return context
  context = wx.createInnerAudioContext({ useWebAudioImplement: false })
  context.obeyMuteSwitch = false
  context.onEnded(() => {
    phase = 'idle'
    emit()
  })
  context.onStop(() => {
    phase = 'idle'
    emit()
  })
  context.onError((error) => {
    phase = 'idle'
    console.warn('[speech-player] 播放失败', error)
    emit(error)
  })
  return context
}

function emit(error) {
  listeners.slice().forEach((fn) => {
    try {
      fn({ phase, key: currentKey, error: error || null })
    } catch (e) {
      console.warn('[speech-player] 订阅回调异常', e)
    }
  })
}

/** 订阅状态变化，返回取消订阅函数（页面 onUnload 时调用）。 */
function subscribe(fn) {
  if (typeof fn !== 'function') return () => {}
  listeners.push(fn)
  fn({ phase, key: currentKey, error: null })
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

/** 下载音频到临时文件；同一条资产命中时复用上次的文件。 */
function download(assetKey, audioUrl) {
  if (currentKey === assetKey && currentPath) {
    return Promise.resolve(currentPath)
  }
  return new Promise((resolve, reject) => {
    const token = getToken()
    wx.downloadFile({
      url: absoluteUrl(audioUrl),
      header: token ? { Authorization: `Bearer ${token}` } : {},
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.tempFilePath) {
          currentKey = assetKey
          currentPath = res.tempFilePath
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
 * 播放一条已经合成好的音频。
 *
 * @param {{assetKey: string, audioUrl: string}} audio 合成接口的返回
 * @returns {Promise<void>} 开始播放即 resolve；失败时 reject，由调用方提示
 */
function play(audio) {
  if (!audio || !audio.audioUrl) return Promise.reject(new Error('缺少音频地址'))
  phase = 'loading'
  emit()
  return download(audio.assetKey, audio.audioUrl)
    .then((path) => {
      const ctx = ensureContext()
      ctx.stop()
      ctx.src = path
      ctx.play()
      phase = 'playing'
      emit()
    })
    .catch((err) => {
      phase = 'idle'
      emit(err)
      throw err
    })
}

/** 停止播放并清掉当前音频（切会话、发送新消息、页面隐藏时调用）。 */
function stop() {
  if (context) context.stop()
  phase = 'idle'
  emit()
}

/** 仅仅停止播放但保留临时文件：用户可能马上又点同一句。 */
function pause() {
  if (context) context.pause()
  phase = 'idle'
  emit()
}

function currentPhase() {
  return phase
}

function isPlayingKey(assetKey) {
  return phase === 'playing' && currentKey === assetKey
}

module.exports = { play, stop, pause, subscribe, currentPhase, isPlayingKey }

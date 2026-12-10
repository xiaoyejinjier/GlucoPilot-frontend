const { applyDisplayToCurrentPage } = require('../../utils/display')
const api = require('../../services/api')
const { t } = require('../../utils/locales/en')
const media = require('../../utils/media')
const speechPlayer = require('../../utils/speech-player')
const { getToken } = require('../../utils/request')
const { SESSION_STATUS, DEFAULT_TITLE, sessionGate, gateFromError, toIdString } = require('../../utils/chat-sessions')
const app = getApp()

/** 增量文本合并刷新间隔：模型会推数百个 delta，逐个 setData 在真机上会卡 */
const DELTA_FLUSH_MS = 60
const HISTORY_PAGE_SIZE = 20

/** 从历史列表进来时的只读提示：这里已经有按钮，不该再让用户「退出小语重新进入」 */
const HISTORY_READONLY_NOTICE = '历史对话只能查看，继续聊天请点「回到当前对话」'

function pad2(n) {
  return String(n).padStart(2, '0')
}

function genClientMsgId() {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}

Page({
  data: {
    displayStyle: '',
    currentTime: '09:41',
    inputValue: '',
    inputFocus: false,
    scrollIntoView: '',
    viewportHeight: 0,
    keyboardHeight: 0,
    keyboardOffset: 0,
    voiceMode: false,
    speechVisible: false,
    holdingSpeech: false,
    /** 正在等待/接收 AI 回复 */
    sending: false,
    messages: [],
    sessionId: '',
    sessionTitle: '',
    sessionStatus: null,
    sessionStatusText: '',
    sessionReadOnly: false,
    sessionNotice: '',
    /** 从历史对话列表进入：只读时给出「回到当前对话」出口，而不是让用户退出页面 */
    fromHistory: false,
    hasHistory: false,
    historyReady: false,
    historyLoading: false,
    historyError: '',
    historyHasMore: false,
    historyCursor: null,
    suggestions: [
      '空腹血糖 5.2，怎么看？',
      '早餐吃馒头和鸡蛋，怎么搭配？',
      '空腹和餐后血糖有什么区别？',
      '帮我分析最近 30 天血糖记录',
      '运动前后有哪些注意事项？'
    ]
  },

  onLoad(query) {
    this.refreshChatViewport()
    this._localSeq = 0
    this._sessionPromise = null
    this._deltaBuffer = ''
    this._deltaTimer = null
    this._currentRound = null
    this._lastRound = null
    this._historyVersion = 0
    this._historyToken = getToken()
    this._sessionVersion = 0
    this.setData({
      messages: []
    })
    // 从「历史对话」列表点进来时带上 sessionId：先把它放进门禁与标题，
    // onShow 里的 loadHistory() 便会直接读这个会话，而不是去取「当前会话」。
    this.applyPresetSession(query)
  },

  onShow() {
    this._visible = true
    this.refreshChatViewport()
    this.attachKeyboardListener()
    applyDisplayToCurrentPage()
    const now = new Date()
    this.setData({ currentTime: `${pad2(now.getHours())}:${pad2(now.getMinutes())}` })

    if (!app.globalData.isLoggedIn) {
      wx.reLaunch({ url: '/pages/login/login' })
      return
    }
    if (this._historyToken !== getToken()) {
      this.abortStream()
      this._historyVersion += 1
      this._historyToken = getToken()
      this.resetToFresh()
    }
    // 直接续聊当前会话，不再接受历史选择或强制新建的跳转意图。
    if (!this.data.historyReady) this.loadHistory()
    if (!this._ttsLoaded) {
      this._ttsLoaded = true
      this.loadTtsSetting()
    }
  },

  /** 只取一次自动播报开关：它是低频设置，没必要每次进页面都拉。 */
  loadTtsSetting() {
    api
      .fetchMe()
      .then((me) => {
        const settings = (me && me.settings) || {}
        this._ttsAutoPlay = !!settings.ttsAutoPlay
        this._ttsVoice = settings.ttsVoice || ''
      })
      .catch(() => {
        // 设置拉不到就当关着：宁可不自动出声，也不要凭空念起来
        this._ttsAutoPlay = false
      })
  },

  /**
   * 自动播报：只在用户打开开关、且这条回答确实有正文时才念。
   * 失败静默——自动播报是增值功能，不该因为它弹错误打断阅读。
   *
   * 长回答会被服务端切成多段，`speechPlayer.speak` 负责队列连播（只播第一段等于念不完整）。
   * 自动播报不点亮消息上的「停止」按钮：那个按钮的播放态由组件自己点出来时维护，
   * 自动播报期间用户再点一次按钮就是从第一段重播，行为一致、不会叠音。
   */
  maybeAutoSpeak(text) {
    if (!this._ttsAutoPlay) return
    const content = String(text || '').trim()
    if (!content) return
    api
      .synthesizeSpeech({ text: content, voice: this._ttsVoice || undefined })
      .then((data) => speechPlayer.speak(data))
      .catch((err) => console.warn('[voice] 自动播报失败', err))
  },

  onReady() { this.refreshChatViewport() },

  onHide() {
    speechPlayer.stop()
    this._speechHeld = false
    this._speechStarted = false
    this.setData({ voiceMode: false, speechVisible: false, holdingSpeech: false })
    this._visible = false
    this._historyVersion += 1
    this.setData({ historyLoading: false })
    this._inputFocused = false
    this._layoutVersion = (this._layoutVersion || 0) + 1
    this.detachKeyboardListener()
    this.setData({ keyboardHeight: 0, keyboardOffset: 0, viewportHeight: this._fullWindowHeight || 0, inputFocus: false })
    this.abortStream()
  },

  onUnload() {
    speechPlayer.stop()
    this._disposed = true
    this._visible = false
    this._historyVersion += 1
    this._layoutVersion = (this._layoutVersion || 0) + 1
    this.detachKeyboardListener()
    this.abortStream()
    if (this._deltaTimer) {
      clearTimeout(this._deltaTimer)
      this._deltaTimer = null
    }
  },

  /** 聊天列表与输入区共用同一个可见高度，避免原生输入框自动顶起后遮住消息。 */
  refreshChatViewport() {
    let info
    try {
      info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
    } catch (_) { return }
    if (!info || !Number.isFinite(info.windowHeight) || info.windowHeight <= 0) return
    this._windowHeight = info.windowHeight
    if (!this._fullWindowHeight || (!this._inputFocused && !this.data.keyboardHeight)) {
      this._fullWindowHeight = info.windowHeight
    }
    this.updateChatViewport()
  },

  attachKeyboardListener() {
    if (this._keyboardHandler || !wx.onKeyboardHeightChange || !wx.offKeyboardHeightChange) return
    this._keyboardHandler = (event) => this.onKeyboardHeightChange(event)
    wx.onKeyboardHeightChange(this._keyboardHandler)
  },

  detachKeyboardListener() {
    if (!this._keyboardHandler) return
    wx.offKeyboardHeightChange(this._keyboardHandler)
    this._keyboardHandler = null
  },

  onInputFocus(event) {
    this._inputFocused = true
    this.setData({ inputFocus: true })
    const height = Number(event.detail && event.detail.height)
    if (Number.isFinite(height) && height > 0) {
      this.onKeyboardHeightChange({ height })
    } else {
      this.updateChatViewport()
    }
  },

  onInputBlur() {
    this._inputFocused = false
    this.setData({ inputFocus: false })
  },

  onKeyboardHeightChange(event) {
    if (this._visible === false) return
    const detail = (event && event.detail) || event || {}
    const height = Number(detail.height)
    if (!Number.isFinite(height) || height < 0) return
    this.updateChatViewport(height)
  },

  onResize(event) {
    if (this._visible === false) return
    const height = Number(event.size && event.size.windowHeight)
    if (!Number.isFinite(height) || height <= 0) return
    this._windowHeight = height
    if (!this._inputFocused && !this.data.keyboardHeight) this._fullWindowHeight = height
    this.updateChatViewport()
  },

  updateChatViewport(keyboardHeight = this.data.keyboardHeight) {
    if (!this._fullWindowHeight || this._visible === false) return
    // 部分真机会先缩小窗口；从完整窗口扣一次键盘高度，避免二次扣减。
    const viewportHeight = Math.max(1, Math.min(this._windowHeight, this._fullWindowHeight - keyboardHeight))
    // iOS 键盘覆盖页面时抬高底边；Android 已缩小窗口时不再重复抬升。
    const keyboardOffset = Math.max(0, this._windowHeight - viewportHeight)
    const version = this._layoutVersion = (this._layoutVersion || 0) + 1
    if (!this.hasCurrentMessages()) {
      // 本次尚未发问时，保留完整欢迎卡片的位置；键盘只遮挡下半部分。
      this.setData({ viewportHeight, keyboardHeight, keyboardOffset, scrollIntoView: '' })
      return
    }
    this.setData({ viewportHeight, keyboardHeight, keyboardOffset, scrollIntoView: '' }, () => {
      const scroll = () => {
        if (this._visible !== false && version === this._layoutVersion) {
          this.setData({ scrollIntoView: 'msg-bottom' })
        }
      }
      if (wx.nextTick) wx.nextTick(scroll)
      else scroll()
    })
  },

  /** ---------- 会话 ---------- */

  /**
   * 历史对话列表带来的会话：sessionId 一旦放进 data，ensureSession() 就会直接返回它，
   * 所以这里不需要额外分支，只要把状态门禁和标题一起准备好。
   *
   * 只有列表显式带 `from=history` 才认这个 sessionId：其余入口（包括残留的
   * pendingChatSession / pendingNewChat）一律忽略，保持「进小语 = 自动恢复当前对话」
   * 这条既有规则（tools/tests/chat-session-lifecycle.test.cjs 有断言）。
   */
  applyPresetSession(query) {
    const params = query || {}
    if (params.from !== 'history') return
    const sessionId = toIdString(params.sessionId)
    if (!sessionId) return
    const title = String(params.title || '').trim()
    const gate = sessionGate(params.sessionStatus)
    const preset = {
      sessionId,
      sessionTitle: title || DEFAULT_TITLE,
      fromHistory: true,
      ...this.gateData(gate)
    }
    // 只读时换一句更准确的提示：既有文案是「请退出小语后重新进入」，而这里已经给了按钮
    if (gate.readOnly) preset.sessionNotice = HISTORY_READONLY_NOTICE
    this.setData(preset)
    // 标题优先用列表带来的（已含默认标题兜底），避免历史页显示统一叫「小语」
    if (title) wx.setNavigationBarTitle({ title })
  },

  /** 只读的历史会话里退回「当前对话」：清掉预设会话再重新取或建 */
  onBackToCurrent() {
    this.setData({ fromHistory: false })
    wx.setNavigationBarTitle({ title: '小语' })
    this.resetToFresh()
    return this.loadHistory()
  },

  gateData(gate) {
    return { sessionStatus: gate.sessionStatus, sessionStatusText: gate.sessionStatusText,
      sessionReadOnly: gate.readOnly, sessionNotice: gate.notice }
  },

  resetToFresh() {
    this._speechHeld = false
    this._speechStarted = false
    this._sessionVersion += 1
    this._historyVersion += 1
    this.abortStream()
    if (this._deltaTimer) clearTimeout(this._deltaTimer)
    this._deltaTimer = null
    this._deltaBuffer = ''
    this._sessionPromise = null
    this._currentRound = this._lastRound = null
    this.setData({ sessionId: '', sessionTitle: '', messages: [], hasHistory: false, sending: false,
      inputValue: '', voiceMode: false, speechVisible: false, holdingSpeech: false, scrollIntoView: '', historyReady: false, historyLoading: false,
      historyHasMore: false, historyCursor: null, historyError: '', fromHistory: false,
      ...this.gateData(sessionGate(SESSION_STATUS.ACTIVE)) })
  },

  onLoadEarlier() {
    if (!this.data.historyHasMore || !this.data.historyCursor) {
      wx.showToast({ title: '已经是全部记录了', icon: 'none' })
      return Promise.resolve(null)
    }
    return this.loadHistory(true)
  },

  blockIfReadOnly() {
    if (!this.data.sessionReadOnly) return false
    wx.showToast({ title: this.data.sessionNotice || '对话状态已变化，请退出小语后重新进入', icon: 'none' })
    return true
  },

  hasCurrentMessages() {
    return this.data.messages.some((message) => !message.history && !message.localWelcome)
  },

  async loadHistory(older = false) {
    if (this.data.historyLoading || (older && (!this.data.historyReady || !this.data.historyHasMore))) return
    const version = ++this._historyVersion
    const token = getToken()
    const active = () => this._visible !== false && version === this._historyVersion && this._historyToken === token
    const anchor = older && this.data.messages.find((message) => message.history)
    this.setData({ historyLoading: true, historyError: '' })
    try {
      const sessionId = await this.ensureSession()
      if (!active() || token !== getToken()) return
      const result = await api.fetchChatHistory(sessionId, {
        pageSize: HISTORY_PAGE_SIZE, ...(older ? { beforeSeq: this.data.historyCursor } : {})
      })
      if (!active() || token !== getToken()) return
      if (!result || !Array.isArray(result.messages)) throw new Error('历史记录格式异常，请重试')
      const records = result.messages.map(message => ({ ...message, history: true }))
      let messages
      if (older) {
        const existing = new Set(this.data.messages.map((message) => message.id))
        messages = records.filter((message) => !existing.has(message.id)).concat(this.data.messages)
      } else {
        messages = records
        if (records.length && !this.data.sessionReadOnly) messages.push({ id: this.nextLocalId(), type: 'welcome', localWelcome: true })
      }
      this.setData({ messages, hasHistory: older ? this.data.hasHistory : records.length > 0,
        historyReady: true, historyLoading: false, historyError: '',
        historyHasMore: !!result.hasMore, historyCursor: result.nextBeforeSeq || null,
        scrollIntoView: '' }, () => {
        const scroll = () => {
          if (!active()) return
          const welcome = messages.find((message) => message.localWelcome)
          this.setData({ scrollIntoView: anchor ? `message-${anchor.id}`
            : this.hasCurrentMessages() ? 'msg-bottom' : welcome ? `message-${welcome.id}` : '' })
        }
        if (wx.nextTick) wx.nextTick(scroll)
        else scroll()
      })
    } catch (err) {
      if (!active()) return
      if (err && err.code === 40100) {
        this.setData({ historyLoading: false })
        app.globalData.isLoggedIn = false
        wx.reLaunch({ url: '/pages/login/login' })
      } else if (err && err.code === 40400 && !older) {
        this.resetToFresh()
        this.setData({ historyError: '对话暂不可用，点击重试恢复' })
      } else if (token === getToken()) {
        const hint = err && err.statusCode === 404 ? '历史接口未就绪，请重启后端后重试'
          : err && (err.network || err.configuration) ? `${err.message}，点击重试`
            : '历史记录加载失败，点击重试'
        this.setData({ historyLoading: false, historyError: hint })
      }
    }
  },

  onLoadOlderHistory() { return this.loadHistory(true) },

  onRetryHistory() { return this.loadHistory(this.data.historyReady) },

  canSend() {
    if (this.blockIfReadOnly()) return false
    if (!this.data.historyReady) {
      wx.showToast({ title: this.data.historyError ? '请先重试加载历史记录' : '正在恢复历史记录，请稍候', icon: 'none' })
      return false
    }
    return true
  },

  ensureSession() {
    if (this.data.sessionId) {
      return Promise.resolve(this.data.sessionId)
    }
    if (this._sessionPromise) {
      return this._sessionPromise
    }
    const token = getToken()
    const version = this._sessionVersion
    this._sessionPromise = api
      .getOrCreateChatSession(3)
      .then((session) => {
        if (token !== getToken() || token !== this._historyToken || version !== this._sessionVersion) throw new Error('会话状态已变化')
        this.setData({ sessionId: toIdString(session.id), sessionTitle: session.title || DEFAULT_TITLE,
          ...this.gateData(sessionGate(session.sessionStatus)) })
        return toIdString(session.id)
      })
      .catch((err) => {
        if (token === this._historyToken && version === this._sessionVersion) this._sessionPromise = null
        throw err
      })
    return this._sessionPromise
  },

  /** ---------- 输入 ---------- */

  onSuggestionTap(event) {
    if (this.data.sessionReadOnly) return
    const index = Number(event.currentTarget.dataset.index)
    if (!Number.isInteger(index) || index < 0 || index >= this.data.suggestions.length || this.data.sending) return
    this.setData({ inputValue: t(this.data.suggestions[index], this.data.locale), voiceMode: false, speechVisible: false, holdingSpeech: false, inputFocus: true })
  },

  onInput(e) {
    this.setData({ inputValue: e.detail.value })
  },

  onSend() {
    const text = (this.data.inputValue || '').trim()
    if (!text) return
    if (!this.canSend()) return
    if (this.data.sending) {
      wx.showToast({ title: '正在回复中，请稍候', icon: 'none' })
      return
    }
    // 用户开始新一轮提问：先把上一条的播报停掉，别让旧声音盖住新回答
    speechPlayer.stop()
    this.setData({ inputValue: '' })
    this.sendText(text)
  },

  /** 发一轮文本消息：乐观插入用户气泡 → 写库 → 开流 */
  sendText(text) {
    this.appendRound(
      { id: this.nextLocalId(), role: 'user', type: 'text', content: text },
      { msgType: 1, contentText: text }
    )
  },

  /**
   * 发一轮图片消息：本地气泡先显示 → 上传（凭证/直传/登记）→ 写库 → 开流。
   * 与文本轮次共用 {@link startRound} 之后的全部链路，因此 SSE、幂等、重试语义完全一致。
   *
   * 用户在选图前已经输入的文字会作为 contentText 一起带上（后端支持「图 + 文字」），
   * 这正是两阶段里阶段 1 的识别线索来源。
   */
  sendImage(filePath) {
    if (!this.canSend()) return
    const caption = (this.data.inputValue || '').trim()
    const userMsg = {
      id: this.nextLocalId(),
      role: 'user',
      type: 'image',
      imagePath: filePath,
      content: caption,
      /** 登记完成前为 true：用于在气泡上显示「图片上传中…」，此时还没有 mediaId */
      uploading: true
    }
    const aiMsg = { id: this.nextLocalId(), role: 'ai', type: 'text', content: '', pending: true }
    // 乐观插入：先让用户看到自己选的图，上传失败也不至于以为没选中
    this.setData({
      messages: this.data.messages.concat([userMsg, aiMsg]),
      sending: true,
      inputValue: '',
      scrollIntoView: 'msg-bottom'
    })
    this.uploadImageThenSend(userMsg.id, aiMsg.id)
  },

  /**
   * 上传一张图并在成功后开一轮。抽出来是为了让「首次发送」和「上传失败后重试」
   * 走同一段代码——两者只差一个调用入口，逻辑分叉迟早会出现只修一边的情况。
   */
  uploadImageThenSend(userLocalId, aiLocalId) {
    const userMsg = this.findMessage(userLocalId)
    if (!userMsg || !userMsg.imagePath) return
    const version = this._sessionVersion
    const token = getToken()
    const active = () => !this._disposed && version === this._sessionVersion && token === getToken()

    media
      .uploadChatImage(userMsg.imagePath)
      .then((record) => {
        if (!active()) return
        // imagePath 登记成功后替换为服务端 fileUrl：本地临时路径页内有效，换屏/重进会失效，
        // 而 fileUrl 由服务端解析、可长期引用（预览、重试均走它）。
        this.patchMessage(userLocalId, (m) => ({
          uploading: false,
          mediaId: record.id,
          fileUrl: record.fileUrl,
          imagePath: m.imagePath || record.fileUrl
        }))
        this.startRound(
          { msgType: 2, mediaId: record.id, contentText: userMsg.content || undefined },
          aiLocalId
        )
      })
      .catch((err) => {
        if (!active()) return
        this.patchMessage(userLocalId, () => ({ uploading: false }))
        if (err && typeof err === 'object') {
          err.isUploadError = true
        }
        this.failRound(aiLocalId, err)
      })
  },

  /** 乐观插入「用户气泡 + AI 占位」并进入 startRound。图片轮次在上传完成后才走到这里。 */
  appendRound(userMsg, payload) {
    const aiMsg = { id: this.nextLocalId(), role: 'ai', type: 'text', content: '', pending: true }
    this.setData({
      messages: this.data.messages.concat([userMsg, aiMsg]),
      sending: true,
      scrollIntoView: 'msg-bottom'
    })
    this.startRound(payload, aiMsg.id)
  },

  startRound(payload, aiLocalId) {
    if (this.data.sessionReadOnly) {
      this.failRound(aiLocalId, new Error(this.data.sessionNotice || '该会话已结束，请新建对话'))
      return
    }
    const clientMsgId = genClientMsgId()
    const version = this._sessionVersion
    const token = getToken()
    const active = () => !this._disposed && version === this._sessionVersion && token === getToken()
    this.ensureSession()
      .then((sessionId) => {
        if (!active()) return
        return api.sendChatMessage(sessionId, Object.assign({ clientMsgId }, payload)).then((saved) => {
          if (!active()) return
          this._currentRound = {
            sessionId,
            clientMsgId,
            replyToMsgId: saved.id,
            aiLocalId
          }
          this._lastRound = this._currentRound
          this.openStream()
        })
      })
      .catch((err) => { if (active()) this.failRound(aiLocalId, err) })
  },

  /** ---------- SSE ---------- */

  openStream() {
    const round = this._currentRound
    if (!round) return
    this._deltaBuffer = ''
    this._streamTask = api.streamChatCompletion(
      round.sessionId,
      { clientMsgId: round.clientMsgId, replyToMsgId: round.replyToMsgId, stream: true },
      {
        onEvent: (name, payload) => {
          if (this._currentRound !== round) return
          if (name === 'delta') {
            this.pushDelta(payload && payload.delta)
          } else if (name === 'done') {
            this.finishRound(round.aiLocalId, payload)
          } else if (name === 'error') {
            this.failRound(round.aiLocalId, new Error((payload && payload.message) || 'AI 服务暂时不可用'))
          }
        },
        onError: (err) => { if (this._currentRound === round) this.failRound(round.aiLocalId, err) },
        onComplete: () => {
          if (this._currentRound !== round) return
          // 兜底收尾：done 没到也要把缓冲刷出去并解除输入锁
          this.flushDelta()
          if (this.data.sending && this._currentRound) {
            this.failRound(round.aiLocalId, new Error('连接中断，请重试'))
          }
        }
      }
    )
  },

  abortStream() {
    if (this._streamTask) {
      this._streamTask.abort()
      this._streamTask = null
    }
  },

  pushDelta(delta) {
    if (!delta) return
    this._deltaBuffer += delta
    // 合并刷新：模型会推几百个 delta，逐个 setData 会卡
    if (this._deltaTimer) return
    this._deltaTimer = setTimeout(() => {
      this._deltaTimer = null
      this.flushDelta()
    }, DELTA_FLUSH_MS)
  },

  flushDelta() {
    if (this._deltaTimer) {
      clearTimeout(this._deltaTimer)
      this._deltaTimer = null
    }
    const round = this._currentRound
    const chunk = this._deltaBuffer
    if (!round || !chunk) return
    this._deltaBuffer = ''
    this.patchMessage(round.aiLocalId, (m) => ({ content: (m.content || '') + chunk }))
    this.setData({ scrollIntoView: 'msg-bottom' })
  },

  finishRound(aiLocalId, payload) {
    this.flushDelta()
    const contentText = payload && payload.contentText ? payload.contentText : ''
    const finishReason = payload ? payload.finishReason : null
    this._currentRound = null
    this._streamTask = null
    this.patchMessage(aiLocalId, () => ({
      content: contentText || '（本次没有生成内容，可点击重新生成）',
      pending: false,
      error: !contentText,
      finishReason
    }))
    this.setData({ sending: false, scrollIntoView: 'msg-bottom' })
    this.maybeAutoSpeak(contentText)
    if (finishReason === 2) {
      wx.showToast({ title: '回复过长被截断', icon: 'none' })
    }
  },

  failRound(aiLocalId, err) {
    const gate = gateFromError(err)
    if (gate) this.setData(this.gateData(gate))
    if (this._deltaTimer) {
      clearTimeout(this._deltaTimer)
      this._deltaTimer = null
    }
    this._currentRound = null
    this._streamTask = null
    const isAuth = err && err.code === 40100
    // 图片上传类错误单独成文：这些消息是「图片过大/格式不对/上传失败」，归到
    // 「AI 服务不可用」会误导用户去排查对话链路，实际问题在文件上传
    const message = isAuth
      ? '登录已过期，请重新登录'
      : err && err.isUploadError
        ? (err.message || '图片上传失败，请重试')
        : (err && err.message) || 'AI 服务暂时不可用，请稍后重试'
    // 已经流出的内容保留，只在后面追加重试入口
    this.patchMessage(aiLocalId, (m) => ({
      content: m.content ? `${m.content}\n\n[${message}]` : message,
      pending: false,
      error: true
    }))
    this.setData({ sending: false, scrollIntoView: 'msg-bottom' })
    if (isAuth) {
      app.globalData.isLoggedIn = false
      wx.setStorageSync('isLoggedIn', false)
      setTimeout(() => wx.reLaunch({ url: '/pages/login/login' }), 800)
    }
  },

  onRetry(e) {
    const id = e.currentTarget.dataset.id
    if (this.data.sending) return
    if (!this.canSend() || (this.findMessage(id) || {}).history) return
    const last = this._lastRound

    // 用户消息已入库：复用同一 clientMsgId / replyToMsgId 重开流，
    // 服务端按 reply_to_msg_id 幂等（已生成则直接重放 done），不会重复扣费也不会产生重复用户消息
    if (last && last.aiLocalId === id && last.replyToMsgId) {
      this.patchMessage(id, () => ({ content: '', error: false, pending: true }))
      this.setData({ sending: true })
      this._currentRound = {
        sessionId: last.sessionId,
        clientMsgId: last.clientMsgId,
        replyToMsgId: last.replyToMsgId,
        aiLocalId: id
      }
      this.openStream()
      return
    }

    // 用户消息没写成功：整轮重发
    const userMsg = this.findUserMessageBefore(id)
    if (!userMsg) return
    this.patchMessage(id, () => ({ content: '', error: false, pending: true }))
    this.setData({ sending: true })

    const payload = this.payloadOf(userMsg)
    if (!payload) {
      // 图片停在「上传失败 / 未登记成功」：从本地临时路径重走一遍上传，
      // 而不是让用户重新选一次图——重试的意义就在于不用重做已经做过的部分
      this.patchMessage(userMsg.id, () => ({ uploading: true }))
      this.uploadImageThenSend(userMsg.id, id)
      return
    }
    this.startRound(payload, id)
  },

  /** 从本地气泡重建 2.24 的入参；图片尚未登记（没有 mediaId）时返回 null。 */
  payloadOf(userMsg) {
    if (userMsg.type === 'image') {
      if (!userMsg.mediaId) return null
      return { msgType: 2, mediaId: userMsg.mediaId, contentText: userMsg.content || undefined }
    }
    return { msgType: 1, contentText: userMsg.content }
  },

  findMessage(localId) {
    return this.data.messages.find((m) => m.id === localId) || null
  },

  /** 找某个 AI 气泡前面最近的一条用户气泡（整轮重发要连它一起重建）。 */
  findUserMessageBefore(aiLocalId) {
    const messages = this.data.messages
    for (let i = 0; i < messages.length; i += 1) {
      if (messages[i].id === aiLocalId) {
        for (let k = i - 1; k >= 0; k -= 1) {
          if (messages[k].role === 'user') return messages[k]
        }
        return null
      }
    }
    return null
  },

  /** ---------- 图片 / 语音 ---------- */

  /**
   * 选图并发起一轮图片消息。
   * 只做「选」，上传与发送交给 sendImage，避免这个回调过长难以阅读。
   */
  onChooseImage() {
    if (!this.canSend()) return
    if (this.data.sending) {
      wx.showToast({ title: '正在回复中，请稍候', icon: 'none' })
      return
    }
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      // 压缩后再上传：原图常常超过视觉识别的 5MB 上限
      sizeType: ['compressed'],
      success: (res) => {
        const file = (res.tempFiles || [])[0]
        if (file && file.tempFilePath) {
          this.sendImage(file.tempFilePath)
        }
      },
      fail: (err) => {
        // 用户主动取消不算错误，只有真正失败才提示
        const msg = (err && err.errMsg) || ''
        if (msg.indexOf('cancel') === -1) {
          wx.showToast({ title: '选择图片失败', icon: 'none' })
        }
      }
    })
  },

  onToggleVoiceMode() {
    if (this.data.voiceMode) {
      this.onCloseSpeechInput()
      this.setData({ voiceMode: false, inputFocus: true })
      return
    }
    if (!this.canSend()) return
    if (this.data.sending) {
      wx.showToast({ title: '正在回复中，请稍候', icon: 'none' })
      return
    }
    this.setData({ voiceMode: true, speechVisible: false, holdingSpeech: false, inputFocus: false })
    if (wx.hideKeyboard) wx.hideKeyboard()
  },

  onHoldStart(event) {
    if (!this.data.voiceMode || this.data.speechVisible || this.data.sending || !this.canSend()) return
    if (event && event.touches && event.touches.length !== 1) return
    this._speechHeld = true
    this._speechStarted = false
    this.setData({ speechVisible: true, holdingSpeech: true, inputFocus: false }, () => {
      // 短按可能在渲染完成前已经松开，此时不再启动麦克风。
      if (!this._speechHeld || !this.data.speechVisible) return
      const speech = this.selectComponent('#speechInput')
      if (!speech) { this.onCloseSpeechInput(); return }
      this._speechStarted = true
      speech.beginHold()
    })
  },

  onHoldEnd() {
    if (!this._speechHeld) return
    this._speechHeld = false
    this.setData({ holdingSpeech: false })
    if (!this._speechStarted) { this.onCloseSpeechInput(); return }
    const speech = this.selectComponent('#speechInput')
    if (speech) speech.endHold()
  },

  onHoldCancel() {
    if (!this._speechHeld) return
    this._speechHeld = false
    this._speechStarted = false
    const speech = this.selectComponent('#speechInput')
    if (speech) speech.endHold(true)
    this.onCloseSpeechInput()
  },

  onCloseSpeechInput() {
    this._speechHeld = false
    this._speechStarted = false
    this.setData({ speechVisible: false, holdingSpeech: false })
  },

  onConfirmSpeechInput(event) {
    const text = (event.detail.text || '').trim()
    if (!this.data.speechVisible || !this.data.voiceMode || !text || this.data.sending || !this.canSend()) return
    if (!getToken() || getToken() !== this._historyToken) return
    this.onCloseSpeechInput()
    this.setData({ inputValue: text })
    this.onSend()
  },

  onPreviewImage(e) {
    const src = e.currentTarget.dataset.src
    if (!src) return
    wx.previewImage({ urls: [src], current: src })
  },

  /** ---------- 工具 ---------- */

  nextLocalId() {
    this._localSeq += 1
    return `m${this._localSeq}`
  },

  patchMessage(id, patchFn) {
    const messages = this.data.messages.map((m) => (m.id === id ? Object.assign({}, m, patchFn(m)) : m))
    this.setData({ messages })
  }
})

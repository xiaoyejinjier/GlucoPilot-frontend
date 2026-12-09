const { fetchMe, updateProfile, patchHealthProfile } = require('../../services/api')
const { getUserInfo, saveUserInfo } = require('../../utils/storage')
const { applyDisplayToCurrentPage } = require('../../utils/display')
const { uploadMediaFile, BIZ_TYPE, MAX_IMAGE_BYTES } = require('../../utils/media')
const { getToken } = require('../../utils/request')
const { computeAge, validateBirthInput, todayISO } = require('../../utils/birth-date')

// 个人信息页只维护 profile 域字段与出生年月；健康档案字段全部在 pages/health-edit。
// 生日通过 PATCH /users/me/health-profile 单独提交，禁止再调全量 PUT（会清空身高/体重/用药等）。
Page({
  data: {
    displayStyle: '',
    form: {},
    birthDate: '',
    birthPrecision: 0,
    ageText: '',
    today: '',
    saving: false, uploadingAvatar: false, avatarPreview: '', loading: true
  },

  current(token = this._profileToken) { return !this._disposed && !!token && token === getToken() && token === this._profileToken },
  onLoad() {
    this._disposed = false; this._profileToken = getToken(); this._dirty = new Set()
    this._bioEditSession = null
    this._avatarChanged = false; this._birthChanged = false
    const token = this._profileToken
    this.setData({ loading: true, today: todayISO() })
    const info = !this._skipCache && getUserInfo(); this._skipCache = false
    if (info) this.fill(info)
    fetchMe().then(me => {
      if (!this.current(token)) return
      saveUserInfo(me); this.fill(me)
    }).catch(err => { if(this.current(token)) wx.showToast({title:err.message || '资料加载失败',icon:'none'}) })
      .finally(()=>{if(this.current(token))this.setData({loading:false})})
  },
  onShow() {
    this._visible = true
    // 跨天后重算上限与年龄，避免停留在页面时仍可选「昨天之前」以外的未来日期
    this.setData({ today: todayISO() })
    if (this._profileToken && this._profileToken !== getToken()) {
      this._uploadRun = (this._uploadRun || 0) + 1; this._skipCache = true
      this._birthChanged = false
      this.setData({form:{},avatarPreview:'',uploadingAvatar:false,saving:false,birthDate:'',birthPrecision:0,ageText:''}); this.onLoad()
    }
    applyDisplayToCurrentPage()
    if(this._phoneBindingVisited&&this.current()){
      this._phoneBindingVisited=false
      const token=this._profileToken
      fetchMe().then(me=>{if(this.current(token)){saveUserInfo(me);this.setData({form:{...this.data.form,phone:me.phone||''}})}}).catch(()=>{})
    }
  },
  onHide(){this._visible=false},
  onUnload(){this._disposed=true;this._visible=false;this._uploadRun=(this._uploadRun||0)+1;if(this._returnTimer)clearTimeout(this._returnTimer)},
  fill(info) {
    this._me = info
    const form={...info}
    for(const key of this._dirty || []) form[key]=this.data.form[key]
    if(this._avatarChanged)form.avatarUrl=this.data.form.avatarUrl
    const next = { form }
    // 生日未被用户改动时才接受服务端/缓存值，避免迟到请求覆盖已选日期
    if (!this._birthChanged) {
      next.birthDate = info.birthDate || ''
      next.birthPrecision = Number(info.birthPrecision) || 0
      next.ageText = this.ageTextOf(info.birthDate, info.birthPrecision, info.age)
    }
    this.setData(next)
  },

  /** 年龄只读：有生日按生日实时算，无生日沿用旧 age（老用户补齐生日后自动切换） */
  ageTextOf(birthDate, precision, fallbackAge) {
    const computed = computeAge(birthDate, precision, this.data.today)
    const age = computed == null ? fallbackAge : computed
    return age == null || age === '' ? '' : String(age)
  },

  onBirthChange(e) {
    if (!this.current() || this.data.saving) return
    const detail = e.detail || {}
    const value = detail.value || ''
    this._birthChanged = true
    this.setData({
      birthDate: value,
      birthPrecision: Number(detail.precision) || 0,
      ageText: this.ageTextOf(value, detail.precision, '')
    })
  },

  onBirthInvalid(e) {
    if (!this.current()) return
    wx.showToast({ title: (e.detail && e.detail.message) || '请输入正确的日期', icon: 'none' })
  },

  onBindPhone(){
    if(!this.current()||this.data.saving||this._openingPhone)return
    this._openingPhone=true;this._phoneBindingVisited=true
    wx.navigateTo({url:'/pages/account-security/account-security?bind=phone',complete:()=>{this._openingPhone=false}})
  },

  /** 独立编辑签名，只回填当前账号的资料草稿，仍由保存资料统一提交。 */
  onEditBio() {
    if (!this.current() || this.data.saving || this.data.loading || this._openingBio) return
    const session = { token: this._profileToken }
    this._bioEditSession = session
    this._openingBio = true
    wx.navigateTo({
      url: '/pages/profile-bio/profile-bio',
      events: {
        bioUpdated: result => {
          if (this._bioEditSession !== session || !this.current(session.token) || this.data.saving) return
          if (!result || typeof result.bio !== 'string' || result.bio.length > 160) return
          this._dirty.add('bio')
          this.setData({ form: { ...this.data.form, bio: result.bio } })
        }
      },
      success: result => {
        if (this._bioEditSession !== session || !this.current(session.token)) return
        result.eventChannel.emit('initBio', { bio: this.data.form.bio || '' })
      },
      fail: () => {
        if (this._bioEditSession === session) this._bioEditSession = null
        if (this.current(session.token)) wx.showToast({ title: '页面打开失败，请重试', icon: 'none' })
      },
      complete: () => { this._openingBio = false }
    })
  },

  onField(e) {
    if(this.data.saving || !this.current())return
    const key = e.currentTarget.dataset.key
    const value = e.detail.value
    this._dirty.add(key)
    const form = { ...this.data.form, [key]: value }
    if (key === 'nickname' && value && !form.avatarUrl) {
      form.avatarText = value.trim().charAt(0)
    }
    this.setData({ form })
  },

  async onChooseAvatar() {
    if(!this.current() || this.data.saving || this.data.uploadingAvatar)return
    const token=this._profileToken,run=this._uploadRun=(this._uploadRun||0)+1
    const current=()=>this.current(token)&&run===this._uploadRun
    this.setData({uploadingAvatar:true})
    try {
      const selected=await new Promise((resolve,reject)=>wx.chooseMedia({count:1,mediaType:['image'],sourceType:['album','camera'],sizeType:['compressed'],success:resolve,fail:reject}))
      const file=(selected.tempFiles||[])[0];if(!file || !current())return
      if(file.size>MAX_IMAGE_BYTES)throw new Error('头像不能超过5MB，请压缩后重试')
      this.setData({avatarPreview:file.tempFilePath})
      const media=await uploadMediaFile(BIZ_TYPE.AVATAR,file.tempFilePath,{maxBytes:MAX_IMAGE_BYTES,label:'头像',isCurrent:current})
      if(!current())return
      if(!media || !/^(?:https?:\/\/|\/api\/v1\/media-files\/avatars\/[1-9]\d{0,18}$)/.test(media.fileUrl || ''))throw new Error('头像上传未完成，请重新选择')
      this._avatarChanged=true
      this.setData({form:{...this.data.form,avatarUrl:media.fileUrl},avatarPreview:''})
    }catch(error){if(current()&&!/cancel/i.test(error.errMsg||''))wx.showToast({title:error.message||'头像上传失败，请重试',icon:'none'})}
    finally{if(current())this.setData({uploadingAvatar:false,avatarPreview:''})}
  },

  onClearAvatar() {
    if(!this.current() || this.data.saving || this.data.uploadingAvatar)return
    this._avatarChanged = true
    // 空串表示清空后端 avatar_url；省略字段则保持不变
    const form = { ...this.data.form, avatarUrl: '' }
    form.avatarText = (form.nickname || '用').trim().charAt(0)
    this.setData({ form })
  },

  onSave() {
    if (!this.current() || this.data.saving || this.data.uploadingAvatar || this.data.loading) return
    const token=this._profileToken
    const form = this.data.form
    if (!(form.nickname || '').trim()) {
      wx.showToast({ title: '请填写昵称', icon: 'none' })
      return
    }

    // 保存前整体再校验，非法/未来日期直接拦截，不发请求
    const birthCheck = validateBirthInput(this.data.birthDate, this.data.today)
    if (!birthCheck.ok) {
      wx.showToast({ title: birthCheck.message, icon: 'none' })
      return
    }

    this.setData({ saving: true })
    const avatarText = (form.nickname || '用').trim().charAt(0)
    const tasks = [
      updateProfile({
        nickname: form.nickname.trim(),
        bio: (form.bio || '').trim(),
        ...(this._avatarChanged ? {avatarUrl:form.avatarUrl} : {}),
        avatarText
      })
    ]
    // 只有生日变更才提交；PATCH 只改生日，不会触碰健康档案其他字段
    if (this._birthChanged) tasks.push(patchHealthProfile({ birthDate: birthCheck.value }))

    return Promise.all(tasks)
      .then(() => this.current(token) ? fetchMe() : null)
      .then((me) => {
        if(!me || !this.current(token))return
        saveUserInfo(me)
        this.setData({ saving: false })
        wx.showToast({ title: '已保存', icon: 'none' })
        this._returnTimer=setTimeout(() => {if(this.current(token)&&this._visible)wx.navigateBack()}, 600)
      })
      .catch((err) => {
        if(!this.current(token))return
        this.setData({ saving: false })
        wx.showToast({ title: err.message || '保存失败', icon: 'none' })
      })
  }
})

const { fetchMe, updateProfile, saveHealthProfile } = require('../../services/api')
const { getUserInfo, saveUserInfo } = require('../../utils/storage')
const { applyDisplayToCurrentPage } = require('../../utils/display')
const { getToken } = require('../../utils/request')
const { DIABETES_TYPE_TEXT, GENDER_TEXT, BLOOD_TYPE_TEXT, diabetesCode } = require('../../utils/mappers')
const { parseMedication, medicationGroups, medicationText, NAMES } = require('../../utils/profile-medications')
const { computeAge, validateBirthInput, todayISO } = require('../../utils/birth-date')

// GENDER_TEXT / DIABETES_TYPE_TEXT 的下标即枚举码：1=男，3=妊娠糖尿病
const GENDER_MALE = 1
const DIABETES_GESTATIONAL = 3
const GESTATIONAL_BLOCKED_MSG = '性别为男时不可选择妊娠糖尿病'

// 将 2022.06 / 2022/06 / 2022年6月 / 202206 / 2022-6 统一归一化为 YYYY-MM
function normalizeYearMonth(raw) {
  if (raw == null) return null
  const text = String(raw).trim()
  if (!text) return null
  const digits = text.replace(/\D/g, '')
  if (digits.length === 6) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}`
  if (digits.length === 5) return `${digits.slice(0, 4)}-0${digits.slice(4, 5)}`
  const matched = text.match(/^(\d{4})\D+(\d{1,2})/)
  if (matched) return `${matched[1]}-${matched[2].padStart(2, '0')}`
  return text
}

// 身高取整（cm）；空值返回 null
function toIntOrNull(raw) {
  if (raw === '' || raw == null) return null
  const n = parseInt(raw, 10)
  return isNaN(n) ? null : n
}

// 体重保留一位小数（kg）；空值返回 null
function toOneDecimalOrNull(raw) {
  if (raw === '' || raw == null) return null
  const n = Number(raw)
  return isNaN(n) ? null : Math.round(n * 10) / 10
}

/**
 * 健康档案编辑页：出生年月、年龄、性别、血型、居住地、职业、身高体重、
 * 糖尿病类型、确诊时间、用药、运动习惯。
 * 数据归属：性别属 profile 域走 PATCH /users/me/profile；其余走 PUT /users/me/health-profile。
 * 表单不维护年龄，年龄只按出生年月实时计算展示。
 */
Page({
  data: {
    displayStyle: '',
    form: {},
    today: '',
    birthDate: '',
    birthPrecision: 0,
    ageText: '',
    genderOptions: GENDER_TEXT,
    genderIndex: 0,
    bloodTypeOptions: BLOOD_TYPE_TEXT,
    bloodTypeIndex: 0,
    diabetesOptions: DIABETES_TYPE_TEXT,
    diabetesIndex: 0,
    maxDiagnosisMonth:'',diagnosisPickerValue:'',medicationGroups:medicationGroups(),
    selectedMedications:[],otherMedication:'',otherMedicationEnabled:false,
    otherInsulin:'',otherInsulinEnabled:false,
    saving: false, loading: true
  },

  current(token = this._profileToken) { return !this._disposed && !!token && token === getToken() && token === this._profileToken },
  onLoad() {
    this._disposed = false; this._profileToken = getToken(); this._dirty = new Set()
    this._birthChanged = false; this._genderChanged = false
    this._bloodTypeChanged = false; this._diabetesChanged = false
    const token = this._profileToken
    const now = new Date(), month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    this.setData({ today: todayISO(), maxDiagnosisMonth: month, loading: true })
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
    // 跨天重算上限与年龄
    this.setData({ today: todayISO() })
    if (this._profileToken && this._profileToken !== getToken()) {
      this._skipCache = true
      this._birthChanged = false; this._genderChanged = false
      this._bloodTypeChanged = false; this._diabetesChanged = false
      this.setData({form:{},saving:false,birthDate:'',birthPrecision:0,ageText:'',
        selectedMedications:[],otherMedication:'',otherMedicationEnabled:false,
        otherInsulin:'',otherInsulinEnabled:false,medicationGroups:medicationGroups()})
      this.onLoad()
    }
    applyDisplayToCurrentPage()
  },
  onHide(){this._visible=false},
  onUnload(){this._disposed=true;this._visible=false;if(this._returnTimer)clearTimeout(this._returnTimer)},

  fill(info) {
    this._me = info
    const form = {
      height: info.height,
      weight: info.weight,
      residence: info.residence || '',
      occupation: info.occupation || '',
      confirmDate: info.confirmDate || '',
      medication: info.medication || '',
      exercise: info.exercise == null ? '' : info.exercise,
      // 页面未暴露的目标值原样带回，避免全量 PUT 的 null=清空把它们抹掉
      targetFasting: info.targetFasting,
      targetPostprandial: info.targetPostprandial
    }
    for (const key of this._dirty || []) form[key] = this.data.form[key]
    const next = {
      form,
      genderIndex: this._genderChanged ? this.data.genderIndex : Math.max(0, Number(info.gender) || 0),
      bloodTypeIndex: this._bloodTypeChanged ? this.data.bloodTypeIndex : Math.max(0, Number(info.bloodType) || 0),
      diabetesIndex: this._diabetesChanged ? this.data.diabetesIndex : Math.max(0, diabetesCode(info.diabetesType)),
      diagnosisPickerValue: form.confirmDate || this.data.maxDiagnosisMonth
    }
    if (!this._birthChanged) {
      next.birthDate = info.birthDate || ''
      next.birthPrecision = Number(info.birthPrecision) || 0
      next.ageText = this.ageTextOf(info.birthDate, info.birthPrecision, info.age)
    }
    this.setData(next)
    if (!this._dirty.has('medication')) {
      const medication = parseMedication(form.medication)
      this.setData({selectedMedications:medication.selected,otherMedication:medication.other,otherMedicationEnabled:!!medication.other,
        otherInsulin:medication.otherInsulin,otherInsulinEnabled:!!medication.otherInsulin,
        medicationGroups:medicationGroups(medication.selected)})
    }
  },

  /** 年龄只读：有生日按生日实时算，无生日沿用旧 age */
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

  onGenderChange(e) {
    if (!this.current() || this.data.saving) return
    const genderIndex = Number(e.detail.value)
    this._genderChanged = true
    // 切到男性时，妊娠糖尿病已不再适用，同步清空并提示
    if (genderIndex === GENDER_MALE && this.data.diabetesIndex === DIABETES_GESTATIONAL) {
      this._diabetesChanged = true
      this.setData({ genderIndex, diabetesIndex: 0 })
      wx.showToast({ title: `${GESTATIONAL_BLOCKED_MSG}，已清空该选项`, icon: 'none' })
      return
    }
    this.setData({ genderIndex })
  },
  onBloodTypeChange(e) {
    if (!this.current() || this.data.saving) return
    this._bloodTypeChanged = true
    this.setData({ bloodTypeIndex: Number(e.detail.value) })
  },
  onDiabetesChange(e) {
    if (!this.current() || this.data.saving) return
    const diabetesIndex = Number(e.detail.value)
    if (diabetesIndex === DIABETES_GESTATIONAL && this.data.genderIndex === GENDER_MALE) {
      wx.showToast({ title: GESTATIONAL_BLOCKED_MSG, icon: 'none' })
      return
    }
    this._diabetesChanged = true
    this.setData({ diabetesIndex })
  },
  onDiagnosisChange(e){
    if(!this.current()||this.data.saving)return
    const value=String(e.detail.value||'')
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)||value<'1900-01'||value>this.data.maxDiagnosisMonth)return
    this._dirty.add('confirmDate');this.setData({form:{...this.data.form,confirmDate:value},diagnosisPickerValue:value})
  },
  onClearDiagnosis(){
    if(!this.current()||this.data.saving)return
    this._dirty.add('confirmDate');this.setData({form:{...this.data.form,confirmDate:''},diagnosisPickerValue:this.data.maxDiagnosisMonth})
  },
  onMedicationTap(e){
    if(!this.current()||this.data.saving)return
    const name=e.currentTarget.dataset.name
    if(!NAMES.includes(name))return
    const selected=this.data.selectedMedications.includes(name)?this.data.selectedMedications.filter(value=>value!==name):this.data.selectedMedications.concat(name)
    this.updateMedication(selected,this.data.otherMedication,this.data.otherMedicationEnabled)
  },
  onOtherMedication(){
    if(!this.current()||this.data.saving)return
    this.updateMedication(this.data.selectedMedications,this.data.otherMedication,!this.data.otherMedicationEnabled)
  },
  onOtherMedicationInput(e){if(this.current()&&!this.data.saving)this.updateMedication(this.data.selectedMedications,e.detail.value,true)},
  onOtherInsulin() {
    if (!this.current() || this.data.saving) return
    this.updateMedication(this.data.selectedMedications, this.data.otherMedication, this.data.otherMedicationEnabled,
      this.data.otherInsulin, !this.data.otherInsulinEnabled)
  },
  onOtherInsulinInput(e) {
    if (!this.current() || this.data.saving) return
    this.updateMedication(this.data.selectedMedications, this.data.otherMedication, this.data.otherMedicationEnabled,
      e.detail.value, true)
  },
  updateMedication(selected,other,enabled,insulin=this.data.otherInsulin,insulinEnabled=this.data.otherInsulinEnabled){
    const value=medicationText(selected,enabled?other:'',insulinEnabled?insulin:'')
    if(value.length>256){wx.showToast({title:'用药信息不能超过256字',icon:'none'});return}
    this._dirty.add('medication')
    this.setData({selectedMedications:selected,otherMedication:other,otherMedicationEnabled:enabled,
      otherInsulin:insulin,otherInsulinEnabled:insulinEnabled,
      medicationGroups:medicationGroups(selected),form:{...this.data.form,medication:value}})
  },

  onField(e) {
    if(this.data.saving || !this.current())return
    const key = e.currentTarget.dataset.key
    this._dirty.add(key)
    this.setData({ form: { ...this.data.form, [key]: e.detail.value } })
  },

  onSave() {
    if (!this.current() || this.data.saving || this.data.loading) return
    const token = this._profileToken
    const form = this.data.form

    // 兜底：历史数据可能已存在「男性 + 妊娠糖尿病」的组合，保存前拦截
    if (this.data.genderIndex === GENDER_MALE && this.data.diabetesIndex === DIABETES_GESTATIONAL) {
      wx.showToast({ title: `${GESTATIONAL_BLOCKED_MSG}，请修改糖尿病类型`, icon: 'none' })
      return
    }

    const birthCheck = validateBirthInput(this.data.birthDate, this.data.today)
    if (!birthCheck.ok) {
      wx.showToast({ title: birthCheck.message, icon: 'none' })
      return
    }

    const height = toIntOrNull(form.height)
    if (height != null && (height < 50 || height > 250)) {
      wx.showToast({ title: '身高需在 50~250 cm 之间', icon: 'none' })
      return
    }

    const weight = toOneDecimalOrNull(form.weight)
    if (weight != null && (weight < 20 || weight > 300)) {
      wx.showToast({ title: '体重需在 20~300 kg 之间', icon: 'none' })
      return
    }

    if (this.data.otherInsulinEnabled && !this.data.otherInsulin.trim()) {
      wx.showToast({ title: '请填写其他胰岛素名称，或取消选择', icon: 'none' })
      return
    }

    this.setData({ saving: true })
    const confirmDate = normalizeYearMonth(form.confirmDate)
    // 回填归一化后的确诊时间，避免用户看到原始写法产生困惑
    if (confirmDate !== (form.confirmDate || null)) {
      this.setData({ form: { ...form, confirmDate: confirmDate || '' } })
    }

    const payload = {
      diabetesType: this.data.diabetesIndex,
      diagnosedYm: confirmDate || '',
      medication: form.medication || '',
      exerciseHabit: form.exercise || '',
      height,
      weight,
      // 新字段显式提交「有值」或「清空值」，null 会被服务端当作"不修改"
      bloodType: this.data.bloodTypeIndex,
      residence: (form.residence || '').trim(),
      occupation: (form.occupation || '').trim(),
      // 页面未暴露的目标值原样带回，避免全量 PUT 的 null=清空把它们抹掉
      targetFasting: form.targetFasting == null ? null : form.targetFasting,
      targetPostprandial: form.targetPostprandial == null ? null : form.targetPostprandial
    }
    // 生日：已有生日或用户显式清空时才提交；「本来就没有生日」时省略，
    // 否则空串会被服务端当作显式清空，连带把老账号仅有 age 一并抹掉。
    if (this._birthChanged || birthCheck.value) payload.birthDate = birthCheck.value
    // 老账号只有 age 没有生日：带回原值，服务端按兼容分支写入
    const cachedAge = this._me ? this._me.age : ''
    const legacyAge = cachedAge === '' || cachedAge == null ? NaN : Number(cachedAge)
    if (!this._birthChanged && !birthCheck.value && Number.isFinite(legacyAge)) payload.age = legacyAge

    return Promise.all([
      saveHealthProfile(payload),
      updateProfile({ gender: this.data.genderIndex })
    ])
      .then(() => this.current(token) ? fetchMe() : null)
      .then((me) => {
        if (!me || !this.current(token)) return
        saveUserInfo(me)
        this.setData({ saving: false })
        wx.showToast({ title: '已保存', icon: 'none' })
        this._returnTimer = setTimeout(() => { if (this.current(token) && this._visible) wx.navigateBack() }, 600)
      })
      .catch((err) => {
        if (!this.current(token)) return
        this.setData({ saving: false })
        wx.showToast({ title: (err && err.message) || '部分资料未保存，请重试', icon: 'none' })
      })
  }
})

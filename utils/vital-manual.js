/** 记录页手填体征：表单校验与请求体组装（睡眠总时长用小时，提交转分钟）。 */

const METRIC_OPTIONS = [
  { value: 'BP', label: '血压', unit: 'mmHg' },
  { value: 'HR', label: '心率', unit: 'bpm' },
  { value: 'SPO2', label: '血氧', unit: '%' },
  { value: 'WEIGHT', label: '体重', unit: 'kg' },
  { value: 'SLEEP', label: '睡眠', unit: 'h' }
]

function pad2(n) {
  return String(n).padStart(2, '0')
}

function nowLocalParts(date) {
  const d = date instanceof Date ? date : new Date()
  return {
    date: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
    time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  }
}

function toRecordedAt(dateStr, timeStr) {
  const date = String(dateStr || '').trim()
  const time = String(timeStr || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  if (!/^\d{2}:\d{2}$/.test(time)) return null
  return `${date}T${time}:00`
}

function parseNumber(raw) {
  if (raw == null || raw === '') return null
  const n = Number(String(raw).trim().replace(/,/g, ''))
  return Number.isFinite(n) ? n : NaN
}

function parseOptionalInt(raw) {
  if (raw == null || String(raw).trim() === '') return null
  const n = parseNumber(raw)
  if (!Number.isFinite(n) || Math.floor(n) !== n) return NaN
  return n
}

/** 小时 → 分钟（四舍五入）；无效返回 NaN。 */
function sleepHoursToMinutes(hoursRaw) {
  const hours = parseNumber(hoursRaw)
  if (!Number.isFinite(hours)) return NaN
  return Math.round(hours * 60)
}

/**
 * @param {{metricType:string,date:string,time:string,systolic?:*,diastolic?:*,hrBpm?:*,spo2Pct?:*,weightKg?:*,bmi?:*,bodyFatPct?:*,sleepHours?:*,sleepDeepMin?:*,sleepRemMin?:*,sleepLightMin?:*,sleepAwakeMin?:*,clientRequestId?:string}} form
 * @returns {{ok:true,body:object}|{ok:false,message:string}}
 */
function buildCreateVitalBody(form) {
  const metricType = String((form && form.metricType) || '').toUpperCase()
  const recordedAt = toRecordedAt(form && form.date, form && form.time)
  if (!recordedAt) {
    return { ok: false, message: '请选择测量日期和时间' }
  }
  const clientRequestId = form && form.clientRequestId
    ? String(form.clientRequestId).trim()
    : undefined
  const base = { metricType, recordedAt }
  if (clientRequestId) base.clientRequestId = clientRequestId

  if (metricType === 'BP') {
    const systolic = parseNumber(form.systolic)
    const diastolic = parseNumber(form.diastolic)
    if (!Number.isFinite(systolic) || !Number.isFinite(diastolic)) {
      return { ok: false, message: '请填写收缩压和舒张压' }
    }
    if (systolic < 60 || systolic > 250 || diastolic < 30 || diastolic > 150) {
      return { ok: false, message: '血压数值超出合理范围' }
    }
    if (systolic <= diastolic) {
      return { ok: false, message: '收缩压须大于舒张压' }
    }
    return { ok: true, body: { ...base, systolic, diastolic } }
  }

  if (metricType === 'HR') {
    const hrBpm = parseNumber(form.hrBpm)
    if (!Number.isFinite(hrBpm)) return { ok: false, message: '请填写心率' }
    if (hrBpm < 30 || hrBpm > 220) return { ok: false, message: '心率超出合理范围' }
    return { ok: true, body: { ...base, hrBpm } }
  }

  if (metricType === 'SPO2') {
    const spo2Pct = parseNumber(form.spo2Pct)
    if (!Number.isFinite(spo2Pct)) return { ok: false, message: '请填写血氧' }
    if (spo2Pct < 70 || spo2Pct > 100) return { ok: false, message: '血氧超出合理范围' }
    return { ok: true, body: { ...base, spo2Pct } }
  }

  if (metricType === 'WEIGHT') {
    const weightKg = parseNumber(form.weightKg)
    if (!Number.isFinite(weightKg)) return { ok: false, message: '请填写体重' }
    if (weightKg < 20 || weightKg > 300) return { ok: false, message: '体重超出合理范围' }
    const body = { ...base, weightKg }
    if (form.bmi != null && String(form.bmi).trim() !== '') {
      const bmi = parseNumber(form.bmi)
      if (!Number.isFinite(bmi) || bmi < 10 || bmi > 60) {
        return { ok: false, message: 'BMI 超出合理范围' }
      }
      body.bmi = bmi
    }
    if (form.bodyFatPct != null && String(form.bodyFatPct).trim() !== '') {
      const bodyFatPct = parseNumber(form.bodyFatPct)
      if (!Number.isFinite(bodyFatPct) || bodyFatPct < 1 || bodyFatPct > 70) {
        return { ok: false, message: '体脂率超出合理范围' }
      }
      body.bodyFatPct = bodyFatPct
    }
    return { ok: true, body }
  }

  if (metricType === 'SLEEP') {
    const sleepTotalMin = sleepHoursToMinutes(form.sleepHours)
    if (!Number.isFinite(sleepTotalMin)) {
      return { ok: false, message: '请填写睡眠总时长（小时）' }
    }
    if (sleepTotalMin < 30 || sleepTotalMin > 1440) {
      return { ok: false, message: '睡眠总时长超出合理范围' }
    }
    const body = { ...base, sleepTotalMin }
    const optionals = [
      ['sleepDeepMin', '深睡'],
      ['sleepRemMin', 'REM'],
      ['sleepLightMin', '浅睡'],
      ['sleepAwakeMin', '清醒']
    ]
    for (const [key, label] of optionals) {
      const value = parseOptionalInt(form[key])
      if (value === null) continue
      if (!Number.isFinite(value) || value < 0 || value > 1440) {
        return { ok: false, message: label + '分钟超出合理范围' }
      }
      body[key] = value
    }
    return { ok: true, body }
  }

  return { ok: false, message: '请选择要录入的指标' }
}

function newClientRequestId() {
  return `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

module.exports = {
  METRIC_OPTIONS,
  nowLocalParts,
  toRecordedAt,
  sleepHoursToMinutes,
  buildCreateVitalBody,
  newClientRequestId
}

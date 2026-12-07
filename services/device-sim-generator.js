/**
 * 按厂商适配器格式随机生成血糖 + 多体征 payload（演示用，非真设备）。
 * 时间：以「现在」为截止，只生成已经过的时段/时刻，避免出现未来点。
 */

const MOCK_NODES = [
  'before_breakfast',
  'after_breakfast',
  'before_lunch',
  'after_lunch',
  'before_dinner',
  'after_dinner'
]

/** 九时段默认本地时刻（Asia/Shanghai 演示口径） */
const NODE_LOCAL_TIME = {
  before_breakfast: [7, 30],
  after_breakfast: [9, 0],
  before_lunch: [11, 30],
  after_lunch: [13, 30],
  before_dinner: [17, 30],
  after_dinner: [19, 30],
  before_sleep: [22, 0],
  midnight: [0, 30],
  dawn: [3, 0]
}

const HC_MEALS = ['BEFORE_BREAKFAST', 'AFTER_BREAKFAST', 'BEFORE_LUNCH', 'AFTER_LUNCH', 'BEFORE_DINNER', 'AFTER_DINNER']

/** Health Connect / 华为 measure_time 与节点对应 */
const HC_MEAL_TO_NODE = {
  BEFORE_BREAKFAST: 'before_breakfast',
  AFTER_BREAKFAST: 'after_breakfast',
  BEFORE_LUNCH: 'before_lunch',
  AFTER_LUNCH: 'after_lunch',
  BEFORE_DINNER: 'before_dinner',
  AFTER_DINNER: 'after_dinner'
}

const HUAWEI_MEASURE_TO_NODE = {
  1: 'before_breakfast',
  2: 'after_breakfast',
  3: 'before_lunch',
  4: 'after_lunch',
  5: 'before_dinner',
  6: 'after_dinner'
}

const PROVIDER_LABELS = {
  MOCK: '模拟血糖仪',
  HUAWEI: '模拟华为设备',
  HEALTH_CONNECT: '模拟 Health Connect',
  APPLE_HEALTH: '模拟苹果健康',
  NIGHTSCOUT: '模拟 Nightscout'
}

/** 绑定模拟设备时的默认设备类型（便于统计页按类型筛选） */
const PROVIDER_DEVICE_CATEGORY = {
  MOCK: 'BGM',
  HUAWEI: 'WATCH',
  HEALTH_CONNECT: 'OTHER',
  APPLE_HEALTH: 'OTHER',
  NIGHTSCOUT: 'CGM'
}

function randInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1))
}

function randFloat(min, max, digits) {
  const n = min + Math.random() * (max - min)
  const f = 10 ** (digits || 1)
  return Math.round(n * f) / f
}

function pick(arr) {
  return arr[randInt(0, arr.length - 1)]
}

function shuffle(arr) {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(0, i)
    const t = a[i]
    a[i] = a[j]
    a[j] = t
  }
  return a
}

function pad(n) {
  return String(n).padStart(2, '0')
}

function todayYmd(now) {
  const d = now || new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function startOfLocalDay(now) {
  const d = now || new Date()
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0)
}

/** 本地日历日 + 时分 → LocalDateTime 字符串（无时区，供 MOCK / vitals recordedAt） */
function localDateTimeAt(ymd, hour, minute, second) {
  return `${ymd}T${pad(hour)}:${pad(minute)}:${pad(second == null ? 0 : second)}`
}

function formatLocalDateTime(date) {
  return localDateTimeAt(
    todayYmd(date),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds()
  )
}

function slotDateOnDay(now, hour, minute, second) {
  const d = now || new Date()
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute, second == null ? 0 : second, 0)
}

/**
 * 将目标时刻钳到「现在之前」：若默认时段还没到，则落在 now 往前几十秒内。
 */
function pastLocalDateTime(ymd, hour, minute, now) {
  const current = now || new Date()
  const slot = slotDateOnDay(current, hour, minute, randInt(0, 50))
  if (slot.getTime() <= current.getTime()) {
    return localDateTimeAt(ymd, hour, minute, slot.getSeconds())
  }
  const past = new Date(current.getTime() - randInt(30, 180) * 1000)
  return formatLocalDateTime(past)
}

function recordedAtForNode(nodeCode, ymd, now) {
  const current = now || new Date()
  const day = ymd || todayYmd(current)
  const hm = NODE_LOCAL_TIME[nodeCode] || [12, 0]
  return pastLocalDateTime(day, hm[0], hm[1], current)
}

/** 今天已经到点的实测节点（按默认时刻 ≤ now） */
function elapsedGlucoseNodes(now) {
  const current = now || new Date()
  const reached = MOCK_NODES.filter((nodeCode) => {
    const hm = NODE_LOCAL_TIME[nodeCode] || [12, 0]
    return slotDateOnDay(current, hm[0], hm[1], 0).getTime() <= current.getTime()
  })
  if (reached.length) return reached
  // 一天中过早：仍给一条「刚刚测得」的早餐前，时刻用 now
  return ['before_breakfast']
}

/** 今天已流逝小时数（至少留一点余量） */
function hoursElapsedToday(now) {
  const current = now || new Date()
  const elapsed = (current.getTime() - startOfLocalDay(current).getTime()) / 3600000
  return Math.max(0.2, elapsed)
}

/** OffsetDateTime-ish for adapters that use OffsetDateTime.parse */
function offsetDateTimeFromMs(ms) {
  const d = new Date(ms)
  const local = new Date(d.getTime() + 8 * 3600 * 1000)
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}+08:00`
}

function hoursAgoOffset(hours, now) {
  const current = now || new Date()
  const capped = Math.min(Math.max(0.05, hours), hoursElapsedToday(current) - 0.02)
  return offsetDateTimeFromMs(current.getTime() - capped * 3600 * 1000)
}

function hoursAgoMs(hours, now) {
  const current = now || new Date()
  const capped = Math.min(Math.max(0.05, hours), hoursElapsedToday(current) - 0.02)
  return current.getTime() - capped * 3600 * 1000
}

/**
 * 当日多体征样本（与后端 HuaweiVitalAdapter / DeviceSyncFacade 的 vitals 数组格式一致）。
 * 时刻均不超过现在。
 * @param {string} [ymd]
 * @param {Date} [now]
 */
function buildVitalsRandom(ymd, now) {
  const current = now || new Date()
  const day = ymd || todayYmd(current)
  const stamp = Date.now()
  const sleepTotal = randInt(360, 480)
  const sleepDeep = randInt(60, 120)
  const sleepRem = randInt(60, 100)
  const sleepLight = Math.max(30, sleepTotal - sleepDeep - sleepRem - randInt(20, 50))
  const sleepAwake = Math.max(10, sleepTotal - sleepDeep - sleepRem - sleepLight)
  const weightKg = randFloat(55, 85, 1)
  return [
    {
      metricType: 'BP',
      recordedAt: pastLocalDateTime(day, 8, randInt(0, 20), current),
      externalId: `sim-vital-bp-${day}-${stamp}`,
      systolic: randInt(110, 138),
      diastolic: randInt(70, 88)
    },
    {
      metricType: 'HR',
      recordedAt: pastLocalDateTime(day, 8, randInt(25, 40), current),
      externalId: `sim-vital-hr-${day}-${stamp}`,
      hrBpm: randInt(58, 92)
    },
    {
      metricType: 'SPO2',
      recordedAt: pastLocalDateTime(day, 8, randInt(45, 55), current),
      externalId: `sim-vital-spo2-${day}-${stamp}`,
      spo2Pct: randInt(95, 99)
    },
    {
      metricType: 'WEIGHT',
      recordedAt: pastLocalDateTime(day, 7, randInt(0, 15), current),
      externalId: `sim-vital-wt-${day}-${stamp}`,
      weightKg,
      bmi: randFloat(20, 28, 1),
      bodyFatPct: randFloat(18, 32, 1)
    },
    {
      metricType: 'SLEEP',
      recordedAt: pastLocalDateTime(day, 6, randInt(30, 50), current),
      externalId: `sim-vital-sleep-${day}-${stamp}`,
      sleepTotalMin: sleepTotal,
      sleepDeepMin: sleepDeep,
      sleepRemMin: sleepRem,
      sleepLightMin: sleepLight,
      sleepAwakeMin: sleepAwake
    }
  ]
}

function buildMockRandom(now) {
  const current = now || new Date()
  const eligible = elapsedGlucoseNodes(current)
  const count = Math.min(eligible.length, randInt(1, Math.min(4, eligible.length)))
  const nodes = shuffle(eligible).slice(0, count).sort((a, b) => {
    const ha = NODE_LOCAL_TIME[a] || [12, 0]
    const hb = NODE_LOCAL_TIME[b] || [12, 0]
    return ha[0] * 60 + ha[1] - (hb[0] * 60 + hb[1])
  })
  const recordDate = todayYmd(current)
  return {
    readings: nodes.map((nodeCode, i) => ({
      recordDate,
      nodeCode,
      value: randFloat(3.5, 12.0, 1),
      unit: 'MMOL_L',
      recordedAt: recordedAtForNode(nodeCode, recordDate, current),
      externalRecordId: `sim-mock-${recordDate}-${nodeCode}-${i}-${randInt(1000, 9999)}`
    })),
    vitals: buildVitalsRandom(recordDate, current)
  }
}

function buildHuaweiRandom(now) {
  const current = now || new Date()
  const eligibleMeasures = Object.keys(HUAWEI_MEASURE_TO_NODE)
    .map(Number)
    .filter((measureTime) => {
      const nodeCode = HUAWEI_MEASURE_TO_NODE[measureTime]
      return elapsedGlucoseNodes(current).includes(nodeCode)
    })
  const pool = eligibleMeasures.length ? eligibleMeasures : [1]
  const count = Math.min(pool.length, randInt(1, Math.min(3, pool.length)))
  const times = shuffle(pool).slice(0, count).sort((a, b) => a - b)
  const day = todayYmd(current)
  return {
    samplePoints: times.map((measureTime, i) => {
      const nodeCode = HUAWEI_MEASURE_TO_NODE[measureTime] || 'before_breakfast'
      const hm = NODE_LOCAL_TIME[nodeCode] || [8, 0]
      const slot = slotDateOnDay(current, hm[0], hm[1], randInt(0, 40))
      const startTime = Math.min(slot.getTime(), current.getTime() - 1000 * (i + 1))
      return {
        startTime,
        originalDataCollectorId: `sim-hw-${randInt(10000, 99999)}`,
        value: [
          { fieldName: 'level', floatValue: randFloat(3.5, 12.0, 1) },
          { fieldName: 'measure_time', integerValue: measureTime }
        ]
      }
    }),
    vitals: buildVitalsRandom(day, current)
  }
}

function buildNightscoutRandom(now) {
  const current = now || new Date()
  const spanHours = Math.min(6, hoursElapsedToday(current))
  const count = Math.min(4, Math.max(1, Math.ceil(spanHours)))
  const list = []
  for (let i = 0; i < count; i++) {
    const ago = (spanHours * (i + 1)) / (count + 1)
    const date = hoursAgoMs(ago, current)
    list.push({
      type: 'sgv',
      sgv: randInt(70, 200),
      date,
      dateString: new Date(date).toISOString(),
      _id: `sim-ns-${date}-${randInt(100, 999)}`
    })
  }
  return {
    entries: list,
    vitals: buildVitalsRandom(todayYmd(current), current)
  }
}

function buildHealthConnectRandom(now) {
  const current = now || new Date()
  const eligible = HC_MEALS.filter((mealType) => {
    const nodeCode = HC_MEAL_TO_NODE[mealType]
    return elapsedGlucoseNodes(current).includes(nodeCode)
  })
  const pool = eligible.length ? eligible : ['BEFORE_BREAKFAST']
  const count = Math.min(pool.length, randInt(1, Math.min(3, pool.length)))
  const meals = shuffle(pool).slice(0, count)
  return {
    records: meals.map((mealType, i) => {
      const nodeCode = HC_MEAL_TO_NODE[mealType] || 'before_breakfast'
      const hm = NODE_LOCAL_TIME[nodeCode] || [8, 0]
      const slot = slotDateOnDay(current, hm[0], hm[1], 0)
      const agoHours = Math.max(0.05, (current.getTime() - Math.min(slot.getTime(), current.getTime())) / 3600000)
      return {
        id: `sim-hc-${Date.now()}-${i}`,
        level: { millimolesPerLiter: randFloat(3.5, 12.0, 1) },
        time: hoursAgoOffset(agoHours + i * 0.01, current),
        mealType
      }
    }),
    vitals: buildVitalsRandom(todayYmd(current), current)
  }
}

function buildAppleHealthRandom(now) {
  const current = now || new Date()
  const eligible = Object.keys(HUAWEI_MEASURE_TO_NODE)
    .map(Number)
    .filter((mealTime) => elapsedGlucoseNodes(current).includes(HUAWEI_MEASURE_TO_NODE[mealTime]))
  const pool = eligible.length ? eligible : [1]
  const count = Math.min(pool.length, randInt(1, Math.min(3, pool.length)))
  const mealCodes = shuffle(pool).slice(0, count).sort((a, b) => a - b)
  return {
    samples: mealCodes.map((mealTime, i) => {
      const nodeCode = HUAWEI_MEASURE_TO_NODE[mealTime] || 'before_breakfast'
      const hm = NODE_LOCAL_TIME[nodeCode] || [8, 0]
      const slot = slotDateOnDay(current, hm[0], hm[1], 0)
      const agoHours = Math.max(0.05, (current.getTime() - Math.min(slot.getTime(), current.getTime())) / 3600000)
      return {
        uuid: `sim-apple-${Date.now()}-${i}-${randInt(100, 999)}`,
        quantity: randFloat(3.5, 12.0, 1),
        unit: 'mmol/L',
        startDate: hoursAgoOffset(agoHours + i * 0.01, current),
        metadata: {
          HKMetadataKeyBloodGlucoseMealTime: mealTime
        }
      }
    }),
    vitals: buildVitalsRandom(todayYmd(current), current)
  }
}

/**
 * @param {string} provider
 * @returns {object|array}
 */
function buildRandomPayload(provider) {
  const code = String(provider || '').toUpperCase()
  const now = new Date()
  switch (code) {
    case 'MOCK':
      return buildMockRandom(now)
    case 'HUAWEI':
      return buildHuaweiRandom(now)
    case 'NIGHTSCOUT':
      return buildNightscoutRandom(now)
    case 'HEALTH_CONNECT':
      return buildHealthConnectRandom(now)
    case 'APPLE_HEALTH':
      return buildAppleHealthRandom(now)
    default:
      throw new Error('不支持的厂商: ' + provider)
  }
}

function providerLabel(provider) {
  const code = String(provider || '').toUpperCase()
  return PROVIDER_LABELS[code] || `模拟${code}`
}

function providerDeviceCategory(provider) {
  const code = String(provider || '').toUpperCase()
  return PROVIDER_DEVICE_CATEGORY[code] || 'OTHER'
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 同厂商模拟设备名称：模拟血糖仪1、模拟血糖仪2…
 * 已有无序号名（如「模拟血糖仪」）视为占用 1。
 * @param {string} provider
 * @param {Array<{provider?: string, deviceName?: string, deviceSn?: string}>} [devices]
 */
function nextSimDeviceName(provider, devices) {
  const code = String(provider || '').toUpperCase()
  const base = providerLabel(code)
  const namePattern = new RegExp(`^${escapeRegExp(base)}(\\d+)$`)
  let max = 0
  ;(Array.isArray(devices) ? devices : []).forEach((device) => {
    if (!device) return
    const sameProvider = String(device.provider || '').toUpperCase() === code
    const name = String(device.deviceName || '').trim()
    const sn = String(device.deviceSn || '')
    const looksSim = sn.indexOf('SIM-') === 0 || name.indexOf(base) === 0
    if (!sameProvider || !looksSim) return
    if (name === base) {
      max = Math.max(max, 1)
      return
    }
    const matched = name.match(namePattern)
    if (matched) max = Math.max(max, Number(matched[1]) || 0)
  })
  return `${base}${max + 1}`
}

/** @returns {string} */
function generateSimDeviceSn(provider) {
  const code = String(provider || 'MOCK').toUpperCase().replace(/[^A-Z0-9]/g, '')
  const tail = String(Date.now()).slice(-6)
  const rand = String(randInt(1000, 9999))
  return `SIM-${code}-${tail}-${rand}`
}

module.exports = {
  buildRandomPayload,
  buildVitalsRandom,
  providerLabel,
  providerDeviceCategory,
  nextSimDeviceName,
  generateSimDeviceSn,
  recordedAtForNode,
  elapsedGlucoseNodes,
  PROVIDER_LABELS,
  PROVIDER_DEVICE_CATEGORY
}

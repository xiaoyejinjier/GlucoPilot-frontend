/**
 * 按厂商适配器格式随机生成血糖 + 多体征 payload（演示用，非真设备）。
 * 时间：按节点/指标默认时刻写入 recordedAt，便于按时间轴展示。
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

function todayYmd() {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 本地日历日 + 时分 → LocalDateTime 字符串（无时区，供 MOCK / vitals recordedAt） */
function localDateTimeAt(ymd, hour, minute, second) {
  return `${ymd}T${pad(hour)}:${pad(minute)}:${pad(second == null ? 0 : second)}`
}

function recordedAtForNode(nodeCode, ymd) {
  const hm = NODE_LOCAL_TIME[nodeCode] || [12, 0]
  return localDateTimeAt(ymd || todayYmd(), hm[0], hm[1], randInt(0, 50))
}

/** OffsetDateTime-ish for adapters that use OffsetDateTime.parse */
function hoursAgoOffset(hours) {
  const d = new Date(Date.now() - hours * 3600 * 1000)
  const local = new Date(d.getTime() + 8 * 3600 * 1000)
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}+08:00`
}

function hoursAgoMs(hours) {
  return Date.now() - hours * 3600 * 1000
}

/**
 * 当日多体征样本（与后端 HuaweiVitalAdapter / DeviceSyncFacade 的 vitals 数组格式一致）。
 * @param {string} [ymd]
 */
function buildVitalsRandom(ymd) {
  const day = ymd || todayYmd()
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
      recordedAt: localDateTimeAt(day, 8, randInt(0, 20)),
      externalId: `sim-vital-bp-${day}-${stamp}`,
      systolic: randInt(110, 138),
      diastolic: randInt(70, 88)
    },
    {
      metricType: 'HR',
      recordedAt: localDateTimeAt(day, 8, randInt(25, 40)),
      externalId: `sim-vital-hr-${day}-${stamp}`,
      hrBpm: randInt(58, 92)
    },
    {
      metricType: 'SPO2',
      recordedAt: localDateTimeAt(day, 8, randInt(45, 55)),
      externalId: `sim-vital-spo2-${day}-${stamp}`,
      spo2Pct: randInt(95, 99)
    },
    {
      metricType: 'WEIGHT',
      recordedAt: localDateTimeAt(day, 7, randInt(0, 15)),
      externalId: `sim-vital-wt-${day}-${stamp}`,
      weightKg,
      bmi: randFloat(20, 28, 1),
      bodyFatPct: randFloat(18, 32, 1)
    },
    {
      metricType: 'SLEEP',
      recordedAt: localDateTimeAt(day, 6, randInt(30, 50)),
      externalId: `sim-vital-sleep-${day}-${stamp}`,
      sleepTotalMin: sleepTotal,
      sleepDeepMin: sleepDeep,
      sleepRemMin: sleepRem,
      sleepLightMin: sleepLight,
      sleepAwakeMin: sleepAwake
    }
  ]
}

function buildMockRandom() {
  const count = randInt(2, 4)
  const nodes = shuffle(MOCK_NODES).slice(0, count)
  const recordDate = todayYmd()
  return {
    readings: nodes.map((nodeCode, i) => ({
      recordDate,
      nodeCode,
      value: randFloat(3.5, 12.0, 1),
      unit: 'MMOL_L',
      recordedAt: recordedAtForNode(nodeCode, recordDate),
      externalRecordId: `sim-mock-${recordDate}-${nodeCode}-${i}-${randInt(1000, 9999)}`
    })),
    vitals: buildVitalsRandom(recordDate)
  }
}

function buildHuaweiRandom() {
  const count = randInt(2, 3)
  const times = shuffle([1, 2, 3, 4, 5, 6]).slice(0, count)
  const day = todayYmd()
  return {
    samplePoints: times.map((measureTime, i) => ({
      startTime: hoursAgoMs(1 + i * 1.5 + Math.random()),
      originalDataCollectorId: `sim-hw-${randInt(10000, 99999)}`,
      value: [
        { fieldName: 'level', floatValue: randFloat(3.5, 12.0, 1) },
        { fieldName: 'measure_time', integerValue: measureTime }
      ]
    })),
    vitals: buildVitalsRandom(day)
  }
}

function buildNightscoutRandom() {
  const count = randInt(2, 4)
  const list = []
  for (let i = 0; i < count; i++) {
    const date = hoursAgoMs(0.5 + i * 0.75 + Math.random())
    list.push({
      type: 'sgv',
      sgv: randInt(70, 200),
      date,
      dateString: new Date(date).toISOString(),
      _id: `sim-ns-${date}-${randInt(100, 999)}`
    })
  }
  // 包一层 entries，便于同 payload 携带 vitals
  return {
    entries: list,
    vitals: buildVitalsRandom()
  }
}

function buildHealthConnectRandom() {
  const count = randInt(2, 3)
  const meals = shuffle(HC_MEALS).slice(0, count)
  return {
    records: meals.map((mealType, i) => ({
      id: `sim-hc-${Date.now()}-${i}`,
      level: { millimolesPerLiter: randFloat(3.5, 12.0, 1) },
      time: hoursAgoOffset(1 + i * 1.2),
      mealType
    })),
    vitals: buildVitalsRandom()
  }
}

function buildAppleHealthRandom() {
  const count = randInt(2, 3)
  const mealCodes = shuffle([1, 2, 3, 4, 5, 6]).slice(0, count)
  return {
    samples: mealCodes.map((mealTime, i) => ({
      uuid: `sim-apple-${Date.now()}-${i}-${randInt(100, 999)}`,
      quantity: randFloat(3.5, 12.0, 1),
      unit: 'mmol/L',
      startDate: hoursAgoOffset(1 + i * 1.1),
      metadata: {
        HKMetadataKeyBloodGlucoseMealTime: mealTime
      }
    })),
    vitals: buildVitalsRandom()
  }
}

/**
 * @param {string} provider
 * @returns {object|array}
 */
function buildRandomPayload(provider) {
  const code = String(provider || '').toUpperCase()
  switch (code) {
    case 'MOCK':
      return buildMockRandom()
    case 'HUAWEI':
      return buildHuaweiRandom()
    case 'NIGHTSCOUT':
      return buildNightscoutRandom()
    case 'HEALTH_CONNECT':
      return buildHealthConnectRandom()
    case 'APPLE_HEALTH':
      return buildAppleHealthRandom()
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
  generateSimDeviceSn,
  recordedAtForNode,
  PROVIDER_LABELS,
  PROVIDER_DEVICE_CATEGORY
}

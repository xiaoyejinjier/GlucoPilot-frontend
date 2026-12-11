/**
 * 按厂商适配器格式随机生成血糖 + 多体征 payload（演示用，非真设备）。
 * 时间：以「现在」为截止；支持今日 / 近一周 / 近一月，只生成已经过的时段/时刻。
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

/** 模拟跨度：今日 / 近一周 / 近一月（含今天，不含未来） */
const SIM_RANGE_DAYS = {
  day: 1,
  week: 7,
  month: 30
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

function endOfLocalDay(now) {
  const d = now || new Date()
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999)
}

function parseYmdParts(ymd) {
  const parts = String(ymd || '')
    .split('-')
    .map((part) => Number(part))
  return {
    y: parts[0] || 1970,
    m: parts[1] || 1,
    d: parts[2] || 1
  }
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

function slotDateOnYmd(ymd, hour, minute, second) {
  const parts = parseYmdParts(ymd)
  return new Date(parts.y, parts.m - 1, parts.d, hour, minute, second == null ? 0 : second, 0)
}

function slotDateOnDay(dayDate, hour, minute, second) {
  const d = dayDate || new Date()
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute, second == null ? 0 : second, 0)
}

/**
 * 将目标时刻钳到「现在之前」：若默认时段还没到，则落在 now 往前几十秒内。
 */
function pastLocalDateTime(ymd, hour, minute, now) {
  const current = now || new Date()
  const slot = slotDateOnYmd(ymd, hour, minute, randInt(0, 50))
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

function isSameLocalDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

/** 指定自然日已到点的实测节点；历史整天返回全部，今天只返回 ≤ now 的节点。 */
function elapsedGlucoseNodesOnDay(dayDate, now) {
  const current = now || new Date()
  const day = dayDate || current
  if (startOfLocalDay(day).getTime() > startOfLocalDay(current).getTime()) return []
  if (!isSameLocalDay(day, current)) return MOCK_NODES.slice()
  return elapsedGlucoseNodes(current)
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

/** 解析模拟跨度，非法值回退今日 */
function resolveSimDayCount(range) {
  const key = String(range || 'day').toLowerCase()
  if (Object.prototype.hasOwnProperty.call(SIM_RANGE_DAYS, key)) return SIM_RANGE_DAYS[key]
  const n = Number(range)
  if (Number.isFinite(n) && n >= 1) return Math.min(31, Math.floor(n))
  return 1
}

/** 含今天在内的过去 N 个自然日（从早到晚） */
function eachPastDay(dayCount, now) {
  const current = now || new Date()
  const n = Math.max(1, dayCount || 1)
  const days = []
  for (let i = n - 1; i >= 0; i--) {
    days.push(new Date(current.getFullYear(), current.getMonth(), current.getDate() - i, 12, 0, 0, 0))
  }
  return days
}

/** OffsetDateTime-ish for adapters that use OffsetDateTime.parse */
function offsetDateTimeFromMs(ms) {
  const d = new Date(ms)
  const local = new Date(d.getTime() + 8 * 3600 * 1000)
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}+08:00`
}

function clampMsToNow(ms, now) {
  const current = now || new Date()
  return Math.min(ms, current.getTime() - randInt(1, 999))
}

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function roundTo(value, digits) {
  const f = 10 ** (digits == null ? 1 : digits)
  return Math.round(Number(value) * f) / f
}

/**
 * 同一模拟设备一次生成共用的“人体画像”，避免跨天体重/体脂乱跳。
 */
function createSimPersonProfile() {
  const weightBase = randFloat(58, 82, 1)
  const heightM = randFloat(1.58, 1.82, 2)
  return {
    weightBase,
    heightM,
    bodyFatBase: randFloat(18, 30, 1),
    systolicBase: randInt(112, 128),
    diastolicBase: randInt(70, 82),
    hrBase: randInt(62, 78),
    spo2Base: randInt(96, 98),
    glucoseBase: randFloat(5.2, 6.8, 1),
    sleepTotalBase: randInt(390, 450)
  }
}

function createSimPersonState(profile) {
  const person = profile || createSimPersonProfile()
  return {
    profile: person,
    weightKg: person.weightBase,
    bodyFatPct: person.bodyFatBase,
    systolic: person.systolicBase,
    diastolic: person.diastolicBase
  }
}

/** 按日推进：体重日间波动约 ±0.3kg，并钳在基准附近。 */
function advanceSimPersonState(state) {
  const person = state.profile
  state.weightKg = roundTo(
    clampNumber(state.weightKg + randFloat(-0.3, 0.3, 2), person.weightBase - 1.2, person.weightBase + 1.2),
    1
  )
  state.bodyFatPct = roundTo(
    clampNumber(state.bodyFatPct + randFloat(-0.2, 0.2, 2), person.bodyFatBase - 1.5, person.bodyFatBase + 1.5),
    1
  )
  state.systolic = clampNumber(state.systolic + randInt(-3, 3), person.systolicBase - 8, person.systolicBase + 8)
  state.diastolic = clampNumber(state.diastolic + randInt(-2, 2), person.diastolicBase - 6, person.diastolicBase + 6)
  return state
}

function glucoseValueForNode(nodeCode, profile) {
  const base = (profile && profile.glucoseBase) || 6.0
  const offsets = {
    before_breakfast: -0.4,
    after_breakfast: 1.6,
    before_lunch: -0.1,
    after_lunch: 1.4,
    before_dinner: 0.1,
    after_dinner: 1.8
  }
  const offset = offsets[nodeCode] != null ? offsets[nodeCode] : 0
  return roundTo(clampNumber(base + offset + randFloat(-0.5, 0.5, 2), 3.8, 11.5), 1)
}

/**
 * 当日多体征样本（与后端 HuaweiVitalAdapter / DeviceSyncFacade 的 vitals 数组格式一致）。
 * 时刻均不超过现在；未到点的指标跳过。
 * @param {string} [ymd]
 * @param {Date} [now]
 * @param {object} [personState] 同设备跨天状态；缺省则临时生成单日画像
 */
/**
 * 在已过时刻内按约 90–120 分钟生成多条 HR（静息基线 + 小幅波动，午后略高）。
 */
function buildHrSamplesForDay(day, current, person, stamp) {
  const samples = []
  const stepMinutes = randInt(90, 120)
  let minuteOfDay = 6 * 60 + randInt(0, 25)
  let index = 0
  while (minuteOfDay < 23 * 60) {
    const hour = Math.floor(minuteOfDay / 60)
    const minute = minuteOfDay % 60
    const slot = slotDateOnYmd(day, hour, minute, 0)
    if (slot.getTime() > current.getTime()) break
    const afternoonBoost = hour >= 13 && hour <= 17 ? randInt(2, 8) : 0
    const eveningDip = hour >= 21 ? randInt(-4, 0) : 0
    samples.push({
      hour,
      minute,
      row: {
        metricType: 'HR',
        externalId: `sim-vital-hr-${day}-${stamp}-${index}`,
        hrBpm: clampNumber(person.hrBase + randInt(-6, 8) + afternoonBoost + eveningDip, 52, 110)
      }
    })
    index += 1
    minuteOfDay += stepMinutes + randInt(-10, 15)
  }
  if (!samples.length) {
    const fallback = slotDateOnYmd(day, 8, 25, 0)
    if (fallback.getTime() <= current.getTime()) {
      samples.push({
        hour: 8,
        minute: 25,
        row: {
          metricType: 'HR',
          externalId: `sim-vital-hr-${day}-${stamp}-0`,
          hrBpm: clampNumber(person.hrBase + randInt(-6, 10), 52, 95)
        }
      })
    }
  }
  return samples
}

function buildVitalsRandom(ymd, now, personState) {
  const current = now || new Date()
  const day = ymd || todayYmd(current)
  const stamp = Date.now()
  const state = personState || createSimPersonState()
  const person = state.profile
  const sleepTotal = clampNumber(person.sleepTotalBase + randInt(-40, 40), 330, 510)
  const sleepDeep = randInt(60, 120)
  const sleepRem = randInt(60, 100)
  const sleepLight = Math.max(30, sleepTotal - sleepDeep - sleepRem - randInt(20, 50))
  const sleepAwake = Math.max(10, sleepTotal - sleepDeep - sleepRem - sleepLight)
  const weightKg = roundTo(state.weightKg, 1)
  const bodyFatPct = roundTo(state.bodyFatPct, 1)
  const bmi = roundTo(weightKg / (person.heightM * person.heightM), 1)
  const bpEvening = {
    hour: 20,
    minute: 10,
    row: {
      metricType: 'BP',
      externalId: `sim-vital-bp-${day}-${stamp}-pm`,
      systolic: clampNumber(state.systolic + randInt(-4, 4), person.systolicBase - 10, person.systolicBase + 10),
      diastolic: clampNumber(state.diastolic + randInt(-3, 3), person.diastolicBase - 8, person.diastolicBase + 8)
    }
  }
  const candidates = [
    {
      hour: 8,
      minute: 0,
      row: {
        metricType: 'BP',
        externalId: `sim-vital-bp-${day}-${stamp}-am`,
        systolic: state.systolic,
        diastolic: state.diastolic
      }
    },
    bpEvening,
    ...buildHrSamplesForDay(day, current, person, stamp),
    {
      hour: 8,
      minute: 45,
      row: {
        metricType: 'SPO2',
        externalId: `sim-vital-spo2-${day}-${stamp}`,
        spo2Pct: clampNumber(person.spo2Base + randInt(-1, 1), 94, 99)
      }
    },
    {
      hour: 7,
      minute: 0,
      row: {
        metricType: 'WEIGHT',
        externalId: `sim-vital-wt-${day}-${stamp}`,
        weightKg,
        bmi,
        bodyFatPct
      }
    },
    {
      hour: 6,
      minute: 30,
      row: {
        metricType: 'SLEEP',
        externalId: `sim-vital-sleep-${day}-${stamp}`,
        sleepTotalMin: sleepTotal,
        sleepDeepMin: sleepDeep,
        sleepRemMin: sleepRem,
        sleepLightMin: sleepLight,
        sleepAwakeMin: sleepAwake
      }
    }
  ]
  return candidates
    .filter((item) => slotDateOnYmd(day, item.hour, item.minute, 0).getTime() <= current.getTime())
    .map((item) => {
      const minute = Math.min(59, item.minute + randInt(0, 8))
      return Object.assign({}, item.row, {
        recordedAt: pastLocalDateTime(day, item.hour, minute, current)
      })
    })
}

function pickDayNodes(dayDate, now, maxCount) {
  const eligible = elapsedGlucoseNodesOnDay(dayDate, now)
  if (!eligible.length) return []
  const cap = Math.min(eligible.length, Math.max(1, maxCount || eligible.length))
  const count = Math.min(eligible.length, randInt(1, cap))
  return shuffle(eligible)
    .slice(0, count)
    .sort((a, b) => {
      const ha = NODE_LOCAL_TIME[a] || [12, 0]
      const hb = NODE_LOCAL_TIME[b] || [12, 0]
      return ha[0] * 60 + ha[1] - (hb[0] * 60 + hb[1])
    })
}

function buildMockRandomForDay(dayDate, now, personState) {
  const current = now || new Date()
  const recordDate = todayYmd(dayDate)
  const state = personState || createSimPersonState()
  const nodes = pickDayNodes(dayDate, current, isSameLocalDay(dayDate, current) ? 4 : 6)
  return {
    readings: nodes.map((nodeCode, i) => ({
      recordDate,
      nodeCode,
      value: glucoseValueForNode(nodeCode, state.profile),
      unit: 'MMOL_L',
      recordedAt: recordedAtForNode(nodeCode, recordDate, current),
      externalRecordId: `sim-mock-${recordDate}-${nodeCode}-${i}-${randInt(1000, 9999)}`
    })),
    vitals: buildVitalsRandom(recordDate, current, state)
  }
}

function buildMockRandom(now, dayCount) {
  const current = now || new Date()
  const personState = createSimPersonState()
  const readings = []
  const vitals = []
  eachPastDay(dayCount || 1, current).forEach((dayDate, index) => {
    if (index > 0) advanceSimPersonState(personState)
    const dayPayload = buildMockRandomForDay(dayDate, current, personState)
    readings.push.apply(readings, dayPayload.readings)
    vitals.push.apply(vitals, dayPayload.vitals)
  })
  if (!readings.length) {
    return buildMockRandomForDay(current, current, personState)
  }
  return { readings, vitals }
}

function buildHuaweiRandomForDay(dayDate, now, personState) {
  const current = now || new Date()
  const ymd = todayYmd(dayDate)
  const state = personState || createSimPersonState()
  const eligibleMeasures = Object.keys(HUAWEI_MEASURE_TO_NODE)
    .map(Number)
    .filter((measureTime) => elapsedGlucoseNodesOnDay(dayDate, current).includes(HUAWEI_MEASURE_TO_NODE[measureTime]))
  const pool = eligibleMeasures.length ? eligibleMeasures : isSameLocalDay(dayDate, current) ? [1] : []
  const vitals = buildVitalsRandom(ymd, current, state)
  if (!pool.length) return { samplePoints: [], vitals }
  const count = Math.min(pool.length, randInt(1, Math.min(isSameLocalDay(dayDate, current) ? 3 : 5, pool.length)))
  const times = shuffle(pool).slice(0, count).sort((a, b) => a - b)
  return {
    samplePoints: times.map((measureTime, i) => {
      const nodeCode = HUAWEI_MEASURE_TO_NODE[measureTime] || 'before_breakfast'
      const hm = NODE_LOCAL_TIME[nodeCode] || [8, 0]
      const slot = slotDateOnYmd(ymd, hm[0], hm[1], randInt(0, 40))
      const startTime = clampMsToNow(slot.getTime(), current) - i
      return {
        startTime,
        originalDataCollectorId: `sim-hw-${ymd}-${randInt(10000, 99999)}`,
        value: [
          { fieldName: 'level', floatValue: glucoseValueForNode(nodeCode, state.profile) },
          { fieldName: 'measure_time', integerValue: measureTime }
        ]
      }
    }),
    vitals
  }
}

function buildHuaweiRandom(now, dayCount) {
  const current = now || new Date()
  const personState = createSimPersonState()
  const samplePoints = []
  const vitals = []
  eachPastDay(dayCount || 1, current).forEach((dayDate, index) => {
    if (index > 0) advanceSimPersonState(personState)
    const dayPayload = buildHuaweiRandomForDay(dayDate, current, personState)
    samplePoints.push.apply(samplePoints, dayPayload.samplePoints)
    vitals.push.apply(vitals, dayPayload.vitals)
  })
  if (!samplePoints.length) {
    return buildHuaweiRandomForDay(current, current, personState)
  }
  return { samplePoints, vitals }
}

function mmolToSgv(mmol) {
  return Math.round(clampNumber(Number(mmol) * 18, 70, 220))
}

function buildNightscoutRandomForDay(dayDate, now, pointsPerDay, personState) {
  const current = now || new Date()
  const state = personState || createSimPersonState()
  const dayEnd = isSameLocalDay(dayDate, current) ? current.getTime() : endOfLocalDay(dayDate).getTime()
  const dayStart = startOfLocalDay(dayDate).getTime() + 6 * 3600 * 1000
  const span = Math.max(60 * 1000, dayEnd - dayStart)
  const count = Math.max(1, pointsPerDay || 4)
  const list = []
  for (let i = 0; i < count; i++) {
    const date = clampMsToNow(dayStart + Math.floor((span * (i + 1)) / (count + 1)), current)
    if (date > current.getTime()) continue
    const nodeHint = MOCK_NODES[Math.min(MOCK_NODES.length - 1, Math.floor((i / count) * MOCK_NODES.length))]
    list.push({
      type: 'sgv',
      sgv: mmolToSgv(glucoseValueForNode(nodeHint, state.profile)),
      date,
      dateString: new Date(date).toISOString(),
      _id: `sim-ns-${date}-${randInt(100, 999)}`
    })
  }
  return {
    entries: list,
    vitals: buildVitalsRandom(todayYmd(dayDate), current, state)
  }
}

function buildNightscoutRandom(now, dayCount) {
  const current = now || new Date()
  const personState = createSimPersonState()
  const n = dayCount || 1
  const pointsPerDay = n >= 30 ? randInt(3, 4) : n >= 7 ? randInt(4, 6) : randInt(3, 6)
  const entries = []
  const vitals = []
  eachPastDay(n, current).forEach((dayDate, index) => {
    if (index > 0) advanceSimPersonState(personState)
    const dayPayload = buildNightscoutRandomForDay(dayDate, current, pointsPerDay, personState)
    entries.push.apply(entries, dayPayload.entries)
    vitals.push.apply(vitals, dayPayload.vitals)
  })
  if (!entries.length) {
    return buildNightscoutRandomForDay(current, current, 3, personState)
  }
  return { entries, vitals }
}

function buildHealthConnectRandomForDay(dayDate, now, personState) {
  const current = now || new Date()
  const state = personState || createSimPersonState()
  const ymd = todayYmd(dayDate)
  const eligible = HC_MEALS.filter((mealType) =>
    elapsedGlucoseNodesOnDay(dayDate, current).includes(HC_MEAL_TO_NODE[mealType])
  )
  const pool = eligible.length ? eligible : isSameLocalDay(dayDate, current) ? ['BEFORE_BREAKFAST'] : []
  const vitals = buildVitalsRandom(ymd, current, state)
  if (!pool.length) return { records: [], vitals }
  const count = Math.min(pool.length, randInt(1, Math.min(isSameLocalDay(dayDate, current) ? 3 : 5, pool.length)))
  const meals = shuffle(pool).slice(0, count)
  return {
    records: meals.map((mealType, i) => {
      const nodeCode = HC_MEAL_TO_NODE[mealType] || 'before_breakfast'
      const hm = NODE_LOCAL_TIME[nodeCode] || [8, 0]
      const slot = clampMsToNow(slotDateOnYmd(ymd, hm[0], hm[1], randInt(0, 40)).getTime(), current) - i
      return {
        id: `sim-hc-${ymd}-${Date.now()}-${i}`,
        level: { millimolesPerLiter: glucoseValueForNode(nodeCode, state.profile) },
        time: offsetDateTimeFromMs(slot),
        mealType
      }
    }),
    vitals
  }
}

function buildHealthConnectRandom(now, dayCount) {
  const current = now || new Date()
  const personState = createSimPersonState()
  const records = []
  const vitals = []
  eachPastDay(dayCount || 1, current).forEach((dayDate, index) => {
    if (index > 0) advanceSimPersonState(personState)
    const dayPayload = buildHealthConnectRandomForDay(dayDate, current, personState)
    records.push.apply(records, dayPayload.records)
    vitals.push.apply(vitals, dayPayload.vitals)
  })
  if (!records.length) return buildHealthConnectRandomForDay(current, current, personState)
  return { records, vitals }
}

function buildAppleHealthRandomForDay(dayDate, now, personState) {
  const current = now || new Date()
  const state = personState || createSimPersonState()
  const ymd = todayYmd(dayDate)
  const eligible = Object.keys(HUAWEI_MEASURE_TO_NODE)
    .map(Number)
    .filter((mealTime) => elapsedGlucoseNodesOnDay(dayDate, current).includes(HUAWEI_MEASURE_TO_NODE[mealTime]))
  const pool = eligible.length ? eligible : isSameLocalDay(dayDate, current) ? [1] : []
  const vitals = buildVitalsRandom(ymd, current, state)
  if (!pool.length) return { samples: [], vitals }
  const count = Math.min(pool.length, randInt(1, Math.min(isSameLocalDay(dayDate, current) ? 3 : 5, pool.length)))
  const mealCodes = shuffle(pool).slice(0, count).sort((a, b) => a - b)
  return {
    samples: mealCodes.map((mealTime, i) => {
      const nodeCode = HUAWEI_MEASURE_TO_NODE[mealTime] || 'before_breakfast'
      const hm = NODE_LOCAL_TIME[nodeCode] || [8, 0]
      const slot = clampMsToNow(slotDateOnYmd(ymd, hm[0], hm[1], randInt(0, 40)).getTime(), current) - i
      return {
        uuid: `sim-apple-${ymd}-${Date.now()}-${i}-${randInt(100, 999)}`,
        quantity: glucoseValueForNode(nodeCode, state.profile),
        unit: 'mmol/L',
        startDate: offsetDateTimeFromMs(slot),
        metadata: {
          HKMetadataKeyBloodGlucoseMealTime: mealTime
        }
      }
    }),
    vitals
  }
}

function buildAppleHealthRandom(now, dayCount) {
  const current = now || new Date()
  const personState = createSimPersonState()
  const samples = []
  const vitals = []
  eachPastDay(dayCount || 1, current).forEach((dayDate, index) => {
    if (index > 0) advanceSimPersonState(personState)
    const dayPayload = buildAppleHealthRandomForDay(dayDate, current, personState)
    samples.push.apply(samples, dayPayload.samples)
    vitals.push.apply(vitals, dayPayload.vitals)
  })
  if (!samples.length) return buildAppleHealthRandomForDay(current, current, personState)
  return { samples, vitals }
}

/**
 * @param {string} provider
 * @param {string|number} [range] day|week|month 或天数
 * @returns {object}
 */
function buildRandomPayload(provider, range) {
  const code = String(provider || '').toUpperCase()
  const now = new Date()
  const dayCount = resolveSimDayCount(range)
  switch (code) {
    case 'MOCK':
      return buildMockRandom(now, dayCount)
    case 'HUAWEI':
      return buildHuaweiRandom(now, dayCount)
    case 'NIGHTSCOUT':
      return buildNightscoutRandom(now, dayCount)
    case 'HEALTH_CONNECT':
      return buildHealthConnectRandom(now, dayCount)
    case 'APPLE_HEALTH':
      return buildAppleHealthRandom(now, dayCount)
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
  elapsedGlucoseNodesOnDay,
  resolveSimDayCount,
  eachPastDay,
  SIM_RANGE_DAYS,
  PROVIDER_LABELS,
  PROVIDER_DEVICE_CATEGORY
}

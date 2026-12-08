/** 只展示已保存的饮食快照；缺失营养不伪装成 0，不携带任何预测字段。 */
function nutrientValue(value) {
  if (value == null || typeof value === 'boolean' || typeof value === 'object') return null
  if (typeof value === 'string' && !value.trim()) return null
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : null
}

function nutrientText(value, unit) {
  const number = nutrientValue(value)
  return number == null ? '未记录' : `${Number(number.toFixed(1))} ${unit}`
}

function sumCompleteItems(items, field) {
  const values = items.map((item) => nutrientValue(item[field]))
  return values.length && values.every((value) => value != null)
    ? values.reduce((sum, value) => sum + value, 0) : null
}

/** 归因卡片展示门槛：餐后 − 餐前升幅 ≥ 2.0 mmol/L 才展示（方案 §5.4）。 */
const ATTRIBUTION_DELTA_THRESHOLD = 2.0

function driverText(driver) {
  const names = Array.isArray(driver.foodNames) ? driver.foodNames.filter(Boolean) : []
  const label = driver.tagName || driver.tagCode || ''
  return names.length ? `${label}（${names.join('、')}）` : label
}

function buildAttributionCard(attribution, glucoseContext) {
  if (!attribution || !glucoseContext) return null
  const delta = nutrientValue(glucoseContext.delta)
  if (delta == null || delta < ATTRIBUTION_DELTA_THRESHOLD) return null
  const level = attribution.level
  const drivers = Array.isArray(attribution.drivers) ? attribution.drivers : []
  if (level === 'CLEAR_RISK') {
    const named = drivers.map(driverText).filter(Boolean).join('、')
    // 只有一类驱动时不能写「这两类」
    const subject = drivers.length > 1 ? '这两类成分' : '这类成分'
    return {
      title: '该餐有与餐后升幅相关的成分',
      body: named
        ? `检测到 ${named}，${subject}常见于餐后上升较快的餐次。`
        : '该餐成分常见于餐后上升较快的餐次。',
      actions: ['查看成分清单', '下次替换建议']
    }
  }
  if (level === 'NO_CLEAR_RISK') {
    // 无驱动标签时不能断言「以膳食纤维与蛋白质为主」，只陈述未发现明确成分
    const labels = drivers.map((driver) => driver.tagName || driver.tagCode).filter(Boolean)
    return {
      title: '该餐未发现明确的升糖相关成分',
      body: (labels.length
        ? `该餐成分以${labels.join('、')}为主，`
        : '该餐未发现明确与升糖相关的成分，')
        + '餐后升幅可能与其他因素相关：进食顺序、用药时间、运动、睡眠或压力。',
      actions: ['查看该餐成分']
    }
  }
  if (level === 'INSUFFICIENT') {
    return {
      title: '该餐成分信息不完整',
      body: '有部分成分未匹配到属性，暂无法给出归因，可补充后查看。',
      actions: ['补充成分信息']
    }
  }
  return null
}

function buildMealDetails(meal, recordDate) {
  const items = (Array.isArray(meal.items) ? meal.items : []).filter((item) => item && typeof item === 'object')
  const foodsText = typeof meal.foodsText === 'string' ? meal.foodsText.trim() : ''
  const time = typeof meal.recordedAt === 'string'
    ? /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?/.exec(meal.recordedAt) : null
  const carbs = nutrientValue(meal.carbsG)
  return {
    recordDate,
    foodsText: foodsText || (items.length ? items.map((item) => item.foodName || '未命名食物').join('、') : '未填写食物内容'),
    recordedAt: time ? `${time[1]} ${time[2]}${time[3] || ':00'}` : '未记录',
    carbsText: nutrientText(carbs == null ? sumCompleteItems(items, 'carbsG') : carbs, 'g'),
    caloriesText: nutrientText(sumCompleteItems(items, 'caloriesKcal'), 'kcal'),
    hungerText: ({ 1: '饱腹', 2: '一般', 3: '微饿' })[meal.hungerLevel] || '未填写',
    supplementText: typeof meal.supplementText === 'string' && meal.supplementText.trim() ? meal.supplementText : '无',
    mediaUrl: typeof meal.mediaUrl === 'string' ? meal.mediaUrl : '',
    mediaId: /^[1-9]\d{0,18}$/.test(String(meal.mediaId || '')) ? String(meal.mediaId) : '',
    attributionCard: buildAttributionCard(meal.attribution, meal.glucoseContext),
    items: items.map((item, index) => ({
      key: index,
      name: item.foodName || '未命名食物',
      tags: Array.isArray(item.tags) ? item.tags : [],
      weightText: nutrientText(item.weightG, 'g'),
      carbsText: nutrientText(item.carbsG, 'g'),
      caloriesText: nutrientText(item.caloriesKcal, 'kcal')
    }))
  }
}

module.exports = { buildMealDetails }

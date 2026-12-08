/**
 * 餐食两层营养展示的前端组装。
 *
 * 识别接口已返回 {@code composition}（食材去重卡 + 菜品明细），这里只解决一个问题：
 * 用户改克重/份量、加删食物后，展示层要立刻跟着变。
 * 因此本地按同一口径重组：
 * - 食材营养卡按食材去重，只保留每 100g 参考值，不含菜品归属；
 * - 菜品明细按 dishName 归组，烹调油取服务端规则估算值，单列且只计热量；
 * - 水只做「不计营养」提示，不编造克数（服务端同样不给水量）。
 * 做法规则优先取服务端 composition 里的实测值，缺失时才用本地兜底表。
 */
const UNGROUPED = '未归类'
const SEASONING = 'SEASONING'
const SEASONING_TAG = '配料'

// 兜底做法规则：仅当接口未返回 composition（旧版本）时生效，服务端值永远优先
const FALLBACK_RULES = {
  炒: { oilG: 8, dilutedByWater: false, note: '' },
  煎: { oilG: 6, dilutedByWater: false, note: '' },
  炸: { oilG: 12, dilutedByWater: false, note: '' },
  烤: { oilG: 3, dilutedByWater: false, note: '' },
  凉拌: { oilG: 4, dilutedByWater: false, note: '' },
  蒸: { oilG: 0, dilutedByWater: true, note: '含水分，每 100g 浓度低于食材表值。' },
  煮: { oilG: 0, dilutedByWater: true, note: '含汤水，每 100g 浓度低于食材表值。' },
  炖: { oilG: 0, dilutedByWater: true, note: '含汤水，每 100g 浓度低于食材表值。' }
}
const OIL_KCAL_PER_G = 9

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function round1(value) {
  return Math.round(value * 10) / 10
}

/** 数值文案：最多一位小数，整数不补 .0 */
function numericText(value) {
  const number = numberOrNull(value)
  if (number === null) return '—'
  return String(round1(number))
}

function gramsText(value) {
  const number = numberOrNull(value)
  return number === null ? '—' : numericText(number) + 'g'
}

function kcalText(value) {
  const number = numberOrNull(value)
  return number === null ? '—' : numericText(number) + 'kcal'
}

/** 服务端 composition → 做法规则表：做法 → { oilG, note, dilutedByWater } */
function rulesFrom(composition) {
  const rules = {}
  Object.keys(FALLBACK_RULES).forEach((method) => {
    rules[method] = { ...FALLBACK_RULES[method] }
  })
  const dishes = composition && Array.isArray(composition.dishes) ? composition.dishes : []
  dishes.forEach((dish) => {
    const method = dish && dish.cookMethod ? String(dish.cookMethod).trim() : ''
    if (!method) return
    const oil = dish.oil || null
    rules[method] = {
      oilG: oil ? (numberOrNull(oil.weightG) || 0) : 0,
      dilutedByWater: dish.dilutedByWater === true,
      note: typeof dish.note === 'string' ? dish.note : ''
    }
  })
  return rules
}

function ingredientKey(item) {
  const libraryId = item && item.libraryFoodId
  if (libraryId !== null && libraryId !== undefined && String(libraryId).trim() !== '') {
    return 'F:' + libraryId
  }
  const name = item && item.foodName ? String(item.foodName).trim() : ''
  if (!name) return ''
  return 'N:' + name + '#' + (item.categoryCode == null ? '' : item.categoryCode)
}

/** 食材营养卡：同名食材跨菜品只保留一行，取首次出现的每 100g 数值 */
function buildIngredientCards(items) {
  const cards = []
  const seen = {}
  items.forEach((item) => {
    const key = ingredientKey(item)
    if (!key || seen[key]) return
    seen[key] = true
    const perCarbs = numberOrNull(item.carbsPer100g)
    const perCalories = numberOrNull(item.caloriesPer100g)
    // GI 只展示食品库快照值；未命中库（模型估算/自定义添加）不编造，统一显示占位符
    const perGi = numberOrNull(item.giValue)
    const tags = item.role === SEASONING
      ? [SEASONING_TAG]
      : (Array.isArray(item.tagLabels) ? item.tagLabels.filter(Boolean) : [])
    cards.push({
      key,
      foodName: item.foodName,
      tags,
      estimate: item.nutritionSource === 'AI_ESTIMATE',
      unknown: perCarbs === null || perCalories === null,
      carbsText: gramsText(perCarbs),
      caloriesText: kcalText(perCalories),
      hasGi: perGi !== null,
      giText: perGi === null ? '—' : numericText(perGi)
    })
  })
  return cards
}

function sourceTextOf(item) {
  if (item.userCorrected) return '已修正'
  if (item.nutritionSource === 'LIBRARY') {
    return item.libraryStatus === 'PENDING_REVIEW' ? '食品库 · 待审核' : '食品库'
  }
  if (item.nutritionSource === 'AI_ESTIMATE') return '模型估算'
  return '营养未知'
}

/** 选定菜品做法：取油量最大的做法，避免同一道菜的规则摇摆 */
function chooseCookMethod(methods, rules) {
  let picked = ''
  let pickedOil = -1
  methods.forEach((method) => {
    if (!method) return
    const rule = rules[method]
    const oil = rule ? rule.oilG : 0
    if (oil > pickedOil) {
      picked = method
      pickedOil = oil
    }
  })
  return picked
}

function buildDish(name, grouped, rules, collapsedMap) {
  const methods = grouped.map((entry) => String(entry.item.cookMethod || '').trim()).filter(Boolean)
  const cookMethod = chooseCookMethod(methods, rules)
  const rule = cookMethod && rules[cookMethod]
    ? rules[cookMethod]
    : { oilG: 0, dilutedByWater: false, note: '' }
  const dishName = name || UNGROUPED
  const dishKey = 'dish:' + dishName

  const rows = []
  // 低置信勾选按「菜品」聚合：一道菜无论几个成分置信度低，只保留一个勾选项
  const pendingIndexes = []
  let pendingConfirmed = 0
  let weightTotal = null
  let carbsTotal = null
  let caloriesTotal = null
  let missing = false

  grouped.forEach((entry, position) => {
    const item = entry.item
    const weight = numberOrNull(item.weightG)
    const carbs = numberOrNull(item.carbsG)
    const calories = numberOrNull(item.caloriesKcal)
    if (weight === null) missing = true
    if (carbs === null || calories === null) missing = true
    if (weight !== null) weightTotal = (weightTotal || 0) + weight
    if (carbs !== null) carbsTotal = (carbsTotal || 0) + carbs
    if (calories !== null) caloriesTotal = (caloriesTotal || 0) + calories
    if (item.needsConfirmation) {
      pendingIndexes.push(entry.itemIndex)
      if (item.confirmed === true) pendingConfirmed += 1
    }
    rows.push({
      rowKey: dishKey + ':r' + position,
      itemIndex: entry.itemIndex,
      foodName: item.foodName,
      role: item.role || '',
      weightText: gramsText(weight),
      carbsText: gramsText(carbs),
      caloriesText: kcalText(calories),
      sourceText: sourceTextOf(item),
      portionValue: item.portionValue,
      portionDisabled: item.portionDisabled === true,
      weightG: weight,
      weightInput: item.weightInput,
      extra: position >= 2,
      oil: false,
      water: false
    })
  })

  // 勾选粒度 = 菜品：一道菜只出一行「请确认」，勾上即确认该菜全部低置信成分
  const confirmItems = pendingIndexes.length
    ? [{
        itemIndex: pendingIndexes[0],
        itemIndexes: pendingIndexes,
        count: pendingIndexes.length,
        confirmed: pendingConfirmed === pendingIndexes.length
      }]
    : []

  const oilG = round1(rule.oilG || 0)
  if (oilG > 0) {
    const oilCalories = round1(oilG * OIL_KCAL_PER_G)
    rows.push({
      rowKey: dishKey + ':oil',
      itemIndex: -1,
      foodName: '烹调油',
      role: '',
      weightText: gramsText(oilG),
      carbsText: '0g',
      caloriesText: kcalText(oilCalories),
      sourceText: '菜品级估算',
      portionValue: '',
      portionDisabled: true,
      weightG: oilG,
      weightInput: '',
      extra: rows.length >= 2,
      oil: true,
      water: false
    })
    caloriesTotal = (caloriesTotal || 0) + oilCalories
  }
  if (rule.dilutedByWater) {
    rows.push({
      rowKey: dishKey + ':water',
      itemIndex: -1,
      foodName: '水',
      role: '',
      weightText: '',
      carbsText: '0g',
      caloriesText: '0kcal',
      sourceText: '不计营养',
      portionValue: '',
      portionDisabled: true,
      weightG: null,
      weightInput: '',
      extra: rows.length >= 2,
      oil: false,
      water: true
    })
  }

  const foldable = rows.length > 2
  const collapsed = foldable ? collapsedMap[dishName] !== false : false
  return {
    dishKey,
    dishName,
    cookMethod,
    weightText: weightTotal === null ? '克重待补' : '约 ' + numericText(weightTotal) + 'g',
    oilG,
    dilutedByWater: rule.dilutedByWater === true,
    note: rule.note || '',
    foldable,
    collapsed,
    ingredients: rows,
    confirmItems,
    totalCarbsG: carbsTotal,
    totalCaloriesKcal: caloriesTotal,
    totalText: gramsText(carbsTotal) + ' 碳水 · ' + kcalText(caloriesTotal),
    hasUnknown: missing
  }
}

function buildDishes(items, rules, collapsedMap) {
  const order = []
  const groups = {}
  items.forEach((item, itemIndex) => {
    const dishName = item.dishName ? String(item.dishName).trim() : ''
    // 与后端一致：无菜品名的单品自成一道菜，用食物名兜底
    const name = dishName || String(item.foodName || '').trim() || UNGROUPED
    if (!groups[name]) {
      groups[name] = []
      order.push(name)
    }
    groups[name].push({ item, itemIndex })
  })
  return order.map((name) => buildDish(name, groups[name], rules, collapsedMap))
}

/**
 * @param items     页面 items（含 weightG/carbsG/caloriesKcal/portionValue）
 * @param composition 识别接口返回的 composition，可为空
 * @param collapsedMap 菜品折叠状态，true=收起（默认收起）
 */
function buildMealComposition(items, composition, collapsedMap) {
  const list = Array.isArray(items) ? items : []
  const rules = rulesFrom(composition)
  const cards = buildIngredientCards(list)
  const dishes = buildDishes(list, rules, collapsedMap || {})

  let oilG = 0
  let carbsTotal = null
  let caloriesTotal = null
  dishes.forEach((dish) => {
    oilG += dish.oilG || 0
    // 菜品合计按「已知项求和」展示，整餐合计沿用同一口径
    if (dish.totalCarbsG !== null) carbsTotal = (carbsTotal || 0) + dish.totalCarbsG
    if (dish.totalCaloriesKcal !== null) caloriesTotal = (caloriesTotal || 0) + dish.totalCaloriesKcal
  })

  const names = dishes.map((dish) => dish.dishName)
  const shown = names.slice(0, 5)
  const dishNamesText = shown.join(' · ') + (names.length > 5 ? ' 等' : '')
  const ingredientCount = cards.length
  const dishCount = dishes.length
  oilG = round1(oilG)

  return {
    ingredientCards: cards,
    ingredientCount,
    dishes,
    dishCount,
    dishNamesText: dishNamesText + '（共 ' + ingredientCount + ' 种食材）',
    mealSummaryText: dishCount ? '识别 ' + dishCount + ' 道菜品' : '等待识别',
    mealTotal: {
      valueText: gramsText(carbsTotal) + ' 碳水 · ' + kcalText(caloriesTotal),
      noteText: dishCount + ' 道菜品 · ' + ingredientCount + ' 种食材'
        + (oilG > 0 ? ' · 含烹调油估算 ' + numericText(oilG) + 'g' : '')
    },
    oilG
  }
}

module.exports = { buildMealComposition }

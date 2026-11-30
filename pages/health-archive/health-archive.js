const { fetchMe } = require('../../services/api')
const { getUserInfo, saveUserInfo } = require('../../utils/storage')
const { computeAge, todayISO } = require('../../utils/birth-date')

// 健康档案看板：只读展示；编辑入口独立到 pages/health-edit。
// 年龄一律按出生年月实时计算，仅无生日时回退服务端返回的旧 age（老账号兼容）。
Page({
  data: {
    userInfo: {},
    birthText: '',
    ageText: ''
  },

  onShow() {
    // 首次进入与从编辑页返回都会触发，确保资料即时刷新
    this.loadUserInfo()
  },

  onEditHealth() {
    if (this._opening) return
    this._opening = true
    wx.navigateTo({ url: '/pages/health-edit/health-edit', complete: () => { this._opening = false } })
  },

  onAddCase() {
    wx.showToast({ title: '病例管理即将上线', icon: 'none' })
  },

  loadUserInfo() {
    const cached = getUserInfo()
    if (cached) this.setData(this.viewOf(cached))
    fetchMe()
      .then((userInfo) => {
        saveUserInfo(userInfo)
        this.setData(this.viewOf(userInfo))
      })
      .catch((err) => {
        wx.showToast({ title: err.message || '资料加载失败', icon: 'none' })
      })
  },

  viewOf(userInfo) {
    const age = computeAge(userInfo.birthDate, userInfo.birthPrecision, todayISO())
    const fallback = userInfo.age === '' || userInfo.age == null ? '' : String(userInfo.age)
    return {
      userInfo,
      birthText: userInfo.birthDateText || '',
      ageText: age == null ? fallback : String(age)
    }
  }
})

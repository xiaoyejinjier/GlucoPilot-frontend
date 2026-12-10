const { getToken } = require('./request')
const { pullDeviceCloud } = require('../services/api')

const STORAGE_KEY = 'lastCloudPullAt'
const THROTTLE_MS = 15 * 60 * 1000

/**
 * 登录后 / App.onShow 静默云拉取：15 分钟本地节流，失败不打断主流程。
 * @param {{ reason?: string, force?: boolean }} [opts]
 * @returns {Promise<object|null>}
 */
function tryAutoCloudPull(opts) {
  const options = opts || {}
  const app = typeof getApp === 'function' ? getApp() : null
  if (!app || !app.globalData) return Promise.resolve(null)
  const token = getToken()
  if (!app.globalData.isLoggedIn || !token) return Promise.resolve(null)
  if (app.globalData.disclaimerRequired) return Promise.resolve(null)

  const now = Date.now()
  if (!options.force) {
    const last = Number(wx.getStorageSync(STORAGE_KEY) || 0)
    if (last && now - last < THROTTLE_MS) {
      return Promise.resolve(null)
    }
  }

  return pullDeviceCloud({})
    .then((result) => {
      // 请求在途时可能已经换了账号：旧账号的响应既不能当新账号的数据用，
      // 也不能把节流时间写到新账号头上（会让新账号 15 分钟内不再自动同步）。
      if (getToken() !== token) return null
      wx.setStorageSync(STORAGE_KEY, now)
      return result
    })
    .catch((error) => {
      console.warn('[cloud-pull] auto sync failed:', options.reason || '', (error && error.message) || error)
      return null
    })
}

module.exports = {
  tryAutoCloudPull,
  THROTTLE_MS
}

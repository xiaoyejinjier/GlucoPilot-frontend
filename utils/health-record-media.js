const config = require('./config')
const { getToken } = require('./request')

// 单据是私有健康资料，仅向当前API发送凭据，不读取公开桶地址。
function loadPhoto(path) {
  if (!/^\/api\/v1\/health-record-media\/[1-9]\d*$/.test(path || ''))
    return Promise.reject(new Error('医院单据图片地址无效'))
  const token = getToken(), base = String(config.baseUrl).replace(/\/+$/, '')
  return new Promise((resolve, reject) => wx.downloadFile({
    url: base + path.slice('/api/v1'.length),
    header: { Authorization: `Bearer ${token}` }, timeout: 20000,
    success(result) {
      if (getToken() !== token || String(config.baseUrl).replace(/\/+$/, '') !== base)
        return reject(new Error('登录状态已变化'))
      if (result.statusCode === 200 && result.tempFilePath) resolve(result.tempFilePath)
      else reject(new Error('医院单据图片加载失败'))
    },
    fail: () => reject(new Error('医院单据图片加载失败'))
  }))
}
module.exports = { loadPhoto }

const { get, post } = require('../utils/request')

module.exports = {
  list: params => get('/health-records', params, { auth: true }),
  detail: id => get(`/health-records/hospital/${encodeURIComponent(id)}`, null, { auth: true }),
  recognize: mediaId => post('/health-records/hospital/recognitions', { mediaId }, { auth: true, timeout: 120000 }),
  save: form => post('/health-records/hospital', form, { auth: true })
}

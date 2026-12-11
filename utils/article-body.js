/** 文章正文仅输出受控的段落和加粗HTML，兼容读取旧纯文本。 */
const OPEN = '<div data-gp-format="bold-v1">'
const CLOSE = '</div>'
const FORMAT = /^<div data-gp-format="bold-v1">(?:<p>[^<]*(?:<strong>[^<]*<\/strong>[^<]*)*<\/p>)+<\/div>$/

function escapeText(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function decodeText(text) {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&')
}

/** 只解释本模块生成的白名单格式；旧正文中的HTML字符仍按原文送入编辑器。 */
function readBody(value) {
  const body = String(value || '')
  if (!FORMAT.test(body)) return { text: body, ops: body ? [{ insert: body }] : [] }
  const paragraphs = body.slice(OPEN.length, -CLOSE.length).match(/<p>[\s\S]*?<\/p>/g) || []
  const ops = []
  paragraphs.forEach((paragraph, index) => {
    if (index) ops.push({ insert: '\n' })
    const content = paragraph.slice(3, -4)
    for (const part of content.match(/<strong>[^<]*<\/strong>|[^<]+/g) || []) {
      const bold = part.startsWith('<strong>')
      const text = decodeText(bold ? part.slice(8, -9) : part)
      if (text) ops.push({ insert: text, ...(bold ? { attributes: { bold: true } } : {}) })
    }
  })
  return { text: ops.map(op => op.insert).join(''), ops }
}

/** 初始化原生editor；结尾换行属于编辑器协议，不计入用户正文。 */
function toEditorDelta(body) {
  return { ops: [...readBody(body).ops, { insert: '\n' }] }
}

/** 丢弃粘贴内容中的图片、链接及其他样式，只保留文字、换行和bold。 */
function fromEditorDelta(delta) {
  const ops = (Array.isArray(delta && delta.ops) ? delta.ops : [])
    .filter(op => typeof op.insert === 'string')
    .map(op => ({ insert: op.insert.replace(/\r\n?/g, '\n'), bold: op.attributes && op.attributes.bold === true }))
  for (let i = ops.length - 1; i >= 0; i--) {
    if (!ops[i].insert) continue
    if (ops[i].insert.endsWith('\n')) ops[i].insert = ops[i].insert.slice(0, -1)
    break
  }
  const text = ops.map(op => op.insert).join('')
  const hasBold = ops.some(op => op.bold && op.insert.replace(/\n/g, ''))
  // 即使不加粗，用户输入的HTML字样也要转义包装，避免详情把原文误当HTML。
  if (!hasBold && !/<\/?[a-z][\s\S]*>/i.test(text)) return { body: text, text }
  let html = '<p>'
  for (const op of ops) {
    html += op.insert.split('\n').map(part => {
      const escaped = escapeText(part)
      return op.bold && part ? `<strong>${escaped}</strong>` : escaped
    }).join('</p><p>')
  }
  return { body: OPEN + html + '</p>' + CLOSE, text }
}

module.exports = { readBody, toEditorDelta, fromEditorDelta }

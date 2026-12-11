const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const body = require('../../utils/article-body')
const publication = require('../../utils/publication')

test('加粗跨行保存与恢复，换行和实体原文不丢失，不输出任意HTML', () => {
  const delta = { ops: [{ insert: '开头' }, { insert: '<script>&lt;\n第二行', attributes: { bold: true, link: 'https://x' } }, { insert: '\n' }] }
  const saved = body.fromEditorDelta(delta)
  assert.equal(saved.text, '开头<script>&lt;\n第二行')
  assert.match(saved.body, /<strong>&lt;script&gt;&amp;lt;<\/strong>/)
  assert.doesNotMatch(saved.body, /<script>|https:\/\//)
  assert.equal(body.readBody(saved.body).text, saved.text)
  assert.equal(body.fromEditorDelta(body.toEditorDelta(saved.body)).body, saved.body)
})

test('旧纯文本、连续空行和末尾换行兼容；取消全部加粗后保存纯文本', () => {
  for (const text of ['', '日常记录', 'a\n\nb\n']) {
    assert.equal(body.fromEditorDelta(body.toEditorDelta(text)).body, text)
  }
  const literalHtml = '<p>输入的原文 &lt;</p>'
  const savedLiteral = body.fromEditorDelta(body.toEditorDelta(literalHtml))
  assert.equal(body.readBody(savedLiteral.body).text, literalHtml)
  assert.match(savedLiteral.body, /&lt;p&gt;/)
  assert.equal(body.fromEditorDelta({ ops: [{ insert: '原文\n', attributes: { italic: true } }] }).body, '原文')
  const short = body.fromEditorDelta({ ops: [{ insert: '字\n', attributes: { bold: true } }] }).body
  assert.match(publication.validate('文章标题', short, ['diet'], []), /至少20字/)
})

function mount() {
  let definition
  const state = { token: 'one', formats: [], contents: [], changes: [], toasts: [], time: 1000 }
  const context = {
    setContents(options) { state.contents.push(options); if (options.complete) options.complete() },
    format(value) { state.formats.push(value) }
  }
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../../components/article-editor/article-editor.js'), 'utf8'), {
    Component(value) { definition = value },
    require: name => name.endsWith('/article-body') ? body : { getToken: () => state.token },
    Date: { now: () => state.time }, wx: { showToast: value => state.toasts.push(value) }
  })
  const c = { ...definition.methods, data: { ...definition.data, value: '', disabled: false },
    setData(values) { Object.assign(this.data, values) },
    triggerEvent(name, value) { state.changes.push({ name, value }) },
    createSelectorQuery() { return { select() { return this }, context(fn) { fn({ context }); return this }, exec() {} } }
  }
  definition.lifetimes.attached.call(c); c.onEditorReady(); c.onEditorFocus()
  return { c, state, detach: () => definition.lifetimes.detached.call(c) }
}

test('原生加粗保留选区，触摸后的tap不会重复切换；禁用和旧账号不操作', () => {
  const { c, state } = mount()
  c.onBoldTouch(); c.onBoldTap(); assert.deepEqual(state.formats, ['bold'])
  state.time += 500; c.onBoldTap(); assert.equal(state.formats.length, 2)
  c.data.disabled = true; c.onBoldTouch(); assert.equal(state.formats.length, 2)
  c.data.disabled = false; state.token = 'two'; c.onBoldTouch(); assert.equal(state.formats.length, 2)
})

test('草稿恢复不触发编辑事件，输入加粗实时回传，字数超限恢复已接受正文', () => {
  const { c, state } = mount()
  c.syncValue('已有草稿'); assert.equal(state.changes.length, 0)
  c.onEditorInput({ detail: { delta: { ops: [{ insert: '保存这段加粗文字\n', attributes: { bold: true } }] } } })
  assert.equal(state.changes.length, 1); assert.equal(state.changes[0].name, 'change')
  const accepted = state.changes[0].value.value
  assert.equal(body.readBody(accepted).text, '保存这段加粗文字'); assert.equal(c.data.textLength, 8)
  c.syncValue(accepted); assert.equal(state.changes.length, 1)
  c.onEditorInput({ detail: { delta: { ops: [{ insert: '字'.repeat(8001) + '\n' }] } } })
  assert.equal(state.changes.length, 1); assert.equal(state.toasts.length, 1)
  assert.equal(body.fromEditorDelta(state.contents.at(-1).delta).body, accepted)
})

test('切换账号、只读和销毁后的旧输入均不回填', () => {
  const { c, state, detach } = mount()
  const event = { detail: { delta: { ops: [{ insert: '不能回填\n' }] } } }
  state.token = 'two'; c.onEditorInput(event); assert.equal(state.changes.length, 0)
  c.syncValue(''); c.onEditorInput(event); assert.equal(state.changes.length, 0)
  c.onEditorFocus(); c.data.disabled = true; c.onEditorInput(event); assert.equal(state.changes.length, 0)
  c.data.disabled = false; detach(); c.onEditorInput(event); assert.equal(state.changes.length, 0)
})

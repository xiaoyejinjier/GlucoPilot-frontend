// 只为阅读拆分标题、字段和检验项目；保存与原文查看始终使用原始recordText。
// 不修正数值/单位，不计算异常，不把某一行的参考范围套给其他项目。
const NUMBER = '[<>≤≥]?\\s*[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:[eE][+-]?\\d+)?(?:\\s*[↑↓*])?'
const UNIT = '(?:[%％]|[A-Za-zμµuU][A-Za-z0-9μµΩ%％/^·.*+−-]*(?:\\s*[/／]\\s*[A-Za-z0-9μµ]+)?)'
const LAB_ROW = new RegExp('^(\\d{1,3})\\s+(.+?)\\s+(' + NUMBER + ')\\s+(' + UNIT + ')(?:\\s+(.+))?$')
const BOUND = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)'
const RANGE = new RegExp('^(?:[<>≤≥]\\s*' + BOUND + '|' + BOUND + '\\s*(?:--?|~|～|—|至)\\s*' + BOUND + ')(?:\\s*[%％A-Za-zμµ/]+)?$')
const LABELS = '仪器型号|样本号|病历号|病人类型|患者类型|姓\\s*名|性\\s*别|年\\s*龄|科\\s*室|标本类型|采样时间|采样日期|送检时间|送检日期|检验时间|报告时间|就诊时间|就诊日期|床\\s*号|诊\\s*断|临床诊断|医\\s*生|医师|医院|主诉|现病史|既往史|过敏史|体格检查|检查结果|处理意见|检验意见|医嘱|备\\s*注'
const FIELD = new RegExp('(?:^|[\\s|｜;；])(' + LABELS + ')\\s*[:：]', 'g')
const SECTION = /^(?:[一二三四五六七八九十]+[、.．]\s*)?(?:主诉|现病史|既往史|过敏史|体格检查|辅助检查|检查结果|检验结果|检验意见|临床诊断|诊断|诊疗经过|处理意见|治疗方案|用药建议|复查建议|医嘱|备注)\s*[:：]?$/

function plain(line) { return line.replace(/^#{1,6}\s+/, '').replace(/^\*\*(.+)\*\*$/, '$1').trim() }
function isTableHeader(line) {
  return /(?:项目名称|检验项目|检查项目)/.test(line) && /结果/.test(line) && /(?:单位|参考)/.test(line)
}
function splitFields(line) {
  const matches = [], pattern = new RegExp(FIELD.source, 'g')
  let match
  while ((match = pattern.exec(line))) matches.push(match)
  if (!matches.length) return null
  // 未识别的残缺文字保留为普通段落，不能为了对齐而丢失原文。
  const prefix = line.slice(0, matches[0].index).trim()
  const fields = matches.map((match, index) => ({
    label: match[1].replace(/\s+/g, ''),
    value: line.slice(match.index + match[0].length, index + 1 < matches.length ? matches[index + 1].index : line.length).trim()
  }))
  return { prefix, fields }
}
function parseLab(line) {
  const match = line.match(LAB_ROW)
  if (!match) return null
  let name = match[2], code = ''
  // 明确的英文项目编码（包括0h/1h时点）单独展示，其余名称保持原样。
  const named = name.match(/^([A-Za-z][A-Za-z0-9_.-]*(?:\s+\d+(?:\.\d+)?\s*[hH])?)\s+(.+)$/)
  if (named) { code = named[1]; name = named[2] }
  return { index: match[1], code, name, result: match[3].trim(), unit: match[4], reference: (match[5] || '').trim() }
}
function parsePipeRow(line, columns) {
  if (!line.includes('|') || !columns) return null
  const cells = line.replace(/^\s*\||\|\s*$/g, '').split('|').map(cell => cell.trim())
  const result = cells[columns.result], name = cells[columns.name]
  if (!name || !result || !new RegExp('^' + NUMBER + '$').test(result)) return null
  return { index: columns.index < 0 ? '' : cells[columns.index] || '', code: columns.code < 0 ? '' : cells[columns.code] || '',
    name, result, unit: columns.unit < 0 ? '' : cells[columns.unit] || '', reference: columns.reference < 0 ? '' : cells[columns.reference] || '' }
}
function pipeColumns(line) {
  if (!line.includes('|') || !isTableHeader(line)) return null
  const cells = line.replace(/^\s*\||\|\s*$/g, '').split('|').map(cell => cell.trim())
  const find = regex => cells.findIndex(cell => regex.test(cell))
  return { index: find(/^(?:序|序号|编号)$/), code: find(/代码|编码/), name: find(/项目名称|检验项目|检查项目/), result: find(/结果/), unit: find(/单位/), reference: find(/参考/) }
}

function formatHospitalRecord(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').map(line => line.trim()).filter(Boolean)
  const blocks = []
  let columns = null, lab = null
  const push = block => { lab = null; blocks.push({ key: 'record_' + blocks.length, ...block }) }
  const addLab = row => {
    if (!lab) { lab = { key: 'record_' + blocks.length, kind: 'labs', rows: [] }; blocks.push(lab) }
    lab.rows.push({ key: 'row_' + lab.rows.length, ...row })
  }
  for (let i = 0; i < lines.length; i++) {
    const line = plain(lines[i])
    const header = pipeColumns(line)
    if (header) { columns = header; continue }
    if (columns && /^\|?\s*:?-{2,}/.test(line)) continue
    if (isTableHeader(line)) {
      // 表头中“参考范围”可能被OCR拆成下一行；只有紧接表头时才合并。
      if (/参考\s*$/.test(line) && lines[i + 1] === '范围') i++
      columns = null
      continue
    }
    const row = parsePipeRow(line, columns) || parseLab(line)
    if (row) {
      if (!row.reference && lines[i + 1] && RANGE.test(lines[i + 1])) row.reference = lines[++i]
      addLab(row)
      continue
    }
    columns = null
    if (SECTION.test(line) || /^【[^】]{1,30}】$/.test(line)) { push({ kind: 'section', text: line }); continue }
    const fields = splitFields(line)
    if (fields) {
      if (fields.prefix) push({ kind: 'paragraph', text: fields.prefix })
      push({ kind: 'fields', fields: fields.fields.map((field, index) => ({ key: 'field_' + index, ...field })) })
      continue
    }
    if (line.length <= 80 && /(?:医院.*(?:报告|病历|单)|(?:检验|检查)报告单|门诊病历|出院小结)$/.test(line)) {
      push({ kind: 'heading', text: line }); continue
    }
    const last = blocks[blocks.length - 1]
    if (last && last.kind === 'paragraph') last.text += '\n' + line
    else push({ kind: 'paragraph', text: line })
  }
  return blocks
}
module.exports = { formatHospitalRecord }

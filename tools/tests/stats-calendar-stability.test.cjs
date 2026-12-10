const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const root=path.resolve(__dirname,'../..'),flush=()=>new Promise(resolve=>setImmediate(resolve))
const first='9007199254740993',second='9007199254740995'
const tap=day=>({currentTarget:{dataset:{day}}})

/** 按真实设备接口返回不同日期的可用设备，验证翻日不改变整月统计口径。 */
function mount(options={}) {
 let definition
 const queries=[],days=[],vitals=[]
 const api={
  fetchVitalTrends:async()=>({metrics:[]}),
  fetchMyDevices:async()=>typeof options.devices==='function'?options.devices():options.devices || [],
  fetchGlucoseSummary:async query=>{
   queries.push({...query})
   if(options.summary)return options.summary(query)
   const calendarMap=query.deviceId?{1:{count:1,level:'c'}}:{1:{count:2,level:'c'},2:{count:4,level:'b'}}
   return {calendarMap,monthRecordDays:Object.keys(calendarMap).length,monthTotal:6,compliance:10,slotStats:[],week:{points:[]}}
  },
  fetchGlucoseDeviceDay:async(date,id)=>{
   days.push({date,id})
   if(options.day)return options.day(date,id)
   const deviceId=date.endsWith('01')?first:second
   return {deviceOptions:[{deviceId}],selectedDeviceId:deviceId,nodes:[{nodeCode:'before_breakfast',glucoseValue:6}]}
  },
  fetchDayMeals:async()=>({meals:[]}),
  fetchVitalsDay:async(date,category,id)=>{
   vitals.push({date,category,id})
   return options.vitals ? options.vitals(date,category,id) : {deviceOptions:[],devices:[]}
  }
 }
 vm.runInNewContext(fs.readFileSync(path.join(root,'pages/stats/stats.js'),'utf8'),{
  Page:value=>definition=value,
  require:name=>name==='../../services/api'?api:name==='../../utils/display'?{}:require(path.resolve(root,'pages/stats',name)),
  wx:{showToast(){}},setTimeout,clearTimeout
 })
 const page={...definition,data:JSON.parse(JSON.stringify(definition.data))}
 page.setData=(values,callback)=>{Object.assign(page.data,values);if(callback)callback()}
 page.drawWeekChart=()=>{}
 Object.assign(page.data,{year:2026,month:12,selectedDay:1,deviceCategoryKey:'GLUCOSE'})
 return{page,queries,days,vitals}
}

test('连续点击已记录日期和空日期，自动切换日设备不改变整月记录标记',async()=>{
 const {page,queries}=mount()
 await page.loadSummary();await flush()
 const original=JSON.stringify(page.data.calendarDays)
 assert.equal(page.data.daySelectedDeviceId,'')
 assert.equal(page.data.glucoseSelectedDeviceId,'')
 for(const day of [2,3,1,2]){
  page.onDayTap(tap(day));await flush()
  assert.equal(JSON.stringify(page.data.calendarDays),original)
  assert.equal(page.data.selectedDay,day)
 }
 assert.ok(queries.every(query=>query.deviceId===undefined))
 assert.equal(page.data.calendarDays.find(day=>day.day===2).count,4)
})

test('日历手动切换设备只改变日明细，血糖视图仍按设备请求统计',async()=>{
 const {page,queries,days}=mount()
 await page.loadSummary();await flush()
 page.onGlucoseDeviceTap({currentTarget:{dataset:{id:first}}});await flush()
 assert.equal(queries.at(-1).deviceId,undefined)
 assert.ok(days.some(day=>day.id===first))
 page.data.activeView='glucose';page.data.glucoseSelectedDeviceId=second
 await page.loadSummary()
 assert.equal(queries.at(-1).deviceId,second)
 await page.onSwitchToCalendar();await flush()
 assert.equal(queries.at(-1).deviceId,undefined)
 assert.equal(page.data.calendarDays.find(day=>day.day===2).count,4)
})

test('快速翻日时旧月历和旧日记录不能覆盖最后选中的日期',async()=>{
 const summaries=[],payloads=[]
 const {page}=mount({summary:query=>new Promise(resolve=>summaries.push({query,resolve})),day:date=>new Promise(resolve=>payloads.push({date,resolve}))})
 page.onDayTap(tap(1));page.onDayTap(tap(2))
 const summary=count=>({calendarMap:{2:{count,level:'b'}},monthRecordDays:1,monthTotal:count,slotStats:[],week:{points:[]}})
 summaries[1].resolve(summary(4));payloads[1].resolve({deviceOptions:[],nodes:[{nodeCode:'before_breakfast',glucoseValue:7}]});await flush()
 summaries[0].resolve(summary(1));payloads[0].resolve({deviceOptions:[],nodes:[{nodeCode:'before_breakfast',glucoseValue:5}]});await flush()
 assert.equal(page.data.selectedDay,2)
 assert.equal(page.data.calendarDays.find(day=>day.day===2).count,4)
 assert.equal(page.data.dayRecords.find(node=>node.id==='before_breakfast').text,'7 mmol/L')
})

test('统计接口保留大整数设备ID原文，不因Number转换查错设备',async()=>{
 const module={exports:{}},calls=[]
 vm.runInNewContext(fs.readFileSync(path.join(root,'services/api.js'),'utf8'),{
  module,require:name=>name==='../utils/request'?{get:(url,data)=>{calls.push({url,data});return Promise.resolve({})}}:name==='../utils/mappers'?{mapSummary:value=>value}:{}
 })
 await module.exports.fetchGlucoseSummary({year:2026,month:12,deviceId:first})
 assert.equal(calls[0].data.deviceId,first)
 await module.exports.fetchGlucoseSummary({year:2026,month:12})
 assert.equal(Object.hasOwn(calls[1].data,'deviceId'),false)
})

test('顶部设备合并去重，选中同一设备时血糖与体征同步，全部设备恢复汇览',async()=>{
 const options=[{deviceId:first,deviceName:'共同设备'},{deviceId:second,deviceName:'仅体征设备'}]
 const {page,days,vitals,queries}=mount({vitals:async(date,category,id)=>({deviceOptions:options,devices:options.filter(d=>!id||d.deviceId===id).map(d=>({...d,fields:[]}))})})
 page.data.deviceCategoryKey='ALL'
 await page.loadSummary();await flush()
 assert.equal(page.data.daySelectedDeviceId,'');assert.equal(page.data.dayDeviceOptions.length,2)
 await page.onDayDeviceTap({currentTarget:{dataset:{id:first}}})
 assert.equal(days.at(-1).id,first);assert.equal(vitals.at(-1).id,first)
 assert.equal(page.data.vitalDevices.length,1);assert.equal(page.data.dayCompleted,1)
 await page.onDayDeviceTap({currentTarget:{dataset:{id:second}}})
 assert.equal(page.data.dayCompleted,0);assert.equal(page.data.dayGlucoseAvg,'--')
 assert.equal(page.data.vitalDevices[0].deviceId,second)
 await page.onDayDeviceTap({currentTarget:{dataset:{id:''}}})
 assert.equal(days.at(-1).id,undefined);assert.equal(vitals.at(-1).id,undefined)
 assert.equal(page.data.daySelectedDeviceId,'');assert.equal(page.data.dayCompleted,1);assert.equal(page.data.vitalDevices.length,2)
 assert.equal(queries.length,1)
})

test('所选设备无其它体征时，拒绝接口回退的其它设备数据和概览',async()=>{
 const {page}=mount({vitals:async()=>({deviceOptions:[{deviceId:second}],devices:[{deviceId:second,fields:[]}],overview:{deviceCount:1,sampleCount:10,metricKinds:3}})})
 page.data.deviceCategoryKey='ALL'
 await page.loadSummary();await flush()
 await page.onDayDeviceTap({currentTarget:{dataset:{id:first}}})
 assert.equal(page.data.vitalDevices.length,0)
 assert.equal(page.data.vitalOverview.deviceCount,0);assert.equal(page.data.vitalOverview.sampleCount,0)
 assert.equal(page.data.dayCompleted,1)
})

test('快速切换统一设备时，较晚返回的旧设备不能覆盖血糖或其它体征',async()=>{
 const glucose=[],vitals=[],devices=[{deviceId:first},{deviceId:second}]
 const {page}=mount({day:(date,id)=>new Promise(resolve=>glucose.push({id,resolve})),vitals:(date,category,id)=>new Promise(resolve=>vitals.push({id,resolve}))})
 page.data.deviceCategoryKey='ALL';page.data.dayDeviceOptions=devices
 const firstLoad=page.onDayDeviceTap({currentTarget:{dataset:{id:first}}})
 const secondLoad=page.onDayDeviceTap({currentTarget:{dataset:{id:second}}})
 const finish=(index,value)=>{
  glucose[index].resolve({deviceOptions:devices,nodes:[{nodeCode:'before_breakfast',glucoseValue:value}]})
  vitals[index].resolve({deviceOptions:devices,devices:[{deviceId:vitals[index].id,fields:[]}]})
 }
 finish(1,7);await secondLoad;finish(0,5);await firstLoad
 assert.equal(page.data.daySelectedDeviceId,second)
 assert.equal(page.data.dayRecords.find(node=>node.id==='before_breakfast').text,'7 mmol/L')
 assert.equal(page.data.vitalDevices[0].deviceId,second)
})

test('当天没数据的已绑定设备仍显示，选中后为空也不能移除其他名称',async()=>{
 const devices=[{id:first,deviceName:'血糖仪',deviceCategory:'BGM'},
  {id:second,deviceName:'无当日记录的手表',deviceCategory:'WATCH'},
  {id:'scale',deviceName:'无当日记录的体脂秤',deviceCategory:'SCALE'}]
 const {page}=mount({devices});page.data.deviceCategoryKey='ALL'
 await page.loadBoundDeviceOptions();await page.loadSummary();await flush()
 assert.equal(page.data.dayDeviceOptions.length,3)
 await page.onDayDeviceTap({currentTarget:{dataset:{id:second}}})
 assert.equal(page.data.dayDeviceOptions.length,3)
 assert.equal(page.data.dayCompleted,0);assert.equal(page.data.vitalDevices.length,0)
 page.selectDeviceCategory('WATCH');await flush()
 assert.equal(page.data.dayDeviceOptions.length,1);assert.equal(page.data.dayDeviceOptions[0].deviceId,second)
 page.selectDeviceCategory('ALL');await flush();assert.equal(page.data.dayDeviceOptions.length,3)
})

test('筛选接口只返回当前设备选项时，顶部仍保留同一天其他已知设备',async()=>{
 const devices=[{deviceId:first},{deviceId:second}]
 const {page}=mount({day:async(date,id)=>({deviceOptions:id?devices.filter(d=>d.deviceId===id):devices,nodes:[]})})
 await page.loadSummary();await flush();assert.equal(page.data.dayDeviceOptions.length,2)
 await page.onDayDeviceTap({currentTarget:{dataset:{id:first}}})
 assert.equal(page.data.dayDeviceOptions.length,2)
 await page.onDayDeviceTap({currentTarget:{dataset:{id:second}}})
 assert.equal(page.data.dayDeviceOptions.length,2)
})

test('离开页面后旧设备目录不回填，新日期也不混入上一天的历史选项',async()=>{
 let resolve;const {page}=mount({devices:()=>new Promise(done=>{resolve=done})})
 const task=page.loadBoundDeviceOptions();page.onHide();resolve([{id:'old-user-device'}]);await task
 assert.equal(page.data.dayDeviceOptions.length,0)
 await page.loadSummary();await flush();assert.equal(page.data.dayDeviceOptions[0].deviceId,first)
 page.data.selectedDay=2;page.refreshDayDeviceOptions();assert.equal(page.data.dayDeviceOptions.length,0)
})

test('血糖视图展示完整绑定设备和全部设备，不因所选日无记录而缩短',async()=>{
 const {page,queries}=mount({devices:[{id:first,deviceName:'设备一'},{id:second,deviceName:'其它日期有数据的设备'}]})
 await page.loadBoundDeviceOptions();await page.onSwitchToGlucose();await flush()
 assert.equal(page.data.glucoseViewDeviceOptions.length,2)
 assert.equal(page.data.glucoseSelectedDeviceId,'');assert.equal(queries.at(-1).deviceId,undefined)
 page.onGlucoseDeviceTap({currentTarget:{dataset:{id:second}}});await flush()
 assert.equal(queries.at(-1).deviceId,second);assert.equal(page.data.glucoseSelectedDeviceId,second)
 assert.equal(page.data.glucoseViewDeviceOptions.length,2)
 page.onGlucoseDeviceTap({currentTarget:{dataset:{id:''}}});await flush()
 assert.equal(queries.at(-1).deviceId,undefined);assert.equal(page.data.glucoseSelectedDeviceId,'')
})

test('日历当天设备和血糖统计设备互不覆盖，返回日历恢复整月口径',async()=>{
 const {page,queries}=mount({devices:[{id:first},{id:second}]})
 await page.loadBoundDeviceOptions();await page.loadSummary();await flush()
 await page.onDayDeviceTap({currentTarget:{dataset:{id:first}}})
 await page.onSwitchToGlucose();await flush()
 page.onGlucoseDeviceTap({currentTarget:{dataset:{id:second}}});await flush()
 await page.onSwitchToCalendar();await flush()
 assert.equal(page.data.daySelectedDeviceId,first);assert.equal(page.data.glucoseSelectedDeviceId,second)
 assert.equal(queries.at(-1).deviceId,undefined)
 assert.equal(page.data.calendarDays.find(day=>day.day===2).count,4)
})

test('血糖视图过期设备选项不能覆盖新日期，隐藏后也不回填',async()=>{
 const pending=[],{page}=mount({day:date=>new Promise(resolve=>pending.push({date,resolve}))})
 page.data.activeView='glucose'
 const old=page.refreshGlucoseDeviceOptions();page.data.selectedDay=2
 const current=page.refreshGlucoseDeviceOptions()
 pending[1].resolve({deviceOptions:[{deviceId:second}]});await current
 pending[0].resolve({deviceOptions:[{deviceId:first}]});await old
 assert.equal(page.data.glucoseViewDeviceOptions.length,1)
 assert.equal(page.data.glucoseViewDeviceOptions[0].deviceId,second)
 const hidden=page.refreshGlucoseDeviceOptions();page.onHide()
 pending[2].resolve({deviceOptions:[{deviceId:'late'}]});await hidden
 assert.equal(page.data.glucoseViewDeviceOptions.length,1)
})

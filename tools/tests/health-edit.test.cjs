const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const root=path.resolve(__dirname,'../..')
const flush=async()=>{for(let i=0;i<25;i++)await Promise.resolve()}
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}}
const person={nickname:'糖友',communityKey:'u1',gender:2,birthDate:'1990-06-15',birthPrecision:1,age:36,height:170,weight:65,residence:'杭州',occupation:'教师',bloodType:2,diabetesType:'2 型糖尿病',confirmDate:'2021-06',medication:'',exercise:'',targetFasting:6,targetPostprandial:8}
function harness(overrides={}) {
 const state={token:'one',calls:[],toasts:[],saved:[],timers:[],navs:[]}
 const wx={showToast:o=>state.toasts.push(o),navigateBack:()=>state.navs.push('back')}
 const api={fetchMe:async()=>({...person}),updateProfile:async()=>({updated:true}),saveHealthProfile:async()=>({updated:true}),...overrides}
 const calls=Object.fromEntries(Object.entries(api).map(([key,fn])=>[key,(...args)=>{state.calls.push({key,args});return fn(...args)}]))
 const deps={'../../services/api':calls,'../../utils/storage':{getUserInfo:()=>({...person}),saveUserInfo:me=>state.saved.push(me)},'../../utils/display':{applyDisplayToCurrentPage(){}},'../../utils/request':{getToken:()=>state.token},'../../utils/mappers':require('../../utils/mappers'),'../../utils/profile-medications':require('../../utils/profile-medications'),'../../utils/birth-date':require('../../utils/birth-date')}
 let def;vm.runInNewContext(fs.readFileSync(path.join(root,'pages/health-edit/health-edit.js'),'utf8'),{Page:x=>def=x,wx,require:key=>{assert.ok(deps[key],key);return deps[key]},setTimeout:fn=>{state.timers.push(fn);return state.timers.length},clearTimeout(){}})
 const p={...def,data:JSON.parse(JSON.stringify(def.data)),setData:patch=>Object.assign(p.data,patch)};p.onLoad();p.onShow()
 return{p,state,wx}
}

test('新页注册在app.json且与个人信息页完全独立',()=>{
 const app=JSON.parse(fs.readFileSync(path.join(root,'app.json'),'utf8'))
 assert.ok(app.pages.includes('pages/health-edit/health-edit'))
 const template=fs.readFileSync(path.join(root,'pages/health-edit/health-edit.wxml'),'utf8')
 assert.match(template,/<birth-date-field/)
 assert.match(template,/mode="date" fields="month"/)
 assert.match(template,/class="calendar-icon"/)
 const source=fs.readFileSync(path.join(root,'pages/health-edit/health-edit.js'),'utf8')
 assert.equal(source.includes('patchHealthProfile'),false)
})

test('保存时显式提交新字段、透传未暴露的目标值，有生日不提交age',async()=>{
 const {p,state}=harness();await flush()
 await p.onSave()
 const payload=state.calls.find(c=>c.key==='saveHealthProfile').args[0]
 assert.equal(payload.birthDate,'1990-06-15')
 assert.equal(payload.bloodType,2)
 assert.equal(payload.residence,'杭州')
 assert.equal(payload.occupation,'教师')
 assert.equal(payload.height,170)
 assert.equal(payload.weight,65)
 assert.equal(payload.diagnosedYm,'2021-06')
 assert.equal(payload.diabetesType,2)
 assert.equal(payload.targetFasting,6)
 assert.equal(payload.targetPostprandial,8)
 assert.equal(Object.hasOwn(payload,'age'),false)
 assert.equal(state.calls.find(c=>c.key==='updateProfile').args[0].gender,2)
 p.onUnload()
})

test('老账号只有age没有生日时带回旧年龄，不被空串清空',async()=>{
 const {p,state}=harness({fetchMe:async()=>({...person,birthDate:'',birthPrecision:0,age:30})});await flush()
 assert.equal(p.data.ageText,'30')
 await p.onSave()
 const payload=state.calls.find(c=>c.key==='saveHealthProfile').args[0]
 assert.equal(Object.hasOwn(payload,'birthDate'),false)
 assert.equal(payload.age,30);p.onUnload()
})

test('显式清空生日提交空串，年龄展示同时清空',async()=>{
 const {p,state}=harness();await flush()
 p.onBirthChange({detail:{value:'',precision:0}})
 assert.equal(p.data.ageText,'')
 await p.onSave()
 assert.equal(state.calls.find(c=>c.key==='saveHealthProfile').args[0].birthDate,'');p.onUnload()
})

test('生日支持年月精度，未来或非法日期拦截提交',async()=>{
 const {p,state}=harness();await flush()
 p.onBirthChange({detail:{value:'1990-06',precision:0}})
 assert.match(p.data.ageText,/^\d+$/)
 await p.onSave()
 assert.equal(state.calls.find(c=>c.key==='saveHealthProfile').args[0].birthDate,'1990-06')
 const count=state.calls.length
 p.onBirthChange({detail:{value:'2999-01-01',precision:1}})
 await p.onSave();assert.equal(state.calls.length,count);assert.match(state.toasts.at(-1).title,/今天/)
 p.onUnload()
})

test('性别与血型picker写入对应域，居住地职业按文本提交',async()=>{
 const {p,state}=harness();await flush()
 p.onGenderChange({detail:{value:'1'}})
 p.onBloodTypeChange({detail:{value:'4'}})
 p.onField({currentTarget:{dataset:{key:'residence'}},detail:{value:'  宁波  '}})
 p.onField({currentTarget:{dataset:{key:'occupation'}},detail:{value:'护士'}})
 await p.onSave()
 const payload=state.calls.find(c=>c.key==='saveHealthProfile').args[0]
 assert.equal(payload.bloodType,4);assert.equal(payload.residence,'宁波');assert.equal(payload.occupation,'护士')
 assert.equal(state.calls.find(c=>c.key==='updateProfile').args[0].gender,1);p.onUnload()
})

test('男性不可选妊娠糖尿病，切到男性自动清空，历史组合保存前拦截',async()=>{
 const {p,state}=harness();await flush()
 // 女性可以选妊娠糖尿病
 p.onGenderChange({detail:{value:'2'}})
 p.onDiabetesChange({detail:{value:'3'}})
 assert.equal(p.data.diabetesIndex,3)
 // 切到男性：同步清空并提示
 p.onGenderChange({detail:{value:'1'}})
 assert.equal(p.data.diabetesIndex,0)
 assert.match(state.toasts.at(-1).title,/妊娠/)
 // 男性直接选妊娠：拦截
 p.onDiabetesChange({detail:{value:'3'}})
 assert.equal(p.data.diabetesIndex,0)
 assert.match(state.toasts.at(-1).title,/妊娠/)
 // 历史数据兜底：保存前拦截，不发请求
 p.setData({diabetesIndex:3})
 await p.onSave()
 assert.equal(state.calls.filter(c=>c.key!=='fetchMe').length,0)
 assert.match(state.toasts.at(-1).title,/妊娠/)
 p.onUnload()
})

test('身高体重越界拦截提交',async()=>{
 const {p,state}=harness();await flush()
 p.onField({currentTarget:{dataset:{key:'height'}},detail:{value:'300'}})
 await p.onSave();assert.equal(state.calls.filter(c=>c.key!=='fetchMe').length,0);assert.match(state.toasts.at(-1).title,/身高/)
 p.onField({currentTarget:{dataset:{key:'height'}},detail:{value:'170'}})
 p.onField({currentTarget:{dataset:{key:'weight'}},detail:{value:'10'}})
 await p.onSave();assert.equal(state.calls.filter(c=>c.key!=='fetchMe').length,0);assert.match(state.toasts.at(-1).title,/体重/);p.onUnload()
})

test('运动习惯可回填、编辑保存和清空，迟到资料不覆盖已输入内容',async()=>{
 const {p,state}=harness({fetchMe:async()=>({...person,exercise:'每周散步三次'})});await flush()
 assert.equal(p.data.form.exercise,'每周散步三次')
 p.onField({currentTarget:{dataset:{key:'exercise'}},detail:{value:'周末骑行，每次40分钟'}})
 await p.onSave();assert.equal(state.calls.find(call=>call.key==='saveHealthProfile').args[0].exerciseHabit,'周末骑行，每次40分钟')
 p.onField({currentTarget:{dataset:{key:'exercise'}},detail:{value:''}})
 await p.onSave();assert.equal(state.calls.filter(call=>call.key==='saveHealthProfile').at(-1).args[0].exerciseHabit,'')
 p.onUnload()
 const late=deferred(),second=harness({fetchMe:()=>late.promise})
 second.p.onField({currentTarget:{dataset:{key:'exercise'}},detail:{value:'自行填写的运动记录'}})
 late.resolve({...person,exercise:'服务器旧记录'});await flush()
 assert.equal(second.p.data.form.exercise,'自行填写的运动记录');second.p.onUnload()
})

test('其他胰岛素与已选药物、其他用药一并保存，再次回填仍可编辑',async()=>{
 const {p,state}=harness();await flush()
 p.onMedicationTap({currentTarget:{dataset:{name:'二甲双胍'}}})
 p.onOtherMedication();p.onOtherMedicationInput({detail:{value:'原有自填记录'}})
 p.onOtherInsulin()
 await p.onSave();assert.equal(state.calls.some(call=>call.key==='saveHealthProfile'),false)
 assert.match(state.toasts.at(-1).title,/请填写其他胰岛素/)
 p.onOtherInsulinInput({detail:{value:'自填名称甲；自填名称乙'}})
 await p.onSave()
 const medication=state.calls.find(call=>call.key==='saveHealthProfile').args[0].medication
 assert.ok(medication.includes('二甲双胍'));assert.ok(medication.includes('原有自填记录'))
 assert.ok(medication.includes('其他胰岛素：自填名称甲'));assert.ok(medication.includes('其他胰岛素：自填名称乙'))
 p.onUnload()
 const next=harness({fetchMe:async()=>({...person,medication})});await flush()
 assert.equal(next.p.data.otherInsulinEnabled,true)
 assert.equal(next.p.data.otherInsulin,'自填名称甲；自填名称乙')
 assert.equal(next.p.data.otherMedication,'原有自填记录')
 assert.ok(next.p.data.selectedMedications.includes('二甲双胍'))
 next.p.onOtherInsulin();await next.p.onSave()
 const updated=next.state.calls.find(call=>call.key==='saveHealthProfile').args[0].medication
 assert.equal(updated.includes('其他胰岛素：'),false)
 assert.ok(updated.includes('二甲双胍'));assert.ok(updated.includes('原有自填记录'));next.p.onUnload()
})

test('其他胰岛素迟到资料不覆盖手动输入，换账号清除旧用药选项',async()=>{
 const late=deferred(),{p,state}=harness({fetchMe:()=>late.promise})
 p.onOtherInsulin();p.onOtherInsulinInput({detail:{value:'当前输入'}})
 late.resolve({...person,medication:'其他胰岛素：旧记录'});await flush()
 assert.equal(p.data.otherInsulin,'当前输入')
 state.token='two';p.onShow()
 assert.equal(p.data.otherInsulin,'');assert.equal(p.data.otherInsulinEnabled,false)
 assert.equal(p.data.selectedMedications.length,0);p.onUnload()
})

test('其他胰岛素仍受合计256字限制，历史自由文本不推断为胰岛素',async()=>{
 const {p,state}=harness({fetchMe:async()=>({...person,medication:'历史未知药名 每日2次'})});await flush()
 assert.equal(p.data.otherInsulinEnabled,false)
 const original=p.data.form.medication
 p.onOtherInsulin();p.onOtherInsulinInput({detail:{value:'甲'.repeat(256)}})
 assert.equal(p.data.otherInsulin,'')
 assert.equal(p.data.form.medication,original)
 assert.match(state.toasts.at(-1).title,/256/);p.onUnload()
})

test('确诊年月使用日期选择并保存YYYY-MM，未来月份无效且可清空',async()=>{
 const {p,state}=harness();await flush()
 p.onDiagnosisChange({detail:{value:'2022-03'}});assert.equal(p.data.form.confirmDate,'2022-03')
 p.onDiagnosisChange({detail:{value:'2999-01'}});assert.equal(p.data.form.confirmDate,'2022-03')
 await p.onSave();assert.equal(state.calls.find(c=>c.key==='saveHealthProfile').args[0].diagnosedYm,'2022-03')
 p.onClearDiagnosis();assert.equal(p.data.form.confirmDate,'');p.onUnload()
})

test('常见用药多选加其他按原字段保存，切换类型不清空药物',async()=>{
 const {p,state}=harness();await flush()
 const choose=name=>p.onMedicationTap({currentTarget:{dataset:{name}}})
 choose('二甲双胍');choose('甘精胰岛素');p.onOtherMedication();p.onOtherMedicationInput({detail:{value:'自填药物'}})
 p.onDiabetesChange({detail:{value:'1'}})
 await p.onSave();const payload=state.calls.find(c=>c.key==='saveHealthProfile').args[0]
 assert.equal(payload.diabetesType,1)
 assert.ok(payload.medication.includes('二甲双胍'));assert.ok(payload.medication.includes('甘精胰岛素'));assert.ok(payload.medication.includes('自填药物'))
 choose('二甲双胍');assert.ok(!p.data.form.medication.includes('二甲双胍'));p.onUnload()
})

test('旧用药自由文本及剂量不改写，初始请求迟到不覆盖已选药或其他输入状态',async()=>{
 const original='二甲双胍 每日2次；自定义记录',existing=harness({fetchMe:async()=>({...person,medication:original})});await flush()
 assert.equal(existing.p.data.otherMedicationEnabled,true);await existing.p.onSave()
 assert.equal(existing.state.calls.find(c=>c.key==='saveHealthProfile').args[0].medication,original);existing.p.onUnload()
 const slow=deferred(),{p}=harness({fetchMe:()=>slow.promise})
 p.onOtherMedication();slow.resolve({...person,medication:'二甲双胍'});await flush()
 assert.equal(p.data.otherMedicationEnabled,true);assert.equal(p.data.selectedMedications.length,0);p.onUnload()
})

test('任一接口失败提示重试并复位保存态，不返回上一页',async()=>{
 const {p,state}=harness({updateProfile:async()=>{throw Error('网络异常')}});await flush()
 await p.onSave()
 assert.equal(p.data.saving,false)
 assert.equal(state.toasts.at(-1).title,'网络异常')
 assert.equal(state.navs.length,0);p.onUnload()
})

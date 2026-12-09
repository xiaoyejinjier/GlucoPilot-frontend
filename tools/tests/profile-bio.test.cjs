const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')

function harness() {
 const state={token:'one',sent:[],backs:[],listeners:new Map()}
 const channel={on:(name,fn)=>state.listeners.set(name,fn),off:name=>state.listeners.delete(name),emit:(name,value)=>state.sent.push({name,value})}
 let definition
 vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../pages/profile-bio/profile-bio.js'),'utf8'),{
  Page:value=>definition=value,
  require:name=>name.endsWith('/request')?{getToken:()=>state.token}:{applyDisplayToCurrentPage(){}},
  wx:{navigateBack:options=>state.backs.push(options)}
 })
 const p={...definition,data:{...definition.data},getOpenerEventChannel:()=>channel,setData:values=>Object.assign(p.data,values)}
 p.onLoad();p.onShow()
 return{p,state,init:bio=>state.listeners.get('initBio')({bio})}
}

test('签名编辑接收原文，实时计数且限制160字，完成只回传一次',()=>{
 const {p,state,init}=harness()
 p.onDone();assert.equal(state.sent.length,0)
 init('已有签名');assert.equal(p.data.bio,'已有签名');assert.equal(p.data.ready,true)
 p.onInput({detail:{value:'糖'.repeat(161)}});assert.equal(p.data.bio.length,160)
 init('迟到初始值');assert.equal(p.data.bio.length,160)
 p.onDone();p.onDone();assert.equal(state.sent.length,1);assert.equal(state.backs.length,1)
 assert.equal(state.sent[0].name,'bioUpdated');assert.equal(state.sent[0].value.bio.length,160)
 p.onUnload();assert.equal(state.listeners.size,0)
})

test('可以清空签名，未点完成就返回不回传草稿',()=>{
 const cleared=harness();cleared.init('原签名');cleared.p.onInput({detail:{value:''}});cleared.p.onDone()
 assert.equal(cleared.state.sent[0].value.bio,'')
 const cancelled=harness();cancelled.init('原签名');cancelled.p.onInput({detail:{value:'未确认的修改'}});cancelled.p.onUnload()
 assert.equal(cancelled.state.sent.length,0)
})

test('编辑期间切换账号清空草稿，旧账号不能继续完成或接受初始化',()=>{
 const {p,state,init}=harness();init('本人隐私');state.token='two';p.onShow()
 assert.equal(p.data.bio,'');assert.equal(p.data.ready,false);assert.equal(state.backs.length,1)
 init('迟到隐私');p.onInput({detail:{value:'旧账号草稿'}});p.onDone()
 assert.equal(p.data.bio,'');assert.equal(state.sent.length,0);p.onUnload()
})

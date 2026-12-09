const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const root=path.resolve(__dirname,'../..')
const flush=async()=>{for(let i=0;i<25;i++)await Promise.resolve()}
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}}
const birth=require('../../utils/birth-date')
const today=()=>birth.todayISO()
// 个人信息页只处理 profile 域 + 出生年月；健康字段已迁到 pages/health-edit
const person={communityKey:'u1',nickname:'糖友',avatarUrl:'https://example.invalid/old.png',avatarText:'糖',phone:'',bio:'',birthDate:'',birthPrecision:0,age:''}
function harness(overrides={}) {
 const state={token:'one',calls:[],toasts:[],saved:[],timers:[],navs:[]}
 const wx={chooseMedia:o=>o.success({tempFiles:[{tempFilePath:'wxfile://new-avatar.jpg',size:100}]}),showToast:o=>state.toasts.push(o),navigateBack:()=>state.navs.push('back'),navigateTo:o=>{state.navs.push(o);if(o.complete)o.complete()}}
 const api={fetchMe:async()=>({...person}),updateProfile:async()=>({updated:true}),patchHealthProfile:async()=>({updated:true}),...overrides}
 const calls=Object.fromEntries(Object.entries(api).map(([key,fn])=>[key,(...args)=>{state.calls.push({key,args});return fn(...args)}]))
 const media={BIZ_TYPE:{AVATAR:1},MAX_IMAGE_BYTES:5242880,uploadMediaFile:async(...args)=>{state.calls.push({key:'upload',args});return overrides.upload?overrides.upload(...args):{id:'101',fileUrl:'https://example.invalid/registered.png'}}}
 const deps={'../../services/api':calls,'../../utils/storage':{getUserInfo:()=>({...person}),saveUserInfo:me=>state.saved.push(me)},'../../utils/display':{applyDisplayToCurrentPage(){}},'../../utils/media':media,'../../utils/request':{getToken:()=>state.token},'../../utils/birth-date':birth}
 let def;vm.runInNewContext(fs.readFileSync(path.join(root,'pages/profile-edit/profile-edit.js'),'utf8'),{Page:x=>def=x,wx,require:key=>{assert.ok(deps[key],key);return deps[key]},setTimeout:fn=>{state.timers.push(fn);return state.timers.length},clearTimeout(){}})
 const p={...def,data:JSON.parse(JSON.stringify(def.data)),setData:patch=>Object.assign(p.data,patch)};p.onLoad();p.onShow()
 return{p,state,wx}
}

test('个人信息页不再直连健康档案全量接口',()=>{
 const source=fs.readFileSync(path.join(root,'pages/profile-edit/profile-edit.js'),'utf8')
 assert.equal(source.includes('saveHealthProfile'),false)
 assert.equal(source.includes('patchHealthProfile'),true)
 const template=fs.readFileSync(path.join(root,'pages/profile-edit/profile-edit.wxml'),'utf8')
 assert.equal(template.includes('data-key="height"'),false)
 assert.equal(template.includes('data-key="weight"'),false)
 assert.match(template,/<birth-date-field/)
 assert.match(template,/bind:change="onBirthChange"/)
})

test('生日通过PATCH单独保存，不触碰健康档案其他字段',async()=>{
 const {p,state}=harness();await flush()
 p.onBirthChange({detail:{value:'1990-06-15',precision:1}})
 assert.equal(p.data.birthDate,'1990-06-15')
 assert.equal(p.data.ageText,String(birth.computeAge('1990-06-15',1,today())))
 await p.onSave()
 const patch=state.calls.find(c=>c.key==='patchHealthProfile').args[0]
 assert.equal(patch.birthDate,'1990-06-15')
 assert.deepEqual(Object.keys(patch),['birthDate'])
 assert.equal(state.calls.some(c=>c.key==='saveHealthProfile'),false)
 p.onUnload()
})

test('未改生日不提交PATCH，清空生日提交空串并清掉年龄展示',async()=>{
 const {p,state}=harness({fetchMe:async()=>({...person,birthDate:'1990-06-15',birthPrecision:1,age:36})});await flush()
 assert.equal(p.data.birthDate,'1990-06-15')
 assert.equal(p.data.ageText,String(birth.computeAge('1990-06-15',1,today())))
 await p.onSave();assert.equal(state.calls.some(c=>c.key==='patchHealthProfile'),false)
 p.onBirthChange({detail:{value:'',precision:0}})
 assert.equal(p.data.ageText,'')
 await p.onSave();assert.equal(state.calls.find(c=>c.key==='patchHealthProfile').args[0].birthDate,'')
 p.onUnload()
})

test('未来或非法生日拦截提交，不发任何请求',async()=>{
 const {p,state}=harness();await flush()
 p.onBirthChange({detail:{value:'2999-01-01',precision:1}})
 await p.onSave();assert.equal(state.calls.filter(c=>c.key!=='fetchMe').length,0);assert.match(state.toasts.at(-1).title,/今天/)
 p.onBirthChange({detail:{value:'1990-02-30',precision:1}})
 await p.onSave();assert.equal(state.calls.filter(c=>c.key!=='fetchMe').length,0);assert.match(state.toasts.at(-1).title,/正确的日期/)
 p.onUnload()
})

test('头像走AVATAR上传登记，阻止提前保存，资料只提交登记返回的地址',async()=>{
 const upload=deferred(),{p,state}=harness({upload:()=>upload.promise});await flush()
 const task=p.onChooseAvatar();await flush();assert.equal(p.data.uploadingAvatar,true);assert.equal(p.data.avatarPreview,'wxfile://new-avatar.jpg')
 await p.onSave();assert.equal(state.calls.filter(c=>c.key==='updateProfile').length,0)
 upload.resolve({id:'101',fileUrl:'https://example.invalid/registered.png'});await task
 assert.equal(p.data.uploadingAvatar,false);assert.equal(p.data.avatarPreview,'');assert.equal(state.calls.find(c=>c.key==='upload').args[0],1)
 await p.onSave();assert.equal(state.calls.find(c=>c.key==='updateProfile').args[0].avatarUrl,'https://example.invalid/registered.png');p.onUnload()
})

test('手机号行进入绑定面板，返回只刷新号码且保留未保存资料',async()=>{
 let phone='';const {p,state}=harness({fetchMe:async()=>({...person,phone})});await flush()
 p.onField({currentTarget:{dataset:{key:'nickname'}},detail:{value:'未保存昵称'}})
 p.onBindPhone();assert.match(state.navs[0].url,/account-security.*bind=phone/)
 p.onHide();phone='13800000000';p.onShow();await flush()
 assert.equal(p.data.form.phone,phone);assert.equal(p.data.form.nickname,'未保存昵称');p.onUnload()
})

test('绑定页面仅在显式phone入口自动展开，不自动发送验证码',()=>{
 let page
 vm.runInNewContext(fs.readFileSync(path.join(root,'pages/account-security/account-security.js'),'utf8'),{Page:value=>page=value,require:()=>({})})
 const instance={...page,data:{...page.data},setData(values){Object.assign(this.data,values)}}
 instance.onLoad({});assert.equal(instance.data.panel,false)
 instance.onLoad({bind:'phone'});assert.equal(instance.data.panel,true);assert.equal(instance.data.emailPanel,false)
 assert.equal(instance.data.smsCooldown,0);assert.equal(instance.data.newPhone,'')
 const template=fs.readFileSync(path.join(root,'pages/profile-edit/profile-edit.wxml'),'utf8')
 assert.match(template,/class="form-item profile-link" bindtap="onBindPhone"/)
})

test('未修改头像不重提旧URL，清空头像明确提交空串',async()=>{
 const {p,state}=harness();await flush();await p.onSave()
 assert.equal(Object.hasOwn(state.calls.find(c=>c.key==='updateProfile').args[0],'avatarUrl'),false)
 p.onClearAvatar();await p.onSave();assert.equal(state.calls.filter(c=>c.key==='updateProfile').at(-1).args[0].avatarUrl,'');p.onUnload()
})

test('个性签名作为本人资料保存，电话号码展示不通过资料接口修改',async()=>{
 const {p,state}=harness();await flush()
 p.onField({currentTarget:{dataset:{key:'bio'}},detail:{value:'  认真记录每一天  '}})
 p.setData({form:{...p.data.form,phone:'13800000000'}});await p.onSave()
 const payload=state.calls.find(c=>c.key==='updateProfile').args[0]
 assert.equal(payload.bio,'认真记录每一天');assert.equal(Object.hasOwn(payload,'phone'),false);p.onUnload()
})

test('独立签名编辑回填草稿，保留其它修改，点击保存资料才提交',async()=>{
 const {p,state}=harness();await flush()
 p.onField({currentTarget:{dataset:{key:'nickname'}},detail:{value:'新昵称'}})
 p.onEditBio();const nav=state.navs[0],sent=[]
 assert.match(nav.url,/profile-bio/);assert.equal(nav.url.includes('bio='),false)
 nav.success({eventChannel:{emit:(...args)=>sent.push(args)}})
 assert.equal(sent[0][0],'initBio');assert.equal(sent[0][1].bio,'')
 nav.events.bioUpdated({bio:'认真记录每一天'})
 p.fill({...person,bio:'服务端原签名'})
 assert.equal(p.data.form.bio,'认真记录每一天');assert.equal(p.data.form.nickname,'新昵称')
 assert.equal(state.calls.some(c=>c.key==='updateProfile'),false)
 await p.onSave()
 const payload=state.calls.find(c=>c.key==='updateProfile').args[0]
 assert.equal(payload.bio,'认真记录每一天');assert.equal(payload.nickname,'新昵称');p.onUnload()
})

test('签名取消不改变资料，旧编辑会话和换账号后的回填均无效',async()=>{
 const {p,state}=harness();await flush()
 p.onEditBio();const old=state.navs.at(-1)
 assert.equal(p.data.form.bio,'')
 p.onEditBio();const latest=state.navs.at(-1)
 old.events.bioUpdated({bio:'旧会话'});assert.equal(p.data.form.bio,'')
 latest.events.bioUpdated({bio:'本次签名'});assert.equal(p.data.form.bio,'本次签名')
 state.token='two';p.onShow();await flush()
 latest.events.bioUpdated({bio:'旧账号隐私'});assert.equal(p.data.form.bio,'')
 p.onUnload();latest.events.bioUpdated({bio:'销毁后内容'});assert.equal(p.data.form.bio,'')
})

test('MinIO私有桶的稳定头像路径可以保存，临时显示地址不替代登记身份',async()=>{
 const {p,state}=harness({upload:async()=>({id:'101',fileUrl:'/api/v1/media-files/avatars/101'})});await flush()
 await p.onChooseAvatar();assert.equal(p.data.form.avatarUrl,'/api/v1/media-files/avatars/101');assert.equal(p.data.avatarPreview,'')
 await p.onSave();assert.equal(state.calls.find(c=>c.key==='updateProfile').args[0].avatarUrl,'/api/v1/media-files/avatars/101');p.onUnload()
})
test('头像上传失败保留原图，取消或不合法返回不提交手机路径',async()=>{
 const {p,state}=harness({upload:async()=>{throw Error('对象存储暂不可用')}});await flush();await p.onChooseAvatar()
 assert.equal(p.data.form.avatarUrl,person.avatarUrl);assert.equal(p.data.avatarPreview,'');assert.equal(p.data.uploadingAvatar,false);assert.match(state.toasts.at(-1).title,/对象存储/)
 await p.onSave();assert.equal(Object.hasOwn(state.calls.find(c=>c.key==='updateProfile').args[0],'avatarUrl'),false);p.onUnload()
 const invalid=harness({upload:async()=>({fileUrl:'wxfile://local.jpg'})});await flush();await invalid.p.onChooseAvatar();assert.equal(invalid.p.data.form.avatarUrl,person.avatarUrl);invalid.p.onUnload()
})
test('换账号或页面销毁后迟到头像不能回填，后续资料保存和导航也隔离',async()=>{
 const slow=deferred(),{p,state}=harness({upload:()=>slow.promise});await flush();const task=p.onChooseAvatar();await flush()
 const option=state.calls.find(c=>c.key==='upload').args[2];assert.equal(option.isCurrent(),true)
 state.token='two';assert.equal(option.isCurrent(),false);p.onShow();await flush()
 slow.resolve({fileUrl:'https://example.invalid/old-user-upload.png'});await task;assert.notEqual(p.data.form.avatarUrl,'https://example.invalid/old-user-upload.png')
 const another=deferred(),gone=harness({upload:()=>another.promise});await flush();const pending=gone.p.onChooseAvatar();await flush();gone.p.onUnload();another.resolve({fileUrl:'https://example.invalid/leaked.png'});await pending;assert.notEqual(gone.p.data.form.avatarUrl,'https://example.invalid/leaked.png');p.onUnload()
})
test('初始资料迟到不会覆盖已编辑昵称、刚上传头像或已选生日',async()=>{
 const load=deferred(),{p}=harness({fetchMe:()=>load.promise})
 p.onField({currentTarget:{dataset:{key:'nickname'}},detail:{value:'新的昵称'}});await p.onChooseAvatar()
 p.onBirthChange({detail:{value:'1990-06-15',precision:1}})
 load.resolve({...person,nickname:'服务器原昵称',birthDate:'1980-01-01',birthPrecision:1,age:46});await flush()
 assert.equal(p.data.form.nickname,'新的昵称');assert.equal(p.data.form.avatarUrl,'https://example.invalid/registered.png')
 assert.equal(p.data.birthDate,'1990-06-15');p.onUnload()
})
test('头像上传链路在账号改变后停止登记，不能用新账号登记旧文件',async()=>{
 let current=true;const calls=[],put=deferred(),mod={exports:{}}
 const bytes=new Uint8Array([0xff,0xd8,0xff,1]).buffer
 const wx={getFileSystemManager:()=>({readFile:o=>o.success({data:bytes})}),request:o=>{calls.push('put');put.promise.then(()=>o.success({statusCode:200}))}}
 const api={createMediaUploadCredential:async()=>{calls.push('credential');return{uploadUrl:'https://example.invalid/signed',storageKey:'old-key'}},registerMediaFile:async()=>{calls.push('register');return{}}}
 vm.runInNewContext(fs.readFileSync(path.join(root,'utils/media.js'),'utf8'),{module:mod,require:()=>api,wx,Uint8Array})
 const task=mod.exports.uploadMediaFile(1,'local-avatar.jpg',{isCurrent:()=>current});await flush();assert.deepEqual(calls,['credential','put']);current=false;put.resolve()
 await assert.rejects(task,/账号或页面已变化/);assert.equal(calls.includes('register'),false)
})

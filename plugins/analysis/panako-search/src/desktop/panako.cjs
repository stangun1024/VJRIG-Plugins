const path=require('node:path'),fs=require('node:fs'),fsp=fs.promises
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const {randomUUID}=require('node:crypto')
const {bin}=require('./media-tools.cjs')
const runtime=path.resolve(__dirname,'../runtime/panako')
const MiB=1048576

// One line per request. The host serializes operations, including database reopens.
function javaWorker(dir,settings){
 const jar=path.join(runtime,'panako.jar')
 if(!fs.existsSync(jar))throw Error('音紋エンジンがありません。node sdk/panako/setup.cjs を実行してください')
 const home=[process.env.JAVA_HOME,'C:\\Program Files\\Android\\Android Studio\\jbr']
  .find(dir=>dir&&fs.existsSync(path.join(dir,'bin/java.exe')))
 const child=spawn(home?path.join(home,'bin/java.exe'):'java',[
  '-Xmx1g','-Duser.home='+dir,'-Dpanako.config='+path.join(dir,'panako.properties'),
  '-Dvj.bytes='+settings.capacity*MiB,'--enable-native-access=ALL-UNNAMED',
  '--add-opens=java.base/java.nio=ALL-UNNAMED','--add-opens=java.base/sun.nio.ch=ALL-UNNAMED',
  '-cp',runtime+path.delimiter+jar,'be.panako.strategy.panako.storage.Worker',settings.folder,dir
 ],{cwd:runtime,windowsHide:true,env:{...process.env,Path:path.dirname(bin('ffmpeg'))+path.delimiter+process.env.Path}})
 let pending,tail='',closed=false
 const end=new Promise(resolve=>child.once('close',()=>{closed=true;fail(Error(tail.trim().slice(-500)||'音紋エンジンが終了しました'));resolve()}))
 function fail(error){pending?.reject(error);pending=null}
 child.on('error',e=>fail(Error('Javaを起動できません。'+e.message)))
 child.stdin.on('error',fail)
 child.stderr.setEncoding('utf8').on('data',s=>{tail=(tail+s).slice(-1500)})
 createInterface({input:child.stdout}).on('line',line=>{
  try{
   const data=JSON.parse(line)
   if(data.error)throw Error(data.error)
   pending?.resolve(data)
  }catch(e){fail(e)}
  pending=null
 })
 return {
  get closed(){return closed},
  send(message){
   if(closed||pending)throw Error('音紋エンジンが応答できません')
   return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{child.kill();fail(Error('音紋処理がタイムアウトしました'))},message.op==='store'?600000:30000)
    pending={resolve:x=>{clearTimeout(timer);resolve(x)},reject:e=>{clearTimeout(timer);reject(e)}}
    child.stdin.write(JSON.stringify(message)+'\n')
   })
  },
  async close(){
   if(closed)return
   child.stdin.end()
   const timer=setTimeout(()=>child.kill(),3000)
   await end
   clearTimeout(timer)
  }
 }
}

function growth({capacity,max,used,full},live){
 if(!full&&used<capacity*MiB*.8)return {}
 if(capacity>=max)return {wait:'最大容量に到達します。上限を増やしてください'}
 if(live)return {wait:'演奏終了後にDBを拡張します'}
 return {capacity:Math.min(max,capacity*2)}
}
async function space(folder,bytes){
 const s=await fsp.statfs(folder)
 if(s.bavail*s.bsize<bytes+32*MiB)throw Error('音紋DBの保存先に空き容量がありません')
}

function createSearch({dir,lib,choose,playing=()=>false,worker=javaWorker}){
 const home=path.join(dir,'panako'),config=path.join(home,'settings.json')
 let settings,proc,keys,used=0,full=false,wait='',dirty=true,queue=Promise.resolve(),disposed=false
 let assets=new Map(),silent=0,offline=0,todo=[],cursor=0,registered=0
 const failures=new Map()
 const changed=()=>{dirty=true}
 lib.on('library.changed',changed)
 async function save(next){
  const file=config+'.'+randomUUID()+'.tmp'
  await fsp.writeFile(file,JSON.stringify(next),{flag:'wx'})
  await fsp.rename(file,config)
  settings=next
 }
 async function init(){
  await fsp.mkdir(home,{recursive:true})
  try{settings=JSON.parse(await fsp.readFile(config,'utf8'))}
  catch(e){
   if(e.code!=='ENOENT')throw e
   await save({folder:path.join(home,'index'),capacity:256,max:16384,auto:false})
  }
 }
 async function close(){
  const p=proc
  proc=null
  await p?.close()
 }
 async function open(next){
  if(disposed)throw Error('ワークスペースを終了しました')
  if(!Number.isInteger(next.capacity)||next.capacity<1||next.capacity>next.max||!Number.isSafeInteger(next.max)||next.max>1048576)
   throw Error('音紋DBの容量設定を確認してください')
  await fsp.mkdir(next.folder,{recursive:true})
  const size=(await fsp.stat(path.join(next.folder,'data.mdb')).catch(e=>{if(e.code!=='ENOENT')throw e}))?.size??0
  if(size>next.capacity*MiB)throw Error('DBのサイズが設定より大きいため開けません')
  if(next.capacity*MiB>size)await space(next.folder,next.capacity*MiB-size)
  if(disposed)throw Error('ワークスペースを終了しました')
  proc=worker(home,next)
  const stats=await proc.send({op:'list'})
  keys=new Set(stats.keys);used=stats.used;dirty=true
 }
 async function reopen(next,copy=false){
  if(playing())throw Error('演奏中のためDBの変更を保留しました')
  if(!copy)await space(next.folder,(next.capacity-settings.capacity)*MiB)
  await close()
  if(copy){
   await space(next.folder,next.capacity*MiB)
   await fsp.copyFile(path.join(settings.folder,'data.mdb'),path.join(next.folder,'data.mdb'),fs.constants.COPYFILE_EXCL)
  }
  try{
   await open(next)
   await save(next)
   full=false;wait=''
  }catch(e){await close();throw e}
 }
 async function sync(){
  dirty=false
  assets=new Map();silent=0;offline=0;todo=[];cursor=0;registered=0
  // Avoid fetching every thumbnail, cue, or waveform into the main process.
  const rows=lib.q("SELECT a.id,a.name,a.file,f.hash,coalesce(json_extract(f.info,'$.hasAudio'),json_array_length(f.info,'$.wave')>0,1) audio, "+
   "EXISTS(SELECT 1 FROM location WHERE file=a.file AND state='online') online "+
   "FROM asset a JOIN file f ON f.id=a.file WHERE a.archived=0 ORDER BY a.id").iterate()
  for(const a of rows){
   if(!a.online){offline++;continue}
   if(!a.audio){silent++;continue}
   assets.set(a.hash,a)
   if(keys.has(a.hash))registered++
   else if(!failures.has(a.hash))todo.push(a)
  }
  for(const key of failures.keys())if(!assets.has(key)||keys.has(key))failures.delete(key)
  await proc.send({op:'exclude',keys:[...keys].filter(h=>!assets.has(h))})
 }
 function status(){
  return {...settings,used,wait,registered,silent,offline,pending:todo.length-cursor,
   failed:failures.size,reason:failures.values().next().value||'',next:todo[cursor]?.name||''}
 }
 async function tick(live){
  wait=''
  if(!settings.auto)return
  const action=growth({...settings,used,full},live||playing())
  if(action.wait){wait=action.wait;return}
  if(action.capacity){
   try{await reopen({...settings,capacity:action.capacity})}
   catch(e){wait=e.message;return}
   await sync()
  }
  const a=todo[cursor]
  if(!a||live||playing())return
  let file
  try{
   await space(settings.folder,0)
  }catch(e){wait=e.message;return}
  try{
   file=await lib.resolve(a.file,false,true)
   if(!file)throw Error('元の動画が見つかりません')
   if(dirty||disposed||playing())return
   const result=await proc.send({op:'store',hash:a.hash,file})
   if(result.full){full=true;wait='DBの空き容量を確認しています';return}
   keys.add(a.hash);used=result.used;registered++
  }catch(e){
   if(!file)dirty=true
   if(!proc||proc.closed||disposed)throw e
   failures.set(a.hash,a.name+' · '+e.message.slice(0,220))
  }
  cursor++
 }
 async function perform(op,arg){
  if(disposed)throw Error('音紋サーチを終了しました')
  if(!settings)await init()
  if(!proc||proc.closed)await open(settings)
  if(dirty)await sync()
  switch(op){
   case 'status':break
   case 'tick':await tick(arg===true);break
   case 'register':
    failures.clear();wait=''
    await save({...settings,auto:true})
    await sync()
    break
   case 'pause':await save({...settings,auto:false});wait='';break
   case 'max':
    if(!Number.isSafeInteger(arg)||arg<settings.capacity||arg>1048576)throw Error('現在の確保容量以上、1 TiB以下の整数を指定してください')
    await save({...settings,max:arg});wait=''
    break
   case 'folder':{
    if(playing()||arg===true)throw Error('演奏停止後に保存先を変更してください')
    const parent=await choose()
    if(!parent)break
    if(playing()||disposed)throw Error('保存先の変更を中止しました')
    const folder=await fsp.mkdtemp(path.join(parent,'VJRIG-Panako-'))
    await reopen({...settings,folder},true)
    await sync()
    break
   }
   case 'query':{
    if(!(arg instanceof Uint8Array)||![128000,256000].includes(arg.length))throw Error('音声の長さが不正です')
    const {hits}=await proc.send({op:'query',pcm:Buffer.from(arg).toString('base64')})
    if(dirty)await sync()
    return hits.filter(h=>assets.has(h.hash)&&keys.has(h.hash)).map(({hash,...hit})=>({...hit,id:assets.get(hash).id}))
   }
   default:throw Error('不明な音紋操作です')
  }
  return status()
 }
 return {
  invalidate:changed,
  action(op,arg){
   const result=queue.then(()=>perform(op,arg))
   queue=result.catch(async()=>{if(proc)await close()})
   return result
  },
  async dispose(){
   disposed=true;lib.off('library.changed',changed)
   await close()
  }
 }
}
module.exports={createSearch,growth}

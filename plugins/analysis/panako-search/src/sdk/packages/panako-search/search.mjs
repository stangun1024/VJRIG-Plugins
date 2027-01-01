// Keep the engine's sample clock. A gap must not join two unrelated passages.
export class WindowBuffer{
 constructor(){this.clear()}
 clear(){this.rate=0;this.size=0;this.blocks=[];this.next=0;this.due=4;this.mute=0}
 push({sampleRate,source,sampleIndex,waveform,peak}){
  if(this.rate!==sampleRate||this.source!==source||this.next!==sampleIndex)this.clear()
  this.rate=sampleRate;this.source=source;this.next=sampleIndex+waveform.length
  this.blocks.push(waveform);this.size+=waveform.length
  this.mute=peak<.0001?this.mute+waveform.length:0
  while(this.size-this.blocks[0].length>=sampleRate*8)this.size-=this.blocks.shift().length
 }
 get seconds(){return this.rate?Math.min(8,this.size/this.rate):0}
 read(){
  if(this.seconds<this.due)return
  const n=this.rate*(this.seconds>=8?8:4)
  const result=new Float32Array(n)
  let left=n
  for(let i=this.blocks.length-1;left>0;i--){
   const a=this.blocks[i],count=Math.min(a.length,left)
   left-=count;result.set(a.subarray(a.length-count),left)
  }
  this.due=Math.min(8,Math.floor(this.seconds)+1)
  return result
 }
}

async function pcm16(samples,rate){
 // Chromium's offline resampler filters frequencies above the new Nyquist limit.
 const ctx=new OfflineAudioContext(1,Math.round(samples.length*16000/rate),16000)
 const source=ctx.createBufferSource()
 source.buffer=ctx.createBuffer(1,samples.length,rate)
 source.buffer.copyToChannel(samples,0)
 source.connect(ctx.destination);source.start()
 const wave=(await ctx.startRendering()).getChannelData(0)
 const pcm=new Int16Array(wave.length)
 for(let i=0;i<wave.length;i++)pcm[i]=Math.round(Math.min(32767,Math.max(-32768,wave[i]*32768)))
 return new Uint8Array(pcm.buffer)
}

export function position(hit,now){
 // query is relative to the padded input. Only the leading second shifts time zero.
 const elapsed=hit.seconds+(hit.seconds===4?1:0)-hit.query+(now-hit.end)/1000
 return Math.max(0,hit.ref+elapsed*hit.rate)
}

export function candidates(hits,end){
 const byId=new Map()
 for(const h of [...hits].sort((a,b)=>b.score-a.score)){
  if(!Number.isSafeInteger(h.id)||![h.ref,h.query,h.rate,h.score].every(Number.isFinite))continue
  const row=byId.get(h.id)
  if(row)row.windows.push(h.seconds)
  else byId.set(h.id,{...h,end,windows:[h.seconds]})
 }
 return [...byId.values()]
}

export function live(state){
 return !!(state.projecting||state.active?.length||Object.values(state.deck).some(d=>d.playing||d.onAir))
}

export function serviceFactory(sdk,settings,name,emit){
 const call=sdk.library.panako,buffer=new WindowBuffer()
 const view={status:'停止中',level:0,seconds:0,hits:[],running:false,db:null,busy:false,error:''}
 let closed=false,epoch=0,off,timer,lastFrame=0,lastDraw=0,lastQuery=0,querying=false,previous,source
 let configuring=false,pauseAfterTrack=false
 function update(){if(!closed)emit()}
 function error(e){view.error=e.message.replace(/^.*?Error: /,'');update()}
 function reset(status){
  epoch++;buffer.clear();lastQuery=0
  Object.assign(view,{status,seconds:0,level:0,hits:[]})
 }
 async function manage(op,arg){
  if(view.busy&&op==='pause'){pauseAfterTrack=true;return}
  if(closed||view.busy||!call)return
  view.busy=op;update()
  try{
   view.db=await call(op,arg)
   if(pauseAfterTrack&&!closed)view.db=await call('pause')
   if(op!=='tick')view.error=''
  }catch(e){
   if(op==='tick'||op==='status')view.db=null
   error(e)
  }
  finally{pauseAfterTrack=false;view.busy=false;update()}
 }
 async function schedule(){
  if(closed||!call)return
  if(!view.busy&&view.db){
   const db=view.db
   if(db.auto&&!view.running&&!live(sdk.state)&&(db.pending||db.used>=db.capacity*1048576*.8)){
    await manage('tick',false)
   }else if(dirty){
    dirty=false;await manage('status')
   }
  }
  if(!closed)timer=setTimeout(schedule,view.db?.auto&&view.db.pending&&!view.db.wait&&!view.running&&!live(sdk.state)?150:1200)
 }
 let dirty=false
 const change=sdk.library.onChange(()=>{dirty=true})
 if(call)manage('status').then(schedule)
 else view.error='このVJRIGでは音紋エンジンを利用できません'
 async function query(samples,rate,end){
  const token=epoch
  querying=true;lastQuery=end
  try{
   const pcm=await pcm16(samples,rate)
   if(token!==epoch)return
   const hits=await call('query',pcm)
   if(token!==epoch)return
   view.hits=performance.now()-end<2500?candidates(hits,end):[]
   view.status=view.hits.length?'候補 '+view.hits.length+' 件':'該当なし'
   view.error=''
  }catch(e){
   if(token===epoch){reset('照合エラー');error(e)}
  }finally{querying=false;update()}
 }
 function receive(frame){
  if(!view.running)return
  if(!frame||frame.source!==source){
   if(buffer.size){reset('入力なし');update()}
   return
  }
  const now=performance.now()
  if(buffer.size&&(buffer.next!==frame.sampleIndex||buffer.rate!==frame.sampleRate))reset('音声を取得中')
  lastFrame=now
  if(!buffer.size&&frame.peak<.0001){
   if(view.status!=='無音'){reset('無音');update()}
   return
  }
  buffer.push(frame)
  if(buffer.mute>=frame.sampleRate*.75){reset('無音');update();return}
  view.level=frame.peak;view.seconds=buffer.seconds
  if(!lastQuery&&view.seconds<4)view.status='音声を取得中'
  if(!querying&&now-lastQuery>=980){
   const samples=buffer.read()
   if(samples){
   if(!lastQuery)view.status='照合中'
    query(samples,frame.sampleRate,now)
   }
  }
  if(now-lastDraw>100){lastDraw=now;update()}
 }
 const watch=setInterval(()=>{
  if(!view.running)return
  const now=performance.now()
  if(now-lastFrame>1500&&view.status!=='入力なし'){reset('入力なし');update()}
  else if(view.hits.length&&now-view.hits[0].end>2600){view.hits=[];view.status='照合中';update()}
 },400)
 async function stop(){
  view.running=false;off?.();off=null;reset('停止中');update()
  if(configuring)return
  if(previous!==undefined&&previous!==source&&sdk.state.audio.analysis===source){
   const restore=previous
   previous=undefined
   try{await sdk.command('analysis',restore)}catch(e){error(e)}
  }
 }
 async function start(input){
  if(view.running||configuring||!view.db?.registered)return
  previous=sdk.state.audio.analysis;source=input;view.input=input
  reset('入力待ち');view.running=true;view.error='';lastFrame=performance.now();update()
  off=sdk.audio.subscribe(receive)
  try{
   configuring=true
   if(previous!==source)await sdk.command('analysis',source)
   configuring=false
   if(!view.running)return stop()
   if(!closed&&view.running&&sdk.state.audio.analysis!==source)throw Error('入力を開けません。機器と音声設定を確認してください')
  }catch(e){configuring=false;await stop();error(e)}
 }
 return {view,manage,start,stop,configure(){},dispose(){
  closed=true;clearInterval(watch);clearTimeout(timer);change();stop()
  call?.('release').catch(()=>{})
 }}
}

const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const Library=require('../desktop/library.cjs')
const {growth,createSearch}=require('../desktop/panako.cjs')
const plugin=import('../sdk/packages/panako-search/search.mjs')

test('Panako buffers on the sample clock and drops history across discontinuities',async()=>{
 const {WindowBuffer}=await plugin
 const buf=new WindowBuffer(),rate=16000
 const push=i=>buf.push({source:'deck:a',sampleRate:rate,sampleIndex:i*rate,waveform:new Float32Array(rate).fill(i),peak:1})
 for(let i=0;i<3;i++){push(i);assert.equal(buf.read(),undefined)}
 push(3);assert.equal(buf.read().length,64000)
 for(let i=4;i<=8;i++)push(i)
 const pcm=buf.read()
 assert.equal(pcm.length,128000)
 assert.equal(pcm[0],1)
 assert.equal(pcm.at(-1),8)
 push(11);assert.equal(buf.seconds,1)
 buf.push({source:'master',sampleRate:rate,sampleIndex:12*rate,waveform:new Float32Array(rate),peak:0})
 assert.equal(buf.seconds,1)
})

test('Panako combines results by asset ID, compensates padding, rate and latency',async()=>{
 const {position,candidates,live}=await plugin
 const hit={id:3,seconds:4,ref:12,rate:1.04,query:1.25,score:45}
 const rows=candidates([hit,{...hit,id:1,score:33},{...hit,seconds:8,score:60}],1200)
 assert.deepEqual(rows.map(x=>x.id),[3,1])
 assert.deepEqual(rows[0].windows,[8,4])
 assert.equal(position(rows[1],1450),16.16)
 assert.equal(position(rows[0],1450),19.28)
 assert.equal(live({deck:{a:{onAir:true}}}),true)
 assert.equal(live({deck:{},active:['recorder']}),true)
})

test('Panako defers resize at 80% while live and honors maximum',()=>{
 const state={capacity:256,max:400,used:256*.8*1048576}
 assert.deepEqual(growth({...state,used:state.used-1},false),{})
 assert.deepEqual(growth(state,false),{capacity:400})
 assert.match(growth(state,true).wait,/演奏/)
 assert.match(growth({...state,max:256},false).wait,/最大容量/)
 assert.deepEqual(growth({...state,used:3000,full:true},false),{capacity:400})
})

test('Panako resumes a full DB, retries failed registrations, filters archived and silent assets',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vj-panako-'))
 const lib=new Library(dir)
 const add=(hash,audio=true)=>lib.storeFile(hash,{size:1,mtimeMs:1},hash,{hasAudio:audio,len:60})
 const a=add('a'),b=add('b')
 add('silent',false)
 lib.resolve=async id=>String(id)
 const stored=new Set(),opens=[]
 let full=true,fail=true
 const worker=(_,s)=>{
  opens.push(s.capacity)
  return {close(){},async send(m){
   if(m.op==='list')return {keys:[...stored],used:1024}
   if(m.op==='store'){
    if(full){full=false;return {full:true}}
    if(fail){fail=false;throw Error('decode failed')}
    stored.add(m.hash);return {used:2048}
   }
   if(m.op==='query')return {hits:[...stored].map(hash=>({hash}))}
  }}
 }
 const search=createSearch({dir,lib,worker})
 t.after(async()=>{
  await search.dispose()
  lib.db.close()
  for(const file of ['library.sqlite','panako/settings.json'])fs.rmSync(path.join(dir,file),{force:true})
  for(const sub of ['panako/index','panako','frames',''])fs.rmdirSync(path.join(dir,sub))
 })
 const {action}=search
 const initial=await action('register')
 assert.equal(initial.pending,2);assert.equal(initial.silent,1)
 assert.equal((await action('tick')).pending,2)
 assert.match((await action('tick',true)).wait,/演奏/)
 await action('max',256)
 assert.match((await action('tick')).wait,/最大容量/)
 await action('max',512)
 assert.equal((await action('tick')).failed,1)
 assert.deepEqual(opens,[256,512])
 assert.equal((await action('tick')).registered,1)
 await action('register')
 assert.equal((await action('tick')).registered,2)
 lib.q('UPDATE asset SET archived=1 WHERE id=?').run(a)
 lib.emit('library.changed',{assetId:a})
 assert.deepEqual(await action('query',Buffer.alloc(128000)),[{id:b}])
 const c=add('c')
 lib.emit('library.changed',{assetId:c})
 assert.equal((await action('pause')).pending,1)
 assert.equal((await action('tick')).registered,1)
 await action('register');assert.equal((await action('tick')).registered,2)
 await assert.rejects(action('query',Buffer.alloc(2)),/長さ/)
})

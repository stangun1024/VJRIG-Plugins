import {position,live} from './search.mjs'
export {serviceFactory} from './search.mjs'

const time=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0')+'.'+Math.floor(s*10)%10
const size=m=>m>=1024?(m/1024).toFixed(1)+' GiB':m.toFixed(1)+' MiB'
const css=`
section.sound{gap:8px;container-type:inline-size;font-variant-numeric:tabular-nums}
.sound>*{flex-shrink:0}
.sound header,.sound footer,.sound .row,.sound summary{display:flex;gap:6px;align-items:center}
.sound header{padding-right:20px}
.sound header select{flex:1;max-width:none}
.sound header button,.sound footer button{white-space:nowrap;font-weight:600}
.sound .start{background:#84e0c7;border-color:transparent;color:#102722}
.sound .meter{display:grid;grid-template-columns:1fr auto;align-items:center;gap:4px 12px}
.sound progress{width:100%;height:6px;appearance:none}
.sound progress::-webkit-progress-bar{background:#363e4d;border-radius:3px}
.sound progress::-webkit-progress-value{background:#76d8bd;border-radius:3px}
.sound progress.db::-webkit-progress-value{background:#bbaff5}
.sound .matches{flex:1 0 76px;overflow:auto;border-block:1px solid #353c4b;padding:5px 0}
.sound .empty{display:grid;place-items:center;height:100%;text-align:center;padding:6px;color:#abb7ca}
.sound .match{display:grid;grid-template-columns:68px 1fr;align-items:center;gap:9px;background:transparent;border-color:transparent;padding:6px;text-align:left;width:100%;height:auto}
.sound .match:hover{background:#282f3b}
.sound .match[aria-pressed=true]{background:#223b3c;border-color:#60bda7}
.sound .match img{background:#12151d;width:100%;aspect-ratio:16/9;border-radius:2px;object-fit:cover}
.sound .match span{display:grid;gap:4px}
.sound .match small,.sound .match b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sound .match b{font-weight:600}
.sound .match em{color:#8ae1c9;font-style:normal}
.sound label{display:flex;align-items:center;gap:4px}
.sound input[type=checkbox]{flex:none;min-width:0;margin:0}
.sound footer,.sound .row{flex-wrap:wrap}
.sound footer label{flex:1 0 auto}
.sound summary{cursor:pointer;justify-content:space-between;color:#bec9dd}
.sound summary:before{content:'▸'}
.sound details[open] summary:before{content:'▾'}
.sound details summary b{flex:1}
.sound details[open]{display:grid;gap:6px}
.sound details>div{margin-top:6px}
.sound .info,.sound .error{overflow-wrap:anywhere}
.sound .error{color:#ffbd94}
.sound .path{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sound [hidden]{display:none}
@container(max-width:280px){.sound .match{grid-template-columns:46px 1fr}.sound footer label{flex-basis:100%}.sound header{flex-wrap:wrap}.sound header select{flex-basis:100%}}
`
export function activate({root,sdk,signal,links,settings,change}){
 const owner=sdk.modules.acquire('panako',{}),service=owner.service
 const preview=!service.start
 root.classList.add('sound')
 root.innerHTML=`<style>${css}</style>
 <header><small>入力</small><select aria-label="解析入力" title="VJRIGの音声解析と入力を共有します"></select>
 <button class="refresh" title="入力機器を更新" aria-label="入力機器を更新">↻</button><button class="start">検索開始</button></header>
 <div class="meter"><strong role="status"></strong><small class="length"></small>
  <progress max="1" value="0" aria-label="入力レベル"></progress><small class="level"></small></div>
 <small class="error" role="alert" hidden></small>
 <div class="matches"></div>
 <footer><label><input type="checkbox">一致位置から</label><button data-deck="a">A にロード</button><button data-deck="b">B にロード</button></footer>
 <details><summary><b>音紋DB</b><small class="count"></small></summary>
 <div class="row"><button class="register">一括登録</button><button class="pause">一時停止</button><button class="retry">再試行</button></div>
 <div class="info"></div><div class="capacity"></div>
 <progress aria-label="DB使用率" class="db" max="100" value="0"></progress>
 <div class="row"><label>最大 MiB <input type="number" aria-label="最大容量 MiB" step="1" max="1048576" style="width:84px"></label><button class="apply">適用</button></div>
 <div class="row"><button class="folder">保存先を変更</button><small class="path"></small></div>
 </details>`
 const $=s=>root.querySelector(s),input=$('select'),start=$('.start'),details=$('details')
 const list=$('.matches'),check=$('input[type=checkbox]'),max=$('input[type=number]')
 const loadButtons=[...root.querySelectorAll('[data-deck]')]
 let selected=null,shown,loading=false,dbShown,inputsKey='',first=true,previousLive,previousBusy
 check.checked=!!settings.seek
 check.onchange=()=>change({seek:check.checked})
 function inputs(){
  const {audio,graph}=sdk.state
  const key=JSON.stringify([audio.inputs,graph.decks])
  if(key===inputsKey)return
  inputsKey=key
  const choice=input.value||settings.input||audio.analysis||'input:default'
  input.replaceChildren(new Option('既定のマイク・ライン入力','input:default'))
  for(const d of audio.inputs)input.add(new Option(d.label||'外部入力','input:'+d.deviceId))
  input.add(new Option('ミックス全体','master'))
  for(const d of graph.decks)input.add(new Option('デッキ '+d.toUpperCase(),'deck:'+d))
  input.value=choice
  if(!input.value)input.add(new Option('未接続の機器',choice,false,true))
 }
 inputs()
 input.onchange=()=>change({input:input.value})
 $('.refresh').onclick=()=>sdk.command('refreshAudioDevices').then(inputs).catch(e=>links.notice(e.message))
 start.onclick=()=>service.view.running?service.stop():service.start(input.value)
 function selection(){
  for(const b of list.querySelectorAll('button'))b.setAttribute('aria-pressed',String(+b.dataset.id===selected))
  for(const button of loadButtons)button.disabled=preview||loading||!selected||!sdk.state.graph.decks.includes(button.dataset.deck)
 }
 function results(view){
  if(shown===view.hits)return
  shown=view.hits
  const buttons=[]
  for(const h of shown){
   const asset=links.asset(h.id)
   if(!asset||asset.archived||asset.offline)continue
   const b=document.createElement('button')
   b.className='match';b.dataset.id=h.id
   b.innerHTML='<img alt=""><span><b></b><small></small><em></em></span>'
   const img=b.querySelector('img')
   img.src='frame://'+h.id+'/'+(asset.poster||Math.round(Math.min(10,asset.len*.2)*1e6))
   img.onerror=()=>img.style.visibility='hidden'
   b.querySelector('b').textContent=asset.name
   b.querySelector('small').textContent=time(position(h,performance.now()))+'　'+(h.rate>=1?'+':'')+((h.rate-1)*100).toFixed(1)+'%　スコア '+h.score
   b.querySelector('em').textContent=h.windows.includes(8)?h.windows.includes(4)?'8秒 再照合済み · 4秒 一致':'8秒 再照合':'4秒 速報'
   b.onclick=()=>{selected=h.id;selection()}
   buttons.push(b)
  }
  if(!buttons.some(b=>+b.dataset.id===selected))selected=null
  list.replaceChildren(...buttons)
  if(!buttons.length){
   const el=document.createElement('div');el.className='empty';list.append(el)
  }
  selection()
 }
 async function load(deck){
  const hit=shown?.find(h=>h.id===selected),asset=hit&&sdk.data.get(hit.id)
  if(!asset||asset.offline||performance.now()-hit.end>2600)return links.notice('候補が更新されました。選び直してください')
  if(!check.checked)return links.load(hit.id,null,deck)
  if(sdk.needsLoadConfirmation(deck))return links.notice('送出中です。待機中のデッキを選択してください')
  loading=true;selection()
  try{
   const loaded=await sdk.command('load',{assetId:hit.id},deck)
   if(!loaded||signal.aborted||sdk.state.deck[deck]?.id!==hit.id)return
   if(sdk.needsLoadConfirmation(deck))return links.notice('送出中のため頭出しを中止しました')
   await sdk.command('seek',Math.min(asset.durationUs/1e6,position(hit,performance.now())),deck)
  }catch(e){links.notice(e.message)}
  finally{loading=false;selection()}
 }
 for(const b of loadButtons)b.onclick=()=>load(b.dataset.deck)
 $('.register').onclick=()=>service.manage('register')
 $('.pause').onclick=()=>service.manage('pause')
 $('.retry').onclick=()=>service.manage(service.view.db?'register':'status')
 $('.apply').onclick=()=>service.manage('max',Number(max.value))
 $('.folder').onclick=()=>service.manage('folder',live(sdk.state))
 function render(){
  const view=service.view??{status:'ページ編集プレビュー',hits:[],seconds:0,level:0}
  const {running,db,busy,error}=view
  if(running&&view.input&&input.value!==view.input)input.value=view.input
  start.disabled=preview||!running&&(!db?.registered||busy&&busy!=='tick')
  input.disabled=$('.refresh').disabled=preview||running
  start.textContent=running?'停止':'検索開始'
  $('[role=status]').textContent=view.status
  $('.length').textContent=view.seconds.toFixed(1)+' / 8 秒'
  $('progress').value=Math.sqrt(view.level)
  $('.level').textContent=view.level?Math.round(20*Math.log10(view.level))+' dB':'−∞ dB'
  $('.error').textContent=error||'';$('.error').hidden=!error
  results(view)
  if($('.empty'))$('.empty').textContent=preview?'編集を終了すると利用できます':!db?(error?'音紋DBを開けません':'音紋DBを確認中'):!db.registered?'音紋DBに動画を登録してください':running?(view.status==='音声を取得中'?'4秒で速報 · 8秒で再照合':view.status):'入力を選んで検索を開始してください'
  const onAir=live(sdk.state)
  for(const b of details.querySelectorAll('button'))b.disabled=preview||busy||!db
  $('.pause').disabled=preview||!db||busy&&busy!=='tick'
  $('.folder').disabled||=onAir||running
  $('.retry').disabled=preview||busy
  if(!db){
   $('.retry').hidden=!error
   if(error)details.open=true
   return
  }
  if(first){details.open=!db.registered;first=false}
  if(dbShown===db&&previousLive===(onAir||running)&&previousBusy===busy)return
  previousLive=onAir||running;previousBusy=busy;dbShown=db
  $('.count').textContent=db.registered+' 本登録 · 未解析 '+db.pending
  $('.register').hidden=db.auto;$('.pause').hidden=!db.auto;$('.retry').hidden=!db.failed&&!error
  const activity=db.wait||(!db.auto?'自動登録オフ':!db.pending?'自動登録オン':onAir||running?'演奏・検索終了後に登録':(busy==='tick'?'解析中　':'次の素材　')+db.next)
  $('.info').textContent=activity+'　音声なし '+db.silent+' · オフライン '+db.offline+' · 失敗 '+db.failed+(db.reason?'　'+db.reason:'')
  const used=db.used/1048576
  $('.capacity').textContent='使用 '+size(used)+' / '+size(db.capacity)+'　残り '+size(Math.max(0,db.capacity-used))+'　上限 '+size(db.max)
  $('.db').value=100*used/db.capacity
  max.min=db.capacity
  if(max.dataset.saved!==String(db.max)){max.value=db.max;max.dataset.saved=db.max}
  $('.path').textContent=$('.path').title=db.folder
 }
 owner.bind(render,signal);render()
 if(!preview){
  const timer=setInterval(()=>{inputs();render()},1000)
  signal.addEventListener('abort',()=>clearInterval(timer),{once:true})
 }
 return {refresh(){shown=null;render()}}
}

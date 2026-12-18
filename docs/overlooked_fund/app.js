const $=id=>document.getElementById(id), main=$('main'), box=$('box');
let MODEL, filter='All pets', selectedItem='treat', fundPolicy='risk', fundBudget=60, fundSenior=false, fundObjective='pet', lastShareSVG='', lastShareText='';
const STORE='overlooked_fund_demo_v1';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pets=[
 ['Brownie',32,'Selangor',1100,'Brownie loves slow walks and will lean against your leg whenever you stop.'],
 ['Milo',45,'Kuala Lumpur',500,'Milo follows the afternoon sun from room to room. He’ll happily share a windowsill.'],
 ['Kopi',66,'Selangor',800,'Kopi carries a tennis ball everywhere, even when he’s ready for a nap.'],
 ['Luna',5,'Kuala Lumpur',300,'Luna is a tiny explorer. A cardboard box can keep her busy all afternoon.'],
 ['Teddy',84,'Selangor',600,'Teddy likes a quiet morning and a very thorough scratch behind the ears.'],
 ['Pepper',24,'Kuala Lumpur',1000,'Pepper greets visitors with a chirp and usually claims the nearest empty lap.']
].map(([Name,Age,place,start,Description],i)=>({...DEFAULTS,Name,Age,place,start,Description,i,Type:1+i%2,Gender:[2,1,1,2,1,2][i],Breed1:i%2?266:307,State:place==='Selangor'?41326:41401,PhotoAmt:1+i%3,MaturitySize:i%2?1:2,Vaccinated:1,Dewormed:1,Sterilized:3}));
// Display order is separate from the stable pet ID (`i`) used for state and receipts.
const DISPLAY_ORDER=[0,1,2,3,4,5];

function freshState(){return {revision:0,resetGeneration:0,usedTxns:[],gifts:[],fosters:{},pass:{active:false,pet:null,updates:0,adopted:[]},withdrawn:[],rateTimes:[]};}
let storageWarning=false;
function reconcileState(s){
 const valid=validPetIds(pets);
 const pPass=(s.pass&&typeof s.pass==='object')?s.pass:{};
 const withdrawn=normaliseIdList(Array.isArray(s.withdrawn)?s.withdrawn:pPass.withdrawn,valid);
 let adopted=normaliseIdList(pPass.adopted,valid);
 if(s.fosters&&typeof s.fosters==='object'){
  for(const k of Object.keys(s.fosters)){
   const n=Number(k);
   if(valid.has(n)&&s.fosters[k]&&s.fosters[k].outcome==='adopted'&&!adopted.includes(n))adopted.push(n);
  }
 }
 adopted=adopted.filter(i=>!withdrawn.includes(i));
 s.withdrawn=withdrawn;
 s.pass={
  active:!!pPass.active,
  pet:(pPass.pet!==null&&pPass.pet!==undefined&&Number.isInteger(Number(pPass.pet))&&valid.has(Number(pPass.pet)))?Number(pPass.pet):null,
  updates:Number.isFinite(pPass.updates)?pPass.updates:0,
  adopted
 };
 if(s.pass.active&&s.pass.pet!=null&&(adopted.includes(s.pass.pet)||withdrawn.includes(s.pass.pet)))s.pass.pet=null;
 if(s.fosters&&typeof s.fosters==='object'){
  adopted.forEach(i=>{if(s.fosters[i])s.fosters[i].outcome='adopted';});
 }
 return s;
}
function parsePersisted(p){
 const s=freshState();
 if(p&&typeof p==='object'){
  s.revision=Number.isFinite(p.revision)?Math.max(0,Math.trunc(p.revision)):0;
  s.resetGeneration=Number.isFinite(p.resetGeneration)?Math.max(0,Math.trunc(p.resetGeneration)):0;
  s.usedTxns=Array.isArray(p.usedTxns)?p.usedTxns.filter(x=>typeof x==='string').slice(-200):[];
  if(Array.isArray(p.gifts))s.gifts=p.gifts;
  if(p.fosters&&typeof p.fosters==='object')s.fosters=p.fosters;
  if(Array.isArray(p.withdrawn))s.withdrawn=p.withdrawn;
  else if(p.pass&&Array.isArray(p.pass.withdrawn))s.withdrawn=p.pass.withdrawn;
  if(p.pass&&typeof p.pass==='object'){
   s.pass={active:!!p.pass.active,pet:Number.isInteger(p.pass.pet)?p.pass.pet:null,
    updates:Number.isFinite(p.pass.updates)?p.pass.updates:0,
    adopted:Array.isArray(p.pass.adopted)?p.pass.adopted:[]};
  }
  if(Array.isArray(p.rateTimes))s.rateTimes=p.rateTimes.filter(t=>Number.isFinite(t));
 }
 return reconcileState(s);
}
function loadState(){
 let s=freshState();
 try{
  const raw=localStorage.getItem(STORE);
  if(raw){
   const p=JSON.parse(raw);
   if(p&&typeof p==='object')s=parsePersisted(p);
  }
 }catch(e){storageWarning=true;}
 return reconcileState(s);
}
let state=loadState();
function updateStorageNotice(){
 const el=typeof document!=='undefined'&&$?$('storage-note'):null;
 if(!el)return;
 let msg='';
 if(storageWarning)msg='Session only — browser storage is unavailable, so this simulated state will reset when you reload.';
 else if(persistenceDisabled)msg='Session only — this browser cannot coordinate tabs (Web Locks unavailable), so changes stay in this tab and reset when you reload.';
 el.hidden=!msg;
 el.textContent=msg;
}
// Legacy/test seeding helper. Application mutations go through submitMutation().
function save(){
 state.revision=(state.revision||0)+1;
 writeDurableState(state);
 updateStorageNotice();
}
// --- V3-01: state revision / reset generation / Web Lock serialised commits ---
const LEADER_LOCK='overlooked_fund_writer', CHANNEL_NAME='overlooked_fund_sync';
let isLeader=false, sessionOnly=false, persistenceDisabled=false, channel=null;
let tabId=(Math.random().toString(36).slice(2,10)+Date.now().toString(36)), txnSeq=0, reqSeq=0;
let pendingRemote={}, remoteQueue=Promise.resolve(), activePlannerUi=null;
function makeTxnId(){txnSeq++;return tabId+'-'+txnSeq+'-'+Date.now().toString(36);}
function readDurableState(){
 if(persistenceDisabled){
  try{return reconcileState(JSON.parse(JSON.stringify(state||freshState())));}catch(e){return reconcileState(freshState());}
 }
 try{
  const raw=localStorage.getItem(STORE);
  if(raw){
   const p=JSON.parse(raw);
   if(p&&typeof p==='object')return parsePersisted(p);
  }
 }catch(e){storageWarning=true;}
 try{return reconcileState(JSON.parse(JSON.stringify(state||freshState())));}catch(e){return reconcileState(freshState());}
}
function writeDurableState(s){
 if(persistenceDisabled)return false;
 try{localStorage.setItem(STORE,JSON.stringify(s));storageWarning=false;return true;}
 catch(e){storageWarning=true;return false;}
}
function locksSupported(){
 return typeof navigator!=='undefined'&&navigator.locks&&typeof navigator.locks.request==='function'&&typeof BroadcastChannel!=='undefined';
}
async function setupCoordination(){
 if(storageWarning){sessionOnly=true;updateStorageNotice();return;}
 if(!locksSupported()){
  persistenceDisabled=true;sessionOnly=true;updateStorageNotice();return;
 }
 channel=new BroadcastChannel(CHANNEL_NAME);
 channel.onmessage=onChannelMessage;
 const got=await new Promise(resolve=>{
  navigator.locks.request(LEADER_LOCK,{ifAvailable:true},lock=>{
   if(!lock){resolve(false);return;}
   isLeader=true;resolve(true);
   return new Promise(()=>{}); // hold the single-writer lock until this tab closes
  }).catch(()=>resolve(false));
 });
 if(!got){
  // Wait for leadership if the active tab closes; mutations meanwhile relay to it.
  navigator.locks.request(LEADER_LOCK,()=>{
   becomeLeader();
   return new Promise(()=>{});
  }).catch(()=>{});
 }
}
function becomeLeader(){
 if(isLeader)return;
 isLeader=true;
 state=readDurableState();
 updateStorageNotice();
 render();
}
function onChannelMessage(e){
 const m=e.data||{};
 if(m.type==='mutation'&&isLeader){
  const res=localCommit(m.kind,m.payload||{},Object.assign({},m.meta||{},{fromTab:m.tabId}));
  try{channel.postMessage({type:'mutation-result',reqId:m.reqId,res});}catch(err){}
 }else if(m.type==='mutation-result'&&pendingRemote[m.reqId]){
  const cb=pendingRemote[m.reqId];cb(m.res);
 }else if(m.type==='changed'&&m.tabId!==tabId){
  const incoming=readDurableState();
  applyExternalState(incoming);
 }
}
function remoteCommit(kind,payload,meta){
 const reqId=tabId+'-'+(++reqSeq);
 return new Promise(resolve=>{
  const task=()=>new Promise(done=>{
   let settled=false;
   const timer=setTimeout(()=>{
    if(settled)return;settled=true;delete pendingRemote[reqId];done();
    resolve({ok:false,error:'The active tab did not respond. Nothing was charged — please try again.'});
   },3000);
   pendingRemote[reqId]=res=>{
    if(settled)return;settled=true;clearTimeout(timer);delete pendingRemote[reqId];done();resolve(res);
   };
   try{channel.postMessage({type:'mutation',reqId,tabId,kind,payload:payload||{},meta:meta||{}});}
   catch(err){settled=true;clearTimeout(timer);delete pendingRemote[reqId];done();resolve({ok:false,error:'Another tab could not be reached. Nothing was charged.'});}
  });
  remoteQueue=remoteQueue.then(task,task);
 });
}
function applyExternalState(incoming){
 if((incoming.revision||0)===(state.revision||0)&&(incoming.resetGeneration||0)===(state.resetGeneration||0))return;
 const wasReset=(state.resetGeneration||0)!==(incoming.resetGeneration||0);
 state=incoming;
 if(wasReset&&box.open&&['receipt','fosters','share'].includes(box.dataset.view))box.close();
 updateStorageNotice();
 const el=$('count');if(el)el.textContent=Object.keys(state.fosters).length;
 const giftOpen=typeof activeGiftUi!=='undefined'&&activeGiftUi&&!activeGiftUi.committed&&box.open&&box.dataset.view==='gift';
 if(giftOpen)markGiftStale('Another tab updated the demo. Review the updated split before confirming — nothing has been charged.');
 if(activePlannerUi)activePlannerUi.markStale('Another tab updated the demo. Review the updated funding plan before confirming — nothing has been charged.');
 if(!giftOpen&&!activePlannerUi&&!box.open)render();
}
function flagExternalChange(){
 const el=$('count');if(el)el.textContent=Object.keys(state.fosters).length;
 const giftOpen=typeof activeGiftUi!=='undefined'&&activeGiftUi&&!activeGiftUi.committed&&box.open&&box.dataset.view==='gift';
 if(giftOpen)markGiftStale('Another tab updated the demo. Review the updated split before confirming — nothing has been charged.');
 if(activePlannerUi)activePlannerUi.markStale('Another tab updated the demo. Review the updated funding plan before confirming — nothing has been charged.');
}
if(typeof window!=='undefined'){
 window.addEventListener('storage',e=>{
  if(e.key!==STORE||!e.newValue)return;
  try{const incoming=parsePersisted(JSON.parse(e.newValue));applyExternalState(incoming);}catch(err){}
 });
}
function localCommit(kind,payload,meta){
 meta=meta||{};
 const durable=readDurableState();
 const beforeRev=durable.revision||0, beforeGen=durable.resetGeneration||0;
 state=durable;
 if(meta.txnId&&(durable.usedTxns||[]).includes(meta.txnId))
  return {ok:false,duplicate:true,error:'This simulated confirmation was already recorded.',state:durable};
 if(meta.expectedResetGeneration!=null&&Number(meta.expectedResetGeneration)!==beforeGen)
  return {ok:false,stale:true,reason:'reset',state:durable};
 if(meta.expectedRevision!=null&&Number(meta.expectedRevision)!==beforeRev)
  return {ok:false,stale:true,reason:'revision',state:durable};
 const fn=MUTATIONS[kind];
 let res;
 try{res=fn?fn(durable,payload||{},meta):{ok:false,error:'Unknown action.'};}
 catch(err){console.error(err);res={ok:false,error:'The action could not be applied. Nothing was charged.'};}
 if(!res||!res.ok)return Object.assign({state:durable},res||{ok:false});
 if(res.nochange)return Object.assign({state:durable},res);
 const next=res.replace?res.replace:durable;
 next.revision=beforeRev+1;
 if(meta.txnId)next.usedTxns=[...(next.usedTxns||[]),meta.txnId].slice(-200);
 state=next;
 writeDurableState(next);
 updateStorageNotice();
 if(meta.fromTab&&meta.fromTab!==tabId)flagExternalChange();
 else if(channel){try{channel.postMessage({type:'changed',tabId,revision:next.revision});}catch(err){}}
 return {ok:true,result:res.result,state:next};
}
function submitMutation(kind,payload,meta,onDone){
 meta=meta||{};
 const finish=res=>{
  if(res&&res.state)state=res.state;
  if(onDone)onDone(res);
  return res;
 };
 if(sessionOnly||isLeader)return finish(localCommit(kind,payload,meta));
 return remoteCommit(kind,payload,meta).then(finish);
}
function currentStatus(){return resolvePetStatuses(pets,state).status;}
// App-level wrapper keeps the default eligibility argument in this build's state.
function careRanking(petsArg,statusMap){
 const st=statusMap||currentStatus(), list=petsArg||pets;
 return list.filter(p=>p&&Number.isInteger(Number(p.i))&&petEligible(p.i,st))
  .map(p=>Number(p.i)).sort((a,b)=>((Number(list[b]&&list[b].risk)||0)-(Number(list[a]&&list[a].risk)||0))||(a-b));
}
function canonicalRecords(status){status=status||currentStatus();return pets.map(p=>({...p,status:petStatus(p.i,status),eligible:petEligible(p.i,status)}));}
function isEligible(i,status){return petEligible(i,status||currentStatus());}
function passNextFor(status){const cand=pets.filter(p=>petEligible(p.i,status)).sort((a,b)=>((b.risk||0)-(a.risk||0))||(a.i-b.i));return cand.length?cand[0].i:null;}

const money=c=>'RM'+(c/100).toFixed(c%100?2:0),pct=p=>(p.risk*100).toFixed(1)+'%';
const age=p=>p.Age<12?p.Age+' months':Math.floor(p.Age/12)+' yr'+(p.Age%12?' '+p.Age%12+' mo':'');
const item=id=>CARE_ITEMS.find(x=>x.id===id)||CARE_ITEMS[0];
const allAllocs=()=>state.gifts.flatMap(g=>g.allocations||[]);
const boostPaid=i=>pets[i].start+allAllocs().filter(a=>a.kind==='boost'&&a.i===i).reduce((s,a)=>s+(a.donor||0)+(a.match||0),0);
const carePaid=i=>allAllocs().filter(a=>a.kind==='care'&&a.i===i).reduce((s,a)=>s+(a.donor||0),0);
const leftBoost=i=>Math.max(0,BOOST_GOAL-boostPaid(i));
const leftCare=i=>Math.max(0,CARE_CAP-carePaid(i));
const anyGoalLeft=i=>isEligible(i)&&(leftBoost(i)>0||leftCare(i)>0);
const balances=()=>({boost:pets.map(p=>boostPaid(p.i)),care:pets.map(p=>carePaid(p.i))});
const photo=(p,c='')=>`<div role="img" aria-label="Illustration of ${esc(p.Name)}" class="photo ${c}" style="--x:${[.22,50,99.78][p.i%3]}%;--y:${p.i<3?.45:99.55}%"></div>`;
const meter=(v,max,compact=false)=>`<div class="meter${compact?' compact':''}"><div style="width:${Math.max(0,Math.min(100,100*v/max))}%"></div></div>`;
const row=(a,b)=>`<div class="row"><span>${a}</span><b>${b}</b></div>`;
const pair=p=>`<div class="pair">${photo(p,'thumb')}<div><b>${esc(p.Name)}</b><div class="small">${age(p)} · ${esc(p.place)}</div></div></div>`;
const lead=(a,b,c)=>`<div class="lead"><div class="eyebrow">${a}</div><h1>${b}</h1><p>${c}</p></div>`;
const ICONS={
 treat:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="6" width="15" height="12" rx="4" fill="currentColor"/><circle cx="9" cy="11" r="1.3" fill="#fff9e9"/><circle cx="14.5" cy="13" r="1.3" fill="#fff9e9"/></svg>',
 toy:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="14" r="6" fill="currentColor"/><circle cx="17" cy="6" r="3" fill="currentColor"/><path d="M12.5 8.5L15 9.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
 boost:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l2.9 6 6.6.8-4.8 4.6 1.2 6.6L12 16.8 6.1 20l1.2-6.6L2.5 8.8 9.1 8z" fill="currentColor"/></svg>',
 bed:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13h18v6H3zM4 9h5.5v4H3v-3a1 1 0 0 1 1-1zm8 0h5a3 3 0 0 1 3 3v1h-8z" fill="currentColor"/><path d="M8 14l2 5H4z" fill="currentColor"/></svg>',
 vet:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" fill="currentColor"/></svg>'
};
const icon=id=>ICONS[item(id).kind==='boost'?'boost':id]||ICONS.treat;
function progress(p){
 const b=boostPaid(p.i), c=carePaid(p.i);
 return `<div class="row small"><b>${money(b)} of RM14 boost</b><span>${leftBoost(p.i)?money(leftBoost(p.i))+' to go':'✓ boost funded'}</span></div>${meter(b,BOOST_GOAL,true)}`+
        `<div class="row small"><b>Care goal ${money(c)} of RM60</b><span>${leftCare(p.i)?money(leftCare(p.i))+' left':'✓ care full'}</span></div>${meter(c,CARE_CAP,true)}`;
}
function modal(title,body,view=''){
 setCheckoutSummary('');
 box.querySelectorAll('video').forEach(v=>v.pause());
 $('content').innerHTML=`<div class="eyebrow">Simulation</div><h2 id="title">${esc(title)}</h2>${body}`;
 box.dataset.view=view||'';
 if(!box.open)box.showModal();
 const content=$('content');if(content)content.scrollTop=0;
 box.scrollTop=0;
}
function setCheckoutSummary(html){
 const el=$('checkout-summary');
 if(!el)return;
 if(html){el.innerHTML=html;el.hidden=false;}
 else{el.innerHTML='';el.hidden=true;}
}
function giftSummaryHtml(q){
 const recipients=(q&&q.lines?new Set(q.lines.map(l=>Number(l.i))).size:0);
 const match=q&&q.kind==='boost'?q.matchTotal:0;
 return `<b>Donor ${money(q?q.charge:0)}</b> · Match ${money(match)} · ${recipients} recipient${recipients===1?'':'s'} · Simulation · no payment taken`;
}
function careGoalNote(){
 return `<div class="care-note"><b>Care Shelf:</b> each pet has a <b>RM60 care goal</b>. Your gift stays with this pet unless you choose to share. Anything we can't allocate stays uncharged.</div>`;
}
function home(){
 const status=currentStatus();
 const records=DISPLAY_ORDER.map(id=>pets.find(p=>p.i===id)).filter(Boolean).map(p=>({...p,status:petStatus(p.i,status),eligible:petEligible(p.i,status)})).filter(r=>r.status!=='invalid');
 const eligible=records.filter(r=>r.eligible);
 const available=eligible.filter(r=>anyGoalLeft(r.i));
 const p=available[0]||null;
 const heroPet=p||eligible[0]||null;
 const cohortFinished=eligible.length===0;
 const allFunded=!cohortFinished&&available.length===0;
 let heroCopy,heroAction;
 if(cohortFinished){
  heroCopy=`<div class="eyebrow">The Overlooked Fund</div><h1>The cohort is<br><em>complete.</em></h1><p>All six fictional pets have simulated adoption updates. New gifts are disabled on this finished cohort; your receipt history and My Virtual Fosters stay available. Use Reset demo to replay the loop.</p>`;
  heroAction=`<span class="pill">Cohort finished · no eligible recipients</span>`;
 }else if(p){
  const bq=buildGiftQuote(1400,'boost','boost','Featured Boost',p.i,'single',pets,balances(),status);
  const finishLabel=bq.charge>0?`Finish ${esc(p.Name)}’s boost · ${money(bq.charge)}`:`Help ${esc(p.Name)}`;
  heroCopy=`<div class="eyebrow">The Overlooked Fund</div><h1>Help a pet<br>get <em>noticed.<svg viewBox="0 0 210 10"><path d="M2 8 Q83 -2 206 6" fill="none" stroke="#ffbd57" stroke-width="3" stroke-linecap="round"/></svg></em></h1>
 <p>Radar finds pets who may wait longer for a home. Help fund a featured listing so more people can see them.</p>`;
  heroAction=`<div class="actions"><button class="gold" id="hero-finish" onclick="give(${p.i},${bq.charge>0?"'boost'":"'treat'"})">${finishLabel}</button><button class="btn ghost" id="hero-choose" onclick="give(${p.i})">Choose a different gift</button></div>`;
 }else{
  heroCopy=`<div class="eyebrow">The Overlooked Fund</div><h1>Every eligible pet is<br><em>fully cared for.</em></h1><p>All active goals in this cohort are funded. Gifts are disabled until a fresh listing or a reset; adopted and withdrawn records remain excluded.</p>`;
  heroAction=`<div class="actions"><span class="pill">All eligible goals funded</span><a class="btn ghost" href="#pets">Meet the pets ↓</a></div>`;
 }
 main.innerHTML=`<section class="hero"><div class="copy">${heroCopy}${heroAction}<div class="notice">Simulation · Fictional pets · No money moves</div></div>
 ${heroPet?`<div class="frame">${photo(heroPet)}<div class="tag"><strong>${esc(heroPet.Name)}</strong><span>${age(heroPet)} · ${esc(heroPet.place)}, Malaysia</span></div></div>`:''}</section>
 <section id="pets"><div class="row section"><h2>Meet the pets</h2><div class="actions filters">${['All pets','Dogs','Cats'].map(f=>`<button aria-pressed="${filter===f}" onclick="filter='${f}';home();document.querySelector('[aria-pressed=true]').focus({preventScroll:true})">${f}</button>`).join('')}</div></div>
 <p class="section-note">Care Shelf gifts from RM5 · RM60 care goal per pet · 1:1 demo match applies to Featured Boost only. <a href="#about">How the loop works</a></p>
 <div class="grid">${records.filter(r=>filter==='All pets'||filter===(r.Type===1?'Dogs':'Cats')).map(r=>{
  const badge=r.status==='adopted'?'Adopted (simulated)':r.status==='withdrawn'?'Withdrawn':(leftBoost(r.i)?money(leftBoost(r.i))+' to go':'✓ Boost funded');
  const action=r.eligible?(anyGoalLeft(r.i)?`<button class="full" onclick="give(${r.i})">Help ${esc(r.Name)} →</button>`:`<button class="full" disabled>Goals fully funded</button>`):`<button class="full" disabled>${r.status==='adopted'?'Adopted (simulated)':'Not eligible'}</button>`;
  return `<article class="card" data-pet="${r.i}" data-status="${r.status}"><div class="cover">${photo(r)}<span class="badge">${badge}</span></div><div class="pad"><div class="row"><h3>${esc(r.Name)}</h3><span class="small">${age(r)} · ${esc(r.place)}</span></div><p class="grow">${esc(r.Description)}</p>${progress(r)}${action}</div></article>`;
 }).join('')}</div></section>${passSection()}`;
}
function passUpdates(p){
 return [
  `Week 1 (simulated): after breakfast — ${p.Name} settled in for a quiet morning.`,
  `Week 2 (simulated): care-team note — ${p.Name} enjoyed a gentle brush and quiet lap time.`,
  `Week 3 (simulated): playtime — ${p.Name} playing with a favourite toy between naps.`,
  `Week 4 (simulated): care update — ${p.Name} is still waiting; your foster pass keeps sharing the listing.`
 ];
}
function badgeSvg(name){
 return `<svg viewBox="0 0 320 120" class="badge-svg" role="img" aria-label="Virtual Foster badge (simulated)"><rect width="320" height="120" rx="18" fill="#164B3C"/><circle cx="50" cy="60" r="26" fill="#FFB547"/><path d="M38 66c6-14 18-14 24 0M42 58h.1M58 58h.1" stroke="#164B3C" stroke-width="4" fill="none" stroke-linecap="round"/><text x="94" y="48" fill="#FAF8F3" font-family="DM Sans, Arial" font-size="13" font-weight="700" letter-spacing="1.4">VIRTUAL FOSTER</text><text x="94" y="74" fill="#FFB547" font-family="Fraunces, Georgia" font-size="24">${esc(name)}</text><text x="94" y="96" fill="#DDF5E8" font-family="DM Sans, Arial" font-size="11">RM15/month · simulated badge</text></svg>`;
}
function passSection(){
 const pass=state.pass;
 const status=currentStatus();
 const hasEligible=pets.some(p=>petEligible(p.i,status));
 if(!pass.active){
  if(!hasEligible){
   return `<section id="pass" class="section pass-wrap"><div class="card pad pass-card"><div class="eyebrow">Cohort finished · Simulated</div><h2>Virtual Foster Pass</h2><p>All six fictional pets have simulated adoption updates. No new pass pairing or gift can start on a finished cohort; your receipt history and My Virtual Fosters remain available. Use Reset demo to replay.</p><button class="gold" id="pass-start" disabled>No eligible pets remaining</button></div></section>`;
  }
  return `<section id="pass" class="section pass-wrap"><div class="card pad pass-card"><div class="eyebrow">Optional · Simulated</div><h2>Virtual Foster Pass</h2><p>Can’t adopt right now? A <b>RM15/month simulated pass</b> pairs you with one ML-selected overlooked pet at a time, with weekly illustrated care updates and a shareable Virtual Foster badge. Starting the pass allocates no gift, boost or care funds and takes no payment — it records a simulated pairing only. On a simulated adoption you get a celebration card and pair the next eligible overlooked pet.</p><ul class="pass-points"><li>Records a simulated pairing only — allocates no gift, boost or care funds</li><li>One ML-selected eligible overlooked pet at a time</li><li>Illustrated weekly updates</li><li>Shareable Virtual Foster badge</li><li>Simulated adoption → celebration + next eligible pet</li></ul><button class="gold" id="pass-start" onclick="startPass()">Start Virtual Foster Pass · RM15/month (simulated)</button><p class="small">Simulated, cancellable, no money moves. Cancelling stops the active pairing, future weekly updates and badge sharing; it does not remove gifts, receipts or My Virtual Fosters history.</p></div></section>`;
 }
 const idx=pass.pet==null?passNext():pass.pet;
 if(idx==null){
  return `<section id="pass" class="section pass-wrap"><div class="card pad pass-card active-pass"><div class="row"><div><div class="eyebrow">Finished cohort · Simulated</div><h2>Virtual Foster Pass</h2></div><span class="pill">RM15/month</span></div>
  <p>Every fictional pet in this cohort has a simulated adoption. There is no eligible pet left to roll over to, so no new allocation starts; your history stays available in My Virtual Fosters. Use Reset demo to replay.</p>
  <div class="actions pass-actions"><button class="link" id="pass-cancel" onclick="cancelPass()">Cancel pass (simulated)</button></div></div></section>`;
 }
 const p=pets[idx];
 const list=passUpdates(p), shown=list.slice(0,Math.min(list.length,1+(pass.updates||0)));
 return `<section id="pass" class="section pass-wrap"><div class="card pad pass-card active-pass"><div class="row"><div><div class="eyebrow">Active · Simulated</div><h2>Virtual Foster Pass</h2></div><span class="pill">RM15/month</span></div>
 <p>You are paired with <b>${esc(p.Name)}</b> — one ML-selected eligible overlooked pet. This simulated pass allocates no gift, boost or care funds — it records a pairing only. Cancelling stops this pairing, future weekly simulated updates and badge sharing; existing gifts, receipts and history stay. <button class="link" id="pass-cancel-top" onclick="cancelPass()">Cancel pass (simulated)</button></p>
 <div class="pass-grid"><div>${pair(p)}${progress(p)}${badgeSvg(p.Name)}</div><div><h3 class="small-h">Weekly simulated updates</h3>${shown.map((t,j)=>`<div class="update-line">${j===0||j===2?`<img loading="lazy" class="week-art" alt="${esc(p.Name)} · simulated ${j===0?'breakfast':'playtime'} illustration" src="${clipPath(p.i,j===0?'treat':'toy','webp')}">`:''}${esc(t)}</div>`).join('')}<button class="outline full" id="pass-next" onclick="nextWeekly()" ${pass.updates>=list.length-1?'disabled':''}>${pass.updates>=list.length-1?'All 4 weekly updates shown (simulated)':'Show next weekly update (simulated)'}</button></div></div>
 <div class="actions pass-actions"><button class="gold" id="pass-share" onclick="shareCard('pass')">Share Virtual Foster badge</button><button class="outline" id="pass-adopt" onclick="simulateAdoption()">Simulate adoption update</button><button class="link" id="pass-cancel" onclick="cancelPass()">Cancel pass (simulated)</button></div></div></section>`;
}

// --- P02: named gift preview, explicit single/share choice, one quote object ---
let activeGiftUi=null;
function numWord(n){return ({1:'one',2:'two',3:'three',4:'four',5:'five',6:'six'})[n]||String(n);}
function giftSingleCopy(q){
 if(!q.targetEligible)return `${q.targetName||'This pet'} is no longer eligible.`;
 if(q.charge<=0)return q.kind==='boost'?`${q.targetName}’s boost goal is already full.`:`${q.targetName}’s care goal is already full.`;
 let s=`Finish ${q.targetName}’s ${q.kind==='boost'?'boost':'care gift'} for ${money(q.charge)}.`;
 if(q.matchTotal>0)s+=` A sponsor adds ${money(q.matchTotal)}.`;
 return s;
}
function giftShareCopy(q){
 if(q.charge<=0)return 'No eligible recipients for this gift right now.';
 return `Share ${money(q.charge)} across ${numWord(q.eligibleRecipients)} ${q.eligibleRecipients===1?'pet':'pets'}. See the split.`;
}
function recipientRowHtml(l,pet){
 const name=pet?pet.Name:(l.name||'Recipient');
 const purpose=l.purpose||(l.kind==='boost'?'Featured boost':'Care Shelf care');
 const donor=l.donor||0, sponsor=l.sponsor!=null?l.sponsor:(l.match||0);
 const detail=l.previous!=null&&l.after!=null
  ? `<div class="row small"><span>Balance</span><b>${money(l.previous)} → ${money(l.after)}</b></div>`
  : '';
 const elig=`<div class="row small"><span>Eligibility</span><b>${l.eligible===false?'Ineligible':'Eligible'}</b></div>`;
 return `<div class="quote-line recipient">
  <div class="recipient-row">
   ${pet?photo(pet,'thumb'):''}
   <div class="recipient-main"><b>${esc(name)}</b></div>
   <div class="recipient-amounts"><span><small>Donor pays</small><b>${money(donor)}</b></span><span><small>Sponsor adds</small><b>${money(sponsor)}</b></span></div>
  </div>
  <details class="recipient-detail"><summary>Purpose, Balance &amp; Eligibility · ${esc(name)}: ${esc(purpose)}${l.previous!=null&&l.after!=null?' · Balance '+money(l.previous)+' → '+money(l.after):''} · ${l.eligible===false?'Ineligible':'Eligible'}</summary>
   <div class="row small"><span>Purpose</span><b>${esc(purpose)}</b></div>
   <div class="row small"><span>Donor pays</span><b>${money(donor)}</b></div>
   <div class="row small"><span>Sponsor adds</span><b>${money(sponsor)}</b></div>
   ${detail}${elig}
  </details>
 </div>`;
}
function quoteLinesHtml(q){
 if(!q.lines.length)return `<p class="small">No eligible recipient can receive this gift. Nothing will be charged.</p>`;
 return q.lines.map(l=>{
  const p=pets.find(x=>Number(x.i)===Number(l.i));
  return recipientRowHtml(l,p);
 }).join('');
}
function quoteLedgerHtml(q){
 return `<div class="mint" id="ledger" aria-live="polite">${row('Gift',esc(q.itemName)+' · '+money(q.price))}${row('You pay (simulated)',money(q.charge))}${row('Sponsor match (boost only)',q.kind==='boost'?money(q.matchTotal):'RM0 · care not matched')}${row('Total to goals',money(q.charge+q.matchTotal))}${q.unallocated?row('Uncharged · not allocated',money(q.unallocated)):''}</div>`;
}
function renderGiftPreview(i,itemId,mode,notice=''){
 const p=pets.find(x=>Number(x.i)===Number(i));
 const el=$('gift-preview');
 if(!p||!el)return;
 const it=item(itemId);
 selectedItem=it.id;
 document.querySelectorAll('.gift-opt').forEach(b=>{const on=b.dataset.item===it.id;b.classList.toggle('sel',on);b.setAttribute('aria-pressed',on)});
 const status=currentStatus(), bal=balances();
 const singleQ=buildGiftQuote(it.price,it.kind,it.id,it.name,i,'single',pets,bal,status);
 const shareQ=buildGiftQuote(it.price,it.kind,it.id,it.name,i,'share',pets,bal,status);
 const q=(mode==='share')?shareQ:singleQ;
 if(!q.txnId){q.stateRevision=state.revision||0;q.resetGeneration=state.resetGeneration||0;q.txnId=makeTxnId();}
 activeGiftUi={i:Number(i),itemId:it.id,mode:q.mode,quote:q,committed:false,inFlight:false,stale:false,
  txnId:q.txnId,stateRevision:q.stateRevision,resetGeneration:q.resetGeneration};
 const shareSame=shareQ.signature===singleQ.signature||(!shareQ.rolled&&shareQ.charge===singleQ.charge);
 const shareDisabled=shareQ.charge<=0||shareSame;
 let warn='';
 if(!q.targetEligible)warn=`<div class="rate-warn">${esc(q.targetName||'This pet')} is no longer eligible (adopted or withdrawn). Nothing has been charged.${q.mode==='single'?' Pick an eligible pet to give, or reset the demo.':' Only eligible pets appear in the updated split.'}</div>`;
 else if(!q.lines.length)warn='<div class="rate-warn">No eligible recipient can receive this gift right now. Nothing will be charged.</div>';
 const appliedNotice=notice?`<div class="rate-warn" role="alert">${esc(notice)}</div>`:'';
 const choice=`<div class="quote-choices" role="group" aria-label="Choose how this simulated gift is applied">
  <button type="button" id="mode-single" class="mode-opt ${q.mode==='single'?'sel':''}" aria-pressed="${q.mode==='single'}" onclick="setGiftMode('single')"><b>${esc(giftSingleCopy(singleQ))}</b><small>Selected pet only · anything that does not fit stays uncharged</small></button>
  <button type="button" id="mode-share" class="mode-opt ${q.mode==='share'?'sel':''}" aria-pressed="${q.mode==='share'}" onclick="setGiftMode('share')" ${shareDisabled?'disabled':''}><b>${shareSame?'No split needed':esc(giftShareCopy(shareQ))}</b><small>${shareSame?'No remaining funds to share for this gift':'Explicit consent to share remaining funds across eligible pets'}</small></button>
 </div>`;
 const confirmLabel=q.charge>0?`Confirm ${money(q.charge)} simulated gift →`:'Nothing to charge';
 const bonus=['toy','treat'].includes(q.itemId)&&q.charge>0?q.lines.map(l=>{
  const seen=clipsFor(l.i).includes(q.itemId);
  return `<div class="small clip-tip"><b>${esc(pets[l.i].Name)} · ${seen?'Clip already saved':'First gift of this kind · 5 sec'}</b><br>${seen?'Replay the original in My Virtual Fosters. Repeat gifts don’t create new clips.':'A prerecorded animation plays after confirmation. No live feed.'} ${q.itemId==='treat'?'Gifts support care. Staff decide when and how much to feed.':'Playtime follows the pet’s routine.'}</div>`;
 }).join(''):'';
 el.innerHTML=warn+appliedNotice+bonus+choice+`<h3 class="small-h">Where this gift goes</h3>${quoteLinesHtml(q)}${quoteLedgerHtml(q)}
  <div id="gift-msg" aria-live="polite"></div>
  <form id="gift"><div class="sim-confirm">Simulation · no payment taken</div><button class="full gold" id="gift-confirm" type="submit" ${q.charge<=0?'disabled':''}>${esc(confirmLabel)}</button></form>`;
 $('gift').onsubmit=e=>{e.preventDefault();confirmGift();};
 setCheckoutSummary(giftSummaryHtml(q));
}
function giftTileHtml(p,it){
 return `<button type="button" class="gift-opt ${selectedItem===it.id?'sel':''}" data-item="${it.id}" aria-pressed="${selectedItem===it.id}" onclick="selectItem(${p.i},'${it.id}')">${icon(it.id)}<b>${esc(it.name)}</b><span>${money(it.price)}</span><small>${esc(it.blurb)}</small></button>`;
}
function showGiftOptions(){
 const grid=$('gift-opts');if(grid)grid.hidden=false;
 const sp=$('selected-product');if(sp)sp.hidden=true;
 const cg=$('change-gift');if(cg)cg.hidden=true;
}
function give(i,itemId){
 const p=pets.find(x=>Number(x.i)===Number(i));
 if(!p)return;
 const status=currentStatus();
 if(!petEligible(p.i,status)){
  modal(p.Name,`<p><b>${esc(p.Name)}</b> is ${esc(petStatus(p.i,status))} and is not eligible to receive simulated gifts. Adopted, withdrawn and invalid records never qualify. Past receipts remain in your history.</p><button class="gold full" onclick="box.close()">Done</button>`,'gift');
  return;
 }
 const direct=!!itemId;
 if(itemId)selectedItem=itemId;
 const it=item(selectedItem);
 const tiles=`<div class="gift-grid" id="gift-opts" role="group" aria-label="Choose a simulated Care Shelf gift"${direct?' hidden':''}>${CARE_ITEMS.map(x=>giftTileHtml(p,x)).join('')}</div>`;
 const product=direct
  ? `<div class="selected-product" id="selected-product">${icon(it.id)}<div><b>${esc(it.name)}</b> <span>${money(it.price)}</span><small>${esc(it.blurb)}</small></div></div><button type="button" class="outline" id="change-gift" onclick="showGiftOptions()">Choose a different gift</button>`
  : '';
 modal(p.Name,(direct?pair(p):pair(p)+progress(p)+`<p>${esc(p.Description)}</p>`)+careGoalNote()+product+tiles+
  `<div id="gift-preview" aria-live="polite"></div>`+
  `<details class="checkout-details"><summary>Checkout details</summary><p class="small">Simulated checkout · no money moves or physical fulfilment. Demo sponsor matches <b>Featured Boost only</b> 1:1 up to RM14 per pet are simulated; Care Shelf items are not matched and operating costs are funded separately. Shared bot guard: 5 gifts per 10 seconds per session across gifts and sponsor confirmations; per-pet care cap RM60. Browser storage is a local simulation only.</p></details>`+
  `<details><summary>Why this pet?</summary>Radar estimates a ${pct(p)} chance of waiting over 100 days for adoption, based on historical profiles. All six pets are fictional examples. A promotion buys visibility; adoption is never guaranteed. Only eligible pets can receive funds; sharing is an explicit choice.</details>`,'gift');
 renderGiftPreview(p.i,selectedItem,'single');
}
function selectItem(i,id){
 selectedItem=id;
 renderGiftPreview(i,id,'single');
}
function setGiftMode(mode){
 if(!activeGiftUi)return;
 renderGiftPreview(activeGiftUi.i,activeGiftUi.itemId,mode);
}
function markGiftStale(msg){
 if(!activeGiftUi||activeGiftUi.committed)return;
 activeGiftUi.stale=true;
 const btn=$('gift-confirm');
 if(btn)btn.disabled=true;
 const el=$('gift-msg');
 if(el)el.innerHTML=`<div class="rate-warn" role="alert">${esc(msg)} <button type="button" class="outline" id="gift-review" onclick="reviewGift()">Review updated split</button></div>`;
}
function reviewGift(){
 if(!activeGiftUi)return;
 renderGiftPreview(activeGiftUi.i,activeGiftUi.itemId,activeGiftUi.mode);
}
function confirmGift(){
 const ui=activeGiftUi;
 if(!ui||ui.committed||ui.inFlight||ui.stale)return;
 ui.inFlight=true;
 const it=item(ui.itemId);
 const payload={i:ui.i,itemId:it.id,mode:ui.mode,signature:ui.quote.signature};
 const meta={txnId:ui.txnId,expectedRevision:ui.stateRevision,expectedResetGeneration:ui.resetGeneration};
 const onDone=res=>{
  ui.inFlight=false;
  if(!res.ok){
   if(res.duplicate){
    const el=$('gift-msg');if(el)el.innerHTML='<div class="rate-warn">This simulated confirmation was already recorded.</div>';
    return;
   }
   if(res.stale){
    // Never silently move an individual gift: show the recalculated split and require fresh consent.
    const msg=res.reason==='reset'
     ? 'The quote changed before confirmation: the demo was reset in another tab. Nothing was charged — review the updated split and confirm again.'
     : 'The quote changed before confirmation (a pet became ineligible, a goal filled, the sponsor match changed, or another tab updated the demo). Nothing was charged — review the updated split and confirm again.';
    renderGiftPreview(ui.i,ui.itemId,ui.mode,msg);
    return;
   }
   const el=$('gift-msg');
   if(el)el.innerHTML=`<div class="rate-warn">${esc(res.error||'Nothing was charged.')}</div>`;
   return;
  }
  ui.committed=true;
  if(res.result&&res.result.gift){render();receipt(res.result.gift);}
 };
 return submitMutation('gift-confirm',payload,meta,onDone);
}
function stepGiftQuote(q,itemId,meta){
 meta=meta||{};
 const it=item(itemId), now=Date.now();
 const rl=rateCheck(state.rateTimes,now);
 if(!rl.allowed)return {error:'Slow down — this demo allows 5 simulated gifts per 10 seconds per session. Try again in '+Math.max(1,Math.ceil(rl.retryAfterMs/1000))+'s.'};
 if(!q.lines.length||q.charge<=0)return {error:'No eligible recipient can receive this gift right now.'};
 const bal=balances();
 state.rateTimes=[...rl.recent,now];
 const boostAdded=x=>q.lines.filter(a=>a.i===x&&a.kind==='boost').reduce((s,a)=>s+a.donor+a.sponsor,0);
 const careAdded=x=>q.lines.filter(a=>a.i===x&&a.kind==='care').reduce((s,a)=>s+a.donor,0);
 const touched=[...new Set(q.lines.map(a=>a.i))];
 const boostFunded=touched.filter(x=>bal.boost[x]<BOOST_GOAL&&(bal.boost[x]+boostAdded(x))>=BOOST_GOAL);
 const careFull=touched.filter(x=>bal.care[x]<CARE_CAP&&(bal.care[x]+careAdded(x))>=CARE_CAP);
 let title='Thank you!';
 if(boostFunded.length)title=pets[boostFunded[0]].Name+' is funded!';
 else if(careFull.length)title=pets[careFull[0]].Name+'’s care goal is full!';
 const quote={
  itemId:it.id,itemName:it.name,kind:it.kind,mode:q.mode,target:q.target,targetName:q.targetName,price:q.price,
  lines:q.lines.map(l=>({...l})),charge:q.charge,matchTotal:q.matchTotal,total:q.total,
  rolled:q.rolled,unallocated:q.unallocated,signature:q.signature,
  stateRevision:state.revision||0,resetGeneration:state.resetGeneration||0,txnId:meta.txnId||q.txnId||null
 };
 const g={id:state.gifts.length+1,itemId:it.id,itemName:it.name,kind:it.kind,mode:q.mode,
  donor:q.charge,match:q.matchTotal,total:q.charge+q.matchTotal,
  allocations:q.lines.map(l=>({i:l.i,kind:l.kind,donor:l.donor,match:l.sponsor})),
  quote,rolled:q.rolled,unallocated:q.unallocated,target:q.target,title,at:now,pool:false,icon:it.id,
  txnId:quote.txnId,stateRevision:quote.stateRevision,resetGeneration:quote.resetGeneration};
 state.gifts.push(g);
 updateFostersForGift(g,now);
 return {gift:g};
}
function stepGift(i,itemId,mode='single'){
 const it=item(itemId);
 const q=buildGiftQuote(it.price,it.kind,it.id,it.name,i,mode,pets,balances(),currentStatus());
 const res=stepGiftQuote(q,it.id,{txnId:q.txnId});
 return res.error?null:res.gift;
}
function sendGift(i,itemId,mode='single'){
 const onDone=res=>{
  if(!res.ok||!res.result||!res.result.gift)return;
  render();receipt(res.result.gift);
 };
 return submitMutation('direct-gift',{i:i,itemId:itemId,mode:mode},{txnId:makeTxnId()},onDone);
}
function updateFostersForGift(g,now){
 const uniq=[...new Set(g.allocations.map(a=>a.i))];
 for(const i of uniq){
  ensureFoster(i,now);
  const f=state.fosters[i];
  f.lastGiftId=g.id;
  const kinds=[...new Set(g.allocations.filter(a=>a.i===i).map(a=>a.kind==='care'?'care':'boost'))];
  const label=g.pool?'Sponsor pool allocation ('+kinds.join(' + ')+')':(g.kind==='care'?g.itemName+' symbolic care gift':g.itemName+' featured boost');
  f.events.push({type:'delivered',label:label+' · simulated symbolic record (no physical fulfilment)',at:now});

  f.outcome=f.outcome==='adopted'||state.pass.adopted.includes(Number(i))?'adopted':'waiting';

 }
}
function ensureFoster(i,now){
 if(!state.fosters[i]){
  state.fosters[i]={i,joinedAt:now,events:[{type:'funded',label:'Funded · joined your Virtual Fosters shelf (simulated)',at:now}],outcome:'waiting'};
 }
 if(!Array.isArray(state.fosters[i].events))state.fosters[i].events=[];
 return state.fosters[i];
}
// Every clip is derived from confirmed, positive ledger allocations, including
// older gifts on this device. Viewing media never writes to the gift ledger.
const clipKeys=['brownie','milo','kopi','luna','teddy','pepper'];
// Same-origin, reviewed, consented clips may replace the corresponding
// files in a separate shelter deployment. Demo captions describe these assets.
function clipPath(i,key,ext){
 const path='clips/'+clipKeys[i]+'-'+key+'.'+ext;
 return window.localMedia?.[path]||path;
}
function earned(g,i){
 return g&&!g.pool&&['treat','toy'].includes(g.itemId)&&
  g.allocations?.some(a=>a.i===i&&a.kind==='care'&&a.donor>0);
}
function clipsFor(i){
 return [...new Set(state.gifts.filter(g=>earned(g,i)).map(g=>g.itemId))];
}
function clipPanel(p,key){
 const toy=key==='toy', desc=toy?'chases a bouncing ball':'catches a biscuit';
 const label=p.Name+' '+desc;
 return `<section class="reward" data-pet-id="${p.i}" data-gift="${key}">
 <div class="row"><b>${toy?'Playtime':'Treat time'} with ${esc(p.Name)}</b><small>5 sec</small></div>
 <video playsinline muted controls preload="none" aria-label="${esc(label)}. Silent demo animation." poster="${clipPath(p.i,key,'webp')}"></video>
 <div class="row"><span class="small">Prerecorded animation · no live feed</span><button class="outline clip-play" >Play clip</button></div>
 <div class="small welfare">${toy?'Pets play on their own schedule.':'Staff set feeding times and portions. Gifts never trigger extra treats.'} Repeat gifts keep the same clip.</div>
 <div role="status" class="small clip-status"></div></section>`;
}
function playReward(panel){
 const i=Number(panel.dataset.petId), key=panel.dataset.gift;
 if(!clipsFor(i).includes(key)||!box.open)return;
 const v=panel.querySelector('video');
 if(!v.src)v.src=clipPath(i,key,'mp4');
 if(v.ended)v.currentTime=0;
 v.play().catch(()=>{if(!v.error&&box.open&&v.isConnected)panel.querySelector('.clip-status').textContent='Tap play to start the clip.'});
}
function bindRewards(auto=false){
 const panels=Array.from(box.querySelectorAll('.reward'));
 panels.forEach(panel=>{
  const v=panel.querySelector('video'), btn=panel.querySelector('.clip-play'), msg=panel.querySelector('.clip-status');
  const i=Number(panel.dataset.petId),key=panel.dataset.gift;
  v.muted=true;
  v.onplay=()=>{
   box.querySelectorAll('video').forEach(a=>{if(a!==v)a.pause()});
   msg.textContent='';btn.textContent='Pause';
  };
  v.onpause=()=>{btn.textContent=v.ended?'Replay':'Resume'};
  v.onended=()=>{btn.textContent='Replay'};
  v.onerror=()=>{
   msg.textContent='Clip unavailable. Your gift is saved. Try again from My Virtual Fosters.';
   btn.hidden=true;
   const fallback=new Image();fallback.src=v.poster;fallback.alt=pets[i].Name+(key==='toy'?' playing with a ball':' after a treat')+' (illustration)';
   v.replaceWith(fallback);
  };
  btn.onclick=()=>{if(v.paused)playReward(panel);else v.pause()};
  if(!auto)v.src=clipPath(i,key,'mp4');
 });
 if(auto&&panels.length&&!matchMedia('(prefers-reduced-motion: reduce)').matches)playReward(panels[0]);
 else if(auto&&panels.length){
  const p=panels[0];p.querySelector('video').src=clipPath(Number(p.dataset.petId),p.dataset.gift,'mp4');
 }
}
box.addEventListener('close',()=>box.querySelectorAll('video').forEach(v=>v.pause()));
function dropStage(p,iconId,label){
 return `<div class="drop-stage"><div class="drop-frame">${photo(p,'drop-photo')}</div><div class="treats" aria-hidden="true">${[0,1,2,3,4].map(k=>`<span class="treat t${k}" style="--d:${0.06+k*0.11}s;--l:${12+k*17}%">${icon(iconId)}</span>`).join('')}</div><div class="drop-cap">${esc(label)}</div></div>`;
}
function receipt(g){
 const it={id:g.icon||'treat',kind:g.kind||'care'};
 const allocs=g.allocations||[];
 const primary=allocs.length?pets[allocs[0].i]:(g.target!=null&&pets[g.target]?pets[g.target]:pets[0]);
 const q=g.quote;
 const playable=earned(g,primary.i);
 const first=playable&&!state.gifts.some(x=>x.id<g.id&&x.itemId===g.itemId&&earned(x,primary.i));
 const lineRows=q&&Array.isArray(q.lines)&&q.lines.length?q.lines.map(l=>{
  const pet=pets[l.i];
  return recipientRowHtml(l,pet);
 }).join(''):allocs.map(a=>{
  const pet=pets[a.i], isRoll=a.i!==g.target;
  const detail=a.kind==='boost'?`${money(a.donor)} featured boost${a.match?` + ${money(a.match)} sponsor match`:''}`:`${money(a.donor)} care`;
  return `<div class="alloc">${pair(pet)}<div class="row small"><b>${isRoll?'↪ Rolled over · ':''}${esc(pet.Name)}</b><span>${detail}</span></div>${progress(pet)}</div>`;
 }).join('');
 const donorTotal=q&&q.lines?q.lines.reduce((s,l)=>s+l.donor,0):g.donor;
 const sponsorTotal=q&&q.lines?q.lines.reduce((s,l)=>s+(l.sponsor!=null?l.sponsor:(l.match||0)),0):g.match;
 const matchLine=sponsorTotal?row('Sponsor match (Featured Boost only)',money(sponsorTotal)):row('Sponsor match','RM0 · care items not matched');
 const rollLine=g.rolled?row(g.pool?'Routed beyond first pet (included above)':'Shared to other eligible pets (explicit choice)',money(g.rolled)):'';
 const heldLine=g.unallocated?row('Uncharged · not allocated',money(g.unallocated)):'';
 modal(g.title||'Thank you!',
  `<p>Demo receipt · OR-${String(g.id).padStart(4,'0')} · ${q&&q.mode==='single'?'Single-pet choice':q&&q.mode==='share'?'Explicit shared choice':g.pool?'Sponsor pool':'Simulated gift'}</p>`+
  (first?clipPanel(primary,g.itemId):playable?`<div class="clip-tip">${pair(primary)}<b>Your original clip is saved</b><p>Thank you for supporting ${esc(primary.Name)} again. No new recording or extra ${g.itemId==='toy'?'play session':'feeding'} is triggered.</p><button class="outline" onclick="showFosters()">View saved clips</button></div>`:dropStage(primary,g.pool?'treat':it.id,g.pool?'Simulated sponsor pool allocation':g.itemName+' drop (simulated)'))+
  `<p>${g.pool?`Simulated sponsor pool (${esc(g.itemName)}) allocated across ${new Set(allocs.map(a=>a.i)).size} pet(s), with per-pet caps and overflow.`:`Your simulated ${esc(g.itemName)} is recorded for ${esc(primary.Name)}.`}</p>`+
  lineRows+rollLine+
  `<div class="mint">${row('Your gift (simulated charge)',money(donorTotal))}${matchLine}${row('Total added to goals',money(donorTotal+sponsorTotal))}${heldLine}</div>`+
  `<div class="next-step">${playable?'Replay your 5-second animation in <b>My Virtual Fosters</b>. This is an illustration, not footage of a delivery.':'Visit <b>My Virtual Fosters</b> to follow the pets you supported.'}</div>`+
  `<p class="small">Simulation · no payment taken. No money moved, no physical item was fulfilled, no promotion was placed and no real pet was contacted.</p>`+
  `<div class="receipt-actions"><button class="gold" id="rc-share" onclick="shareCard('gift',${g.id})">Share supporter card</button><button class="outline" id="rc-fosters" onclick="showFosters()">My Virtual Fosters</button><button class="outline" id="rc-next" onclick="nudgeNext(${g.target!=null?g.target:0})">Help the next overlooked pet →</button><button class="outline" id="rc-done" onclick="box.close()">Done</button></div>`,'receipt');
 if(first)bindRewards(true);
 const rcRecipients=q&&Array.isArray(q.lines)&&q.lines.length?new Set(q.lines.map(l=>Number(l.i))).size:new Set(allocs.map(a=>Number(a.i))).size;
 setCheckoutSummary(`<b>Donor ${money(donorTotal)}</b> · Match ${money(sponsorTotal)} · ${rcRecipients} recipient${rcRecipients===1?'':'s'} · Simulation · no payment taken`);
}
function showFosters(){

 const keys=Object.keys(state.fosters).map(Number).sort((a,b)=>(state.fosters[a].joinedAt||0)-(state.fosters[b].joinedAt||0));
 if(!keys.length){
  modal('My Virtual Fosters',`<p>No virtual fosters yet. Send a Care Shelf gift or matched boost and your pet will be added here with a simulated Follow-the-Pet timeline.</p><button class="gold full" onclick="box.close();location.hash='#pets'">Meet the pets →</button>`,'fosters');
  return;
 }
 const cards=keys.map(i=>{
  const f=state.fosters[i], p=pets[i];
  if(!f||!p)return '';
  const delivered=(f.events||[]).filter(e=>e.type==='delivered');
  const videos=clipsFor(i);
  const adopted=!petEligible(i,currentStatus())||f.outcome==='adopted';
  const step=(done,cur,title,sub)=>`<div class="tl-step ${done?'done':''} ${cur?'cur':''}"><span class="dot"></span><div><b>${title}</b><div class="small">${sub}</div></div></div>`;
  return `<div class="foster-card">${pair(p)}${progress(p)}`+
   (delivered.length?step(true,false,'Funded','Joined your Virtual Fosters shelf (simulated).')+
   step(true,false,'Symbolic care / boost recorded',esc(delivered[delivered.length-1].label)):step(true,false,'Virtual Foster Pass','Simulated pairing only. No gift recorded.'))+
   videos.map(k=>clipPanel(p,k)).join('')+
   step(adopted,!adopted,adopted?'Adopted (simulated)':'Still waiting (simulated)',adopted?'Celebration card unlocked (simulated).':'The listing is still open; your support keeps it shared.')+
   `<div class="receipt-actions">${f.lastGiftId?`<button class="outline" onclick="shareCard('gift',${f.lastGiftId})">Share supporter card</button>`:''}<button class="outline" onclick="nudgeNext(${i})">Help the next overlooked pet →</button></div></div>`;
 }).join('');
 modal('My Virtual Fosters',`<p class="small">Saved on this device (localStorage) · local simulation only, no accounts, real pets or payments.</p>${cards}`+
  `<div class="care-note">The first treat and first toy for each pet unlock separate five-second animations. In a shelter pilot, carers could record updates during normal feeding or play. Pets aren’t on camera around the clock. Donations never determine portions or trigger deliveries.</div>`+
  (state.pass.active&&state.pass.pet!=null?`<div class="mint">${row('Virtual Foster Pass','Active · paired with '+esc(pets[state.pass.pet].Name))}</div>`:'')+
  `<button class="full gold" onclick="nudgeNext()">Help the next overlooked pet →</button>`,'fosters');
 bindRewards();
}
function shareSvg(title,petName,lines){
 return `<svg viewBox="0 0 600 340" class="share-svg" role="img" aria-label="${esc(title)}">`+
  `<rect width="600" height="340" rx="26" fill="#164B3C"/>`+
  `<circle cx="76" cy="76" r="34" fill="#FFB547"/><path d="M60 86c8-20 24-20 32 0M66 74h.1M82 74h.1" stroke="#164B3C" stroke-width="5" fill="none" stroke-linecap="round"/>`+
  `<text x="128" y="70" fill="#FAF8F3" font-family="DM Sans, Arial" font-size="16" font-weight="700" letter-spacing="2">${esc(title.toUpperCase())}</text>`+
  `<text x="128" y="102" fill="#DDF5E8" font-family="DM Sans, Arial" font-size="13">The Overlooked Fund · Overlooked Radar</text>`+
  `<text x="54" y="176" fill="#FFB547" font-family="Fraunces, Georgia" font-size="42">${esc(petName)}</text>`+
  lines.map((l,n)=>`<text x="54" y="${224+n*26}" fill="#FAF8F3" font-family="DM Sans, Arial" font-size="15">${esc(l)}</text>`).join('')+
  `<rect x="54" y="294" width="410" height="26" rx="13" fill="#DDF5E8"/><text x="68" y="312" fill="#164B3C" font-family="DM Sans, Arial" font-size="12" font-weight="700">Simulation · no payment taken</text>`+
  `</svg>`;
}
function shareCard(kind,ref){
 let title,petName,lines,text;
 if(kind==='gift'){
  const g=state.gifts.find(x=>x.id===Number(ref));
  if(!g){modal('Share supporter card','<p>No simulated gift yet — send a Care Shelf gift first.</p>','share');return;}
  const recipients=[...new Set(g.allocations.filter(a=>a.donor>0).map(a=>pets[a.i].Name))];
  petName=recipients.length>1?recipients.length+' pets':recipients[0];title='Supporter card';
  lines=[`I gave ${money(g.donor)} to support ${petName} (simulated).`,'The Overlooked Fund · Digital giving'];
  text=`I gave ${money(g.donor)} to support ${recipients.join(', ')} on The Overlooked Fund. Simulation · no payment taken. #OverlookedFund`;
 }else if(kind==='celebration'){
  const refId=ref!=null&&Number.isInteger(Number(ref))?Number(ref):(state.pass.adopted[state.pass.adopted.length-1]??null);
  const p=pets[refId!=null?refId:0];
  petName=p.Name;title='Virtual Foster celebration';
  if(state.pass.pet==null){
   lines=['Simulated adoption · Celebration card','No new pairing is active.'];
   text=p.Name+' found a home in The Overlooked Fund simulation. No payment taken.';
  }else{
  lines=[`${p.Name} found a home in our simulated demo! 🎉`,`My RM15/month Virtual Foster Pass rolls over to the next eligible overlooked pet.`];
  text=`🎉 ${p.Name} found a home in our simulated Overlooked Fund demo! My RM15/month Virtual Foster Pass rolls over to the next eligible overlooked pet. Simulation · no payment taken. #OverlookedFund`;
  }
 }else{
  if(!state.pass.active||state.pass.pet==null){modal('Share Virtual Foster badge','<p>Start the simulated Virtual Foster Pass with an eligible pet first.</p>','share');return;}
  const p=pets[state.pass.pet];petName=p.Name;title='Virtual Foster badge';
  lines=[`I am a simulated Virtual Foster for ${p.Name}.`,`RM15/month · weekly illustrated care updates.`];
  text=`I am a simulated Virtual Foster for ${p.Name} on The Overlooked Fund (RM15/month pass, weekly simulated updates). Simulation · no payment taken. #OverlookedFund`;
 }
 lastShareSVG=shareSvg(title,petName,lines);lastShareText=text;
 modal(title,`<div class="share-preview">${lastShareSVG}</div><label for="share-text">Copyable share text (simulated)</label><textarea id="share-text" rows="3" readonly>${esc(text)}</textarea><div class="receipt-actions"><button class="gold" id="copy-share" onclick="copyShare()">Copy share text</button><button class="outline" id="download-share" onclick="downloadShare()">Download SVG card</button></div><div class="small" id="share-msg" aria-live="polite"></div><button class="outline full" onclick="box.close()">Done</button>`,'share');
}
function copyShare(){
 const ta=$('share-text'),msg=$('share-msg');
 if(!ta)return;
 const ok=()=>{if(msg)msg.textContent='Copied share text (simulated card).';};
 if(navigator.clipboard&&navigator.clipboard.writeText){
  navigator.clipboard.writeText(ta.value).then(ok).catch(()=>{ta.select();try{document.execCommand('copy');ok();}catch(e){if(msg)msg.textContent='Select the text above to copy.';}});
 }else{ta.select();try{document.execCommand('copy');ok();}catch(e){if(msg)msg.textContent='Select the text above to copy.';}}
}
function downloadShare(){
 if(!lastShareSVG)return;
 try{
  const blob=new Blob([lastShareSVG],{type:'image/svg+xml'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='overlooked-fund-card.svg';document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  const msg=$('share-msg');if(msg)msg.textContent='SVG card downloaded (simulated).';
 }catch(e){const msg=$('share-msg');if(msg)msg.textContent='Download unavailable in this browser.';}
}
function nudgeNext(exclude){
 const status=currentStatus();
 const eligibleCount=pets.filter(p=>petEligible(p.i,status)).length;
 let order=careRanking(pets,status);
 const ex=Number(exclude);
 if(Number.isInteger(ex)&&order.includes(ex))order=[...order.filter(i=>i!==ex),ex];
 const next=order.find(i=>anyGoalLeft(i));
 if(next==null){
  const finished=eligibleCount===0;
  modal(finished?'Cohort finished — all six pets adopted':(eligibleCount===0?'No eligible recipients':'All eligible goals are full'),
   `<p>${finished?'All six fictional pets have simulated adoption updates. There is no eligible recipient left; new gifts are disabled. Your receipt history remains available.':'Every eligible simulated care goal and boost is full. Adopted, withdrawn and invalid records stay excluded. Use Reset demo to replay.'}</p><button class="gold full" onclick="box.close()">Done</button>`,'nudge');
  return;
 }
 give(next);
}
function passNext(){return passNextFor(currentStatus());}
function startPass(){
 const onDone=res=>{
  if(!res.ok)return;
  render();
  setTimeout(()=>{const el=$('pass');if(el)el.scrollIntoView({block:'center',behavior:'smooth'});},60);
 };
 return submitMutation('pass-start',{}, {txnId:makeTxnId()}, onDone);
}
function cancelPass(){
 return submitMutation('pass-cancel',{}, {txnId:makeTxnId()}, res=>{if(res.ok)render();});
}
function nextWeekly(){
 return submitMutation('pass-next',{}, {txnId:makeTxnId()}, res=>{if(res.ok)render();});
}
function simulateAdoption(){
 const onDone=res=>{
  if(!res.ok){if(res.error)console.warn(res.error);return;}
  render();
  const info=res.result||{};
  if(info.mode==='refresh')return;
  if(info.old==null||!pets[info.old])return;
  const old=info.old,p=pets[old],next=info.next;
  const nextTxt=next!=null?`<div class="celebrate-next">Your Virtual Foster Pass rolls over to <b>${esc(pets[next].Name)}</b> — the next eligible ML-ranked overlooked pet.</div>`:`<div class="celebrate-next"><b>Cohort finished.</b> All six fictional pets have simulated adoptions, so no adopted pet re-enters the pass and new gifts are disabled. Your history remains available; use Reset demo to replay.</div>`;
  modal('Celebration!',`<div class="celebrate"><div class="eyebrow">Simulated adoption</div>${pair(p)}<h3>${esc(p.Name)} found a home! 🎉</h3><p>This is a simulated celebration card — no real adoption or payment happened.</p>${nextTxt}<div class="receipt-actions"><button class="gold" id="cel-share" onclick="shareCard('celebration',${old})">Share celebration card</button><button class="outline" id="cel-done" onclick="box.close()">Done</button></div></div>`,'celebration');
 };
 return submitMutation('adopt',{}, {txnId:makeTxnId()}, onDone);
}
function resetDemo(){
 const onDone=res=>{
  if(!res.ok)return;
  filter='All pets';selectedItem='treat';fundPolicy='risk';fundBudget=60;fundSenior=false;fundObjective='pet';
  activeGiftUi=null;activePlannerUi=null;
  if(box.open)box.close();
  render();scrollTo(0,0);
 };
 return submitMutation('reset',{}, {txnId:makeTxnId()}, onDone);
}
$('history').onclick=()=>showFosters();
$('reset').onclick=()=>resetDemo();

// --- V3-01: named mutation builders executed inside the serialised commit path ---
const MUTATIONS={
 'gift-confirm':(d,p,meta)=>{
  const it=item(p.itemId);
  const fresh=buildGiftQuote(it.price,it.kind,it.id,it.name,p.i,p.mode,pets,balances(),currentStatus());
  if(fresh.signature!==p.signature)return {ok:false,stale:true,reason:'changed'};
  const res=stepGiftQuote(fresh,it.id,meta);
  if(res.error)return {ok:false,error:res.error};
  return {ok:true,result:{gift:res.gift}};
 },
 'direct-gift':(d,p,meta)=>{
  const it=item(p.itemId);
  const q=buildGiftQuote(it.price,it.kind,it.id,it.name,p.i,p.mode,pets,balances(),currentStatus());
  const res=stepGiftQuote(q,it.id,meta);
  if(res.error)return {ok:false,error:res.error};
  return {ok:true,result:{gift:res.gift}};
 },
 'planner-pledge':(d,p,meta)=>{
  const now=Date.now();
  const rl=rateCheck(d.rateTimes,now);
  if(!rl.allowed)return {ok:false,error:'Slow down — this demo allows 5 simulated gifts or sponsor confirmations per 10 seconds per session. Try again in '+Math.max(1,Math.ceil(rl.retryAfterMs/1000))+'s.'};
  const fresh=allocatePlan(p.budget,p.policy,p.senior,currentStatus(),p.objective);
  if(planSignature(fresh)!==p.signature)return {ok:false,stale:true,reason:'changed'};
  if(!fresh.used)return {ok:false,error:'No eligible recipient can receive this plan right now.'};
  const labels={random:'Random order',risk:'Risk-only (Radar)',fair:'Fairness-adjusted'};
  const objLabel=p.objective==='promotions'?'Finish all promotion gaps first':'One pet at a time';
  const quote=planQuote(fresh,labels[p.policy]||'Plan',meta,objLabel);
  const g={id:d.gifts.length+1,itemId:'pool',itemName:'Sponsor pool · '+labels[p.policy]+' · '+objLabel,kind:'pool',mode:'pool',
   donor:fresh.used,match:0,total:fresh.used,
   allocations:fresh.allocations,quote,rolled:fresh.overflow,unallocated:fresh.unspent,
   target:fresh.allocations[0]?fresh.allocations[0].i:null,title:'Sponsor plan simulated!',at:now,pool:true,icon:'treat',
   objective:fresh.objective||p.objective||'pet',
   txnId:quote.txnId,stateRevision:quote.stateRevision,resetGeneration:quote.resetGeneration};
  d.gifts.push(g);updateFostersForGift(g,now);
  d.rateTimes=[...rl.recent,now];
  return {ok:true,result:{gift:g}};
 },
 'adopt':(d)=>{
  if(!d.pass.active||d.pass.pet==null)return {ok:true,nochange:true,result:{}};
  const old=d.pass.pet;
  if(!isEligible(old)){
   d.pass.pet=passNext();
   return {ok:true,result:{mode:'refresh'}};
  }
  const now=Date.now();
  d.pass.adopted=normaliseIdList([...(d.pass.adopted||[]),old],validPetIds(pets));
  const f=ensureFoster(old,now);
  f.outcome='adopted';
  f.events.push({type:'adopted',label:'Adopted (simulated)',at:now});
  const next=passNext();
  d.pass.pet=next;d.pass.updates=0;
  return {ok:true,result:{old:old,next:next}};
 },
 'pass-start':(d)=>{
  const adopted=normaliseIdList(d.pass&&d.pass.adopted,validPetIds(pets));
  const next=passNext();
  d.pass={active:true,pet:next,updates:0,adopted};
  return {ok:true,result:{next:next}};
 },
 'pass-cancel':(d)=>{d.pass.active=false;d.pass.pet=null;d.pass.updates=0;return {ok:true};},
 'pass-next':(d)=>{
  if(!d.pass.active)return {ok:true,nochange:true,result:{}};
  const idx=d.pass.pet==null?passNext():d.pass.pet;
  if(idx==null)return {ok:true,nochange:true,result:{}};
  const max=passUpdates(pets[idx]).length-1;
  d.pass.updates=Math.min(max,(d.pass.updates||0)+1);
  return {ok:true,result:{}};
 },
 'reset':(d)=>{
  const s=freshState();
  s.resetGeneration=(d.resetGeneration||0)+1;
  s.revision=d.revision||0;
  return {ok:true,replace:s,result:{reset:true}};
 }
};

function pctRanks(indices,valueFn){
 const arr=indices.map(i=>({i,v:valueFn(i)})).sort((a,b)=>(a.v-b.v)||(a.i-b.i));
 const n=arr.length,out={};
 arr.forEach((o,pos)=>{out[o.i]=n>1?pos/(n-1):0;});
 return out;
}
function policyOrder(policy,senior,statusMap){
 statusMap=statusMap||currentStatus();
 const idx=pets.filter(p=>petEligible(p.i,statusMap)).map(p=>p.i);let order;
 if(policy==='random')order=[2,5,0,4,1,3].filter(i=>idx.includes(i));
 else if(policy==='fair'){
  const g=pctRanks(idx,i=>pets[i].risk);
  const group=(fn)=>{
   const groups={};idx.forEach(i=>{const k=fn(pets[i]);(groups[k]=groups[k]||[]).push(i);});
   const out={};Object.values(groups).forEach(arr=>{const r=pctRanks(arr,i=>pets[i].risk);arr.forEach(i=>out[i]=r[i]);});return out;
  };
  const sp=group(p=>p.Type===1?'dog':'cat'), ab=group(p=>p.Age<12?'young':p.Age<60?'adult':'senior');
  const score={};idx.forEach(i=>{score[i]=0.5*(g[i]===undefined?0:g[i])+0.5*((sp[i]||0)+(ab[i]||0))/2;});
  order=[...idx].sort((a,b)=>(score[b]-score[a])||(pets[b].risk-pets[a].risk)||(a-b));
 }else{
  order=[...idx].sort((a,b)=>((pets[b].risk||0)-(pets[a].risk||0))||(a-b));
 }
 if(senior)order=[...order.filter(i=>pets[i].Age>=60),...order.filter(i=>pets[i].Age<60)];
 return order;
}
function allocatePlan(budget,policy,senior,statusMap,objective){
 statusMap=statusMap||currentStatus();
 objective=objective==='promotions'?'promotions':'pet';
 if(objective==='promotions')return allocatePlanPromotions(budget,policy,senior,statusMap);
 const bal=balances(),remStart=Math.max(0,Math.round(Number(budget)||0));let rem=remStart;
 const allocations=[],lines=[],order=policyOrder(policy,senior,statusMap);let firstAllocated=0;
 order.forEach((i,pos)=>{
  const remBoost=Math.max(0,BOOST_GOAL-bal.boost[i]),remCare=Math.max(0,CARE_CAP-bal.care[i]);
  if(remBoost<=0&&remCare<=0){lines.push({i,boost:0,care:0,status:'already'});return;}
  if(rem<=0){lines.push({i,boost:0,care:0,status:'skipped'});return;}
  const before=rem;
  const b=Math.min(rem,remBoost);if(b>0){allocations.push({i,kind:'boost',donor:b,match:0});bal.boost[i]+=b;rem-=b;}
  const c=Math.min(rem,remCare);if(c>0){allocations.push({i,kind:'care',donor:c,match:0});bal.care[i]+=c;rem-=c;}
  if(pos===0)firstAllocated=before-rem;
  lines.push({i,boost:b,care:c,status:'allocated',viaOverflow:pos>0});
 });
 const used=remStart-rem;
 const overflow=order.length>1?Math.max(0,used-firstAllocated):0;
 const boostsCompleted=pets.filter(p=>petEligible(p.i,statusMap)&&bal.boost[p.i]>=BOOST_GOAL&&boostPaid(p.i)<BOOST_GOAL).length;
 const careTotal=allocations.filter(a=>a.kind==='care').reduce((s,a)=>s+a.donor,0);
 return {allocations,lines,order,used,unspent:rem,overflow,boostsCompleted,careTotal,touched:new Set(allocations.map(a=>a.i)).size,objective:'pet'};
}
function allocatePlanPromotions(budget,policy,senior,statusMap){
 // Finish every eligible boost gap first in policy order, then allocate care in policy order.
 const bal=balances(),remStart=Math.max(0,Math.round(Number(budget)||0));let rem=remStart;
 const order=policyOrder(policy,senior,statusMap);
 const lines=order.map(i=>{
  const remBoost=Math.max(0,BOOST_GOAL-bal.boost[i]),remCare=Math.max(0,CARE_CAP-bal.care[i]);
  return {i,boost:0,care:0,status:(remBoost<=0&&remCare<=0)?'already':'allocated',viaOverflow:false};
 });
 const byId=new Map(lines.map(l=>[l.i,l]));
 const allocations=[];
 const add=(i,kind,amt)=>{
  if(amt<=0)return;
  allocations.push({i,kind,donor:amt,match:0});
  if(kind==='boost')bal.boost[i]+=amt;else bal.care[i]+=amt;
  rem-=amt;byId.get(i)[kind]+=amt;
 };
 for(const i of order){
  if(rem<=0)break;
  const left=Math.max(0,BOOST_GOAL-bal.boost[i]);
  if(left>0)add(i,'boost',Math.min(rem,left));
 }
 for(const i of order){
  if(rem<=0)break;
  const left=Math.max(0,CARE_CAP-bal.care[i]);
  if(left>0)add(i,'care',Math.min(rem,left));
 }
 for(const l of lines){
  if(l.status==='already')continue;
  if(l.boost===0&&l.care===0)l.status='skipped';
 }
 const firstId=order[0];
 const firstAllocated=firstId!=null?allocations.filter(a=>a.i===firstId).reduce((s,a)=>s+a.donor,0):0;
 const used=remStart-rem;
 const overflow=order.length>1?Math.max(0,used-firstAllocated):0;
 const boostsCompleted=pets.filter(p=>petEligible(p.i,statusMap)&&bal.boost[p.i]>=BOOST_GOAL&&boostPaid(p.i)<BOOST_GOAL).length;
 const careTotal=allocations.filter(a=>a.kind==='care').reduce((s,a)=>s+a.donor,0);
 return {allocations,lines,order,used,unspent:rem,overflow,boostsCompleted,careTotal,touched:new Set(allocations.map(a=>a.i)).size,objective:'promotions'};
}
function planSignature(pl){
 if(!pl)return '';
 return JSON.stringify({used:pl.used,unspent:pl.unspent,allocations:(pl.allocations||[]).map(a=>[a.i,a.kind,a.donor,a.match||0])});
}
function planQuote(pl,label,meta,objLabel){
 const bal=balances();
 const lines=(pl.allocations||[]).map(a=>{
  const p=pets[a.i];
  const prev=a.kind==='boost'?(bal.boost[a.i]||0):(bal.care[a.i]||0);
  return {i:a.i,name:p?p.Name:'Unknown',kind:a.kind,purpose:a.purpose||(a.kind==='boost'?'Featured boost':'Care Shelf care'),
   donor:a.donor,sponsor:0,match:0,previous:prev,after:prev+a.donor,eligible:isEligible(a.i)};
 });
 const charge=lines.reduce((s,l)=>s+l.donor,0);
 const recipients=new Set(lines.map(l=>l.i)).size;
 const q={itemId:'pool',itemName:'Sponsor pool · '+label+(objLabel?' · '+objLabel:''),kind:'pool',mode:'pool',target:lines[0]?lines[0].i:null,
  price:pl.used+pl.unspent,lines,allocations:lines,charge,donor:charge,matchTotal:0,sponsor:0,total:charge,
  rolled:pl.overflow,unallocated:pl.unspent,recipients,eligibleRecipients:recipients,
  objective:pl.objective||'pet',objectiveLabel:objLabel||''};
 q.signature=quoteSignature(q)+'|'+JSON.stringify([pl.boostsCompleted,pl.careTotal,pl.overflow]);
 q.stateRevision=state.revision||0;q.resetGeneration=state.resetGeneration||0;q.txnId=(meta&&meta.txnId)||null;
 return q;
}
function reviewPlan(){if(activePlannerUi&&activePlannerUi.review)activePlannerUi.review();}
function setObjective(o){fundObjective=o==='promotions'?'promotions':'pet';fund();$('obj-'+fundObjective).focus({preventScroll:true});}
function fund(){
 main.innerHTML=lead('Sponsor a fund','One budget, two ways to help.','Compare the same six fictional listings. Direct more money to care or finish more featured listings. No sponsor match or real payments here.')+`<section class="cols"><div class="card pad"><label>Funding objective</label><div class="quote-choices objective-switch" role="group" aria-label="Funding objective"><button type="button" id="obj-pet" class="mode-opt ${fundObjective==='pet'?'sel':''}" aria-pressed="${fundObjective==='pet'}" onclick="setObjective('pet')"><b>One pet at a time</b><small>Finish each pet’s boost and care before moving on.</small></button><button type="button" id="obj-promotions" class="mode-opt ${fundObjective==='promotions'?'sel':''}" aria-pressed="${fundObjective==='promotions'}" onclick="setObjective('promotions')"><b>Finish all promotion gaps first</b><small>Complete every eligible boost before putting the rest into care.</small></button></div><div id="objective-compare" class="objective-compare" aria-live="polite"></div><label for="budget">Your simulated budget</label><div class="stat" id="value"></div><input type="range" id="budget" min="1" max="200" value="${fundBudget}">${row('RM1','RM200')}<label><input type="checkbox" id="senior" ${fundSenior?'checked':''}> Put pets aged 5+ first</label><p class="small">Caps per pet are RM14 for promotion and RM60 for care. Extra funds stay unspent. Care is symbolic. The session allows five confirmations in ten seconds.</p><div class="mint" id="totals"></div><div class="sim-confirm">Simulation · no payment taken</div><button class="gold full" id="pledge">Simulate sponsorship →</button></div><div class="card pad"><h3>Funding plan</h3><p class="small">Choose the order. Risk estimates the chance of waiting over 100 days.</p><div class="compare" id="compare"></div><details class="small"><summary>How does ranking work?</summary>Radar ranks highest estimated risk first. Random uses a fixed example shuffle. The six-pet fairness illustration blends global rank with age and species ranks. The historical audit also includes health and breed. Age priority moves eligible pets aged five or older to the front.</details><div id="plan" aria-live="polite"></div></div></section>`;
 let quotedPlan=null,fundNotice='',plannerStaleMsg='',quotedMeta=null;
 activePlannerUi={
  markStale(msg){
   plannerStaleMsg=msg;
   const b=$('pledge');if(b)b.disabled=true;
   const host=$('plan');
   if(host)host.innerHTML=`<div class="rate-warn" role="alert">${esc(msg)} <button type="button" class="outline" id="plan-review" onclick="reviewPlan()">Review updated plan</button></div>`+host.innerHTML;
  },
  review(){plannerStaleMsg='';fundNotice='';plan();},
  isStale(){return !!plannerStaleMsg;}
 };
 function objectiveLabel(o){return o==='promotions'?'Finish all promotion gaps first':'One pet at a time';}
 function plan(){
  if(plannerStaleMsg)return;
  fundBudget=+$('budget').value;fundSenior=$('senior').checked;
  const budget=fundBudget*100,senior=fundSenior,status=currentStatus();
  $('value').textContent=money(budget);
  const plans={};['random','risk','fair'].forEach(pol=>plans[pol]=allocatePlan(budget,pol,senior,status,fundObjective));
  const labels={random:'Random order',risk:'Risk-only (Radar)',fair:'Fairness-adjusted'};
  const objPet=allocatePlan(budget,fundPolicy,senior,status,'pet');
  const objProm=allocatePlan(budget,fundPolicy,senior,status,'promotions');
  const faces=pl=>pl.lines.map(l=>{
   const p=pets[l.i], added=l.boost+l.care;
   return '<div class="planface '+(added?'':'mutedface')+'" title="'+esc(p.Name)+' · '+money(added)+'">'+photo(p,'tiny')+'</div>'
  }).join('');
  const outcome=(o,pl)=>`<div class="objective-outcome ${fundObjective===o?'sel':''}" id="outcome-${o}"><b>${objectiveLabel(o)}</b><div class="facelist">${faces(pl)}</div><span>${pl.boostsCompleted} promotion${pl.boostsCompleted===1?'':'s'} + ${money(pl.careTotal)} care</span></div>`;
  $('objective-compare').innerHTML=outcome('pet',objPet)+outcome('promotions',objProm)+
   `<div class="objective-note">Highlighted portraits receive funds. Both plans start from the same balances. These are funding choices, not adoption rates.</div>`;
  $('compare').innerHTML=['random','risk','fair'].map(pol=>{
   const pl=plans[pol];
   return `<button type="button" class="policy-card ${fundPolicy===pol?'sel':''}" aria-pressed="${fundPolicy===pol}" id="pol-${pol}" onclick="selectPolicy('${pol}')"><b>${labels[pol]}</b><span>${pl.boostsCompleted} promotion${pl.boostsCompleted===1?'':'s'} · ${money(pl.careTotal)} care</span><small>Beyond first pet ${money(pl.overflow)} · ${pl.touched} pet${pl.touched===1?'':'s'}</small></button>`;
  }).join('');
  const pl=plans[fundPolicy];quotedPlan=pl;
  quotedMeta={txnId:makeTxnId(),stateRevision:state.revision||0,resetGeneration:state.resetGeneration||0};
  pl.stateRevision=quotedMeta.stateRevision;pl.resetGeneration=quotedMeta.resetGeneration;pl.txnId=quotedMeta.txnId;
  const notice=fundNotice?`<div class="rate-warn" role="alert">${esc(fundNotice)}</div>`:'';
  $('totals').innerHTML=row('Promotions completed',pl.boostsCompleted)+row('Allocated',money(pl.used))+row('Care Shelf',money(pl.careTotal))+row(fundObjective==='promotions'?'Beyond first pet':'Rolled over to next',money(pl.overflow))+row('Unspent (uncharged)',money(pl.unspent));
  $('plan').innerHTML=notice+`<h3 class="small-h">${labels[fundPolicy]} · ${objectiveLabel(fundObjective)} detail</h3>`+(pl.lines.length?pl.lines.map(l=>{
   const p=pets[l.i];
   let right;
   if(l.status==='already')right='<b>Already fully funded</b>';
   else if(l.status==='skipped')right='<b>Skipped</b>';
   else{
    const bits=[];if(l.boost)bits.push(money(l.boost)+' boost');if(l.care)bits.push(money(l.care)+' care');
    right='<b>✓ '+bits.join(' + ')+'</b>'+(l.viaOverflow?'<div class="small roll">↪ overflow routed here</div>':'');
   }
   return `<div class="line row">${pair(p)}<div style="text-align:right">${right}<div class="small">${pct(p)} risk · Eligible</div></div></div>`;
  }).join(''):'<div class="care-note">Cohort finished — no eligible recipients. Nothing will be charged.</div>')+`<div class="care-note">${fundPolicy!=='risk'?'Illustrative order on six fictional pets · ':''}${fundObjective==='promotions'?'Promotions-first fills every eligible boost gap before care in policy order':'One pet at a time fills each pet’s boost then care before the next'} · beyond first pet: <b>${money(pl.overflow)}</b> · every pet stops at its RM60 care cap · adopted/withdrawn/invalid records never qualify.</div>`;
  $('pledge').disabled=!pl.used;
  $('pledge').onclick=()=>{
   if(plannerStaleMsg||!quotedMeta)return;
   const payload={budget:budget,policy:fundPolicy,senior:senior,objective:fundObjective,signature:planSignature(quotedPlan)};
   const meta={txnId:quotedMeta.txnId,expectedRevision:quotedMeta.stateRevision,expectedResetGeneration:quotedMeta.resetGeneration};
   const finish=res=>{
    if(!res.ok){
     if(res.stale){
      fundNotice='The funding plan changed before confirmation (a pet became ineligible or balances changed). Nothing was charged — review the updated split and confirm again.';
      plan();
      return;
     }
     fundNotice=res.error||'';
     plan();
     return;
    }
    fundNotice='';
    render();receipt(res.result.gift);
   };
   return submitMutation('planner-pledge',payload,meta,finish);
  };
 }
 $('budget').oninput=()=>{fundNotice='';plan();};$('senior').onchange=()=>{fundNotice='';plan();};plan();
}
function selectPolicy(pol){fundPolicy=pol;fund();$('pol-'+pol).focus({preventScroll:true});}

function rescue(){
 const fields={Type:['Dog','Cat'],Gender:['Male','Female','Mixed group'],MaturitySize:['Small','Medium','Large','Extra large'],FurLength:['Short','Medium','Long'],Health:['Healthy','Minor condition','Serious condition'],Vaccinated:['Yes','No','Unknown'],Dewormed:['Yes','No','Unknown'],Sterilized:['Yes','No','Unknown']};
 const select=k=>`<label>${({Type:'Species',MaturitySize:'Adult size',FurLength:'Coat length',Sterilized:'Sterilised'})[k]||k}<select name="${k}">${fields[k].map((v,i)=>`<option value="${i+1}" ${pets[0][k]===i+1?'selected':''}>${v}</option>`).join('')}</select></label>`;
 const number=(k,label,max)=>`<label>${label}<input required name="${k}" type="number" min="0" max="${max}" value="${pets[0][k]}"></label>`;
 main.innerHTML=lead('For rescuers','Check a listing.','Try a new profile or edit Brownie’s example. Scoring happens on this device. Leave out personal contact details.')+`<div class="cols"><form id="profile" class="card pad"><div class="fields"><label>Name<input name="Name" value="Brownie" maxlength="64"></label>${select('Type')}${number('Age','Age in months',360)}${number('PhotoAmt','Photos',30)}</div><label>Listing description<textarea name="Description" rows="4" maxlength="5000">${esc(pets[0].Description)}</textarea></label>
 <details><summary>Care, location and other details</summary><div class="fields">${Object.keys(fields).slice(1).map(select).join('')}${number('Fee','Fee (RM)',100000)}<label>State<select name="State"><option value="41326">Selangor</option><option value="41401">Kuala Lumpur</option><option value="0">Other / unknown</option></select></label></div></details>
 <p class="small">Assumes a single mixed-breed pet, no video and default colour codes. Check care details before scoring.</p><button class="full">Check listing →</button></form><div class="card pad" id="result" aria-live="polite"><h3>Listing assessment</h3><p>Check the listing to see estimated long-stay risk and review a draft for adopters.</p></div></div>`;
 $('profile').oninput=()=>$('result').textContent='Listing changed. Check again to update the result.';
 $('profile').onsubmit=e=>{
  e.preventDefault();const p={...DEFAULTS};
  for(let [k,v] of new FormData(e.target))p[k]=['Description','Name'].includes(k)?v:Number(v);
  p.Breed1=p.Type===1?307:266;
  let r=predictRisk(p);
  $('result').innerHTML=`<h3>Estimated long-stay risk</h3><div class="stat">${pct(r)}</div>${meter(r.risk,1)}<p>Chance of remaining unadopted after 100 days, based on historical Malaysian listings. Individual outcomes vary.</p><div class="mint">${p.PhotoAmt?'Choose a clear cover photo.':'Try adding a clear photo.'} ${p.Description.trim().length<80?'Add details about the pet’s daily routine.':''}</div><label>Editable draft<textarea id="draft" rows="7"></textarea></label><small>Check all details before sharing. Your original description stays intact and no temperament is inferred.</small>`;
  $('draft').value=draftFor(p);
  if(/[\u4e00-\u9fff]/u.test(p.Description)){
    $('result').insertAdjacentHTML('afterbegin','<p class="rate-warn">Review this estimate manually. The model underestimated long waits in a small sample of listings containing Chinese characters. Do not use this score alone to decide support.</p>');
  }
  if(innerWidth<=740)$('result').scrollIntoView();
 };
}
function about(){
 main.innerHTML=`<div class="story">${lead('How it works','Who might wait longer?','Radar helps decide whose listing to highlight when promotion slots are limited. A high score is a reason for a closer look. It says nothing about how lovable a pet is.')}
 <div class="card pad"><div class="eyebrow">Historical results · 300 slots</div>
 <h3>224 long waits identified</h3>
 <p>We kept each rescuer’s pets together and tested on profiles from rescuers unseen during training. Of 300 profiles prioritised by the compact model, 224 were still unadopted after 100 days.</p>
 ${row('Radar','224 of 300')}${meter(224,300)}
 ${row('Structured fields only','189 of 300')}${meter(189,300)}
 ${row('Oldest first','102 of 300')}${meter(102,300)}
 ${row('Random selection','≈84 of 300')}${meter(83.98,300)}
 <p class="small">Historical targeting on 14,993 Malaysian profiles from 2019. The six fictional pets in this demo are separate. Only a controlled pilot could tell us whether promotion improves adoption outcomes.</p>
 <details><summary>Validation and uncertainty</summary><p>Five folds by rescuer, 5,595 rescuers. The browser model uses 44 profile and text features, 300 boosted trees and isotonic calibration. ROC-AUC was 0.744. The top 300 had 74.7% precision and captured 5.34% of long stays. Forty-three listings tied at the cutoff. Ten were selected by original row order. Other choices within that tie could yield 217–227 long stays.</p>
 <p>The uniform random expectation is 83.98. The comparison with a structured logistic model was computed separately using the same library versions and folds. A four-attribute rank blend using age, species, health and breed tier reassigned 11 slots with 224 historical long stays. This is an illustration, with no fairness guarantee.</p>
 <p>Calibration folds share upstream training data. The reported metrics need independent validation on newer listings. In a heuristic slice of 143 profiles containing CJK characters the mean estimate was 32.22% against 49.65% observed. This is a script check only. No ethnicity is inferred.</p></details></div>
 <section class="card pad economics"><div class="eyebrow">Monthly funding · 1,000 users</div><h3>Where does the money go?</h3>
 <p>Try a matched promotion scenario. Each donor contributes RM7. An example sponsor can add up to RM7 per gift. Move the controls to see how fees and sponsor limits affect the total.</p>
 <label>Monthly donors <output id="donorsN"></output><input type="range" id="donors" min="0" max="100" value="20"></label>
 <label>Available match <output id="matchN"></output><input type="range" id="pool" min="0" max="700" value="140" step="7"></label>
 <label><input type="checkbox" id="subsidy"> A separate sponsor covers operating costs</label>
 <div class="mint" id="equation" aria-live="polite"></div>
 <p class="small">Scenario only. RM30 monthly hosting plus RM1 per donor transaction. Scoring runs on-device with no inference fee. Sponsor transfers are assumed fee-free. Staff time and updates would need a separate budget. Costs must be covered separately or disclosed before checkout.</p></section>
 <section class="card pad economics"><h3>From donor to rescuer</h3><p>A single-pet gift funds only that pet. Your gift stays with this pet unless you choose to share. Anything we can't allocate stays uncharged. Direct featured boosts can receive a 1:1 match within the remaining RM14 goal. Care contributions and sponsor plans are unmatched.</p>
 <p>In a pilot, a payment partner would verify funds, pay the platform for featured listings and route care contributions to approved rescuers. Care gifts represent a contribution to a shelter-managed budget. There are no physical orders or deliveries.</p>
 <p>First-time treat and toy gifts each unlock a five-second animation per pet. These are prerecorded illustrations. There is no live stream. Repeat gifts fund care without requesting a new clip or an extra feeding. A carer decides what each animal eats and when. All gifts, matches, updates, subscriptions and adoption events here are simulations. The pass previews a pairing and allocates no money. Local history can be cleared using Reset demo. A production service would need verified recipients, provider confirmations, server-side caps and duplicate protection.</p></section></div>`;
 function calculate(){
  const n=Number($('donors').value), budget=Number($('pool').value), cash=n*7, match=Math.min(budget,cash), costs=30+n, subsidy=$('subsidy').checked?costs:0, net=cash+match+subsidy-costs;
  $('donorsN').textContent=n+' ('+(n/10).toFixed(1)+'%)';$('matchN').textContent=money(budget*100);
  $('equation').innerHTML=row('Donor cash',money(cash*100))+row('Match used',money(match*100))+row('Operating subsidy',money(subsidy*100))+row('Costs','−'+money(costs*100))+row('Available for promotions',money(Math.max(net,0)*100))+(net<0?row('Operating shortfall',money(-net*100)):'');
 }
 $('donors').oninput=$('pool').oninput=$('subsidy').onchange=calculate;calculate()
}
function render(){
 let route=location.hash.slice(1);if(!['rescue','fund','about'].includes(route))route='home';
 if(route!=='fund')activePlannerUi=null;
 document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('active',a.hash==='#'+route));
 $('count').textContent=Object.keys(state.fosters).length;
 updateStorageNotice();
 ;({home,fund,rescue,about})[route]();
}
async function init(){
 MODEL=window.embeddedModel||await (await fetch('model.json')).json();
 pets.forEach(p=>p.risk=predictRisk(p).risk);
 await setupCoordination();

 function navigate(){if(box.open)box.close();render();if(location.hash==='#pets'){const el=$('pets');if(el)el.scrollIntoView();}else scrollTo(0,0);}
 window.onhashchange=navigate;navigate();
}
init().catch(e=>{console.error(e);main.textContent='Could not load the scoring model. Open the standalone preview or serve the source folder over HTTP.'});

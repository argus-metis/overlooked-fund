const DEFAULTS = {Type:1,Name:"",Age:12,Breed1:0,Breed2:0,Gender:1,Color1:1,Color2:0,Color3:0,
  MaturitySize:2,FurLength:2,Vaccinated:1,Dewormed:1,Sterilized:1,Health:1,Quantity:1,Fee:0,
  State:41326,VideoAmt:0,Description:"",PhotoAmt:3};
const NUMERIC_KEYS = ["Age","Breed1","Breed2","Gender","Color1","Color2","Color3","MaturitySize","FurLength",
  "Vaccinated","Dewormed","Sterilized","Health","Quantity","Fee","State","VideoAmt","PhotoAmt","Type"];
const STOPWORDS = new Set(["the","and","for","with","this","that","have","has","are","was","were","from","they","them","their","will","would","can","could","you","your","our","its","his","her","she","him","but","not","all","any","who","what","when","where","how","into","than","then","also","very","more","please","kindly","want","need","looking","find","home","pet","pets","adopt","adoption","adopted","interested","contact","whatsapp","email","hubungi","pm","call","message","rescue","rescuer","shelter"]);
const CTA_WORDS = ["adopt","adoption","contact","whatsapp","hubungi","pm","email","apply","call","message","visit","sponsor","foster","rescue"];
const CARE_WORDS = ["vaccin","deworm","steril","neuter","spay","litter","playful","friendly","shy","active","healthy","breed","month","year","old","indoor","outdoor","trained","gentle","calm","medic","checkup"];
const SPECIES={1:"dog",2:"cat"}, GENDER={1:"male",2:"female",3:"mixed group"}, SIZE={1:"small",2:"medium",3:"large",4:"extra-large"}, FUR={1:"short",2:"medium",3:"long"}, YESNO={1:"yes",2:"no",3:"not confirmed"}, HEALTH={1:"healthy",2:"minor injury or illness",3:"serious injury or illness"};

// Coerce raw numeric fields like model/features.normalise_profile + featurize_adoption:
// missing/null/blank -> DEFAULTS; JSON numbers truncated to int; strings containing
// "." kept as float until categorical clipping; categoricals clipped.
function coerceNumeric(raw, k){
  let v = raw ? raw[k] : undefined;
  let val, key;
  if(v === null || v === undefined || v === ""){ val = Number(DEFAULTS[k]); key = String(val); }
  else if(typeof v === "string" && v.includes(".")){
    const x = parseFloat(v);
    if(Number.isFinite(x)){ val = x; key = Number.isInteger(x) ? x.toFixed(1) : String(x); }
    else { val = Number(DEFAULTS[k]); key = String(val); }
  } else {
    const x = Number(v);
    if(Number.isFinite(x)){ val = Math.trunc(x); key = String(val); }
    else { val = Number(DEFAULTS[k]); key = String(val); }
  }
  return {val, key};
}
function clamp(v, lo, hi){ return Math.min(hi, Math.max(lo, v)); }
function syllables(w){
  w=w.toLowerCase(); const g=w.match(/[aeiouy]+/g)||[]; let n=g.length;
  if(w.endsWith("e")&&n>1&&!w.endsWith("le")) n-=1;
  return Math.max(1,n);
}
function textDiagnostics(desc){
  const d=(desc||"").toString(); const lower=d.toLowerCase();
  const tokens=lower.match(/[a-z]+/g)||[]; const nTok=tokens.length;
  const sents=Math.max(1,d.split(/[.!?\n]+/).filter(s=>s.trim().length>0).length);
  const avgWord=tokens.length?tokens.reduce((a,w)=>a+w.length,0)/tokens.length:0;
  const uniq=new Set(tokens).size;
  const content=tokens.filter(w=>w.length>=4&&!STOPWORDS.has(w));
  const digits=(d.match(/\d/g)||[]).length;
  const ws=d.trim()?d.trim().split(/\s+/).length:0;
  const careCount=CARE_WORDS.reduce((a,w)=>a+lower.split(w).length-1,0);
  const flesch=()=>{ if(!tokens.length) return 0;
    const syl=tokens.reduce((a,w)=>a+syllables(w),0);
    const score=206.835-1.015*(tokens.length/sents)-84.6*(syl/tokens.length);
    return Math.max(-50,Math.min(100,score)); };
  return {
    rd_chars:[...d].length, rd_words:nTok, rd_sentences:sents,
    rd_avg_word_len:avgWord, rd_words_per_sentence:nTok/sents,
    rd_ttr:tokens.length?uniq/tokens.length:0,
    rd_specificity:content.length?new Set(content).size/content.length:0,
    rd_content_ratio:content.length/Math.max(1,tokens.length),
    rd_digits:digits, rd_has_digit:digits>0?1:0,
    rd_has_contact:(digits>=7||/@|http|www\./.test(lower))?1:0,
    rd_has_cta:CTA_WORDS.some(w=>lower.includes(w))?1:0,
    rd_care_word_ratio:careCount/Math.max(1,ws),
    rd_flesch:flesch()
  };
}
function featuresFor(p){
  p = p || {};
  const name = p.Name === null || p.Name === undefined ? "" : String(p.Name);
  const d = p.Description === null || p.Description === undefined ? "" : String(p.Description);
  const words=d.trim()?d.trim().split(/\s+/).length:0;
  const chars=[...d];
  const alpha=chars.filter(ch=>/\p{L}|\p{Nl}/u.test(ch));
  const upper=chars.filter(ch=>ch!==ch.toLowerCase()&&ch===ch.toUpperCase());
  const f={}; const keys={};
  NUMERIC_KEYS.forEach(k=>{ const c=coerceNumeric(p,k); f[k]=c.val; keys[k]=c.key; });
  // featurize_adoption computes Breed1_known before categorical clipping.
  f.Breed1_known=f.Breed1>0?1:0;
  f.name_len=[...name].length;
  f.name_missing=name.trim().length===0?1:0;
  f.desc_len=chars.length; f.desc_words=words;
  f.desc_exclaim=(d.match(/!/g)||[]).length;
  f.desc_question=(d.match(/\?/g)||[]).length;
  f.desc_upper=alpha.length?upper.length/alpha.length:0;
  // categorical clipping from featurize_adoption (CAT_RAW -> int clip(-1,100000))
  f.Type=clamp(f.Type,1,2); f.Gender=clamp(f.Gender,1,3);
  f.MaturitySize=clamp(f.MaturitySize,1,4); f.FurLength=clamp(f.FurLength,1,3);
  ["Vaccinated","Dewormed","Sterilized"].forEach(k=>{ f[k]=clamp(f[k],1,3); });
  f.Health=clamp(f.Health,1,3);
  ["Type","Breed1","Gender","MaturitySize","FurLength","Vaccinated","Dewormed","Sterilized","Health","State"]
    .forEach(k=>{ f[k]=clamp(Math.trunc(f[k]), -1, 100000); });
  f.photo_zero=f.PhotoAmt===0?1:0; f.fee_positive=f.Fee>0?1:0;
  Object.assign(f,textDiagnostics(d));
  // Frequency maps are keyed by the string form of the coerced raw value (Breed1/State).
  f.Breed1_freq=MODEL.breed_freq[keys.Breed1]||0;
  f.State_freq=MODEL.state_freq[keys.State]||0;
  return MODEL.features.map(k=>Number(f[k]||0));
}
function calibrate(p){
  const c=MODEL.calibration;
  if(!c||!c.x||!c.x.length) return Math.max(0,Math.min(1,p));
  const xs=c.x, ys=c.y;
  if(p<=xs[0]) return ys[0];
  if(p>=xs[xs.length-1]) return ys[ys.length-1];
  let lo=0, hi=xs.length-1;
  while(hi-lo>1){ const mid=(lo+hi)>>1; if(xs[mid]<=p) lo=mid; else hi=mid; }
  const t=(p-xs[lo])/(xs[hi]-xs[lo]);
  return Math.max(0,Math.min(1,ys[lo]+t*(ys[hi]-ys[lo])));
}
function predictRisk(p){
  const x=featuresFor(p);
  let raw=MODEL.baseline;
  for(const tree of MODEL.trees){
    let node=0;
    while(!tree[node][4]){
      const nd=tree[node];
      node = x[nd[0]] <= nd[1] ? nd[2] : nd[3];
    }
    raw += tree[node][5];
  }
  const rawp=1/(1+Math.exp(-raw));
  const p4=calibrate(rawp);
  return {risk:p4,raw:rawp};
}
// Editable rescuer draft: profile facts plus the rescuer's original wording
// verbatim (negations preserved). No automatic temperament extraction.
function draftFor(p){
  const name=(p&&p.Name?String(p.Name):'').trim();
  const species=Number(p&&p.Type)===2?'cat':'dog';
  const age=Number(p&&p.Age)||0;
  const original=(p&&p.Description!==null&&p.Description!==undefined)?String(p.Description):'';
  return (name?'Meet '+name+'. ':'')+'This '+species+' is '+(age?age+' months old':'under a month old')+'.'+'\n\n'+original+'\n\nPlease contact the rescuer through the listing to arrange a visit.';
}

// --- The Overlooked Fund: Care Shelf, caps, overflow and bot guard (pure helpers) ---
// Prices are integer sen. The RM14 Featured Boost is the only matched item.
const CARE_ITEMS = [
  {id:'treat', name:'Treat Pack', price:500, kind:'care', blurb:'A tasty treat pack for a shelter pet.'},
  {id:'toy', name:'Squeaky Toy', price:1200, kind:'care', blurb:'A squeaky toy for playtime while waiting.'},
  {id:'boost', name:'Featured Boost', price:1400, kind:'boost', blurb:'More listing visibility; 1:1 demo match applies.'},
  {id:'bed', name:'Cosy Bed / Bandana', price:2500, kind:'care', blurb:'A cosy bed or bandana for comfort.'},
  {id:'vet', name:'Grooming / Vet Check', price:3500, kind:'care', blurb:'A groom or basic vet check.'},
];
const BOOST_GOAL = 1400;   // RM14 featured boost goal per pet (includes 1:1 match)
const CARE_CAP = 6000;     // RM60 care pot per pet (concentration/fairness cap)
const SESSION_GIFT_LIMIT = 5;
const SESSION_WINDOW_MS = 10000; // 5 simulated gifts per 10 seconds per session

// --- P01: one canonical eligibility record per stable pet ID -----------------
// A pet ID is the stable numeric `i` on the canonical catalog record. Display
// order is derived separately and never used as identity. Persisted legacy state
// is reconciled into one status per ID: active, adopted, withdrawn or invalid.
const PET_ACTIVE = 'active', PET_ADOPTED = 'adopted', PET_WITHDRAWN = 'withdrawn', PET_INVALID = 'invalid';

function validPetIds(pets){
  const seen = new Set(), dup = new Set();
  (pets || []).forEach(p => {
    if(!p || typeof p !== 'object') return;
    if(p.i === null || p.i === undefined) return;
    const n = Number(p.i);
    if(!Number.isInteger(n) || n < 0) return;
    if(p.invalid === true || p.valid === false) return;
    if(typeof p.Name !== 'string' || !p.Name.trim()) return;
    if(seen.has(n)){ dup.add(n); return; }
    seen.add(n);
  });
  dup.forEach(n => seen.delete(n));
  return seen;
}

function normaliseIdList(list, validIds){
  const out = [], seen = new Set();
  for(const raw of (Array.isArray(list) ? list : [])){
    const n = Number(raw);
    if(!Number.isInteger(n) || n < 0) continue;
    if(validIds && !validIds.has(n)) continue;
    if(seen.has(n)) continue;
    seen.add(n); out.push(n);
  }
  return out;
}

function resolvePetStatuses(pets, stateLike){
  const valid = validPetIds(pets);
  const pass = (stateLike && stateLike.pass && typeof stateLike.pass === 'object') ? stateLike.pass : {};
  const fosters = (stateLike && stateLike.fosters && typeof stateLike.fosters === 'object') ? stateLike.fosters : {};
  const withdrawn = normaliseIdList(
    (stateLike && Array.isArray(stateLike.withdrawn)) ? stateLike.withdrawn
      : (Array.isArray(pass.withdrawn) ? pass.withdrawn : []), valid);
  let adopted = normaliseIdList(pass.adopted, valid);
  // Legacy reconciliation: a foster timeline marked adopted is the same fact.
  for(const k of Object.keys(fosters)){
    const n = Number(k);
    if(valid.has(n) && fosters[k] && fosters[k].outcome === 'adopted' && !adopted.includes(n)) adopted.push(n);
  }
  adopted = adopted.filter(i => !withdrawn.includes(i));
  const status = new Map();
  for(const p of (pets || [])){
    if(!p || p.i === undefined || p.i === null) continue;
    const n = Number(p.i);
    if(!Number.isInteger(n)) continue;
    if(!valid.has(n)) status.set(n, PET_INVALID);
    else if(withdrawn.includes(n)) status.set(n, PET_WITHDRAWN);
    else if(adopted.includes(n)) status.set(n, PET_ADOPTED);
    else status.set(n, PET_ACTIVE);
  }
  return {status, adopted, withdrawn, valid};
}

function petStatus(i, statusMap){
  if(!statusMap) return PET_ACTIVE;
  if(statusMap instanceof Map) return statusMap.get(Number(i)) || PET_INVALID;
  if(typeof statusMap === 'object') return statusMap[Number(i)] || PET_INVALID;
  return PET_INVALID;
}
function petEligible(i, statusMap){
  return petStatus(i, statusMap) === PET_ACTIVE;
}

function careRanking(pets, statusMap){
  return (pets || []).filter(p => p && Number.isInteger(Number(p.i)) && petEligible(p.i, statusMap))
    .map(p => Number(p.i))
    .sort((a,b) => ((Number(pets[b] && pets[b].risk)||0) - (Number(pets[a] && pets[a].risk)||0)) || (a-b));
}

// Allocate one fixed-price gift. Target pet first; overflow rolls down the ML
// risk ranking of eligible pets (and stops at each pet's cap). With
// options.single only the eligible target receives funds; the remainder is
// uncharged/unallocated. Ineligible IDs (adopted, withdrawn, invalid) never
// receive a line, even if a stale dialog targets them.
function allocateGift(price, kind, targetIndex, pets, balances, statusMap, options){
  const allocations = [];
  let remaining = Math.max(0, Math.round(Number(price)||0));
  let matchTotal = 0;
  const target = Number(targetIndex);
  const targetExists = Number.isInteger(target) && (pets || []).some(p => p && Number(p.i) === target);
  const order = [];
  if(targetExists && petEligible(target, statusMap)) order.push(target);
  if(!(options && options.single)){
    for(const i of careRanking(pets, statusMap)) if(i !== target) order.push(i);
  }
  for(const i of order){
    if(remaining <= 0) break;
    if(kind === 'boost'){
      const paid = (balances && balances.boost && balances.boost[i]) || 0;
      const left = Math.max(0, BOOST_GOAL - paid);
      // Explicit odd-sen rule: 1:1 sponsor match pairs whole sen; for an odd
      // 1-sen gap the donor alone may cover the final unmatched sen so the goal
      // can still complete exactly (ceil(left/2) donor capacity, match = left-donor).
      const maxDonor = Math.ceil(left / 2);
      if(maxDonor <= 0) continue;
      const donor = Math.min(remaining, maxDonor);
      const match = Math.min(donor, left - donor);
      if(donor > 0){
        allocations.push({i, kind:'boost', donor, match});
        remaining -= donor;
        matchTotal += match;
      }
    } else {
      const paid = (balances && balances.care && balances.care[i]) || 0;
      const left = Math.max(0, CARE_CAP - paid);
      if(left <= 0) continue;
      const donor = Math.min(remaining, left);
      if(donor > 0){
        allocations.push({i, kind:'care', donor, match:0});
        remaining -= donor;
      }
    }
  }
  const rolled = allocations.filter(a=>a.i!==target).reduce((s,a)=>s+a.donor, 0);
  return {allocations, matchTotal, rolled, unallocated: remaining};
}

// P02: one calculation for preview, confirmation and receipt. Amounts are
// integer sen. Every line records recipient, purpose, donor, sponsor,
// previous balance, balance after and eligibility.
function quoteSignature(q){
  if(!q) return '';
  return JSON.stringify({
    mode:q.mode, itemId:q.itemId, target:q.target, charge:q.charge,
    matchTotal:q.matchTotal, unallocated:q.unallocated,
    lines:(q.lines||[]).map(l=>[l.i,l.kind,l.donor,l.sponsor,l.previous,l.after,l.eligible])
  });
}

function buildGiftQuote(itemOrPrice, kind, itemId, itemName, targetIndex, mode, pets, balances, statusMap){
  const price = Math.max(0, Math.round(Number(itemOrPrice) || 0));
  const single = mode !== 'share';
  const target = Number(targetIndex);
  const alloc = allocateGift(price, kind, target, pets, balances, statusMap, {single});
  const byId = new Map((pets || []).map(p => [Number(p.i), p]));
  const lines = alloc.allocations.map(a => {
    const p = byId.get(Number(a.i));
    const prev = kind === 'boost'
      ? Math.max(0, Number(balances && balances.boost && balances.boost[a.i]) || 0)
      : Math.max(0, Number(balances && balances.care && balances.care[a.i]) || 0);
    const sponsor = kind === 'boost' ? (a.match || 0) : 0;
    const added = a.donor + sponsor;
    return {
      i: Number(a.i),
      name: p ? p.Name : 'Unknown',
      kind: a.kind,
      purpose: a.kind === 'boost' ? 'Featured boost' : 'Care Shelf care',
      donor: a.donor,
      sponsor,
      match: sponsor,
      previous: prev,
      after: prev + added,
      eligible: petEligible(a.i, statusMap)
    };
  });
  const charge = lines.reduce((s,l) => s + l.donor, 0);
  const matchTotal = lines.reduce((s,l) => s + l.sponsor, 0);
  const rolled = lines.filter(l => l.i !== target).reduce((s,l) => s + l.donor, 0);
  const unallocated = Math.max(0, price - charge);
  const targetPet = byId.get(target) || null;
  const recipients = [...new Set(lines.map(l => l.i))];
  const q = {
    itemId: itemId || kind || 'gift',
    itemName: itemName || (kind === 'boost' ? 'Featured Boost' : 'Care Shelf gift'),
    kind: kind === 'boost' ? 'boost' : 'care',
    mode: single ? 'single' : 'share',
    target,
    targetName: targetPet ? targetPet.Name : '',
    targetEligible: !!(targetPet && petEligible(targetPet.i, statusMap)),
    price,
    lines,
    allocations: lines,
    charge,
    donor: charge,
    matchTotal,
    sponsor: matchTotal,
    total: charge + matchTotal,
    rolled,
    unallocated,
    recipients: recipients.length,
    eligibleRecipients: recipients.length
  };
  q.signature = quoteSignature(q);
  return q;
}

// Per-session rolling-window rate limit (simulated checkout abuse guard).
function rateCheck(times, now){
  const recent = (times || []).filter(t => now - t < SESSION_WINDOW_MS);
  if(recent.length >= SESSION_GIFT_LIMIT){
    return {allowed:false, recent, retryAfterMs: Math.max(0, SESSION_WINDOW_MS - (now - recent[0]))};
  }
  return {allowed:true, recent, retryAfterMs:0};
}

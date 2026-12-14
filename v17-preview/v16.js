/* V16: browser-compatible, frozen shadow models. No operational probabilities or TOP altered. */
const V16_DAY = 86400000;
const V16_MARKETS = ['Over 1.5','Under 3.5'];
const V16_KEY = 'fp17_v16_paired_snapshots_v1';
const V16_CENTRAL_KEY = 'fp17_v16_central_cache_v1';
const V16_CENTRAL_URL = 'https://raw.githubusercontent.com/annunziataandrea90-ops/newfootpredict/main/data/v16-auto/validation.json';
let v16CentralRows=[], v16CentralMeta=null, v16CentralError='', v16CentralBusy=false;
const V16_MIN_LEAD = 60*60000, V16_MAX_LEAD = V16_DAY;
let v16Rows = {}, v16Ready = false, v16Error = '', v16Saving = Promise.resolve(), v16Busy = false;
const v16Cache = new WeakMap();
const v16Prob = p => typeof p==='number' && Number.isFinite(p) && p>0 && p<1;
const v16Score = x => Number.isInteger(x) && x>=0 && x<=30;
function v16CleanRecords(rr,league) {
  const found=new Map(), bad=new Set(), counts=new Map();
  for(const r of rr||[]) {
    if(!r || r.c!==league || r.k!=='Campionato')continue;
    const {ts,eventId,oid,h,gf,ga}=r;
    if(!Number.isInteger(ts)||ts<=0||eventId==null||!String(eventId)||oid==null||!String(oid)||![0,1].includes(h)||!v16Score(gf)||!v16Score(ga))continue;
    const x=[ts,String(eventId),String(oid),h,gf,ga,String(r.d||'')];
    if(found.has(x[1])&&JSON.stringify(found.get(x[1]))!==JSON.stringify(x))bad.add(x[1]);
    else found.set(x[1],x);
  }
  const rows=[...found.values()].filter(r=>!bad.has(r[1]));
  for(const r of rows)counts.set(r[0],(counts.get(r[0])||0)+1);
  return rows.filter(r=>counts.get(r[0])===1).sort((a,b)=>a[0]-b[0]);
}
function v16TeamRecords(teamId,league) {
  const rr=getTeamHist()[String(teamId)]?.m;
  if(!Array.isArray(rr))return [];
  let cache=v16Cache.get(rr);if(!cache){cache=new Map();v16Cache.set(rr,cache);}
  if(!cache.has(league))cache.set(league,v16CleanRecords(rr,league));return cache.get(league);
}
function v16Means(rr) {
  const sum=[0,0,0,0];for(const r of rr){sum[0]+=r[4];sum[1]+=r[5];sum[2]+=Number(r[4]+r[5]>=2);sum[3]+=Number(r[4]+r[5]<=3);}return sum.map(x=>x/rr.length);
}
function v16Side(rr,ts,home) {
  const recent=rr.filter(r=>r[0]>=ts-730*V16_DAY&&r[0]<=ts-V16_DAY).slice(-20);
  if(recent.length<8)return null;
  const rest=(ts-recent[recent.length-1][0])/V16_DAY;if(rest>45)return null;
  const x=[recent.length,rest];for(const w of [5,10,20])x.push(...v16Means(recent.slice(-w)));
  const venue=recent.filter(r=>r[3]===home),avg=v16Means(recent),n=venue.length,v=n?v16Means(venue):avg;
  x.push(...v.map((a,i)=>(a*n+avg[i]*3)/(n+3)));return x;
}
function v16Tree(node,x) {
  while(Array.isArray(node)){const v=x[node[0]];node=(Number.isFinite(v)?v<=node[1]:node[2])?node[3]:node[4];}return node;
}
function v16ModelProb(kind,pack,x,league) {
  const m=pack.model;let raw=0;
  if(kind==='lightgbm'){for(const t of m.trees)raw+=v16Tree(t,x);}
  else {for(const [splits,leaves] of m.trees){let idx=0;for(let i=0;i<splits.length;i++){const [f,b]=splits[i];if(Math.fround(x[f])>b)idx|=1<<i;}raw+=leaves[idx];}raw=raw*m.scale+m.bias;}
  const p=1/(1+Math.exp(-raw));const offsets=pack.offsets||{};
  return Object.keys(offsets).length?Math.min(.999,Math.max(.001,p+(offsets[league]||0))):p;
}
function v16Candidate(m,now) {
  if(typeof FP16_MODEL==='undefined')return {reason:'File modello V16 mancante'};
  if(m.kind!=='Campionato'||!FP16_MODEL.leagues.includes(m.leagueName)||m.neutralSite)return {reason:'Competizione non inclusa nel modello'};
  const lead=m.startTs-now;if(!Number.isFinite(lead)||lead<V16_MIN_LEAD||lead>V16_MAX_LEAD)return {reason:'Finestra di misura: da 24h a 1h prima'};
  const p=m.prediction;
  if(!st.autoCal||!st.useMarketBlend||p?.modelVersion!=='15.0'||!p.v14Applied)return {reason:'Configurazione V15 di riferimento non attiva'};
  const h=v16Side(v16TeamRecords(m.homeId,m.leagueName),m.startTs,1),a=v16Side(v16TeamRecords(m.awayId,m.leagueName),m.startTs,0);
  if(!h||!a)return {reason:'Storico di campionato insufficiente o non recente'};
  const x=h.concat(a);if(x.length!==FP16_MODEL.features.length||!x.every(Number.isFinite))return {reason:'Variabili non valide'};
  const ref=buildPickMap(p),markets={};
  for(const code of V16_MARKETS){const cfg=FP16_MODEL.markets[code],b=ref[code],l=v16ModelProb('lightgbm',cfg.lightgbm,x,m.leagueName),c=v16ModelProb('catboost',cfg.catboost,x,m.leagueName);const w=cfg.weights,q=w.v15*b+w.lightgbm*l+w.catboost*c;if(![b,l,c,q].every(v16Prob))return {reason:'Probabilità non valida'};markets[code]={baseline:b,lightgbm:l,catboost:c,candidate:q};}
  if(markets['Over 1.5'].candidate+markets['Under 3.5'].candidate<1-1e-10)return {reason:'Probabilità marginali incoerenti'};
  return {version:FP16_MODEL.version,markets,quality:{homeHistory:h[0],awayHistory:a[0],homeRest:h[1],awayRest:a[1]},leadHours:lead/3600000};
}
function v16ValidSnapshot(s) {
  return s&&typeof FP16_MODEL!=='undefined'&&s.version===FP16_MODEL.version&&Number.isFinite(s.startTs)&&Number.isFinite(s.capturedAt)&&s.startTs-s.capturedAt>=V16_MIN_LEAD&&s.startTs-s.capturedAt<=V16_MAX_LEAD&&V16_MARKETS.every(k=>v16Prob(s.markets?.[k]?.baseline)&&v16Prob(s.markets?.[k]?.candidate));
}
function v16SnapshotKey(m){return `${FP16_MODEL.version}|${String(m.id)}|${m.startTs}`;}
function v16Scope(){return document.getElementById('v16Scope')?.value||'local';}
function v16VisibleSnapshots(){const scope=v16Scope();return scope==='local'?Object.values(v16Rows):v16CentralRows.filter(s=>s.captureSource===(scope==='github'?'github-actions':'browser-import'));}
function v16ValidateCentral(data){
  if(!data||typeof FP16_MODEL==='undefined'||data.version!==FP16_MODEL.version||!Array.isArray(data.snapshots)||!Number.isFinite(Date.parse(data.exportedAt)))throw new Error('Archivio incompatibile');
  const keys=new Set();for(const s of data.snapshots){
    const k=`${s?.version}|${s?.id}|${s?.startTs}`;
    if(!v16ValidSnapshot(s)||keys.has(k)||!['github-actions','browser-import'].includes(s.captureSource)||!V16_MARKETS.every(m=>v16Prob(s.markets?.[m]?.lightgbm)&&v16Prob(s.markets?.[m]?.catboost)))throw new Error('Record centrale non valido');
    if(s.result&&(!v16Score(s.result.h)||!v16Score(s.result.a)||!Number.isSafeInteger(s.result.settledAt)||s.result.settledAt<s.startTs+2*3600000))throw new Error('Esito centrale non valido');
    keys.add(k);
  }
  return data;
}
function v16UseCentral(data){v16ValidateCentral(data);v16CentralRows=data.snapshots;v16CentralMeta={...(data.meta||{}),exportedAt:data.exportedAt};}
async function v16FetchCentral(){
  if(v16CentralBusy)return;v16CentralBusy=true;v16Render();
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),12000);
  try{
    const r=await fetch(V16_CENTRAL_URL+'?t='+Date.now(),{cache:'no-store',signal:ctrl.signal});
    if(!r.ok)throw new Error('HTTP '+r.status);
    const data=v16ValidateCentral(await r.json());
    // Never replace a newer valid cached archive with an older response.
    if(v16CentralMeta&&Date.parse(data.exportedAt)<Date.parse(v16CentralMeta.exportedAt))throw new Error('Archivio remoto meno recente della cache');
    v16UseCentral(data);v16CentralError='';
    try{await idbSet(V16_CENTRAL_KEY,data);}catch(e){console.warn('Cache archivio centrale',e);}
  }catch(e){v16CentralError='Archivio GitHub non raggiungibile: '+String(e.message||e)+'. '+(v16CentralMeta?'Visualizzata ultima copia disponibile.':'Seleziona Browser locale o verifica repository pubblico.');}
  finally{clearTimeout(timer);v16CentralBusy=false;v16Render();}
}
async function v16Load(){
  try {const saved=await idbGet(V16_KEY);if(saved&&typeof saved==='object'&&!Array.isArray(saved)){v16Rows=Object.fromEntries(Object.entries(saved).filter(([,s])=>v16ValidSnapshot(s)));}v16Ready=true;}
  catch(e){v16Error='IndexedDB non disponibile: acquisizione prospettica sospesa.';console.warn('V16 load',e);}
  try{const cached=await idbGet(V16_CENTRAL_KEY);if(cached)v16UseCentral(cached);}catch(e){console.warn('Cache archivio GitHub',e);}
  void v16FetchCentral();
}
function v16Save(){
  if(!v16Ready)return;
  v16Saving=v16Saving.catch(()=>{}).then(()=>idbSet(V16_KEY,v16Rows)).then(()=>{v16Error='';}).catch(e=>{v16Error='Salvataggio non riuscito: esporta i dati e controlla IndexedDB.';console.warn('V16 save',e);v16Render();});
}
function v16SetResult(s,h,a,source,now){
  if(!v16ValidSnapshot(s)||now<s.startTs+2*3600000||!v16Score(h)||!v16Score(a))return false;
  if(s.conflict)return false;
  if(s.result){if(s.result.h!==h||s.result.a!==a){s.conflict=true;return true;}return false;}
  s.result={h,a,source,settledAt:now};return true;
}
function v16Update(leagues,now=Date.now()){
  if(typeof FP16_MODEL==='undefined')return;
  let dirty=false;
  for(const l of leagues)for(const m of l.matches){
    m.v16Shadow=null;
    if(!Number.isFinite(m.startTs)||m.id==null)continue;
    const key=v16SnapshotKey(m),existing=v16Rows[key];
    if(m.stateType==='pre'&&m.startTs>now){
      const q=v16Candidate(m,now);m.v16Shadow=q;
      if(v16Ready&&!existing&&q.markets){v16Rows[key]={version:q.version,id:String(m.id),startTs:m.startTs,capturedAt:now,league:String(m.leagueName),slug:String(m.slug),dp:String(m.espnDp||m.dp||''),home:String(m.home),away:String(m.away),homeId:String(m.homeId),awayId:String(m.awayId),markets:q.markets,quality:q.quality,oddsAvailable:Boolean(m.odds),lineupsAvailable:Boolean(m.af?.hasLineups)};dirty=true;}
    }else if(existing&&m.stateType==='post'&&m.officialFinal90===true&&m.statusTxt==='FIN'&&m.hasScore&&!m.isExtra&&String(m.homeId)===existing.homeId&&String(m.awayId)===existing.awayId&&m.leagueName===existing.league){dirty=v16SetResult(existing,m.hScore,m.aScore,'scoreboard',now)||dirty;}
  }
  if(dirty)v16Save();
}
function v16ReconcileHistory(){
  let n=0;const now=Date.now();
  for(const s of Object.values(v16Rows)){
    if(s.conflict||now<s.startTs+V16_DAY)continue;
    const h=v16TeamRecords(s.homeId,s.league).find(r=>r[1]===s.id&&r[0]===s.startTs&&r[2]===s.awayId&&r[3]===1),a=v16TeamRecords(s.awayId,s.league).find(r=>r[1]===s.id&&r[0]===s.startTs&&r[2]===s.homeId&&r[3]===0);
    if(h&&a&&h[4]===a[5]&&h[5]===a[4]&&v16SetResult(s,h[4],h[5],'history',now))n++;
  }
  if(n)v16Save();return n;
}
async function v16FetchPending(){
  if(v16Busy||!v16Ready)return;
  v16Busy=true;v16Render();let updated=0,failed=0,checked=0;const now=Date.now(),groups=new Map();
  try{
    for(const s of Object.values(v16Rows).sort((a,b)=>b.startTs-a.startTs)){
      if(s.result||s.conflict||now<s.startTs+2*3600000||!/^\d{8}$/.test(s.dp)||!COMPS.some(c=>c[0]===s.slug&&c[1]===s.league))continue;
      const k=s.slug+'|'+s.dp;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(s);
    }
    for(const group of [...groups.values()].slice(0,20)){
      checked++;let events;
      try{events=await ESPNProvider.fetchScoreboard(group[0].slug,group[0].dp,null,1);}catch(e){failed++;continue;}
      for(const s of group){const ev=events.find(e=>String(e.id)===s.id&&new Date(e.date).getTime()===s.startTs);if(!ev)continue;
        const status=ev.status?.type||{},name=String(status.name||''),detail=String(status.shortDetail||'').toUpperCase();
        if(status.state!=='post'||status.completed!==true||/FORFEIT|AWARD|POSTPONED|CANCELED|ABANDONED|SUSPENDED/i.test(name)||EXTRA_RE.test(detail)||Number(ev.status?.period)>2)continue;
        const cs=ev.competitions?.[0]?.competitors||[],h=cs.find(c=>c.homeAway==='home'),a=cs.find(c=>c.homeAway==='away');
        if(String(h?.team?.id)!==s.homeId||String(a?.team?.id)!==s.awayId||h?.score==null||a?.score==null||String(h.score).trim()===''||String(a.score).trim()==='')continue;
        if(v16SetResult(s,Number(h.score),Number(a.score),'ESPN scoreboard',Date.now()))updated++;
      }
      if(updated)v16Save();
      await new Promise(resolve=>setTimeout(resolve,150));
    }
  }finally{v16Busy=false;v16Render();const el=document.getElementById('v16FetchStatus');if(el)el.textContent=`Gruppi verificati: ${checked}; esiti aggiunti: ${updated}; richieste non riuscite: ${failed}. Massimo 20 gruppi per operazione.`;}
}
function v16Export(){
  const scope=v16Scope(),blob=new Blob([JSON.stringify({version:typeof FP16_MODEL==='undefined'?null:FP16_MODEL.version,exportedAt:new Date().toISOString(),scope,snapshots:v16VisibleSnapshots(),...(scope==='local'?{}:{meta:v16CentralMeta})},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='footpredict-v16-'+scope+'-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function v16Metric(rows,market,model){
  let b=0,ll=0,actual=0,sum=0;for(const s of rows){const y=Number(market==='Over 1.5'?s.result.h+s.result.a>=2:s.result.h+s.result.a<=3),p=s.markets[market][model];b+=(p-y)**2;ll-=y*Math.log(p)+(1-y)*Math.log(1-p);actual+=y;sum+=p;}const n=rows.length;return n?{n,brier:b/n,logloss:ll/n,observed:actual/n,mean_pred:sum/n}:null;
}
function v16Interval(rows,market){
  const buckets=new Map();for(const s of rows){const week=Math.floor((s.startTs+3*V16_DAY)/(7*V16_DAY)),y=Number(market==='Over 1.5'?s.result.h+s.result.a>=2:s.result.h+s.result.a<=3),p=s.markets[market],g=buckets.get(week)||[0,0];g[0]+=(p.candidate-y)**2-(p.baseline-y)**2;g[1]++;buckets.set(week,g);}
  const groups=[...buckets.values()];if(rows.length<200||groups.length<8)return null;
  let seed=42;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};const values=[];for(let r=0;r<1500;r++){let sum=0,n=0;for(let i=0;i<groups.length;i++){const g=groups[Math.floor(random()*groups.length)];sum+=g[0];n+=g[1];}values.push(sum/n);}values.sort((a,b)=>a-b);return [values[37],values[1462]];
}
const v16Fmt = (x,k=5)=>Number.isFinite(x)?x.toFixed(k):'—';
const v16Pct = x=>Number.isFinite(x)?(100*x).toFixed(1)+'%':'—';
function v16Render(){
  const el=document.getElementById('v16Panel');if(!el)return;
  if(typeof FP16_MODEL==='undefined'||typeof FP16_AUDIT==='undefined'){el.textContent='File V16 mancanti: verificare v16-model.js e v16-audit-data.js.';return;}
  const market=document.getElementById('v16Market')?.value||V16_MARKETS[0],league=document.getElementById('v16League')?.value||'all';
  const scope=v16Scope(),saved=v16VisibleSnapshots().filter(v16ValidSnapshot),filtered=saved.filter(s=>league==='all'||s.league===league),resolved=filtered.filter(s=>!s.conflict&&s.result&&v16Score(s.result.h)&&v16Score(s.result.a));
  const v=FP16_AUDIT.markets[market],hist=league==='all'?v.diagnostic:v.leagues[league],base=v16Metric(resolved,market,'baseline'),cand=v16Metric(resolved,market,'candidate'),interval=v16Interval(resolved,market);
  const cell=x=>`<td class="px-2 py-1 text-right tabular-nums">${x}</td>`,row=(name,m)=>`<tr class="border-t border-slate-800"><td class="px-2 py-1">${esc(name)}</td>${cell(m?.n??0)}${cell(v16Fmt(m?.brier))}${cell(v16Fmt(m?.logloss))}${cell(v16Pct(m?.mean_pred))}${cell(v16Pct(m?.observed))}</tr>`;
  const table=rows=>`<div class="overflow-x-auto"><table class="w-full text-xs whitespace-nowrap"><thead class="text-slate-400"><tr><th class="text-left px-2">Modello</th><th>N</th><th>Brier ↓</th><th>Log loss ↓</th><th>Previsto</th><th>Reale</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  const bins=[];for(let i=0;i<10;i++){const set=resolved.filter(s=>Math.min(9,Math.floor(s.markets[market].candidate*10))===i);if(!set.length)continue;const m=v16Metric(set,market,'candidate'),low=v15Wilson(Math.round(m.observed*m.n),m.n);bins.push(`<tr class="border-t border-slate-800"><td>${i*10}–${(i+1)*10}%</td>${cell(m.n)}${cell(v16Pct(m.mean_pred))}${cell(v16Pct(m.observed))}${cell(v16Pct(low))}</tr>`);}
  const quarterRows=Object.entries(v.quarters).map(([k,r])=>`<tr class="border-t border-slate-800"><td>${esc(k)}</td>${cell(r.v15.n)}${cell(v16Fmt(r.v15.brier))}${cell(v16Fmt(r.ensemble.brier))}</tr>`).join('');
  el.innerHTML=`<div class="text-xs text-slate-300">Modello operativo: V15. Candidato V16 in osservazione, non sostituisce le probabilità o le selezioni esistenti. Versione ${esc(FP16_MODEL.version)}. ${scope==='local'&&!v16Ready?'Archivio locale non ancora pronto.':''}</div>${v16Error?`<div class="text-rose-300 text-xs">${esc(v16Error)}</div>`:''}
  <div class="grid grid-cols-3 gap-2 text-center"><div class="bg-slate-950 p-2 rounded-lg"><div class="text-[10px] text-slate-400">Snapshot</div><strong>${filtered.length}</strong></div><div class="bg-slate-950 p-2 rounded-lg"><div class="text-[10px] text-slate-400">Esiti validi</div><strong>${resolved.length}</strong></div><div class="bg-slate-950 p-2 rounded-lg"><div class="text-[10px] text-slate-400">In attesa / esclusi</div><strong>${filtered.length-resolved.length}</strong></div></div>
  <div class="border border-slate-700 p-3 rounded-xl space-y-2"><h3 class="font-bold text-cyan-300">01 · Verifica prospettica reale</h3>${table(row('V15',base)+row('V16 candidato',cand))}<div class="text-xs text-slate-400">${interval?`Delta Brier V16−V15, IC95% bootstrap per settimane: [${v16Fmt(interval[0])}; ${v16Fmt(interval[1])}].`:'Intervallo non calcolato: servono almeno 200 esiti e 8 settimane. Soglia descrittiva, non prova di affidabilità.'} ${resolved.length?'Nessuna promozione automatica.':'Nessun esito prospettico disponibile: si parte da zero.'}</div><div class="text-xs text-slate-400">Prima previsione registrata tra 24h e 1h prima del calcio d'inizio. Solo partite appaiate con esiti validi. Nessun recupero retroattivo di previsioni.</div></div>
  <div class="border border-slate-700 p-3 rounded-xl space-y-2"><h3 class="font-bold text-cyan-300">02 · Calibrazione prospettica</h3>${bins.length?`<div class="overflow-x-auto"><table class="w-full text-xs"><thead><tr><th class="text-left">Fascia V16</th><th>N</th><th>Prevista</th><th>Reale</th><th>Wilson inf.</th></tr></thead><tbody>${bins.join('')}</tbody></table></div>`:'<div class="text-xs text-slate-400">In attesa di esiti.</div>'}<div class="text-xs text-slate-400">Wilson descrive l'incertezza della frequenza aggregata, non la probabilità della singola partita.</div></div>
  <div class="border border-slate-700 p-3 rounded-xl space-y-2"><h3 class="font-bold text-cyan-300">03 · Diagnostica storica (2026, già esaminato)</h3><div class="text-xs text-slate-400">${FP16_AUDIT.counts.eligible.toLocaleString('it-IT')} match con variabili compatibili; addestramento fino al 31/12/2024. Pesi scelti sul 2025 H2. Pesi: V15 ${v16Pct(v.weights.v15)} · LightGBM ${v16Pct(v.weights.lightgbm)} · CatBoost ${v16Pct(v.weights.catboost)}.</div>${hist?table(row('V15 ricostruita',hist.v15)+row('LightGBM',hist.lightgbm)+row('CatBoost',hist.catboost)+row('V16 candidato',hist.ensemble)):'<div class="text-xs">Nessun confronto storico per questo campionato.</div>'}${league==='all'?`<div class="text-xs text-slate-400">Delta Brier storico IC95%: [${v16Fmt(v.delta_brier_ci95[0])}; ${v16Fmt(v.delta_brier_ci95[1])}]. Non è una validazione indipendente.</div><div class="overflow-x-auto"><table class="w-full text-xs"><thead><tr><th>Periodo</th><th>N</th><th>V15 Brier</th><th>V16 Brier</th></tr></thead><tbody>${quarterRows}</tbody></table></div>`:''}</div>
  <div class="text-xs text-slate-400">Solo 15 campionati domestici coperti dal nuovo ML; altri tornei restano V15. Meteo, xG, quote e formazioni non entrano negli alberi ML. Lo storico deve essere aggiornato. ${scope==='local'?'Dati locali: apri l’app prima delle partite e verifica gli esiti dopo.':'Archivio centrale: GitHub Actions raccoglie previsioni ed esiti quando configurato. Coorti separate: il replay ricostruisce lo stato adattivo e non replica necessariamente il browser. Quote e formazioni non vengono acquisite dal job.'}</div>`;
  const btn=document.getElementById('v16FetchBtn');if(btn)btn.disabled=scope!=='local'||v16Busy||!v16Ready;
  const histBtn=document.getElementById('v16HistoryBtn');if(histBtn)histBtn.disabled=scope!=='local'||!v16Ready;
  const sync=document.getElementById('v16CentralBtn');if(sync)sync.disabled=v16CentralBusy;
  const info=document.getElementById('v16CentralStatus');if(info){
    const meta=v16CentralMeta,ts=meta?.lastRun||meta?.exportedAt,age=ts?Date.now()-Date.parse(ts):null;
    let msg=scope==='local'?'Archivio locale del browser, separato da GitHub.':scope==='github'?'Solo previsioni registrate da GitHub Actions.':'Solo snapshot importati dal browser (coorte iniziale).';
    if(scope!=='local'){
      if(v16CentralBusy)msg+=' Aggiornamento in corso.';
      if(meta)msg+=' Stato job: '+(meta.status||'non noto')+'. '+(meta.message||'')+' Ultimo aggiornamento: '+(ts?new Date(ts).toLocaleString('it-IT'):'—')+'.'+(age!==null&&age>18*3600000?' Attenzione: archivio non recente.':'');
      else msg+=' Nessun archivio centrale caricato.';
      if(v16CentralError)msg+=' '+v16CentralError;
    }
    info.textContent=msg;info.className='text-xs '+(scope!=='local'&&(v16CentralError||meta?.status==='degraded'||(age!==null&&age>18*3600000))?'text-amber-300':'text-slate-400');
  }
}
function v16InitUI(){
  const league=document.getElementById('v16League');if(league&&typeof FP16_MODEL!=='undefined')for(const name of FP16_MODEL.leagues){const opt=document.createElement('option');opt.value=name;opt.textContent=name;league.appendChild(opt);}
  for(const id of ['v16Market','v16League','v16Scope']){const el=document.getElementById(id);if(el)el.onchange=v16Render;}
  const central=document.getElementById('v16CentralBtn');if(central)central.onclick=v16FetchCentral;
  const ex=document.getElementById('v16ExportBtn');if(ex)ex.onclick=v16Export;
  const fetchBtn=document.getElementById('v16FetchBtn');if(fetchBtn)fetchBtn.onclick=v16FetchPending;
  const histBtn=document.getElementById('v16HistoryBtn');if(histBtn)histBtn.onclick=()=>{const n=v16ReconcileHistory();v16Render();const el=document.getElementById('v16FetchStatus');if(el)el.textContent=`Riconciliazione storico: ${n} aggiornamenti.`;};
}
function v16MatchLabel(m){
  const q=m.v16Shadow;if(!q)return '';
  if(!q.markets)return `<span class="text-[9px] text-slate-500" title="${esc(q.reason||'')}">V16: non valutato</span>`;
  return `<span class="text-[9px] text-sky-300" title="Candidato sperimentale, non operativo">V16 test O1.5 ${v16Pct(q.markets['Over 1.5'].candidate)} · U3.5 ${v16Pct(q.markets['Under 3.5'].candidate)}</span>`;
}

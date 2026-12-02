/* FootPredict V16 automatic validation. Runs the frozen application code in Node.
   No wagers, credentials, or retroactive predictions. ESPN identifiers retained. */
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

process.env.TZ = 'Europe/Rome';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'v16-auto');
const VERSION = '16-shadow-2026-12-02-a';
const DAY = 86400000, HOUR = 3600000;
const AUTO = 'github-actions', IMPORT = 'browser-import';
const MARKETS = ['Over 1.5', 'Under 3.5'];
const CONFIG = 'V16-auto-replay-v1';
const ORDER = ['v14-model.js','v14.js','app1.js','adaptive.js','v15.js','v16-model.js','v16-audit-data.js','v16.js','app2.js','app3.js'];
const HASHES = {
  'app1.js':'a24f644e219c8446ba8cc1ca223ad719c6497fa31b6ac4851c80253cb8b8edf9',
  'app2.js':'b180fdfccdc8b55ae15a4143217359e332121dedaf1e5699614827cada9e54ca',
  'app3.js':'ac8b9898525d2790bcbd2f57a917e34a7b8d810fbdaa04da62ca6dc97df245d2',
  'adaptive.js':'76cb7ed4baffc47149ef1cfaf017573af53ad22f7801b7f34c8e601eaccbac5a',
  'v14.js':'19bf5e1c0958ecfd797d6d207eb762fb75ce52da91e032af5b36f7db36977dad',
  'v14-model.js':'ed9481ed943ee86456abe2457bc958cb2bacc9d7dc8b4a79e550b133790252bd',
  'v15.js':'fe9d4d41f34300cecbfae32807fb5d3dae3edc1db8364fe54ba413d76c549210',
  'v16-model.js':'e010e7fcde7b28d693152919f1bc9ac061203c8d3696405c38c4b729205b53b4',
  'v16.js':'e53bbf5309ed4162f36ac2c7eb27d3724fe0182b9b8a6031939fbebad097623e',
};
// v16.js is also checked after the central-archive UI patch is installed.
const sha = x => createHash('sha256').update(x).digest('hex');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const log = (...args) => console.log('[V16 AUTO]', ...args);
const prob = p => typeof p === 'number' && Number.isFinite(p) && p > 0 && p < 1;
const score = n => Number.isInteger(n) && n >= 0 && n <= 30;
const idOK = x => typeof x === 'string' && /^\d+$/.test(x);
const key = s => `${s.version}|${s.id}|${s.startTs}`;
const identity = e => [e.id,e.ts,e.slug,e.hId,e.aId,e.hScore,e.aScore].join('|');
const timeISO = t => new Date(t).toISOString();
const dateParam = t => timeISO(t).slice(0,10).replaceAll('-','');
const readJSON = p => JSON.parse(fs.readFileSync(p,'utf8'));
function writeJSON(p, obj) {
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj,null,2)+'\n');
  fs.renameSync(tmp,p);
}
function validSnapshot(s) {
  if (!s || s.version !== VERSION || !idOK(s.id) || !idOK(s.homeId) || !idOK(s.awayId) || s.homeId === s.awayId) return false;
  if (![s.startTs,s.capturedAt].every(Number.isSafeInteger) || s.startTs-s.capturedAt < HOUR || s.startTs-s.capturedAt > DAY || !/^\d{8}$/.test(s.dp)) return false;
  if (![AUTO,IMPORT].includes(s.captureSource) || typeof s.league !== 'string' || typeof s.slug !== 'string') return false;
  for (const m of MARKETS) {
    const p=s.markets?.[m]; if (!p || ![p.baseline,p.lightgbm,p.catboost,p.candidate].every(prob)) return false;
    const expected=m===MARKETS[0] ? .65*p.baseline+.35*p.lightgbm : .40*p.baseline+.60*p.catboost;
    if (Math.abs(expected-p.candidate)>1e-10) return false;
  }
  if (s.result && (!score(s.result.h)||!score(s.result.a)||!Number.isSafeInteger(s.result.settledAt)||s.result.settledAt<s.startTs+2*HOUR)) return false;
  return true;
}
function loadArchive(p=path.join(DIR,'validation.json')) {
  const a=readJSON(p);
  if(a.version!==VERSION||!Array.isArray(a.snapshots))throw new Error('Archivio incompatibile');
  const keys=new Set();
  for(const s of a.snapshots){if(!validSnapshot(s)||keys.has(key(s)))throw new Error('Snapshot invalido o duplicato: '+s?.id);keys.add(key(s));}
  return a;
}
function validEvent(e, comps) {
  const c=comps.get(e?.slug);
  return Boolean(c&&e.compName===c[1]&&e.kind===c[2]&&idOK(e.id)&&idOK(e.hId)&&idOK(e.aId)&&e.hId!==e.aId&&Number.isSafeInteger(e.ts)&&Date.parse(e.date)===e.ts&&score(e.hScore)&&score(e.aScore));
}
function loadHistory(comps) {
  const seed=JSON.parse(gunzipSync(fs.readFileSync(path.join(DIR,'history-seed.json.gz'))));
  const state=readJSON(path.join(DIR,'history-updates.json'));
  if(seed.events.length!==seed.count||!Number.isSafeInteger(seed.through)||!Number.isSafeInteger(state.lastRefresh)||!Array.isArray(state.events))throw new Error('Storico non valido');
  const base=new Map(), updates=new Map();
  for(const e of seed.events){if(!validEvent(e,comps)||base.has(e.id))throw new Error('Seed invalido: '+e.id);base.set(e.id,e);}
  for(const e of state.events){if(!validEvent(e,comps)||updates.has(e.id))throw new Error('Aggiornamento storico invalido: '+e.id);updates.set(e.id,e);}
  return {seed,base,updates,lastRefresh:state.lastRefresh};
}

// Only the same public ESPN scoreboard and standings endpoints used by the app.
// A small retry wrapper validates response shape instead of interpreting failed requests as zero matches.
function makeNetwork(mock=null) {
  const counters={calls:0,failed:0};
  const failures=[];
  const request=async (url, kind)=>{
    const u=new URL(url);
    if(u.protocol!=='https:'||u.hostname!=='site.api.espn.com'||!/^\/apis\/(?:site\/)?v2\/sports\/soccer\/[\w.]+\/(scoreboard|standings)$/.test(u.pathname))throw new Error('Endpoint non autorizzato');
    let last;
    for(let i=0;i<3;i++){
      if(counters.calls>=250){const e=new Error('Limite locale di 250 richieste ESPN per esecuzione raggiunto');e.status=429;last=e;break;}
      counters.calls++;
      try{
        let data;
        if(mock) data=await mock(u,kind);
        else{
          const r=await fetch(u,{signal:AbortSignal.timeout(20000),headers:{Accept:'application/json','User-Agent':'FootPredict-Validation/16'}});
          if(!r.ok){const e=new Error('HTTP '+r.status);e.status=r.status;throw e;}
          data=await r.json();
        }
        if(!data||typeof data!=='object'||(kind==='board'&&!Array.isArray(data.events)))throw new Error('Risposta ESPN non valida');
        if(kind==='standings'&&!Array.isArray(data.children)&&!data.standings&&!Array.isArray(data.entries))throw new Error('Classifica ESPN non valida');
        return data;
      }catch(e){last=e;if(e.status&&e.status!==408&&e.status!==429&&e.status<500)break;if(i<2&&!mock)await pause(1500*2**i);}
    }
    counters.failed++;failures.push({kind,path:u.pathname,dates:u.searchParams.get('dates'),error:String(last?.message||last)});
    throw last;
  };
  return {counters,failures,board:async(slug,dates,limit=300)=>(await request(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${dates}&limit=${limit}`,'board')).events,standings:slug=>request(`https://site.api.espn.com/apis/v2/sports/soccer/${slug}/standings`,'standings')};
}
async function pool(items,limit,fn){let cursor=0;const out=new Array(items.length);await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{while(cursor<items.length){const i=cursor++;out[i]=await fn(items[i],i);}}));return out;}

// Use application definitions rather than reimplementing the probability engine.
// DOM/IndexedDB are only adapters; calculation functions are untouched.
function makeEngine(network, fixedNow=null) {
  const elements=new Map(), kv=new Map();
  const el=id=>{if(!elements.has(id))elements.set(id,{textContent:'',innerHTML:'',value:'',className:'',style:{},classList:{add(){},remove(){},toggle(){},contains(){return false;}}});return elements.get(id);};
  const FixedDate=class extends Date { constructor(...a){super(...(a.length?a:[fixedNow]));}static now(){return fixedNow;} };
  const texts={}, sources=[];
  for(const file of ORDER){
    const raw=fs.readFileSync(path.join(ROOT,file),'utf8').replace(/\r\n/g,'\n');
    const expected=HASHES[file]; if(expected&&sha(raw)!==expected)throw new Error(`Sorgente ${file} diverso dalla V16 verificata; aggiornamento bloccato.`);
    texts[file]=raw;
    const code=file==='app3.js'?raw.split('document.getElementById("viewPalinsesto").addEventListener')[0]:raw;
    if(file==='app3.js'&&code===raw)throw new Error('Bootstrap app3 non riconosciuto');
    sources.push(code);
  }
  // Replay the exact calculation block of scanSeason, excluding the downloader and UI.
  const first=texts['app2.js'].indexOf('    const rolling = {}, leagueRoll = {}, eloMap = {}, domSlugMap = {}, teams = {};');
  const last=texts['app2.js'].indexOf('    await saveTeamHist(teams);',first);
  if(first<0||last<=first)throw new Error('Blocco replay non riconosciuto');
  let body=texts['app2.js'].slice(first,last);
  body=body.replace('await sleep(0); if (scanAborted) break;', 'if (processed % 10000 === 0) __host.log("Replay",processed,"/",allEvents.length); if (scanAborted) break;');
  const adapters=`
    idbGet=async k=>__kv.get(k)??null;idbSet=async(k,v)=>{__kv.set(k,v);return true;};
    v16Render=()=>{};v14Render=()=>{};v15Render=()=>{};v13LiveStatus=()=>{};v13Status=()=>{};
    updateApiStatusBars=()=>{};renderSchedule=()=>{};renderTeamLeaderboard=()=>{};syncSlipFromLeagues=()=>{};renderSlipBar=()=>{};
    ESPNProvider.fetchScoreboard=async(slug,dp,limit)=>__network.board(slug,dp,limit||300);
    ESPNProvider.fetchStandingsRaw=async slug=>__network.standings(slug);
    st.autoCal=true;st.useMarketBlend=true;v13SnapshotReady=true;v16Ready=true;
    if(FP16_MODEL.version!==__host.VERSION)throw new Error('Versione modello inattesa');
    async function __replay(allEvents){const stEl={textContent:""};scanAborted=false;${body}
      TEAM_HIST_CACHE=sanitizeTeamHist(teams);return {teams:Object.keys(teams).length,trained:learner.global.n,through:learner.through,retained:Object.values(teams).reduce((n,t)=>n+t.m.length,0)/2};}
    const __originalUpdate=v16Update;
    return {
      comps:JSON.parse(JSON.stringify(COMPS)),leagues:JSON.parse(JSON.stringify(FP16_MODEL.leagues)),
      replay:__replay,
      async capture(archive,details={}){
        v16Rows=Object.fromEntries(archive.snapshots.map(s=>[__host.key(s),s]));
        COMPS.splice(0,COMPS.length,...COMPS.filter(x=>x[2]==='Campionato'&&FP16_MODEL.leagues.includes(x[1])));
        let eligible=0,standingsMissing=0;
        v16Update=(leagues,now)=>{
          const filtered=leagues.map(l=>({...l,matches:l.matches.filter(m=>{
            if(m.stateType!=='pre'||m.startTs-now<V16_MIN_LEAD||m.startTs-now>V16_MAX_LEAD)return false;
            const std=standingsCache[m.slug]?.map;
            if(!std||!(std[m.homeId]?.played>=3)||!(std[m.awayId]?.played>=3)){standingsMissing++;return false;}
            eligible++;return true;
          })}));__originalUpdate(filtered,now);
        };
        const old=new Set(archive.snapshots.map(__host.key)),boards=[];
        try{
          for(const offset of [0,1]){
            await loadDay(offset,true);
            const status=document.getElementById('modeBadge').textContent,count=LEAGUES.reduce((n,l)=>n+l.matches.length,0);
            boards.push({offset,status,count});__host.log('Palinsesto',offset,status,count);
          }
          await v16Saving;
          let added=0;
          for(const s of Object.values(v16Rows)){
            if(old.has(__host.key(s)))continue;
            s.captureSource=__host.AUTO;s.captureProtocol=__host.CONFIG;
            if(details.historyThrough)s.historyThrough=details.historyThrough;
            if(details.historyRefreshAt)s.historyRefreshAt=details.historyRefreshAt;
            if(details.runId)s.captureRunId=details.runId;
            if(!__host.validSnapshot(s))throw new Error('Nuovo snapshot non valido: '+s.id);
            archive.snapshots.push(s);old.add(__host.key(s));added++;
          }
          return {added,boards,eligible,standingsMissing};
        }finally{v16Update=__originalUpdate;}
      },
      metrics:v16Metric
    };`;
  // The trusted, hash-checked application scripts are compiled together with lexical adapters.
  // No code from ESPN or downloaded JSON is executed. This avoids VM cross-context overhead.
  const factory=new Function('Date','window','document','localStorage','__network','__kv','__host',
    '"use strict";\n'+sources.join('\n;\n')+'\n;\n'+adapters);
  return factory(fixedNow===null?Date:FixedDate,{}, {getElementById:el,querySelectorAll:()=>[]},
    {getItem(){return null;},setItem(){},removeItem(){}},network,kv,{key,validSnapshot,VERSION,AUTO,CONFIG,log});
}

// Strict full-time result: match ID, scheduled time, teams and 90-minute score must all agree.
function finalEvent(ev, comp, now) {
  const s=ev?.status?.type||{};const period=Number(ev?.status?.period||0);
  if(s.state!=='post'||s.completed!==true||!['STATUS_FULL_TIME','STATUS_FINAL'].includes(String(s.name))||period>2||/\b(AET|ET|PEN|PENS|PSO|FT-PENS)\b/i.test(String(s.shortDetail||'')))return null;
  const h=ev.competitions?.[0]?.competitors?.find(x=>x.homeAway==='home'),a=ev.competitions?.[0]?.competitors?.find(x=>x.homeAway==='away');
  if(h?.score==null||a?.score==null||String(h.score).trim()===''||String(a.score).trim()==='')return null;
  const ts=Date.parse(ev.date), e={id:String(ev.id),ts,date:ev.date,slug:comp[0],compName:comp[1],kind:comp[2],flag:comp[3],hId:String(h?.team?.id),hName:String(h?.team?.displayName||'Casa'),hScore:Number(h.score),aId:String(a?.team?.id),aName:String(a?.team?.displayName||'Ospite'),aScore:Number(a.score)};
  if(!validEvent(e,new Map([[comp[0],comp]]))||ts+2*HOUR>now)return null;
  return e;
}
function applyResult(s,e,now){
  if(s.conflict||!validSnapshot(s)||!e||e.id!==s.id||e.ts!==s.startTs||e.hId!==s.homeId||e.aId!==s.awayId||e.slug!==s.slug||e.compName!==s.league||now<s.startTs+2*HOUR)return false;
  if(s.result){if(s.result.h!==e.hScore||s.result.a!==e.aScore){s.conflict=true;return true;}return false;}
  s.result={h:e.hScore,a:e.aScore,source:'ESPN scoreboard (GitHub)',settledAt:now};return true;
}
async function settleArchive(archive,comps,network,now){
  const groups=new Map();
  for(const s of archive.snapshots){
    if(s.conflict||now<s.startTs+2*HOUR||!comps.has(s.slug))continue;
    if(s.result&&now-s.startTs>7*DAY)continue;
    // Pending old/rescheduled games are retried less often, without starving new groups.
    const wait=s.result?DAY:(now-s.startTs>14*DAY?7*DAY:4*HOUR);
    if(s.lastCheckAt&&now-s.lastCheckAt<wait)continue;
    const k=`${s.slug}|${s.dp}`;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(s);
  }
  const ordered=[...groups.values()].sort((a,b)=>Math.min(...a.map(s=>s.lastCheckAt||0))-Math.min(...b.map(s=>s.lastCheckAt||0))||a[0].startTs-b[0].startTs).slice(0,40);
  let updated=0,failed=0,checked=0;
  await pool(ordered,4,async group=>{
    checked++;const first=group[0];let events;
    try{events=await network.board(first.slug,first.dp);}catch{failed++;for(const s of group)s.lastCheckAt=now;return;}
    for(const s of group){s.lastCheckAt=now;const ev=events.find(x=>String(x.id)===s.id&&Date.parse(x.date)===s.startTs);if(applyResult(s,finalEvent(ev,comps.get(s.slug),now),now))updated++;}
  });
  return {checked,updated,failed};
}

function monthList(from,to){const d=new Date(from),end=new Date(to);d.setUTCDate(1);d.setUTCHours(0,0,0,0);const a=[];while(d<=end){a.push(d.toISOString().slice(0,7).replace('-',''));d.setUTCMonth(d.getUTCMonth()+1);}return a;}
async function refreshHistory(hist,comps,network,now){
  if(hist.lastRefresh>now||now-hist.lastRefresh>62*DAY)throw new Error('Storico troppo arretrato (>62 giorni) o futuro: recupero manuale necessario');
  const from=Math.max(hist.seed.through-7*DAY,hist.lastRefresh-7*DAY);
  const tasks=monthList(from,now).flatMap(ym=>[...comps.values()].map(comp=>({ym,comp})));
  let errors=0,found=0;const additions=new Map(), localConflicts=[];
  log('Aggiornamento storico:',tasks.length,'gruppi mensili; da',timeISO(from));
  await pool(tasks,4,async({ym,comp})=>{
    try{
      let events=await network.board(comp[0],ym,300);
      if(events.length>=300){
        events=[];const y=Number(ym.slice(0,4)),m=Number(ym.slice(4,6));
        const first=Date.UTC(y,m-1,1),end=Date.UTC(y,m,1);
        for(let t=first;t<end&&t<=now;t+=DAY)if(t+DAY>=from){const b=await network.board(comp[0],dateParam(t),300);if(b.length>=300)throw new Error('Board giornaliera troncata');events.push(...b);}
      }
      for(const ev of events){const e=finalEvent(ev,comp,now);if(!e||e.ts<from||e.ts+4*HOUR>now)continue;
        found++;const old=additions.get(e.id);if(old&&identity(old)!==identity(e)){localConflicts.push(e.id);continue;}additions.set(e.id,e);
      }
    }catch(e){errors++;log('Storico non completo',comp[0],ym,String(e.message||e));}
  });
  // A 200 response with an empty/truncated list is not proof of history coverage.
  const known=new Map(hist.base);for(const [id,e] of hist.updates)known.set(id,e);
  const missing=[...known.values()].filter(e=>e.ts>=from&&e.ts+4*HOUR<=now&&!additions.has(e.id));
  if(missing.length)log('Partite note non restituite da ESPN:',missing.length,'esempi',missing.slice(0,8).map(e=>`${e.slug}:${e.id}`).join(', '));
  if(errors||localConflicts.length||missing.length)return {ok:false,groups:tasks.length,errors,conflicts:localConflicts.length,missingKnown:missing.length,missingExamples:missing.slice(0,20).map(e=>({id:e.id,slug:e.slug,date:e.date})),found,added:0,corrected:0};
  let added=0,corrected=0;const nextUpdates=new Map(hist.updates);
  for(const e of additions.values()){
    const old=hist.updates.get(e.id)||hist.base.get(e.id);
    if(old&&identity(old)===identity(e))continue;
    if(old){if(old.slug!==e.slug||old.hId!==e.hId||old.aId!==e.aId)throw new Error('Identità storica discordante: '+e.id);corrected++;}else added++;
    nextUpdates.set(e.id,e);
  }
  hist.updates=nextUpdates;hist.lastRefresh=now;
  return {ok:true,groups:tasks.length,errors:0,conflicts:0,missingKnown:0,found,added,corrected};
}
function historyEvents(hist,now){const map=new Map(hist.base);for(const [id,e] of hist.updates)map.set(id,e);return [...map.values()].filter(e=>e.ts+4*HOUR<=now).sort((a,b)=>a.ts-b.ts||a.id.localeCompare(b.id));}
function aggregate(engine,archive){
  const out={};
  for(const src of [AUTO,IMPORT]){
    const rows=archive.snapshots.filter(s=>s.captureSource===src),valid=rows.filter(s=>s.result&&!s.conflict);
    out[src]={snapshots:rows.length,resolved:valid.length,markets:{}};
    for(const m of MARKETS)out[src].markets[m]={baseline:engine.metrics(valid,m,'baseline'),candidate:engine.metrics(valid,m,'candidate')};
  }
  return out;
}

async function main(){
  const network=makeNetwork(),engine=makeEngine(network),comps=new Map(engine.comps.map(c=>[c[0],c]));
  const archive=loadArchive();const hist=loadHistory(comps);const now=Date.now();
  const immutable=s=>{const {result,conflict,lastCheckAt,...rest}=s;return JSON.stringify(rest);};
  const originals=new Map(archive.snapshots.map(s=>[key(s),immutable(s)]));
  if(archive.snapshots.some(s=>s.capturedAt>now))throw new Error('Snapshot futuro nel registro');
  const settlement=await settleArchive(archive,comps,network,now);log('Esiti',JSON.stringify(settlement));
  let refresh, replay=null, capture=null, status='ok', message='Acquisizione automatica completata';
  try{
    refresh=await refreshHistory(hist,comps,network,now);
    if(!refresh.ok)throw new Error('Aggiornamento storico incompleto: nessuna nuova previsione registrata');
    const events=historyEvents(hist,now);log('Replay di',events.length,'partite');
    replay=await engine.replay(events);log('Replay completato',JSON.stringify(replay));
    if(replay.trained<300||!replay.through||now-replay.through>30*DAY)throw new Error('Stato adattivo insufficiente o non recente');
    capture=await engine.capture(archive,{historyThrough:replay.through,historyRefreshAt:hist.lastRefresh,runId:process.env.GITHUB_RUN_ID||null});
    if(capture.boards.some(b=>b.status!=='LIVE REALE')||network.failures.some(f=>f.kind==='board'||f.kind==='standings')||capture.standingsMissing){status='degraded';message='Acquisizione parziale: controllare diagnostica ESPN/classifiche';}
  }catch(e){status='degraded';message=String(e.message||e);console.warn('::warning::'+message);}
  if(settlement.failed&&status==='ok'){status='degraded';message='Alcuni gruppi esiti non raggiungibili';}
  const ts=Date.now();archive.exportedAt=timeISO(ts);
  archive.meta={status,message,protocol:CONFIG,seedMatches:hist.seed.count,historyThrough:replay?.through||hist.seed.through,lastHistoryRefresh:hist.lastRefresh,historyMatches:hist.base.size+[...hist.updates.keys()].filter(k=>!hist.base.has(k)).length,refresh:refresh||null,replay,capture,settlement,network:network.counters,failures:network.failures.slice(0,100),cohorts:aggregate(engine,archive),lastRun:timeISO(ts)};
  // Every original snapshot is immutable: only result/lastCheckAt/conflict can change.
  const keys=new Set();for(const s of archive.snapshots){if(!validSnapshot(s)||keys.has(key(s)))throw new Error('Archivio finale non valido');if(originals.has(key(s))&&originals.get(key(s))!==immutable(s))throw new Error('Snapshot storico alterato');keys.add(key(s));}
  for(const k of originals.keys())if(!keys.has(k))throw new Error('Snapshot storico rimosso');
  archive.snapshots.sort((a,b)=>a.startTs-b.startTs||a.id.localeCompare(b.id));
  if(refresh?.ok)writeJSON(path.join(DIR,'history-updates.json'),{lastRefresh:hist.lastRefresh,events:[...hist.updates.values()].sort((a,b)=>a.ts-b.ts||a.id.localeCompare(b.id))});
  writeJSON(path.join(DIR,'validation.json'),archive);
  log('RIEPILOGO',JSON.stringify(archive.meta,null,2));
  if(process.env.GITHUB_STEP_SUMMARY){fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,`## FootPredict V16 — ${status}\n\n- ${message}\n- Storico: ${archive.meta.historyMatches} partite\n- Nuovi snapshot: ${capture?.added||0}\n- Esiti aggiornati: ${settlement.updated}\n- Cohorte GitHub: ${archive.meta.cohorts[AUTO].snapshots} snapshot / ${archive.meta.cohorts[AUTO].resolved} esiti\n- Cohorte importata: ${archive.meta.cohorts[IMPORT].snapshots} snapshot / ${archive.meta.cohorts[IMPORT].resolved} esiti\n`);}
}

// Offline test: real frozen JS engine, synthetic provider data; no real predictions published.
async function selfTest(full=false){
  const now=Date.parse('2026-12-02T12:17:36Z');
  const archive=loadArchive();
  archive.snapshots=archive.snapshots.filter(s=>s.captureSource===IMPORT).map(s=>{const x={...s};delete x.result;delete x.conflict;delete x.lastCheckAt;return x;});
  assert.equal(archive.snapshots.length,29);
  const original=JSON.stringify(archive.snapshots.map(s=>s.markets));
  const sample=archive.snapshots.find(s=>s.id==='401879222'),comp=['eng.1','Premier League','Campionato',''];assert(sample);
  const ev=(id,ts,hId,aId,h=2,a=1,pre=false)=>({id,date:timeISO(ts),status:{period:pre?0:2,type:{state:pre?'pre':'post',completed:!pre,name:pre?'STATUS_SCHEDULED':'STATUS_FULL_TIME',shortDetail:pre?'Scheduled':'FT'}},competitions:[{neutralSite:false,competitors:[{homeAway:'home',team:{id:hId,displayName:'Casa'},...(pre?{}:{score:String(h)})},{homeAway:'away',team:{id:aId,displayName:'Ospite'},...(pre?{}:{score:String(a)})}]}]});
  // Current synthetic fixture using real team IDs from the seed; live provider not contacted.
  const upcoming=ev('999999999',now+8*HOUR,'363','384',0,0,true);
  const old=ev(sample.id,sample.startTs,sample.homeId,sample.awayId,2,1,false);
  const standings={children:[{standings:{entries:['363','384'].map(id=>({team:{id},stats:[{name:'gamesPlayed',value:15},{name:'pointsFor',value:24},{name:'pointsAgainst',value:19},{name:'homeGamesPlayed',value:8},{name:'awayGamesPlayed',value:7},{name:'homeGoalsFor',value:14},{name:'homeGoalsAgainst',value:8},{name:'awayGoalsFor',value:10},{name:'awayGoalsAgainst',value:11}]}))}}]};
  let known=[];
  const network=makeNetwork(async(u,kind)=>{
    if(kind==='standings')return standings;
    const dp=u.searchParams.get('dates'),slug=u.pathname.split('/').at(-2);
    if(dp.length===6)return {events:known.filter(e=>e.slug===slug&&e.date.slice(0,7).replace('-','')===dp).map(e=>ev(e.id,e.ts,e.hId,e.aId,e.hScore,e.aScore))};
    return {events:slug==='eng.1'&&dp==='20261202'?[upcoming,old]:[]};
  });
  const engine=makeEngine(network,now),comps=new Map(engine.comps.map(c=>[c[0],c]));
  const hist=loadHistory(comps);assert.equal(hist.seed.count,61966);
  hist.updates=new Map();hist.lastRefresh=hist.seed.through;
  known=[...hist.base.values()].filter(e=>e.ts>=hist.seed.through-7*DAY&&e.ts+4*HOUR<=now);
  const freshTs=Date.parse('2026-12-01T12:00:00Z');known.push({id:'999999998',ts:freshTs,date:timeISO(freshTs),slug:'eng.1',hId:'363',aId:'384',hScore:2,aScore:1});
  const e=finalEvent(old,comp,sample.startTs+3*HOUR);assert(e);assert.equal(applyResult(sample,e,sample.startTs+3*HOUR),true);assert.equal(sample.result.h,2);
  assert.equal(applyResult(sample,e,sample.startTs+3*HOUR),false);
  assert.equal(applyResult(sample,{...e,hScore:3},sample.startTs+3*HOUR),true);assert(sample.conflict);
  assert.equal(finalEvent({...old,status:{...old.status,type:{...old.status.type,name:'STATUS_FORFEIT'}}},comp,sample.startTs+3*HOUR),null);
  assert.equal(JSON.stringify(archive.snapshots.map(s=>s.markets)),original);
  const events=historyEvents(hist,now);
  let replay;
  if(full)replay=await engine.replay(events);
  else{
    // Reduced offline smoke test using only real league history for the two teams plus opponents.
    const selected=events.filter(e=>e.slug==='eng.1'&&e.ts>=now-730*DAY);
    replay=await engine.replay(selected);
  }
  assert(replay.teams>0&&replay.trained>0);log('Test replay',JSON.stringify(replay));
  const captured=await engine.capture(archive);log('Test capture',JSON.stringify(captured));assert.equal(captured.added,1,'expected one pre-match snapshot');
  const p=archive.snapshots.find(s=>s.id==='999999999');assert(validSnapshot(p));assert.equal(p.captureSource,AUTO);assert.equal(p.oddsAvailable,false);assert.equal(p.lineupsAvailable,false);
  assert.equal(archive.snapshots.filter(s=>s.id==='999999999').length,1);
  const again=await engine.capture(archive);assert.equal(again.added,0);assert.equal(archive.snapshots.filter(s=>s.id==='999999999').length,1);
  const st=await settleArchive(archive,comps,network,sample.startTs+3*HOUR);assert(st.checked>0);
  const refresh=await refreshHistory(hist,comps,network,now);assert(refresh.ok);assert.equal(refresh.added,1);assert.equal(hist.lastRefresh,now);
  const badNetwork=makeNetwork(async()=>({events:[]}));const incomplete=await refreshHistory(hist,comps,badNetwork,now+HOUR);assert(!incomplete.ok&&incomplete.missingKnown>0);assert.equal(hist.lastRefresh,now);
  log('SELF-TEST OK: seed, replay, real calculation, capture window, weighted probabilities, no duplicates, final score, conflicts, immutable original probabilities.');
}

if(process.argv.includes('--self-test'))await selfTest(process.argv.includes('--full'));
else await main();

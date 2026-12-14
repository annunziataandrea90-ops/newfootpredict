/* V17 laboratory, isolated from production IndexedDB and central archive. */
const V17_VERSION='17-lab.1';
const V17_STORE='fp17_experiment_records_v1';
const V17_XG_STORE='fp17_xg_v1',V17_PLAYERS_STORE='fp17_players_v1';
const V17_AF_LEAGUES={'ita.1':135,'eng.1':39,'ger.1':78,'esp.1':140,'fra.1':61,'ned.1':88};
const V17_DAY_MS=86400000;
let v17Loaded=false,v17StorageError='',v17Rows={},v17Xg={},v17Players=[],v17Busy=false,v17Write=Promise.resolve(),v17HistRef=null,v17LeagueIndex=new Map();
const v17Config={sos:true,xg:true,injuries:true,rho:false,ml:true};
const v17Protocol=()=>V17_VERSION+'|'+Object.entries(v17Config).map(([k,v])=>k+Number(v)).join('|');
const v17Text=(id,text)=>{const el=document.getElementById(id);if(el)el.textContent=text;};
const v17Finite=x=>typeof x==='number'&&Number.isFinite(x);
const v17GoodGoal=x=>Number.isInteger(x)&&x>=0&&x<=30;
function v17CanPredict(){return v17Loaded&&Object.keys(getTeamHist()).length>0;}
function v17StorageStatus(){v17Text('v17Status',v17StorageError||(!v17Loaded?'Caricamento IndexedDB…':Object.keys(getTeamHist()).length?`Storico di prova: ${Object.keys(getTeamHist()).length} squadre. Archivio V16 di produzione non modificato.`:'Storico non disponibile: importa il backup o copia lo storico V16 prima di calcolare.'));}
async function v17Load(){
  try{const [rows,xg,players]=await Promise.all([idbGet(V17_STORE),idbGet(V17_XG_STORE),idbGet(V17_PLAYERS_STORE)]);v17Rows=rows&&typeof rows==='object'&&!Array.isArray(rows)?rows:{};v17Xg=xg&&typeof xg==='object'&&!Array.isArray(xg)?xg:{};v17Players=Array.isArray(players)?players:[];v17Loaded=true;}
  catch(e){v17StorageError='IndexedDB non disponibile: acquisizione e previsioni sospese. '+String(e.message||e);v17Loaded=false;}
  v17StorageStatus();v17Render();
}
function v17Persist(){
  const snapshot=structuredClone(v17Rows);
  v17Write=v17Write.catch(()=>{}).then(()=>idbSet(V17_STORE,snapshot)).catch(e=>{v17StorageError='Errore salvataggio snapshot: esporta il JSON. '+String(e.message||e);v17StorageStatus();});return v17Write;
}
// Explicit read-only migration. Never write to the original database or import its snapshots.
async function v17CopyHistory(){
  let db;
  try{
    db=await new Promise((resolve,reject)=>{const req=indexedDB.open('FootPredictDB',1);req.onupgradeneeded=()=>{req.transaction.abort();};req.onerror=()=>reject(req.error);req.onblocked=()=>reject(new Error('Database V16 bloccato'));req.onsuccess=()=>resolve(req.result);});
    const read=k=>new Promise((resolve,reject)=>{const req=db.transaction('kv','readonly').objectStore('kv').get(k);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
    const hist=sanitizeTeamHist(await read('fp_team_hist_10y'));if(!Object.keys(hist).length)throw new Error('Storico V16 assente. Importa il backup JSON.');
    await saveTeamHist(hist);const model=await read('fp_adaptive_v13_1');if(model?.version===1&&model.global?.w?.length===V13_DIM&&model.through<=Date.now())await v13Save(model);
    v17StorageError='';v17StorageStatus();v13Status();await loadDay(dayOffset(),true);
  }catch(e){v17Text('v17Status','Copia non riuscita: '+String(e.message||e));}finally{db?.close();}
}
function v17GetLeagueIndex(league){
  const hist=getTeamHist();if(hist!==v17HistRef){v17HistRef=hist;v17LeagueIndex=new Map();}
  if(v17LeagueIndex.has(league))return v17LeagueIndex.get(league);
  const byId=new Map(),bad=new Set();
  for(const [tid,t] of Object.entries(hist))for(const r of t.m||[]){
    if(r.c!==league||r.k!=='Campionato'||r.h!==1||!r.eventId||!Number.isInteger(r.ts)||!v17GoodGoal(r.gf)||!v17GoodGoal(r.ga))continue;
    const id=String(r.eventId),value=[r.ts,r.gf,r.ga,String(tid),String(r.oid)];if(byId.has(id)&&JSON.stringify(byId.get(id))!==JSON.stringify(value))bad.add(id);else byId.set(id,value);
  }
  const rows=[...byId.entries()].filter(([id])=>!bad.has(id)).map(([,r])=>r).sort((a,b)=>a[0]-b[0]);
  const pre=[[0,0]];for(const r of rows){const p=pre[pre.length-1];pre.push([p[0]+r[1],p[1]+r[2]]);}
  const idx={rows,pre};v17LeagueIndex.set(league,idx);return idx;
}
function v17LeagueGoals(league,at){
  const {rows,pre}=v17GetLeagueIndex(league);const lower=t=>{let l=0,h=rows.length;while(l<h){const m=(l+h)>>1;if(rows[m][0]<t)l=m+1;else h=m;}return l;};
  const end=lower(at-4*3600000),start=lower(at-365*V17_DAY_MS),n=end-start;if(n<50)return null;
  return {home:(pre[end][0]-pre[start][0]+1.48*10)/(n+10),away:(pre[end][1]-pre[start][1]+1.18*10)/(n+10)};
}
function v17Recent(teamId,league,at,n=8){return v16TeamRecords(teamId,league).filter(r=>r[0]<at-4*3600000&&r[0]>at-365*V17_DAY_MS).slice(-n);}
function v17SoS(teamId,league,at,avgFor,avgAgainst){
  const recent=v17Recent(teamId,league,at,8),rows=[];
  for(const r of recent){
    const past=v17Recent(r[2],league,r[0],20),mu=v17LeagueGoals(league,r[0]);if(past.length<5||!mu){rows.push({});continue;}
    const venue=past.filter(x=>x[3]===1-r[3]),use=venue.length>=4?venue:past;
    const expectedFor=use===venue?(r[3]===1?mu.away:mu.home):(mu.home+mu.away)/2,expectedAg=use===venue?(r[3]===1?mu.home:mu.away):(mu.home+mu.away)/2;
    const n=use.length,att=(use.reduce((s,x)=>s+x[4],0)+8*expectedFor)/((n+8)*expectedFor),def=(use.reduce((s,x)=>s+x[5],0)+8*expectedAg)/((n+8)*expectedAg);
    rows.push({gf:r[4],ga:r[5],oppAttack:att,oppDefence:def});
  }
  return V17Core.opponentForm(rows,avgFor,avgAgainst);
}
function v17XgSide(teamId,league,at,avgFor,avgAgainst){
  const r=v17Recent(teamId,league,at,8).map(x=>{
    const q=v17Xg[x[1]];if(!q||q.league!==league||q.startTs!==x[0]||!v17Finite(q.observedAt)||q.observedAt>at||q.observedAt<x[0]+2*3600000)return {};
    const isHome=x[3]===1;if(String(q.homeId)!==String(isHome?teamId:x[2])||String(q.awayId)!==String(isHome?x[2]:teamId))return {};
    return {xgf:isHome?q.xgH:q.xgA,xga:isHome?q.xgA:q.xgH};
  });return V17Core.xgForm(r,avgFor,avgAgainst);
}
function v17Form(m,team,base,avgFor,avgAgainst){
  if(m.kind!=='Campionato'||!team||!Number.isFinite(m.startTs))return {...base,sosN:0,xgN:0};
  const at=Math.min(Date.now(),m.startTs);let result=base,sosN=0,xgN=0;
  if(v17Config.sos){const s=v17SoS(team,m.leagueName,at,avgFor,avgAgainst);if(s){result={att:s.att,def:s.def};sosN=s.n;}}
  if(v17Config.xg){const x=v17XgSide(team,m.leagueName,at,avgFor,avgAgainst);if(x){result={att:.7*result.att+.3*x.att,def:.7*result.def+.3*x.def};xgN=x.n;}}
  return {...result,sosN,xgN};
}
function v17Injuries(m,home,legacy){
  if(!v17Config.injuries)return {...legacy,mode:'legacy-count'};
  const af=m.af,now=Date.now();if(!af||!af.injuryDataComplete||!V17Core.fresh(af.ts,now,30*60000))return {att:1,defBoost:1,mode:'unavailable'};
  const teamId=home?af.hId:af.aId,inj=home?af.injH:af.injA;
  const starters=(af.lineups||[]).find(x=>String(x.teamId)===String(teamId))?.starterIds||[];
  const r=V17Core.injuryImpact(inj,v17Players.filter(x=>String(x.teamId)===String(teamId)),now,starters);
  return r?{...r,mode:r.total?'weighted-experimental':'no-reported-injuries'}:{att:1,defBoost:1,mode:'missing-player-minutes'};
}
function v17ML(m,scores){
  if(!v17Config.ml||m.kind!=='Campionato'||!FP16_MODEL.leagues.includes(m.leagueName)||m.neutralSite)return null;
  const at=Math.min(Date.now(),m.startTs),h=v16Side(v16TeamRecords(m.homeId,m.leagueName).filter(r=>r[0]+4*3600000<=at),m.startTs,1),a=v16Side(v16TeamRecords(m.awayId,m.leagueName).filter(r=>r[0]+4*3600000<=at),m.startTs,0);if(!h||!a)return null;
  const x=h.concat(a);if(x.length!==FP16_MODEL.features.length||!x.every(Number.isFinite))return null;
  const p=fn=>scores.reduce((s,r)=>s+(fn(r)?r.p:0),0),f=V17Core.FLAGS,targets={home:p(f.home),draw:p(f.draw),away:p(f.away),o25:p(f.o25),btts:p(f.btts)};
  for(const [key,flag] of [['Over 1.5','o15'],['Under 3.5','u35']]){const cfg=FP16_MODEL.markets[key],w=cfg.weights,l=v16ModelProb('lightgbm',cfg.lightgbm,x,m.leagueName),c=v16ModelProb('catboost',cfg.catboost,x,m.leagueName);targets[flag]=w.v15*p(f[flag])+w.lightgbm*l+w.catboost*c;}
  const result=V17Core.project(scores,targets);return {...result,features:x.length};
}
function v17Horizon(lead){return lead>=18*3600000&&lead<=24*3600000?'T24':lead>=30*60000&&lead<=90*60000?'T60':null;}
function v17Capture(m,now=Date.now()){
  if(!v17CanPredict()||m.stateType!=='pre'||m.kind!=='Campionato'||m.lowData||!/^\d{8}$/.test(m.espnDp||m.dp||'')||!COMPS.some(c=>c[0]===m.slug&&c[1]===m.leagueName)||!Number.isFinite(m.startTs)||!m.homeId||!m.awayId||!m.id||!m.prediction?.v17Diagnostics||!st.autoCal||!st.useMarketBlend)return;
  const horizon=v17Horizon(m.startTs-now);if(!horizon)return;
  if(Math.min(m.stats?.sampleH||0,m.stats?.sampleA||0)<8)return;
  const h=v17Recent(m.homeId,m.leagueName,now),a=v17Recent(m.awayId,m.leagueName,now);if(h.length<8||a.length<8||now-h[h.length-1][0]>45*V17_DAY_MS||now-a[a.length-1][0]>45*V17_DAY_MS)return;
  const key=[v17Protocol(),m.id,m.startTs,horizon].join('|');if(v17Rows[key])return;
  const base=v17ReferenceCalc({...m,odds:m.v17LegacyOdds}, {},true),ref=v16Candidate({...m,prediction:base,odds:m.v17LegacyOdds},now),bp=buildPickMap(base),cp=buildPickMap(m.prediction),markets={};
  for(const code of ['Over 1.5','Under 3.5']){const q=cp[code],b=bp[code];if(![q,b].every(v16Prob))return;const mr=m.odds?.refs?.[code],quote=m.odds?.best?.[code];const fair=m.prediction.v17Diagnostics.unblended?.[code],freshQuote=quote&&V17Core.fresh(quote.ts,now,15*60000)?quote:null;markets[code]={baseline:b,v16:ref.markets?.[code]?.candidate??null,candidate:q,unblended:fair,ev:freshQuote&&v17Finite(fair)?fair*freshQuote.odd-1:null,market:mr&&V17Core.fresh(mr.ts,now,15*60000)?mr:null,quote:freshQuote};}
  v17Rows[key]={version:V17_VERSION,protocol:v17Protocol(),horizon,id:String(m.id),startTs:m.startTs,capturedAt:now,league:m.leagueName,slug:m.slug,dp:m.espnDp||m.dp,home:m.home,away:m.away,homeId:String(m.homeId),awayId:String(m.awayId),markets,quality:m.prediction.v17Diagnostics};
  v17Persist();
}
function v17Closing(m,now){
  if(m.stateType!=='pre'||m.startTs-now<0||m.startTs-now>15*60000)return;let dirty=false;
  for(const s of Object.values(v17Rows)){if(s.id!==String(m.id)||s.startTs!==m.startTs)continue;
    for(const code of ['Over 1.5','Under 3.5']){const q=m.odds?.refs?.[code],mkt=s.markets[code];if(q&&q.ts<m.startTs&&q.ts>=m.startTs-15*60000&&V17Core.fresh(q.ts,now,15*60000)&&V17Core.clv(mkt.market,q)!==null&&(!mkt.closing||q.ts>mkt.closing.ts)){mkt.closing=structuredClone(q);dirty=true;}}
  }if(dirty)v17Persist();
}
function v17SetResult(s,h,a,now){
  if(!v17GoodGoal(h)||!v17GoodGoal(a)||now<s.startTs+2*3600000||s.conflict)return false;
  if(s.result){if(s.result.h!==h||s.result.a!==a){s.conflict=true;return true;}return false;}s.result={h,a,source:'ESPN scoreboard',settledAt:now};return true;
}
async function v17Settle(){
  if(v17Busy||!v17Loaded)return;v17Busy=true;const groups=new Map(),now=Date.now();let updated=0,failed=0,checked=0;
  try{
    for(const s of Object.values(v17Rows).sort((a,b)=>(a.lastCheckAt||0)-(b.lastCheckAt||0)||a.startTs-b.startTs)){if(s.conflict||now<s.startTs+2*3600000||(s.result&&now-s.startTs>2*V17_DAY_MS)||now-(s.lastCheckAt||0)<30*60000||!/^\d{8}$/.test(s.dp)||!COMPS.some(c=>c[0]===s.slug&&c[1]===s.league))continue;const k=s.slug+'|'+s.dp;const g=groups.get(k)||[];g.push(s);groups.set(k,g);}
    for(const g of [...groups.values()].slice(0,20)){checked++;let events;try{events=await ESPNProvider.fetchScoreboard(g[0].slug,g[0].dp,null,1);}catch{failed++;continue;}
      for(const s of g){s.lastCheckAt=now;const ev=events.find(e=>String(e.id)===s.id&&Date.parse(e.date)===s.startTs);if(!ev)continue;const st=ev.status?.type||{};if(st.state!=='post'||st.completed!==true||!/^(STATUS_FULL_TIME|STATUS_FINAL)$/.test(String(st.name||''))||EXTRA_RE.test(String(st.shortDetail||''))||Number(ev.status?.period)>2)continue;
        const cc=ev.competitions?.[0]?.competitors||[],h=cc.find(c=>c.homeAway==='home'),a=cc.find(c=>c.homeAway==='away');if(String(h?.team?.id)!==s.homeId||String(a?.team?.id)!==s.awayId||h?.score==null||a?.score==null||String(h.score).trim()===''||String(a.score).trim()==='')continue;if(v17SetResult(s,Number(h.score),Number(a.score),Date.now()))updated++;
      }await sleep(150);
    }
    if(checked)await v17Persist();v17Text('v17Settlement',`Gruppi: ${checked}; esiti aggiunti: ${updated}; errori: ${failed}; massimo 20 gruppi per operazione.`);
  }finally{v17Busy=false;v17Render();}
}
function v17Render(){
  const el=document.getElementById('v17Results');if(!el)return;const rows=Object.values(v17Rows),protocol=v17Protocol();let html='';
  for(const horizon of ['T24','T60']){
    const scope=rows.filter(s=>s.protocol===protocol&&s.horizon===horizon),valid=scope.filter(s=>s.result&&!s.conflict);html+=`<p><strong>${horizon}</strong> · snapshot ${scope.length} · esiti validi ${valid.length}</p>`;
    html+='<div class="overflow-x-auto"><table class="w-full text-left"><thead><tr><th>Mercato</th><th>Modello</th><th>N</th><th>Brier</th><th>Log loss</th><th>Freq.</th><th>CLV*</th></tr></thead><tbody>';
    for(const market of ['Over 1.5','Under 3.5']){
      const clvs=scope.map(s=>V17Core.clv(s.markets[market].market,s.markets[market].closing)).filter(x=>x!==null);
      const clvText=clvs.length?((clvs.reduce((a,b)=>a+b,0)/clvs.length)*100).toFixed(2)+'% ('+clvs.length+')':'—';
      const rowsWithBoth=valid.filter(s=>v16Prob(s.markets[market].baseline)&&v16Prob(s.markets[market].candidate));
      const triple=rowsWithBoth.filter(s=>v16Prob(s.markets[market].v16));
      const report=(data,model,label)=>{const q=V17Core.scoreMetric(data,market,model);html+=`<tr><td>${market}</td><td>${label}</td><td>${q?.n||0}</td><td>${q?q.brier.toFixed(5):'—'}</td><td>${q?q.logloss.toFixed(5):'—'}</td><td>${q?(q.observed*100).toFixed(1)+'%':'—'}</td><td>${clvText}</td></tr>`;};
      report(rowsWithBoth,'baseline','V15 rif.');report(rowsWithBoth,'candidate','V17 lab');
      if(triple.length){report(triple,'baseline','V15 (campione comune)');report(triple,'v16','V16 (campione comune)');report(triple,'candidate','V17 (campione comune)');}
    }
    html+='</tbody></table></div>';
  }
  const paired=new Map();for(const s of rows.filter(x=>x.protocol===protocol&&x.result&&!x.conflict)){const key=s.id+'|'+s.startTs,entry=paired.get(key)||{};entry[s.horizon]=s;paired.set(key,entry);}
  const common=[...paired.values()].filter(x=>x.T24&&x.T60&&x.T24.result.h===x.T60.result.h&&x.T24.result.a===x.T60.result.a);
  html+=`<p><strong>T24 vs T60 · ${common.length} incontri comuni conclusi</strong></p>`;
  if(common.length){html+='<table class="w-full text-left"><thead><tr><th>Mercato</th><th>Brier T24</th><th>Brier T60</th><th>Log loss T24</th><th>Log loss T60</th></tr></thead><tbody>';for(const code of ['Over 1.5','Under 3.5']){const early=V17Core.scoreMetric(common.map(x=>x.T24),code,'candidate'),late=V17Core.scoreMetric(common.map(x=>x.T60),code,'candidate');if(early&&late)html+=`<tr><td>${code}</td><td>${early.brier.toFixed(5)}</td><td>${late.brier.toFixed(5)}</td><td>${early.logloss.toFixed(5)}</td><td>${late.logloss.toFixed(5)}</td></tr>`;}html+='</tbody></table>';}else html+='<p>Nessun confronto temporale ancora disponibile.</p>';
  el.innerHTML=html+'<p class="text-slate-400">* Variazione della probabilità di mercato senza margine, stessa fonte/linea. Non è rendimento. Le righe campione comune confrontano tutti e tre i modelli sugli stessi incontri.</p>';
  v17Text('v17Coverage',`Tutti i protocolli: ${rows.length} snapshot. xG storici: ${Object.keys(v17Xg).length} fixture. Profili giocatori: ${v17Players.length}.`);
  const sel=document.getElementById('v17XgMatch');if(sel){const old=sel.value;sel.replaceChildren();for(const l of (typeof LEAGUES==='undefined'?[]:LEAGUES))for(const m of l.matches)if(m.stateType==='pre'&&V17_AF_LEAGUES[m.slug]){const opt=document.createElement('option');opt.value=String(m.id);opt.textContent=m.home+' – '+m.away;sel.append(opt);}if([...sel.options].some(o=>o.value===old))sel.value=old;}
}
function v17Export(){const blob=new Blob([JSON.stringify({version:V17_VERSION,exportedAt:new Date().toISOString(),snapshots:Object.values(v17Rows),xg:Object.values(v17Xg),players:v17Players},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='footpredict-v17-lab-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
// Limited on-demand historical xG collector. No live/future xG is used in forecasting.
async function v17CollectXg(){
  if(v17Busy||!v17CanPredict())return;const key=AFProvider.getKey();if(!key){v17Text('v17DataStatus','Imposta la chiave API-Football nella versione di prova.');return;}
  const match=LEAGUES.flatMap(l=>l.matches).find(m=>String(m.id)===document.getElementById('v17XgMatch').value);if(!match||!V17_AF_LEAGUES[match.slug])return;
  v17Busy=true;const at=Date.now(),work=new Map(),dates=new Map();let calls=0,added=0,skipped=0;
  const request=async path=>{const quota=AFProvider.getQuota();if(calls>=20||(quota?.remaining!=null&&Number(quota.remaining)<=1))throw new Error('Budget API raggiunto');calls++;return AFProvider.apiGet(path,key);};
  try{
    for(const team of [match.homeId,match.awayId])for(const r of v17Recent(team,match.leagueName,at,8)){
      const hid=String(r[3]===1?team:r[2]),aid=String(r[3]===1?r[2]:team);if(v17Xg[r[1]]||work.has(r[1]))continue;const hn=getTeamHist()[hid]?.n,an=getTeamHist()[aid]?.n;if(!hn||!an)continue;work.set(r[1],{eventId:r[1],startTs:r[0],homeId:hid,awayId:aid,home:hn,away:an,homeGoals:r[3]===1?r[4]:r[5],awayGoals:r[3]===1?r[5]:r[4],league:match.leagueName});
    }
    for(const r of [...work.values()].sort((a,b)=>b.startTs-a.startTs)){
      if(calls>=19)break;const date=new Date(r.startTs).toISOString().slice(0,10);try{
        if(!dates.has(date))dates.set(date,await request('fixtures?date='+date+'&timezone=UTC'));
        const candidates=dates.get(date).filter(f=>f.fixture?.status?.short==='FT'&&f.league?.id===V17_AF_LEAGUES[match.slug]&&f.goals?.home===r.homeGoals&&f.goals?.away===r.awayGoals&&Math.abs(Number(f.fixture?.timestamp)*1000-r.startTs)<=15*60000&&teamSimScore(r.home,f.teams?.home?.name)>=.85&&teamSimScore(r.away,f.teams?.away?.name)>=.85);
        if(candidates.length!==1){skipped++;continue;}const f=candidates[0],fid=f.fixture.id,stat=await request('fixtures/statistics?fixture='+fid);
        const read=id=>{const s=stat.find(x=>x.team?.id===id)?.statistics?.find(x=>String(x.type).toLowerCase().replace(/\s+/g,'_')==='expected_goals');if(s?.value==null||String(s.value).trim()==='')return null;const n=Number(s.value);return Number.isFinite(n)&&n>=0&&n<=12?n:null;};
        const h=read(f.teams.home.id),a=read(f.teams.away.id);if(h===null||a===null){skipped++;continue;}
        v17Xg[r.eventId]={...r,xgH:h,xgA:a,afId:fid,observedAt:Date.now(),source:'API-Football'};await idbSet(V17_XG_STORE,v17Xg);added++;
        v17Text('v17DataStatus',`xG aggiunti: ${added}; saltati: ${skipped}; chiamate: ${calls}/20.`);await sleep(250);
      }catch(e){skipped++;v17Text('v17DataStatus','Acquisizione interrotta: '+String(e.message||e));break;}
    }
    recalcAllPredictions();renderSchedule();v17Text('v17DataStatus',`xG aggiunti: ${added}; saltati: ${skipped}; chiamate: ${calls}/20. Verifica la copertura; dati mancanti non stimati.`);
  }finally{v17Busy=false;v17Render();}
}
async function v17CollectPlayers(){
  if(v17Busy||!v17CanPredict())return;const key=AFProvider.getKey(),match=LEAGUES.flatMap(l=>l.matches).find(m=>String(m.id)===document.getElementById('v17XgMatch').value),af=match?.af;
  if(!key||!af||!af.injuryDataComplete||!Number.isInteger(af.leagueId)||!Number.isInteger(af.season)||!V17Core.fresh(af.ts,Date.now(),30*60000)){v17Text('v17DataStatus','Carica prima le assenze API-Football per la partita selezionata. Servono stagione, lega e ID giocatori.');return;}
  if(match.startTs<=Date.now())return;v17Busy=true;let calls=0,added=0,missing=0,stopped='';const now=Date.now();
  const request=async path=>{const q=AFProvider.getQuota();if(calls>=20||(q?.remaining!=null&&Number(q.remaining)<=1))throw new Error('Budget API raggiunto');calls++;return AFProvider.apiGet(path,key);};
  try{
    for(const [team,inj] of [[af.hId,af.injH],[af.aId,af.injA]]){
      const ids=[...new Set((inj||[]).map(x=>x.playerId).filter(x=>Number.isInteger(x)&&x>0))];if(!ids.length)continue;
      const todo=ids.filter(id=>!v17Players.some(p=>String(p.teamId)===String(team)&&String(p.playerId)===String(id)&&V17Core.fresh(p.asOf,now,7*V17_DAY_MS)));if(!todo.length)continue;
      const raw=await request(`teams/statistics?league=${af.leagueId}&season=${af.season}&team=${team}`),t=Array.isArray(raw)?raw[0]:raw,played=t?.fixtures?.played?.total;
      if(!Number.isInteger(played)||played<1){missing+=todo.length;continue;}
      for(const id of todo){
        const data=await request(`players?id=${id}&season=${af.season}&league=${af.leagueId}&team=${team}`),r=Array.isArray(data)?data.find(x=>x.player?.id===id):null;
        const stats=(r?.statistics||[]).filter(x=>x.team?.id===team&&x.league?.id===af.leagueId&&x.league?.season===af.season);
        if(stats.length!==1){missing++;continue;}const g=stats[0].games||{},mins=g.minutes,role=({Goalkeeper:'G',Defender:'D',Midfielder:'M',Attacker:'F'})[g.position];
        if(!Number.isFinite(mins)||mins<0||!role||mins>played*90*1.1){missing++;continue;}
        const profile={playerId:id,teamId:team,role,minutesShare:Math.min(1,mins/(played*90)),asOf:Date.now(),season:af.season,leagueId:af.leagueId,source:'API-Football'};
        v17Players=v17Players.filter(p=>String(p.teamId)!==String(team)||String(p.playerId)!==String(id));v17Players.push(profile);await idbSet(V17_PLAYERS_STORE,v17Players);added++;await sleep(250);
      }
    }
  }catch(e){stopped=String(e.message||e);}
  finally{v17Busy=false;v17Text('v17DataStatus',`Profili aggiunti: ${added}; mancanti: ${missing}; chiamate: ${calls}/20. ${stopped||''} Nessun profilo inventato.`);recalcAllPredictions();renderSchedule();v17Render();}
}
async function v17ImportPlayers(file){
  if(!file)return;try{const input=JSON.parse(await file.text()),now=Date.now();if(!Array.isArray(input))throw new Error('Atteso array JSON');
    const valid=input.filter(x=>x&&x.playerId!=null&&x.teamId!=null&&['G','D','M','F'].includes(x.role)&&v17Finite(x.minutesShare)&&x.minutesShare>=0&&x.minutesShare<=1&&V17Core.fresh(x.asOf,now,30*V17_DAY_MS));if(valid.length!==input.length||!valid.length)throw new Error('Record non validi o non recenti');
    v17Players=valid;await idbSet(V17_PLAYERS_STORE,valid);v17Text('v17DataStatus',`${valid.length} profili importati. Provenienza dichiarata dall’utente, non verificata dal programma.`);recalcAllPredictions();renderSchedule();v17Render();
  }catch(e){v17Text('v17DataStatus','Importazione non riuscita: '+String(e.message||e));}
}
function v17InitUI(){
  try{const saved=JSON.parse(localStorage.getItem('fp17_lab_settings_v1')||'{}');for(const k of Object.keys(v17Config))if(typeof saved[k]==='boolean')v17Config[k]=saved[k];}catch{}
  document.getElementById('v17CopyBtn').onclick=v17CopyHistory;document.getElementById('v17SettleBtn').onclick=v17Settle;document.getElementById('v17ExportBtn').onclick=v17Export;document.getElementById('v17XgBtn').onclick=v17CollectXg;document.getElementById('v17PlayersBtn').onclick=v17CollectPlayers;document.getElementById('v17PlayerInput').onchange=e=>v17ImportPlayers(e.target.files?.[0]);
  for(const k of Object.keys(v17Config)){const el=document.getElementById('v17-'+k);el.checked=v17Config[k];el.onchange=()=>{v17Config[k]=el.checked;try{localStorage.setItem('fp17_lab_settings_v1',JSON.stringify(v17Config));}catch{}if(v17CanPredict()){recalcAllPredictions();renderSchedule();}v17Render();};}
}

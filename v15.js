/* V15: bounded joint calibration, independent prospective audit. */
function v15Project(scores, targets) {
  const backup = scores.map(s=>s.p);
  const valid = targets.filter(([,t])=>Number.isFinite(t)&&t>0&&t<1);
  if (!valid.length) return false;
  const groups = valid.map(([fn,t])=>({t, flags:scores.map(fn)}));
  for(let n=0;n<100;n++) {
    for(const {t,flags} of groups) {
      const cur=scores.reduce((a,s,i)=>a+(flags[i]?s.p:0),0);
      if (!(cur>1e-12&&cur<1-1e-12)) {scores.forEach((s,i)=>s.p=backup[i]);return false;}
      scores.forEach((s,i)=>s.p*=flags[i]?t/cur:(1-t)/(1-cur));
    }
    const err=Math.max(...groups.map(({t,flags})=>Math.abs(t-scores.reduce((a,s,i)=>a+(flags[i]?s.p:0),0))));
    if(err<0.0001 && scores.every(s=>Number.isFinite(s.p)&&s.p>=0)) return true;
  }
  scores.forEach((s,i)=>s.p=backup[i]); return false;
}
function v15Wilson(k,n) {
  if(!n) return null; const z=1.96,p=k/n;
  return (p+z*z/(2*n)-z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n)))/(1+z*z/n);
}
const V15_MARKETS=['Over 1.5','Under 3.5'];
function v15Assess(m) {
  const p=m.prediction, map=buildPickMap(p), now=Date.now();
  const reasons=[];
  if(m.lowData||Math.min(Number(m.stats?.sampleH)||0,Number(m.stats?.sampleA)||0)<15) reasons.push('Storico ridotto');
  if(p.confidence<75) reasons.push('Qualità dati bassa');
  if(!p.v14Applied) reasons.push('Calibrazione non applicata');
  if(!Number.isFinite(p.marketDiv)||p.marketDiv>=.10) reasons.push('Divergenza mercato');
  if(!m.odds||!Number.isFinite(m.odds.fetchedAt)||now-m.odds.fetchedAt>15*60000||now<m.odds.fetchedAt) reasons.push('Quote assenti o non recenti');
  if(!m.af?.hasLineups||!Number.isFinite(m.af.ts)||now-m.af.ts>30*60000||now<m.af.ts) reasons.push('Formazioni non verificate di recente');
  const markets=V15_MARKETS.map(code=>({code,prob:map[code],odd:m.odds?.best?.[code]?.odd??null}));
  p.audit={version:15,label:reasons.length?'Dati da verificare':'Dati completi · in osservazione',reasons,markets};
  // TOP is not a validated recommendation. Prospective validation is still required.
  p.eligible=false;
}
function v15Render() {
  const el=document.getElementById('v15Panel');if(!el)return;
  const rows=V15_MARKETS.map(code=>{
    let n=0,k=0,b=0,expected=0;
    for(const s of Object.values(predictionSnapshots)) {
      const last=s.latest; if(!s.result||!last||last.capturedAt>=s.startTs||last.prediction?.modelVersion!=='15.0')continue;
      const q=buildPickMap(last.prediction)[code];if(!Number.isFinite(q))continue;
      const y=Number(isHit(code,s.result.h,s.result.a)); n++;k+=y;b+=(q-y)**2;expected+=q;
    }
    return `<tr><td>${code}</td><td>${n}</td><td>${n?(100*k/n).toFixed(1)+'%':'—'}</td><td>${n?(100*v15Wilson(k,n)).toFixed(1)+'%':'—'}</td><td>${n?(100*expected/n).toFixed(1)+'%':'—'}</td><td>${n?(b/n).toFixed(4):'—'}</td></tr>`;
  }).join('');
  el.innerHTML=`<strong>V15 · Validazione prospettica (ultimi 180 giorni)</strong><div>Ultima previsione registrata prima del calcio d’inizio. Nessun TOP automatico: il modello aggiornato non è ancora validato.</div><div class="overflow-x-auto"><table class="w-full text-left"><thead><tr><th>Mercato</th><th>N</th><th>Esiti</th><th>Wilson inf.</th><th>Previsti</th><th>Brier</th></tr></thead><tbody>${rows}</tbody></table></div><div>Wilson descrive l’incertezza campionaria aggregata, non la probabilità della singola partita. Le metriche V14 sottostanti sono storiche e non misurano V15.</div>`;
}

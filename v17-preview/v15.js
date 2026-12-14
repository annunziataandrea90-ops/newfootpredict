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
  p.audit={version:17,label:reasons.length?'Dati da verificare':'Dati completi · in osservazione',reasons,markets};
  // TOP is not a validated recommendation. Prospective validation is still required.
  p.eligible=false;
}
function v15Render(){const el=document.getElementById('v15Panel');if(el)el.textContent='V17 laboratorio: i nuovi snapshot sono separati. Apri Validazione / Laboratorio V17 per Brier e Log Loss; nessun TOP automatico.';}

/* FootPredict V17 lab: deterministic, separately testable numerical primitives. */
const V17Core = (() => {
  'use strict';
  const clip=(x,l,h)=>Math.max(l,Math.min(h,x));
  const prob=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=1;
  const number=x=>typeof x==='number'&&Number.isFinite(x);
  const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
  const EPS=1e-6;
  function deVig(odds,method='power'){
    if(!Array.isArray(odds)||odds.length<2||!odds.every(o=>number(o)&&o>1))return null;
    const q=odds.map(o=>1/o),sum=q.reduce((a,b)=>a+b,0);
    if(method==='proportional')return {p:q.map(v=>v/sum),margin:sum-1,k:1};
    let lo=0,hi=1;
    while(q.reduce((s,v)=>s+v**hi,0)>1&&hi<1024)hi*=2;
    for(let i=0;i<80;i++){const m=(lo+hi)/2;if(q.reduce((s,v)=>s+v**m,0)>1)lo=m;else hi=m;}
    const k=(lo+hi)/2,p=q.map(v=>v**k),z=p.reduce((a,b)=>a+b,0);
    if(!number(z)||z<=0)return null;
    return {p:p.map(v=>v/z),margin:sum-1,k};
  }
  function rhoBound(rho,h,a){return clip(rho,-0.999/Math.max(h,a),Math.min(0.999,0.999/(h*a)));}
  const FLAGS={home:s=>s.i>s.j,draw:s=>s.i===s.j,away:s=>s.i<s.j,o15:s=>s.i+s.j>=2,o25:s=>s.i+s.j>=3,u35:s=>s.i+s.j<=3,btts:s=>s.i>0&&s.j>0};
  function reconcile(t){
    const out={},adjusted=[];
    for(const k of Object.keys(FLAGS))if(prob(t[k]))out[k]=clip(t[k],EPS,1-EPS);
    if(['home','draw','away'].every(k=>k in out)){
      const z=out.home+out.draw+out.away;for(const k of ['home','draw','away'])out[k]/=z;
    }else for(const k of ['home','draw','away'])delete out[k];
    if('o15' in out&&'u35' in out&&out.o15+out.u35<1+EPS){
      const deficit=(1+EPS-out.o15-out.u35)/2;
      out.o15=clip(out.o15+deficit,EPS,1-EPS);out.u35=clip(1+EPS-out.o15,EPS,1-EPS);
    }
    if('o25' in out){const lo='u35' in out?1-out.u35:EPS,hi='o15' in out?out.o15:1-EPS;out.o25=clip(out.o25,lo,hi);}
    if('btts' in out&&'o15' in out)out.btts=Math.min(out.btts,out.o15);
    for(const [k,v] of Object.entries(out))if(Math.abs(v-t[k])>1e-9)adjusted.push({key:k,from:t[k],to:v});
    return {out,adjusted};
  }
  // Work on at most 2^7 event masks rather than 625 score cells. Preserve a feasible
  // distribution; reject a lower-priority block as a whole instead of rolling back all.
  function project(scores,requested,{tolerance=1e-5,iterations=600}={}){
    if(!Array.isArray(scores)||!scores.length||!scores.every(s=>number(s.p)&&s.p>=0))return {ok:false,reason:'invalid_distribution',accepted:[],rejected:[],adjusted:[]};
    const z=scores.reduce((a,s)=>a+s.p,0);if(!(z>0))return {ok:false,reason:'zero_mass',accepted:[],rejected:[],adjusted:[]};
    const {out,adjusted}=reconcile(requested),keys=Object.keys(out),groups=new Map();
    for(const s of scores){const mask=keys.reduce((b,k,i)=>b|(FLAGS[k](s)?1<<i:0),0);let g=groups.get(mask);if(!g){g={mask,base:0,rows:[]};groups.set(mask,g);}g.base+=s.p/z;g.rows.push(s);}
    const g=[...groups.values()],base=g.map(v=>v.base);let mass=base.slice(),accepted=[],rejected=[];
    const error=(m,ks)=>Math.max(0,...ks.map(k=>Math.abs(out[k]-m.reduce((v,p,i)=>v+((g[i].mask&(1<<keys.indexOf(k)))?p:0),0))));
    function solve(start,ks){const m=start.slice();for(let j=0;j<iterations;j++){
      for(const k of ks){const bit=1<<keys.indexOf(k),cur=m.reduce((v,p,i)=>v+((g[i].mask&bit)?p:0),0),t=out[k];if(!(cur>1e-14&&cur<1-1e-14))return null;for(let i=0;i<m.length;i++)m[i]*=(g[i].mask&bit)?t/cur:(1-t)/(1-cur);}
      if(error(m,ks)<=tolerance&&m.every(p=>number(p)&&p>=0))return m;
    }return null;}
    // Priorities: both main goal markets, 1X2, then ancillary totals and BTTS.
    for(const block of [['o15','u35'],['home','draw','away'],['o25'],['btts']]){
      const next=block.filter(k=>k in out);if(!next.length)continue;
      const result=solve(mass,accepted.concat(next));if(result){mass=result;accepted.push(...next);}else rejected.push(...next);
    }
    if(!accepted.length)return {ok:false,reason:'no_feasible_target',accepted,rejected,adjusted};
    const norm=mass.reduce((a,b)=>a+b,0);if(!(norm>0))return {ok:false,reason:'zero_mass',accepted:[],rejected:keys,adjusted};
    g.forEach((v,i)=>{for(const s of v.rows)s.p=v.base>0?(s.p/z)/v.base*mass[i]/norm:0;});
    return {ok:true,accepted,rejected,adjusted,maxError:error(mass.map(p=>p/norm),accepted),targets:out};
  }
  const fresh=(ts,now,limit)=>number(ts)&&ts<=now&&now-ts<=limit;
  // Same bookmaker, same market and same line; exchange commission/liquidity unavailable.
  function quoteData(ev,similarity,now=Date.now(),ttl=15*60000){
    const buckets=new Map(),best={},seen=new Set();
    for(const bk of ev.bookmakers||[]){
      if(!bk.key||seen.has(bk.key))continue;seen.add(bk.key);
      for(const mk of bk.markets||[]){
        const ts=Date.parse(mk.last_update||bk.last_update||'');if(!fresh(ts,now,ttl))continue;
        let groups=[];
        if(mk.key==='h2h'){
          const slots=[[],[],[]];for(const o of mk.outcomes||[]){if(o.name==='Draw')slots[1].push(o.price);else{const h=similarity(o.name,ev.home_team),a=similarity(o.name,ev.away_team);if(h>=.75&&h-a>=.15)slots[0].push(o.price);else if(a>=.75&&a-h>=.15)slots[2].push(o.price);}}
          if(slots.every(s=>s.length===1))groups.push(['h2h',['1','X','2'],slots.map(s=>s[0])]);
        }else if(mk.key==='totals'||mk.key==='alternate_totals'){
          for(const line of [1.5,2.5,3.5]){const os=(mk.outcomes||[]).filter(o=>Number(o.point)===line&&o.name==='Over'),us=(mk.outcomes||[]).filter(o=>Number(o.point)===line&&o.name==='Under');if(os.length===1&&us.length===1)groups.push([`totals:${line}`,[`Over ${line}`,`Under ${line}`],[os[0].price,us[0].price]]);}
        }
        for(const [market,codes,odds] of groups){
          const d=deVig(odds);if(!d||d.margin<-.015||d.margin>.25)continue;
          // Do not consider exchange prices executable or sharp without commission/liquidity.
          if(/betfair|exchange/i.test(bk.key))continue;
          const row={key:bk.key,book:bk.title||bk.key,ts,codes,odds,p:d.p,proportional:deVig(odds,'proportional').p,margin:d.margin};
          const rows=buckets.get(market)||[];if(rows.some(r=>r.key===row.key))continue;rows.push(row);buckets.set(market,rows);
          codes.forEach((code,i)=>{if(!best[code]||odds[i]>best[code].odd)best[code]={odd:odds[i],book:row.book,bookKey:row.key,ts,market};});
        }
      }
    }
    const refs={};for(const [market,rows] of buckets){
      const sharp=rows.find(r=>r.key==='pinnacle'),pool=sharp?[sharp]:rows;
      const type=sharp?'PINNACLE_REFERENCE':pool.length>1?'MARKET_CONSENSUS':'SINGLE_SOURCE';
      pool[0].codes.forEach((code,i)=>refs[code]={p:mean(pool.map(r=>r.p[i])),proportional:mean(pool.map(r=>r.proportional[i])),type,market,bookKeys:pool.map(r=>r.key).sort(),ts:Math.min(...pool.map(r=>r.ts)),count:rows.length});
    }
    return {best,refs,booksCount:new Set([...buckets.values()].flat().map(x=>x.key)).size};
  }
  function scoreMetric(rows,market,model){
    let b=0,ll=0,sum=0,ySum=0,n=0;
    for(const s of rows){const p=s.markets?.[market]?.[model];if(!prob(p)||!s.result||s.conflict)continue;const goals=s.result.h+s.result.a,y=+(market==='Over 1.5'?goals>=2:goals<=3);const q=clip(p,EPS,1-EPS);n++;b+=(p-y)**2;ll-=y*Math.log(q)+(1-y)*Math.log(1-q);sum+=p;ySum+=y;}
    return n?{n,brier:b/n,logloss:ll/n,mean:sum/n,observed:ySum/n}:null;
  }
  function clv(open,close){
    if(!open||!close||open.market!==close.market||open.type!==close.type||!Array.isArray(open.bookKeys)||!Array.isArray(close.bookKeys)||open.bookKeys.join('|')!==close.bookKeys.join('|')||!prob(open.p)||!prob(close.p)||open.p<=0||!number(open.ts)||!number(close.ts)||open.ts>=close.ts)return null;
    return close.p/open.p-1;
  }
  // Historical opponent adjustment: inputs must be calculated as of each old fixture.
  function opponentForm(rows,avgFor,avgAgainst){
    if(!Array.isArray(rows)||rows.length<4||!(avgFor>0&&avgAgainst>0))return null;
    const usable=rows.filter(r=>[r.gf,r.ga,r.oppAttack,r.oppDefence].every(number)&&r.gf>=0&&r.ga>=0&&r.oppAttack>0&&r.oppDefence>0);
    if(usable.length<4||usable.length/rows.length<.6)return null;
    let w=0,gf=0,ga=0;usable.forEach((r,i)=>{const a=.82**(usable.length-1-i);w+=a;gf+=a*r.gf/clip(r.oppDefence,.6,1.6);ga+=a*r.ga/clip(r.oppAttack,.6,1.6);});
    const n=usable.length;return {att:clip((gf/w*n+avgFor*5)/((n+5)*avgFor),.82,1.22),def:clip((ga/w*n+avgAgainst*5)/((n+5)*avgAgainst),.82,1.22),n};
  }
  // Conservative, experimental xG ratios; no substitution of realized xG for a future fixture.
  function xgForm(rows,avgFor,avgAgainst){
    const a=rows.filter(r=>number(r.xgf)&&r.xgf>=0&&r.xgf<=12&&number(r.xga)&&r.xga>=0&&r.xga<=12);
    if(a.length<5||a.length/rows.length<.7||!(avgFor>0&&avgAgainst>0))return null;
    let w=0,h=0,g=0;a.forEach((r,i)=>{const v=.85**(a.length-1-i);w+=v;h+=r.xgf*v;g+=r.xga*v;});
    const n=a.length;return {att:clip((h/w*n+avgFor*8)/((n+8)*avgFor),.82,1.22),def:clip((g/w*n+avgAgainst*8)/((n+8)*avgAgainst),.82,1.22),n};
  }
  // Input player minutes/role must be timestamped and independently matched by IDs.
  // Coefficients are hypotheses, not estimated effects; neutral fallback on incomplete data.
  function injuryImpact(injuries,profiles,now,starterIds=[]){
    if(!Array.isArray(injuries)||!Array.isArray(profiles))return null;
    let attack=0,defence=0,matched=0,missingIds=0,required=0;const seen=new Set(),starters=new Set(starterIds.map(String));
    for(const i of injuries){const id=String(i.playerId||'');if(!id){missingIds++;continue;}if(seen.has(id))continue;seen.add(id);if(starters.has(id))continue;required++;
      const p=profiles.find(r=>String(r.playerId)===id&&fresh(r.asOf,now,30*86400000)&&number(r.minutesShare)&&r.minutesShare>=0&&r.minutesShare<=1&&['G','D','M','F'].includes(r.role));if(!p)continue;
      const risk=/questionable|doubt/i.test(i.type||'')?.35:1;const role={G:[0,.035],D:[.005,.03],M:[.025,.018],F:[.045,.005]}[p.role];
      attack+=p.minutesShare*risk*role[0];defence+=p.minutesShare*risk*role[1];matched++;
    }
    if(required+missingIds===0)return {att:1,defBoost:1,matched:0,total:0};
    if(matched<1||matched/(required+missingIds)<.8)return null;
    return {att:clip(1-attack,.86,1),defBoost:clip(1+defence,1,1.12),matched,total:required+missingIds};
  }
  return {deVig,rhoBound,reconcile,project,quoteData,scoreMetric,clv,opponentForm,xgForm,injuryImpact,fresh,FLAGS};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=V17Core;

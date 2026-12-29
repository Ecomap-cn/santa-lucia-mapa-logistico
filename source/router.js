/* Directed multigraph. A: distance-constrained pavement-weighted optimum.
   B/C: loopless alternatives from Yen's distance-ordered enumeration. */
const ROUTE_POLICY=Object.freeze({
  asphaltWeight:1, nonAsphaltWeight:2,
  recommendedMaxRatio:1.10, recommendedMaxExtraKm:8,
  alternativeMaxRatio:1.30, distinct:.05, alternativeLimit:80
});
function makeRouter(data, policy=ROUTE_POLICY) {
  const adj=new Map(data.nodes.map(n=>[n.id,[]]));
  const rev=new Map(data.nodes.map(n=>[n.id,[]]));
  const byId=new Map(data.edges.map(e=>[e.id,e]));
  function add(e,from,to,sign){
    const asphalt=e.pav.trim().toUpperCase()==='ASFALTO';
    const arc={id:e.id,from,to,km:e.km,key:e.id+':'+sign,asphalt,
      weight:e.km*(asphalt?policy.asphaltWeight:policy.nonAsphaltWeight)};
    adj.get(from).push(arc);rev.get(to).push(arc);
  }
  for(const e of data.edges){
    if(e.dir!==-1)add(e,e.a,e.b,'+');
    if(e.dir!==1)add(e,e.b,e.a,'-');
  }
  const EPS=1e-8;
  function toRoute(src,arcs){
    const km=arcs.reduce((s,a)=>s+a.km,0);
    const asphaltKm=arcs.reduce((s,a)=>s+(a.asphalt?a.km:0),0);
    return {arcs,nodes:[src,...arcs.map(a=>a.to)],km,asphaltKm,
      asphaltPct:km?100*asphaltKm/km:0,score:arcs.reduce((s,a)=>s+a.weight,0)};
  }
  function shortest(src,dst,blockedNodes=new Set(),blockedArcs=new Set()){
    if(!adj.has(src)||!adj.has(dst)||blockedNodes.has(src)||blockedNodes.has(dst))return null;
    const distances=new Map([[src,0]]),prev=new Map(),done=new Set();
    while(true){
      let u=null,best=Infinity;
      for(const [n,d] of distances)if(!done.has(n)&&d<best){u=n;best=d}
      if(u===null)return null;
      if(u===dst){
        const arcs=[];let v=dst;
        while(v!==src){const a=prev.get(v);if(!a)return null;arcs.unshift(a);v=a.from}
        return toRoute(src,arcs)
      }
      done.add(u);
      for(const a of adj.get(u)||[]){
        if(done.has(a.to)||blockedNodes.has(a.to)||blockedArcs.has(a.key))continue;
        const d=best+a.km;
        if(d<(distances.get(a.to)??Infinity)){distances.set(a.to,d);prev.set(a.to,a)}
      }
    }
  }
  function reverseDistances(dst,field){
    const d=new Map([[dst,0]]),done=new Set();
    while(true){
      let u=null,best=Infinity;
      for(const [n,v] of d)if(!done.has(n)&&v<best){u=n;best=v}
      if(u===null)return d;
      done.add(u);
      for(const a of rev.get(u)||[]){
        const x=best+a[field];if(x<(d.get(a.from)??Infinity))d.set(a.from,x)
      }
    }
  }
  const sig=p=>p.arcs.map(a=>a.key).join('|');
  function compare(a,b){return Math.abs(a.score-b.score)>EPS?a.score-b.score:a.km-b.km;}
  function bestRoute(src,dst,first){
    // Bound distance by BOTH ceilings. Reverse shortest distances give admissible
    // lower bounds; pruning cannot exclude an eligible route with a better score.
    const maxKm=Math.min(first.km*policy.recommendedMaxRatio,first.km+policy.recommendedMaxExtraKm);
    const dk=reverseDistances(dst,'km'),dw=reverseDistances(dst,'weight');
    let best=first;
    const visited=new Set([src]),arcs=[];
    function walk(u,km,score){
      const minKm=km+(dk.get(u)??Infinity),minScore=score+(dw.get(u)??Infinity);
      if(minKm>maxKm+EPS||minScore>best.score+EPS)return;
      if(Math.abs(minScore-best.score)<=EPS&&minKm>=best.km-EPS)return;
      if(u===dst){
        const p=toRoute(src,arcs.slice());
        if(compare(p,best)<-EPS)best=p;
        return;
      }
      const options=(adj.get(u)||[]).filter(a=>!visited.has(a.to)).sort((a,b)=>
        a.weight+(dw.get(a.to)??Infinity)-b.weight-(dw.get(b.to)??Infinity));
      for(const a of options){
        visited.add(a.to);arcs.push(a);walk(a.to,km+a.km,score+a.weight);arcs.pop();visited.delete(a.to);
      }
    }
    walk(src,0,0);return best;
  }
  function enumerate(src,dst,first){
    const accepted=[first],pending=new Map(),seen=new Set([sig(first)]),maxKm=first.km*policy.alternativeMaxRatio;
    for(let k=1;k<policy.alternativeLimit;k++){
      const last=accepted.at(-1);
      for(let i=0;i<last.arcs.length;i++){
        const root=last.arcs.slice(0,i),rootNodes=last.nodes.slice(0,i+1),spur=rootNodes.at(-1),ban=new Set();
        for(const p of accepted)if(p.arcs.length>i&&root.every((a,j)=>a.key===p.arcs[j].key))ban.add(p.arcs[i].key);
        const candidate=shortest(spur,dst,new Set(rootNodes.slice(0,-1)),ban);
        if(!candidate)continue;
        const p=toRoute(src,[...root,...candidate.arcs]),key=sig(p);
        if(p.km<=maxKm+EPS&&!seen.has(key))pending.set(key,p);
      }
      if(!pending.size)break;
      const [key,p]=[...pending].sort((a,b)=>a[1].km-b[1].km)[0];pending.delete(key);seen.add(key);accepted.push(p);
    }
    return accepted;
  }
  function kRoutes(src,dst){
    if(src===dst)return [];
    const first=shortest(src,dst);if(!first)return [];
    const recommended=bestRoute(src,dst,first);
    const result=[recommended],same=sig(first)===sig(recommended);
    // Always preserve the reference shortest path when not the recommended one.
    if(!same)result.push(first);
    const candidates=enumerate(src,dst,first).sort(compare);
    function different(p,q){
      const ids=new Set(q.arcs.map(a=>a.id));
      const common=p.arcs.reduce((s,a)=>s+(ids.has(a.id)?a.km:0),0);
      return 1-common/Math.min(p.km,q.km)>=policy.distinct-EPS;
    }
    for(const p of candidates){
      if(result.length>=3)break;
      if(result.some(q=>sig(q)===sig(p)))continue;
      if(result.every(q=>different(p,q)))result.push(p);
    }
    return result.map((p,i)=>({...p,recommended:i===0,isShortest:Math.abs(p.km-first.km)<=EPS,referenceKm:first.km}));
  }
  function profile(route){
    const pav={},restrictions=[];
    for(const a of route.arcs){
      const e=byId.get(a.id);pav[e.pav]=(pav[e.pav]||0)+a.km;
      if(e.dir)restrictions.push(e.source);
    }
    return {pav,restrictions:[...new Set(restrictions)]};
  }
  return {shortest,kRoutes,profile,byId,policy};
}
if(typeof module!=='undefined')module.exports={makeRouter,ROUTE_POLICY};

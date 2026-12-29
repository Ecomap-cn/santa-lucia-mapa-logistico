/* Profile stations are assembled in actual travel direction; the DEM is
   informational only. Smoothing is a distance-weighted continuous mean. */
function elevationProfile(route,byId,meta){
 if(!meta||!route?.arcs?.length)return null;
 const p=[];let offset=0;
 for(const a of route.arcs){
  const e=byId.get(a.id),values=e.elevation;if(!values?.length)return null;
  const forward=a.from===e.a,seq=forward?values:[...values].reverse(),len=a.km*1000;
  for(let i=0;i<seq.length;i++){
   if(p.length&&i===0)continue;
   const [s,z]=seq[i];const x=offset+(i===0?0:i===seq.length-1?len:forward?s:len-s);
   p.push({x,z,pav:e.pav});
  }
  offset+=len;
 }
 if(p.length<2||p.some((q,i)=>i>0&&q.x<=p[i-1].x))return null;
 const integral=[0];for(let i=1;i<p.length;i++)integral.push(integral.at(-1)+(p[i].x-p[i-1].x)*(p[i].z+p[i-1].z)/2);
 function index(x){let lo=0,hi=p.length-1;while(hi-lo>1){const m=(hi+lo)>>1;if(p[m].x<=x)lo=m;else hi=m}return lo}
 function area(x){if(x<=0)return 0;if(x>=offset)return integral.at(-1);const i=index(x),a=p[i],b=p[i+1],d=x-a.x,z=a.z+(b.z-a.z)*d/(b.x-a.x);return integral[i]+d*(a.z+z)/2}
 const half=meta.smooth_m/2;
 const q=p.map(a=>{const l=Math.max(0,a.x-half),r=Math.min(offset,a.x+half);return {...a,z:(area(r)-area(l))/(r-l)}});
 let up=0,down=0,min=Infinity,max=-Infinity,maxUp=null,maxDown=null;
 for(let i=0;i<q.length;i++){const a=q[i];min=Math.min(min,a.z);max=Math.max(max,a.z);if(i){const z=a.z-q[i-1].z;if(z>0)up+=z;else down-=z}}
 function smoothAt(x){if(x<=0)return q[0].z;if(x>=offset)return q.at(-1).z;const i=index(x),a=q[i],b=q[i+1];return a.z+(b.z-a.z)*(x-a.x)/(b.x-a.x)}
 const win=meta.grade_window_m;
 if(offset>=win){maxUp=0;maxDown=0;for(const a of q){if(a.x+win>offset+1e-8)break;const slope=(smoothAt(a.x+win)-a.z)/win*100;maxUp=Math.max(maxUp,slope);maxDown=Math.max(maxDown,-slope)}}
 return {points:q,up,down,min,max,maxUp,maxDown,km:offset/1000};
}
/* Locate any profile distance on the selected route, following its directed
   geometry and the same geodesic stations used for elevation sampling. */
function makeRouteLocator(route,byId){
 const segments=[];let offset=0;
 for(const arc of route.arcs){
  const e=byId.get(arc.id),v=e.coords,stations=e.station_m,len=arc.km*1000;
  if(!stations||stations.length!==v.length)return null;
  const forward=arc.from===e.a,scale=len/stations.at(-1);
  for(let k=0;k<v.length-1;k++){
   const i=forward?k:v.length-1-k,j=forward?i+1:i-1;
   const start=offset+(forward?stations[i]*scale:len-stations[i]*scale);
   const end=offset+(forward?stations[j]*scale:len-stations[j]*scale);
   if(end<=start)continue;
   const a=v[i],b=v[j],angle=Math.atan2(-(b[1]-a[1]),(b[0]-a[0])*Math.cos((a[1]+b[1])*Math.PI/360))*180/Math.PI;
   segments.push({start,end,a,b,angle});
  }
  offset+=len;
 }
 if(!segments.length)return null;
 return station=>{
  const s=Math.max(0,Math.min(offset,station));
  let lo=0,hi=segments.length-1;
  while(lo<hi){const m=(lo+hi)>>1;if(segments[m].end<=s)lo=m+1;else hi=m}
  const q=segments[lo],f=Math.max(0,Math.min(1,(s-q.start)/(q.end-q.start)));
  return {coord:[q.a[0]+f*(q.b[0]-q.a[0]),q.a[1]+f*(q.b[1]-q.a[1])],angle:q.angle};
 };
}
function profilePointAt(info,station){
 const p=info.points,s=Math.max(0,Math.min(p.at(-1).x,station));
 if(s===0)return p[0];
 if(s===p.at(-1).x)return p.at(-1);
 let lo=0,hi=p.length-1;
 while(hi-lo>1){const m=(hi+lo)>>1;if(p[m].x<s)lo=m;else hi=m}
 const a=p[lo],b=p[hi],f=(s-a.x)/(b.x-a.x);
 return {x:s,z:a.z+f*(b.z-a.z),pav:b.pav};
}
if(typeof module!=='undefined')module.exports={elevationProfile,makeRouteLocator,profilePointAt};

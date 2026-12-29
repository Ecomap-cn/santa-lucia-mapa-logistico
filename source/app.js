'use strict';
const D=LOG_DATA, $=id=>document.getElementById(id), R=makeRouter(D);
const N=new Map(D.nodes.map(n=>[n.id,n])), fmt=(x,d=3)=>Number(x).toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d});
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const latlng=c=>[c[1],c[0]], roadColor=p=>p==='ASFALTO'?'#f7d54a':p==='CASCALHO'?'#df9757':'#a7a99b', pavColor=p=>p==='ASFALTO'?'#6a8a70':p==='CASCALHO'?'#c28a51':'#a7a99b', title=s=>s.charAt(0).toUpperCase()+s.slice(1).toLowerCase();
const colors=['#237ce4','#a950cf','#e36d32'];
let routes=[],selected=0,baseLayer=null,tileErrorCount=0,markers=new Map(),bounds,profileVisible=true,profileRepaint=null;
const map=L.map('map',{zoomControl:false,preferCanvas:true,attributionControl:true});
L.control.zoom({position:'topleft'}).addTo(map);L.control.scale({imperial:false,position:'bottomleft'}).addTo(map);
map.createPane('farms');map.getPane('farms').style.zIndex=410;
map.createPane('roads');map.getPane('roads').style.zIndex=420;
map.createPane('route');map.getPane('route').style.zIndex=450;
map.createPane('nodes');map.getPane('nodes').style.zIndex=460;
map.createPane('profileCursor');map.getPane('profileCursor').style.zIndex=610;map.getPane('profileCursor').style.pointerEvents='none';
const profileMarker=L.marker([0,0],{pane:'profileCursor',interactive:false,keyboard:false,icon:L.divIcon({className:'profile-cursor-icon',html:'<div class="profile-arrow-disc"><span class="profile-arrow">➜</span></div>',iconSize:[32,32],iconAnchor:[16,16]})});
function syncElevationPanel(){
 const available=!!routes[selected]?.elev&&!$('routePanel').hidden,show=available&&profileVisible;
 const panel=$('elevationPanel'),toggle=$('toggleElevation'),changed=panel.hidden===show;
 panel.hidden=!show;toggle.hidden=!available;toggle.textContent=show?'Ocultar perfil':'Ver perfil';
 toggle.setAttribute('aria-expanded',String(show));
 if(!show)hideProfileCursor();
 if(changed){map.invalidateSize({animate:false});if(show)profileRepaint?.()}
}
function setProfileVisible(show){profileVisible=show;syncElevationPanel();if(show&&routes.length)fitRoute()}
$('toggleElevation').onclick=()=>setProfileVisible(!profileVisible);
$('closeElevation').onclick=()=>{setProfileVisible(false);$('toggleElevation').focus()};
const stage=document.querySelector('.map-stage'),legend=document.querySelector('.map-legend');
function syncMapSize(){
 stage.style.setProperty('--scale-bottom',Math.ceil(legend.getBoundingClientRect().height+parseFloat(getComputedStyle(legend).bottom)+9)+'px');
 map.invalidateSize({animate:false});
}
if(typeof ResizeObserver!=='undefined'){
 const layoutObserver=new ResizeObserver(syncMapSize);layoutObserver.observe(stage);layoutObserver.observe(legend);
 const chartObserver=new ResizeObserver(()=>{if(!$('elevationPanel').hidden)profileRepaint?.()});chartObserver.observe($('elevationCanvas'));
}
function hideProfileCursor(){if(map.hasLayer(profileMarker))map.removeLayer(profileMarker)}
function updateProfileCursor(position){
 if(!position){hideProfileCursor();return}
 profileMarker.setLatLng(latlng(position.coord));
 if(!map.hasLayer(profileMarker))profileMarker.addTo(map);
 profileMarker.getElement().querySelector('.profile-arrow').style.transform='rotate('+position.angle+'deg)';
}
const farmLayer=L.geoJSON(D.farms,{pane:'farms',style:{color:'#a9de94',weight:1.8,fillColor:'#8bc889',fillOpacity:.28},onEachFeature:(f,l)=>{l.bindPopup('<div class="popup-title">'+esc(f.properties.name)+'</div>'+esc(f.properties.layer));l.bindTooltip(esc(f.properties.name),{className:'farm-tip',sticky:true});}}).addTo(map);
const plantLayer=L.geoJSON(D.plant,{pane:'farms',style:{color:'#fff',weight:2,fillColor:'#15a87b',fillOpacity:.55},onEachFeature:(f,l)=>l.bindPopup('<b>Indústria Santa Lúcia Madeiras</b>')}).addTo(map);
const roadLayer=L.layerGroup().addTo(map),restrLayer=L.layerGroup().addTo(map),destLayer=L.layerGroup().addTo(map),junctionLayer=L.layerGroup(),labelLayer=L.layerGroup(),routeLayer=L.layerGroup().addTo(map),endpointLayer=L.layerGroup().addTo(map);
function roadPopup(e){return '<div class="popup-title">'+esc(e.source)+(e.id!==e.source?' · '+esc(e.id):'')+'</div><div class="popup-table">'+esc(N.get(e.a).name)+' ↔ '+esc(N.get(e.b).name)+'<br><b>'+fmt(e.km)+' km</b> · '+esc(title(e.pav))+'<br>'+esc(e.restriction)+'</div>';}
for(const e of D.edges){
  const path=e.coords.map(latlng);
  L.polyline(path,{pane:'roads',color:roadColor(e.pav),weight:3,opacity:.88}).bindPopup(roadPopup(e)).addTo(roadLayer);
  if(e.dir){
    L.polyline(path,{pane:'roads',color:'#ea5e4a',weight:5,opacity:.95,dashArray:'7 6'}).bindPopup(roadPopup(e)).addTo(restrLayer);
    const i=Math.floor((path.length-1)/2),a=path[i],b=path[Math.min(i+1,path.length-1)],angle=Math.atan2(b[0]-a[0],b[1]-a[1])*180/Math.PI;
    L.marker(a,{pane:'nodes',icon:L.divIcon({className:'',html:'<div class="map-arrow" style="transform:rotate('+(-angle+(e.dir<0?180:0))+'deg)">➜</div>',iconSize:[19,19],iconAnchor:[9,9]}),interactive:false}).addTo(restrLayer);
  }
}
function selectNode(id,which){$(which==='origin'?'origin':'dest').value=id;switchTab('route');map.closePopup();if($('origin').value&&$('dest').value)calculate();}
for(const n of D.nodes){
  const junction=n.type==='Entroncamento',color=n.type==='Indústria'?'#54b995':n.type==='Cliente'?'#ba80d8':junction?'#e8aa57':'#e9f0df';
  const m=L.circleMarker(latlng(n.coord),{pane:'nodes',radius:junction?4:n.type==='Indústria'?8:6,color:'#29483a',weight:1.7,fillColor:color,fillOpacity:1});
  const p=document.createElement('div');p.innerHTML='<div class="popup-title">'+esc(n.name)+'</div><div>'+esc(n.id)+' · '+esc(n.type)+'</div>';
  if(!junction){const a=document.createElement('div');a.className='popup-actions';for(const [label,key] of [['Definir origem','origin'],['Definir destino','dest']]){const b=document.createElement('button');b.textContent=label;b.onclick=()=>selectNode(n.id,key);a.append(b)}p.append(a)}
  m.bindPopup(p).bindTooltip(esc(n.name),{className:'node-tip',direction:'top'}).addTo(junction?junctionLayer:destLayer);markers.set(n.id,m);
  if(!junction)L.marker(latlng(n.coord),{pane:'nodes',interactive:false,icon:L.divIcon({className:'',html:''})}).bindTooltip(esc(n.name),{permanent:true,direction:'top',className:'node-tip',offset:[0,-4]}).addTo(labelLayer);
}
bounds=L.latLngBounds(D.edges.flatMap(e=>e.coords.map(latlng)));bounds.extend(farmLayer.getBounds());bounds.extend(plantLayer.getBounds());
function fitAll(){map.invalidateSize({animate:false});map.fitBounds(bounds,{padding:[36,36]})}
fitAll();
function setBase(){
  if(baseLayer)map.removeLayer(baseLayer);baseLayer=null;tileErrorCount=0;$('tileStatus').textContent='';
  const v=$('baseMap').value;map.getContainer().style.background=v==='osm'?'#e9eee5':'#283e35';
  if(v==='none')return;
  const opt=v==='sat'?{url:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',attr:'Tiles © Esri — Esri, Maxar, Earthstar Geographics and the GIS User Community',maxZoom:19}:{url:'https://tile.openstreetmap.org/{z}/{x}/{y}.png',attr:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',maxZoom:19};
  baseLayer=L.tileLayer(opt.url,{attribution:opt.attr,maxNativeZoom:opt.maxZoom,maxZoom:21}).addTo(map);baseLayer.bringToBack();
  baseLayer.on('tileerror',()=>{if(++tileErrorCount>=3)$('tileStatus').textContent='Mapa base indisponível. Os vetores continuam ativos.'});
}
setBase();$('baseMap').onchange=setBase;
for(const [id,layer] of [['showRoads',roadLayer],['showFarms',farmLayer],['showPlant',plantLayer],['showDest',destLayer],['showJunctions',junctionLayer],['showLabels',labelLayer],['showRestrictions',restrLayer]])$(id).onchange=()=>$(id).checked?layer.addTo(map):layer.remove();
$('fitAll').onclick=fitAll;
function switchTab(which){hideProfileCursor();const route=which==='route';$('routePanel').hidden=!route;$('summaryPanel').hidden=route;$('tabRoute').classList.toggle('active',route);$('tabSummary').classList.toggle('active',!route);syncElevationPanel()}
$('tabRoute').onclick=()=>switchTab('route');$('tabSummary').onclick=$('summaryTop').onclick=()=>switchTab('summary');
const params=new URLSearchParams(location.search), portal=params.get('portal');
if(portal&&/^(\.\.?\/|https:\/\/)/.test(portal)){$('homeTop').hidden=false;$('homeTop').onclick=()=>location.href=portal}
const dests=D.nodes.filter(n=>n.type!=='Entroncamento').sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
for(const id of ['origin','dest']){
 const select=$(id);select.append(new Option(id==='origin'?'Selecione uma origem':'Selecione um destino',''));
 for(const type of ['Indústria','Fazenda','Cliente']){const group=document.createElement('optgroup');group.label=type==='Fazenda'?'Fazendas e acessos':type==='Cliente'?'Clientes':'Indústria';for(const n of dests.filter(n=>n.type===type))group.append(new Option(n.name,n.id));if(group.children.length)select.append(group)}
}
$('origin').value=D.summary.industry;
const status=(s,error=false)=>{$('routeStatus').textContent=s;$('routeStatus').classList.toggle('error',error)};
function clearRoute(msg='Selecione um destino para consultar a malha.'){hideProfileCursor();routes=[];routeLayer.clearLayers();endpointLayer.clearLayers();$('results').replaceChildren();$('routeActions').hidden=true;profileRepaint=null;syncElevationPanel();status(msg)}
$('clear').onclick=()=>{clearRoute();$('dest').value='';fitAll()};
$('swap').onclick=()=>{const a=$('origin').value,b=$('dest').value;$('origin').value=b;$('dest').value=a;if(a&&b)calculate();else clearRoute()};
for(const id of ['origin','dest'])$(id).onchange=()=>clearRoute('Clique em Calcular rotas para consultar este percurso.');
$('calculate').onclick=calculate;
function calculate(){
 const a=$('origin').value,b=$('dest').value;
 if(!a||!b){status('Selecione os dois locais.',true);return}
 if(a===b){status('Origem e destino devem ser diferentes.',true);return}
 routes=R.kRoutes(a,b);selected=0;for(const r of routes)r.elev=elevationProfile(r,R.byId,D.elevationMeta);
 if(!routes.length){clearRoute('Nenhuma rota disponível para estes locais.');return}
 status(routes.length===1?'1 rota recomendada. Nenhuma alternativa relevante encontrada.':routes.length+' rotas encontradas. '+(routes[0].isShortest?'A recomendada também é a mais curta.':'A recomendada privilegia o asfalto; a menor distância aparece como referência.'));
 $('routeActions').hidden=false;renderRoutes();drawRoutes(true);
}
function renderRoutes(){
 const el=$('results');el.replaceChildren();
 routes.forEach((r,i)=>{
  const prof=R.profile(r),card=document.createElement('article');card.className='route-card'+(i===selected?' selected':'');
  const b=document.createElement('button');b.className='route-choice';b.setAttribute('aria-pressed',String(i===selected));b.innerHTML='<div class="route-head"><div class="route-name"><span class="route-letter" style="background:'+colors[i]+'">'+String.fromCharCode(65+i)+'</span>'+(i===0?'Rota recomendada':r.isShortest?'Menor distância':'Alternativa '+String.fromCharCode(65+i))+'</div><div class="route-km">'+fmt(r.km)+' <small>km</small></div></div><div class="route-diff">'+(r.isShortest?'Menor distância': '+'+fmt((r.km/r.referenceKm-1)*100,1)+'% · +'+fmt(r.km-r.referenceKm)+' km vs. mais curta')+'</div>';b.onclick=()=>{selected=i;renderRoutes();drawRoutes(true)};card.append(b);
  const detail=document.createElement('div');detail.className='route-detail';
  detail.innerHTML='<div class="pavrow asphalt-share"><strong>Asfalto</strong><strong>'+fmt(r.asphaltPct,1)+'%</strong></div><div class="pavbar">'+Object.entries(prof.pav).map(([p,km])=>'<span style="background:'+pavColor(p)+';width:'+km/r.km*100+'%"></span>').join('')+'</div>'+Object.entries(prof.pav).sort().map(([p,km])=>'<div class="pavrow"><span><i class="pavdot" style="background:'+pavColor(p)+'"></i>'+esc(title(p))+'</span><strong>'+fmt(km)+' km</strong></div>').join('')+(prof.restrictions.length?'<div class="restriction-note">Sentido único respeitado: '+prof.restrictions.map(esc).join(', ')+'</div>':'');
  if(r.elev){const brief=document.createElement('div');brief.className='elev-brief';brief.textContent='Subida ≈ '+fmt(r.elev.up,0)+' m · Descida ≈ '+fmt(r.elev.down,0)+' m';detail.append(brief)}
  card.append(detail);el.append(card);
 });
 renderElevation();
}
function renderElevation(){
 hideProfileCursor();
 const r=routes[selected],info=r?.elev,meta=D.elevationMeta;
 profileRepaint=null;syncElevationPanel();if(!info)return;
 $('elevTitle').textContent='Perfil altimétrico · Rota '+String.fromCharCode(65+selected);
 $('elevMetrics').innerHTML='<div>Subida acumulada<strong>+'+fmt(info.up,0)+' m</strong></div><div>Descida acumulada<strong>−'+fmt(info.down,0)+' m</strong></div><div>Altitude mín. – máx.<strong>'+fmt(info.min,0)+' – '+fmt(info.max,0)+' m</strong></div><div>Maior rampa de subida ('+meta.grade_window_m+' m)<strong>'+(info.maxUp===null?'—':fmt(info.maxUp,1)+'%')+'</strong></div>';
 $('elevCredit').textContent='Estimativa preliminar: '+meta.source+'. Amostragem até '+meta.step_m+' m; suavização de '+meta.smooth_m+' m. Escalas vertical e horizontal independentes. Não representa greide medido em campo. '+meta.credit;
 const canvas=$('elevationCanvas'),ctx=canvas.getContext('2d'),p=info.points,locate=makeRouteLocator(r,R.byId);
 let w=0,h=0,l=56,rr=0,t=9,b=0,cursor=null;
 const range=Math.max(20,info.max-info.min),step=Math.max(10,Math.ceil(range/40)*10),lo=Math.floor(info.min/step)*step,hi=Math.max(lo+step*2,Math.ceil(info.max/step)*step);
 const total=info.km*1000,x=v=>l+v/total*(rr-l),y=v=>b-(v-lo)/(hi-lo)*(b-t);
 function paint(){
  const rect=canvas.getBoundingClientRect();if(rect.width<80||rect.height<40)return;
  w=rect.width;h=rect.height;rr=w-22;b=h-23;
  const dpr=Math.min(3,window.devicePixelRatio||1),cw=Math.round(w*dpr),ch=Math.round(h*dpr);
  if(canvas.width!==cw||canvas.height!==ch){canvas.width=cw;canvas.height=ch}
  ctx.setTransform(cw/w,0,0,ch/h,0,0);
  ctx.clearRect(0,0,w,h);ctx.font='11px Segoe UI, Arial';ctx.textAlign='right';ctx.textBaseline='middle';
  for(let v=lo;v<=hi+.001;v+=step){const yy=y(v);ctx.strokeStyle='#dce5dc';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(l,yy);ctx.lineTo(rr,yy);ctx.stroke();ctx.fillStyle='#526c5d';ctx.fillText(fmt(v,0)+' m',l-7,yy)}
  ctx.beginPath();ctx.moveTo(x(p[0].x),b);for(const a of p)ctx.lineTo(x(a.x),y(a.z));ctx.lineTo(x(p.at(-1).x),b);ctx.closePath();ctx.fillStyle='#e8efe7';ctx.fill();
  ctx.lineWidth=1.8;ctx.lineJoin='round';for(let i=1;i<p.length;i++){ctx.beginPath();ctx.moveTo(x(p[i-1].x),y(p[i-1].z));ctx.lineTo(x(p[i].x),y(p[i].z));ctx.strokeStyle=p[i].pav==='ASFALTO'?'#507f66':'#c28a51';ctx.stroke()}
  ctx.fillStyle='#526c5d';ctx.textBaseline='top';ctx.textAlign='left';ctx.fillText('0 km',l,b+7);
  const ticks=Math.max(2,Math.floor((rr-l)/130));
  ctx.textAlign='center';for(let i=1;i<ticks;i++)ctx.fillText(fmt(info.km*i/ticks,1)+' km',x(total*i/ticks),b+7);
  ctx.textAlign='right';ctx.fillText(fmt(info.km,1)+' km',rr,b+7);
  if(cursor){ctx.strokeStyle='#344e42';ctx.lineWidth=1.4;ctx.beginPath();ctx.moveTo(x(cursor.x),t);ctx.lineTo(x(cursor.x),b);ctx.stroke();ctx.fillStyle='#254d38';ctx.beginPath();ctx.arc(x(cursor.x),y(cursor.z),3.5,0,2*Math.PI);ctx.fill()}
 }
 profileRepaint=()=>{cursor=null;hideProfileCursor();paint();$('elevReadout').textContent='Passe o cursor sobre o perfil para localizar o ponto no mapa.'};

 const hint='Passe o cursor sobre o perfil para localizar o ponto no mapa.';
 function reset(){cursor=null;paint();hideProfileCursor();$('elevReadout').textContent=hint}
 function move(e){
  const rect=canvas.getBoundingClientRect(),px=(e.clientX-rect.left)*w/rect.width;
  const s=Math.max(0,Math.min(info.km*1000,(px-l)/(rr-l)*info.km*1000)),point=profilePointAt(info,s);
  cursor=point;paint();$('elevReadout').textContent=fmt(point.x/1000,2)+' km · '+fmt(point.z,0)+' m · '+title(point.pav);
  updateProfileCursor(locate?.(s));
 }
 reset();
 canvas.onpointermove=move;canvas.onpointerdown=move;
 canvas.onpointerleave=reset;canvas.onpointercancel=reset;
 canvas.onpointerup=e=>{if(e.pointerType!=='mouse')reset()};

}
function routeCoords(r){const out=[];for(const a of r.arcs){const e=R.byId.get(a.id);const c=a.from===e.a?e.coords:[...e.coords].reverse();out.push(...c.map(latlng))}return out}
function drawRoutes(fit=false){
 routeLayer.clearLayers();endpointLayer.clearLayers();if(!routes.length)return;
 for(let i=0;i<routes.length;i++)if(i!==selected){
  L.polyline(routeCoords(routes[i]),{pane:'route',color:colors[i],weight:4,opacity:.75,dashArray:'7 8'}).on('click',()=>{selected=i;renderRoutes();drawRoutes(true)}).addTo(routeLayer)
 }
 const coords=routeCoords(routes[selected]);L.polyline(coords,{pane:'route',color:'#fff',weight:9,opacity:.94,interactive:false}).addTo(routeLayer);L.polyline(coords,{pane:'route',color:colors[selected],weight:6,opacity:1,interactive:false}).addTo(routeLayer);
 for(const [id,letter,dest] of [[$('origin').value,'O',false],[$('dest').value,'D',true]])L.marker(latlng(N.get(id).coord),{pane:'nodes',icon:L.divIcon({className:'marker-end'+(dest?' dest':''),html:'<div>'+letter+'</div>',iconSize:[30,30],iconAnchor:[15,15]})}).bindTooltip(esc(N.get(id).name)).addTo(endpointLayer);
 if(fit)fitRoute();
}
function fitRoute(){map.invalidateSize({animate:false});if(routes.length)map.fitBounds(L.latLngBounds(routeCoords(routes[selected])),{padding:[42,42],maxZoom:15})}
$('routeFit').onclick=fitRoute;
$('exportRoute').onclick=()=>{
 if(!routes.length)return;const r=routes[selected],name=N.get($('origin').value).name+' - '+N.get($('dest').value).name+' / Rota '+String.fromCharCode(65+selected);
 const coordinates=routeCoords(r).map(c=>c[1]+','+c[0]+',0').join(' ');
 const xml='<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>'+esc(name)+'</name><description>'+fmt(r.km)+' km</description><Style><LineStyle><color>ffe47c23</color><width>5</width></LineStyle></Style><LineString><tessellate>1</tessellate><coordinates>'+coordinates+'</coordinates></LineString></Placemark></Document></kml>';
 const url=URL.createObjectURL(new Blob([xml],{type:'application/vnd.google-earth.kml+xml'})),a=document.createElement('a');a.href=url;a.download='Santa_Lucia_Rota_'+String.fromCharCode(65+selected)+'.kml';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
};
function summary(){
 const s=D.summary,total=Object.values(s.pav).reduce((a,b)=>a+b.km,0);
 $('mapStat').textContent=fmt(total,1)+' km · '+s.points+' nós';
 const metric=(val,lab,wide=false)=>'<div class="metric'+(wide?' wide':'')+'"><b>'+esc(val)+'</b><small>'+esc(lab)+'</small></div>';
 $('summaryContent').innerHTML='<div class="metric-grid">'+metric(fmt(total)+' km','Extensão da malha viária',true)+metric(s.sourceCount,'Trechos cadastrados')+metric(s.points,'Nós cadastrados')+metric(s.types.Fazenda||0,'Fazendas / acessos')+metric(s.types.Cliente||0,'Clientes')+'</div><h2 class="summary-title">Por pavimento</h2><table class="summary-table"><thead><tr><th>Pavimento</th><th>Trechos</th><th>km</th><th>%</th></tr></thead><tbody>'+Object.entries(s.pav).sort().map(([p,v])=>'<tr><td>'+esc(title(p))+'</td><td>'+v.count+'</td><td>'+fmt(v.km)+'</td><td>'+fmt(v.km/total*100,1)+'</td></tr>').join('')+'<tr><td><b>Total</b></td><td><b>'+s.sourceCount+'</b></td><td><b>'+fmt(total)+'</b></td><td>100</td></tr></tbody></table><h2 class="summary-title">Estrutura da rede</h2><table class="summary-table"><tbody>'+[['Entroncamentos',s.types.Entroncamento||0],['Indústria',s.types.Indústria||0],['Polígonos de fazendas',s.farmFeatures],['Sentidos únicos',s.restrictions],['Arestas de roteamento',s.edgeCount]].map(([k,v])=>'<tr><td>'+k+'</td><td>'+v+'</td></tr>').join('')+'</tbody></table><div class="summary-note">A rede utiliza '+s.virtual.length+' pontos de corte virtuais sobre os trechos cadastrados. As distâncias são geodésicas (SIRGAS 2000) e calculadas antes do arredondamento.</div>';
 if(D.elevationMeta){const note=document.createElement('div');note.className='summary-note';note.textContent='Altimetria: '+D.elevationMeta.source+' · '+D.elevationMeta.samples.toLocaleString('pt-BR')+' amostras em '+D.summary.edgeCount+' arestas. '+D.elevationMeta.credit;$('summaryContent').append(note)}
}summary();
window.__mapApp={map,R,data:D,calculate,selectNode,fitAll,get routes(){return routes}};

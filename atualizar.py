#!/usr/bin/env python3
"""Gera index.html a partir de quatro GeoPackages. Executar no Python do QGIS (GDAL + pyproj)."""
import argparse, json, math, re, heapq, collections, pathlib
from osgeo import ogr, osr
from pyproj import Transformer, Geod
ogr.UseExceptions()
ROOT=pathlib.Path(__file__).resolve().parent
parser=argparse.ArgumentParser(description=__doc__)
for n in ['estradas','pontos','fazendas','industria']: parser.add_argument('--'+n, required=True)
parser.add_argument('--tolerancia',type=float,default=0.1,help='metros; aumentar apenas apos revisar a topologia')
parser.add_argument('--saida',default=str(ROOT/'index.html'))
parser.add_argument("--dem", help="DEM GeoTIFF ou VRT, opcional")
parser.add_argument("--dem-step",type=float,default=30.)
parser.add_argument("--dem-source",default="Copernicus DEM GLO-30 (MDS, ~30 m)")
parser.add_argument("--dem-credit",default=None,help="Crédito obrigatório se usar fonte diferente de Copernicus.")
args=parser.parse_args()
tol=args.tolerancia
if tol<=0: raise ValueError('Tolerância deve ser positiva.')
def read(path, target):
    ds=ogr.Open(path); layer=ds.GetLayer(); src=layer.GetSpatialRef().Clone()
    dest=osr.SpatialReference();dest.ImportFromEPSG(target)
    src.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER);dest.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    transform=osr.CoordinateTransformation(src,dest)
    for f in layer:
        g=f.GetGeometryRef().Clone();g.Transform(transform)
        yield f.items(),g
def key(row,k): return row.get(k) if k in row else row.get(k.lower(), row.get(k.upper()))
def norm(v):return str(v or '').strip()
def unique(seq,label):
    ids=[x for x in seq]
    if any(not x for x in ids) or len(ids)!=len(set(ids)):raise ValueError('IDs ausentes ou repetidos: '+label)
trans=Transformer.from_crs(31982,4674,always_xy=True); geod=Geod(ellps='GRS80')
def ll(xy): return [round(v,7) for v in trans.transform(*xy[:2])]
def length(xy):
    lon,lat=trans.transform(*zip(*xy))
    return geod.line_length(lon,lat)/1000
def dist(a,b):return math.dist(a,b)
nodes={}
for a,g in read(args.pontos,31982):
    n=norm(key(a,'ID_NO')); 
    if not n or n in nodes:raise ValueError('ID de nó ausente ou duplicado '+n)
    nodes[n]={'id':n,'name':norm(key(a,'Nome')),'type':norm(key(a,'Tipo')),'xy':g.GetPoint_2D()}
def nearest(xy):
    return min((dist(xy,n['xy']),id) for id,n in nodes.items())
def project(xy, coords, cum):
    best=(float('inf'),0,None)
    for i,(a,b) in enumerate(zip(coords,coords[1:])):
        l=cum[i+1]-cum[i]
        if not l:continue
        t=max(0,min(1,((xy[0]-a[0])*(b[0]-a[0])+(xy[1]-a[1])*(b[1]-a[1]))/(l*l)))
        pt=(a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]))
        d=dist(xy,pt)
        if d<best[0]:best=(d,cum[i]+l*t,pt)
    return best
roads=[];ids=[]; covered=set()
for a,g in read(args.estradas,31982):
    id=norm(key(a,'TRECHO') or key(a,'ID_TRECHO'));ids.append(id)
    if g.GetGeometryName()=='MULTILINESTRING' and g.GetGeometryCount()==1:g=g.GetGeometryRef(0).Clone()
    if g.GetGeometryName()!='LINESTRING' or not g.IsValid() or not g.IsSimple():raise ValueError('Geometria não simples/individual: '+id)
    xy=[tuple(v[:2]) for v in g.GetPoints()];cum=[0.]
    for x,y in zip(xy,xy[1:]):cum.append(cum[-1]+dist(x,y))
    if cum[-1]<.001:raise ValueError('Trecho quase nulo: '+id)
    da,na=nearest(xy[0]);db,nb=nearest(xy[-1])
    if max(da,db)>tol:raise ValueError(f'Extremidade sem nó: {id}, {na} ({da:.3f} m), {nb} ({db:.3f} m)')
    covered.update([na,nb]);roads.append(dict(id=id,xy=xy,cum=cum,a=na,b=nb,pav=norm(key(a,'PAVIMENTO')).upper() or 'NÃO INFORMADO',restriction=norm(key(a,'RESTRICAO')) or 'SEM RESTRIÇÃO', geom=g))
unique(ids,'trechos')
# Cada nó interior é associado ao trecho mais próximo; não cria cruzamentos indiscriminados.
cuts=collections.defaultdict(list); virtual=[]
for id,n in nodes.items():
    if id in covered:continue
    choices=[]
    for r in roads:
        point=ogr.Geometry(ogr.wkbPoint);point.AddPoint_2D(*n['xy'])
        if point.Distance(r['geom'])>tol:continue
        d,s,xy=project(n['xy'],r['xy'],r['cum'])
        if d<=tol and tol<s<r['cum'][-1]-tol:choices.append((d,r['id'],s,xy))
    if not choices:raise ValueError('Nó sem conexão: '+id)
    choices.sort()
    if len(choices)>1 and abs(choices[0][0]-choices[1][0])<.01: raise ValueError('Nó interior ambíguo: '+id)
    d,tr,s,xy=choices[0];cuts[tr].append((s,id,xy));virtual.append({'no':id,'trecho':tr,'deslocamento_m':round(d,4)})
edges=[]; totals=collections.defaultdict(lambda:{'count':0,'km':0.})
for r in roads:
    seq=[(0,r['a'],r['xy'][0]),*sorted(cuts[r['id']]),(r['cum'][-1],r['b'],r['xy'][-1])]
    totals[r['pav']]['count']+=1;totals[r['pav']]['km']+=length(r['xy'])
    restr=r['restriction']; direction=0
    if restr.upper()!='SEM RESTRIÇÃO' and restr.upper()!='SEM RESTRICAO':
        m=re.fullmatch(r'SENTIDO [ÚU]NICO\s+(N\d+)\s*-\s*(N?\d+)',restr,flags=re.I)
        if not m:raise ValueError('Restrição não reconhecida: '+r['id']+' '+restr)
        u,v=m.group(1).upper(),m.group(2).upper();v=v if v.startswith('N') else 'N'+v
        if (u,v)==(r['a'],r['b']):direction=1
        elif (v,u)==(r['a'],r['b']):direction=-1
        else:raise ValueError('Restrição incompatível com extremos: '+r['id'])
    for j,((s,a,pa),(e,b,pb)) in enumerate(zip(seq,seq[1:])):
        xy=[pa]+[pt for k,pt in enumerate(r['xy']) if s<r['cum'][k]<e]+[pb]
        if e-s<.001:raise ValueError('Cortes coincidentes em '+r['id'])
        id=r['id'] if len(seq)==2 else r['id']+'-'+str(j+1)
        edges.append(dict(id=id,source=r['id'],a=a,b=b,km=length(xy),pav=r['pav'],restriction=restr,dir=direction,coords=[ll(p) for p in xy]))
unique([e['id'] for e in edges],'arestas')
# Validação de ida e volta dirigida para toda a rede.
adj=collections.defaultdict(set);rev=collections.defaultdict(set)
for e in edges:
    a,b=e['a'],e['b']
    if e['dir']!= -1:adj[a].add(b);rev[b].add(a)
    if e['dir']!= 1:adj[b].add(a);rev[a].add(b)
def visit(graph,start):
    seen={start};stack=[start]
    while stack:
        for n in graph[stack.pop()]-seen:seen.add(n);stack.append(n)
    return seen
industry=[n for n,x in nodes.items() if x['type'].lower()=='indústria']
if len(industry)!=1:raise ValueError('Esperada exatamente uma indústria nos nós.')
for graph in (adj,rev):
    missing=set(nodes)-visit(graph,industry[0])
    if missing:raise ValueError('Rede desconectada em ida ou volta: '+', '.join(sorted(missing)))
def featurecollection(path,kind):
    features=[]
    for a,g in read(path,4674):
        if not g.IsValid():raise ValueError('Polígono inválido: '+str(a))
        name=norm(key(a,'Fazenda')) if kind=='farm' else 'Indústria Santa Lúcia Madeiras'
        features.append({'type':'Feature','geometry':json.loads(g.ExportToJson()),'properties':{'name':name,'layer':norm(key(a,'layer'))}})
    return {'type':'FeatureCollection','features':features}
farm=featurecollection(args.fazendas,'farm');plant=featurecollection(args.industria,'plant')
data=dict(nodes=[dict(id=n['id'],name=n['name'],type=n['type'],coord=ll(n['xy'])) for n in nodes.values()],edges=edges,farms=farm,plant=plant,summary=dict(sourceCount=len(roads),edgeCount=len(edges),points=len(nodes),types=dict(collections.Counter(n['type'] for n in nodes.values())),pav=dict(totals),virtual=virtual,industry=industry[0],farmFeatures=len(farm['features']),restrictions=sum(r['restriction'].upper() not in ('SEM RESTRIÇÃO','SEM RESTRICAO') for r in roads)))
if args.dem:
    from altimetria import add_elevation, COPERNICUS_CREDIT
    if not args.dem_credit and 'Copernicus DEM GLO-30' not in args.dem_source:raise ValueError('Informe --dem-credit da fonte.')
    add_elevation(data,args.dem,args.dem_step,args.dem_source,args.dem_credit or COPERNICUS_CREDIT)
src=ROOT/'source'
template=(src/'template.html').read_text(encoding='utf-8')
css=(src/'leaflet.css').read_text(encoding='utf-8')
# Embed assets for local use, including Leaflet attribution and layer imagery.
import base64
for image in (src/'images').glob('*.png'):
    css=css.replace('images/'+image.name,'data:image/png;base64,'+base64.b64encode(image.read_bytes()).decode())
subs={'__BRAND_LOGO__':base64.b64encode((src/'logo-santa-lucia.png').read_bytes()).decode(),'__LEAFLET_CSS__':css,'__APP_CSS__':(src/'app.css').read_text(encoding='utf-8'),'__LEAFLET_JS__':(src/'leaflet.js').read_text(encoding='utf-8').replace('//# sourceMappingURL=leaflet.js.map',''),'__DATA__':json.dumps(data,ensure_ascii=False,separators=(',',':')).replace('</','<\\/'),'__ROUTER__':(src/'router.js').read_text(encoding='utf-8'),'__APP_JS__':(src/'elevation.js').read_text(encoding='utf-8')+'\n'+(src/'app.js').read_text(encoding='utf-8')}
for k,v in subs.items():template=template.replace(k,v)
pathlib.Path(args.saida).write_text(template,encoding='utf-8')
print(f'{len(roads)} trechos, {len(edges)} arestas, {len(nodes)} nós, {len(virtual)} cortes virtuais; rede dirigida conectada. Saída: {args.saida}')

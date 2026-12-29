"""Amostragem longitudinal de um DEM. Não usa elevação como custo de rota."""
from functools import lru_cache
from bisect import bisect_right
import math
from osgeo import gdal
from pyproj import Geod,Transformer

COPERNICUS_CREDIT="produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved."

def add_elevation(data, raster_path, step=30., source='Copernicus DEM GLO-30 (MDS, ~30 m)', credit=COPERNICUS_CREDIT):
    if step<=0:raise ValueError("A distância de amostragem deve ser positiva.")
    gdal.UseExceptions()
    dem=gdal.Open(raster_path)
    band=dem.GetRasterBand(1)
    nodata=band.GetNoDataValue()
    inv=gdal.InvGeoTransform(dem.GetGeoTransform())
    tf=Transformer.from_crs(4326,dem.GetProjection(),always_xy=True)
    width,height=dem.RasterXSize,dem.RasterYSize
    block=256
    @lru_cache(maxsize=64)
    def tile(x,y):
        return band.ReadAsArray(x*block,y*block,min(block,width-x*block),min(block,height-y*block))
    def pixel(x,y):
        if not 0<=x<width or not 0<=y<height:raise ValueError('Ponto fora do DEM')
        z=float(tile(x//block,y//block)[y%block,x%block])
        if not math.isfinite(z) or (nodata is not None and z==nodata):raise ValueError('Sem dado de elevação')
        return z
    def sample(lon,lat):
        x,y=tf.transform(lon,lat)
        col,row=gdal.ApplyGeoTransform(inv,x,y);col-=.5;row-=.5
        j,i=math.floor(col),math.floor(row);a,b=col-j,row-i
        return round((1-b)*((1-a)*pixel(j,i)+a*pixel(j+1,i))+b*((1-a)*pixel(j,i+1)+a*pixel(j+1,i+1)),1)
    geod=Geod(ellps='GRS80')
    nodes={n['id']:n['coord'] for n in data['nodes']}
    nodesz={n:sample(*pt) for n,pt in nodes.items()}
    count=0; zmin=float('inf');zmax=-float('inf')
    for e in data['edges']:
        coords=e['coords']; length=e['km']*1000
        cum=[0.]; az=[]
        for a,b in zip(coords,coords[1:]):
            angle,_,d=geod.inv(*a,*b);az.append(angle);cum.append(cum[-1]+d)
        e['station_m']=[d/cum[-1]*length for d in cum]
        e['station_m'][-1]=length
        n=max(1,math.ceil(length/step)); values=[]
        for i in range(n+1):
            s=length*i/n
            if i==0:z=nodesz[e['a']]
            elif i==n:z=nodesz[e['b']]
            else:
                d=s/length*cum[-1];j=min(len(az)-1,bisect_right(cum,d)-1)
                lon,lat,_=geod.fwd(*coords[j],az[j],d-cum[j]);z=sample(lon,lat)
            values.append([round(s,3),z]);zmin=min(zmin,z);zmax=max(zmax,z)
        e['elevation']=values
        count+=len(values)
    data['elevationMeta']={'source':source,'credit':credit,'step_m':step,'smooth_m':max(90,step*3),'grade_window_m':max(120,step*4),'samples':count,'min_m':zmin,'max_m':zmax,'coverage':100,'preliminary':True}
    print(f"Altimetria: {len(data['edges'])} arestas, {count} amostras; cotas {zmin:.1f} a {zmax:.1f} m.")

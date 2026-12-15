"""Rebuild the local Smallwood drive data. Development utility, not run on visitors' devices.

Requires Python 3.9+, numpy, scipy, pyproj, shapely, pyshp and rasterio.
Pass one argument naming a temporary GIS cache directory (approx. 330 MB).
No API key is required. Consult Website/media/smallwood/credits.txt for sources.
"""
import heapq, json, sys, subprocess
from pathlib import Path
from math import atan2, hypot
import numpy as np
from scipy.ndimage import label
import shapefile, rasterio, pyproj
from rasterio.features import shapes
from rasterio.windows import from_bounds
from shapely.geometry import shape, Polygon, LineString, Point
from shapely.ops import transform

cache=Path(sys.argv[1])
cache.mkdir(parents=True,exist_ok=True)
output=Path(__file__).resolve().parents[3]/'Website/media/smallwood'
output.mkdir(parents=True,exist_ok=True)
def get(filename,url,params=''):
    target=cache/filename
    if not target.exists():
        subprocess.run(['curl','-fsSL','--retry','2', url, '-o', str(target)]+(['-G','-d',params] if params else []),check=True)
    return str(target)
def save(name,data):
    (output/name).write_text(json.dumps(data,separators=(',',':'),allow_nan=False)+'\n')

dem='https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/NY_FEMAR2_Central_2018_D19/TIFF/USGS_1M_18_x51y462_NY_FEMAR2_Central_2018_D19.tif'
tiger='https://www2.census.gov/geo/tiger/TIGER2025/'
ortho='https://services6.arcgis.com/EbVsqZ18sv1kVJ3k/arcgis/rest/services/NYS_Building_Footprints/FeatureServer/2/query'
centerlines='https://gis.sullivanny.us/arcgis/rest/services/911_Addressing_Data/MapServer/1/query'
q='geometryType=esriGeometryEnvelope&inSR=26918&outSR=26918&f=json&spatialRel=esriSpatialRelIntersects'
E,N,alt=516338,4612439,365
toUTM=pyproj.Transformer.from_crs(4326,26918,always_xy=True)
def local(x,y):return [round(x-E,1),round(N-y,1)]
def pts(line):return [local(x,y) for x,y in line.coords]
def projected(s):return transform(toUTM.transform,shape(s.shape.__geo_interface__))
town=next(projected(s) for s in shapefile.Reader(get('place.zip',tiger+'PLACE/tl_2025_36_place.zip')).iterShapeRecords() if s.record['NAME']=='Smallwood')
water=[(s.record['FULLNAME'],projected(s)) for s in shapefile.Reader(get('water.zip',tiger+'AREAWATER/tl_2025_36105_areawater.zip')).iterShapeRecords(bbox=(-74.85,41.64,-74.79,41.68)) if int(s.record['AWATER'])>=2500]
district=town.buffer(155)
roads=[]
raw=json.load(open(get('roads-wide.json',centerlines,'geometry=512500,4609800,519900,4615900&outFields=FULLNAME,ROADCLASS,SurfaceType&'+q)))
assert not raw.get('exceededTransferLimit')
for street in raw['features']:
    attr=street['attributes']
    for points in street['geometry']['paths']:
        line=LineString(points).intersection(district)
        if line.is_empty:continue
        for part in ([line] if line.geom_type=='LineString' else line.geoms):
            if part.length<.6:continue
            width={'Service':4.6,'Major Arterial':8.5,'Minor Arterial':7.5}.get(attr['ROADCLASS'],6)
            roads.append(dict(name=attr['FULLNAME'],width=width,points=pts(part.simplify(.12))))
# Shortest connected drive winding around Mountain Lake, excluding a repeated
# outbound leg on the return journey. Crossing a westward ray toggles parity.
links={}
lane=LineString(min((r['points'] for r in roads if r['name']=='E Reindeer Trl'),
    key=lambda line:LineString(line).distance(Point(8.707,-6.402))))
start=lane.interpolate(lane.project(Point(8.707,-6.402)))
source=(round(start.x,2),round(start.y,2))
for i,r in enumerate(roads):
    points=list(map(tuple,r['points']))
    if r['points']==list(map(list,lane.coords)):
        for j in range(1,len(points)):
            if LineString(points[j-1:j+1]).distance(start)<.001:
                points.insert(j,source)
                break
    for a,b in zip(points,points[1:]):
        x,z=a
        u,v=b
        crosses=(z>704)!=(v>704) and x+(u-x)*(704-z)/(v-z)<-916
        distance=hypot(u-x,v-z)
        links.setdefault(a,[]).append((b,distance,int(crosses),i))
        links.setdefault(b,[]).append((a,distance,int(crosses),i))
pending=[(0.,source,0,[])]
seen=set()
route=None
while pending:
    cost,a,cross,path=heapq.heappop(pending)
    if (a,cross) in seen:continue
    seen.add((a,cross))
    if a==source and cross:route=path+[source]
    for b,d,c,i in links[a]:
        if (b,c^cross) in seen:continue
        if cross and roads[i]['name'] in ('Cascade Trl','E Catskill Trl','W Read Ave'):continue
        heapq.heappush(pending,(cost+d,b,c^cross,path+[a]))
assert route and 4700<LineString(route).length<5100
print('Mountain Lake loop:',LineString(route).length)
# Two short fragments in the outer buffer connect only outside the extract.
excluded=[r for r in roads if (tuple(r['points'][0]),0) not in seen]
assert all(not LineString([(E+x,N-z) for x,z in r['points']]).intersects(town) for r in excluded)
roads=[r for r in roads if r not in excluded]
print('Roads:',len(roads),len({r['name'] for r in roads}),sum(LineString(r['points']).length for r in roads))
houses=[]
# Only position and footprint dimensions, no address or occupant attributes.
for offset in range(0,10000,1000):
    batch=json.load(open(get('buildings%s.json'%(offset or ''),ortho,'geometry=512500,4610500,517500,4614200&outFields=OBJECTID&resultOffset='+str(offset)+'&'+q)))
    for f in batch['features']:
        poly=Polygon(f['geometry']['rings'][0])
        if not poly.is_valid or poly.area<17 or not district.covers(poly.centroid):continue
        a,b,c,*_=poly.minimum_rotated_rectangle.exterior.coords
        dx,dy=b[0]-a[0],b[1]-a[1]
        x,z=local((a[0]+c[0])/2,(a[1]+c[1])/2)
        if abs(x+1.8)<8 and abs(z+5)<8:continue
        width,depth=round(hypot(dx,dy),1),round(hypot(c[0]-b[0],c[1]-b[1]),1)
        if min(width,depth)<2:continue
        houses.append([x,z,width,depth,round(atan2(dy,dx),4)])
    if not batch.get('exceededTransferLimit'):break
print('Houses:',len(houses))
lakes=[]
with rasterio.open(get('dem.tif',dem)) as d:
    for name,p in water:
        if not p.intersects(district):continue
        # Prefer the break in slope at the USGS hydro-flattened water level.
        level=float(next(d.sample([p.representative_point().coords[0]]))[0])
        window=from_bounds(*p.buffer(75).bounds,d.transform).round_offsets().round_lengths()
        data=d.read(1,window=window)
        regions,n=label(abs(data-level)<.06)
        mask=regions==np.bincount(regions.ravel())[1:].argmax()+1
        outline=max((shape(g) for g,v in shapes(mask.astype('uint8'), mask=mask, transform=d.window_transform(window)) if v==1),key=lambda a:a.area)
        if outline.area>p.area*.64 and outline.area<p.area*1.32: p=outline
        if p.geom_type!='Polygon':p=max(p.geoms,key=lambda g:g.area)
        lakes.append(dict(name={'Mountain Lk':'Mountain Lake','Gabriel Lk':'Gabriel Lake'}.get(name,name),points=pts(p.simplify(1.4).exterior),y=round(level-alt,2)))
    # The DEM contains one-metre *cells* with centers on half metres. Pair
    # adjacent pixels around each integer UTM vertex for a centered two-metre
    # box filter. Keep banks and drainage cuts. Roads get their own profile.
    x0,z0,x1,z1,step=-4000,-1840,1440,2096,2
    w,h=(x1-x0)//step+1,(z1-z0)//step+1
    r=step/2
    win=from_bounds(E+x0-r,N-z1-r,E+x1+r,N-z0+r,d.transform)
    assert d.crs.to_epsg()==26918 and d.res==(1.,1.)
    # GeoTIFF edges can differ by a fraction of a millimetre from an integer.
    # Round to the nearest pixel, never floor a row just below an integer.
    assert np.allclose(win.flatten(),np.rint(win.flatten()),atol=.001,rtol=0)
    data=d.read(1,window=rasterio.windows.Window(*map(round,win.flatten())))
    assert data.shape==(h*step,w*step) and data.min()>100 and data.max()<1000
    samples=data.reshape(h,step,w,step).mean(axis=(1,3))
    cm=np.rint((samples-alt)*100)
    assert cm.min()>=-32768 and cm.max()<=32767
    cm.astype('<i2').tofile(output/'height.bin')
print([(l['name'],len(l['points'])) for l in lakes])
# Preserve the planted composition in walking views. The project has already
# extracted local dominant crowns and regrowth from the USGS point cloud.
canopy=json.loads((Path(__file__).resolve().parents[2]/'Woodland context/Woodland canopy.json').read_text())
trees=[[x,-y,h,ratio,variant] for kind in ('crowns','understory') for x,y,h,ratio,variant in canopy[kind]]
save('town.json',dict(grid=[x0,z0,w,h,step],boundary=pts(town.simplify(2).exterior),roads=roads,route=route,houses=houses,lakes=lakes,canopy=trees))

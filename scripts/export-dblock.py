"""Regenerate dist/dblock.json from the demo DXF. Requires ezdxf."""
from pathlib import Path
import json
import ezdxf

ROOT = Path(__file__).resolve().parents[1]
cad = ezdxf.readfile(ROOT / "maps/D-block-level-601.8.dxf").modelspace()


def point(x, y):
    return {"x": round(x, 5), "y": round(y, 5)}


walls = [[point(e.dxf.start.x, e.dxf.start.y), point(e.dxf.end.x, e.dxf.end.y)]
         for e in cad.query('LINE[layer=="WALLS"]')]
areas = []
for e in cad.query("LWPOLYLINE"):
    areas.append({"kind": e.dxf.layer.split("_")[0].lower(),
                  "points": [point(x, y) for x, y in e.get_points("xy")]})
labels = [dict(point(e.dxf.align_point.x, e.dxf.align_point.y), name=e.dxf.text)
          for e in cad.query('TEXT[layer=="LABELS"]')]


def bounds(area):
    pts = area["points"]
    return tuple(f(p[k] for p in pts) for k, f in
                 [('x', min), ('y', min), ('x', max), ('y', max)])


# Extend the corridor centrelines through each open lobby to their intersection.
halls = [bounds(a) for a in areas if a['kind'] == 'corridor']
horizontal = sorted((b+d)/2 for a,b,c,d in halls if c-a > d-b)
vertical = sorted(set(round((a+c)/2, 5) for a,b,c,d in halls if c-a <= d-b))
south, north = horizontal
west, east = vertical
rows = {y: set(vertical) for y in horizontal}
cols = {x: set(horizontal) for x in vertical}
rooms, nodes, links = [], {}, []


def junction(x, y):
    pos = point(x, y)
    key = f"j-{pos['x']}-{pos['y']}"
    nodes[key] = dict(pos, id=key)
    return key


def openings(axis, fixed, lo, hi):
    # Subtract the DXF wall segments from this room face.
    along = 'y' if axis == 'x' else 'x'
    intervals = sorted((min(a[along], b[along]), max(a[along], b[along]))
                       for a,b in walls if a[axis] == b[axis] == fixed)
    cursor = lo
    for start, end in intervals:
        if start >= hi:
            break
        if end <= cursor:
            continue
        if start-cursor > .5:
            yield (cursor+start)/2
        cursor = max(cursor, end)
    if hi-cursor > .5:
        yield (cursor+hi)/2


for area in areas:
    if area['kind'] != 'room':
        continue
    a,b,c,d = bounds(area)
    name, = [l['name'] for l in labels if a < l['x'] < c and b < l['y'] < d]
    choices = []
    for axis,fixed,sign,lo,hi in [('x',a,-1,b,d),('x',c,1,b,d),('y',b,-1,a,c),('y',d,1,a,c)]:
        for mid in openings(axis, fixed, lo, hi):
            lines = vertical if axis == 'x' else horizontal
            for line in lines:
                length = (line-fixed)*sign
                if 0 < length <= 2:
                    door = (fixed, mid) if axis == 'x' else (mid, fixed)
                    landing = (line, mid) if axis == 'x' else (mid, line)
                    choices.append((length,door,landing,axis,line,mid))
    if not choices:
        raise ValueError(f'No corridor entrance for {name}')
    _,door,landing,axis,line,mid = min(choices)
    nodes[name] = dict(point(*door), id=name)
    rooms.append({"id":name,"name":name,"entrance":name})
    links.append([name,junction(*landing)])
    (cols if axis == 'x' else rows)[line].add(mid)

for y,xs in rows.items():
    ids = [junction(x,y) for x in sorted(xs)]
    links.extend(zip(ids,ids[1:]))
for x,ys in cols.items():
    ids = [junction(x,y) for y in sorted(ys)]
    links.extend(zip(ids,ids[1:]))
data = dict(version=1,id="D-block-601.8",walls=walls,areas=areas,labels=labels,
            nodes=list(nodes.values()),links=links,rooms=sorted(rooms,key=lambda r:r['id']))
(ROOT / 'dist/dblock.json').write_text(json.dumps(data,separators=(',',':'))+'\n')

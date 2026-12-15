"""Rig a neutral standing, unantlered whitetail with separate legs, in Blender 5.3.

blender -b --factory-startup --python-exit-code 1 -P 'Reference/Rig deer.py' -- \
    path/to/standing.glb path/to/rigged.glb [--blend path/to/working.blend]

Use --heading 90 if the source faces glTF +X or --heading 0 for +Z. Omit for
principal-axis detection. Use --fit landmarks.json to override detected pivots
(e.g. {"Poll":[0,1.29,0.62]}). Landmarks are in metres, +Y up, +Z forward,
+X anatomical left. --report writes normalized bone coordinates for retouching.
Input is a rest GLB or FBX with its textures embedded. The original is retained. --triangles sets an optional
web triangle budget after the high-resolution working .blend is saved. Use
--jpeg 90 for a web copy with compact textures.
"""
import argparse
import json
import math
from pathlib import Path
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

V = Vector
TAU = 2*math.pi
FPS = 60
C = Matrix.Rotation(math.pi/2, 4, 'X')
CI = C.inverted()
I = Matrix.Identity(4)
LIMBS = ('FL','FR','HL','HR')


def smooth(x):
    t = np.clip(x,0,1)
    return t*t*(3-2*t)


def sample(mesh):
    v = np.empty(3*len(mesh.vertices),dtype=np.float32)
    mesh.vertices.foreach_get('co',v)
    return v.reshape(-1,3)


def load_source(path, heading, withers):
    # Bake original node transforms once, including mirrors. Keep every
    # material, image, UV seam and point colour on the source.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if path.suffix.lower()=='.fbx':
        bpy.ops.wm.fbx_import(filepath=str(path.resolve()),use_anim=False,import_subdivision=False,use_custom_normals=False)
    else:
        bpy.ops.import_scene.gltf(filepath=str(path))
    for image in bpy.data.images:
        if image.source=='FILE':
            print('Source image',image.name,tuple(image.size),image.colorspace_settings.name)
            if not image.has_data or min(image.size)<1:
                raise ValueError(f'Missing or unlinked texture {image.name!r}')
            if not image.packed_file:
                image.pack()
    objects = [o for o in bpy.context.scene.objects if o.type=='MESH' and len(o.data.vertices)]
    if not objects:
        raise ValueError('No mesh geometry in deer file')
    original = [(o,CI @ o.matrix_world) for o in objects]
    for o,transform in original:
        if o.data.users>1:
            o.data = o.data.copy()
        o.animation_data_clear()
        o.parent = None
        o.matrix_world = I
        o.modifiers.clear()
        o.vertex_groups.clear()
        o.data.transform(transform)
        if path.suffix.lower()=='.fbx':
            # Meshy exports flat quad normals on a continuous pelt.
            for polygon in o.data.polygons:
                polygon.use_smooth=True
            sharp = o.data.attributes.get('sharp_edge')
            if sharp is not None:
                o.data.attributes.remove(sharp)
        if transform.to_3x3().determinant()<0:
            o.data.flip_normals()
    for ob in list(bpy.context.scene.objects):
        if ob not in objects:
            bpy.data.objects.remove(ob,do_unlink=True)
    data = np.vstack([sample(o.data) for o in objects])
    if heading is None:
        _,vectors = np.linalg.eigh(np.cov(data[:,[0,2]].T))
        direction = vectors[:,-1]
        projection = data[:,[0,2]] @ direction
        high = data[:,1]>np.quantile(data[:,1],.85)
        if np.median(projection[high])<np.median(projection):
            direction = -direction
        yaw = math.atan2(*direction)
    else:
        yaw = math.radians(heading)
    rotate = Matrix.Rotation(-yaw,4,'Y')
    p = data @ np.array(rotate.to_3x3()).T
    x,y,z = p.T
    # Select shin samples above the feet, so the middle of the four supports
    # locates the origin regardless of head height and tail length.
    floor = y.min()
    shins = (y>floor+.06*np.ptp(y)) & (y<floor+.26*np.ptp(y))
    if shins.sum()<16:
        raise ValueError('Need four separate standing legs, no platform or object under feet')
    cx = np.mean(np.quantile(x[shins],[.06,.94]))
    cz = np.mean(np.quantile(z[shins],[.06,.94]))
    torso = np.abs(z-cz)<.21*np.ptp(z)
    scale = withers / (np.quantile(y[torso],.992)-floor)
    offset = V((-float(cx),-float(floor),-float(cz)))
    transform = C @ Matrix.Scale(float(scale),4) @ Matrix.Translation(offset) @ rotate
    for o in objects:
        o.data.transform(transform)
        o.data.update()
    print('Source glTF heading:',round(math.degrees(yaw),2),'deg. Scale:',round(scale,5))
    return objects


def positions(obj):
    v = sample(obj.data)
    return np.stack((v[:,0],v[:,2],-v[:,1]),axis=1).astype(float)


def landmarks(p,overrides):
    # Height slices follow the animal's actual cannon, fetlock and hoof.
    x,y,z = p.T
    head = (y>1.015)&(z>.35)
    if not head.any():
        raise ValueError('Head not found at front of standing animal. Supply --heading in degrees')
    front = np.quantile(z[head],.998)
    nose = head & (z>front-.058) & (np.abs(x)<.10)
    if not nose.any():
        raise ValueError('Cannot find muzzle. Check orientation and optional --heading')
    mouth = [float(np.median(x[nose])),float(np.quantile(y[nose],.35)),front-.007]
    j = {}
    def add(name,point):
        j[name] = V(overrides.get(name,point))
        return j[name]
    add('Body',(0,.808,-.34))
    add('Chest',(0,.80,.05))
    add('Neck',(0,.782,.307))
    add('Muzzle',mouth)
    m = j['Muzzle']
    add('Poll',(m.x*.45,m.y+.09,m.z-.306))
    h = j['Poll']
    add('Throat',j['Neck'].lerp(h,.49)+V((0,-.024,.042)))
    add('Jaw',h.lerp(m,.49)+V((0,-.027,0)))
    add('Tail',(0,.864,np.quantile(z[(y>.72)&(y<.95)],.012)+.046))
    for s,label in ((1,'L'),(-1,'R')):
        add('Ear_'+label,h+V((s*.074,.088,-.013)))
    for leg in LIMBS:
        hind = leg.startswith('H')
        s = 1 if leg.endswith('L') else -1
        region = (z<0 if hind else z>=0) & (x*s>=0) & (y<.5)
        if region.sum()<8:
            raise ValueError('Missing distinct leg '+leg+'. Check heading and neutral stance.')
        sole = region & (y<y[region].min()+.034)
        heel = np.median(p[sole],axis=0)
        def atheight(y0, fallback):
            section = region & (abs(y-y0)<.042)
            return float(np.median(z[section])) if section.sum() else fallback
        foot = add(leg+'_Hoof',(heel[0],float(y[region].min()),heel[2]+.008))
        x0,z0 = foot.x,foot.z
        joint = add(leg+'_Pastern',(x0,.105,atheight(.11,z0-.05)))
        knee = atheight(.32,joint.z)
        add(leg+'_Hock',(x0,.284 if hind else .323,knee-.022 if hind else knee+.018))
        add(leg+'_Knee',(x0,.515 if hind else .56,
                         atheight(.454,knee+.06 if hind else knee-.06)+(.057 if hind else -.072)))
        add(leg+'_Upper',(x0*.92,.817 if hind else .802,-.35 if hind else .32))
    if set(overrides)-j.keys():
        raise ValueError(f'Unknown joints: {set(overrides)-j.keys()}')
    return j


def skeleton(j):
    rig = bpy.data.objects.new('Whitetail',bpy.data.armatures.new('Whitetail'))
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    rig.show_in_front = True
    rig.data.display_type = 'STICK'
    bpy.ops.object.mode_set(mode='EDIT')
    def bone(name,parent,end):
        b = rig.data.edit_bones.new(name)
        b.head = C @ j[name]
        b.tail = C @ (j[end] if isinstance(end,str) else V(end))
        if parent:
            b.parent = rig.data.edit_bones[parent]
            b.use_connect = (b.parent.tail-b.head).length < .00005
        b.align_roll(V((1,0,0)))
    bone('Body',None,'Chest')
    bone('Chest','Body','Neck')
    bone('Neck','Chest','Throat')
    bone('Throat','Neck','Poll')
    bone('Poll','Throat','Muzzle')
    bone('Muzzle','Poll',j['Muzzle']+V((0,0,.045)))
    bone('Jaw','Poll',j['Muzzle']+V((0,-.035,0)))
    bone('Tail','Body',j['Tail']+V((0,-.14,-.11)))
    for label,s in (('L',1),('R',-1)):
        name = 'Ear_'+label
        bone(name,'Poll',j[name]+V((.115*s,.102,-.073)))
    for leg in LIMBS:
        chain = [leg+'_'+part for part in ('Upper','Knee','Hock','Pastern','Hoof')]
        parent = 'Body' if leg.startswith('H') else 'Chest'
        for name,child in zip(chain,chain[1:]):
            bone(name,parent,child)
            parent = name
        toe = chain[-1]
        bone(toe,parent,j[toe]+V((0,0,.045)))
    bpy.ops.object.mode_set(mode='OBJECT')
    return rig


def skin(o,rig,j):
    # Partition of unity from smooth anatomical masks. Long sleeves straddle
    # elbow, stifle, hock, wrist and pastern rather than splitting at a seam.
    p = positions(o)
    n = len(p)
    x,y,z = p.T
    neck,head,mouth = (j[k] for k in ('Neck','Poll','Muzzle'))
    groups = {}
    chest = smooth((z+.225)/.45)
    groups['Body'] = 1-chest
    groups['Chest'] = chest
    def paint(key,weight):
        for k in groups:
            groups[k] *= 1-weight
        groups[key] = weight
    for leg in LIMBS:
        a,b,c,d,f = (j[leg+'_'+k] for k in ('Upper','Knee','Hock','Pastern','Hoof'))
        hind = leg.startswith('H')
        side = 1 if leg.endswith('L') else -1
        center = np.interp(y,[f.y,d.y,c.y,b.y,a.y],[f.z,d.z,c.z,b.z,a.z])
        width = .118 if hind else .091
        base = smooth((a.y+.043-y)/.372)*smooth((x*side-.012)/.084)
        base *= smooth((width+.12-np.abs(z-center))/.136)
        mask = ((x*side>=0)&(z<0 if hind else z>=0)).astype(float)
        upper = smooth((y-.438)/.146)
        influence = base*upper + mask*(1-upper)
        paint(leg+'_Upper',influence)
        for name,joint,rng in [('Knee',b,.172),('Hock',c,.093),('Pastern',d,.07)]:
            previous = {'Knee':'Upper','Hock':'Knee','Pastern':'Hock'}[name]
            w = smooth((joint.y+.5*rng-y)/rng) * groups[leg+'_'+previous]
            groups[leg+'_'+previous] -= w
            groups[leg+'_'+name] = w
    tail = j['Tail']
    # The drooping tail is separated from the rump by only a centimetre.
    # Follow that gap. Keep the whole white tip together on takeoff.
    root = smooth((y-tail.y+.10)/.115)
    taper = smooth((tail.z+.027-z-.009*root)/(.021+.046*root))
    width = smooth((.087-np.abs(x)-.026*root)/.024)
    paint('Tail', taper*width*smooth((y-.52)/.07)*smooth((tail.y+.065-y)/.068))
    axis = np.array(head-neck)
    u = (p-np.array(neck)) @ axis / (axis@axis)
    influence = smooth((z-neck.z+.105)/.2)*smooth((u-.12)/.35)
    paint('Neck',influence)
    paint('Throat',smooth((u-.31)/.4)*smooth((z-neck.z+.086)/.182))
    # Keep antlers, ears and facial details rigid with the skull. Give the
    # throat an overlapping wedge below the jaw to distribute head pitch.
    mask = smooth((y-head.y+.155+.55*(z-head.z))/.153)*smooth((z-neck.z)/.188)
    paint('Poll',mask)
    progress = (z-head.z)/(mouth.z-head.z)
    lower = head.y+(mouth.y-head.y)*progress
    paint('Jaw',smooth((progress-.4)/.32)*smooth((lower-y-.009)/.042)*mask)
    for side,s in [('L',1),('R',-1)]:
        pos = j['Ear_'+side]
        w = (smooth(((x-pos.x)*s+.008)/.056)*smooth((y-pos.y+.039)/.069)*
             smooth((pos.z+.097-z)/.097)*smooth((pos.y+.227-y)/.085))
        paint('Ear_'+side,w)
    # Limit to four influences, then normalize and quantize in 1/255 steps.
    # Batch Blender groups by value so this scales to high-poly UV seams.
    keys = list(groups)
    a = np.column_stack(list(groups.values()))
    # Diffuse across shared skin edges at shoulders, thighs and neck folds.
    # Preserve hooves and lower leg rolls, and never cross the gap between
    # separate limbs or between the tail and the rump.
    edges = np.empty(2*len(o.data.edges),dtype=np.int32)
    o.data.edges.foreach_get('vertices',edges)
    links = edges.reshape((-1,2))
    u,v = np.concatenate((links, links[:,::-1])).T
    deg = np.bincount(u,minlength=n).clip(min=1)[:,None]
    flow = smooth((y-.36)/.105)*(.85-.55*smooth((y-1.05)/.2))
    for _ in range(5):
        neighbours = np.zeros_like(a)
        np.add.at(neighbours,u,a[v])
        a += (neighbours/deg-a)*flow[:,None]
    biggest = np.argpartition(a,-4,axis=1)[:,-4:]
    weights = np.take_along_axis(a,biggest,axis=1)
    weights = np.rint(255*weights/np.maximum(weights.sum(axis=1,keepdims=True),1e-8)).astype(int)
    weights[np.arange(n),np.argmax(weights,axis=1)] += 255-weights.sum(axis=1)
    for idx,name in enumerate(keys):
        vertices,columns = np.where(biggest==idx)
        amounts = weights[vertices,columns]
        group = o.vertex_groups.new(name=name)
        for amount in np.unique(amounts):
            if amount>0:
                group.add(vertices[amounts==amount].tolist(),float(amount)/255,'REPLACE')
    o.parent = rig
    o.modifiers.new('Whitetail skin','ARMATURE').object = rig


def branching_antlers(rig,j):
    # One extra draw for the buck. Keep the rack a separate mesh so the
    # viewer can share the doe's skinned geometry with the whole herd.
    vertices,faces,colours = [],[],[]
    def tine(points,sign):
        points = [(j['Poll']+V((x*sign,y,z)),r) for x,y,z,r in points]
        steps = 12
        for i,(p,r) in enumerate(points):
            axis = (points[min(i+1,len(points)-1)][0]-points[max(i-1,0)][0]).normalized()
            across = axis.cross(V((1,0,0))).normalized()
            side = axis.cross(across)
            start = len(vertices)
            for k in range(steps):
                angle = TAU*k/steps
                vertices.append(C @ (p+(math.cos(angle)*across+math.sin(angle)*side)*r))
                a = min(1,max(0,(p.y-j['Poll'].y-.15)/.31))
                shade = (.92+.08*math.cos(5*angle))
                colours.append(((.195+.46*a)*shade,(.124+.39*a)*shade,(.065+.27*a)*shade,1))
                if i:
                    u = start+k
                    w = start+(k+1)%steps
                    faces.append((u-steps,w-steps,w,u))
            if not i:
                faces.append(tuple(reversed(range(start,start+steps))))
            if i==len(points)-1:
                faces.append(tuple(range(start,start+steps)))
    for s in (-1,1):
        tine([(.047,.083,.055,.021),(.056,.133,.036,.018),(.056,.138,.037,.026),
              (.059,.146,.032,.025),(.075,.191,-.011,.019),(.128,.24,-.064,.019),
              (.188,.28,-.084,.019),(.237,.305,-.066,.017),(.262,.328,-.012,.014),
              (.272,.34,.071,.012),(.258,.355,.148,.009),(.218,.366,.219,.001)],s)
        tine([(.075,.189,-.014,.013),(.064,.227,.027,.011),(.065,.271,.052,.008),
              (.059,.302,.087,.001)],s)
        tine([(.185,.279,-.083,.015),(.189,.357,-.099,.013),(.18,.434,-.081,.01),
              (.159,.503,-.044,.001)],s)
        tine([(.259,.323,-.019,.013),(.259,.383,-.007,.012),(.246,.44,.006,.008),
              (.221,.467,.031,.001)],s)
        tine([(.266,.342,.082,.009),(.268,.39,.082,.006),(.257,.437,.104,.001)],s)
    mesh = bpy.data.meshes.new('Antler beams')
    mesh.from_pydata(vertices,[],faces)
    mesh.update()
    for polygon in mesh.polygons:
        polygon.use_smooth = True
    col = mesh.color_attributes.new(name='Antler colour',type='FLOAT_COLOR',domain='POINT')
    for item,rgba in zip(col.data,colours):
        item.color = rgba
    material = bpy.data.materials.new('Bone and velvet')
    material.diffuse_color = (.88,.855,.83,1.)
    material.roughness = .78
    mesh.materials.append(material)
    obj = bpy.data.objects.new('Antlers',mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.vertex_groups.new(name='Poll').add(list(range(len(vertices))),1,'REPLACE')
    obj.parent = rig
    obj.modifiers.new('Rack follows skull','ARMATURE').object = rig


def shift(v):
    return Matrix.Translation(v)


def around(p,rotation):
    return shift(p) @ rotation @ shift(-p)


def rx(x):
    return Matrix.Rotation(float(x),4,'X')


def ry(y):
    return Matrix.Rotation(float(y),4,'Y')


def rz(z):
    return Matrix.Rotation(float(z),4,'Z')


def align(a,b,new_a,new_b):
    """Rigid transform preserving bone length and avoiding axial twist."""
    rot = (b-a).rotation_difference(new_b-new_a).to_matrix().to_4x4()
    return shift(new_a) @ rot @ shift(-a)


def joint(a,b,c,p,q,positive):
    """Two-link IK, bending toward the appropriate side of a sagittal plane."""
    reach = q-p
    distance = max(.00001,reach.length)
    l1,l2 = (b-a).length,(c-b).length
    b0 = (l1*l1-l2*l2+distance*distance)/(2*distance)
    h = math.sqrt(max(0,l1*l1-b0*b0))
    forward = reach.cross(V((1,0,0))).normalized()
    return p+reach*(b0/distance)+forward*(h if positive else -h)


def stance(phase,bound):
    # One normalized stride. Flat support travels at exactly the ground
    # speed. A cubic swing matches velocities at lift-off and touchdown.
    distance,duty,high = (1.67,.246,.255) if bound else (.83,.57,.108)
    half = duty*distance*.5
    if phase<duty:
        return half-phase*distance,0.,0.,0.
    u = (phase-duty)/(1-duty)
    height = math.sin(math.pi*u)
    curve = u*u*(3.-2*u)
    forward = -half+2*half*curve-(1-duty)*distance*u*(1-u)*(1-2*u)
    hoof = height*((.375 if bound else .27)+(.665 if bound else .455)*math.cos(math.pi*u))
    cannon = (.37 if bound else .20)*height*math.sin((u-.26)*TAU)
    return forward,high*height**(1.28 if bound else 1.6),hoof,cannon


def grazing(j,base,angle,sway):
    # Lower by flexing the base and throat separately while the skull
    # counter-rotates. Solve the muzzle endpoint at grass height.
    a,b,c,m = [j[k] for k in ('Neck','Throat','Poll','Muzzle')]
    start = base @ a
    extent = (m-c).length
    # Measure from vertical down in the sagittal plane.
    angle0 = math.atan2((m-c).z,-(m-c).y)
    head = rx(angle0-angle)
    radius = .944*((b-a).length+(c-b).length)
    end_y = .044+extent*math.cos(angle)
    reach = math.sqrt(max(.001,radius*radius-(start.y-end_y)**2))
    target = V((start.x,end_y,start.z+reach))
    bend = joint(a,b,c,start,target,True)
    side = around(start,ry(sway))
    return (side @ align(a,b,start,bend), side @ align(b,c,bend,target),
            side @ shift(target) @ head @ shift(-c))


def pose(j,mode,t):
    cycle = TAU*t
    sin,cos = math.sin,math.cos
    walk,bound,graze,alert = (mode==k for k in ('Walk','Bound','Graze','Alert'))
    breath = sin(cycle*(2 if mode=='Idle' else 1))
    dx,pitch,bob,roll = 0.,0.,0.,0.
    if walk:
        dx = .011*sin(cycle)
        bob = -.042+.012*cos(2*cycle+.94)
        roll = .017*sin(cycle)
    if bound:
        # Hind limbs launch near phase 0.30, forelimbs catch near 0.5.
        pitch = -.103*sin(cycle)
        bob = -.056+.152*((1+cos(cycle-2.45))*.5)**3+.051*((1+cos(cycle-5.65))*.5)**6
    if graze:
        pitch = .053
        bob = -.011
    hip = V((0,.798,0))
    body = shift((dx,bob,0)) @ around(hip,rx(pitch)@rz(roll))
    arch = (.022*sin(cycle-.5) if bound else .008*breath)
    chest = body @ around(j['Chest'],rx(arch)@ry(.012*cos(cycle) if walk else 0))
    targets = {}
    # Determine the maximum feasible trunk height before solving the leg IK.
    # One or more planted legs can limit the upward phase during a bound.
    max_bob = 0.
    for leg in LIMBS:
        front = leg.startswith('F')
        a,b,c,d,f = [j[leg+'_'+k] for k in ('Upper','Knee','Hock','Pastern','Hoof')]
        phase = t+(0 if leg.endswith('R') else (.046 if bound else .5))+(0 if not front else (.41 if bound else .76))
        forward,lift,hoof,cannon = stance(phase%1,bound) if walk or bound else (0.,0.,0.,0.)
        toe = V((f.x,lift,f.z+forward))
        ankle = toe+rx(hoof) @ (d-f)
        max_len = (b-a).length+(c-b).length+(d-c).length-.001
        separation = ((chest if front else body) @ a)-ankle
        max_bob = min(max_bob,math.sqrt(max(.001,max_len**2-separation.x**2-separation.z**2))-separation.y)
        targets[leg] = (a,b,c,d,f,toe,ankle,cannon)
    body = shift((0,max_bob,0)) @ body
    chest = shift((0,max_bob,0)) @ chest
    result = {'Body':body,'Chest':chest}
    for leg,(a,b,c,d,f,toe,ankle,cannon) in targets.items():
        hind = leg.startswith('H')
        base = (body if hind else chest) @ a
        lower = (ankle-base).normalized()
        # The cannon follows the roll of the hoof until extra extension
        # is required. Clamp the hock angle to the feasible two-link cone.
        ref = rx(cannon) @ (d-c)
        dist = (ankle-base).length
        radius = (d-c).length
        maximum = (b-a).length+(c-b).length-.0003
        limit = math.acos(np.clip((dist**2+radius**2-maximum**2)/(2*dist*radius),-1.,1.))
        if ref.angle(lower)>limit:
            ref = lower.slerp(ref.normalized(),limit/ref.angle(lower))*radius
        hock = ankle-ref
        knee = joint(a,b,c,base,hock,hind)
        for part,rest,tip,origin,target in [('Upper',a,b,base,knee),('Knee',b,c,knee,hock),
                                             ('Hock',c,d,hock,ankle),('Pastern',d,f,ankle,toe)]:
            result[leg+'_'+part] = align(rest,tip,origin,target)
        result[leg+'_Hoof'] = result[leg+'_Pastern']
    if graze:
        neck,throat,skull = grazing(j,chest,.064+.046*sin(2*cycle),.062*sin(cycle))
    else:
        stretch = (-.128 if alert else .011)+.009*breath
        if walk: stretch += .041*sin(2*cycle+.28)
        if bound: stretch += .105*cos(cycle-.22)
        look = (.088 if alert else .035)*sin(cycle)
        neck = chest @ around(j['Neck'],ry(.39*look)@rx(.57*stretch))
        throat = neck @ around(j['Throat'],ry(.27*look)@rx(.43*stretch))
        skull = throat @ around(j['Poll'],ry(.34*look)@rx(-stretch*.51+.013*cos(cycle)))
    result.update(Neck=neck,Throat=throat,Poll=skull,Muzzle=skull)
    jaw = .054*(1+sin(cycle*3)) if graze else 0.
    result['Jaw'] = skull @ around(j['Jaw'],rx(jaw)@rz(.012*cos(3*cycle) if graze else 0))
    for label,s in (('L',1),('R',-1)):
        flick = max(0.,sin(2*cycle+s*1.4))**10
        swivel = .08*breath+.31*flick
        result['Ear_'+label] = skull @ around(j['Ear_'+label],ry(swivel*s)@rz(s*(.27 if alert else .068*flick)))
    flag = 1.69+.092*cos(cycle) if bound else .15 if alert else 0.
    twitch = .085*sin(cycle)+.37*max(0.,sin(cycle+.91))**18
    result['Tail'] = body @ around(j['Tail'],ry(twitch)@rx(flag))
    return result


def animate(rig,j):
    scene = bpy.context.scene
    scene.render.fps = FPS
    rig.animation_data_create()
    rests = {b.name:b.matrix_local.copy() for b in rig.data.bones}
    inverse = {name:m.inverted() for name,m in rests.items()}
    for mode,duration in [('Idle',4),('Walk',1),('Graze',2),('Alert',2),('Bound',.5)]:
        frames = int(duration*FPS)
        action = bpy.data.actions.new(name=mode)
        action.use_fake_user = True
        rig.animation_data.action = action
        previous = {}
        for frame in range(frames+1):
            transforms = pose(j,mode,frame/frames)
            for bone in rig.pose.bones:
                name = bone.name
                t = transforms[name]
                if bone.parent:
                    t = transforms[bone.parent.name].inverted() @ t
                basis = inverse[name] @ C @ t @ CI @ rests[name]
                quat = basis.to_quaternion()
                if name in previous: quat.make_compatible(previous[name])
                previous[name] = quat.copy()
                bone.rotation_mode = 'QUATERNION'
                bone.rotation_quaternion = quat
                bone.keyframe_insert('rotation_quaternion',frame=frame,group=name)
                if name=='Body':
                    bone.location = basis.to_translation()
                    bone.keyframe_insert('location',frame=frame,group=name)
        # Each key is a sampled rotation. Avoid cubic overshoot at footfalls.
        for layer in action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    for curve in bag.fcurves:
                        for key in curve.keyframe_points:
                            key.interpolation = 'LINEAR'
        print('Clip',action.name,'duration',duration)
    rig.animation_data.action = None
    for bone in rig.pose.bones:
        bone.matrix_basis = I
    scene.frame_start,scene.frame_end = 0,4*FPS
    scene.frame_set(0)


def web_geometry(objects,budget):
    count = sum(len(o.data.loop_triangles) for o in objects)
    print('Source triangles:',count)
    if not budget or count<=budget:
        return
    # Decimate only the web model. Preserve the complete sculpt and skin in
    # the optional working file, and keep the little antler mesh unchanged.
    for o in objects:
        if len(o.data.loop_triangles)<500:
            continue
        bpy.context.view_layer.objects.active = o
        mod = o.modifiers.new('Mobile triangle budget','DECIMATE')
        mod.ratio = budget/count
        mod.use_collapse_triangulate = True
        o.modifiers.move(len(o.modifiers)-1,0)
        bpy.ops.object.modifier_apply(modifier=mod.name)
    print('Web triangles:',sum(len(o.data.loop_triangles) for o in objects))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('source',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--blend',type=Path)
    parser.add_argument('--report',type=Path)
    parser.add_argument('--fit',type=Path)
    parser.add_argument('--heading',type=float)
    parser.add_argument('--withers',type=float,default=1.035)
    parser.add_argument('--no-antlers',action='store_true')
    parser.add_argument('--max-texture',type=int,default=None)
    parser.add_argument('--jpeg',type=int,default=None)
    parser.add_argument('--triangles',type=int,default=None)
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:])
    if not bpy.app.background:
        parser.error('Run Blender in background mode for an isolated scene')
    if args.output.resolve()==args.source.resolve() or args.output.suffix.lower()!='.glb':
        parser.error('The destination must be a separate .glb')
    files = [p.resolve() for p in (args.source,args.output,args.blend,args.report,args.fit) if p]
    if len(files)!=len(set(files)):
        parser.error('Use different file paths for the input, output, blend, fit and report files.')
    if args.max_texture is not None and args.max_texture<256:
        parser.error('Texture limit must be at least 256 pixels.')
    if args.jpeg is not None and not 1<=args.jpeg<=100:
        parser.error('JPEG quality must be in 1–100.')
    if args.triangles is not None and args.triangles<3000:
        parser.error('The web mesh budget must be at least 3,000 triangles.')
    for path in (args.output,args.report,args.blend):
        if path:
            path.parent.mkdir(exist_ok=True,parents=True)
    objects = load_source(args.source,args.heading,args.withers)
    p = np.vstack([positions(o) for o in objects])
    j = landmarks(p,json.loads(args.fit.read_text()) if args.fit else {})
    print('Bounds',p.min(axis=0),p.max(axis=0))
    for k,v in j.items():
        print(k,tuple(round(a,3) for a in v))
    if args.report:
        args.report.write_text(json.dumps({k:[round(a,6) for a in v] for k,v in j.items()},indent=2)+'\n')
    rig = skeleton(j)
    for o in objects:
        skin(o,rig,j)
    if not args.no_antlers:
        branching_antlers(rig,j)
    animate(rig,j)
    if args.blend:
        bpy.ops.wm.save_as_mainfile(filepath=str(args.blend.resolve()))
    web_geometry(objects,args.triangles)
    if args.max_texture:
        for image in bpy.data.images:
            if image.source=='FILE' and max(image.size)>args.max_texture:
                ratio = args.max_texture/max(image.size)
                image.scale(*(max(1,round(k*ratio)) for k in image.size))
    bpy.ops.export_scene.gltf(filepath=str(args.output.resolve()),export_format='GLB',
        export_animation_mode='ACTIONS',export_anim_single_armature=True,
        export_frame_range=False,export_force_sampling=True,export_yup=True,
        export_optimize_animation_size=True,export_skins=True,export_animations=True,
        export_image_format='JPEG' if args.jpeg else 'AUTO',
        export_jpeg_quality=args.jpeg or 95,export_image_quality=args.jpeg or 95,
        export_vertex_color='ACTIVE')


if __name__=='__main__':
    main()

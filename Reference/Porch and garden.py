"""Photo-based timberwork for the covered porch, picnic table and garden seats.

Plan coordinates are in appraisal feet and heights in absolute meters.
"""

# Deck end, as seen facing the landing. The stair opening is on the yard side.
deck_stair_y0, deck_stair_y1 = 31.65, 35.50

def patio_step(number, xa, xb, ya, yb, top, finish):
    # Photo 734C4F19, looking up the steps: image-left is +X and image-down
    # runs toward the patio (+Y). Tread and riser each use their own
    # perspective-corrected strip of the owner's photo, in a packed atlas.
    width,run=xb-xa,yb-ya
    if number==1:
        outlines=[[(.025,.015),(.974,0),(1,.14),(.991,.81),(.973,.97),
                   (.65,.987),(.49,1),(.33,.987),(.18,.995),(.017,.963),(0,.81),(.006,.18)]]
        top_band,nose_band=(4,156),(164,235)
    else:
        # Two individual chunks meet at the naturally jagged line through
        # the coarse aggregate. The joint continues down the front face.
        seam=[(.665,.006),(.647,.18),(.605,.33),(.587,.48),
              (.577,.55),(.546,.73),(.548,.79),(.526,.993)]
        left=[(.029,.024),(.28,.008)]+[(u-.0012,t) for u,t in seam]
        left.extend([(.436,.983),(.377,.995),(.267,.984),(.059,1),(0,.895),(.009,.56),(.002,.19)])
        right=[(u+.0017,t) for u,t in reversed(seam)]
        right.extend([(.855,0),(.942,.016),(.969,.115),(.957,.187),
                      (1,.318),(.991,.564),(1,.817),(.973,.916),(.940,.990),(.733,.981)])
        outlines=[left,right]
        top_band,nose_band=(244,406),(415,502)

    verts=[];faces=[]
    for piece,outline in enumerate(outlines):
        start=len(verts);n=len(outline)
        cu=sum(u for u,t in outline)/n;ct=sum(t for u,t in outline)/n
        # The lower right fragment sits a few millimetres below the left.
        surface=top-piece*.003
        for inset,h in ((.006,surface-.133),(0,surface-.118),(0,surface-.010),(.002,surface)):
            for u,t in outline:
                du=(cu-u)*width*ft;dt=(ct-t)*run*ft
                length=max(.001,math.hypot(du,dt))
                verts.append(pos(xb-width*u-inset*du/(length*ft),
                                 ya+run*t+inset*dt/(length*ft),h))
        faces.append(tuple(start+i for i in reversed(range(n))))
        for row in range(3):
            for i in range(n):
                a=start+row*n+i;b=start+row*n+(i+1)%n
                faces.append((a,b,b+n,a+n))
        faces.append(tuple(start+3*n+i for i in range(n)))
    slab=mesh('Patio steps · aged slab '+str(number),verts,faces,finish,deck,True)
    uv=slab.data.uv_layers.new(name='Photographed stone treads and risers')
    for face in slab.data.polygons:
        points=[local(slab.data.vertices[i].co) for i in face.vertices]
        span_x=max(x for x,y,h in points)-min(x for x,y,h in points)
        span_y=max(y for x,y,h in points)-min(y for x,y,h in points)
        horizontal=abs(face.normal.z)>.72
        band=top_band if horizontal else nose_band
        for li,(x,y,h) in zip(face.loop_indices,points):
            u=(xb-x)/width
            if horizontal:
                t=(y-ya)/run
            else:
                if span_y>span_x:
                    # Sample the end grain at the same scale as the front face.
                    u=.34+(y-ya)/width
                t=(top-(main+h))/.133
            u=max(0,min(1,u));t=max(0,min(1,t))
            uv.data[li].uv=((4.5+503*u)/512,1-(band[0]+.5+(band[1]-band[0])*t)/512)

class Timberwork:
    """Join individual saw-cut members into one mesh with grain along each board."""
    def __init__(self, name, material, collection):
        self.name, self.material, self.collection = name, material, collection
        self.vertices, self.faces, self.face_uvs = [], [], []

    def member(self, start, end, width, depth):
        a, b = Vector(pos(*start)), Vector(pos(*end))
        length = (b-a).length
        along = (b-a).normalized()
        across = along.cross(Vector((0, 0, 1)))
        if across.length < .01:
            across = Vector((-co, si, 0))
        across.normalize()
        normal = along.cross(across)
        # Planed cedar has eased long edges. Even a narrow bevel gives the
        # sun a real face to catch along a rail, a deck plank or a table slat.
        half_w, half_d = width/2, depth/2
        bevel = min(.0032, min(width, depth)*.09)
        section = [(-half_w+bevel,-half_d),(half_w-bevel,-half_d),
                   (half_w,-half_d+bevel),(half_w,half_d-bevel),
                   (half_w-bevel,half_d),(-half_w+bevel,half_d),
                   (-half_w,half_d-bevel),(-half_w,-half_d+bevel)]
        corners = [across*w + normal*d for w,d in section]
        first = len(self.vertices)
        self.vertices.extend(tuple(p+t) for p in (a,b) for t in corners)
        offset = (math.sin(first+1)*43758.5453) % 1
        count = len(corners)
        for face in (tuple(reversed(range(count))), tuple(range(count,2*count))):
            self.faces.append(tuple(first+i for i in face))
            points = [Vector(self.vertices[first+i])-a for i in face]
            self.face_uvs.append([(offset+p.dot(across)/2, p.dot(normal)/.30) for p in points])
        # Unwrap the grain continuously over each rounded corner.
        perimeter = 0.
        for i in range(count):
            j = (i+1)%count
            edge = (corners[j]-corners[i]).length
            self.faces.append(tuple(first+k for k in (i,j,j+count,i+count)))
            u0,u1 = offset,offset+length/2.6
            v0,v1 = offset+perimeter/.36,offset+(perimeter+edge)/.36
            self.face_uvs.append([(u0,v0),(u0,v1),(u1,v1),(u1,v0)])
            perimeter += edge

    def finish(self):
        obj = mesh(self.name, self.vertices, self.faces, self.material, self.collection)
        uv = obj.data.uv_layers.new(name='Grain along member')
        for polygon, coords in zip(obj.data.polygons, self.face_uvs):
            for loop, value in zip(polygon.loop_indices, coords):
                uv.data[loop].uv = value
        return obj


def sawn_guard(boards, start, end, newels=(True, True)):
    """A cedar cap laid flat on edgewise rails and upright square balusters."""
    ax, ay, az = start
    bx, by, bz = end
    for height, width, depth in ((.125,.0381,.0889), (.887,.0381,.0889), (.95,.0889,.0381)):
        boards.member((ax,ay,az+height),(bx,by,bz+height),width,depth)
    spaces = math.ceil(math.hypot(bx-ax,by-ay)*ft/.142)
    for i in range(spaces+1):
        joint = i in (0, spaces)
        if (i == 0 and not newels[0]) or (i == spaces and not newels[1]):
            continue
        t = i/spaces
        x, y, z = ax+(bx-ax)*t, ay+(by-ay)*t, az+(bz-az)*t
        size = .0889 if joint else .0381
        boards.member((x,y,z+(-.09 if joint else .166)),
                      (x,y,z+(.931 if joint else .845)),size,size)


def porch_structure(cedar):
    frame = Timberwork('Porch · deck boards, posts and guardrails', cedar, deck)
    roof_frame = Timberwork('Roof · covered porch framing and sheathing', cedar, roof)
    # L1040563 and L1060579 show a narrow roof overhang, exposed rectangular
    # rafters, continuous outer carrying beam and square cap and shoe rails.
    def roof_top(y):
        return dp+2.64-(y-25.6)*.37/11
    for i in range(22):
        y = 26+(i+.5)*10/22
        frame.member((23,y,dp+.007),(41,y,dp+.007),10/22*ft-.003, .014)
    for x in (23.3,32,40.7):
        frame.member((x,35.65,dp-.17),(x,35.65,roof_top(35.65)-.332),.122,.122)
    for x in (23.1,40.88):
        frame.member((x,26.03,dp-.115),(x,35.96,dp-.115),.05,.225)
    frame.member((23.02,35.92,dp-.115),(40.98,35.92,dp-.115),.05,.225)
    for x1,y1,x2,y2 in [(23.25,35.70,40.75,35.70),(23.25,26.15,23.25,35.70),
                          (40.75,26.15,40.75,deck_stair_y0)]:
        for h,w,d in [(.118,.0381,.0889),(.886,.0381,.0889),(.950,.0889,.0381)]:
            frame.member((x1,y1,dp+h),(x2,y2,dp+h),w,d)
        count=math.ceil(math.hypot(x2-x1,y2-y1)/.49)
        for i in range(1,count):
            t=i/count; x=x1+(x2-x1)*t; y=y1+(y2-y1)*t
            if y>35.3 and any(abs(x-post)<.22 for post in (23.3,32,40.7)):
                continue
            frame.member((x,y,dp+.159),(x,y,dp+.845),.0381,.0381)
    for x,y in [(23.25,26.15),(40.75,26.15),(40.75,deck_stair_y0)]:
        frame.member((x,y,dp),(x,y,dp+.953),.092,.092)
    frame.finish()
    # Roof top is the existing exterior shingle plane. The sawn underside has
    # short overhangs at all three open edges.
    roof_frame.member((22.83,35.65,roof_top(35.65)-.242),(41.19,35.65,roof_top(35.65)-.242),.093,.181)
    for y in (26.01,36.53):
        roof_frame.member((22.4,y,roof_top(y)-.086),(41.6,y,roof_top(y)-.086),.039,.165)
    # The ceiling boards in covered-deck run across the exposed joists.
    # Keep the shingle plane, fascia and stove-flue clearances unchanged.
    for i in range(15):
        x=22.48+i*(41.52-22.48)/14
        roof_frame.member((x,25.70,roof_top(25.70)-.096),(x,36.53,roof_top(36.53)-.096),.049,.145)
    pitch=(36.59-25.64)/23
    for i in range(23):
        y=25.64+(i+.5)*pitch
        z=roof_top(y)-.014
        a,b=(22.4,y,z),(41.6,y,z)
        first=len(roof_frame.vertices)
        roof_frame.member(a,b,pitch*ft-.002,.019)
        # Follow the roof pitch so neither edge of the board enters the shingles.
        origin=Vector(pos(*a))
        rear=Vector((-si,-co,0))
        for k in range(first,len(roof_frame.vertices)):
            p=Vector(roof_frame.vertices[k])
            p.z-=(p-origin).dot(rear)*.37/(11*ft)
            roof_frame.vertices[k]=tuple(p)
    roof_frame.finish()


def deck_wicker():
    """A repeating over-under reed weave shared by the seats and table."""
    import numpy as np
    n = 256
    y,x = (np.mgrid[0:n,0:n]+.5)*8/n
    # Eight uprights and eight courses. Alternate courses bow behind each
    # upright. Split the reeds lengthwise, with small variations in dye.
    y += .035*np.sin(math.pi*x/2)
    row = np.floor(y)
    arch = np.cos(math.pi*(x+row))
    across = abs(y-row-.5)*2
    roll = np.clip((.94-across)*3.2,0,1)**.55
    fiber = 1-.1*np.cos(across*math.tau*2)
    dye = 1+.09*np.cos(row*math.pi*.75)+.055*np.sin(math.pi*(x*.5-row))
    reed = (.235+.148*arch)*roll*fiber*dye
    post = np.clip((-arch-.74)*3.9,0,1)**.45
    shade = .029+reed*(1-post)+post*(.122+.053*roll)
    rgba = np.ones((n,n,4),np.float32)
    # The packed eight-bit albedo is sRGB. Compress the natural range of the
    # gaps so distant courses mip into a warm, pale cane color.
    linear = shade[:,:,None]*[1.32,.90,.55]
    rgba[:,:,:3] = 1.055*linear**(1/2.4)-.055
    tile = bpy.data.images.new('Wicker weave',n,n,alpha=False)
    tile.pixels.foreach_set(rgba.ravel())
    tile.pack()
    wicker = mat('Outdoor wicker · woven taupe','#ffffff',rough=.61)
    nodes = wicker.node_tree.nodes
    shader = nodes.get('Principled BSDF')
    texture = nodes.new('ShaderNodeTexImage')
    texture.image = tile
    # The viewer traces height from the same tile. Cycles uses a bump node.
    relief = nodes.new('ShaderNodeBump')
    relief.inputs['Distance'].default_value = .0045
    relief.inputs['Strength'].default_value = .72
    texture.location = (-650,330)
    relief.location = (-350,-20)
    connect = wicker.node_tree.links.new
    connect(texture.outputs['Color'],shader.inputs['Base Color'])
    connect(texture.outputs['Color'],relief.inputs['Height'])
    connect(relief.outputs['Normal'],shader.inputs['Normal'])
    return wicker


def deck_wicker_uv(ob):
    """Run each course around the continuous, eased sides of a softbox."""
    uv = ob.data.uv_layers.new(name='Wrapped reed courses').data
    verts = ob.data.vertices
    for k in range(0,len(verts),64):
        ring = [verts[k+16+i].co for i in range(16)]
        edge = [0.]
        for i in range(16):
            edge.append(edge[-1]+(ring[(i+1)%16]-ring[i]).length)
        scale = max(1,round(edge[-1]/.165))/edge[-1]
        for i in range(50):
            face = ob.data.polygons[k//64*50+i]
            for li in face.loop_indices:
                j = ob.data.loops[li].vertex_index
                x,y,z = verts[j].co
                if i < 2:
                    # Top and bottom panels run parallel to the furniture.
                    uv[li].uv = ((si*y-co*x)/.165,(-si*x-co*y)/.105)
                else:
                    index = (j-k)%16
                    if (i-2)%16 == 15 and index == 0:
                        index = 16
                    uv[li].uv = (edge[index]*scale,z/.105)


def deck_table_inlay(wood):
    """Six inset panels, their center rail and the lighter slatted top in covered-deck."""
    table = Timberwork('Porch · slatted dining table inset', wood, deck)
    z = dp + .715
    for y in (30.79, 31.675, 32.56):
        table.member((27.73,y,z), (32.97,y,z), .10*ft, .014)
    for x in (27.78, 29.49, 31.21, 32.92):
        for y in (30.84, 31.725):
            table.member((x,y,z), (x,y+.785,z), .10*ft, .014)
    for start, end in ((27.83,29.44), (29.54,31.16), (31.26,32.87)):
        pitch = (end-start)/8
        for i in range(8):
            x = start + (i+.5)*pitch
            for y in (30.845, 31.73):
                table.member((x,y,z-.001), (x,y+.775,z-.001), pitch*ft-.004, .014)
    table.finish()


def porch_lantern(tube, prism):
    """Dark, hip-roofed hanging lantern beside the landing in deck-string-lights."""
    bronze = mat('Porch lantern · aged bronze', '#493326', .56, .4)
    pane = mat('Porch lantern · smoked panes', '#c9c6ae', .12, .19)
    pane.node_tree.nodes.get('Principled BSDF').inputs['Alpha'].default_value = .31
    def p(h, x=0, y=0):
        return pos(40.04+x/ft, 35.65+y/ft, dp+h)
    # The cable hangs from the outer beam, clear of the step opening.
    tube(bronze,p(1.895),p(1.979),.019,.019,10)
    tube(bronze,p(1.705),p(1.895),.0024,.0024,5)
    tube(bronze,p(1.679),p(1.713),.015,.006,10)
    for a,b,r,s in ((1.428,1.445,.146,.146), (1.445,1.46,.121,.121),
                    (1.598,1.61,.123,.123), (1.61,1.619,.154,.154),
                    (1.619,1.68,.154,.052), (1.68,1.688,.058,.058)):
        tube(bronze,p(a),p(b),r,s,6)
    tube(pane,p(1.46),p(1.598),.112,.112,6)
    for i in range(6):
        # Match the basis of the six-sided vertical tubes above.
        angle = math.tau*i/6 + theta
        x,y = .114*math.sin(angle), -.114*math.cos(angle)
        prism(bronze,p(1.459,x,y),p(1.6,x,y),.014)
        prism(bronze,p(1.619,x*1.35,y*1.35),p(1.68,x*.46,y*.46),.006)


def porch_pillow(material, push, center, width, bottom, height, thickness, tufted, tilt, shades):
    """Two padded faces meeting at a welt, in seat-local coordinates."""
    nx, nz = (24, 16) if tufted else (14, 12)
    vertices, faces, edge = [], [], {}
    for side in (-1, 1):
        grid = {}
        for j in range(nz+1):
            v = 2*j/nz-1
            for i in range(nx+1):
                u = 2*i/nx-1
                key = (i,j)
                if key in edge:
                    grid[key] = edge[key]
                    continue
                grid[key] = len(vertices)
                if i in (0,nx) or j in (0,nz):
                    edge[key] = len(vertices)
                # The ties pull a continuous crease across the center. Fabric
                # gathers fan out from each tie and the corners keep their ears.
                loft = max(0,(1-u*u)*(1-v*v))**.36
                tone = 1.
                if tufted:
                    q = abs(u)-.5
                    d = q*q+.5*v*v
                    crease = v-.071*math.sin(5*u+tilt)
                    loft *= 1-.40*math.exp(-crease**2*33)
                    loft *= 1-.86*math.exp(-d*15)
                    loft *= 1-.20*math.cos(7*math.atan2(v,q))*math.exp(-d*6)
                    tone -= .21*math.exp(-crease**2*68)+.39*math.exp(-d*32)
                if shades is not None:
                    shades.append(tone)
                x = width*.5*u*(1-.072*v*v+.059*v**8)
                z = bottom+height*(.5+.5*v*(1-.065*u**6))
                z += (.036*u**4-.028)*(v+1)*.5+tilt*u
                vertices.append(center(x,.127*v+side*thickness*loft,z))
        for j in range(1,nz+1):
            for i in range(1,nx+1):
                quad = (grid[i-1,j-1],grid[i,j-1],grid[i,j],grid[i-1,j])
                faces.append(quad if side == -1 else quad[::-1])
    # Continuous narrow piping catches grazing light along the perimeter.
    rim = ([(i,0) for i in range(nx)] + [(nx,j) for j in range(nz)] +
           [(i,nz) for i in range(nx,0,-1)] + [(0,j) for j in range(nz,0,-1)])
    path = [Vector(vertices[edge[key]]) for key in rim]
    normal = (Vector(center(0,-1,0))-Vector(center(0,0,0))).normalized()
    start = len(vertices)
    for i, point in enumerate(path):
        tangent = (path[(i+1)%len(path)]-path[i-1]).normalized()
        up = tangent.cross(normal).normalized()
        for k in range(5):
            angle = math.tau*k/5
            vertices.append(tuple(point+.0038*(normal*math.cos(angle)+up*math.sin(angle))))
            if shades is not None:
                shades.append(.77)
            a,b = start+i*5, start+((i+1)%len(path))*5
            faces.append((a+k,a+(k+1)%5,b+(k+1)%5,b+k))
    push(material,vertices,faces)


def deck_stove_flue(sx, sy, stove, galvanized, lining, tube, prism):
    """Continuous crimped duct rising to the open end at the porch eave."""
    def p(x,y,h):
        return Vector(pos(x,y,dp+h))
    tube(stove,p(sx,sy+.22,.883),p(sx,sy+.22,1.056),.078,.078,32)
    # The garden counterview shows the duct secured beside the outer roof post,
    # curving under the fascia, with its rolled mouth facing the yard.
    def cubic(a,b,c,d,t):
        return a*(1-t)**3+b*(3*t*(1-t)**2)+c*(3*t*t*(1-t))+d*t**3
    start=p(sx,sy+.22,1.046)
    elbow=p(23.84,35.11,1.901)
    end=p(22.26,35.15,2.095)
    curves=[(start,start+Vector((0,0,.39)),p(24.18,35.08,1.746),elbow),
            (elbow,p(23.51,35.14,2.051),p(23.13,35.15,2.095),end)]
    path=[start]
    for a,b,c,d in curves:
        path.extend(cubic(a,b,c,d,i/88) for i in range(1,89))
    vertices, faces, materials=[],[],[]
    sides=24
    def ring(center,tangent,radius):
        across=tangent.cross(Vector((0,1,0))).normalized()
        normal=tangent.cross(across)
        base=len(vertices)
        vertices.extend(tuple(center+radius*(across*math.cos(i*math.tau/sides)+normal*math.sin(i*math.tau/sides)))
                        for i in range(sides))
        return base
    def join(first,second,material):
        for i in range(sides):
            j=(i+1)%sides
            faces.append((first+i,first+j,second+j,second+i))
            materials.append(material)
    distance=0
    for k,center in enumerate(path):
        tangent=(path[min(k+1,len(path)-1)]-path[max(k-1,0)]).normalized()
        if k:distance+=(center-path[k-1]).length
        radius=.072+.0017*math.sin(math.tau*distance/.020)
        base=ring(center,tangent,radius)
        if k:join(base-sides,base,0)
    for depth,radius,material in ((.004,.076,0),(.011,.075,0),(.011,.067,0),(-.109,.066,1)):
        new=ring(end+tangent*depth,tangent,radius)
        join(base,new,material)
        base=new
    faces.append(tuple(base+i for i in range(sides)));materials.append(1)
    obj=mesh('Porch · corrugated stove flue to roof edge',vertices,faces,galvanized,deck)
    obj.data.materials.append(lining)
    for face,index in zip(obj.data.polygons,materials):
        face.material_index=index
        face.use_smooth=len(face.vertices)==4
    # Two metal cheeks form the hanger on the last rafter. The pipe is just below the timber.
    for side in (-1,1):
        yy=35.15+side*.237
        prism(galvanized,p(22.49,yy,2.022),p(22.49,yy,2.257),.020,.003)
    prism(galvanized,p(22.49,34.913,2.022),p(22.49,35.387,2.022),.020,.003)
    return obj


def picnic_table(timber, group, zone, blocker):
    # On the side away from the deck, the table presents its narrow end to the
    # deck and its bench side to the hanging chairs (DSC01537, L1060583).
    table = Timberwork('Garden · A-frame picnic table and benches',timber,group)
    x,y=26.525,63.8
    level=zone(x,y)
    for i in range(5):
        xx=x+(i-2)*.48
        table.member((xx,y-3,level+.733),(xx,y+3,level+.733),.14,.04)
    for sign in (-1,1):
        for i in (0,1):
            xx=x+sign*(1.78+.50*i)
            table.member((xx,y-3,level+.422),(xx,y+3,level+.422),.144,.04)
    for yy in (y-2.22,y+2.22):
        table.member((x-2.56,yy,level+.349),(x+2.56,yy,level+.349),.042,.118)
        table.member((x-1.14,yy,level+.664),(x+1.14,yy,level+.664),.042,.105)
        for sign in (-1,1):
            foot=x+sign*1.92
            table.member((foot,yy,zone(foot,yy)-.008),(x+sign*.61,yy,level+.695),.045,.125)
        table.member((x,yy,level+.39),(x,y,level+.685),.050,.077)
    table.finish()
    blocker('GardenPicnicTable',pos(x,y-2.95,level-.08),pos(x,y+2.95,level-.08),1.54,.86)


def hanging_pergola(timber, dark, chain, cushion, group, zone, tube, blocker, round_blocker):
    # The owner places the pergola on the uphill side formerly assigned to the
    # table. Both chair openings look inward toward the fire circle. L1040565
    # establishes the ratio of basket widths to the post-to-post span.
    x, middle_y = 35.0, 54.1
    post_span = 10.25
    near_y, far_y = middle_y - post_span/2, middle_y + post_span/2
    beam = zone(x,middle_y) + 2.20
    frame = Timberwork('Garden · hanging seat frame',timber,group)
    for index,(y,sign) in enumerate(((near_y,1),(far_y,-1)),1):
        grade=zone(x,y)
        frame.member((x,y,grade-.015),(x,y,beam-.02),.15,.15)
        frame.member((x,y,beam-.49),(x,y+sign*1.35,beam-.07),.087,.123)
        blocker('SwingFrame'+str(index),pos(x,y-.246,grade-.02),pos(x,y+.246,grade-.02),
                .15,beam+.10-grade+.02)
    frame.member((x,near_y-.72,beam),(x,far_y+.72,beam),.158,.20)
    for i in range(8):
        y=near_y-.17+(post_span+.34)*i/7
        frame.member((x-.77,y,beam+.162),(x+.77,y,beam+.162),.038,.129)
    frame.finish()
    def wire(points, radius, material=dark, sides=6):
        for a,b in zip(points,points[1:]):
            tube(material,a,b,radius,radius,sides)
    for i,y in enumerate((middle_y+2.65,middle_y-2.65)):
        ground=zone(x,y)
        bottom=ground+.38
        top=bottom+1.25
        def rib(angle,t):
            radius=math.sin(math.pi*t)**.75*(1.14-.28*t)
            return pos(x+.13+radius*1.48*math.cos(angle),
                       y-radius*1.62*math.sin(angle),bottom+(top-bottom)*t)
        # The rear lattice is open to the fire circle (-X). A full outer
        # aperture ring gives the hanging shell its photographed silhouette.
        opening=math.radians(112)
        for sign in (-1,1):
            wire([rib(sign*opening,j/22) for j in range(23)],.018)
        for t in (.07,.15,.24):
            wire([rib(j*math.tau/30,t) for j in range(31)],.008)
        for j in range(9):
            angle=opening+(math.tau-2*opening)*j/8
            wire([rib(angle,.24*k/7) for k in range(8)],.006)
        for j in range(7):
            angle=-opening+2*opening*j/6
            wire([rib(angle,k/16) for k in range(17)],.009)
        levels=(.084,.26,.48,.71,.89)
        for level in levels:
            wire([rib(-opening+2*opening*j/28,level) for j in range(29)],.010)
        for lo,hi in zip(levels,levels[1:]):
            for j in range(8):
                angle=-opening+2*opening*j/8
                end_angle=angle+2*opening/8
                for sign in (1,-1):
                    begin,end=(angle,end_angle) if sign==1 else (end_angle,angle)
                    wire([rib(begin+(end-begin)*k/4,lo+(hi-lo)*k/4)
                          for k in range(5)],.006, dark,5)
        underside=beam-.10
        count=max(2,round((underside-top)/.055))
        for j in range(count):
            cz=top+(underside-top)*(j+.5)/count
            def link(t):
                theta=t*math.tau/12
                dx=.019*math.cos(theta);z=cz+.035*math.sin(theta)
                return pos(x+.13+(0 if j%2 else dx/ft),y-(dx/ft if j%2 else 0),z)
            wire([link(k) for k in range(13)],.0034,chain,5)
        # Both seats in L1040572 have canvas padding folded up against the wicker.
        verts=[];faces=[];nr=12;ns=56
        for layer in (0,1):
            for ring in range(nr+1):
                r=ring/nr
                for seg in range(ns):
                    a=math.tau*seg/ns
                    dx=.359*r*math.cos(a)
                    dy=.326*r*math.sin(a)+.019
                    turn=max(0,math.sin(a))
                    lift=r**2*(.084+.30*turn**1.3)
                    puff=.073*(1-.73*r**3)+.011*math.cos(6*a)*r
                    dimples=sum(.047*math.exp(-((dx-u)**2+(dy-v)**2)/.0019) for u in (-.12,.12) for v in (-.08,.12))
                    h=.106+lift+(puff-dimples if layer else -.014)
                    verts.append(pos(x+.13+dy/ft,y-dx/ft,bottom+h))
        stride=(nr+1)*ns
        for ring in range(nr):
            for seg in range(ns):
                v=ring*ns+seg;n=ring*ns+(seg+1)%ns
                faces.append((n,n+ns,v+ns,v))
                faces.append(tuple(k+stride for k in (v,v+ns,n+ns,n)))
        for seg in range(ns):
            v=nr*ns+seg;n=nr*ns+(seg+1)%ns
            faces.append((v,n,n+stride,v+stride))
        obj=mesh(f'Garden · tufted canvas basket cushion {i+1}',verts,faces,cushion,group)
        for face in obj.data.polygons:face.use_smooth=True
        round_blocker('HangingBasket'+str(i+1),pos(x+.13,y,ground-.02),.477,.516,1.72)
    # End and face attachment points on the top timber, in winding order.
    return [pos(x+dx,y,beam+.040) for dx,y in
            ((-.29,near_y-.65),(-.29,far_y+.65),(.29,far_y+.65),(.29,near_y-.65))]

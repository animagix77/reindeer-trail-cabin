"""Render local comparisons after building the website. Does not modify the cabin.
blender -b "Reindeer Trail.blend" -P "Reference/Listing comparison.py"
"""
from pathlib import Path
import math
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
out = ROOT / 'build/web/review'
out.mkdir(parents=True, exist_ok=True)
s = bpy.context.scene
s.cycles.samples = 10
s.cycles.use_denoising = True
s.cycles.max_bounces = 5
s.render.resolution_percentage = 100
s.render.image_settings.file_format = 'JPEG'
s.render.image_settings.quality = 95
s.view_settings.look = 'AgX - Medium High Contrast'
for o in s.objects:
    if o.name.startswith('Walk'):
        o.hide_render = True

# Listing camera estimates use the same feet / metres basis as Build cabin.
def point(x, y, height):
    a = math.radians(5.4)
    c, t = math.cos(a), math.sin(a)
    return Vector((4.65-.3048*(c*x+t*y), 8.5+.3048*(t*x-c*y), 2.88+height))

cam = bpy.data.objects['Living room · toward the sofa and loft']
s.camera = cam
shots = [
    ('Living room', 'living-room', (17.70,22.65,.92), (1,22.35,1.12), 19, -.52),
    ('Kitchen', 'kitchen-stools', (25.52,20.94,1.53), (40,19.89,1.29), 22, -1.11),
    ('Covered deck', 'covered-deck', (35.1,27.07,1.36), (25.9,36.25,1.16), 17.5, .86),
    ('Front bedroom', 'red-bedroom', (34.59,7.05,.84), (38.45,9.68,.74), 13.6, -1.11),
    ('Bathroom', 'bathroom-window', (25.68,11.89,1.43), (25.72,.45,1.15), 17, -.35),
    ('Sleeping loft', 'loft-bedding', (5.98,13.44,2.89), (2.44,18.48,2.77), 19.5, -.28)
]
for title, photo, eye, target, lens, exposure in shots:
    cam.location = point(*eye)
    cam.rotation_euler = (point(*target)-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.lens = lens
    s.view_settings.exposure = exposure
    s.render.resolution_x, s.render.resolution_y = (720,960) if photo in ('loft-bedding','bathroom-window') else (1050,702)
    s.render.filepath = str(out / (photo+'.jpg'))
    bpy.ops.render.render(write_still=True)

# Keep this visual quality check out of the deployed site.
tabs = ''.join(f'<button type="button" aria-pressed="{str(i == 0).lower()}" data-photo="{photo}">{name}</button>'
               for i, (name, photo, *_) in enumerate(shots))
(out/'index.html').write_text('''<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Listing &amp; model · The Reindeer Trail</title>
<link rel="stylesheet" href="../brand.css">
<style>
*{box-sizing:border-box}
body{margin:0 auto;background:var(--cabin-paper);color:var(--cabin-ink);font:400 1rem/1.5 var(--sans);max-width:112rem;padding:clamp(1rem,3vw,3.5rem)}
header,nav,main{display:flex;gap:1.25rem}
header{align-items:center;justify-content:space-between}
h1{font:400 clamp(2.2rem,5vw,5.2rem)/1 var(--serif);letter-spacing:-.04em;margin:0}
a{color:inherit;text-underline-offset:.3em;font-weight:600}
nav{border-bottom:1px solid var(--line);gap:.25rem 1.25rem;margin:1.2rem 0;flex-wrap:wrap}
button{background:none;border:0;color:inherit;font:inherit;cursor:pointer;padding:.6rem 0;border-bottom:2px solid transparent}
button[aria-pressed=true],button:hover{border-bottom-color:currentColor}
button[aria-pressed=true]{font-weight:600}
figure{flex:1 1 0;min-width:0;margin:0}
figcaption{margin:0 0 .7rem}
img{display:block;width:100%;height:min(30vw,61svh);object-fit:contain;background:#e9e8dc}
main.portrait img{height:62svh}
p{font-size:.92rem;color:var(--dim)}
@media(max-width:680px){main{display:block}img,main.portrait img{height:auto;max-height:70svh}figure{margin-bottom:1.5rem}header{flex-wrap:wrap;gap:.6rem}nav{gap:.1rem 1rem}}
</style>
<header><h1>The Reindeer Trail <em>in 3D.</em></h1><a href="../">View the cabin site</a></header>
<nav aria-label="Select a room">'''+tabs+'''</nav>
<main>
<figure><figcaption class="cabin-eyebrow">Listing photograph</figcaption><img src="../photos/living-room.webp" alt="Living room in the listing"></figure>
<figure><figcaption class="cabin-eyebrow">Blender render</figcaption><img src="living-room.jpg" alt="Living room in the model"></figure>
</main>
<p><a href="../tour/#barn-doors">Try the sliding barn doors</a></p>
<p>Furniture, fabrics, and camera positions are estimated from the photos. Lighting in the interactive tour changes with the time and weather.</p>
<script>
const [listing, model] = document.images;
const tabs = document.querySelectorAll('button');
for (const tab of tabs) tab.addEventListener('click', () => {
  for (const button of tabs) button.setAttribute('aria-pressed', button === tab);
  const photo = tab.dataset.photo;
  document.querySelector('main').classList.toggle('portrait', photo === 'loft-bedding' || photo === 'bathroom-window');
  listing.src = '../photos/'+photo+'.webp';
  model.src = photo+'.jpg';
  listing.alt = tab.textContent+' in the listing';
  model.alt = tab.textContent+' in the model';
});
</script></html>''', encoding='utf8')

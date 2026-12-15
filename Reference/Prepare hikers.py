"""Convert one downloaded hiker and additional takes on the same skeleton.

blender -b --factory-startup --python-exit-code 1 -P "Reference/Prepare hikers.py" \
  -- man BASE.glb --clip Walk=WALK.glb --clip Run=RUN.glb
node Reference/viewer-src/bake-hiker.mjs man

Only files in the local build directory are intermediates. Raw downloads
and their original animation data remain untouched.
"""
import argparse
import json
import math
from pathlib import Path
import re
import struct
import sys

import bpy
from mathutils import Vector

root = Path(__file__).resolve().parents[1]
parse = argparse.ArgumentParser()
parse.add_argument('avatar', choices=['man', 'woman'])
parse.add_argument('source', type=Path)
parse.add_argument('--clip', action='append', default=[])
parse.add_argument('--take', help='Label the single take in the source')
parse.add_argument('--yaw', type=float, default=0, help='Rotation in degrees to face Blender -Y')
parse.add_argument('--limit', type=int, default=36000, help='Approximate triangle budget, 0 keeps source topology')
parse.add_argument('--texture', type=int, default=1536)
parse.add_argument('--output', type=Path)
args = parse.parse_args(sys.argv[sys.argv.index('--')+1:])
output = args.output or root/'build/hiker-source'/(args.avatar+'.glb')
output.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 30
scene.render.fps_base = 1


def import_rig(path):
    objects_before = set(bpy.data.objects)
    actions_before = set(bpy.data.actions)
    if path.suffix.lower() in ('.gltf', '.glb'):
        bpy.ops.import_scene.gltf(filepath=str(path.resolve()), disable_bone_shape=True, import_pack_images=True)
    elif path.suffix.lower() == '.fbx':
        bpy.ops.import_scene.fbx(filepath=str(path.resolve()), ignore_leaf_bones=False, use_custom_props=False)
    else:
        raise ValueError(f'Expected a GLB, glTF or FBX file, got {path}')
    objects = [o for o in bpy.data.objects if o not in objects_before]
    rigs = [o for o in objects if o.type == 'ARMATURE']
    print('Input', path.name, 'armatures', [(a.name, len(a.data.bones)) for a in rigs])
    if len(rigs) != 1:
        raise ValueError(f'{path.name} must contain a single rig')
    rig = rigs[0]
    actions = [a for a in bpy.data.actions if a not in actions_before]
    for a in actions:
        print('Input take', a.name, tuple(a.frame_range), [s.identifier for s in a.slots])
        a.use_fake_user = True
    return objects, rig, actions


base, armature, takes = import_rig(args.source)
print('Body joints', [b.name for b in armature.data.bones])
if args.take:
    if len(takes) != 1:
        raise ValueError('--take labels a file with exactly one action')
    takes[0].name = args.take
meshes = [m for m in base if m.type == 'MESH']
assert meshes and any(m.find_armature() == armature and m.vertex_groups for m in meshes), 'No skinned character mesh'
for spec in args.clip:
    name, file = spec.split('=', 1)
    extras, other, actions = import_rig(Path(file))
    if len(actions) != 1:
        raise ValueError(f'Expected one take in {file}')
    joints = armature.data.bones
    for b in other.data.bones:
        if b.name not in joints or not all(abs(v) < .0002 for row in (joints[b.name].matrix_local-b.matrix_local) for v in row):
            raise ValueError(f'{file} requires retargeting on {b.name} before export')
    actions[0].name = name
    takes.append(actions[0])
    for obj in extras:
        bpy.data.objects.remove(obj, do_unlink=True)
for obj in base:
    obj.animation_data_clear()
for b in armature.pose.bones:
    b.matrix_basis.identity()
armature.data.pose_position = 'REST'
bpy.context.view_layer.update()
triangles = sum(len(m.data.loop_triangles) for m in meshes)
print('Original triangles', triangles)
if args.limit and triangles > args.limit*1.1:
    bpy.ops.object.select_all(action='DESELECT')
    for m in meshes:
        if len(m.data.loop_triangles) < 600:
            continue
        bpy.context.view_layer.objects.active = m
        m.select_set(True)
        mod = m.modifiers.new('Web density', 'DECIMATE')
        mod.ratio = args.limit/triangles
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_move_to_index(modifier=mod.name, index=0)
        bpy.ops.object.modifier_apply(modifier=mod.name)
        m.select_set(False)
for image in bpy.data.images:
    if not image.has_data or not max(image.size) or image.type != 'IMAGE':
        continue
    if max(image.size) > args.texture:
        factor = args.texture/max(image.size)
        image.scale(*(max(1, round(v*factor)) for v in image.size))
    # Imported GLB image names sometimes encode the download's absolute path.
    image.name = re.sub(r'[^a-zA-Z0-9_. -]', '', Path(image.name).name)[:50] or 'Trail textile'
    print('Texture', image.name, tuple(image.size))

pivot = bpy.data.objects.new('Trail hiker', None)
scene.collection.objects.link(pivot)
for obj in base:
    if not obj.parent:
        obj.parent = pivot
pivot.rotation_euler.z = math.radians(args.yaw)
bpy.context.view_layer.update()
heights = [(m.matrix_world@v.co).z for m in meshes for v in m.data.vertices]
height = max(heights)-min(heights)
if height < .001:
    raise ValueError('No measurable hiker height')
scale = (1.69 if args.avatar == 'woman' else 1.79)/height
pivot.scale = (scale,)*3
pivot.location.z = -min(heights)*scale
armature.data.pose_position = 'POSE'
if takes:
    armature.animation_data_create()
bpy.context.view_layer.update()
print('Exporting at scale', scale)
bpy.ops.export_scene.gltf(
    filepath=str(output), export_format='GLB', export_yup=True, export_apply=False,
    export_skins=True, export_influence_nb=4, export_all_influences=False,
    export_image_format='JPEG', export_jpeg_quality=91, export_image_quality=91,
    export_animations=bool(takes), export_animation_mode='ACTIONS', export_anim_single_armature=True,
    export_frame_range=False, export_force_sampling=True, export_anim_slide_to_zero=True,
    export_rest_position_armature=True, export_reset_pose_bones=True,
    export_optimize_animation_size=False, export_cameras=False, export_lights=False, export_extras=False)
with output.open('rb') as ref:
    length = struct.unpack_from('<I', ref.read(20), 12)[0]
    gltf = json.loads(ref.read(length))
assert gltf.get('skins'), 'Export lost the skin'
assert len(gltf.get('animations', [])) >= len(takes), 'Export lost authored motion'
print('GLB', output, [a['name'] for a in gltf.get('animations', [])])

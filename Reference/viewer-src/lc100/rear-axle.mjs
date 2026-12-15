// Judge Dean LLC — LC100 Drive rear axle and anchored links.
import * as THREE from 'three';
const rearTrack = 1.924;

export class RearAxleView {
  constructor(truck) {
    this.root = truck.getObjectByName('RearAxleArt');
    this.links = [];
    this.axis = new THREE.Vector3();
    this.turn = new THREE.Quaternion();
    this.stretch = new THREE.Matrix4();
    truck.traverse(node => {
      const {chassis_anchor, axle_anchor} = node.userData;
      if (!chassis_anchor || !axle_anchor) return;
      const start = new THREE.Vector3().fromArray(chassis_anchor);
      const pickup = new THREE.Vector3().fromArray(axle_anchor);
      const neutral = pickup.clone().add(this.root.position).sub(start);
      this.links.push({node, start, pickup, length: neutral.length(), direction: neutral.normalize()});
      node.matrixAutoUpdate = false;
    });
  }

  update(left, right) {
    const angle = Math.atan2(left - right, rearTrack);
    this.root.position.y = 0.76 - (left + right) / 2;
    this.root.rotation.z = angle;
    for (const {node, start, pickup, length, direction} of this.links) {
      this.axis.copy(pickup).applyQuaternion(this.root.quaternion).add(this.root.position).sub(start);
      const change = this.axis.length() / length - 1;
      this.turn.setFromUnitVectors(direction, this.axis.normalize());
      // Stretch only along the spring or link, so both bushings stay seated.
      const {x, y, z} = direction;
      this.stretch.set(
        1 + change * x * x,
        change * x * y,
        change * x * z,
        0,
        change * y * x,
        1 + change * y * y,
        change * y * z,
        0,
        change * z * x,
        change * z * y,
        1 + change * z * z,
        0,
        0,
        0,
        0,
        1
      );
      node.matrix.makeRotationFromQuaternion(this.turn).multiply(this.stretch).setPosition(start);
      node.matrixWorldNeedsUpdate = true;
    }
    return angle;
  }
}

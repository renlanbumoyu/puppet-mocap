import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface MarionettePalette {
  woodLight: string;
  woodDark: string;
  scarf: string;
  scarfDark: string;
  cheek: string;
  eye: string;
  highlight: string;
  brass: string;
}

export const DEFAULT_PALETTE: MarionettePalette = {
  woodLight: '#C89B63',
  woodDark: '#7A5230',
  scarf: '#B4463C',
  scarfDark: '#8E352E',
  cheek: '#C96B5B',
  eye: '#241C17',
  highlight: '#FFF4E2',
  brass: '#B08D57',
};

export interface MarionetteParams {
  palette?: Partial<MarionettePalette>;
  fingers?: boolean;
  springBones?: boolean;
}

export interface SpringBoneData {
  bone: THREE.Bone;
  restQuat: THREE.Quaternion;
  restDirLocal: THREE.Vector3;
  gravity: number;
  windScale: number;
  stiffness: number;
  damping: number;
  velocity: THREE.Vector3;
}

export interface ScarfSpring {
  side: 'L' | 'R';
  phase: number;
  springs: SpringBoneData[];
}

export interface MarionetteAnchors {
  headTop: THREE.Vector3;
  ring: THREE.Vector3;
  wristL: THREE.Vector3;
  wristR: THREE.Vector3;
  kneeL: THREE.Vector3;
  kneeR: THREE.Vector3;
  shoulderL: THREE.Vector3;
  shoulderR: THREE.Vector3;
  scarfTipL: THREE.Vector3;
  scarfTipR: THREE.Vector3;
}

export interface Marionette {
  root: THREE.Group;
  bones: Map<string, THREE.Bone>;
  segments: THREE.Mesh[];
  skinnedMeshes: THREE.SkinnedMesh[];
  springs: ScarfSpring[];
  ringSpring: SpringBoneData | null;
  restQuaternions: Map<string, THREE.Quaternion>;
  anchors: MarionetteAnchors;
  tailSegments: Record<'L' | 'R', number[]>;
}

const UP = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);

const SCARF_ROOT_WORLD_Y = 1.285;

const SCARF_TAILS = [
  {
    side: 'L' as const,
    points: [
      new THREE.Vector3(0.014, 1.284, 0.084),
      new THREE.Vector3(0.038, 1.24, 0.112),
      new THREE.Vector3(0.056, 1.182, 0.12),
      new THREE.Vector3(0.066, 1.12, 0.11),
    ],
    widthStart: 0.05,
    widthEnd: 0.072,
    twist: 0.14,
    phase: 0.0,
  },
  {
    side: 'R' as const,
    points: [
      new THREE.Vector3(-0.014, 1.284, 0.084),
      new THREE.Vector3(-0.042, 1.244, 0.112),
      new THREE.Vector3(-0.064, 1.19, 0.118),
      new THREE.Vector3(-0.078, 1.132, 0.106),
    ],
    widthStart: 0.05,
    widthEnd: 0.07,
    twist: -0.12,
    phase: 0.55,
  },
];

interface DigitDef {
  name: string;
  base: THREE.Vector3;
  segments: THREE.Vector3[];
  radii: number[];
}

interface TailBoneData {
  side: 'L' | 'R';
  phase: number;
  curve: THREE.CatmullRomCurve3;
  b1: THREE.Bone;
  b2: THREE.Bone;
  b3: THREE.Bone;
  lengths: [number, number, number];
}

function smoothstep(x: number): number {
  const t = THREE.MathUtils.clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

function makeMaterials(palette: MarionettePalette): Record<string, THREE.Material> {
  const woodLight = new THREE.MeshStandardMaterial({
    name: 'woodLight',
    color: palette.woodLight,
    roughness: 0.72,
    metalness: 0,
    flatShading: true,
  });
  const woodDark = new THREE.MeshStandardMaterial({
    name: 'woodDark',
    color: palette.woodDark,
    roughness: 0.74,
    metalness: 0,
    flatShading: true,
  });
  const scarf = new THREE.MeshStandardMaterial({
    name: 'scarf',
    color: palette.scarf,
    roughness: 0.95,
    metalness: 0,
    flatShading: false,
    side: THREE.DoubleSide,
  });
  const scarfDark = new THREE.MeshStandardMaterial({
    name: 'scarfDark',
    color: palette.scarfDark,
    roughness: 0.96,
    metalness: 0,
    flatShading: false,
  });
  const cheek = new THREE.MeshStandardMaterial({
    name: 'cheek',
    color: palette.cheek,
    roughness: 0.8,
    metalness: 0,
    flatShading: false,
  });
  const eye = new THREE.MeshStandardMaterial({
    name: 'eye',
    color: palette.eye,
    roughness: 0.25,
    metalness: 0,
    flatShading: false,
  });
  const highlight = new THREE.MeshBasicMaterial({
    name: 'highlight',
    color: palette.highlight,
    toneMapped: false,
  });
  const brass = new THREE.MeshStandardMaterial({
    name: 'brass',
    color: palette.brass,
    roughness: 0.35,
    metalness: 0.9,
    flatShading: true,
  });
  return { woodLight, woodDark, scarf, scarfDark, cheek, eye, highlight, brass };
}

export function createMarionette(params: MarionetteParams = {}): Marionette {
  const palette = { ...DEFAULT_PALETTE, ...params.palette };
  const materials = makeMaterials(palette);
  const fingers = params.fingers !== false;
  const springBones = params.springBones !== false;

  const root = new THREE.Group();
  root.name = 'root';

  const bones = new Map<string, THREE.Bone>();
  const addBone = (
    name: string,
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    quat: THREE.Quaternion | null = null,
  ) => {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.set(x, y, z);
    if (quat) bone.quaternion.copy(quat);
    parent.add(bone);
    bones.set(name, bone);
    return bone;
  };

  const unitSphere = new THREE.SphereGeometry(1, 12, 8);

  const attach = (
    parent: THREE.Object3D,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
  ) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const rbox = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    radius: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) => {
    const r = Math.min(radius, Math.min(w, h, d) * 0.49);
    const geometry = new RoundedBoxGeometry(w, h, d, 2, r);
    const mesh = attach(parent, geometry, material, x, y, z);
    mesh.rotation.set(rx, ry, rz);
    return mesh;
  };

  const sphere = (
    parent: THREE.Object3D,
    r: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
  ) => {
    const mesh = attach(parent, unitSphere, material, x, y, z);
    mesh.scale.setScalar(r);
    return mesh;
  };

  const cylY = (
    parent: THREE.Object3D,
    rTop: number,
    rBottom: number,
    h: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    seg = 12,
  ) =>
    attach(
      parent,
      new THREE.CylinderGeometry(rTop, rBottom, h, seg, 1),
      material,
      x,
      y,
      z,
    );

  const cylX = (
    parent: THREE.Object3D,
    rNear: number,
    rFar: number,
    len: number,
    dir: number,
    centerX: number,
    material: THREE.Material,
    seg = 12,
  ) => {
    const geometry = new THREE.CylinderGeometry(rFar, rNear, len, seg, 1);
    geometry.rotateZ(dir > 0 ? -Math.PI / 2 : Math.PI / 2);
    return attach(parent, geometry, material, centerX, 0, 0);
  };

  const cylZ = (
    parent: THREE.Object3D,
    rFront: number,
    rBack: number,
    h: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    seg = 16,
  ) => {
    const geometry = new THREE.CylinderGeometry(rFront, rBack, h, seg, 1);
    geometry.rotateX(Math.PI / 2);
    return attach(parent, geometry, material, x, y, z);
  };

  const cylXAxis = (
    parent: THREE.Object3D,
    r: number,
    h: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    seg = 16,
  ) => {
    const geometry = new THREE.CylinderGeometry(r, r, h, seg, 1);
    geometry.rotateZ(Math.PI / 2);
    return attach(parent, geometry, material, x, y, z);
  };

  const torusY = (
    parent: THREE.Object3D,
    R: number,
    tube: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    radial: number,
    tubular: number,
  ) => {
    const geometry = new THREE.TorusGeometry(R, tube, radial, tubular);
    geometry.rotateX(Math.PI / 2);
    return attach(parent, geometry, material, x, y, z);
  };

  const capsuleSegment = (
    parent: THREE.Object3D,
    dir: THREE.Vector3,
    length: number,
    radius: number,
    material: THREE.Material,
  ) => {
    const direction = dir.clone().normalize();
    const cylinder = Math.max(length - radius * 2, 0.0005);
    const geometry = new THREE.CapsuleGeometry(radius, cylinder, 2, 6);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.quaternion.copy(new THREE.Quaternion().setFromUnitVectors(UP, direction));
    mesh.position.copy(direction).multiplyScalar(length * 0.5);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const hips = addBone('hips', root, 0, 0.86, 0);
  const spine1 = addBone('spine1', hips, 0, 0.1, 0);
  const spine2 = addBone('spine2', spine1, 0, 0.1, 0);
  const spine3 = addBone('spine3', spine2, 0, 0.12, 0);
  const neck = addBone('neck', spine3, 0, 0.1, 0);
  const head = addBone('head', neck, 0, 0.06, 0);

  rbox(hips, 0.26, 0.13, 0.17, 0, 0.005, 0, materials.woodLight, 0.032);
  torusY(hips, 0.09, 0.012, 0, 0.06, 0, materials.woodDark, 8, 24);
  sphere(spine1, 0.075, 0, 0.015, 0, materials.woodDark);
  rbox(spine3, 0.3, 0.24, 0.19, 0, -0.05, 0, materials.woodLight, 0.042);
  sphere(spine3, 0.01, -0.112, -0.03, 0.09, materials.woodDark);
  sphere(spine3, 0.01, 0.112, -0.03, 0.09, materials.woodDark);
  sphere(spine3, 0.05, 0, 0.085, 0, materials.woodDark);
  cylY(neck, 0.035, 0.035, 0.12, 0, 0.01, 0, materials.woodDark, 12);

  const handDigitBones = new Map<'L' | 'R', THREE.Bone[]>();
  const handParts = new Map<'L' | 'R', Array<{ mesh: THREE.Mesh; bone: THREE.Bone }>>();

  for (const side of ['L', 'R'] as const) {
    const s = side === 'L' ? 1 : -1;
    const clavicle = addBone(`clavicle${side}`, spine3, 0.07 * s, 0.05, 0);
    const upperArm = addBone(`upper_arm${side}`, clavicle, 0.15 * s, 0, 0);
    const forearm = addBone(`forearm${side}`, upperArm, 0.24 * s, 0, 0);
    const hand = addBone(`hand${side}`, forearm, 0.22 * s, 0, 0);

    cylX(clavicle, 0.028, 0.028, 0.15, s, 0.075 * s, materials.woodLight);
    sphere(upperArm, 0.055, 0, 0, 0, materials.woodDark);
    cylX(upperArm, 0.048, 0.042, 0.24, s, 0.12 * s, materials.woodLight);
    sphere(upperArm, 0.05, 0.24 * s, 0, 0, materials.woodDark);
    cylX(forearm, 0.042, 0.036, 0.22, s, 0.11 * s, materials.woodLight);
    sphere(forearm, 0.04, 0.22 * s, 0, 0, materials.woodDark);

    const palm = rbox(
      hand,
      0.075,
      0.05,
      0.086,
      0.0375 * s,
      0,
      0,
      materials.woodLight,
      0.018,
    );

    if (!fingers) continue;

    const digits: DigitDef[] = [
      {
        name: 'index',
        base: new THREE.Vector3(0.07 * s, 0, 0.03),
        segments: [
          new THREE.Vector3(0.022 * s, 0, 0),
          new THREE.Vector3(0.018 * s, 0, 0),
          new THREE.Vector3(0.014 * s, 0, 0),
          new THREE.Vector3(0.01 * s, 0, 0),
        ],
        radii: [0.0115, 0.0105, 0.0092, 0.0074],
      },
      {
        name: 'middle',
        base: new THREE.Vector3(0.072 * s, 0, 0.006),
        segments: [
          new THREE.Vector3(0.023 * s, 0, 0),
          new THREE.Vector3(0.019 * s, 0, 0),
          new THREE.Vector3(0.015 * s, 0, 0),
          new THREE.Vector3(0.011 * s, 0, 0),
        ],
        radii: [0.0118, 0.0108, 0.0095, 0.0077],
      },
      {
        name: 'ring',
        base: new THREE.Vector3(0.069 * s, 0, -0.024),
        segments: [
          new THREE.Vector3(0.021 * s, 0, 0),
          new THREE.Vector3(0.017 * s, 0, 0),
          new THREE.Vector3(0.013 * s, 0, 0),
          new THREE.Vector3(0.009 * s, 0, 0),
        ],
        radii: [0.0112, 0.0102, 0.009, 0.0072],
      },
      {
        name: 'thumb',
        base: new THREE.Vector3(0.026 * s, 0, 0.042),
        segments: [
          new THREE.Vector3(0.01 * s, 0, 0.02),
          new THREE.Vector3(0.008 * s, 0, 0.016),
          new THREE.Vector3(0.006 * s, 0, 0.013),
          new THREE.Vector3(0.004 * s, 0, 0.01),
        ],
        radii: [0.0125, 0.0113, 0.01, 0.0084],
      },
    ];

    const parts: Array<{ mesh: THREE.Mesh; bone: THREE.Bone }> = [
      { mesh: palm, bone: hand },
    ];
    const digitChains: THREE.Bone[][] = [];

    for (const digit of digits) {
      let parent: THREE.Object3D = hand;
      const joint = digit.base.clone();
      const chain: THREE.Bone[] = [];

      for (let i = 0; i < 4; i++) {
        const boneName = `${digit.name}${i + 1}${side}`;
        const local = i === 0 ? joint.clone() : digit.segments[i - 1].clone();
        const bone = addBone(boneName, parent, local.x, local.y, local.z);
        const capsule = capsuleSegment(
          bone,
          digit.segments[i],
          digit.segments[i].length(),
          digit.radii[i],
          materials.woodLight,
        );
        parts.push({ mesh: capsule, bone });
        chain.push(bone);
        parent = bone;
      }

      digitChains.push(chain);
    }

    handDigitBones.set(side, digitChains.flat());
    handParts.set(side, parts);
  }

  for (const side of ['L', 'R'] as const) {
    const s = side === 'L' ? 1 : -1;
    const thigh = addBone(`thigh${side}`, hips, 0.09 * s, -0.04, 0);
    const shin = addBone(`shin${side}`, thigh, 0, -0.4, 0);
    const foot = addBone(`foot${side}`, shin, 0, -0.38, 0);

    sphere(thigh, 0.055, 0, 0, 0, materials.woodDark);
    cylY(thigh, 0.052, 0.046, 0.4, 0, -0.2, 0, materials.woodLight, 12);
    sphere(thigh, 0.05, 0, -0.4, 0, materials.woodDark);
    cylY(shin, 0.046, 0.038, 0.38, 0, -0.19, 0, materials.woodLight, 12);
    sphere(shin, 0.04, 0, -0.38, 0, materials.woodDark);
    rbox(foot, 0.1, 0.07, 0.19, 0, -0.005, 0.045, materials.woodDark, 0.012);
    rbox(foot, 0.108, 0.064, 0.075, 0, -0.005, 0.132, materials.woodLight, 0.014);
  }

  const ringBone = addBone('ringBone', head, 0, 0.278, 0);
  torusY(ringBone, 0.022, 0.005, 0, 0, 0, materials.brass, 8, 20);

  rbox(head, 0.27, 0.26, 0.25, 0, 0.13, 0, materials.woodLight, 0.046);
  rbox(head, 0.29, 0.075, 0.27, 0, 0.236, -0.015, materials.woodDark, 0.03);

  for (const s of [-1, 1]) {
    cylZ(head, 0.03, 0.03, 0.012, 0.06 * s, 0.145, 0.126, materials.eye, 16);
    sphere(head, 0.007, 0.05 * s, 0.155, 0.134, materials.highlight);
    rbox(
      head,
      0.055,
      0.012,
      0.014,
      0.06 * s,
      0.183,
      0.13,
      materials.woodDark,
      0.005,
      0,
      0,
      0.08 * s,
    );
    cylZ(head, 0.026, 0.026, 0.006, 0.09 * s, 0.1, 0.127, materials.cheek, 16);
    cylXAxis(head, 0.03, 0.024, 0.137 * s, 0.12, 0, materials.woodDark, 16);
  }

  cylZ(head, 0.012, 0.022, 0.055, 0, 0.115, 0.15, materials.woodDark, 16);
  rbox(head, 0.05, 0.008, 0.01, 0, 0.06, 0.127, materials.eye, 0.004);

  const scarfRoot = addBone('scarfRoot', spine3, 0, 0.105, 0);
  torusY(scarfRoot, 0.062, 0.018, 0, 0, 0, materials.scarf, 10, 28);
  rbox(
    scarfRoot,
    0.052,
    0.042,
    0.024,
    0,
    -0.006,
    0.076,
    materials.scarf,
    0.01,
    -0.1,
    0,
    0.08,
  );
  rbox(
    scarfRoot,
    0.066,
    0.02,
    0.028,
    0,
    0.004,
    0.082,
    materials.scarfDark,
    0.008,
    0.05,
    0,
    0.16,
  );

  const tailBoneData: TailBoneData[] = [];
  for (const def of SCARF_TAILS) {
    const curve = new THREE.CatmullRomCurve3(def.points, false, 'catmullrom', 0.5);
    const p0 = curve.getPointAt(0);
    const p1 = curve.getPointAt(1 / 3);
    const p2 = curve.getPointAt(2 / 3);
    const p3 = curve.getPointAt(1);
    const d1 = p1.clone().sub(p0).normalize();
    const d2 = p2.clone().sub(p1).normalize();
    const d3 = p3.clone().sub(p2).normalize();
    const l1 = p0.distanceTo(p1);
    const l2 = p1.distanceTo(p2);
    const l3 = p2.distanceTo(p3);

    const q1 = new THREE.Quaternion().setFromUnitVectors(UP, d1);
    const q2 = new THREE.Quaternion().setFromUnitVectors(
      UP,
      d2.clone().applyQuaternion(q1.clone().invert()),
    );
    const q12 = q1.clone().multiply(q2);
    const q3 = new THREE.Quaternion().setFromUnitVectors(
      UP,
      d3.clone().applyQuaternion(q12.clone().invert()),
    );

    const b1 = addBone(
      `scarfTail${def.side}1`,
      scarfRoot,
      p0.x,
      p0.y - SCARF_ROOT_WORLD_Y,
      p0.z,
      q1,
    );
    const b2 = addBone(`scarfTail${def.side}2`, b1, 0, l1, 0, q2);
    const b3 = addBone(`scarfTail${def.side}3`, b2, 0, l2, 0, q3);

    tailBoneData.push({
      side: def.side,
      phase: def.phase,
      curve,
      b1,
      b2,
      b3,
      lengths: [l1, l2, l3],
    });
  }

  root.updateMatrixWorld(true);

  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  const tailSegments: Record<'L' | 'R', number[]> = { L: [], R: [] };

  if (fingers) {
    for (const side of ['L', 'R'] as const) {
      const hand = bones.get(`hand${side}`);
      const digitBonesForSide = handDigitBones.get(side);
      const parts = handParts.get(side);
      if (!hand || !digitBonesForSide || !parts || parts.length === 0) continue;

      const skeletonBones = [hand, ...digitBonesForSide];
      const boneIndex = new Map(skeletonBones.map((bone, index) => [bone.name, index]));
      const geometries: THREE.BufferGeometry[] = [];

      for (const part of parts) {
        part.mesh.updateMatrixWorld(true);
        const geometry = part.mesh.geometry.clone();
        geometry.applyMatrix4(part.mesh.matrixWorld);
        const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
        if (nonIndexed !== geometry) geometry.dispose();

        const count = nonIndexed.attributes.position.count;
        const index = boneIndex.get(part.bone.name);
        if (index === undefined) {
          nonIndexed.dispose();
          continue;
        }

        const skinIndices = new Uint16Array(count * 4);
        const skinWeights = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) {
          skinIndices[i * 4] = index;
          skinWeights[i * 4] = 1;
        }
        nonIndexed.setAttribute(
          'skinIndex',
          new THREE.Uint16BufferAttribute(skinIndices, 4),
        );
        nonIndexed.setAttribute(
          'skinWeight',
          new THREE.Float32BufferAttribute(skinWeights, 4),
        );
        geometries.push(nonIndexed);
      }

      const merged = mergeGeometries(geometries, false);
      for (const geometry of geometries) geometry.dispose();
      if (!merged) throw new Error(`无法合并 hand${side} 蒙皮几何`);

      const mesh = new THREE.SkinnedMesh(merged, materials.woodLight);
      mesh.name = `handMesh${side}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.updateMatrixWorld(true);
      mesh.bind(new THREE.Skeleton(skeletonBones));
      skinnedMeshes.push(mesh);

      for (const part of parts) part.mesh.removeFromParent();
    }
  }

  for (const data of tailBoneData) {
    const geometry = makeRibbonGeometry(data.curve, {
      widthStart: SCARF_TAILS.find((t) => t.side === data.side)!.widthStart,
      widthEnd: SCARF_TAILS.find((t) => t.side === data.side)!.widthEnd,
      twist: SCARF_TAILS.find((t) => t.side === data.side)!.twist,
    });
    const mesh = new THREE.SkinnedMesh(geometry, materials.scarf);
    mesh.name = `scarfTailMesh${data.side}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton([data.b1, data.b2, data.b3]));
    skinnedMeshes.push(mesh);
    tailSegments[data.side] = data.lengths;
  }

  const segments = mergeRigidSegments(root);

  const restQuaternions = new Map<string, THREE.Quaternion>();
  for (const [name, bone] of bones) {
    restQuaternions.set(name, bone.quaternion.clone());
  }

  const springs: ScarfSpring[] = springBones
    ? tailBoneData.map((data) => ({
        side: data.side,
        phase: data.phase,
        springs: [
          {
            bone: data.b2,
            restQuat: data.b2.quaternion.clone(),
            restDirLocal: UP.clone().applyQuaternion(data.b2.quaternion),
            gravity: 0.06,
            windScale: 0.55,
            stiffness: 80,
            damping: 7.0,
            velocity: new THREE.Vector3(),
          },
          {
            bone: data.b3,
            restQuat: data.b3.quaternion.clone(),
            restDirLocal: UP.clone().applyQuaternion(data.b3.quaternion),
            gravity: 0.1,
            windScale: 0.85,
            stiffness: 80,
            damping: 7.0,
            velocity: new THREE.Vector3(),
          },
        ],
      }))
    : [];

  const ringSpring: SpringBoneData | null = springBones
    ? {
        bone: ringBone,
        restQuat: new THREE.Quaternion(),
        restDirLocal: UP.clone(),
        gravity: 0,
        windScale: 0,
        stiffness: 55,
        damping: 6.0,
        velocity: new THREE.Vector3(),
      }
    : null;

  root.updateMatrixWorld(true);

  const anchors: MarionetteAnchors = {
    headTop: ringBone.getWorldPosition(new THREE.Vector3()),
    ring: ringBone.getWorldPosition(new THREE.Vector3()),
    wristL: bones.get('handL')!.getWorldPosition(new THREE.Vector3()),
    wristR: bones.get('handR')!.getWorldPosition(new THREE.Vector3()),
    kneeL: bones.get('shinL')!.getWorldPosition(new THREE.Vector3()),
    kneeR: bones.get('shinR')!.getWorldPosition(new THREE.Vector3()),
    shoulderL: bones.get('upper_armL')!.getWorldPosition(new THREE.Vector3()),
    shoulderR: bones.get('upper_armR')!.getWorldPosition(new THREE.Vector3()),
    scarfTipL: SCARF_TAILS[0].points[3].clone(),
    scarfTipR: SCARF_TAILS[1].points[3].clone(),
  };

  return {
    root,
    bones,
    segments,
    skinnedMeshes,
    springs,
    ringSpring,
    restQuaternions,
    anchors,
    tailSegments,
  };
}

function mergeRigidSegments(root: THREE.Object3D): THREE.Mesh[] {
  root.updateMatrixWorld(true);
  const boneList: THREE.Bone[] = [];
  root.traverse((object) => {
    const bone = object as THREE.Bone;
    if (bone.isBone) boneList.push(bone);
  });

  const segments: THREE.Mesh[] = [];

  for (const bone of boneList) {
    const groups = new Map<THREE.Material, THREE.Mesh[]>();
    for (const child of [...bone.children]) {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) continue;
      const material = mesh.material;
      if (Array.isArray(material)) continue;
      const list = groups.get(material) ?? [];
      list.push(mesh);
      groups.set(material, list);
    }

    for (const [material, meshes] of groups) {
      if (meshes.length === 1) {
        segments.push(meshes[0]);
        continue;
      }

      const geometries: THREE.BufferGeometry[] = [];
      for (const mesh of meshes) {
        mesh.updateMatrix();
        const geometry = mesh.geometry.clone();
        geometry.applyMatrix4(mesh.matrix);
        const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
        if (nonIndexed !== geometry) geometry.dispose();
        geometries.push(nonIndexed);
      }

      const merged = mergeGeometries(geometries, false);
      for (const geometry of geometries) geometry.dispose();
      if (!merged) continue;

      const mesh = new THREE.Mesh(merged, material);
      mesh.name = `${bone.name}-${material.name || 'material'}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      bone.add(mesh);
      for (const part of meshes) part.removeFromParent();
      segments.push(mesh);
    }
  }

  root.updateMatrixWorld(true);
  return segments;
}

interface RibbonOptions {
  lengthSegments?: number;
  widthSegments?: number;
  widthStart?: number;
  widthEnd?: number;
  thickness?: number;
  twist?: number;
}

function makeRibbonGeometry(
  curve: THREE.CatmullRomCurve3,
  options: RibbonOptions,
): THREE.BufferGeometry {
  const {
    lengthSegments = 28,
    widthSegments = 3,
    widthStart = 0.05,
    widthEnd = 0.072,
    thickness = 0.005,
    twist = 0.12,
  } = options;
  const N = lengthSegments;
  const M = widthSegments;
  const rows = N + 1;
  const cols = M + 1;
  const rowCenters: THREE.Vector3[] = [];
  const rowSides: THREE.Vector3[] = [];
  const rowNormals: THREE.Vector3[] = [];

  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const center = curve.getPointAt(u);
    const tangent = curve.getTangentAt(u).normalize();
    let side = AXIS_X.clone()
      .sub(tangent.clone().multiplyScalar(AXIS_X.dot(tangent)))
      .normalize();
    let normal = tangent.clone().cross(side).normalize();
    const tw = twist * smoothstep(u);
    const c = Math.cos(tw);
    const s = Math.sin(tw);
    side = side.multiplyScalar(c).add(normal.clone().multiplyScalar(s)).normalize();
    normal = tangent.clone().cross(side).normalize();
    rowCenters.push(center);
    rowSides.push(side);
    rowNormals.push(normal);
  }

  const positions: number[] = [];
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];

  for (let layer = 0; layer < 2; layer++) {
    const sign = layer === 0 ? 1 : -1;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const width = THREE.MathUtils.lerp(widthStart, widthEnd, smoothstep(u));
      let s = THREE.MathUtils.clamp(u * 3 - 0.5, 0, 2);
      let i0 = Math.floor(s);
      const f = s - i0;
      if (i0 >= 2) i0 = 2;
      const i1 = Math.min(i0 + 1, 2);
      const w0 = i0 === 2 ? 1 : 1 - f;
      const w1 = i0 === 2 ? 0 : f;
      for (let j = 0; j <= M; j++) {
        const v = j / M - 0.5;
        const position = rowCenters[i]
          .clone()
          .addScaledVector(rowSides[i], width * v)
          .addScaledVector(rowNormals[i], sign * thickness * 0.5);
        positions.push(position.x, position.y, position.z);
        skinIndices.push(i0, i1, 0, 0);
        skinWeights.push(w0, w1, 0, 0);
      }
    }
  }

  const front = (i: number, j: number) => i * cols + j;
  const back = (i: number, j: number) => rows * cols + i * cols + j;
  const indices: number[] = [];

  for (let i = 0; i < N; i++) {
    for (let j = 0; j < M; j++) {
      const a = front(i, j);
      const b = front(i + 1, j);
      const c = front(i + 1, j + 1);
      const d = front(i, j + 1);
      indices.push(a, b, c, a, c, d);

      const a2 = back(i, j);
      const b2 = back(i + 1, j);
      const c2 = back(i + 1, j + 1);
      const d2 = back(i, j + 1);
      indices.push(a2, c2, b2, a2, d2, c2);
    }
  }

  for (let i = 0; i < N; i++) {
    const a = front(i, 0);
    const b = back(i, 0);
    const c = back(i + 1, 0);
    const d = front(i + 1, 0);
    indices.push(a, b, c, a, c, d);

    const e = front(i, M);
    const f = front(i + 1, M);
    const g = back(i + 1, M);
    const h = back(i, M);
    indices.push(e, f, g, e, g, h);
  }

  for (let j = 0; j < M; j++) {
    const a = front(0, j);
    const b = front(0, j + 1);
    const c = back(0, j + 1);
    const d = back(0, j);
    indices.push(a, b, c, a, c, d);

    const e = back(N, j);
    const f = back(N, j + 1);
    const g = front(N, j + 1);
    const h = front(N, j);
    indices.push(e, f, g, e, g, h);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geometry.setAttribute(
    'skinWeight',
    new THREE.Float32BufferAttribute(skinWeights, 4),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
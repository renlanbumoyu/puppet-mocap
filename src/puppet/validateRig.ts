import * as THREE from 'three';
import { REQUIRED_BONES } from '../motion/rigContract';
import type { Marionette } from './createMarionette';

export interface RigStats {
  bones: number;
  triangles: number;
  drawCalls: number;
  materials: number;
}

export interface RigValidationResult {
  errors: string[];
  warnings: string[];
  stats: RigStats;
}

const CARDINAL = {
  px: new THREE.Vector3(1, 0, 0),
  nx: new THREE.Vector3(-1, 0, 0),
  py: new THREE.Vector3(0, 1, 0),
  ny: new THREE.Vector3(0, -1, 0),
  pz: new THREE.Vector3(0, 0, 1),
};

function boneDirection(parent: THREE.Bone, child: THREE.Bone): THREE.Vector3 {
  const p = parent.getWorldPosition(new THREE.Vector3());
  const c = child.getWorldPosition(new THREE.Vector3());
  return c.sub(p).normalize();
}

function angleDeg(dir: THREE.Vector3, expected: THREE.Vector3): number {
  return THREE.MathUtils.radToDeg(dir.angleTo(expected));
}

function worldBoxOf(mesh: THREE.Mesh): THREE.Box3 {
  mesh.updateWorldMatrix(true, false);
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  const box = mesh.geometry.boundingBox!.clone();
  box.applyMatrix4(mesh.matrixWorld);
  return box;
}

export function validateRig(marionette: Marionette): RigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const bones = marionette.bones;
  const root = marionette.root;

  root.updateMatrixWorld(true);

  for (const name of REQUIRED_BONES) {
    if (!bones.has(name)) errors.push(`缺少必需骨骼: ${name}`);
  }

  const total = bones.size;
  if (total !== 60) {
    errors.push(`骨骼总数应为 60（18 必需 + 42 可选），实际 ${total}`);
  }

  const pinkies = [...bones.keys()].filter((name) => /pinky/i.test(name));
  if (pinkies.length) errors.push(`不应存在小指骨骼: ${pinkies.join(', ')}`);

  const checkDir = (
    label: string,
    parentName: string,
    childName: string,
    expected: THREE.Vector3,
    toleranceDeg: number,
    minLength = 0,
  ) => {
    const parent = bones.get(parentName);
    const child = bones.get(childName);
    if (!parent || !child) return;
    const parentPos = parent.getWorldPosition(new THREE.Vector3());
    const childPos = child.getWorldPosition(new THREE.Vector3());
    const length = parentPos.distanceTo(childPos);
    const dir = childPos.sub(parentPos).normalize();
    const angle = angleDeg(dir, expected);
    if (angle > toleranceDeg) {
      errors.push(`${label}: ${parentName} → ${childName} 与期望方向夹角 ${angle.toFixed(2)}°`);
    }
    if (length < minLength) {
      errors.push(`${label}: ${parentName} → ${childName} 长度 ${length.toFixed(3)} < ${minLength}`);
    }
  };

  checkDir('躯干', 'hips', 'neck', CARDINAL.py, 1, 0.4);
  checkDir('左肩', 'clavicleL', 'upper_armL', CARDINAL.px, 1, 0.05);
  checkDir('右肩', 'clavicleR', 'upper_armR', CARDINAL.nx, 1, 0.05);
  checkDir('左腿', 'thighL', 'shinL', CARDINAL.ny, 1, 0.35);
  checkDir('右腿', 'thighR', 'shinR', CARDINAL.ny, 1, 0.35);

  for (const side of ['L', 'R'] as const) {
    const expected = side === 'L' ? CARDINAL.px : CARDINAL.nx;
    checkDir(`手${side}`, `hand${side}`, `middle1${side}`, expected, 5, 0.05);
    const ring1 = bones.get(`ring1${side}`);
    const index1 = bones.get(`index1${side}`);
    if (ring1 && index1) {
      const dir = boneDirection(ring1, index1);
      const angle = angleDeg(dir, CARDINAL.pz);
      if (angle > 5) {
        errors.push(`手掌线${side}: ring1 → index1 与 +Z 夹角 ${angle.toFixed(2)}°`);
      }
    }
  }

  for (const side of ['L', 'R'] as const) {
    for (const finger of ['thumb', 'index', 'middle', 'ring'] as const) {
      for (let i = 1; i <= 4; i++) {
        const name = `${finger}${i}${side}`;
        if (!bones.has(name)) {
          errors.push(`缺少手指骨骼: ${name}`);
        }
      }
    }
  }

  for (const side of ['L', 'R'] as const) {
    const chain = ['1', '2', '3'].map((i) => bones.get(`scarfTail${side}${i}`));
    if (chain.some((bone) => !bone)) {
      errors.push(`围巾${side}尾骨链不完整`);
      continue;
    }
    if (chain[1]!.parent !== chain[0] || chain[2]!.parent !== chain[1]) {
      errors.push(`围巾${side}尾骨链父子关系错误`);
    }
    if (chain[0]!.parent?.name !== 'scarfRoot') {
      errors.push(`围巾${side}尾第 1 节未挂在 scarfRoot 下`);
    }
    const lengths = marionette.tailSegments[side];
    if (!lengths || lengths.length !== 3) {
      errors.push(`围巾${side}尾缺少 3 段长度记录`);
    } else {
      const min = Math.min(...lengths);
      const max = Math.max(...lengths);
      if (min <= 0 || max / min > 1.01) {
        warnings.push(
          `围巾${side}尾三段弦长不等（弧长采样相等）: ${lengths
            .map((v) => v.toFixed(4))
            .join(' / ')}`,
        );
      }
    }
  }

  for (const mesh of marionette.skinnedMeshes) {
    if (!mesh.isSkinnedMesh) continue;
    const weights = mesh.geometry.getAttribute('skinWeight');
    if (!weights) {
      errors.push(`${mesh.name}: 缺少 skinWeight`);
      continue;
    }
    const indices = mesh.geometry.getAttribute('skinIndex');
    if (!indices) {
      errors.push(`${mesh.name}: 缺少 skinIndex`);
      continue;
    }
    for (let i = 0; i < weights.count; i++) {
      const sum =
        weights.getX(i) + weights.getY(i) + weights.getZ(i) + weights.getW(i);
      if (Math.abs(sum - 1) > 1e-4) {
        errors.push(`${mesh.name}: 顶点 ${i} 权重和为 ${sum}`);
        break;
      }
    }
    if (mesh.name.startsWith('scarfTailMesh')) {
      if (mesh.parent !== null) {
        errors.push(`${mesh.name}: 围巾尾必须挂在场景根（当前有父级 ${mesh.parent.name || mesh.parent.type}）`);
      }
      if (mesh.frustumCulled !== false) {
        errors.push(`${mesh.name}: frustumCulled 应为 false`);
      }
    }
  }

  const footTolerance = 0.01;
  for (const side of ['L', 'R'] as const) {
    const foot = bones.get(`foot${side}`);
    if (!foot) {
      errors.push(`缺少视觉脚骨: foot${side}`);
      continue;
    }
    let footMin = Number.POSITIVE_INFINITY;
    let toeMin = Number.POSITIVE_INFINITY;
    for (const child of foot.children) {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) continue;
      const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      const box = worldBoxOf(mesh);
      if (material.name === 'woodLight') {
        toeMin = Math.min(toeMin, box.min.y);
      } else {
        footMin = Math.min(footMin, box.min.y);
      }
    }
    if (!Number.isFinite(footMin)) {
      errors.push(`脚${side}未找到鞋体网格`);
    } else if (Math.abs(footMin) > footTolerance) {
      errors.push(`脚${side}鞋底 y=${footMin.toFixed(4)}，期望 0 ± 0.01`);
    }
    if (!Number.isFinite(toeMin)) {
      errors.push(`脚${side}未找到鞋头盖网格`);
    } else if (toeMin < 0.002 || toeMin > 0.005) {
      errors.push(`脚${side}鞋头底 y=${toeMin.toFixed(4)}，期望 0.002~0.005`);
    }
  }

  if (marionette.springs.length !== 2 || marionette.ringSpring === null) {
    warnings.push('弹簧骨骼元数据未生成（springBones=false？）');
  } else {
    for (const chain of marionette.springs) {
      if (chain.springs.length !== 2) {
        errors.push(`围巾${chain.side}尾弹簧应为 2 根骨骼`);
      }
    }
  }

  let triangles = 0;
  let drawCalls = 0;
  const materials = new Set<THREE.Material>();

  for (const segment of marionette.segments) {
    const index = segment.geometry.getIndex();
    triangles += index ? index.count / 3 : segment.geometry.getAttribute('position').count / 3;
    drawCalls += 1;
    const material = Array.isArray(segment.material) ? segment.material[0] : segment.material;
    materials.add(material);
  }

  for (const mesh of marionette.skinnedMeshes) {
    const index = mesh.geometry.getIndex();
    triangles += index ? index.count / 3 : mesh.geometry.getAttribute('position').count / 3;
    drawCalls += 1;
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    materials.add(material);
  }

  const stats: RigStats = {
    bones: total,
    triangles: Math.round(triangles),
    drawCalls,
    materials: materials.size,
  };

  if (stats.triangles > 16000) {
    warnings.push(`三角形 ${stats.triangles} 超过目标 16000`);
  }
  if (stats.drawCalls > 50) {
    warnings.push(`Draw call ${stats.drawCalls} 超过目标 50`);
  }
  if (stats.materials > 8) {
    warnings.push(`木偶材质 ${stats.materials} 超过目标 8`);
  }

  return { errors, warnings, stats };
}

export function assertRigValid(marionette: Marionette): RigValidationResult {
  const result = validateRig(marionette);
  if (result.errors.length) {
    throw new Error(`Rig 自检失败:\n${result.errors.join('\n')}`);
  }
  return result;
}
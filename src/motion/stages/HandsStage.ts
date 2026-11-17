import * as THREE from 'three';
import {
  BoneSnapshot,
  HandFrame,
  IDENTITY_QUAT,
  alignTwoVectors,
  axisToVec3,
  getWorldDir,
  isQuaternionValid,
  safeNormalize,
  smoothstep,
  smootherstep,
  worldTposeDeltaToLocal,
} from '../../ik';
import type { BakedAxes } from '../types';
import { QuatPool, VecPool } from '../scratch';
import type { MocapFrame } from '../types';
import type { Stage } from './Stage';

const WARMUP_LIMIT = 30;
const FLIP_CONFIRM_FRAMES = 3;
const HAND_DEAD_ZONE = 0.012;
const HANDLINE_SMOOTH = 0.8;
const PALMDIR_SMOOTH = 0.92;

type Side = 'L' | 'R';

interface DigitConfig {
  name: string;
  indices: [number, number, number, number];
}

const DIGITS: DigitConfig[] = [
  { name: 'thumb', indices: [1, 2, 3, 4] },
  { name: 'index', indices: [5, 6, 7, 8] },
  { name: 'middle', indices: [9, 10, 11, 12] },
  { name: 'ring', indices: [13, 14, 15, 16] },
];
const SIDES: Side[] = ['L', 'R'];
const PIP_KEYS = SIDES.flatMap((side) =>
  DIGITS.map(({ name }) => `${name}2${side}`),
);

const BONE_NAMES = SIDES.flatMap((side) => [
  `hand${side}`,
  ...DIGITS.flatMap(({ name }) =>
    Array.from({ length: 4 }, (_, i) => `${name}${i + 1}${side}`),
  ),
]);

export class HandsStage implements Stage {
  private readonly snapshot: BoneSnapshot;
  private readonly handFrame = new HandFrame();
  private readonly vec = new VecPool(32);
  private readonly qua = new QuatPool(24);

  private readonly handDirs = new Map<Side, THREE.Vector3>();
  private readonly handLines = new Map<Side, THREE.Vector3>();
  private readonly handScales = new Map<Side, number>();
  private readonly initialMCPDirs = new Map<string, THREE.Vector3>();
  private readonly initialMCPSplay = new Map<string, THREE.Vector3>();
  private readonly rawAxes = new Map<string, THREE.Vector3>();
  private readonly bakedAxes = new Map<string, THREE.Vector3>();
  private readonly lockedAxes = new Map<string, THREE.Vector3>();

  private readonly flipCounters = new Map<Side, number>();
  private readonly smoothHandLines = new Map<Side, THREE.Vector3>();
  private readonly smoothPalmDirs = new Map<Side, THREE.Vector3>();

  private readonly ready: boolean;
  private warmupFrames = 0;
  private warmedUp = false;

  constructor(
    rig: THREE.Object3D,
    private readonly smoothness = 0.9,
    private readonly debug = false,
    bakedAxes?: BakedAxes['handAxes'],
  ) {
    rig.updateMatrixWorld(true);
    this.snapshot = new BoneSnapshot(rig, BONE_NAMES);

    for (const side of SIDES) {
      const hand = this.snapshot.bone(`hand${side}`);
      const middle1 = this.snapshot.bone(`middle1${side}`);
      const index1 = this.snapshot.bone(`index1${side}`);
      const ring1 = this.snapshot.bone(`ring1${side}`);
      if (!hand || !middle1 || !index1 || !ring1) continue;

      const handDir = getWorldDir(hand, middle1);
      this.handDirs.set(side, handDir);

      // 与原实现 pinky-index 同向：食指 → 外侧指；几何线本身方向不受影响
      const handLine = safeNormalize(
        ring1.getWorldPosition(new THREE.Vector3()).sub(
          index1.getWorldPosition(new THREE.Vector3()),
        ),
      );
      handLine
        .sub(handDir.clone().multiplyScalar(handLine.dot(handDir)))
        .normalize();
      this.handLines.set(side, handLine);

      const palmNormal = safeNormalize(
        new THREE.Vector3().crossVectors(handDir, handLine),
      );

      const handPosition = hand.getWorldPosition(new THREE.Vector3());
      const middlePosition = middle1.getWorldPosition(new THREE.Vector3());
      this.handScales.set(side, handPosition.distanceTo(middlePosition));

      for (const { name } of DIGITS) {
        const bone1 = this.snapshot.bone(`${name}1${side}`);
        const bone2 = this.snapshot.bone(`${name}2${side}`);
        const pipState = this.snapshot.state(`${name}2${side}`);
        if (!bone1 || !bone2 || !pipState) continue;

        const mcpDir = getWorldDir(bone1, bone2);
        this.initialMCPDirs.set(`${name}1${side}`, mcpDir);

        const splayRef = name === 'thumb' ? palmNormal : handLine;
        const fromB = safeNormalize(
          new THREE.Vector3().crossVectors(mcpDir, splayRef),
        );
        this.initialMCPSplay.set(`${name}1${side}`, fromB);

        const pipKey = `${name}2${side}`;
        let rawLocal: THREE.Vector3;

        if (name !== 'thumb') {
          const worldAxis = safeNormalize(
            new THREE.Vector3().crossVectors(palmNormal, mcpDir),
          );
          rawLocal = worldAxis
            .applyQuaternion(pipState.initialWorld.clone().invert())
            .normalize();
        } else {
          const toA = handDir;
          const toB = safeNormalize(
            new THREE.Vector3().crossVectors(toA, palmNormal),
          );
          const rotation = alignTwoVectors(mcpDir, fromB, toA, toB);
          const fromC = palmNormal
            .clone()
            .applyQuaternion(rotation.clone().invert())
            .normalize();
          rawLocal = fromC
            .applyQuaternion(pipState.initialWorld.clone().invert())
            .normalize();
        }

        this.rawAxes.set(pipKey, rawLocal);

        const baked = bakedAxes?.[pipKey];
        if (baked) {
          const locked = axisToVec3(baked);
          if (locked) {
            this.bakedAxes.set(pipKey, locked);
            this.lockedAxes.set(pipKey, locked.clone());
          }
        }

        if (this.debug) {
          console.log(`📦 ${pipKey} rawAxis:`, rawLocal.toArray());
        }
      }
    }

    this.ready =
      this.handDirs.size === 2 &&
      this.handLines.size === 2 &&
      this.rawAxes.size === DIGITS.length * 2 &&
      this.initialMCPDirs.size === DIGITS.length * 2;
    if (this.ready && this.debug) console.log('✅ HandsStage 初始化完成');
  }

  get missing(): readonly string[] {
    return this.snapshot.missing();
  }

  get isFullyLocked(): boolean {
    return PIP_KEYS.every((key) => this.lockedAxes.has(key));
  }

  update(dt: number, frame: MocapFrame): void {
    if (!this.ready) return;
    if (!frame.leftHand && !frame.rightHand) return;

    if (!this.warmedUp) {
      this.warmupFrames++;
      if (this.warmupFrames >= WARMUP_LIMIT) {
        this.warmedUp = true;
        if (this.debug) console.log('🎯 HandsStage 预热完成');
      }
    }

    const sf = 1 - Math.pow(this.smoothness, dt * 60);
    const palmDirSF = 1 - Math.pow(PALMDIR_SMOOTH, dt * 60);
    const handLineSF = 1 - Math.pow(HANDLINE_SMOOTH, dt * 60);

    for (const side of SIDES) {
      const handData = side === 'L' ? frame.leftHand : frame.rightHand;
      if (!handData || handData.length < 21) continue;
      if (!this.handFrame.update(handData)) continue;
      const lm = this.handFrame.points;

      this.vec.reset();
      this.qua.reset();
      this.processHand(side, lm, sf, palmDirSF, handLineSF);
    }
  }

  private processHand(
    side: Side,
    lm: THREE.Vector3[],
    sf: number,
    palmDirSF: number,
    handLineSF: number,
  ): void {
    const handState = this.snapshot.state(`hand${side}`);
    const handDir = this.handDirs.get(side);
    const handLine = this.handLines.get(side);
    if (!handState || !handDir || !handLine) return;

    const rawPalm = this.vec.v().copy(lm[9]).sub(lm[0]);
    const rawWristToMidLength = rawPalm.length();
    const rawPalmDir = safeNormalize(rawPalm);
    const rawHandLine = safeNormalize(this.vec.v().copy(lm[13]).sub(lm[5]));
    rawHandLine
      .sub(rawPalmDir.clone().multiplyScalar(rawHandLine.dot(rawPalmDir)))
      .normalize();

    let smoothPalmDir = this.smoothPalmDirs.get(side);
    if (!smoothPalmDir) {
      smoothPalmDir = rawPalmDir.clone();
      this.smoothPalmDirs.set(side, smoothPalmDir);
    } else {
      smoothPalmDir.lerp(rawPalmDir, palmDirSF).normalize();
    }

    let smoothHandLine = this.smoothHandLines.get(side);
    if (!smoothHandLine) {
      smoothHandLine = rawHandLine.clone();
      this.smoothHandLines.set(side, smoothHandLine);
    } else {
      const dot = smoothHandLine.dot(rawHandLine);
      if (dot > 0) {
        this.flipCounters.set(side, 0);
        smoothHandLine.lerp(rawHandLine, handLineSF).normalize();
        smoothHandLine
          .sub(
            smoothPalmDir
              .clone()
              .multiplyScalar(smoothHandLine.dot(smoothPalmDir)),
          )
          .normalize();
      } else {
        const flipCount = (this.flipCounters.get(side) ?? 0) + 1;
        this.flipCounters.set(side, flipCount);
        if (flipCount >= FLIP_CONFIRM_FRAMES) {
          smoothHandLine.copy(rawHandLine);
          smoothHandLine
            .sub(
              smoothPalmDir
                .clone()
                .multiplyScalar(smoothHandLine.dot(smoothPalmDir)),
            )
            .normalize();
          this.flipCounters.set(side, 0);
          if (this.debug) {
            console.log(`🔄 ${side}手 handLine 翻面确认`);
          }
        }
      }
    }

    const smoothNormal = safeNormalize(
      this.vec.v().crossVectors(smoothPalmDir, smoothHandLine),
    );

    const refScale = this.handScales.get(side) ?? 0.05;
    const scaleConf = smootherstep(
      rawWristToMidLength,
      refScale * 0.3,
      refScale * 0.7,
    );

    let handWorldDelta: THREE.Quaternion;
    if (scaleConf > 0.999) {
      handWorldDelta = alignTwoVectors(
        handDir,
        handLine,
        smoothPalmDir,
        smoothHandLine,
      );
    } else if (scaleConf < 0.001) {
      handWorldDelta = this.qua.q().setFromUnitVectors(handDir, smoothPalmDir);
    } else {
      const fullDelta = alignTwoVectors(
        handDir,
        handLine,
        smoothPalmDir,
        smoothHandLine,
      );
      const dirOnly = this.qua.q().setFromUnitVectors(handDir, smoothPalmDir);
      handWorldDelta = this.qua
        .q()
        .slerpQuaternions(dirOnly, fullDelta, scaleConf);
    }

    const handLocalDelta = worldTposeDeltaToLocal(
      handState.bone,
      handWorldDelta,
      handState.initialLocal,
      handState.initialWorld,
    );
    if (
      isQuaternionValid(handLocalDelta) &&
      handLocalDelta.angleTo(IDENTITY_QUAT) >= HAND_DEAD_ZONE
    ) {
      handState.currentDelta.slerp(handLocalDelta, sf);
      if (!isQuaternionValid(handState.currentDelta)) {
        handState.currentDelta.set(0, 0, 0, 1);
      }
    }
    handState.bone.quaternion
      .copy(handState.initialLocal)
      .multiply(handState.currentDelta);
    handState.bone.updateMatrixWorld(true);

    for (const { name, indices } of DIGITS) {
      this.processDigit(side, name, indices, lm, smoothNormal, smoothHandLine, sf);
    }
  }

  private processDigit(
    side: Side,
    name: string,
    indices: [number, number, number, number],
    lm: THREE.Vector3[],
    smoothNormal: THREE.Vector3,
    smoothHandLine: THREE.Vector3,
    sf: number,
  ): void {
    const [i0, i1, i2, i3] = indices;
    const p0 = lm[i0];
    const p1 = lm[i1];
    const p2 = lm[i2];
    const p3 = lm[i3];
    if (!p0 || !p1 || !p2 || !p3) return;

    const mcpState = this.snapshot.state(`${name}1${side}`);
    const pipState = this.snapshot.state(`${name}2${side}`);
    const dipState = this.snapshot.state(`${name}3${side}`);
    if (!mcpState || !pipState || !dipState) return;

    const dir01 = safeNormalize(this.vec.v().copy(p1).sub(p0));
    const dir12 = safeNormalize(this.vec.v().copy(p2).sub(p1));
    const dir23 = safeNormalize(this.vec.v().copy(p3).sub(p2));
    const isThumb = name === 'thumb';

    const fromA = this.initialMCPDirs.get(`${name}1${side}`);
    const fromB = this.initialMCPSplay.get(`${name}1${side}`);
    let mcpWorldDeltaUnsmooth: THREE.Quaternion | null = null;

    if (fromA && fromB) {
      const toBRef = isThumb ? smoothNormal : smoothHandLine;
      const toBRaw = this.vec.v().crossVectors(dir01, toBRef);
      const toBLength = toBRaw.length();
      const blend = smoothstep(toBLength, 0.01, 0.03);

      let mcpWorldDelta: THREE.Quaternion;
      if (blend > 0.999) {
        toBRaw.divideScalar(toBLength);
        mcpWorldDelta = alignTwoVectors(fromA, fromB, dir01, toBRaw);
      } else if (blend < 0.001) {
        mcpWorldDelta = this.qua.q().setFromUnitVectors(fromA, dir01);
      } else {
        toBRaw.divideScalar(toBLength);
        const fullDelta = alignTwoVectors(fromA, fromB, dir01, toBRaw);
        const dirOnly = this.qua.q().setFromUnitVectors(fromA, dir01);
        mcpWorldDelta = this.qua
          .q()
          .slerpQuaternions(dirOnly, fullDelta, blend);
      }

      mcpWorldDeltaUnsmooth = mcpWorldDelta.clone();

      const mcpLocalDelta = worldTposeDeltaToLocal(
        mcpState.bone,
        mcpWorldDelta,
        mcpState.initialLocal,
        mcpState.initialWorld,
      );
      mcpState.currentDelta.slerp(mcpLocalDelta, sf);
      if (!isQuaternionValid(mcpState.currentDelta)) {
        mcpState.currentDelta.set(0, 0, 0, 1);
      }
      mcpState.bone.quaternion
        .copy(mcpState.initialLocal)
        .multiply(mcpState.currentDelta);
      mcpState.bone.updateMatrixWorld(true);
    }

    const dot12 = Math.max(-1, Math.min(1, dir01.dot(dir12)));
    const pipKey = `${name}2${side}`;
    let pipLocalAxis = this.lockedAxes.get(pipKey) ?? null;

    if (!pipLocalAxis) {
      if (isThumb) {
        const rawLocal = this.rawAxes.get(pipKey);
        if (!rawLocal) return;
        pipLocalAxis = rawLocal.clone();
        this.lockedAxes.set(pipKey, pipLocalAxis);
        if (this.debug) {
          console.log(`🔒 ${pipKey}(拇指 rawAxis):`, pipLocalAxis.toArray());
        }
      } else {
        const realBendAxis = this.vec.v().crossVectors(dir01, dir12);
        const bendLength = realBendAxis.length();
        if (bendLength > 0.1) {
          const rawLocal = this.rawAxes.get(pipKey);
          if (!mcpWorldDeltaUnsmooth || !rawLocal) return;

          const mcpWorldQRaw = this.qua
            .q()
            .copy(mcpWorldDeltaUnsmooth)
            .multiply(mcpState.initialWorld);
          const theoryWorldAxis = rawLocal
            .clone()
            .applyQuaternion(mcpWorldQRaw)
            .normalize();
          const sign = theoryWorldAxis.dot(realBendAxis) >= 0 ? 1 : -1;

          pipLocalAxis = rawLocal.clone().multiplyScalar(sign);
          this.lockedAxes.set(pipKey, pipLocalAxis);

          if (this.debug) {
            console.log(
              `🔒 ${pipKey}:`,
              pipLocalAxis.toArray(),
              sign > 0 ? '同向' : '反向',
            );
          }
        }
      }
    }

    if (!pipLocalAxis) return;

    const pipDelta =
      dot12 > 0.9994
        ? IDENTITY_QUAT
        : this.qua
            .q()
            .setFromAxisAngle(pipLocalAxis, Math.acos(dot12));

    pipState.currentDelta.slerp(pipDelta, sf);
    if (!isQuaternionValid(pipState.currentDelta)) {
      pipState.currentDelta.set(0, 0, 0, 1);
    }
    pipState.bone.quaternion
      .copy(pipState.initialLocal)
      .multiply(pipState.currentDelta);
    pipState.bone.updateMatrixWorld(true);

    const dot23 = Math.max(-1, Math.min(1, dir12.dot(dir23)));
    const dipKey = `${name}3${side}`;
    let dipLocalAxis = this.lockedAxes.get(dipKey) ?? null;
    if (!dipLocalAxis) {
      this.lockedAxes.set(dipKey, pipLocalAxis.clone());
      dipLocalAxis = this.lockedAxes.get(dipKey) ?? null;
      if (dipLocalAxis && this.debug) {
        console.log(`🔒 ${dipKey}: 复用 PIP`);
      }
    }
    if (!dipLocalAxis) return;

    const dipDelta =
      dot23 > 0.9994
        ? IDENTITY_QUAT
        : this.qua
            .q()
            .setFromAxisAngle(dipLocalAxis, Math.acos(dot23));

    dipState.currentDelta.slerp(dipDelta, sf);
    if (!isQuaternionValid(dipState.currentDelta)) {
      dipState.currentDelta.set(0, 0, 0, 1);
    }
    dipState.bone.quaternion
      .copy(dipState.initialLocal)
      .multiply(dipState.currentDelta);
    dipState.bone.updateMatrixWorld(true);
  }

  reset(): void {
    for (const name of BONE_NAMES) {
      const state = this.snapshot.state(name);
      if (!state) continue;
      state.bone.quaternion.copy(state.initialLocal);
      state.currentDelta.identity();
    }

    this.lockedAxes.clear();
    for (const [key, axis] of this.bakedAxes) {
      this.lockedAxes.set(key, axis.clone());
    }

    this.smoothPalmDirs.clear();
    this.smoothHandLines.clear();
    this.flipCounters.clear();
  }
}
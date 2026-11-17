import { useRef, useEffect} from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  BoneSnapshot,
  PoseFrame,
  safeNormalize,
  isQuaternionValid,
  alignTwoVectors,
  smoothstep,
  getWorldDir,
  worldTposeDeltaToLocal,
  snapToCardinal,
  axisToVec3
} from '../ik';
import type { AxisData } from '../ik';
import { useQuatStack, useVecStack } from '../utils/mathStackPool';
import { useLandmarkStore } from '../stores/landmarkStors';
import { useCalibrationStore } from '../stores/calibrationStore';
import { useOnboardingStore } from '../stores/onboardingStore';


interface Arms3Props {
    rig : THREE.Object3D | undefined,
    smoothness ?: number,
    debug ?: boolean,
    snapAxis ?: boolean,
    isTracking : boolean
}

/**
 * Arms3 — T-pose 定肘铰链轴 + 首帧校符号（与 Hands7 拇指同模式）
 *
 * 上臂 (2 DOF): alignTwoVectors(fromA=upperDir, fromB=elbowHinge_tpose,
 *                               toA=curUpperDir, toB=cross(curUpperDir,curForearmDir))
 * 前臂 (1 DOF): setFromAxisAngle(lockedAxis, bendAngle)
 */
export default function Arms3({
  rig,
  smoothness = 0.90,
  debug = false,
  snapAxis = false,
  isTracking = true,
} : Arms3Props) {
  const isAllReady = useOnboardingStore((s) => s.isAllReady)
  const snapshotRef = useRef<BoneSnapshot | null>(null);
  const poseFrameRef = useRef<PoseFrame | null>(null);
  if (!poseFrameRef.current) poseFrameRef.current = new PoseFrame();

  const initialWorldDirsRef = useRef<Map<string,THREE.Vector3>>(new Map());   // fromA

  const rawAxesRef = useRef<Map<string, THREE.Vector3>>(new Map());

  const initializedRef = useRef(false);
  const calibratedRef = useRef(false);
  const warmupFramesRef = useRef(0);
  const WARMUP_LIMIT = 30;

  const vec = useVecStack()
  const qua = useQuatStack()

  // ── 校准状态 ──
  const setArmAxis = useCalibrationStore(s => s.setArmAxis)
  const resetArms = useCalibrationStore(s => s.resetArms)

  // ── 校准阶段 & 重校触发（UI 和 IK 同步）──
  const armsPhase = useOnboardingStore(s => s.armsPhase)
  const recalibrateTrigger = useOnboardingStore(s => s.recalibrateArmsTrigger)

  // ══════════════════════════════════════════════════════
  // 初始化
  // ══════════════════════════════════════════════════════
  // ── 重校触发：重置预热和 store 中的轴 ──
  useEffect(() => {
    if (recalibrateTrigger === 0) return;
    calibratedRef.current = false;
    warmupFramesRef.current = 0;
    resetArms();
  }, [recalibrateTrigger, resetArms]);

  // ── 初始化骨骼映射 ──
  useEffect(() => {
    if(!isAllReady) return
    if (!rig || initializedRef.current) return;
    rig.updateMatrixWorld(true);

    const boneNames = [
      'upper_armL', 'forearmL',
      'upper_armR', 'forearmR',
    ];

    const snapshot = new BoneSnapshot(rig, boneNames);
    snapshotRef.current = snapshot;

    if (!snapshot.bone('upper_armL') || !snapshot.bone('upper_armR')) {
      console.error('❌ Arms3: 缺少手臂骨骼');
      return;
    }

    const sides = ['L', 'R'];
    sides.forEach(side => {
      const upperArm = snapshot.bone(`upper_arm${side}`);
      const forearm = snapshot.bone(`forearm${side}`);
      if (!upperArm || !forearm) return;

      // ── fromA: 大臂骨长方向 ──
      const upperArmParent = upperArm.parent as THREE.Bone;
      if (!upperArmParent) return;
      const upperDir = getWorldDir(upperArmParent, upperArm);
      initialWorldDirsRef.current.set(`upper_arm${side}`, upperDir);

      // ── fromB: T-pose 世界肘铰链轴 = Y，投影保证 ⟂ upperDir ──
      const worldHingeAxis = new THREE.Vector3(0, 1, 0);
      worldHingeAxis
        .sub(upperDir.clone().multiplyScalar(worldHingeAxis.dot(upperDir)))
        .normalize();

      // ── 转到大臂局部空间存储（轴附着在大臂上，锁定/运行时用大臂世界四元数追踪）──
      const upperArmWorldQ = upperArm.getWorldQuaternion(new THREE.Quaternion());
      const rawLocal = worldHingeAxis.clone()
        .applyQuaternion(upperArmWorldQ.clone().invert())
        .normalize();
      rawAxesRef.current.set(side, rawLocal);

      if (debug) {
        console.log(`📦 upper_arm${side} fromB(世界铰链):`, worldHingeAxis.toArray());
        console.log(`   rawLocal(大臂局部):`, rawLocal.toArray());
      }
    });

    if (debug) console.log('✅ Arms3 初始化完成');
    initializedRef.current = true;
  }, [rig, debug,isAllReady]);
  // ══════════════════════════════════════════════════════
  // 逐帧
  // ══════════════════════════════════════════════════════
  useFrame((_, delta) => {
    if (!isTracking) return;
    if (!initializedRef.current) return;
    const snapshot = snapshotRef.current;
    if (!snapshot) return;

    // ── 校准阶段门控：idle/countdown 时不处理 ──
    if (armsPhase === 'idle' || armsPhase === 'countdown') return

    // ── 从 store 读取平滑后的姿态数据 ──
    const {poseSmooth} = useLandmarkStore.getState()
    if (!poseSmooth || poseSmooth.length < 33) return;

    if (!calibratedRef.current) {
      warmupFramesRef.current++;
      if (warmupFramesRef.current >= WARMUP_LIMIT) {
        calibratedRef.current = true;
        if (debug) console.log('🎯 Arms3 预热完成');
      }
      return;
    }

    vec.reset();
    qua.reset();

    // ── 从 store 读取当前的锁定轴（null = 未锁定，有值 = 已锁定）──
    const curArmAxes = useCalibrationStore.getState().armAxes;

    const poseFrame = poseFrameRef.current;
    if (!poseFrame || !poseFrame.update(poseSmooth)) return;
    const getPresence = (idx: number) => poseFrame.presence(idx);

    const processArm = (side: 'R' | 'L', shoulderIdx: number, elbowIdx: number, wristIdx: number) => {
      const shoulder = poseFrame.point(shoulderIdx);
      const elbow = poseFrame.point(elbowIdx);
      const wrist = poseFrame.point(wristIdx);
      if (!shoulder || !elbow || !wrist) return;
      if (getPresence(shoulderIdx) < 0.5 || getPresence(elbowIdx) < 0.5 || getPresence(wristIdx) < 0.5) return;

      const upperState = snapshot.state(`upper_arm${side}`);
      const foreState = snapshot.state(`forearm${side}`);
      const fromA = initialWorldDirsRef.current.get(`upper_arm${side}`);
      if (!upperState || !foreState || !fromA) return;
      const upperArmBone = upperState.bone;
      const forearmBone = foreState.bone;
      const upperInitWorldQ = upperState.initialWorld;

      // ── 当前帧方向 ──
      const curUpperDir = safeNormalize(vec.v().copy(elbow).sub(shoulder));
      const curForearmDir = safeNormalize(vec.v().copy(wrist).sub(elbow));
      const armStraightDot = Math.max(-1, Math.min(1, curUpperDir.dot(curForearmDir)));

      // ── toB: 当前肘铰链轴（世界空间）──
      const curElbowAxis = vec.v().crossVectors(curUpperDir, curForearmDir);
      const bendAxisLength = curElbowAxis.length();

      // ── 锁定轴：从 store 读，有就用；没有就用原始轴 ──
      const rawLocal = rawAxesRef.current.get(side);
      if (!rawLocal) return;
      const lockedAxis = axisToVec3(curArmAxes[side]);

      // ── fromB: 同一条肘铰链轴 ──
      const workAxis = lockedAxis ?? rawLocal;
      const fromB = workAxis.clone()
        .applyQuaternion(upperInitWorldQ)
        .sub(fromA.clone().multiplyScalar(
          workAxis.clone().applyQuaternion(upperInitWorldQ).dot(fromA)
        ))
        .normalize();

      // ── 上臂 2 DOF: alignTwoVectors ──
      const blendFactor = smoothstep(bendAxisLength, 0.01, 0.03);
      let upperWorldDelta: THREE.Quaternion;

      if (blendFactor > 0.999) {
        curElbowAxis.divideScalar(Math.max(bendAxisLength, 1e-10));
        upperWorldDelta = alignTwoVectors(fromA, fromB, curUpperDir, curElbowAxis);
      } else if (blendFactor < 0.001) {
        upperWorldDelta = qua.q().setFromUnitVectors(fromA, curUpperDir);
      } else {
        curElbowAxis.divideScalar(Math.max(bendAxisLength, 1e-10));
        const fullDelta = alignTwoVectors(fromA, fromB, curUpperDir, curElbowAxis);
        const dirOnly = qua.q().setFromUnitVectors(fromA, curUpperDir);
        upperWorldDelta = qua.q().slerpQuaternions(dirOnly, fullDelta, blendFactor);
      }

      // ── 锁定前臂轴：局部空间物理验证 ──
      if (!lockedAxis && bendAxisLength > 0.03 && armStraightDot < 0.9994) {
        const upperCurWorldQ = upperArmBone.getWorldQuaternion(qua.q());
        const localUpper = curUpperDir.clone()
          .applyQuaternion(upperCurWorldQ.clone().invert()).normalize();
        const localForearm = curForearmDir.clone()
          .applyQuaternion(upperCurWorldQ.clone().invert()).normalize();

        const bendAngle = Math.acos(armStraightDot);

        const qPos = qua.q().setFromAxisAngle(rawLocal, bendAngle);
        const predPos = localUpper.clone().applyQuaternion(qPos);
        const qNeg = qua.q().setFromAxisAngle(rawLocal.clone().negate(), bendAngle);
        const predNeg = localUpper.clone().applyQuaternion(qNeg);

        const distPos = predPos.dot(localForearm);
        const distNeg = predNeg.dot(localForearm);
        const sign = distPos >= distNeg ? 1 : -1;

        let finalAxis = rawLocal.clone().multiplyScalar(sign);
        if (snapAxis) finalAxis = snapToCardinal(finalAxis);

        // 写入 store（数组格式）
        const axisData: AxisData = [finalAxis.x, finalAxis.y, finalAxis.z];
        setArmAxis(side, axisData);

        if (debug) {
          console.log(`🔒 forearm${side}:`, finalAxis.toArray(),
            sign > 0 ? '同向' : '反向',
            `| posDist=${distPos.toFixed(4)} negDist=${distNeg.toFixed(4)}`);
        }
      }

      // ── 应用上臂 ──
      const initUpperLocal = upperState.initialLocal;
      const initUpperWorld = upperState.initialWorld;
      const curUpperDelta = upperState.currentDelta;
      if (initUpperLocal && initUpperWorld && curUpperDelta) {
        const upperLocalDelta = worldTposeDeltaToLocal(
          upperArmBone, upperWorldDelta, initUpperLocal, initUpperWorld
        );
        const sf = 1 - Math.pow(smoothness, delta * 60);
        curUpperDelta.slerp(upperLocalDelta, sf);
        if (!isQuaternionValid(curUpperDelta)) curUpperDelta.set(0, 0, 0, 1);
        upperArmBone.quaternion.copy(initUpperLocal).multiply(curUpperDelta);
        upperArmBone.updateMatrixWorld(true);
      }

      // ── 应用前臂 ──
      const forearmAxis = axisToVec3(curArmAxes[side]) ?? rawAxesRef.current.get(side);
      if (!forearmAxis) return;

      let forearmWorldDelta: THREE.Quaternion;
      if (armStraightDot > 0.9994) {
        forearmWorldDelta = qua.q();
      } else {
        forearmWorldDelta = qua.q().setFromAxisAngle(forearmAxis, Math.acos(armStraightDot));
      }

      const initForeLocal = foreState.initialLocal;
      const curForeDelta = foreState.currentDelta;
      if (initForeLocal && curForeDelta) {
        const sf = 1 - Math.pow(smoothness, delta * 60);
        curForeDelta.slerp(forearmWorldDelta, sf);
        if (!isQuaternionValid(curForeDelta)) curForeDelta.set(0, 0, 0, 1);
        forearmBone.quaternion.copy(initForeLocal).multiply(curForeDelta);
        forearmBone.updateMatrixWorld(true);
      }
    };

    processArm('L', 11, 13, 15);
    processArm('R', 12, 14, 16);

    // ── 双臂都锁定后通知 UI ──
    if (armsPhase === 'calibrating' && curArmAxes['L'] && curArmAxes['R']) {
      useOnboardingStore.getState().setArmsPhase('locked');
    }
  });

  return null;
}

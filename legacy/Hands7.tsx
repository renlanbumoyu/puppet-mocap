import * as THREE from 'three'
import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { useQuatStack, useVecStack } from '../utils/mathStackPool';
import {
    HandFrame,
    alignTwoVectors,
    getWorldDir,
    isQuaternionValid,
    safeNormalize,
    smoothstep,
    smootherstep,
    worldTposeDeltaToLocal,
    snapToCardinal
} from '../ik';
import type { AxisData } from '../ik';
import { useLandmarkStore } from '../stores/landmarkStors';
import { useCalibrationStore } from '../stores/calibrationStore';
import { useOnboardingStore } from '../stores/onboardingStore';

interface Hands7Api {
    rig: THREE.Object3D | undefined,
    smoothness?: number,
    debug?: boolean,
    isTracking: boolean,
    snapAxis?: boolean,
    debugLockAxis?: boolean,
    onDebugPause?: () => void
}


/**
 * Hands7 — T-pose 定轴（拇指双向量对齐 + 四指 palmNormal 正交）+ 首帧校符号 + DIP 复用 PIP
 *
 * MCP (2 DOF): 几何推导（不变）
 *
 * 拇指 PIP:  T-pose alignTwoVectors 推导 fromC → MCP 局部空间 rawAxis
 *            → 首帧弯曲校符号（mcpWorldDelta_raw 变换理论轴 vs cross(dir01,dir12)）→ 锁定
 * 拇指 DIP:  直接复用拇指 PIP 的锁定轴
 *
 * 四指 PIP:  T-pose cross(palmNormal,mcpDir) → PIP 局部空间 rawAxis
 *            → 首帧弯曲校符号 → 锁定
 * 四指 DIP:  直接复用同指 PIP 的锁定轴
 */
export const Hands7 = ({
    rig,
    smoothness = 0.90,
    debug = false,
    isTracking,
    snapAxis = false,
    debugLockAxis = false,
    onDebugPause
}: Hands7Api) => {
    const isAllReady = useOnboardingStore((s) => s.isAllReady)
    const handFrameRef = useRef<HandFrame | null>(null);
    if (!handFrameRef.current) handFrameRef.current = new HandFrame();
    const bonesRef = useRef<Map<string, THREE.Bone>>(new Map());
    const initialLocalQuatsRef = useRef<Map<string, THREE.Quaternion>>(new Map());
    const initialWorldQuatsRef = useRef<Map<string, THREE.Quaternion>>(new Map());
    const currentDeltasRef = useRef<Map<string, THREE.Quaternion>>(new Map());

    const handDirRef = useRef<Map<string, THREE.Vector3>>(new Map());
    const handLineRef = useRef<Map<string, THREE.Vector3>>(new Map());
    const palmNormalRef = useRef<Map<string, THREE.Vector3>>(new Map());

    const initialMCPDirsRef = useRef<Map<string, THREE.Vector3>>(new Map());
    const initialMCPSplayRef = useRef<Map<string, THREE.Vector3>>(new Map());

    // PIP 原始局部轴（初始化生成，直线正确符号待定）
    // 四指：PIP 局部空间   拇指：MCP 局部空间（轴附着在父亲身上）
    const rawAxesRef = useRef<Map<string, THREE.Vector3>>(new Map());
    // 最终锁定的局部铰链轴（符号校准完成后写入）
    const lockedAxesRef = useRef<Map<string, THREE.Vector3>>(new Map());

    // ═══ 手部防抖：handLine 翻面确认 + 双重平滑 + 死区 ═══
    const FLIP_CONFIRM_FRAMES = 3;    // handLine 翻面需连续 N 帧确认
    const HAND_DEAD_ZONE = 0.012;     // 0.7° — 手部旋转死区
    const HANDLINE_SMOOTH = 0.80;     // handLine 重平滑（短向量噪声大）
    const PALMDIR_SMOOTH = 0.92;      // palmDir 轻平滑（长向量较稳定）

    // handLine 翻面确认计数器（每侧独立）
    const flipCounterRef = useRef<Map<string, number>>(new Map());
    // 平滑后的 handLine（帧间持续，翻面确认的载体）
    const smoothHandLineRef = useRef<Map<string, THREE.Vector3>>(new Map());
    // 平滑后的手掌朝向（帧间持续）
    const smoothPalmDirRef = useRef<Map<string, THREE.Vector3>>(new Map());
    // T-pose 手部尺度（wrist→middleMCP 距离），用于尺度自适应
    const handScaleRef = useRef<Map<string, number>>(new Map());

    // -校准状态-
    const setHandAxis = useCalibrationStore(s => s.setHandAxis)
    const resetHands = useCalibrationStore(s => s.resetHands)

    // -校准阶段 & 重校触发（UI 和 IK 同步）
    const handsPhase = useOnboardingStore(s => s.handsPhase)
    const recalibrateTrigger = useOnboardingStore(s => s.recalibrateHandsTrigger)

    const initializedRef = useRef(false);
    const warmupFramesRef = useRef(0);
    const calibratedRef = useRef(false);
    const WARMUP_LIMIT = 30;
    const debugPausedRef = useRef(false);
    const [debugGroup, setDebugGroup] = useState<THREE.Group | null>(null);
    const vec = useVecStack();
    const qua = useQuatStack();

    const fingerConfigs: { name: string; indices: [number, number, number, number] }[] = [
        { name: 'thumb',  indices: [1,  2,  3,  4] },
        { name: 'index',  indices: [5,  6,  7,  8] },
        { name: 'middle', indices: [9,  10, 11, 12] },
        { name: 'ring',   indices: [13, 14, 15, 16] },
        { name: 'pinky',  indices: [17, 18, 19, 20] },
    ];
    const fingerPiPKey : string[] = ['L','R'].map((side) => fingerConfigs.map(({name}) => `${name}2${side}`)).flat()
    const setHandNameKey = useCalibrationStore(s => s.setHandNameKey)

    useEffect(() => {
        if(recalibrateTrigger === 0) return
        lockedAxesRef.current.clear()
        calibratedRef.current = false
        warmupFramesRef.current = 0
        resetHands()
    },[recalibrateTrigger,resetHands])

    // ══════════════════════════════════════════════════════
    // 初始化：T-pose 下计算所有手指原始局部轴
    //   四指：cross(palmNormal, mcpDir) → PIP 局部空间
    //   拇指：alignTwoVectors 推导 fromC → MCP 局部空间
    // ══════════════════════════════════════════════════════
    useEffect(() => {
        if(!isAllReady) return
        if (!rig || initializedRef.current) return;
        rig.updateMatrixWorld(true);
        setHandNameKey(fingerPiPKey)

        const sides = ['L', 'R'];
        sides.forEach((side) => {
            const fingersNames: string[][] = Array.from({ length: 4 }, (_, i) => [
                `thumb${i + 1}${side}`,
                `index${i + 1}${side}`,
                `middle${i + 1}${side}`,
                `ring${i + 1}${side}`,
                `pinky${i + 1}${side}`
            ]);
            const boneNames = [
                `hand${side}`,
                ...fingersNames.flatMap(f => f)
            ];

            rig.traverse((obj) => {
                const bone = obj as THREE.Bone;
                if (bone.isBone && boneNames.includes(bone.name)) {
                    bonesRef.current.set(bone.name, bone);
                }
            });

            if (!bonesRef.current.get(`hand${side}`)) {
                console.error('❌ Hands7: 缺少手骨骼');
                return;
            }

            bonesRef.current.forEach((bone, name) => {
                initialLocalQuatsRef.current.set(name, bone.quaternion.clone());
                initialWorldQuatsRef.current.set(
                    name,
                    bone.getWorldQuaternion(new THREE.Quaternion())
                );
                currentDeltasRef.current.set(name, new THREE.Quaternion());
            });

            const hand = bonesRef.current.get(`hand${side}`)!;
            const middle1 = bonesRef.current.get(`middle1${side}`)!;
            const index1 = bonesRef.current.get(`index1${side}`)!;
            const pinky1 = bonesRef.current.get(`pinky1${side}`)!;
            if (!hand || !middle1 || !index1 || !pinky1) return;

            const handDir = getWorldDir(hand, middle1);
            handDirRef.current.set(side, handDir);

            const handLine = safeNormalize(
                pinky1.getWorldPosition(new THREE.Vector3())
                    .sub(index1.getWorldPosition(new THREE.Vector3()))
            );
            handLine.sub(
                handDir.clone().multiplyScalar(handLine.dot(handDir))
            ).normalize();
            handLineRef.current.set(side, handLine);

            const palmNormal = safeNormalize(
                new THREE.Vector3().crossVectors(handDir, handLine)
            );
            palmNormalRef.current.set(side, palmNormal);

            // T-pose 手部尺度：wrist → middle MCP 距离（尺度自适应基准）
            const handPos = hand.getWorldPosition(new THREE.Vector3());
            const mid1Pos = middle1.getWorldPosition(new THREE.Vector3());
            const handScale = handPos.distanceTo(mid1Pos);
            handScaleRef.current.set(side, handScale);

            // ═══ 五指 MCP 基准 + PIP 原始局部轴 ═══
            fingerConfigs.forEach(({ name: fingerName }) => {
                const bone1 = bonesRef.current.get(`${fingerName}1${side}`);
                const bone2 = bonesRef.current.get(`${fingerName}2${side}`);
                if (!bone1 || !bone2) return;

                const mcpDir = getWorldDir(bone1, bone2);
                initialMCPDirsRef.current.set(`${fingerName}1${side}`, mcpDir);

                // 拇指 CMC 独立于手掌 → 用 palmNormal 标定 twist
                // 四指 MCP 刚性连接手掌 → 用 handLine 标定 twist
                const splayRef = fingerName === 'thumb' ? palmNormal : handLine;
                const fromB = safeNormalize(
                    new THREE.Vector3().crossVectors(mcpDir, splayRef)
                );
                initialMCPSplayRef.current.set(`${fingerName}1${side}`, fromB);

                // ═══ PIP 原始局部轴 ═══
                if (fingerName !== 'thumb') {
                    // ── 四指：弯曲轴 ≈ cross(palmNormal, mcpDir) ──
                    const worldAxisRaw = safeNormalize(
                        new THREE.Vector3().crossVectors(palmNormal, mcpDir)
                    );
                    const pipInitWorldQ = initialWorldQuatsRef.current.get(`${fingerName}2${side}`)!;
                    const pipRawLocal = worldAxisRaw.clone()
                        .applyQuaternion(pipInitWorldQ.clone().invert())
                        .normalize();
                    rawAxesRef.current.set(`${fingerName}2${side}`, pipRawLocal);
                    if (debug) {
                        console.log(`📦 ${fingerName}2${side} 原始轴(四指):`, pipRawLocal.toArray());
                    }
                } else {
                    // ── 拇指：双向量对齐推导 fromC ──
                    // 人工构造"弯曲平面 ∥ 手掌平面"的姿态：
                    //   toA = handDir（手掌平面内任意方向均可）
                    //   toB = cross(toA, palmNormal)
                    //   toC = palmNormal（此时弯曲轴 = 手掌法线）
                    // alignTwoVectors 给出唯一旋转 R: T-pose → 人工姿态
                    //   fromC = R⁻¹ · palmNormal = T-pose 世界空间拇指弯曲轴
                    // 双向量约束，fromB/toB是相对于其他的向量的，不能约束向量自身的自旋。
                    const fromA = mcpDir;
                    // fromB 已在上方计算：cross(mcpDir, palmNormal)
                    const toA = handDir;
                    const toB = safeNormalize(
                        new THREE.Vector3().crossVectors(toA, palmNormal)
                    );
                    const R = alignTwoVectors(fromA, fromB, toA, toB);
                    const fromC = palmNormal.clone()
                        .applyQuaternion(R.clone().invert())
                        .normalize();

                    // 拇指弯曲轴附着在父亲 MCP 身上 -> toC是铰链轴，fromC是tpose下的铰链轴 -> 转到pip的局部空间
                    const pipInitWorldQ = initialWorldQuatsRef.current.get(`${fingerName}2${side}`)!;
                    const pipRawLocal = fromC.clone()
                        .applyQuaternion(pipInitWorldQ.clone().invert())
                        .normalize();
                    rawAxesRef.current.set(`${fingerName}2${side}`, pipRawLocal);

                    if (debug) {
                        console.log(`📦 ${fingerName}2${side} 原始轴(拇指·双向量对齐):`, pipRawLocal.toArray());
                        console.log(`   fromC(世界):`, fromC.toArray());
                        console.log(`   mcpDir(tpose):`, mcpDir.toArray());
                    }
                }
            });
        });

        if (debug) console.log('✅ Hands7 初始化完成（拇指双向量对齐 + 四指正交假设），等待首帧弯曲校准符号');
        initializedRef.current = true;
    }, [rig, debug, isAllReady,setHandNameKey]);

    // ══════════════════════════════════════════════════════
    // 逐帧
    // ══════════════════════════════════════════════════════
    useFrame((_, delta) => {
        if (!isTracking || !initializedRef.current) return;
        if (debugLockAxis && debugPausedRef.current) return;

        if (handsPhase === 'idle' || handsPhase === 'countdown') return

        // ── 从 store 同步已保存的轴到本地 ref（loadFromDisk 后才有值）──
        const curHandAxes = useCalibrationStore.getState().handAxes;
        for (const key of fingerPiPKey) {
            if (!lockedAxesRef.current.has(key) && curHandAxes[key]) {
                lockedAxesRef.current.set(key, new THREE.Vector3(...curHandAxes[key]));
            }
        }

        // 暖机：等30帧稳定后再锁定轴
        if (!calibratedRef.current) {
            warmupFramesRef.current++;
            if (warmupFramesRef.current >= WARMUP_LIMIT) {
                calibratedRef.current = true;
                if (debug) console.log('🎯 Hands7 暖机完成，开始锁定铰链轴！');
            }
        }

        const sf = 1 - Math.pow(smoothness, delta * 60);
        const sides = ['L', 'R'] as const;
        const handDataMap = { L: useLandmarkStore.getState().leftHandSmooth, R: useLandmarkStore.getState().rightHandSmooth };

        sides.forEach(side => {
            const handData = handDataMap[side];
            if (!handData || handData.length < 21) return;

            vec.reset();
            qua.reset();

            const handFrame = handFrameRef.current;
            if (!handFrame || !handFrame.update(handData)) return;
            const lm = handFrame.points;

            const hand = bonesRef.current.get(`hand${side}`);
            const handDir = handDirRef.current.get(side);
            const handLine = handLineRef.current.get(side);
            const initHandWorldQua = initialWorldQuatsRef.current.get(`hand${side}`);
            const initHandLocal = initialLocalQuatsRef.current.get(`hand${side}`);
            const curHandDelta = currentDeltasRef.current.get(`hand${side}`);
            if (!hand || !handLine || !handDir || !initHandLocal || !initHandWorldQua || !curHandDelta) return;

            // ── 1. 原始向量 ──
            // palmDir: wrist→middleMCP（长向量，较稳定）
            const rawPalmDir = safeNormalize(vec.v().copy(lm[9]).sub(lm[0]));
            const rawWristToMidLen = new THREE.Vector3().copy(lm[9]).sub(lm[0]).length();
            // handLine: index→pinky（短向量，噪声大，是翻面的根源）
            const rawHandLine = safeNormalize(vec.v().copy(lm[17]).sub(lm[5]));
            rawHandLine.sub(
                rawPalmDir.clone().multiplyScalar(rawHandLine.dot(rawPalmDir))
            ).normalize();

            // ── 2. palmDir 轻平滑（长向量稳定，不需要翻面检测）──
            let smoothPalmDir = smoothPalmDirRef.current.get(side);
            if (!smoothPalmDir) {
                smoothPalmDir = rawPalmDir.clone();
                smoothPalmDirRef.current.set(side, smoothPalmDir);
            } else {
                const palmDirSF = 1 - Math.pow(PALMDIR_SMOOTH, delta * 60);
                smoothPalmDir.lerp(rawPalmDir, palmDirSF).normalize();
            }

            // ── 3. handLine 翻面确认 + 重平滑（这是真正的噪声源）──
            let smoothHL = smoothHandLineRef.current.get(side);
            if (!smoothHL) {
                smoothHL = rawHandLine.clone();
                smoothHandLineRef.current.set(side, smoothHL);
            } else {
                let flipCount = flipCounterRef.current.get(side) ?? 0;
                const dot = smoothHL.dot(rawHandLine);
                if (dot > 0) {
                    // 同向 → 正常平滑
                    flipCounterRef.current.set(side, 0);
                    const hlSF = 1 - Math.pow(HANDLINE_SMOOTH, delta * 60);
                    smoothHL.lerp(rawHandLine, hlSF).normalize();
                    // 保持与 palmDir 的正交性
                    smoothHL.sub(
                        smoothPalmDir.clone().multiplyScalar(smoothHL.dot(smoothPalmDir))
                    ).normalize();
                } else {
                    // 反向 → 可能是噪声翻转，计数
                    flipCount++;
                    flipCounterRef.current.set(side, flipCount);
                    if (flipCount >= FLIP_CONFIRM_FRAMES) {
                        // 确认翻面，快速跟踪到新方向
                        smoothHL.copy(rawHandLine);
                        smoothHL.sub(
                            smoothPalmDir.clone().multiplyScalar(smoothHL.dot(smoothPalmDir))
                        ).normalize();
                        flipCounterRef.current.set(side, 0);
                        if (debug) console.log(`🔄 ${side}手 handLine 翻面确认 (连续${FLIP_CONFIRM_FRAMES}帧)`);
                    }
                    // 未达阈值：丢弃候选，沿用上一帧 smoothHL
                }
            }

            // ── 4. 从平滑向量推导 palmNormal（两个输入都平滑了，法线自然稳定）──
            const smoothNormal = safeNormalize(
                vec.v().crossVectors(smoothPalmDir, smoothHL)
            );

            // ── 5. 尺度置信度融合（双向量 → 单向量降级）──
            const refScale = handScaleRef.current.get(side) ?? 0.05;
            const scaleConf = smootherstep(rawWristToMidLen, refScale * 0.3, refScale * 0.7);

            let handWorldDelta: THREE.Quaternion;
            if (scaleConf > 0.999) {
                handWorldDelta = alignTwoVectors(handDir, handLine, smoothPalmDir, smoothHL);
            } else if (scaleConf < 0.001) {
                handWorldDelta = qua.q().setFromUnitVectors(handDir, smoothPalmDir);
            } else {
                const fullDelta = alignTwoVectors(handDir, handLine, smoothPalmDir, smoothHL);
                const dirOnly = qua.q().setFromUnitVectors(handDir, smoothPalmDir);
                handWorldDelta = qua.q().slerpQuaternions(dirOnly, fullDelta, scaleConf);
            }

            // ── 6. 死区 + 应用 ──
            const handLocalDelta = worldTposeDeltaToLocal(
                hand, handWorldDelta, initHandLocal, initHandWorldQua
            );
            const identityQ = qua.q();
            if (isQuaternionValid(handLocalDelta) && handLocalDelta.angleTo(identityQ) >= HAND_DEAD_ZONE) {
                curHandDelta.slerp(handLocalDelta, sf);
                if (!isQuaternionValid(curHandDelta)) curHandDelta.set(0, 0, 0, 1);
            }
            hand.quaternion.copy(initHandLocal).multiply(curHandDelta);
            hand.updateMatrixWorld(true);

            fingerConfigs.forEach(({ name, indices }) => {
                const [i0, i1, i2, i3] = indices;
                const p0 = lm[i0], p1 = lm[i1], p2 = lm[i2], p3 = lm[i3];
                if (!p0 || !p1 || !p2 || !p3) return;

                const mcpBone = bonesRef.current.get(`${name}1${side}`);
                const pipBone = bonesRef.current.get(`${name}2${side}`);
                const dipBone = bonesRef.current.get(`${name}3${side}`);
                if (!mcpBone || !pipBone || !dipBone) return;

                const dir01 = safeNormalize(vec.v().copy(p1).sub(p0));
                const dir12 = safeNormalize(vec.v().copy(p2).sub(p1));
                const dir23 = safeNormalize(vec.v().copy(p3).sub(p2));
                const isThumb = name === 'thumb';

                // ═══════════════════════════════════════════
                // MCP (bone1): 2 DOF — 几何推导
                // ═══════════════════════════════════════════
                const fromA = initialMCPDirsRef.current.get(`${name}1${side}`);
                const fromB = initialMCPSplayRef.current.get(`${name}1${side}`);
                // 保存未平滑的 worldDelta（拇指 PIP 符号校准用）
                let mcpWorldDeltaUnsmooth: THREE.Quaternion | null = null;
                if (fromA && fromB) {
                    // 拇指用 smoothNormal（CMC独立），四指用 smoothHL（MCP刚性）
                    const toB_ref = isThumb ? smoothNormal : smoothHL;
                    const toB_raw = vec.v().crossVectors(dir01, toB_ref);
                    const toB_len = toB_raw.length();
                    const blend = smoothstep(toB_len, 0.01, 0.03);

                    let mcpWorldDelta;
                    if (blend > 0.999) {
                        toB_raw.divideScalar(toB_len);
                        mcpWorldDelta = alignTwoVectors(fromA, fromB, dir01, toB_raw);
                    } else if (blend < 0.001) {
                        mcpWorldDelta = qua.q().setFromUnitVectors(fromA, dir01);
                    } else {
                        toB_raw.divideScalar(toB_len);
                        const fullDelta = alignTwoVectors(fromA, fromB, dir01, toB_raw);
                        const dirOnly = qua.q().setFromUnitVectors(fromA, dir01);
                        mcpWorldDelta = qua.q().slerpQuaternions(dirOnly, fullDelta, blend);
                    }

                    // 保存未平滑副本：同帧 landmark 直接算出的 MCP 世界增量（无滞后）
                    // 拇指 PIP 符号校准时需要它把 rawAxis 变换到当前世界空间
                    mcpWorldDeltaUnsmooth = mcpWorldDelta.clone();

                    const initLocal = initialLocalQuatsRef.current.get(`${name}1${side}`);
                    const initWorld = initialWorldQuatsRef.current.get(`${name}1${side}`);
                    const curDelta = currentDeltasRef.current.get(`${name}1${side}`);
                    if (initLocal && initWorld && curDelta) {
                        const mcpLocalDelta = worldTposeDeltaToLocal(
                            mcpBone, mcpWorldDelta, initLocal, initWorld
                        );
                        curDelta.slerp(mcpLocalDelta, sf);
                        if (!isQuaternionValid(curDelta)) curDelta.set(0, 0, 0, 1);
                        mcpBone.quaternion.copy(initLocal).multiply(curDelta);
                        mcpBone.updateMatrixWorld(true);
                    }
                }

                // ═══════════════════════════════════════════
                // PIP (bone2): 1 DOF — 定轴 + 首帧校符号
                // ═══════════════════════════════════════════
                const dot12 = Math.max(-1, Math.min(1, dir01.dot(dir12)));
                const pipKey = `${name}2${side}`;
                const pipInitLocal = initialLocalQuatsRef.current.get(pipKey);
                const pipCurDelta = currentDeltasRef.current.get(pipKey);
                let pipLocalAxis = lockedAxesRef.current.get(pipKey) ?? null;
                let pipDelta: THREE.Quaternion;

                if (!pipLocalAxis) {
                    if (isThumb) {
                        // ── 拇指：rawAxis 由 alignTwoVectors 精确推导，符号已确定 ──
                        // cross(dir01,dir12) 会因拇指 PIP 向外弯折（hyperextension）而翻转，
                        // 用它校符号等于用一个不可靠信号覆盖正确信号。直接信任 rawAxis。
                        const rawLocal = rawAxesRef.current.get(pipKey);
                        if (!rawLocal) return;
                        let finalAxis = rawLocal.clone();
                        if (snapAxis) finalAxis = snapToCardinal(finalAxis);
                        const axisData: AxisData = [finalAxis.x,finalAxis.y,finalAxis.z]
                        setHandAxis(pipKey,axisData)
                        lockedAxesRef.current.set(pipKey, finalAxis);
                        pipLocalAxis = finalAxis;
                        if (debug) {
                            console.log(`🔒 ${pipKey}(拇指·直接信任 rawAxis):`, finalAxis.toArray());
                        }
                    } else {
                        // ── 四指：cross(dir01,dir12) 方向稳定，用它校符号 ──
                        const realBendAxis = vec.v().crossVectors(dir01, dir12);
                        const bendLen = realBendAxis.length();
                        if (bendLen > 0.1) {
                            const rawLocal = rawAxesRef.current.get(pipKey);
                            if (!mcpWorldDeltaUnsmooth || !rawLocal) return;
                            // 构造理论轴（世界空间）：rawAxis 存在 MCP 局部空间，
                            // 用未平滑 MCP 世界增量把它带回世界空间与 realBendAxis 比较
                            const mcpInitWorldQ = initialWorldQuatsRef.current.get(`${name}1${side}`)!;
                            const mcpWorldQ_raw = qua.q()
                                .copy(mcpWorldDeltaUnsmooth)
                                .multiply(mcpInitWorldQ);
                            const theoryWorldAxis = rawLocal.clone()
                                .applyQuaternion(mcpWorldQ_raw)
                                .normalize();
                            const sign = theoryWorldAxis.dot(realBendAxis) >= 0 ? 1 : -1;
                            let finalAxis = rawLocal.clone().multiplyScalar(sign);
                            if (snapAxis) finalAxis = snapToCardinal(finalAxis);

                            const axisData: AxisData = [finalAxis.x,finalAxis.y,finalAxis.z]
                            setHandAxis(pipKey,axisData)
                            lockedAxesRef.current.set(pipKey, finalAxis);
                            pipLocalAxis = finalAxis;
                            if (debug) {
                                console.log(
                                    `🔒 ${pipKey}:`, finalAxis.toArray(),
                                    sign > 0 ? '同向' : '反向',
                                    `| theory·real=${theoryWorldAxis.dot(realBendAxis.clone().normalize()).toFixed(3)}`
                                );
                            }
                        }
                    }

                    // ── 调试：首次锁定拇指时可视化 ──
                    if (isThumb && debugLockAxis && !debugPausedRef.current && pipLocalAxis) {
                        const g = new THREE.Group();
                        const mcpPos = mcpBone.getWorldPosition(new THREE.Vector3());
                        const pipPos = pipBone.getWorldPosition(new THREE.Vector3());
                        // 红色：cross(dir01,dir12) — 仅供参考，不作为校准依据
                        const worldBendAxis = vec.v().crossVectors(dir01, dir12).normalize();
                        // 黄色：锁定轴在世界空间
                        const pipWorldQ = pipBone.getWorldQuaternion(new THREE.Quaternion());
                        const theoryWorldAxis = pipLocalAxis.clone()
                            .applyQuaternion(pipWorldQ)
                            .normalize();
                        g.add(new THREE.ArrowHelper(worldBendAxis, pipPos, 0.03, 0xff0000, 0.004, 0.008));
                        g.add(new THREE.ArrowHelper(theoryWorldAxis, pipPos, 0.03, 0xffff00, 0.004, 0.008));
                        g.add(new THREE.ArrowHelper(dir01, mcpPos, 0.03, 0x3366ff, 0.004, 0.008));
                        g.add(new THREE.ArrowHelper(dir12, pipPos, 0.03, 0x33ff66, 0.004, 0.008));
                        g.traverse(obj => {
                            obj.renderOrder = 999;
                            if ((obj as THREE.LineSegments).isLineSegments || (obj as THREE.Line).isLine) {
                                const mat = (obj as THREE.Line).material;
                                if (Array.isArray(mat)) {
                                    mat.forEach(m => { m.depthTest = false; m.depthWrite = false; });
                                } else {
                                    mat.depthTest = false;
                                    mat.depthWrite = false;
                                }
                            }
                            if ((obj as THREE.Mesh).isMesh) {
                                const mat = (obj as THREE.Mesh).material;
                                if (Array.isArray(mat)) {
                                    mat.forEach(m => { m.depthTest = false; m.depthWrite = false; });
                                } else {
                                    mat.depthTest = false;
                                    mat.depthWrite = false;
                                }
                            }
                        });
                        setTimeout(() => setDebugGroup(g), 0);
                        debugPausedRef.current = true;
                        onDebugPause?.();
                        const rawLocal = rawAxesRef.current.get(pipKey);
                        console.log("🛑 Hands7 调试：拇指轴锁定（直接信任 rawAxis）");
                        console.log('  🔴 cross(dir01,dir12):', worldBendAxis.toArray());
                        console.log('  🟡 锁定轴(世界):', theoryWorldAxis.toArray());
                        console.log('  🔵 dir01:', dir01.toArray());
                        console.log('  🟢 dir12:', dir12.toArray());
                        console.log('  📐 rawLocal:', rawLocal?.toArray());
                        console.log('  📌 锁定轴(local):', pipLocalAxis!.toArray());
                    }
                }

                if (!pipLocalAxis) return

                // 应用 PIP 旋转
                if (dot12 > 0.9994) {
                    pipDelta = qua.q();
                } else {
                    pipDelta = qua.q().setFromAxisAngle(pipLocalAxis, Math.acos(dot12));
                }
                if (pipInitLocal && pipCurDelta) {
                    pipCurDelta.slerp(pipDelta, sf);
                    if (!isQuaternionValid(pipCurDelta)) pipCurDelta.set(0, 0, 0, 1);
                    pipBone.quaternion.copy(pipInitLocal).multiply(pipCurDelta);
                    pipBone.updateMatrixWorld(true);
                }

                // ═══════════════════════════════════════════
                // DIP (bone3): 1 DOF — 直接复用 PIP 锁定轴
                // ═══════════════════════════════════════════
                const dot23 = Math.max(-1, Math.min(1, dir12.dot(dir23)));
                const dipKey = `${name}3${side}`;
                const dipInitLocal = initialLocalQuatsRef.current.get(dipKey);
                const dipCurDelta = currentDeltasRef.current.get(dipKey);
                let dipLocalAxis = lockedAxesRef.current.get(dipKey) ?? null;
                let dipDelta: THREE.Quaternion;

                // PIP 已锁定 → DIP 直接复用（拇指和四指统一逻辑）
                if (!dipLocalAxis && pipLocalAxis) {
                    lockedAxesRef.current.set(dipKey, pipLocalAxis.clone());
                    dipLocalAxis = pipLocalAxis;
                    if (debug) {
                        const tag = isThumb ? '(拇指)' : '';
                        console.log(`🔒 ${dipKey}${tag}:`, dipLocalAxis.toArray(), '← 复用 PIP');
                    }
                }

                if (!dipLocalAxis) return

                // 应用 DIP 旋转
                if (dot23 > 0.9994) {
                    dipDelta = qua.q();
                } else {
                    dipDelta = qua.q().setFromAxisAngle(dipLocalAxis, Math.acos(dot23));
                }
                if (dipInitLocal && dipCurDelta) {
                    dipCurDelta.slerp(dipDelta, sf);
                    if (!isQuaternionValid(dipCurDelta)) dipCurDelta.set(0, 0, 0, 1);
                    dipBone.quaternion.copy(dipInitLocal).multiply(dipCurDelta);
                    dipBone.updateMatrixWorld(true);
                }
            });
        });
    if(handsPhase === 'calibrating' && fingerPiPKey.every(name => lockedAxesRef.current.has(name))){
        useOnboardingStore.getState().setHandsPhase('locked')
    }
    });

    return (
        <>
            {debugLockAxis && debugGroup && <primitive object={debugGroup} />}
        </>
    );
};

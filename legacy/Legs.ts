import * as THREE from 'three'
import { useEffect, useRef } from 'react'
import { useQuatStack, useVecStack } from '../utils/mathStackPool';
import {
    BoneSnapshot,
    PoseFrame,
    alignTwoVectors,
    isQuaternionValid,
    safeNormalize,
    smoothstep,
    snapToCardinal,
    worldTposeDeltaToLocal,
    axisToVec3
} from '../ik';
import type { AxisData } from '../ik';
import { useFrame } from '@react-three/fiber';
import { useLandmarkStore } from '../stores/landmarkStors';
import { useCalibrationStore } from '../stores/calibrationStore';
import { useOnboardingStore } from '../stores/onboardingStore';


interface LegsProps {
    rig : THREE.Object3D | undefined,
    smoothness ?: number,
    debug ?: boolean,
    snapAxis ?: boolean
    isTracking : boolean
}

export default function Legs({
    rig,
    smoothness = 0.85,
    debug = false,
    snapAxis = false,
    isTracking
}:LegsProps) {
  const isAllReady = useOnboardingStore((s) => s.isAllReady)
  const snapshotRef = useRef<BoneSnapshot | null>(null);
  const poseFrameRef = useRef<PoseFrame | null>(null);
  if (!poseFrameRef.current) poseFrameRef.current = new PoseFrame();

  const initialWorldDirsRef = useRef<Map<string,THREE.Vector3>>(new Map());   // fromA

  const setLegAxis = useCalibrationStore(s => s.setLegAxis)
  const resetLegs = useCalibrationStore(s => s.resetLegs)

  const legsPhase = useOnboardingStore(s => s.legsPhase)
  const recalibrateTrigger =  useOnboardingStore(s => s.recalibrateLegsTrigger)

  const rawAxesRef = useRef<Map<string, THREE.Vector3>>(new Map());

  const initializedRef = useRef(false);
  const calibratedRef = useRef(false);
  const warmupFramesRef = useRef(0);
  const WARMUP_LIMIT = 30;
  // 预分配临时变量，避免每帧 GC
  const vec = useVecStack()
  const qua = useQuatStack()

    useEffect(() => {
        if(!isAllReady) return
        if(!rig || initializedRef.current) return
        rig.updateMatrixWorld(true)
    
        const boneNames = [
            'thighR','thighL',
            'shinR','shinL'
        ]

        const snapshot = new BoneSnapshot(rig, boneNames);
        snapshotRef.current = snapshot;

        if(!snapshot.bone('thighR') || !snapshot.bone('thighL')){
            console.error('❌ Legs: 缺少大腿骨骼')
            return
        }

        const sides = ['L','R']
        sides.forEach(side => {
            const thigh = snapshot.bone(`thigh${side}`)
            const shin = snapshot.bone(`shin${side}`)
            if(!thigh||!shin) return
            const thighDir = new THREE.Vector3(0,-1,0)
            initialWorldDirsRef.current.set(`thigh${side}`,thighDir)
            
            const worldHingeAxis = new THREE.Vector3(1,0,0)
            
            const thighWorldQ = thigh.getWorldQuaternion(new THREE.Quaternion())
            const rawLocal = worldHingeAxis.clone().applyQuaternion(thighWorldQ.clone().invert()).normalize()
            rawAxesRef.current.set(side,rawLocal)
        
            if (debug) {
                console.log(`📦 thigh${side} fromB(世界铰链):`, worldHingeAxis.toArray());
                console.log(`   rawLocal(大腿局部):`, rawLocal.toArray());
            }
        })
    
        if (debug) console.log('✅ Legs 初始化完成');
        initializedRef.current = true;
    },[debug,rig,isAllReady])
    
    useEffect(() => {
        if(recalibrateTrigger === 0) return
        calibratedRef.current = false
        warmupFramesRef.current = 0
        resetLegs()
    },[recalibrateTrigger,resetLegs])
    
    useFrame((_,delta) => {
        if (!isTracking) return;
        if (!initializedRef.current) return
        const snapshot = snapshotRef.current;
        if (!snapshot) return
    
        // 校准阶段：idle/countdown 时不处理
        if(legsPhase === 'idle' || legsPhase === 'countdown') return
    
        const {poseSmooth} = useLandmarkStore.getState()
        if (!poseSmooth || poseSmooth.length < 33) return;
        if (!calibratedRef.current) {
            warmupFramesRef.current++;
        if (warmupFramesRef.current >= WARMUP_LIMIT) {
            calibratedRef.current = true;
        }
        return;
        }
    
        vec.reset();
        qua.reset();
    
        // ── 从 store 读取当前的锁定轴 ──
        const curLegAxes = useCalibrationStore.getState().legAxes;
        // console.log(curLegAxes)
    
    
        const poseFrame = poseFrameRef.current
        if (!poseFrame || !poseFrame.update(poseSmooth)) return
        const getPresence = (idx : number) => poseFrame.presence(idx)
    
        const processLeg = 
        (side : 'R' | 'L',
        hipIdx : number,
        kneeIdx : number,
        ankleIdx : number) => {
            const hip = poseFrame.point(hipIdx)
            const knee = poseFrame.point(kneeIdx)
            const ankle = poseFrame.point(ankleIdx)
            if(!hip || !knee || !ankle) return
            if(getPresence(hipIdx) < 0.5 || getPresence(kneeIdx) < 0.5 || getPresence(ankleIdx) < 0.5) return

            const thighState = snapshot.state(`thigh${side}`)
            const shinState = snapshot.state(`shin${side}`)
            const fromA = initialWorldDirsRef.current.get(`thigh${side}`)
            if(!thighState || !shinState || !fromA) return
            const thigh = thighState.bone
            const shin = shinState.bone
            const thighInitWorldQ = thighState.initialWorld

            //当前帧方向
            const curThighDir = safeNormalize(vec.v().copy(knee).sub(hip))
            const curShinDir = safeNormalize(vec.v().copy(ankle).sub(knee))
            let legStraightDot = Math.max(-1,Math.min(1,curShinDir.dot(curThighDir)))

            // toB : 当前铰链轴（世界空间）
            const curKneeAxis = vec.v().crossVectors(curThighDir,curShinDir)
            const bendAxisLength = curKneeAxis.length()

            const rawLocal = rawAxesRef.current.get(side)
            if(!rawLocal) return
            const lockedAxis = axisToVec3(curLegAxes[side])

            // fromB
            const workAxis = lockedAxis ?? rawLocal
            const fromB = workAxis.clone()
                .applyQuaternion(thighInitWorldQ)
                .sub(fromA.clone().multiplyScalar(
                    workAxis.clone().applyQuaternion(thighInitWorldQ).dot(fromA)
                )).normalize()
            
            const blendFactor = smoothstep(bendAxisLength,0.01,0.03)
            let thighWorldDelta : THREE.Quaternion
            
            if(blendFactor > 0.999){
                curKneeAxis.divideScalar(Math.max(bendAxisLength,1e-10))
                thighWorldDelta = alignTwoVectors(fromA,fromB,curThighDir,curKneeAxis)
            } else if(blendFactor < 0.001){
                thighWorldDelta = qua.q().setFromUnitVectors(fromA,curThighDir)
            } else {
                curKneeAxis.divideScalar(Math.max(bendAxisLength, 1e-10))
                const fullDelta = alignTwoVectors(fromA,fromB,curThighDir,curKneeAxis)
                const dirOnly = qua.q().setFromUnitVectors(fromA,curThighDir)
                thighWorldDelta = qua.q().slerpQuaternions(dirOnly,fullDelta,blendFactor)
            } 
        
            // 锁定前臂轴
            if(!lockedAxis && bendAxisLength > 0.03 && legStraightDot < 0.994)
            {
                const thighCurWorldQ = thigh.getWorldQuaternion(qua.q())
                const localThigh = curThighDir.clone()
                    .applyQuaternion(thighCurWorldQ.clone().invert()).normalize()
                const localShin = curShinDir.clone()
                    .applyQuaternion(thighCurWorldQ.clone().invert()).normalize()
                const bendAngle = Math.acos(legStraightDot)
            
                // +rawLocal 预测
                const qPos = qua.q().setFromAxisAngle(rawLocal,bendAngle)
                const predPos = localThigh.clone().applyQuaternion(qPos)
                // -rawLocal 预测
                const qNeg = qua.q().setFromAxisAngle(rawLocal.clone().negate(),bendAngle)
                const predNeg = localThigh.clone().applyQuaternion(qNeg)
            
                const distPos = predPos.dot(localShin)
                const distNeg = predNeg.dot(localShin)
                const sign = distPos >= distNeg ? 1 : -1
            
                let finalAxis = rawLocal.clone().multiplyScalar(sign)
                if (snapAxis) finalAxis = snapToCardinal(finalAxis)
                
                const axisData : AxisData = [finalAxis.x,finalAxis.y,finalAxis.z]
                setLegAxis(side,axisData)
                
                if (debug) {
                    console.log(`🔒 shin${side}:`, finalAxis.toArray(),
                        sign > 0 ? '同向' : '反向',
                        `| posDist=${distPos.toFixed(4)} negDist=${distNeg.toFixed(4)}`);
                    }
                
                }
                //应用大腿
                const sf = 1 - Math.pow(smoothness,delta * 60)
                const initThighLocal = thighState.initialLocal
                const initThighWorld = thighState.initialWorld
                const curThighDelta = thighState.currentDelta
                if(!initThighLocal || !initThighWorld || !curThighDelta) return 
            
                const thighLocalDelta = worldTposeDeltaToLocal(
                    thigh,thighWorldDelta,initThighLocal,initThighWorld
                )
                curThighDelta.slerp(thighLocalDelta,sf)
                if(!isQuaternionValid(curThighDelta)) curThighDelta.set(0,0,0,1)
                thigh.quaternion.copy(initThighLocal).multiply(curThighDelta)
                thigh.updateMatrixWorld(true)

                //小腿
                const kneeAxis = axisToVec3(curLegAxes[side]) ?? rawAxesRef.current.get(side)
                if(!kneeAxis) return
                let shinWorldDelta : THREE.Quaternion
                if(legStraightDot > 0.9994) {
                    shinWorldDelta = qua.q()
                }else {
                    shinWorldDelta = qua.q().setFromAxisAngle(kneeAxis,Math.acos(legStraightDot))
                }
            
                const initShinLocal = shinState.initialLocal
                const curShinDelta = shinState.currentDelta
                if(!initShinLocal || !curShinDelta) return
                curShinDelta.slerp(shinWorldDelta,sf)
                shin.quaternion.copy(initShinLocal).multiply(curShinDelta)
                shin.updateMatrixWorld(true)
            }
        
            processLeg('L',23,25,27)
            processLeg('R',24,26,28)
        
            // -双腿都锁定之后通知UI
            if(legsPhase === 'calibrating' && curLegAxes['L'] && curLegAxes['R']){
                useOnboardingStore.getState().setLegsPhase('locked')
            }
    })
    
    return null
}   
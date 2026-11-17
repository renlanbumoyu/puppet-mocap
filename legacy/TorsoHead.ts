import * as THREE from 'three'
import { useEffect, useRef } from 'react'
import {
    BoneSnapshot,
    PoseFrame,
    alignTwoVectors,
    getWorldDir,
    isQuaternionValid,
    safeNormalize,
    smootherstep,
    worldTposeDeltaToLocal
} from '../ik'
import { useFrame } from '@react-three/fiber'
import { useQuatStack, useVecStack } from '../utils/mathStackPool'
import { useLandmarkStore } from '../stores/landmarkStors'
import { useOnboardingStore } from '../stores/onboardingStore'
interface TorsoHeadApi {
    rig : THREE.Object3D | undefined,
    spineSegmentCount : number,
    smoothness ?: number,
    debug ?: boolean,
    isTracking : boolean,
}
export const TorsoHead = ({
    rig,
    spineSegmentCount = 3,
    smoothness = 0.95,
    debug = false,
    isTracking,
}:TorsoHeadApi) => {
    const isAllReady = useOnboardingStore((s) => s.isAllReady)
    const vec = useVecStack()
    const qua = useQuatStack()

    const snapshotRef = useRef<BoneSnapshot | null>(null)
    const poseFrameRef = useRef<PoseFrame | null>(null)
    if (!poseFrameRef.current) poseFrameRef.current = new PoseFrame()

    const spineDirRef= useRef<THREE.Vector3>(new THREE.Vector3)

    //躯干静态基准
    const refSpineDir = useRef<THREE.Vector3>(new THREE.Vector3()) //脊柱方向（hips→neck）
    const refShoulderLine = useRef<THREE.Vector3>(new THREE.Vector3()) //肩膀连线（clavicleL→clavivleR）作为脊柱的第二轴
    
    //头和脖子静态基准
    const faceDirRef = useRef<THREE.Vector3>(new THREE.Vector3())
    const headLineRef = useRef<THREE.Vector3>(new THREE.Vector3())
    const neckDirRef = useRef<THREE.Vector3>(new THREE.Vector3())
    const neckLineRef = useRef<THREE.Vector3>(new THREE.Vector3())

    //初始化配置
    const initializedRef = useRef(false) //标记初始化
    const calibratedRef = useRef(false) //标记暖机
    const warmupFramesRef = useRef(0)
    const WARMUP_LIMIT = 30

    // ══════════════════════════════════════════════════════
    // 初始化：扫骨骼 + 提取静态基准
    // ══════════════════════════════════════════════════════   

    useEffect(() => {
        if(!isAllReady) return
        if(!rig || initializedRef.current) return
        rig.updateMatrixWorld(true)

        //骨骼映射
        const spineNames = Array.from({length : spineSegmentCount},(_,i) => `spine${i+1}`)
        const boneNames = [
            'hips',
            ...spineNames,
            'neck',
            'head',
            'clavicleL',
            'clavicleR',
        ];

        const snapshot = new BoneSnapshot(rig, boneNames)
        snapshotRef.current = snapshot

        //必须的骨骼的检查
        const requird = ['hips','spine1','neck','head']
        const missing = requird.filter((bone) => !snapshot.has(bone))
        if(missing.length > 0){
            console.error('❌ TorsoHead: 缺少必需骨骼:', missing.join(', '));
            return;
        }

        //脊柱方向的基准轴（Tpose）
        const hips = snapshot.bone('hips')
        const neck = snapshot.bone('neck')
        let spineDir !: THREE.Vector3
        if(hips&&neck) {
            spineDir = getWorldDir(hips,neck)
            refSpineDir.current = spineDir
        }
        else console.log('error1')
        //肩膀的连线基准（⊥脊椎方向）
        const clavicleL = snapshot.bone('clavicleL')
        const clavicleR = snapshot.bone('clavicleR')
        if(clavicleL && clavicleR){
            const clavicleLPosition = clavicleL.getWorldPosition(new THREE.Vector3())
            const clavicleRPosition = clavicleR.getWorldPosition(new THREE.Vector3())
            const shoulderLine = safeNormalize(clavicleRPosition.clone().sub(clavicleLPosition))

            //垂直投影
            if(spineDir)
            {
                shoulderLine.sub(
                    spineDir.clone().multiplyScalar(shoulderLine.dot(spineDir))
                ).normalize()

                refShoulderLine.current = shoulderLine
            }
            else console.log('error2')

            const faceDir = new THREE.Vector3(0,0,1)
            const headLine = shoulderLine.clone()
            headLine.sub(
                faceDir.clone().multiplyScalar(faceDir.dot(headLine))
            ).normalize()
            faceDirRef.current = faceDir
            headLineRef.current = headLine

            const neck = snapshot.bone('neck')!
            const neckPosition = neck.getWorldPosition(new THREE.Vector3())
            const clavicleCenter = new THREE.Vector3().copy(clavicleLPosition).add(clavicleRPosition).multiplyScalar(0.5)
            const neckDir = neckPosition.clone().sub(clavicleCenter)
            neckDirRef.current = neckDir
            const neckLine = shoulderLine.clone()
            neckLine.sub(
                neckDir.clone().multiplyScalar(neckDir.dot(neckLine))
            ).normalize()
            neckLineRef.current = neckLine

            if (debug) {
                if(spineDir){
                    const orthoDot = spineDir.dot(shoulderLine);
                    console.log(
                    `📐 躯干基准正交性: spineDir · shoulderLine = ${orthoDot.toFixed(10)}`
                    );
                }
            }
        }
        else if (debug) {
            console.warn('⚠️ TorsoHead: 未找到锁骨骨骼，躯干扭转约束降级为单向量');
        }

        if (debug) console.log('✅ TorsoHead3 初始化完成（静态基准 + 双向量对齐范式）');
        initializedRef.current = true;
    },[rig,spineSegmentCount,debug,isAllReady])

    useFrame((_,delta) => {
        if(!isTracking) return
        if(!initializedRef.current) return
        const snapshot = snapshotRef.current
        if(!snapshot) return
        const {poseSmooth} = useLandmarkStore.getState()
        if(!poseSmooth || poseSmooth.length < 33) return

        //预热
        if(!calibratedRef.current){
            warmupFramesRef.current ++
            if(warmupFramesRef.current >= WARMUP_LIMIT)
            {
                calibratedRef.current = true
                if(debug) console.log('🎯 TorsoHead 预热完成，开始应用旋转')
            }
            return
        }
        vec.reset() // useFrame 第一行只写这一次
        qua.reset()
        const poseFrame = poseFrameRef.current
        if (!poseFrame || !poseFrame.update(poseSmooth)) return
        const getPresence = (idx : number) => poseFrame.presence(idx)

        const shoulderLeft = poseFrame.point(11);
        const shoulderRight = poseFrame.point(12);
        const hipLeft = poseFrame.point(23);
        const hipRight = poseFrame.point(24);
        const nose = poseFrame.point(0);
        const leftEar = poseFrame.point(7);
        const rightEar = poseFrame.point(8);

        const targetRotations = new Map();
        // ═══════════════════════════════════════════════════
        // 1. 躯干：双向量对齐（脊椎方向 + 肩膀连线）
        // ═══════════════════════════════════════════════════
        if(shoulderLeft && shoulderRight && getPresence(11) > 0.5 && getPresence(12) > 0.5)
        {
            /*
                实时脊椎方向：髋中点到肩中点
            */
            const hipsOK = hipLeft && hipRight && getPresence(23) > 0.5 && getPresence(24) > 0.5

            const hipCenter = hipsOK 
                ? vec.v().copy(hipLeft).add(hipRight).multiplyScalar(0.5) 
                : null
            
            const shoulderCenter = vec.v().copy(shoulderLeft).add(shoulderRight).multiplyScalar(0.5)
            
            const curSpineDir = hipCenter 
                ? safeNormalize(vec.v().copy(shoulderCenter).sub(hipCenter))
                : spineDirRef.current
            if(hipCenter) spineDirRef.current.copy(curSpineDir)
            const curShoulderLine = safeNormalize(vec.v().copy(shoulderRight).sub(shoulderLeft))

            curShoulderLine.sub(
                vec.v().copy(curSpineDir).multiplyScalar(curShoulderLine.dot(curSpineDir))
            ).normalize()

            /**
             *  信噪比
             */
            
            //用髋关键点的平均置信度来表示信噪比
            const shoulderConf = (getPresence(11) + getPresence(12)) / 2
            const blendFactor = smootherstep(shoulderConf,0.5,0.8)

            const baseSpineDir = vec.v().copy(refSpineDir.current)
            let torsoWorldDelta
            
            if (refShoulderLine.current && blendFactor > 0.999)
            {
                //第二轴向信号好→双向量对齐
                const baseshoulderLine = vec.v().copy(refShoulderLine.current)
                torsoWorldDelta = alignTwoVectors(
                    baseSpineDir,baseshoulderLine,
                    curSpineDir,curShoulderLine
                )
            }
            else if (!refShoulderLine.current || blendFactor < 0.001)
            {
                torsoWorldDelta = qua.q().setFromUnitVectors(baseSpineDir,curSpineDir)
            }
            else {
                //过渡区
                const baseshoulderLine = vec.v().copy(refShoulderLine.current)
                const fullData = alignTwoVectors(
                    baseSpineDir,baseshoulderLine,
                    curSpineDir,curShoulderLine
                )
                const dirOnlyDelta = qua.q().setFromUnitVectors(baseSpineDir,curSpineDir)
                torsoWorldDelta = qua.q().slerpQuaternions(
                    dirOnlyDelta,fullData,blendFactor
                )
            }

            if(debug)
            {
                // 方法1：对比单位四元数，得到旋转角度（弧度），再转角度
                const unitQuat = qua.q();
                const angleRad = torsoWorldDelta.angleTo(unitQuat);
                const angleDeg = THREE.MathUtils.radToDeg(angleRad);
                console.log('躯干总旋转角度(度):', angleDeg);
            }

            if (isQuaternionValid(torsoWorldDelta)) {
                const topSpineName = `spine${spineSegmentCount}`;
                const topSpineState = snapshot.state(topSpineName);

                if (!topSpineState) return;

                // 1. 先把总世界旋转转成最上段脊椎的局部增量
                const topLocalDelta = worldTposeDeltaToLocal(
                    topSpineState.bone,
                    torsoWorldDelta,
                    topSpineState.initialLocal,
                    topSpineState.initialWorld
                );

                // 2. 按权重向下分配到每一段（越靠下权重越小）
                for (let i = 1; i <= spineSegmentCount; i++) {
                    const name = `spine${i}`;
                    const weight = i / spineSegmentCount;

                    const segDelta = qua.q().slerpQuaternions(
                    qua.q(),
                    topLocalDelta,
                    weight
                    );

                    if (isQuaternionValid(segDelta)) {
                    targetRotations.set(name, segDelta);
                    }
                }
            }
            
        }        
        // ═══════════════════════════════════════════════════
        // 2. 头：双向量对齐（脊椎方向 + 肩膀连线）
        // ═══════════════════════════════════════════════════
        if(nose && leftEar && rightEar && getPresence(0) > 0.5 && getPresence(7) > 0.5 && getPresence(8) > 0.5)
        {
            const curEarCenter = vec.v().addVectors(leftEar,rightEar).multiplyScalar(0.5)
            const curFaceDir = safeNormalize(vec.v().copy(nose).sub(curEarCenter))

            const curHeadLine = safeNormalize(vec.v().copy(rightEar).sub(leftEar))
            curFaceDir.sub(
                vec.v().copy(curHeadLine).multiplyScalar(curFaceDir.dot(curHeadLine))
            ).normalize()

            const worldDelta = alignTwoVectors(
                faceDirRef.current,headLineRef.current,
                curFaceDir,curHeadLine
            )
            if(isQuaternionValid(worldDelta))
            {
                const headState = snapshot.state('head')

                if(!headState) return
                const localDelta = worldTposeDeltaToLocal(
                    headState.bone,
                    worldDelta,
                    headState.initialLocal,
                    headState.initialWorld
                )
                targetRotations.set('head',localDelta)
            }

        }
        // ═══════════════════════════════════════════════════
        // 3. 脖子：双向量对齐（脊椎方向 + 肩膀连线）
        // ═══════════════════════════════════════════════════
        if(nose && shoulderLeft && shoulderRight && getPresence(0) > 0.5 &&getPresence(11) > 0.5 && getPresence(12) > 0.5)
        {
            const shoulderCenter = vec.v().copy(shoulderLeft).add(shoulderRight).multiplyScalar(0.5)
            const curNeckDir = safeNormalize(nose.clone().sub(shoulderCenter))

            const curNeckLine = safeNormalize(vec.v().copy(shoulderRight).sub(shoulderLeft))
            curNeckLine.sub(
                vec.v().copy(curNeckDir).multiplyScalar(curNeckLine.dot(curNeckDir))
            ).normalize()
            const worldDelta = alignTwoVectors(
                neckDirRef.current,neckLineRef.current,
                curNeckDir,curNeckLine
            )
            if(isQuaternionValid(worldDelta))
            {
                const neckState = snapshot.state('neck')

                if(!neckState) return
                const localDelta = worldTposeDeltaToLocal(
                    neckState.bone,
                    worldDelta,
                    neckState.initialLocal,
                    neckState.initialWorld
                )
                targetRotations.set('neck',localDelta)
            }
        }


        /**
         * 应用部分
         */
        const applyOrder = [
            ...Array.from({ length: spineSegmentCount }, (_, i) => `spine${i + 1}`),
            'neck',
            'head',
        ];

        const sf = 1 - Math.pow(smoothness, delta * 60)
        const identityQ = qua.q(); // 复用一个单位四元数做角度比较
        const DEAD_ZONE = 0.0087;  // 0.5° 弧度，低于此阈值视为噪声

        for(const boneName of applyOrder)
        {
            const state = snapshot.state(boneName)
            const localDelta = targetRotations.get(boneName)

            // 类型收窄防御
            if(!state || !localDelta) continue
            const bone = state.bone
            const initQuat = state.initialLocal
            const curDelta = state.currentDelta

            // 角度死区：本帧目标旋转太小 → 噪声，跳过
            if (localDelta.angleTo(identityQ) < DEAD_ZONE) continue;

            // 平滑插值：当前缓存 向 本帧目标插值
            curDelta.slerp(localDelta, sf)
                    
            if(!isQuaternionValid(curDelta)){
                curDelta.set(0,0,0,1)
            }
                    
            // 修正：使用平滑后的curDelta，不是原始localDelta！
            bone.quaternion.copy(initQuat).multiply(curDelta)
            bone.updateWorldMatrix(true,false)
        }

    })

    return null
}
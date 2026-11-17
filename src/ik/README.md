# `src/ik` — 框架无关的骨骼/输入核心层

这一层只依赖 `three`，不依赖 React、`@react-three/fiber`、Zustand 或业务 store。

## 目录

```
src/ik/
├── types.ts                 # AxisData、LandmarkLike
├── math/
│   ├── vec.ts               # safeNormalize、getWorldDir、snapToCardinal、axisToVec3
│   ├── quat.ts              # alignTwoVectors、worldTposeDeltaToLocal、isQuaternionValid
│   └── easing.ts            # smoothstep、smootherstep
├── frame/
│   ├── convertLandmark.ts   # 单点 (x, -y, -z) 转换
│   └── PoseFrame.ts         # PoseFrame / HandFrame / POSE_INDEX
├── rig/
│   └── BoneSnapshot.ts      # 被动 T-pose 骨骼快照
└── index.ts                 # barrel
```

## 最小用法

```ts
import { PoseFrame, BoneSnapshot, POSE_INDEX } from '../ik';

const pose = new PoseFrame();
pose.update(poseSmooth);

const shoulder = pose.point(POSE_INDEX.LEFT_SHOULDER);
if (shoulder && pose.presence(POSE_INDEX.LEFT_SHOULDER) >= 0.5) {
  // 使用 shoulder
}

const snapshot = new BoneSnapshot(rig, ['upper_armL', 'forearmL']);
const upperArm = snapshot.bone('upper_armL');
const state = snapshot.state('upper_armL'); // initialLocal / initialWorld / currentDelta
```

## 约定

- 输入是 MediaPipe 归一化图像坐标，统一转换为 `(x, -y, -z)`；不做宽高比补偿，也不做左右翻转。
- `PoseFrame` 的 `valid`（坐标是否有效）与 `presence`（visibility）是两件事；零向量仍然有效。
- `HandFrame` 只做坐标拷贝，不做有效性过滤，与 `Hands7` 现有逻辑一致。
- `BoneSnapshot` 只记录 T-pose 的 initial local/world 四元数和 `currentDelta`，**不负责写骨、暖机、phase、store**。构造前调用方必须 `rig.updateMatrixWorld(true)`，并确保当前处于 T-pose。
- `getWorldDir(parent, child)` 是两个骨骼原点的差，不保证等于骨骼自身朝向；本层保持原语义，不尝试用 child/grandchild 关系替换硬编码基准方向。

## 本轮不包含

求解器（双向量混合、hinge、± 符号校准）、写骨与组件状态机仍留在 `src/components`。原因是在修复 `mathStackPool` 的四元数池跨帧残留之前，抽取这些会改变逐帧行为。详见 `docs/ik-core-refactor-round1.md` 与 `docs/ik-core-refactor.md`。

## 验证

```bash
npx tsc --noEmit
npm test
```
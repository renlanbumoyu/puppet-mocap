# 阶段一规划：致命修复 + 动捕驱动模块化

> 状态：**阶段一施工完成；真机摄像头基础冒烟通过（2026-11-15），手指/腿部符号与帧率细项待玩法阶段复核**
> 2026-11-16 更新：产品方向已改为“**腿部完全不使用动捕、木偶默认悬空**”；本文中的 `LegsStage` 只作为阶段一技术迁移记录，不进入玩法。悬垂腿方案见 [secondary-motion-discussion.md](./secondary-motion-discussion.md)。
> 日期：2026-11-15
> 新项目位置：`E:\threejs作品集\puppet-mocap`（本文档所在目录）
> 原项目：`E:\threejs作品集\动捕` —— **只读，不修改任何文件**
> 阶段一不写游戏玩法，只交付"能驱动固定木偶的干净底座"

---

## 0. 一句话目标

把现有单目动捕从"通用模型校准工具"改造成一个纯 three.js 的驱动模块 `MotionDriver`：固定木偶 rig、无引导 UI、进页面就动；同时修掉四元数临时池的 identity 缺陷，为后续玩法提供一个行为可解释的基线。

---

## 1. 为什么先做这一步

### 1.1 比赛约束倒推

| 约束 | 现状 | 结论 |
|---|---|---|
| 评委点开链接 3 分钟内要玩到 | 启动链路：选模型 → 配置 → 等加载 → 骨骼映射 → 手臂校准 → 手部校准 → 腿部校准 → 开始 | 这条链路在比赛里是负资产 |
| 11/30 18:00 截止 | 距今天 15 天 | 没有时间做库级重构 |
| 作品要能讲清"怎么用" | 当前必须上传/选择模型并手动校准 | 需要零配置入口 |
| 部署到 Qoder Sites | 资源约 38MB（含 heavy 30MB） | 只保留 lite/full |

原项目的产品形态是"任意 T-pose 模型 + 引导式校准"的工具，[onboardingStore.ts](file:///E:/threejs作品集/动捕/src/stores/onboardingStore.ts) 定义了 8 个步骤和 4 个校准相位，[App.tsx](file:///E:/threejs作品集/动捕/src/App.tsx) 由 `configLocked` / `isAllReady` 两个开关串起来。这套东西对一个固定木偶游戏全部是多余的。

### 1.2 保留什么、丢弃什么

| 保留 | 原因 |
|---|---|
| `src/ik/`（math / PoseFrame / BoneSnapshot） | 30 个单测通过，框架无关 |
| `Arms3` / `Legs` / `TorsoHead` / `Hands7` 的求解与写骨逻辑 | 这是真正的资产，只搬家不改数学 |
| `public/detection.worker.js` + `wasm/` + `models/` | MediaPipe 推理管道现成可用 |
| `video/Video.tsx` 的背压与 worker 通信逻辑 | 参考实现，重写为无 store 版本 |

| 丢弃 | 原因 |
|---|---|
| `SetupWizard` / `StepBoneMap` / `CalibrationPanel` / `OnboardingTheme` 等 7 个 onboarding 文件 | 固定 rig 不需要 |
| `onboardingStore` / `boneMapStore` | 仅用于引导与校准 UI |
| `calibrationStore` 的 localStorage 持久化 | 改为编译期常量（见 §3.5） |
| `heavy` 模型（30MB） | 首屏加载不可接受 |

### 1.3 与原项目的关系

新项目是**冻结分叉**：从原项目拷贝代码，之后双向不同步。原项目继续作为"通用工具"保存，比赛项目只向前演进。

---

## 2. 核查结论

### 2.1 致命缺陷：四元数池的 identity 意图（必修）

`useQuatStack` 的 `reset()` 只回退指针，不清空池对象（[mathStackPool.ts:64](file:///E:/threejs作品集/动捕/src/utils/mathStackPool.ts#L64)）。以下 8 处把 `qua.q()` 的返回值直接当单位四元数使用：

| 文件:行 | 用法 | 读/写 |
|---|---|---|
| [Arms3.ts:277](file:///E:/threejs作品集/动捕/src/components/Arms3.ts#L277) | 直臂时 `forearmWorldDelta = qua.q()` | 只读 |
| [Legs.ts:249](file:///E:/threejs作品集/动捕/src/components/Legs.ts#L249) | 直腿时 `shinWorldDelta = qua.q()` | 只读 |
| [TorsoHead.ts:251](file:///E:/threejs作品集/动捕/src/components/TorsoHead.ts#L251) | debug 角度比较 | 只读 |
| [TorsoHead.ts:277](file:///E:/threejs作品集/动捕/src/components/TorsoHead.ts#L277) | `slerpQuaternions(qua.q(), topLocalDelta, weight)` 的**第二参数** | 只读 |
| [TorsoHead.ts:363](file:///E:/threejs作品集/动捕/src/components/TorsoHead.ts#L363) | 死区比较 `identityQ` | 只读 |
| [Hands7.tsx:398](file:///E:/threejs作品集/动捕/src/components/Hands7.tsx#L398) | 手腕死区比较 | 只读 |
| [Hands7.tsx:581](file:///E:/threejs作品集/动捕/src/components/Hands7.tsx#L581) | 直指时 `pipDelta = qua.q()` | 只读 |
| [Hands7.tsx:616](file:///E:/threejs作品集/动捕/src/components/Hands7.tsx#L616) | 直指时 `dipDelta = qua.q()` | 只读 |

**失效路径**：弯曲帧走中间分支时消耗 2~3 个槽位，伸直帧取到的槽位可能残留上一帧的上臂旋转；随后 `curForeDelta.slerp(残留值, sf)` 把前臂拉向一个历史姿态。木偶游戏里伸直四肢是高频状态，这个缺陷会直接表现为回弹/错位。

**为什么必须在搬家前修**：阶段一要把四个组件的 `useFrame` 合并进 driver，`qua.q()` 的调用次数和顺序必然变化。只要还有"依赖槽位初值"的代码，搬家后的行为就无法对照。

**修复范围（不做第二轮重构）**：

1. 在数学层新增冻结常量 `IDENTITY_QUAT`；
2. 上表 8 处改为引用该常量；
3. 新增一个单测：池写入非单位值 → `reset()` → 下一次 `q()` 仍应被视为非法初值（即代码不再依赖它）；
4. **不**抽 `scratch.ts`、**不**改 `reset()` 语义、**不**碰求解器。

**陷阱**：`TorsoHead.ts:276` 的写法是 `qua.q().slerpQuaternions(qua.q(), ...)`，第一个 `qua.q()` 是写入目标（`this`），第二个才是单位四元数输入。冻结常量只能替换第二个，替换第一个会抛 `TypeError`。其余 7 处均为只读用法，可安全替换。

### 2.2 架构耦合：动捕不是"模块"

| 组件 | 依赖 store | 每帧门控 | 副作用 |
|---|---|---|---|
| TorsoHead | onboarding(`isAllReady`)、landmark | `isTracking` | 无 |
| Arms3 | onboarding(`isAllReady`/`armsPhase`)、landmark、calibration | `isTracking`、phase、30 帧暖机 | 写回锁定轴 |
| Legs | 同上（`legsPhase`） | 同上 | 写回锁定轴 |
| Hands7 | 同上（`handsPhase`） | `isTracking`、phase | 写回锁定轴、维护 `handNameKey` |

另外两个隐式依赖：

- **`useFrame` 顺序**：App 挂载顺序是 `Torso → Arms → Hands → Legs`（[App.tsx:132](file:///E:/threejs作品集/动捕/src/App.tsx#L132)），后续阶段依赖前一阶段本帧写过的父骨骼世界姿态。顺序不能变。
- **store 读取时机**：`useCalibrationStore.getState()` 在帧首快照、`useLandmarkStore.getState()` 每帧取平滑数据。固定 rig 后这些都可以变成 driver 内部状态。

---

## 3. 目标架构

### 3.1 分层

```
┌────────────────────────────────────────┐
│ App / Scene / Game（React，可替换）     │
├────────────────────────────────────────┤
│ MocapSource                            │
│  camera → worker → 平滑 → MocapFrame   │
│  无 React / 无 store                   │
├────────────────────────────────────────┤
│ MotionDriver（纯 three，可单测）        │
│  ├ TorsoStage                          │
│  ├ ArmsStage                           │
│  ├ HandsStage（可选）                   │
│  └ LegsStage（可选）                    │
├────────────────────────────────────────┤
│ src/ik（原样拷贝：math / frame / rig）  │
└────────────────────────────────────────┘
```

约束：`src/motion/` 与 `src/input/` 只依赖 `three` 和 `src/ik`，**禁止** import React / R3F / 任何 store。用 grep 作为 CI 护栏。

`HandsStage` 是可选 stage；固定木偶只有 3 指 + 拇指（无小指），stage 启用时必须跳过小指链，不能按五指张开处理。

### 3.2 MotionDriver API 草案

```ts
export interface MocapFrame {
  pose: LandmarkLike[] | null;
  leftHand: LandmarkLike[] | null;
  rightHand: LandmarkLike[] | null;
}

export interface BakedAxes {
  armAxes: { L: AxisData | null; R: AxisData | null };
  legAxes: { L: AxisData | null; R: AxisData | null };
  handAxes: Record<string, AxisData>;
}

export interface MotionConfig {
  hands: boolean;              // 默认 false
  legs: boolean;               // 默认 false（见 §7）
  smoothness?: number;         // 默认 0.90
  axes?: BakedAxes;            // 固定 rig 时提供；缺省则运行时学习符号
  debug?: boolean;
}

export class MotionDriver {
  constructor(rig: THREE.Object3D, config?: MotionConfig);
  /** 骨骼缺失时非空；为空才可进入 update */
  readonly missingBones: readonly string[];
  /** 每帧调用一次；内部按固定顺序执行各 stage */
  update(dt: number, frame: MocapFrame): void;
  /** 回 T-pose，并清空所有 currentDelta（原 App.tsx 未清，这是有意修复） */
  reset(): void;
  setEnabled(on: boolean): void;
}
```

调用侧只需要一个 `useFrame`：

```ts
useFrame((_, dt) => driver.update(dt, frameRef.current));
```

### 3.3 执行顺序不变量

`update()` 内部顺序固定为：

```
poseFrame.update(frame.pose)
  → TorsoStage.update()
  → ArmsStage.update()
  → HandsStage.update()   // hands 启用时
  → LegsStage.update()    // legs 启用时
```

每个 stage 自带 scratch 池，在 stage 开头 `reset()`；保持"Hands 每侧循环内 reset"的现状。不共享池，避免搬家时改变槽位分配。

必须逐字保留的行为：

- 30 帧暖机；
- `0.9994` / `0.994` / `0.01~0.03` / `0.0087` / `0.012` / `0.5~0.8` / `0.80~0.92` 等阈值；
- 直肢判定、死区分支、有效性保护（含 Legs 小腿当前缺失的那个，阶段一先原样保留，记入已知问题）；
- 首帧弯曲时的 ± 符号校准；
- `updateMatrixWorld(true)` 与 Torso 的 `updateWorldMatrix(true, false)` 差异。

### 3.4 固定木偶 rig 契约

现有求解器硬编码了骨骼名与 T-pose 假设，固定 rig 必须满足：

| 部位 | 必需骨骼 |
|---|---|
| 躯干 | `hips`, `spine1..spine3`, `neck`, `head`, `clavicleL/R` |
| 手臂 | `upper_armL/R`, `forearmL/R`, `handL/R` |
| 腿部 | `thighL/R`, `shinL/R` |
| 手指（可选） | `{thumb,index,middle,ring}{1..4}{L,R}`，共 32 根；**无小指** |

T-pose 约定：手臂沿 ±X、腿沿 -Y、面朝 +Z、左右按模型自身方向（不做预览镜像）。

手指启用时另需满足：

- `hand → middle1` 沿 ±X；
- `ring1 → index1` 沿 +Z（手掌线）；
- 每指 4 节，第 4 节即指尖段；没有 `pinky1..4`；
- 手指只是可选驱动，模型的可视指骨可以一直存在。

固定木偶还可以有**可选装饰骨骼**（本设计为：视觉脚 2、手指 32、围巾 7、挂环 1，共 42 根；总骨骼 60）。求解器不读取这些骨骼，但它们不能抢占 18 根必需骨骼的名字。

如果木偶美术使用 Mixamo 等其他命名，在加载后按**静态 `renameMap`** 改名，不引入映射 UI：

```ts
const RENAME: Record<string, string> = {
  mixamorigHips: 'hips',
  mixamorigSpine: 'spine1',
  mixamorigLeftArm: 'upper_armL',
  // ...
};
```

### 3.5 校准数据：编译期固化

固定 rig 的铰链轴可以从原工具里跑一次后导出为常量，也可以让 driver 在首次弯曲时自动学习符号。建议：

| 数据 | 来源 | 备注 |
|---|---|---|
| `armAxes` / `legAxes` | 用原项目对固定 rig 校准一次，导出 JSON | 编译期常量 |
| `handAxes` | 同上（仅在启用手指时需要） | 可选 |
| 符号 | 随轴一起固化 | 避免"第一次动作决定正负"的偶然性 |

缺省常量时，driver 保留运行时符号学习作为兜底（新美术接入用），并在 `debug` 下打印 `🔒` 日志。原 `useSavedLegs` 读取过期 store 的 bug 因此被整体绕过，不再需要修复。

---

## 4. 实施步骤

| 步骤 | 内容 | 验证 | 预估 |
|---|---|---|---|
| 0 | 新建项目骨架：`vite + react + three + r3f + vitest`；拷贝 `src/ik`、四个 IK 组件、`public/{detection.worker.js, vision_bundle.mjs, wasm, models/lite+full+hand, draco, model.glb}`；`git init` + 基线 commit | `tsc` / `test` / `build` | 0.5 天 |
| 1 | **基线闸门**：在原项目 `refactor/ik-core` 分支跑 10 分钟摄像头冒烟（抬臂、屈肘、直肢、屈膝、握拳、转头）。通过则新项目从该分支拷贝，否则从 `main` 拷贝 | 目视，无代码改动 | 0.5 小时 |
| 2 | identity 修复：`IDENTITY_QUAT` + 8 处替换 + 1 个单测 | `tsc` / `test` / `build` | 0.5 小时 |
| 3 | `MocapSource`：worker 封装 + 平滑，输出 `MocapFrame`，无 store | 控制台打印帧率与点数 | 0.5 天 |
| 4 | `MotionDriver` 骨架 + `TorsoStage` 迁移 | 木偶躯干跟随 | 0.5 天 |
| 5 | `ArmsStage` 迁移（含符号锁定） | 左右臂独立、直臂干净 | 0.5 天 |
| 6 | `LegsStage` 迁移（可选） | 直腿/屈膝 | 0.5 天 |
| 7 | `HandsStage` 迁移（可选，默认关；跳过小指，仅 3 指 + 拇指） | 握拳/张开/拇指 | 1 天 |
| 8 | 程序化木偶生成器（含 3 指 + 拇指、围巾尾 3 骨蒙皮）+ `validateRig` + 最小调试页（摄像头预览、FPS、缺失骨骼提示、R 重置、空格暂停）；规格见 [puppet-rig-design.md](./puppet-rig-design.md) v2 | 见 §5 | 1~1.5 天 |

阶段一结束时的页面只做一件事：**打开 → 允许摄像头 → 木偶跟着动**。没有任何向导。

---

## 5. 验收标准

> 2026-11-15 自动验收已勾选；涉及真实摄像头姿态、1080p 推理帧率与连续帧闪烁的条目保持未勾选，见 §5.1。

- [ ] `npm run dev` 打开后，允许摄像头即可驱动，无需任何按钮或选择；**（页面链路已通，真实姿态待真机冒烟）**
- [ ] 手臂/腿部完全伸直后不回弹、不错位（与修复前录屏对比）；**（合成帧直肢漂移为 0，真机待确认）**
- [ ] 直肢、屈肘、直腿、屈膝、弯腰、转头方向正确，左右不串；**（合成帧左右隔离通过，真机待确认）**
- [x] 刷新页面后不需要重新校准；
- [x] 无摄像头 / 权限拒绝时保持 T-pose，不抛未捕获异常；
- [x] `grep -r "zustand\|react\|@react-three" src/motion src/input` 无命中；
- [x] 原有 30 个测试 + 新增 identity 测试全部通过；**（当前共 34 项：32 ik + 2 木偶）**
- [x] `npm run build` 产物不含 `pose_landmarker_heavy.task`；
- [ ] lite 模型 1080p 输入下稳定 ≥ 30fps（中端笔记本）；
- [x] `driver.reset()` 后骨骼与本帧 T-pose 完全一致（含 `currentDelta` 清零）；**（合成帧位置/四元数偏差 0）**
- [x] 程序化木偶通过 `validateRig` 自检（骨骼名、方向、原点关系、脚底 y=0）；
- [x] 总骨骼 60：18 必需 + 42 可选（手指 32、围巾 7、挂环 1、视觉脚 2），无小指；
- [ ] 头/发帽、脚/鞋头、脖子/胸腔无共面闪烁（按设计 v2 §8 清单检查截图）；**（静态截图已确认，连续帧待真机）**
- [x] 围巾尾从领口折结下连续长出，3 骨链蒙皮，跑 T-pose 与弹簧后不脱节、不二次位移；
- [ ] 手指弯曲方向正确；`hand → middle1` ±X、`ring1 → index1` +Z；**（合成帧只用运动响应做回归，真实左右手符号待真机）**
- [x] 围巾尾/挂环弹簧可在调试页开关，T-pose 后回到静止姿态；弹簧是视觉项，不阻塞主流程；
- [x] 预览页无控制台错误，最终木偶目标 < 16k 三角形、< 50 draw call。

### 5.1 施工结果（2026-11-15）

自动验收：

| 项目 | 结果 |
|---|---|
| `npm test -- --run` | 5 个测试文件、34 项全部通过 |
| `npx tsc --noEmit` | 无错误 |
| `npm run build` | 通过；`dist/assets/index-*.js` 568.66 kB（gzip 148.38 kB），产物无 `pose_landmarker_heavy.task` |
| 生产预览 | `npx vite preview --port 4173` 可加载，模型/摄像头预览/调试 HUD 正常 |
| 木偶自检 | 60 骨骼、14,140 三角形、40 draw call、8 材质、4 个蒙皮网格（每手 1 + 围巾尾 2） |
| 合成帧驱动 | 躯干/手臂/手指/腿部均产生预期局部旋转；左右侧隔离；直肢静止漂移 0 |
| `resetPose()` | 躯干、手臂、手指、腿部观测骨骼位置与四元数偏差均为 0 |
| 控制台 | 无 error；仅有摄像头被拒绝时的预期 warn 与 MediaPipe 的 info/warn |

补充说明：

- 调试页入口是纯 three.js（`src/main.ts`），没有引入 React/R3F；`package.json` 保留 React 依赖供后续 UI 使用，`src/motion` / `src/input` 不依赖 React。
- 摄像头 API 已加安全上下文守卫：局域网 HTTP 地址（如 `192.168.x.x:5173`）下 `navigator.mediaDevices` 不存在，页面会显示“摄像头需要 HTTPS 或 localhost”并保持 T-pose，不再抛未捕获 TypeError；本机开发请用 `http://localhost:5173`。
- `dist` 目前仍包含拷贝基线里的 `pose_landmarker_full.task`、`model.glb`、`draco`；它们不参与当前 lite 运行路径。Qoder Sites 部署前按 §6 的体积策略裁剪，只保留 lite + 手部模型。

```bash
npm test -- --run
npx tsc --noEmit
npm run build
npx vite preview --port 4173
```

仍待人工冒烟：

- **步骤 1 基线摄像头冒烟未执行**：原项目 `refactor/ik-core` 与第二轮重构都未经真实摄像头验证；新调试页就是本次冒烟面。
- 真人对着摄像头检查抬臂/屈肘/直肢/屈膝、左右手不串、握拳/拇指方向、弯腰/转头；
- 目标中端笔记本 1080p 下 lite 模型推理 ≥ 30fps（当前 HUD 只能证明渲染 144fps，不能代表推理帧率；`getUserMedia` 沿用原项目 1280×720 ideal，1080p 验收需先改相机约束）；
- 连续帧观察头/发帽、鞋头/脚、脖子/胸腔共面闪烁（静态截图无异常）；
- 默认机位下头顶挂环被发帽遮住，是已评审模型的尺寸/位置结果，不属于驱动缺陷；阶段二做提线时再按需要调整。
- `git init` 与基线 commit 未执行；项目当前不是 Git 仓库，需要版本库时再初始化。

---

## 6. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 第一轮重构未经摄像头验证 | 基线本身就有隐藏回归 | 步骤 1 设为硬闸门；不过就回 `main` |
| 搬家时改动求解代码 | 行为漂移，难定位 | 逐 stage 迁移，每个 stage 单独 commit + 目视回归 |
| 合并 `useFrame` 改变执行顺序 | 手臂/手部跟随父骨骼错一帧 | driver 内部固定顺序；不做并行/异步 |
| 固定 rig 的铰链符号固化错误 | 肘/膝反向弯 | 固化前用原工具验证；`debug` 下打印符号；保留运行时兜底 |
| 手指成本高、收益低 | 吃掉 1 天且不稳定 | 默认关闭，玩法不依赖手指；模型只做 3 指 + 拇指 |
| 围巾尾蒙皮二次位移 | 尾巴漂移、脱节 | 网格挂 scene 根、绑定单位矩阵、`frustumCulled=false`；T-pose/弹簧冒烟 |
| 新增部件共面 | 头/发帽、脚/鞋头闪烁 | 设计 v2 §8 清单 + 8 张截图逐项检查 |
| 弹簧被误当成玩法输入 | 手势/移动抖动 | 弹簧只读骨骼、只改局部旋转；`GestureRecognizer` 不读；最终默认关 |
| 手指/围巾抬高预算 | 超 16k 三角形 / 50 draw call | 同骨骼合并、每手 1 个 SkinnedMesh、降低球体分段 |
| 全身动捕需要退后 2~3 米 | 评委在桌前无法使用 | 玩法默认上半身；**腿部完全不使用动捕**（2026-11-16 决定），改为悬空弹簧/惯性 |
| 部署体积 | 首屏慢 | 只拷贝 lite + 手部模型；构建后检查 dist 体积 |

---

## 7. 待你确认

> 设计文档已拆分：
> - 木偶本体：[puppet-rig-design.md](./puppet-rig-design.md)（本轮评审重点）
> - 玩法与控制：[control-and-gameplay-design.md](./control-and-gameplay-design.md)（占位稿，木偶跑起来后再细化）

1. **木偶 rig**：已确认走程序化生成 + 几何体块；v2 已按反馈修完 z-fighting、围巾、手部、弹簧，预览与 8 张截图见 [puppet-rig-design.md](./puppet-rig-design.md) §12，待你评审。
2. **`model.glb`**：保留，仅作回归对照，不参与运行时。
3. **基线分支**：先花 10 分钟对 `refactor/ik-core` 做摄像头冒烟，可以吗？不通过我就从 `main` 拷贝。
4. **玩法/手势/开场**：按约定延后。补充一条现状：模型已有 3 指 + 拇指的可视指骨（驱动仍默认关闭），围巾尾/挂环已有弹簧预览；脚部弹簧因需要地面碰撞，延后。

确认后我按 §4 从步骤 0 开始施工。

---

## 8. 阶段二预告（本阶段不做）

木偶物理（完整提线、脚部弹簧与地面碰撞、瘫软）、玩法循环与计分、一键录制分享、Qoder Sites 部署。这些等底座验收通过后再设计。

围巾尾/挂环的轻量弹簧已提前做到预览里，只用于验证视觉与为提线做准备；它不是阶段一的验收项。

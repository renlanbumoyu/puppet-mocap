# 弹簧骨骼落地设计 v1

> 状态：**已实现 v1，2026-11-17；L0–L2 数学验证通过（95 测试），浏览器数值验证通过；目视风格待确认**
> 范围：围巾尾/挂环的平移惯性、悬垂腿的被动摆动；不包含提线、布料、碰撞体和完整物理引擎
> 关联：[secondary-motion-discussion.md](./secondary-motion-discussion.md)、[puppet-rig-design.md](./puppet-rig-design.md)、[control-and-gameplay-design.md](./control-and-gameplay-design.md)

---

## 1. 结论

**不把 `three-wiggle` 接进主工程，借它的世界空间思路，自己做两层弹簧。**

| 层 | 作用对象 | 做法 |
|---|---|---|
| 角弹簧 + 惯性 | 围巾尾 `scarfTailL/R2..3`、挂环 `ringBone` | 在现有 `MarionetteSprings` 的目标方向里加入 `-速度`、`-加速度` 项 |
| 2 骨标量弹簧 | `thigh`、`shin`、`foot` | 每个关节只算 1~2 个标量角，膝盖硬限位，脚掌保持接近水平 |

同时确定：

- `Locomotion` **继续写 `root`**，不为了 Wiggle 迁移 `hips`；
- 弹簧只读骨骼和根运动，不反馈给手势/移动/计分；
- 不做地面碰撞体：悬空基准 + 膝盖/脚掌限位先保证脚不穿地；
- 不引入物理引擎，不引入 `three-wiggle` 依赖；
- 提线（线条或骨骼链）另开文档讨论。

---

## 2. 为什么不直接用 `three-wiggle`

`three-wiggle@1.0.1` 的方向是对的：读取父链世界位置，让骨骼用速度插值追随。但它不适合直接套在我们的程序化木偶上：

| 问题 | 具体表现 |
|---|---|
| 递归克隆 | `WiggleBone` 会 `target.clone()` 出 wrapper，再 `wrapper.add(target)`；目标骨骼的子树会被克隆一份 |
| 可见网格重复 | 我们的刚性网格直接挂在骨骼下，套在 `thigh`、`ringBone` 上会把网格也克隆；最小测试里同一个 `headMesh` 从 1 个变 2 个 |
| 位置写入冲突 | 它每帧把 `target.position` 归零；不能套在 `hips` 或任何被 `Locomotion`/`MotionDriver` 写位置的骨骼上 |
| 没有关节约束 | 没有膝盖铰链、角度上限、地面碰撞，不能直接做悬垂腿 |
| 层级污染 | wrapper 和克隆骨骼会改变 `parent` 关系、`root.traverse` 结果和骨骼计数；`validateRig` 必须在接入前跑 |

它可以只用于“无可见网格子节点、不被驱动”的装饰骨骼，但我们仍然需要另写腿的铰链弹簧。两套系统并存不值得，所以正式实现改为自研；`three-wiggle` 只作为参考，不进入依赖。

---

## 3. 模块与数据流

```text
Locomotion
  └─ 写 root.position.x/y
        │
        ├─ MotionDriver
        │    └─ 写躯干/手臂/手指骨骼
        │
        ├─ RootMotion
        │    └─ 读 root 的实际世界位置，算 v / a
        │
        ├─ MarionetteSprings.update(dt, motion)
        │    └─ 围巾尾、挂环的角弹簧 + 惯性
        │
        └─ LegSpring.update(dt, motion)
             └─ thigh/shin/foot 的 2 骨被动摆动

顺序：Locomotion → MotionDriver → MarionetteSprings → LegSpring → 渲染
```

约束：

- `RootMotion` 读**实际世界位置**，不直接用 `Locomotion.state`，这样开场降落、reset、未来改到 `hips` 都能被弹簧感知；
- 弹簧必须在 `MotionDriver` 之后执行，读到本帧已更新的父骨骼世界矩阵；
- 两个弹簧模块都不写 `hips`、`root` 和任何被驱动骨骼；
- 所有临时向量/四元数复用，不在 `update()` 里新建对象。

建议新增：

```text
src/secondary/RootMotion.ts
src/secondary/LegSpring.ts
```

`MarionetteSprings` 保留在原位置，只扩展 `update(dt, motion)`。

---

## 4. 围巾尾 / 挂环：角弹簧 + 惯性

### 4.1 目标方向

现有公式：

```text
targetWorld = normalize(
  restWorld
  + DOWN * gravity
  + wind * windScale
  + FORWARD * bias
)
```

加入根运动惯性：

```text
targetWorld = normalize(
  restWorld
  + DOWN * gravity
  + wind * windScale
  + FORWARD * bias
  - vWorld * inertiaV
  - aWorld * inertiaA
)
```

- `vWorld`：`root` 的世界速度，单位 m/s；
- `aWorld`：`root` 的世界加速度，单位 m/s²；
- `-v` 表示身体向右时，围巾被留在左边；
- `-a` 让急停/起步多一点过冲，不是主要来源；
- 惯性项长度先 clamp 到 `0.18`，避免高速时目标方向翻到背后。

### 4.2 初始参数

| 对象 | `inertiaV` | `inertiaA` | 说明 |
|---|---:|---:|---|
| 左尾第 2 节 | 0.065 | 0.012 | 主要拖尾 |
| 左尾第 3 节 | 0.055 | 0.010 | 末端再慢一点 |
| 右尾第 2 节 | 0.060 | 0.011 | 与左侧错相 |
| 右尾第 3 节 | 0.050 | 0.009 | |
| 挂环 | 0.030 | 0.006 | 只做轻微滞后 |

保留现有 `stiffness = 80`、`damping = 7.0`；先只加惯性，不改弹簧硬度。等实际观感确定后再调。

### 4.3 挂环

挂环当前是时间函数目标，不跟随平移。第一版只加一个小惯性项：

```text
targetEuler.x += -vWorld.z * 0.02
targetEuler.z += +vWorld.x * 0.02
```

幅度很小，避免挂环像铃铛一样乱甩；如果观感不明显，保持原时间摆动即可。

---

## 5. 悬垂腿：2 骨 + 脚

### 5.1 结构

```text
hips
└─ thigh（大腿，0.40 m）
   └─ shin（小腿，0.38 m）
      └─ foot（鞋，视觉骨骼）
```

只写 `thigh/shin/foot` 的局部旋转，不改位置，不加腿骨。

### 5.2 三个标量角

| 角 | 骨骼 | 轴 | 范围 |
|---|---|---|---|
| `pitch` | `thigh` | 局部 X，前后摆 | ±18° |
| `roll` | `thigh` | 局部 Z，左右摆 | ±10° |
| `knee` | `shin` | 局部 X，膝盖弯曲 | 0°~25° |
| `footPitch` | `foot` | 局部 X，脚掌俯仰 | ±8° |

`foot` 的 `footPitch` 由 `pitch + knee` 反推，保持鞋底大致水平。

### 5.3 输入

把世界速度/加速度转到 `hips` 局部：

```ts
qHipsInv = hips.getWorldQuaternion(q).invert();
vLocal.copy(vWorld).applyQuaternion(qHipsInv);
aLocal.copy(aWorld).applyQuaternion(qHipsInv);
```

这样躯干转向时，腿的“前后/左右”仍然按身体方向解释。

### 5.4 目标角（第一版）

```text
pitchTarget = clamp(
  0.16 * vLocal.z
  + 0.015 * aLocal.z
  + 0.02 * sin(t * 1.7 + phase),
  -18°, +18°
)

rollTarget = clamp(
  -0.10 * vLocal.x
  - 0.012 * aLocal.x,
  -10°, +10°
)

kneeTarget = clamp(
  3°
  + 0.10 * speedXZ
  + 0.15 * max(0, -vLocal.y)
  + 0.04 * max(0, -aLocal.y),
  0°, 25°
)

footTarget = clamp(
  -0.85 * (pitch + knee),
  -8°, +8°
)
```

符号说明：

- 身体向 +Z 移动时，腿应留在 -Z，`pitchTarget` 为正；
- 身体向 +X 移动时，腿应留在 -X，`rollTarget` 为负；
- 身体下降时膝盖多弯一点；
- 符号先用调试轴确认，确认后再写死；如果反了只翻对应项的符号，不改公式。

### 5.5 标量弹簧积分

每个角独立积分：

```text
vel += (target - value) * stiffness * dt
vel *= exp(-damping * dt)
vel = clamp(vel, -maxOmega, +maxOmega)
value += vel * dt

if value >= max && vel > 0: value = max; vel = 0
if value <= min && vel < 0: value = min; vel = 0
value = clamp(value, min, max)
```

| 角 | stiffness | damping | maxOmega |
|---|---:|---:|---:|
| `pitch` | 70 | 9.0 | 12 rad/s |
| `roll` | 55 | 8.0 | 10 rad/s |
| `knee` | 80 | 9.0 | 12 rad/s |
| `footPitch` | 55 | 10.0 | 8 rad/s |

比四元数角速度更稳，也更容易做硬限位：到达限位时清零同向速度，避免积分饱和。大 dt 用 `Math.min(dt, 0.1)`，避免跳帧时炸开。

数值扫描（10 秒、初值 1、目标 0）显示，这四组参数在 `1/30`、`1/60`、`1/120` 和 `0.1 s` 步长下都稳定，最终误差在 `1e-18` 以下；`dt=0.1` 时最慢约 `1.1 s` 收敛到 1% 以内。

### 5.6 写回四元数

```ts
qThigh.copy(restThigh)
  .multiply(qx(pitch))
  .multiply(qz(roll));

qShin.copy(restShin)
  .multiply(qx(knee));

qFoot.copy(restFoot)
  .multiply(qx(footPitch));
```

- `restThigh/restShin/restFoot` 从 `marionette.restQuaternions` 取；
- 先 X 后 Z 的顺序在小角度下差异很小，接入后用骨骼轴确认；
- 膝盖只绕局部 X，不可能反折或侧扭；
- 脚掌限角 ±8°，不让鞋尖向下扎。

### 5.7 左右差异

- 右腿相位加 `0.35 rad`，增益加 10%；
- 不要两条腿完全同步；
- 不做左右交替走路，木偶是被动悬挂，不是步行循环。

### 5.8 悬空与地面

第一版不做脚底碰撞体，靠三件事保证不穿地：

1. `root` 基准抬高 `0.05 m`，`Locomotion` 的 `basePosition.y` 和 `minY` 也取 0.05；
2. 腿摆是绕髋的钟摆，摆动时脚会升高，不会降低；
3. 脚掌限角 ±8°，鞋尖最多向下约 3 cm，仍高于舞台。

如果以后允许 `DOWN` 把身体降到脚尖贴地，再加脚底接触约束；不要在本版引入碰撞体。

---

## 6. 根运动状态

### 6.1 采集

```text
current = root.getWorldPosition()
vRaw = (current - previous) / dt
aRaw = (v - previousV) / dt
a = lerp(a, aRaw, 1 - exp(-8 * dt))
```

- 第一帧 `v = a = 0`；
- `reset()`、开场降落、传送后调用 `RootMotion.reset()`，避免一帧巨大加速度；
- `|a|` 限制到 20 m/s²，`|v|` 限制到 5 m/s；
- 不读 `Locomotion.state`，因为它不包含开场/外部位移。

### 6.2 提供

```ts
interface SpringMotion {
  velocity: THREE.Vector3;      // 世界 m/s
  acceleration: THREE.Vector3;  // 世界 m/s²
}
```

`MarionetteSprings` 直接用世界量；`LegSpring` 自己转到 `hips` 局部。

---

## 7. 启动、重置与互斥

- `reset()`：`RootMotion.reset()`、两个弹簧模块清零速度并把骨骼恢复到静止四元数；
- `setEnabled(false)`：围巾/挂环/腿全部回到静止姿态，不保留残余摆动；
- T-pose、关节测试、开场前都调用 reset；
- `LegSpring` 与 `LegsStage` 互斥：玩法关闭 `LegsStage`，`MotionDriver` 的 `legs` 保持 `false`；
- `validateRig` 仍在初始化时执行；自研弹簧不重挂骨骼，不会破坏 60 骨契约；
- 弹簧不进入 `GestureRecognizer`、`Locomotion` 或计分。

---

## 8. 数学验证与验收

### 8.1 原则

目测只负责“像不像木偶”，**正确性必须在 Node + Vitest 里验证**，不依赖浏览器。

现有基础已经具备：

- `vitest.config.ts` 的测试环境是 `node`；
- `src/puppet/puppet.test.ts` 已在无浏览器环境创建程序化木偶、检查 60 骨和弹簧复位；
- `src/locomotion/Locomotion.test.ts` 已用固定步长验证根运动；
- 当前 7 个测试文件、52 个测试全部通过，`tsc --noEmit` 通过。

测试分四层：

| 层 | 验证对象 | 手段 | 需要浏览器 |
|---|---|---|---|
| L0 纯数学 | 目标函数、标量弹簧、限位、稳定性 | Vitest，不创建 Three.js 对象 | 否 |
| L1 模块集成 | `RootMotion`、围巾/挂环、腿弹簧 | Vitest + Three.js 对象，固定步长 | 否 |
| L2 Rig 几何 | 骨骼父链、网格数量、鞋底世界包围盒 | `createMarionette` + `validateRig` | 否 |
| L3 观感 | 拖尾幅度、木头感、抖动、z-fighting | 浏览器 `manual-intent` | 是 |

这不是形式化定理证明，而是**确定性的数值验证**：对参数网格、固定输入和随机种子做可重复的轨迹断言。形式化证明的成本远高于本项目收益，且不能覆盖渲染观感。

### 8.2 为测试而设计的接口

- `ScalarSpring` 做成纯数学类，不依赖 Three.js；输入 `target/dt/limits`，输出 `value/velocity`；
- `computeLegTargets(vLocal, aLocal, time, side)` 和 `computeScarfInertia(vWorld, aWorld)` 做成纯函数，便于单独断言符号和钳制；
- `MarionetteSprings.update(dt, motion)` 接收注入的根运动，并提供 `setWindEnabled(false)` 供确定性测试关闭风场；
- `LegSpring` 的相位和增益差可关闭，测试时左右腿可设成相同参数；
- 两个模块都提供 `debugSnapshot()`，HUD 和测试读同一份数据；
- 测试用固定步长循环，不依赖 `requestAnimationFrame`、时钟或 DOM。

### 8.3 L0：纯数学测试

| 测试 | 输入 | 断言 |
|---|---|---|
| 平衡点 | `value=target, vel=0` | 连续 1000 帧变化 < `1e-12` |
| 上限/下限 | 初始值远超范围，目标在范围内 | 永不越界；贴限位时同向 `vel` 被清零，无积分饱和 |
| 稳定性扫描 | `k=55~80`、`c=8~10`、`dt=1/30~0.1` | 10,000 帧无 NaN，`maxAbs(value) <= 1.001 * initial` |
| 收敛时间 | 60 fps，初值 1，目标 0 | 2 秒内 `abs(value) < 0.01` |
| 符号 | 纯 `+v.z` / `+v.x` / `-v.y` | `pitch > 0`、`roll < 0`、`knee` 增大 |
| 线性 | 未触发钳制时 `pitch/roll` 满足 `T(v1+v2)=T(v1)+T(v2)`；`knee` 使用 `hypot`，不按向量线性断言 | 误差 < `1e-9` |
| 角速度上限 | 大误差阶跃 | `maxAbs(vel) <= maxOmega` |
| dt 防护 | `0`、负数、`NaN`、`0.5` | 不改变状态；`0.5` 被钳到 `0.1` |
| 确定性 | 同一输入序列跑两次 | 结果逐项差 < `1e-12` |

设计参数预演（Node 临时脚本，非项目代码；2 秒，关闭风/相位）：

| 输入 | `pitch` | `roll` | `knee` | `foot` |
|---|---:|---:|---:|---:|
| 静止 | 0° | 0° | 3.0° | -2.6° |
| `v.z = +1.2` | +11.0° | 0° | 9.9° | -8.0°（钳制） |
| `v.x = +1.2` | 0° | -6.9° | 9.9° | -8.0°（钳制） |
| `v.y = -0.7` | 0° | 0° | 9.0° | -7.8° |

在 `1/30`、`1/60`、`1/120`、`0.1 s` 步长下均无 NaN，膝盖最大值 < 11°，脚掌不超过 8°。这组数字说明符号和限位是对的；是否“好看”仍留给 L3。

建议文件：

```text
src/secondary/ScalarSpring.test.ts
src/secondary/LegTargets.test.ts
```

### 8.4 L1：模块集成测试

| 测试 | 方法 | 断言 |
|---|---|---|
| 围巾滞后方向 | 同一帧分别算“含惯性/不含惯性”的目标方向 | `dot(targetWithInertia - targetWithout, vWorld) < 0`，且横向分量不为 0 |
| 围巾加速度项 | 只给 `+a`、`v=0` | 目标方向与 `a` 相反 |
| 腿的符号 | 固定 `vLocal`，关闭相位和风 | `pitch/roll/knee` 与 §5.4 的符号一致 |
| 左右不同步 | 恒速 1 秒 | `kneeL` 与 `kneeR` 差值大于阈值 |
| 松开收敛 | 恒速后 `v=a=0`，关闭风/相位 | 2 秒内回到零运动平衡目标（膝盖约 3°），速度衰减到 0 |
| 复位 | 随机跑 10 秒后 `reset()` | 复位瞬间四元数角差 < `1e-9`，所有速度 = 0 |
| 随机模糊 | 固定种子，10,000 帧随机 `v/a` | 无 NaN、无越界、无单帧跳变 |
| 步长鲁棒 | 30/60/120/240 fps | 最终角度差 < 2°，限位仍然成立 |

### 8.5 L2：Rig 几何测试

| 测试 | 方法 | 断言 |
|---|---|---|
| 骨骼契约 | 初始化时、`root` 抬高前跑一次 `validateRig`；运行后只查结构不变量 | `errors` 为空，骨骼仍为 60 |
| 无网格复制 | 统计 `root.traverse` 的 mesh 数量和 `headMesh` 数量 | 运行 10,000 帧后不变 |
| 无重挂骨骼 | 记录围巾链和腿链的 `parent.name` | 运行前后完全一致 |
| 鞋底间隙 | 每帧对鞋体 `Box3` 取世界最小 y | 所有手动意图和随机输入下 `minY >= 0.02` |
| 膝盖轴向 | `shin` 相对静止四元数 | 只含局部 X 分量，`abs(y), abs(z) < 1e-9`，角度在 `[0, 25°]` |
| 脚掌轴向 | `foot` 相对静止四元数 | 只含局部 X 分量，角度在 `[-8°, 8°]` |
| 单帧跳变 | 记录每帧骨骼世界位置 | 单帧位移 < `0.05 m`，爆发时也不瞬移 |

鞋底测试必须用 `Box3` 的真实世界包围盒，不能只看骨骼原点；鞋头盖和鞋体都要算。

注意：现有 `validateRig` 的鞋底检查以 `y=0 ± 0.01` 为基准。悬空偏移必须在它之后施加，或者给 `validateRig` 增加 `soleY` 参数。第一版采用前者：**先 `validateRig`，再把 `root` 抬到 0.05**；运行后的测试只检查骨骼数、父链和网格数，不重复跑带鞋底世界坐标的整套自检。

建议文件：

```text
src/secondary/RootMotion.test.ts
src/secondary/MarionetteSprings.test.ts
src/secondary/LegSpring.test.ts
src/puppet/springGeometry.test.ts
```

### 8.6 L3：浏览器目视

只验收无法数值化的部分：

- 左/右移动：围巾向反方向拖，腿向反方向摆；
- 上/下移动：围巾上下滞后，腿下降时膝盖略弯；
- 急停：围巾回摆一次，腿不抖；
- 静止：只有轻微风摆，不持续抖动；
- 木头感：腿像木段，不像橡皮绳；
- 围巾尾连续，不从领口脱节；
- 没有 z-fighting、网格复制、骨骼断裂。

### 8.7 验收门槛

```text
npm test
npm run typecheck
```

必须同时满足：

- 52 个现有测试继续通过；
- 新增弹簧数学测试全部通过；
- 无 NaN、无限位越界、无网格复制、无骨骼父链变化；
- 鞋底最小世界 y >= 0.02 m；
- 2 秒内收敛，复位误差 < 1e-9；
- 浏览器目视只用于风格确认，不能替代上述数值门槛。

### 8.8 HUD 数值

调试面板显示：

```text
vx / vy / ax / ay
pitch / roll / knee / footPitch
scarf target 的 X/Y/Z
foot sole y（左右）
```

HUD 与测试读取同一个 `debugSnapshot()`，避免“面板显示一套、测试断言另一套”。

---

## 9. 实施顺序

| 步骤 | 内容 | 验收 |
|---|---|---|
| 1 | `ScalarSpring` + 目标纯函数 + L0 测试 | 稳定性、限位、收敛、符号全部通过 |
| 2 | `RootMotion` + `MarionetteSprings` 惯性 + L1 测试 | 目标方向与速度相反、2 秒内收敛、无网格变化 |
| 3 | `LegSpring` + 悬空基准 + L1/L2 测试 | 鞋底 `minY >= 0.02`、膝盖只绕 X、无网格复制 |
| 4 | HUD、开关、reset、浏览器目视 | 数值门槛全过后，只确认木头感和拖尾风格 |

先做 1 的纯数学测试，再接 Three.js 对象；不要先写视觉效果再补断言。

### 9.1 实现状态（2026-11-17）

- 步骤 1–4 代码已落地：`ScalarSpring`、`LegTargets`、`inertia`、`RootMotion`、`MarionetteSprings` 惯性、`LegSpring`、`suspension`，并接入 `main.ts`（动画顺序、reset、T 开关、HUD、`__PUPPET_DEBUG__`）。
- `npm test`：14 文件 / 95 测试通过；`npm run typecheck`、`npm run build` 通过。
- L2 几何：悬空基准 `root.y = 0.05` 在 `validateRig` 之后施加；方向移动与随机意图下鞋底 `minY >= 0.02`（实测最低约 0.046）；膝盖/脚掌相对 rest 的局部四元数 `y/z < 1e-9`；骨骼数 60、父链与网格数不变。
- 浏览器数值验证：手动意图 right/up/down/left 全行程，`up` 到 `y≈0.85`、`down` 回到 `y=0.05`、水平到半径 ±1.1；reset 后 `root=(0,0.05)`、鞋底 0.05、弹簧时间归零；控制台无 error/warn。
- 轴纯度说明：大腿是 `rest * qx(pitch) * qz(roll)`，两个小角度旋转复合后四元数会出现自然 Y 分量，这不是扭转；硬断言只针对膝盖/脚掌的纯 X。
- 未完成：内嵌浏览器视口隐藏，截图不可用；木头感/拖尾风格需用户在可见浏览器里目视确认。真实摄像头手势验收仍待做。

---

## 10. 明确不做

- 不把 `three-wiggle` 作为运行时依赖；
- 不做布料模拟、头发模拟、脚部碰撞体；
- 不做完整物理引擎、ragdoll、道具接触；
- 不增加腿骨数量；
- 不做提线，提线见 [strings-design.md](./strings-design.md)；
- 不让弹簧反馈给手势、移动或计分。

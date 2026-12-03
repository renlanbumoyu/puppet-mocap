# 手势控制设计 v1（交流稿）

> **2026-11-20 历史范围说明**：本文保留旧肩/肘/腕识别器及其调试记录，不再作为新玩法的输入合同。新玩法改为手指横移、独立捏合跳跃和自动下降，见 [手指控制、跳跃与碰撞演出](./finger-control-and-performance-design.md)。下文四向臂势、自由升降和“不做手指”只适用于旧模式；当前代码尚未因本次设计而改变。

> 状态：**v1 基础实现完成；手动意图/姿态测试通道与调参面板已接入；相机真机验收待做；当前姿态的真人触发难度尚未验证（用户反馈偏难，2026-11-16）**
> 日期：2026-11-15（2026-11-16 澄清坐标空间并完成识别器/调试通道；同日补记可调性与已知风险）
> 关联：[control-and-gameplay-design.md](./control-and-gameplay-design.md)、[puppet-rig-design.md](./puppet-rig-design.md)
> 范围：手势语义、判据空间基准向量、分量匹配、门控、阈值与状态机；不包含关卡和具体玩法
> 输入：只使用 Pose 的肩、肘、腕（11–16），不依赖手部 21 点

---

## 1. 结论先行

| 手势 | 玩家姿态 | 识别平面 | 输出意图 |
|---|---|---|---|
| 左移 | 左臂伸直跨过身体，指向屏幕左；右臂在身前弯折 | XZ | `LEFT` |
| 右移 | 右臂伸直跨过身体，指向屏幕右；左臂在身前弯折 | XZ | `RIGHT` |
| 上移 | 双臂向前上方举，肘基本伸直 | YZ | `UP` |
| 下移 | 双小臂向下（允许略向前），肘弯曲；上臂不前举过头 | YZ | `DOWN` |

- 四个手势都只比较**大臂向量** `a`（肩→肘）和**小臂向量** `b`（肘→腕）；
- 每个手势有两条胳膊的“造型”，不是只看一条胳膊；
- 用平面投影后的分量点积作为相似度，不使用图像坐标差分；
- 保持姿态移动，松开即停；不设单独的“起跑/停止”手势；
- 上一版玩法文档中的“双臂水平张开起跑、双臂放下停止”作废。

---

## 2. 前提与坐标

### 2.1 判据空间（相机对齐，不是木偶世界系）

手势模块消费的是 MediaPipe Pose 的 `landmarks[0]`：x/y 按画面宽高归一化，z 是相对深度；[PoseFrame.ts](../src/ik/frame/PoseFrame.ts) 只做 `(x, -y, -z)`。所以本文统一称它为**相机对齐的归一化判据空间**；它不是 Three.js 的木偶世界坐标，也不是米制世界坐标。§2.3 再做宽高比修正后，才用于方向点积。

沿用这个坐标转换：

```text
+X = 屏幕右 = 木偶的左侧（木偶面向相机）
+Y = 上
+Z = 朝向相机
```

玩家也面向相机，所以：

- 玩家的**左侧**在屏幕右（+X）；
- 玩家的**身体右侧**在屏幕左（−X）。

本文的“左移/右移”以**屏幕方向**为准：

- 左移 = 朝屏幕左 = 玩家的身体右侧；
- 右移 = 朝屏幕右 = 玩家的身体左侧。

因此“左臂伸直指向身体右侧”对应判据空间 **−X**。这与“手臂指哪边、木偶往哪边走”的直觉一致。

**为什么这个空间够用：**

- 只消费 `E-S`、`W-E` 的方向，原点和整体缩放会被单位化消掉；
- 左右/上下的控制语义本来就是屏幕方向，用相机对齐轴比用木偶世界系更直接；
- 木偶的 `root`、骨骼矩阵和舞台变换都不参与手势计算。

**边界：**

- 相机 roll/俯仰、玩家大幅转身会旋转判据轴；当前按“正对镜头、相机基本水平”设计；
- 归一化 z 的精度低于 x/y，所以 Z 主要做前后门控和容差，不拿来做米制距离；
- MediaPipe 同时提供 `worldLandmarks`（米制、髋部原点），当前链路没有读取。若实测透视或侧身误差明显，再评估接入，并用同一批动作做 A/B；v1 不以它为依赖。

换句话说：手势层不需要知道木偶世界系，也不把 MediaPipe 坐标传给 `Locomotion`；它只输出离散意图。

### 2.2 关键点

```text
左肩 S_L = 11    左肘 E_L = 13    左腕 W_L = 15
右肩 S_R = 12    右肘 E_R = 14    右腕 W_R = 16
```

11/13/15 是玩家的**解剖学左侧**，不是画面左侧；玩家面向相机时，它出现在画面右侧。

不读取手部关键点；即使 `hands=false`，手势仍可用。

> 关于“上下只看 z 平面”：手势比较使用 **Y-Z 平面**，也就是“上下 + 前后”的矢状面。它不是移动轴；上下移动当前走 `root.y`。`hips` 迁移是可选项，`three-wiggle` 实测不需要它为平移惯性服务。单独看 Y 会丢失前后信息，单独看 Z 又无法区分上下，所以这里保留 Y 和 Z 两个分量。

### 2.3 宽高比修正

MediaPipe 的 x 以画面宽度归一化，y 以画面高度归一化；直接使用会让斜向角度随窗口比例变形。手势模块单独做一次修正：

```text
r = videoWidth / videoHeight

# 直接使用原始 MediaPipe landmarks 时
a_s = normalize(
  ( (E_s.x - S_s.x) * r,
    -(E_s.y - S_s.y),
    -(E_s.z - S_s.z) * r )
)

b_s = normalize(
  ( (W_s.x - E_s.x) * r,
    -(W_s.y - E_s.y),
    -(W_s.z - E_s.z) * r )
)
```

`s ∈ {L, R}`。`r` 对 x、z 使用同一尺度（MediaPipe 的 z 约与 x 同尺度）；若拿不到视频尺寸，第一版按 1280×720 取 `r = 1.778`。

如果已经使用 `PoseFrame.point()` 的 `(x, -y, -z)`，不要再取负，只需：

```text
a_s = normalize( (dx * r, dy, dz * r) )
b_s = normalize( (dx * r, dy, dz * r) )
```

其中 `dx/dy/dz` 是 `PoseFrame` 中肘减肩、腕减肘的差值。

当前 `MocapFrame` 不携带 aspect，施工时可由 `MocapSource` 把 `videoWidth/videoHeight` 传给 `GestureRecognizer`，或在 `MocapFrame` 增加 `aspect` 字段。

### 2.4 向量有效条件

- 参与计算的关键点 `presence ≥ 0.5`；
- 肩宽 `L0 = |S_L - S_R| > 0.03`（修正后的归一化坐标）；
- 平面投影长度小于 `0.25` 时视为退化，余弦记 0，不做触发。

---

## 3. 手势语义

### 3.1 左移 / 右移

**左移：**

- 左臂（指向臂）从肩到腕接近一条直线，跨过身体，指向屏幕左；
- 右臂（支撑臂）在躯干前方弯折，手停在胸前，不参与指向；
- 相对于胸前，指向臂略微向前 +Z，避免贴胸。

**右移：** 完全镜像。

- 右臂伸直指向屏幕右；
- 左臂在身前弯折。

“指向臂”和“支撑臂”都有约束，因此只伸一条胳膊不会触发。

### 3.2 上移

- 双臂向前上方举，肘接近伸直；
- 目标方向约为“离竖直向上 21.6°，再稍微朝相机”；
- 选择前上方而不是正上方，是为了坐着时手臂不离画面太远；
- 左右两侧不要求完全对称，允许有少量外展。

### 3.3 下移

- 上臂保持在身体前侧或自然下垂，不举过头；
- 双小臂向下，允许略向前；肘必须弯曲；
- 这个动作在坐姿下可完成；基准向量略向前，是为了让双手尽量留在画面内，但竖直向下也在容差内；
- 不允许用“双臂直直垂下”触发：直臂的肘弯曲度不够，会被门控拒绝。

### 3.4 移动语义

手势本身只输出四个意图，不直接改骨骼。已确认的映射：

```text
LEFT  → root.x 减小（屏幕左）
RIGHT → root.x 增大（屏幕右）
UP    → root.y 增大（升起）
DOWN  → root.y 减小（下降）
```

上下是升降，不是舞台前后；当前实现把 `root.y` 最低钳到 0，避免鞋底穿进地面。悬空方案会把最低高度改为身体根（`hips`）的悬空基准，脚底不穿地但不承重；具体数值待定，`hips` 迁移本身不是 Wiggle 的前置条件。

左右语义如果之后发现反了，只改两个符号：`T_Lpoint/T_Rpoint` 的 X 符号，以及 `Locomotion` 的 `dx` 符号；分数公式、门控和阈值都不动。

> 架构备注（2026-11-17）：当前 `Locomotion` 写 `root`；`three-wiggle` 实测表明，仅为平移惯性不需要迁移到 `hips`，`root` 仍可作为移动根。只有需要“身体根 / 场景锚点”分离或使用 `WiggleControl` 把 `hips` 当拖拽根时，才做迁移；迁移后本节所有 `root.x/root.y` 应理解为 `hips` 位移，手势判据、分数公式和阈值不变。详见 [secondary-motion-discussion.md](./secondary-motion-discussion.md)。

---

## 4. 基准向量（具体参数）

以下向量都表达在 §2.1 的判据空间中，均为单位向量，分量顺序为 `(X, Y, Z)`。它们不是木偶骨骼的世界方向。

- `X`：屏幕右；
- `Y`：上；
- `Z`：朝相机。

### 4.1 指向臂

| 名称 | 基准向量 `(X,Y,Z)` | 几何含义 |
|---|---|---|
| `T_Lpoint` | **(−0.940, 0.000, +0.341)** | 左臂指向屏幕左，略朝相机 |
| `T_Rpoint` | **(+0.940, 0.000, +0.341)** | 右臂指向屏幕右，略朝相机 |

`T_Lpoint` 与 −X 的夹角：

```text
acos(0.940) = 19.9°
```

`T_Rpoint` 与 +X 的夹角同为 19.9°。指向臂的大臂和小臂都向这个方向靠近。

### 4.2 支撑臂（身前弯折）

支撑臂在左右手势里形状相同，不按左右镜像 X：

| 名称 | 基准向量 `(X,Y,Z)` | 几何含义 |
|---|---|---|
| `T_supportUpper` | **(0.000, −0.940, +0.341)** | 大臂向下、略向前 |
| `T_supportFore` | **(0.000, +0.200, +0.980)** | 小臂向前、略向上，手在身前 |

关节造型：

```text
大臂与竖直向下夹角 = acos(0.940) = 19.9°
小臂与 +Z 夹角     = acos(0.980) = 11.5°
肘弯曲角           = acos(T_supportUpper · T_supportFore)
                   = acos(0.146)
                   = 81.6°
```

支撑臂不要求完全复制这两个方向；识别时用相似度加肘弯曲门控，允许自然变化。

### 4.3 上移

上移只看 YZ 平面，X 分量自由：

| 名称 | 基准二维分量 `(Y,Z)` | 几何含义 |
|---|---|---|
| `T_up` | **(+0.930, +0.367)** | 前上方举，离竖直向上 21.6° |

```text
acos(0.930) = 21.6°
```

大臂和小臂都向 `T_up` 靠近，且要求肘接近伸直。X 分量不参与打分，只做“不过度横向展开”的门控。

> 为什么用 YZ 而不是只看 Y：
>
> - 忽略 X，允许左右手自然分开，不强求两手在同一个横向位置；
> - 保留 Z，能区分手臂在身前还是身后，避免把向后甩手当成上举；
> - 它只是**判据平面**，不是移动轴；上下移动本身走 `root.y`；
> - 把 `upForwardDeg` / `downForwardDeg` 调成 0，就会退化成纯 Y 方向判据。

### 4.4 下移

下移只看 YZ 平面，X 分量自由：

| 名称 | 基准二维分量 `(Y,Z)` | 几何含义 |
|---|---|---|
| `T_down` | **(−0.866, +0.500)** | 小臂向下略向前，离竖直向下 30° |

```text
acos(0.866) = 30.0°
```

只对小臂使用这个基准；上臂靠门控限制“不前举过头”，肘靠弯曲度限制“不能是直臂下垂”。

### 4.5 一页参数表

```text
T_Lpoint        = (-0.940,  0.000, +0.341)
T_Rpoint        = (+0.940,  0.000, +0.341)
T_supportUpper  = ( 0.000, -0.940, +0.341)
T_supportFore   = ( 0.000, +0.200, +0.980)
T_upYZ          = (+0.930, +0.367)
T_downYZ        = (-0.866, +0.500)
```

角度构造（不是只给经验小数）：

```text
T_Lpoint       = (−cos 19.9°, 0,          sin 19.9°) = (−0.940, 0, +0.341)
T_Rpoint       = (+cos 19.9°, 0,          sin 19.9°) = (+0.940, 0, +0.341)
T_supportUpper = (0,          −cos 19.9°, sin 19.9°) = (0, −0.940, +0.341)
T_supportFore  = (0,          sin 11.5°,  cos 11.5°) = (0, +0.200, +0.980)
T_upYZ         = (0,          +cos 21.6°, sin 21.6°) = (0, +0.930, +0.367)
T_downYZ       = (0,          −cos 30.0°, sin 30.0°) = (0, −0.866, +0.500)
```

以上向量长度都为 1，四舍五入到 3 位小数；实现时载入后再 `normalize` 一次，避免舍入误差。

这些角度就是下一节 `GESTURE_TUNING.targetAnglesDeg` 的默认值；修改角度变量后重新生成基准向量，而不是在公式里散落魔数。

---

## 5. 分量匹配数学

### 5.1 平面投影

```text
H(v) = normalize(v.X, v.Z)     // 水平面，用于左右
V(v) = normalize(v.Y, v.Z)     // 矢状面，用于上下
```

若投影前长度小于 0.25，`H`/`V` 返回无效，余弦记 0。

对应二维基准：

```text
T_L2 = (-0.940, +0.341)
T_R2 = (+0.940, +0.341)
T_U2 = (+0.930, +0.367)
T_D2 = (-0.866, +0.500)
```

### 5.2 余弦与分值函数

```text
clamp01(x) = min(1, max(0, x))

cXZ(v, t2) = clamp01( dot( H(v), t2 ) )
cYZ(v, t2) = clamp01( dot( V(v), t2 ) )
c3(v, t)   = clamp01( dot( v, t ) )

straight(a, b) = clamp01( (dot(a,b) - 0.70) / 0.25 )
bend(a, b)     = clamp01( (0.80 - dot(a,b)) / 0.30 )
```

含义：

- `straight` 在完全伸直时接近 1，弯曲越多越低；
- `bend` 在肘接近直角时接近 1，直臂时接近 0；
- `cXZ`/`cYZ` 就是“选定平面内各分量相乘再相加”，不需要 `acos` 或 `atan2`。

### 5.3 左移

```text
sLeft =
    0.55 * min( cXZ(a_L, T_L2), cXZ(b_L, T_L2) )
  + 0.25 * min( c3(a_R, T_supportUpper), c3(b_R, T_supportFore) )
  + 0.20 * straight(a_L, b_L)
```

- 第一项：左臂的大臂、小臂都指向屏幕左；
- 第二项：右臂的“大臂向下 + 小臂向前”折在身前；
- 第三项：左臂足够直。

指向臂只比较 XZ，符合“左右只考虑水平面”；支撑臂的“身前”必须用到 Z，所以第二项用三维点积。上/下则只比较 YZ。

`min` 而不是平均，是为了避免“一条胳膊对、另一条随便”也能拿高分。

### 5.4 右移

```text
sRight =
    0.55 * min( cXZ(a_R, T_R2), cXZ(b_R, T_R2) )
  + 0.25 * min( c3(a_L, T_supportUpper), c3(b_L, T_supportFore) )
  + 0.20 * straight(a_R, b_R)
```

### 5.5 上移

```text
sUp =
    0.45 * min( cYZ(a_L, T_U2), cYZ(a_R, T_U2) )
  + 0.25 * min( cYZ(b_L, T_U2), cYZ(b_R, T_U2) )
  + 0.30 * min( straight(a_L, b_L), straight(a_R, b_R) )
```

- 大臂、小臂分别比较；
- 两条胳膊用 `min`，必须同时上举；
- 最后一项要求肘基本伸直。

### 5.6 下移

```text
sDown =
    0.75 * min( cYZ(b_L, T_D2), cYZ(b_R, T_D2) )
  + 0.25 * min( bend(a_L, b_L), bend(a_R, b_R) )
```

- 只对小臂方向打分；
- 两条小臂都必须向下；
- 第二条确保肘是弯的，不是直臂下垂。

四组权重都恰好为 1.0。基准姿态完全命中时，四个分数都是 1.0。

### 5.7 为什么用 `min`

| 情形 | 结果 |
|---|---|
| 左臂指向正确，右臂没折 | 第二项很低，`sLeft` 约 0.75–0.79，低于默认 `scoreEnter`（0.80 / 36.9°），不触发 |
| 只有一只手举起 | 上移的 `min` 被另一侧拉低，不触发 |
| 双臂直直垂下 | 下移的 `bend` 为 0，且肘部直臂门控失败 |
| 左臂指向屏幕右 | 左移的 `cXZ` 为 0，左移不触发；右移需要右臂，仍不触发 |

### 5.8 门控（硬条件）

分值之外再加一组分量门控，防止投影后碰巧相似。

| 手势 | 硬条件 |
|---|---|
| 左移 | `a_L.X ≤ −0.45`；`b_L.X ≤ −0.45`；`|a_L.Y| ≤ 0.45`；`straight(a_L,b_L) ≥ 0.80`；`a_R.Y ≤ 0.35`；`a_R·b_R ≤ 0.65`；`b_R.Z ≥ 0.35` |
| 右移 | 镜像：`a_R.X ≥ +0.45`；`b_R.X ≥ +0.45`；`|a_R.Y| ≤ 0.45`；`straight(a_R,b_R) ≥ 0.80`；`a_L.Y ≤ 0.35`；`a_L·b_L ≤ 0.65`；`b_L.Z ≥ 0.35` |
| 上移 | `a_L.Y ≥ 0.45`；`a_R.Y ≥ 0.45`；`b_L.Y ≥ 0.35`；`b_R.Y ≥ 0.35`；`|a_L.X| ≤ 0.75`；`|a_R.X| ≤ 0.75`；两侧 `straight ≥ 0.75` |
| 下移 | `b_L.Y ≤ −0.40`；`b_R.Y ≤ −0.40`；`b_L.Z ≥ 0.00`；`b_R.Z ≥ 0.00`；`a_L.Y ≤ 0.25`；`a_R.Y ≤ 0.25`；`a_L.Z ≥ −0.20`；`a_R.Z ≥ −0.20`；两侧 `a·b ≤ 0.65` |

下移只要求小臂有向下的分量、肘弯曲、上臂不举过头；`Z ≥ 0.00` 排除向后甩，`a.Z ≥ −0.20` 排除上臂明显后撤。竖直向下的小臂仍然能通过，因为 `T_down` 的 30° 前倾在余弦容差内。

> 这里的 `0.80`、`0.75` 是 `straight()` 的门控值，不是第 6 节的进入/释放夹角。所有门控统一放进 `GESTURE_TUNING.gates`，避免和 `enterAngleDeg` 混淆。

### 5.9 可选位置门控

方向对不代表手真的跨过了身体。建议再加一条位置条件：

```text
L0 = |S_L - S_R|
左移： (W_L - shoulderCenter).X ≤ −0.15 * L0
右移： (W_R - shoulderCenter).X ≥ +0.15 * L0
```

`shoulderCenter = (S_L + S_R) / 2`。这条门控在调试 HUD 上看不到问题可以先关闭，但它能拒绝“手臂只是斜着、没跨过身体”的姿态。

---

## 6. 阈值、平滑与状态机

### 6.1 初始参数（角度优先）

| 参数（`GESTURE_TUNING` 键） | 初值 | 说明 |
|---|---:|---|
| `enterAngleDeg` | **36.9°** | 等效 `cos=0.800`，加权分数达到才进入候选 |
| `exitAngleDeg` | **43.95°** | 等效 `cos≈0.720`，低于此值开始计时释放 |
| `margin` | **0.06** | 最高分必须领先第二名 |
| `timingsSec.holdEnter` | **0.12 s** | 稳定保持后开始移动 |
| `timingsSec.holdExit` | **0.20 s** | 持续低于释放阈值才停 |
| `timingsSec.lost` | **0.25 s** | 关键点丢失后强制停止 |
| `timingsSec.cooldown` | **0.15 s** | 防止左右/上下抖动切换 |
| `smoothing.visibilityMin` | **0.50** | 肩肘腕的最低 presence |
| `smoothing.projectionMin` | **0.25** | 防止向量几乎垂直于投影面 |
| `smoothing.alpha60` | **0.35 / 60fps** | 按帧率换算为 `1 − (1−0.35)^(dt·60)` |

- 加权分数不是某一条骨骼的单一夹角；如果参与打分的各项误差相同，`score = cos θ`，所以 36.9° 是等效门槛；
- 36.9° 对应 `cos=0.800`，43.95° 对应 `cos≈0.720`；释放更宽，避免在阈值附近反复开关；
- 所有角度参数都以**度**为单位写在配置里，启动时一次转成余弦；运行时不做 `acos`；
- 0.12 s 是“意图确认”，不是输入延迟的主要来源；平滑和保持加起来目标 < 200 ms；
- 所有数值都是第一版，施工时用 HUD 实测后调整。

### 6.2 集中调参变量

角度、权重、时间不要散落在公式里。建议集中到一个对象：

```ts
const DEG = Math.PI / 180;

const GESTURE_TUNING = {
  targetAnglesDeg: {
    pointForward: 19.9,        // 指向臂偏离水平面的前倾角
    supportUpperForward: 19.9, // 支撑大臂偏离竖直向下的前倾角
    supportForeUp: 11.5,       // 支撑小臂相对 +Z 的上抬角
    upForward: 21.6,           // 上举相对竖直向上的前倾角
    downForward: 30.0,         // 下压相对竖直向下的前倾角
  },

  enterAngleDeg: 36.9,         // cos = 0.800
  exitAngleDeg: 43.95,         // cos ≈ 0.720
  margin: 0.06,

  timingsSec: {
    holdEnter: 0.12,
    holdExit: 0.20,
    lost: 0.25,
    cooldown: 0.15,
  },

  smoothing: {
    alpha60: 0.35,
    visibilityMin: 0.50,
    projectionMin: 0.25,
  },

  weights: {
    left:  { point: 0.55, support: 0.25, straight: 0.20 },
    right: { point: 0.55, support: 0.25, straight: 0.20 },
    up:    { upper: 0.45, fore: 0.25, straight: 0.30 },
    down:  { fore: 0.75, bend: 0.25 },
  },

  // 键名沿用 5.8 的门控表；全部集中在这里，避免魔数
  gates: {
    pointForwardAbsMin: 0.45,   // 左右指向臂的 |X| 下限，符号按左右处理
    pointAbsYMax: 0.45,
    pointStraightMin: 0.80,
    supportUpperYMax: 0.35,
    supportElbowDotMax: 0.65,
    supportForeZMin: 0.35,
    upUpperYMin: 0.45,
    upForeYMin: 0.35,
    upArmAbsXMax: 0.75,
    upStraightMin: 0.75,
    downForeYMax: -0.40,
    downForeZMin: 0.00,
    downUpperYMax: 0.25,
    downUpperZMin: -0.20,
    downElbowDotMax: 0.65,
  },

  leftRightMirror: false,      // true 时左右语义整体翻转，公式不变
};
```

注意：第 5 节公式里的 `0.55 / 0.45 / 0.75` 等数字只是默认权重，实现时从 `weights.*` 读取；所有硬门控从 `gates.*` 读取。调阈值只改 `GESTURE_TUNING`，不改公式。

`pointStraightMin` 和 `upStraightMin` 是 `straight()` 的分数门控，不是 `enterAngleDeg`。两者名字相近，但一个管“手臂有多直”，一个管“整体相似度门槛”。

`leftRightMirror` 不是只翻转移动方向：左右基准、门控符号和 Locomotion 的 `dx` 要一起翻转，避免出现“手势向左、木偶向右”。

启动时生成一次：

```ts
const scoreEnter = Math.cos(GESTURE_TUNING.enterAngleDeg * DEG);
const scoreExit  = Math.cos(GESTURE_TUNING.exitAngleDeg * DEG);

const T_Lpoint = [
  -Math.cos(GESTURE_TUNING.targetAnglesDeg.pointForward * DEG),
  0,
  +Math.sin(GESTURE_TUNING.targetAnglesDeg.pointForward * DEG),
];
const T_Rpoint = [-T_Lpoint[0], 0, T_Lpoint[2]];

const T_supportUpper = [
  0,
  -Math.cos(GESTURE_TUNING.targetAnglesDeg.supportUpperForward * DEG),
  +Math.sin(GESTURE_TUNING.targetAnglesDeg.supportUpperForward * DEG),
];
const T_supportFore = [
  0,
  +Math.sin(GESTURE_TUNING.targetAnglesDeg.supportForeUp * DEG),
  +Math.cos(GESTURE_TUNING.targetAnglesDeg.supportForeUp * DEG),
];
```

上/下用 YZ 二维分量生成：

```ts
const T_up = [
  +Math.cos(GESTURE_TUNING.targetAnglesDeg.upForward * DEG),
  +Math.sin(GESTURE_TUNING.targetAnglesDeg.upForward * DEG),
];

const T_down = [
  -Math.cos(GESTURE_TUNING.targetAnglesDeg.downForward * DEG),
  +Math.sin(GESTURE_TUNING.targetAnglesDeg.downForward * DEG),
];
```

修改 `targetAnglesDeg` 会改变手势的“造型”，修改 `enterAngleDeg/exitAngleDeg` 只改变松紧程度；两类参数不要混为一谈。若把 `upForward` 和 `downForward` 都设为 0，上/下就退化为纯 Y 方向判据。

### 6.3 输入平滑

MocapSource 已经对关键点做了平滑，手势模块只再平滑单位向量：

```text
v_sm ← normalize( (1 − α) * v_sm + α * v_raw )
```

`α` 按 dt 修正；不要直接对 `a`、`b` 的四个端点做二次平滑，以免把肘部弯曲抹平。

### 6.4 状态机

每一帧：

1. 计算 `a_L/b_L/a_R/b_R`；
2. 计算 `sLeft/sRight/sUp/sDown` 和四条门控；
3. 只有“分数 ≥ `scoreEnter` 且门控通过”的手势才是候选；
4. 取最高分；若最高分没有领先第二名 `margin`，本帧不切换；
5. 候选与当前意图相同：清零释放计时；
6. 候选是新意图：累计 `holdEnter`，满后切换；
7. 当前意图分数低于 `scoreExit`：累计 `holdExit`，满后回到无意图；
8. 关键点丢失超过 `lost`：立即回到无意图；
9. 无意图时输出零移动，不保留上一次方向。

伪代码：

```text
candidate = argmax(scores)
eligible  = gates[candidate] && scores[candidate] >= scoreEnter
marginOk  = scores[candidate] - second >= margin

if eligible && marginOk:
    if candidate == active:
        releaseTimer = 0
    else:
        enterTimer += dt
        if enterTimer >= holdEnter:
            active = candidate
            enterTimer = 0
            releaseTimer = 0
else:
    enterTimer = 0
    if active && scores[active] < scoreExit:
        releaseTimer += dt
        if releaseTimer >= holdExit:
            active = none
```

### 6.5 输出

```ts
type GestureKind = 'none' | 'left' | 'right' | 'up' | 'down';

interface GestureIntent {
  kind: GestureKind;
  dx: number;       // -1 | 0 | +1，屏幕 x
  dy: number;       // -1 | 0 | +1，屏幕 y（仅用于调试/映射）
  confidence: number;
}
```

`GestureRecognizer` 只输出意图，不直接改 `root` 或骨骼。`Locomotion` 消费意图，`MotionDriver` 继续只驱动骨骼。

---

## 7. 与 Locomotion 的接口

### 7.1 建议的移动层

跨模块只传离散意图，不传 MediaPipe 坐标。手势判据空间和木偶世界系之间没有直接映射；`Locomotion` 在自己的木偶世界系里累加 `root`。

```text
intent dx, dy
  ↓
目标速度 = (dx * Vx, dy * Vy, 0)   // UP: dy=+1, DOWN: dy=-1
  ↓
速度按加速度逼近目标速度
  ↓
root.position.x += velocity.x * dt
root.position.y += velocity.y * dt
  ↓
x 钳到舞台半径；y 钳到 [0, yMax]
```

初值建议：

| 参数 | 建议值 |
|---|---:|
| 水平速度 `Vx` | 1.2 m/s |
| 升降速度 `Vy` | 0.7 m/s |
| 水平加速度 | 4.0 m/s² |
| 升降加速度 | 3.0 m/s² |
| 舞台水平半径 | 1.1 m |
| 最低高度 | 0 m（地面） |
| 最高高度 | 由镜头决定，先按 0.8 m 调试 |
| 木偶朝向 | 保持面向相机；暂不随移动旋转 |

`DOWN` 只能在 `root.y > 0` 时产生实际下降；如果木偶还在地面，按向下不会穿地。木偶是提线木偶，保持面向相机更容易看清表情和手臂；是否需要“边走边转身”留给玩法阶段。

### 7.2 不做什么

- 不用 landmark 坐标差分推整身位移；
- 不把围巾/挂环弹簧的摆动喂给手势；
- 不要求手部关键点；
- 不在本阶段做手指手势。

---

## 8. 调参 HUD 与验收

### 8.1 HUD

调试页建议显示：

```text
sLeft  sRight  sUp  sDown
gateL  gateR   gateU gateD
active intent / enterTimer / releaseTimer
a_L, b_L, a_R, b_R 的 X/Y/Z 分量
W_L/W_R 相对 shoulderCenter 的位置
```

没有这些数值，阈值只能靠目测，容易把“姿态不对”和“阈值太严”混在一起。

**当前调试通道（2026-11-16）：**

- `?input=camera`：摄像头 → `GestureRecognizer` → `Locomotion`，真实驱动；
- `?input=manual-intent`：方向键直接注入离散意图，绕过手势识别，用于验证 `root.x/root.y` 语义；
- `?input=manual-pose`：面板或方向键选择规范姿态，合成 MediaPipe landmarks 后走真实 `GestureRecognizer`；
- 右侧“测试与调参”面板可实时调整进入/释放角、保持时间、基准角、移动速度/范围；
- `window.__PUPPET_DEBUG__` 提供 `setMode / setPose / setIntent / setGestureTuning / setLocomotionTuning / getState`，供自动化测试复用；
- HUD 当前显示模式、姿态、候选、active、四项分数、四项门控与 enter/release/cooldown 计时。向量分量与腕部相对位置尚未上屏，调闸值时先看分数和门控。

### 8.2 数学自检

| 输入 | 期望 |
|---|---|
| 四条向量完全等于基准 | 四个分数均为 1.0 |
| 左移姿态镜像成右移 | 左移 < 0.5，右移接近 1.0 |
| 左臂指向正确、右臂不折 | 左移被支撑臂项和肘门控拒绝 |
| 双臂直直垂下 | 下移的 `bend` 为 0，门控失败 |
| 只举一只手 | 上移的 `min` 被另一侧拉低 |
| 每侧加 15° 噪声 | 分数约 > 0.9，仍可触发 |
| 每侧加 40° 噪声 | 分数约 < 0.8，不触发 |

### 8.3 真机验收

- 坐姿，距摄像头 0.6–1.0 m，正对镜头；
- 左/右/上/下各做 10 次，成功率目标 ≥ 90%；
- 静止 1 分钟，误触发目标 ≤ 1 次；
- 从保持姿态到意图输出的延迟目标 ≤ 200 ms；
- 关闭手部动捕时全部手势仍可用；
- 左右手势不能互相触发；
- 直臂下垂不能触发下移。

当前进度：规范姿态与状态机的 13 项 Vitest 用例通过；手动意图、手动姿态、面板滑杆与 `M` 模式切换已在浏览器验证。相机模式已验证无摄像头时的降级路径（`source.ready=false`，保持 T-pose），尚未用真实摄像头做 10 次/手势的成功率统计。

### 8.4 可调性与已知风险（2026-11-16 如实记录）

**结论：当前参数化足以调“数学判定”，但还不足以证明“真人做起来轻松”。**

用户反馈“当前姿态触发有点困难”。这是一条主观反馈，不是实测成功率；目前没有真机数据，不能把它写成“姿态已经调好”，也不能反过来断言“识别器一定有 bug”。准确表述是：**规范姿态和状态机可验证；真人手感未验收，且有偏难的风险。**

**面板已暴露的参数：**

| 范围 | 参数 | 作用 |
|---|---|---|
| 手势阈值 | `enterAngleDeg`、`exitAngleDeg`、`margin` | 进入/释放松紧、抗抖动 |
| 计时 | `holdEnter`、`holdExit`、`lost`、`cooldown` | 确认、释放、丢点、冷却 |
| 手势造型 | `pointForward`、`supportUpperForward`、`supportForeUp`、`upForward`、`downForward` | 重建六个基准向量 |
| 移动 | 水平/升降速度、加速度、舞台半径、最大高度 | `Locomotion` 参数 |

**只能通过 `window.__PUPPET_DEBUG__.setGestureTuning()` 或改代码调整的参数：**

- 全部硬门控 `gates`（左右指向臂、支撑臂、上举、下压共十几条）；
- 四组权重 `weights`；
- 平滑参数 `alpha60`、`visibilityMin`、`projectionMin`；
- 可选位置门控（尚未实现）；
- `leftRightMirror`（尚未实现）。

这是当前调试的最大盲点：**门控失败时，分数可能看起来不低，但界面只显示一个布尔值，不告诉你具体是哪一条门控挂了。** 另外，合成姿态由同一组基准角生成，规范姿态的分数天然接近 1.0；手动姿态通道验证的是公式、状态机和语义，不是人的舒适度。

**当前姿态的潜在难点（待真机验证，不是结论）：**

1. 左右手势要求“指向臂跨身伸直 + 另一臂在胸前折叠”，双手协调本身就比单臂动作难；
2. 指向臂要同时满足 `X ≤ −0.45`、`straight ≥ 0.80`、`|Y| ≤ 0.45`；支撑臂要满足 `a.Y ≤ 0.35`、`a·b ≤ 0.65`、`b.Z ≥ 0.35`，任意一条失败都不触发；
3. 分数里的 `min` 会放大“一条胳膊没做好”的惩罚；`36.9°` 是等效平均误差，不是每条骨骼都能松 36.9°；
4. 上举要求双臂同时举且肘伸直；下压要求双小臂向下、肘弯曲、上臂不举过头，坐姿下并不算轻松；
5. 近距离摄像头的透视会改变手臂的视觉方向，`z` 噪声也会影响支撑臂和上/下判据；
6. 保持时间 `0.12 s` 和释放时间 `0.20 s` 不是主要嫌疑，先不要用调计时来掩盖姿态或门控问题。

**以后真人调试的顺序（建议）：**

1. 先看四项 `gates`，确定是“分数不够”还是“门控失败”；
2. 分数高但门控失败：优先改对应门控，或把基准角改成用户自然做出来的方向；
3. 分数低：先改 `targetAnglesDeg` 让基准贴合真人姿态，再考虑放宽 `enterAngleDeg`；不要用松门槛掩盖错误基准；
4. 最后才动权重和计时；一次只改一类参数，并记录改前/改后的分数、门控和触发情况；
5. 每次调整保留一条“姿态 → 哪条门控失败 → 改了什么 → 结果”的记录，避免靠记忆调参。

**后续调试功能（尚未实现，先记录需求）：**

- HUD 增加 `a_L/b_L/a_R/b_R` 的 X/Y/Z 分量和腕部相对 `shoulderCenter` 的位置；
- 增加最近 3 秒的分数/门控轨迹，定位“瞬间通过、保持不住”的情况；
- 增加“抓取当前相机姿态”按钮：冻结一帧真实姿态，直接看四项分数和每条门控；
- 把 `gates`、`weights` 做成高级滑杆或可导入/导出的 JSON，并提供 `strict/normal/relaxed` 预设；
- 真人相机验收：每个手势 10 次成功率、静止 1 分钟误触发、左右互斥、直臂下垂不触发下移。

**当前验收状态：**

- 通过：13 项 Vitest、手动意图、手动姿态、面板滑杆、`M` 模式切换、生产构建；
- 未通过/未验证：真实摄像头下的触发成功率、误触发率、长时间稳定性、不同身高/坐姿/摄像头角度的舒适度；
- 用户主观反馈：偏难。该反馈保留，直到真机数据能证实或推翻它。

---

## 9. 最小玩法建议（可删）

既然玩法还没定，先给一个只用四方向、能快速验证手势的循环：

**追光**

- 90 秒；
- 光圈在舞台的左右和不同高度依次出现；
- 玩家用手势左右移动、升降木偶，进入光圈后保持 1.5 秒得 1 分；
- 光圈换位，继续；
- 时间到按得分给 1–3 星，无失败惩罚；
- 开场可直接接“幕布闭合 → 木偶从上方降下”的想法。

这个循环只需要 `root` 的 x/y 移动和手势意图，不需要碰撞、跳跃或布料；能先验证“四个手势是否好玩、是否容易误触”。上下已经确认是升降，光圈可以直接放在不同高度。

---

## 10. 待定与可改项

1. **左右屏幕语义（可后改，不阻塞）**
   - 本文默认“左移 = 屏幕左 = 玩家身体右侧”，所以左臂指向 −X；
   - 如果之后发现理解反了，只需翻转 `T_Lpoint/T_Rpoint` 的 X 符号和 Locomotion 的 `dx` 符号；
   - `leftRightMirror` 开关尚未实现；当前左右语义已按“手势指屏幕左 = root.x 减小”验证。若之后要整体翻转，再把目标向量、门控符号和 `dx` 一起改，避免只翻一半。

2. **上移的手臂高度**
   - 本文选“向前上方举”，离竖直向上 21.6°，为了坐姿和画面；
   - 如果你想要求“必须举过头顶”，把 `targetAnglesDeg.upForward` 调小，并接受手可能出画；
   - 当前阈值对“接近正上方”已有一定容差。

3. **上/下判据平面**
   - 默认用 YZ 比较，不是移动轴；上下移动固定走 `root.y`；
   - 如果只想用纯 Y 判据，把 `upForwardDeg` 和 `downForwardDeg` 设为 0；
   - 这样会失去“手臂在身前还是身后”的区分，但公式不变。

---

## 11. 明确不做

- 手指/手掌手势；
- 躯干扭转、侧倾作为移动信号；
- 起跑/停止独立手势；
- 腿部参与；
- 用关键点位移推整身位置；
- 手势直接修改骨骼。

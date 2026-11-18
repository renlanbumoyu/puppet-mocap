# 玩法与控制设计（占位稿）

> 状态：**占位稿；手势部分已拆出（2026-11-15）；舞台/开幕式与玩法已细化为独立设计稿（2026-11-17，见下）；舞台 v1 施工后二轮讨论放大尺度/装潢/游戏相机，空间数学见 theater-decoration-scale.md、排程见 stage-rebuild-roadmap.md（2026-11-17）；已确认“腿部不做动捕、木偶悬空”，`hips` 迁移降级为可选架构整理；弹簧方案见 spring-bones-design.md**
> 日期：2026-11-15（2026-11-17 拆出舞台与玩法设计稿）
> 约定：木偶 rig 已跑通；手势初稿见 [gesture-control-design.md](./gesture-control-design.md)
> 关联：[stage-and-opening-design.md](./stage-and-opening-design.md)（舞台+开幕式权威）、[game-loop-design.md](./game-loop-design.md)（玩法权威）、[theater-decoration-scale.md](./theater-decoration-scale.md)（剧院装潢·相对尺寸/空间数学权威，取代旧舞台尺度）、[stage-rebuild-roadmap.md](./stage-rebuild-roadmap.md)（后续工作路线图）、[gesture-control-design.md](./gesture-control-design.md)、[puppet-rig-design.md](./puppet-rig-design.md)、[spring-bones-design.md](./spring-bones-design.md)、[phase-1-plan.md](./phase-1-plan.md)
> 本文只锁定已确认前提，不维护手势阈值与关卡细节

---

## 1. 已锁定的前提

| 前提 | 结论 |
|---|---|
| 腿部驱动 | **完全不使用动捕**。单目深度精度最差，且需要退后 2~3 米；木偶默认悬空，腿靠世界空间弹簧/惯性摆动。`LegsStage` 不进入玩法（代码暂留），`Locomotion` 目前仍移动 `root`，腿摆尚未实现 |
| 手指驱动 | **可选，默认关闭**。模型已有 3 指 + 拇指的可视指骨（每指 4 节，共 32 根，**无小指**）；等主流程跑通后再评估是否开启 |
| 移动方式 | **手势驱动**，不用 landmark 坐标位移 |
| 手臂的角色 | 既驱动木偶，也是移动控制信号 |
| 木偶移动 | `MotionDriver` 只驱动骨骼；位置/朝向由独立的 `Locomotion` 驱动 `root` |
| 围巾/挂环弹簧 | **仅视觉**。围巾尾用 3 骨链蒙皮，围巾尾和挂环有轻量弹簧；为后续**提线丝线的摆动**预留，不参与手势与移动判定 |

### 1.1 为什么不用坐标位移

- pose 关键点是图像归一化坐标，没有米制尺度；
- 代码没有宽高比补偿，x/y 比例随窗口变化；
- z 是相对深度，噪声大；
- 坐姿 0.6 米处，笔记本摄像头可见宽度约 0.7 米，人一走就出画。

结论：任何"由关键点差分推整身位移"的方案都不可靠。**方向不变，只细化手势语义。**

---

## 2. 模块边界

```
MocapSource        camera → worker → 平滑 → MocapFrame
      │
      ├─→ MotionDriver      pose → 躯干/手臂/（可选手/腿）骨骼
      │
      └─→ GestureRecognizer pose → 四方向移动意图
                 │
                 └─→ Locomotion   意图 → root 位置（hips 迁移为可选项）

SceneVisuals       ScarfSpring / RingSpring / LegSpring（计划）→ 只读骨骼世界变换，仅视觉
```

- `GestureRecognizer` 只输出意图，不直接改骨骼；
- `Locomotion` 当前只改 `root` 位置；`three-wiggle` 实测不需要迁移到 `hips`，只有需要“身体根 / 场景锚点”分离或使用 `WiggleControl` 时才改写到 `hips`（顶层骨骼），`root` 只做场景锚点；
- 程序化腿部摆动是后续模块，尚未实现；`LegsStage` 不再进入玩法；
- 若未来同时存在 `LegsStage`（摄像头腿驱动）和腿摆，两者不能同时写 `thigh/shin`，必须互斥；
- `SceneVisuals` 不读取手势与输入，只消费时间和骨骼变换；弹簧的摆动不会反馈给任何玩法模块；
- 四者都可以单独测试。

### 2.1 当前实现与设计稿的差距（2026-11-16）

| 项目 | 设计稿 | 当前代码 |
|---|---|---|
| 移动根 | 讨论中：`hips` 作为身体根，`root` 只做场景锚点 | 当前 `Locomotion` 仍写 `root`；`three-wiggle` 实测对 `root/hips` 平移响应等价，迁移降级为可选的架构整理 |
| 腿部 | 不做动捕；悬空 + 世界空间弹簧/惯性 | **未实现**；`root` 移动，腿保持静止；`LegsStage` 可选但不再进入玩法 |
| 脚部 | 悬空、脚底不承重；只做不穿地约束 | 未实现；`footL/R` 是视觉骨骼，没有碰撞体 |
| 围巾/挂环弹簧 | 次级运动、为提线预留 | 已实现角弹簧，但目标只含重力、风、前倾偏置；**不包含平移惯性**，所以横向移动时不会自然拖尾 |
| 手部驱动 | 可选、默认关闭；限角防扭 | 已实现 `HandsStage`，但没有关节限角/防扭转约束 |
| 手指 | 3 指 + 拇指，无小指 | 已实现 |

这张表是“设计意图 vs 实际代码”的校正，避免把计划中的腿部摆动误读成已经完成。

---

## 3. 手势草案（已拆分）

2026-11-15 起，手势语义、世界坐标基准向量、分量匹配、阈值与状态机拆到 [gesture-control-design.md](./gesture-control-design.md)。本文件不再维护具体手势参数。

当前初稿摘要：

| 意图 | 草案动作 |
|---|---|
| 左移 | 左臂伸直跨身指向屏幕左；右臂在身前弯折 |
| 右移 | 右臂伸直跨身指向屏幕右；左臂在身前弯折 |
| 上移 | 双臂向前上方举，肘伸直 |
| 下移 | 双小臂向下（允许略向前），肘弯曲 |

- 只使用 Pose 的肩、肘、腕，不依赖手部关键点；
- 左右用 XZ 平面，上下用 YZ 平面；
- 保持姿态移动，松开停止；上一版“起跑/停止”独立手势作废；
- 上/下已确认映射到身体高度（当前 `root.y`；`hips` 迁移是可选项，不是 Wiggle 的前置条件），不是舞台前后。

---

## 4. 待细化清单

木偶跑起来之后，按这个顺序讨论：

1. **手势语义**：初稿见 [gesture-control-design.md](./gesture-control-design.md)，左右屏幕语义可后改，上/下已确认映射身体高度（当前 `root.y`；`hips` 迁移为可选项），上举手高度仍可调；
2. **根运动**：✅ 已设计——速度/加速度/场地边界按数学扩大，见 [game-loop-design.md](./game-loop-design.md) §3 与 [stage-and-opening-design.md](./stage-and-opening-design.md) §6（stageRadius 1.1→1.8、maxHeight 0.8→1.2）；
3. **场地与镜头**：✅ 已设计——纯剧院舞台（不建竞技场盒）、隐形反弹边界、相机始终看向木偶，见 [stage-and-opening-design.md](./stage-and-opening-design.md) §3/§6/§7；**尺度放大 + 装潢 + 游戏 xoy 跟随相机的空间数学（以木偶身高=1U、视锥公平性、包围盒、光锥落地）见 [theater-decoration-scale.md](./theater-decoration-scale.md)，旧台口 5.2×3.5 作废**；
4. **加载与开场**：✅ 已设计——幕布闭合遮加载→对开→木偶降落→亮相→提示→倒计时，含摄像头被拒回退，见 [stage-and-opening-design.md](./stage-and-opening-design.md) §8；
5. **玩法循环**：✅ 已设计——躲避弹力球，3 心 + 6 关 + x/y 躲避面，伪物理反弹 + 落点预告 + 擦弹计分，见 [game-loop-design.md](./game-loop-design.md)；
6. **反馈**：木偶前倾、腿摆、地面滚动、音效、尘埃；
7. **教学**：如何在不看说明的情况下让评委理解"跨身指向 + 另一臂身前弯折"对应左/右移动；
8. **手指**：主流程稳定后，评估是否值得开启 3 指 + 拇指驱动；
9. **提线/弹簧**：围巾尾与挂环的弹簧已在预览中验证；当前弹簧目标不含 `root` 平移惯性。`three-wiggle` 已实测 `root/hips` 平移响应等价，但会 clone/reparent 骨骼、递归复制子节点，只建议先用于无可见网格子节点的装饰骨骼；正式参数、受力来源（行走、转向、急停）以及提线丝线的连接点待定；
10. **脚部弹簧**：鞋底与地面接触，需要碰撞/接触约束，不能像围巾那样自由摆；等舞台和行走稳定后再评估；
11. **悬垂腿部与手部约束**：腿部不做动捕、木偶默认悬空；`Locomotion` 是否改写到 `hips`（Wiggle 实测不需要，迁移仅为可选架构整理）、腿用 2 骨还是更多骨、提线用线条还是骨骼链、手部如何限角防扭，统一记录在 [secondary-motion-discussion.md](./secondary-motion-discussion.md)；本轮只讨论，不实现。

---

## 5. 记录：开场想法

用户提出（2026-11-15）：

> 加载时间是幕布闭合，完成之后，小木偶从天而降，我们可以开始操作。

这个想法同时解决了"加载等待"和"亮相"两个问题，**已在 [stage-and-opening-design.md](./stage-and-opening-design.md) §3/§8 细化**（3D 参数化幕布、曲线降落、18 根丝线随 root 同步、摄像头被拒回退）。原始待确认项：

- 幕布是 2D 遮罩还是 3D 布料；
- 降落是物理下落还是曲线动画；
- 提线是否在降落时出现，以及从头顶挂环、双腕、双膝哪几个锚点接出；
- 降落过程中围巾尾与挂环弹簧的滞后是否足够；
- 落地瞬间是否需要脚部压缩/接触反馈（脚部弹簧本阶段不做）；
- 加载失败/摄像头被拒绝时，幕布如何提示。

---

## 6. 与阶段一的关系

阶段一不实现本文件的内容，只保证：

- `MotionDriver` 能驱动固定木偶；
- `GestureRecognizer` 的输入（pose 关键点）已经可用；
- 木偶 root 可以独立于骨骼被移动；
- 调试 HUD 能显示手势所需的原始特征值；
- 木偶带有 3 指 + 拇指的可视指骨，但手指驱动默认关闭，不阻塞主流程；
- 围巾尾/挂环弹簧只做视觉预览，不是阶段一的验收项；`GestureRecognizer` 与 `Locomotion` 都不读取它们；
- 悬垂腿部、`hips` 迁移（可选）、手部限角防扭、弹簧的平移惯性都不在阶段一验收项内；先记录为后续讨论，见 [secondary-motion-discussion.md](./secondary-motion-discussion.md)。

满足这些之后，再开始本文件的细化与原型实验。

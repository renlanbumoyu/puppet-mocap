# 舞台重建与后续工作 · 路线图

状态：**计划 v1**。记录接下来要做的事、顺序、依赖与每步验证门。设计依据见各专项文档；本文不重复推导，只排程与验收。
当前基线：舞台 v1 已施工（commit `406d605`，133 测试通过），但尺度偏小、光锥悬空、墙面素、无游戏相机——按本轮讨论重做。

专项文档：
- 空间数学 / 装潢：[theater-decoration-scale.md](theater-decoration-scale.md)（**核心**，单位 U / 视锥 / 包围盒 / 光锥落地）
- 舞台 / 开幕式：[stage-and-opening-design.md](stage-and-opening-design.md)
- 玩法：[game-loop-design.md](game-loop-design.md)
- 手势：[gesture-control-design.md](gesture-control-design.md)
- 索引：[control-and-gameplay-design.md](control-and-gameplay-design.md)

目标画面：[全景](concept/theater-grand-concept-v1.png) / [游戏露一角](concept/theater-gameplay-corner-concept-v1.png)。

---

## 阶段 1 · 舞台重建（大剧院尺度 + 装潢 + 游戏相机）

按 [theater-decoration-scale.md](theater-decoration-scale.md) 施工。小步、每步 L0 测试 + 浏览器目视 + 单独提交。

1. **单位与锚点常量**：`U_PER_WU`、实测木偶身高回归测试。门：L0 换算/锚点过。
2. **光锥落地修正**（§5）：锥长=s_floor、底半径=tan(angle)·s、轴向渐变、地面椭圆光斑。门：L0 锥底 y≈0 + 目视光泼在地板。
3. **尺度放大**（§3）：台口 12×9 wu，壁柱/天幕/地板/脚灯/侧幕整体外推；侧幕移到主幕堆叠投影外。门：L0 AABB fit + 遮挡判定 + 目视侧幕可见。
4. **游戏相机模式**（§4.1）：第三视图「游戏视角」，锁定 xoy 平移、D 按 aspect 动态 = max(6, D_min·1.08)、长焦 FOV40、平滑跟随、命中震屏；竖屏边缘指示兜底。门：L0 公平性 H_h≥2R + 目视露一角 + 木偶极端位置不丢框。
5. **墙面装潢**（§6）：手绘天幕壁画 → 鎏金拱浮雕饰带 → 科林斯柱头 → 墙板线脚 → 壁柱烛台。每物体先粗筛 AABB 定位，复杂轮廓按 §7 开深推文档。门：每步目视 + 性能（draw call / 三角 / 点光预算）。
6. **观众厅层次**：包厢 3 层 + 水晶吊灯（实例化 + 点光预算）。门：全景气势目视 + 性能。
7. **全景相机重定标**（§4.2）：HOME 退到 D≈16 wu 框整个台口 + 观众厅一角。门：目视整台入画。

阶段 1 验收：全景有气势、游戏露一角、光锥落地、侧幕可见、墙面不素、性能达标、用户目视认可。

## 阶段 2 · 开幕式序列

按 [stage-and-opening-design.md §8](stage-and-opening-design.md)：加载幕闭 → 拉开 → 木偶降落 → 标题 → 提示 → 倒计时；相机拒绝授权 fallback。复用阶段 1 的幕布开合与游戏相机。门：序列时序 L0 + 全流程目视 + 无相机可玩。

## 阶段 3 · 玩法（躲避弹力球）

按 [game-loop-design.md](game-loop-design.md)：
1. **扩大运动包络**：Locomotion tuning → stageRadius 1.8 / maxHeight 1.2 / horizontalSpeed 1.8 / accel 6 / verticalSpeed 1.0 / accel 4（wu）。门：L0 包络 + 手动意图全行程目视。
2. **弹力球伪物理**：半隐式 Euler dt 1/120、restitution 0.8、friction 0.98、回收 |v|<0.4、上限 6 球、隐形反弹盒。门：L0 弹道/反弹/回收。
3. **落地预告环**：T_lead 0.8s、τ0.35、C0.38、gap≥0.96m 公平间距。门：L0 预告提前量 ≥ 反应窗口 + 目视可读。
4. **命中 / 擦身**：胶囊 r_p0.25 / r_b0.13、i-frame 1.2s、near-miss 0.18s。门：L0 判定。
5. **血量 / 关卡 / HUD / 计分**：3 血共享 + 周期回血、6 关难度表、状态机界面。门：L0 状态机 + 全流程目视。

阶段 3 验收：6 关可通关、公平（预告≥反应窗口）、命中/擦身/回血正确、HUD 清晰。

## 阶段 4 · 真机手势验收 + 整体 L3

MediaPipe 真机手势驱动木偶躲避；真实摄像头光照/角度鲁棒性；整体 L3 目视（用户 eyeballing）。门：真机可玩 + 用户视觉确认。**测试过 ≠ 视觉对，此步必须用户看。**

## 阶段 5 · 部署与发布

Qoder Sites 部署（sites-building → sites-hosting）+ 天池发帖。门：线上可玩 + 帖子含玩法说明与链接。截止 **2026-11-30 18:00**。

---

## 依赖与原则

- 依赖链：阶段 1 → 2 → 3 → 4 → 5；阶段 1 内部 1→2→3→4→5/6→7（光锥/尺度先行，相机随后，装潢渐进）。
- 每步：L0 数学测试先行 → 浏览器目视 → `git -c user.name="王龙飞" -c user.email="914802419@qq.com"` 小步提交（不改 git config，不 push）。
- 原始资产项目 `E:\threejs作品集\动捕` **冻结只读**，全部新工作在 `E:\threejs作品集\puppet-mocap`。
- 最小改动优先：保留 wu 不重缩放、复用 catenary/makeFootlight/makeCurtainPanel；装潢用纹理+实例化控开销。
- 真实状态写文档：设计 / 已实现 / 未验证 分开标注。

## 风险

- 尺度放大后木偶全景偏小 → 靠游戏相机收紧（已设计）。
- 竖屏公平性 → D 动态 + 边缘指示（已设计，待施工验证）。
- 装潢性能（包厢/吊灯/点光）→ 实例化 + 纹理 + 点光预算，每步测 draw call。
- 程序化细节上限 → 纹理扛表面、Lathe 扛轮廓，目标神韵非照片级（已与用户对齐）。
# 提线木偶 · 动捕剧场

用普通摄像头驱动一只有弹簧骨骼的提线木偶，在程序化生成的大剧院舞台上表演。
浏览器内运行，Three.js 渲染，MediaPipe 在 Web Worker 里做手部 / 姿态推理。

![舞台与提线木偶](preview/stage-visual-upgrade.png)

> 进行中的实验项目：玩法、镜头和视觉仍在迭代，接口与参数会变。

## 特性

- **手掌横移跟随**：MediaPipe Hands 的 21 个手部关键点驱动木偶横向移动，丢手冻结、重获平滑跟随。
- **弹簧骨骼与提线**：木偶的腿、围巾、挂环由弹簧-阻尼系统驱动；提线、控制杆使用惯性模型，线本身用 `Line2` 渲染。
- **程序化大剧院**：舞台建筑、丝绒大幕 / 侧幕、帷幔、吊灯、鎏金壁灯、脚灯与浮尘全部由代码生成，不依赖外部美术资源。
- **多种输入通道**：摄像头手掌、摄像头臂势、键盘练习、手动意图 / 手动姿态，方便在没有摄像头时调试。
- **可测的动捕管线**：`vitest` 覆盖 IK、弹簧、舞台几何、幕布形变与空间包络，当前 29 个测试文件、433 个用例全部通过。

## 运行

需要 Node.js 20+。

```sh
npm install
npm run dev
```

打开终端显示的地址（默认 `http://localhost:5173/`）。摄像头只在 `localhost` 或 HTTPS 下可用；首次授权后，MediaPipe 模型从 `public/` 本地加载。

```sh
npm run build      # tsc --noEmit + vite build
npm test           # vitest run
npm run typecheck  # tsc --noEmit
```

## 操作

默认进入「手掌跟随」练习模式。可用 `?input=` 切换输入模式：

| 模式 | 参数 | 说明 |
| --- | --- | --- |
| 手掌跟随 | `?input=finger-camera`（默认） | 手掌在画面中的横向位置映射为舞台横移 |
| 键盘横移 | `?input=finger-keyboard` | 无摄像头练习：`A` / `D` 或 `←` / `→` |
| 臂势相机 | `?input=camera` | 肩、肘、腕姿态触发移动意图 |
| 手动意图 | `?input=manual-intent` | 用调试面板注入方向意图 |
| 手动姿态 | `?input=manual-pose` | 合成规范姿态，走真实手势识别器 |

界面快捷键：`空格` 暂停，`V` 显示 / 隐藏界面，`方向键` 围绕舞台环视，`Home` 复位镜头。
右侧面板可调整舞台、骨架、弹簧、手指与腿部参数。

## 项目结构

```text
src/
├── input/       MediaPipe 帧入口、手掌跟随控制、时间戳与平滑
├── motion/      动捕数据 → 木偶骨骼的运动合成
├── puppet/      程序化木偶 rig、弹簧骨骼、rig 校验
├── secondary/   提线、控制杆、腿摆、根运动、围巾惯性
├── scene/       剧场建筑、幕布、壁灯、木地板、天幕、相机
├── locomotion/  横移与跳跃运动
├── gesture/     臂势识别与合成姿态
├── ik/          解算核心
└── debug/       调试面板、键盘练习、手动输入
docs/            设计与施工记录（控制、舞台、字符串、弹簧等）
public/          MediaPipe 模型 / WASM、Draco 解码器
```

`public/model.glb` 仅作 rig 回归对照，不参与运行时；木偶与舞台均为程序化几何。

## 设计文档

- [控制与玩法设计入口](docs/control-and-gameplay-design.md)
- [手指控制、跳跃与碰撞演出](docs/finger-control-and-performance-design.md)
- [舞台与开幕设计](docs/stage-and-opening-design.md)
- [弹簧骨骼设计](docs/spring-bones-design.md)
- [提线（strings）设计](docs/strings-design.md)
- [木偶 rig 设计](docs/puppet-rig-design.md)

## English

A browser-based marionette theater. MediaPipe tracks hand and pose landmarks in a web
worker; a procedural Three.js puppet with spring bones and strings performs on a
procedurally built grand-theater stage. Input modes include palm-follow camera control
and a keyboard practice mode. Built with TypeScript, Vite and Vitest (29 test files,
433 tests). MIT licensed.

## License

MIT — 详见 [LICENSE](./LICENSE)。

第三方资源：MediaPipe Tasks（Apache-2.0）、Draco（Apache-2.0）、Three.js（MIT）。
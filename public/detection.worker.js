/**
 * detection.worker.js — 绕过 Vite 的纯 JS Worker
 * 放在 public/ 目录，Vite 不做任何处理，浏览器直接加载。
 */

// ── 全局状态 ──
let poseLandmarker = null;
let handLandmarker = null;
let ready = false;

// ═══════════════════════════════════════════════════════
// 关键：onmessage 必须在所有 await 之前挂上，
// 否则主线程发来的 'init' 消息会在 top-level await 期间丢失。
// ═══════════════════════════════════════════════════════
let pendingInit = false;

self.onmessage = function (e) {
    const msg = e.data;
    switch (msg.type) {
        case 'init':
            if (!pendingInit) {
                pendingInit = true;
                // msg.config.hands: 是否加载手部模型
                initModels(msg.config || { hands: false });
            }
            break;
        case 'detect':
            if (!ready) {
                msg.bitmap?.close?.();
                return;
            }
            detect(msg.bitmap, msg.timestamp, msg.handsOnly === true);
            break;
    }
};

// ═══════════════════════════════════════════════════════
// 模型初始化（在 onmessage 收到 'init' 后才触发）
// ═══════════════════════════════════════════════════════
async function initModels(config) {
    try {
        const loadHands = config.hands === true;
        const loadPose = config.pose !== false;
        const complexity = config.complexity || 'lite';
        const total = Number(loadHands) + Number(loadPose);
        console.log(`[Worker] 开始加载 MediaPipe (复杂度: ${complexity}, 手部: ${loadHands ? '是' : '否'})...`);

        const base = self.location.origin + self.location.pathname.replace(/\/[^/]*$/, '/');

        const { FilesetResolver, HandLandmarker, PoseLandmarker } = await import(
            base + 'vision_bundle.mjs'
        );

        const vision = await FilesetResolver.forVisionTasks(
            base + 'wasm'
        );

        const poseModel = base + 'models/pose_landmarker_' + complexity + '.task';

        // 姿态 + 手部：必须用 Promise.all 一次性创建，不能分开
        if (loadHands && loadPose) {
            const [pose, hand] = await Promise.all([
                PoseLandmarker.createFromOptions(vision, {
                    baseOptions: {
                        modelAssetPath: poseModel,
                        delegate: 'GPU',
                    },
                    runningMode: 'VIDEO',
                    numPoses: 1,
                }),
                HandLandmarker.createFromOptions(vision, {
                    baseOptions: {
                        modelAssetPath: base + 'models/hand_landmarker.task',
                        delegate: 'GPU',
                    },
                    runningMode: 'VIDEO',
                    numHands: 2,
                }),
            ]);
            poseLandmarker = pose;
            handLandmarker = hand;
            self.postMessage({ type: 'loadProgress', loaded: 2, total });
            console.log('[Worker] 姿态 + 手部模型就绪');
        } else if (loadHands) {
            handLandmarker = await HandLandmarker.createFromOptions(vision, {
                baseOptions: {
                    modelAssetPath: base + 'models/hand_landmarker.task',
                    delegate: 'GPU',
                },
                runningMode: 'VIDEO',
                numHands: 2,
            });
            self.postMessage({ type: 'loadProgress', loaded: 1, total });
            console.log('[Worker] 手部模型就绪');
        } else {
            poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
                baseOptions: {
                    modelAssetPath: poseModel,
                    delegate: 'GPU',
                },
                runningMode: 'VIDEO',
                numPoses: 1,
            });
            self.postMessage({ type: 'loadProgress', loaded: 1, total });
            console.log('[Worker] 姿态模型就绪（手部已跳过）');
        }

        ready = true;
        console.log('[Worker] ✅ 模型全部就绪');
        self.postMessage({ type: 'ready' });
    } catch (err) {
        console.error('[Worker] 初始化失败:', err);
        self.postMessage({ type: 'error', error: String(err) });
    }
}

// ═══════════════════════════════════════════════════════
// 帧检测
// ═══════════════════════════════════════════════════════
function detect(bitmap, timestamp, handsOnly) {
    try {
        if (!poseLandmarker && !handLandmarker) return;

        const poseLandmarks = !handsOnly && poseLandmarker
            ? poseLandmarker.detectForVideo(bitmap, timestamp).landmarks?.[0] ?? null
            : null;

        // 手部（仅加载了才运行）
        let handLandmarks = [];
        let handedness = [];
        if (handLandmarker) {
            const handResult = handLandmarker.detectForVideo(bitmap, timestamp);
            handLandmarks = handResult.landmarks ?? [];
            handedness = handResult.handedness ?? [];
        }

        self.postMessage({
            type: 'results',
            pose: poseLandmarks,
            hands: handLandmarks,
            handedness: handedness,
            timestamp : timestamp
        });
    } catch (err) {
        console.error('[Worker] 检测异常:', err);
        self.postMessage({ type: 'error', error: '检测失败：' + String(err) });
    } finally {
        bitmap.close();
    }
}

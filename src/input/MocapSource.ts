import type { LandmarkLike } from '../ik';
import type { MocapFrame, MocapSourceOptions } from '../motion/types';
import { StableDataHandSmoother, StableDataPoseSmoother } from './StableDataSmoother';
import type { HandSample } from './FingerController';

interface WorkerResults {
  type: 'results';
  pose: LandmarkLike[] | null;
  hands: LandmarkLike[][] | null;
  handedness: Array<Array<{ categoryName?: string }>> | null;
  timestamp: number;
}

type WorkerMessage =
  | { type: 'ready' }
  | { type: 'loadProgress'; loaded: number; total: number }
  | { type: 'error'; error: string }
  | WorkerResults;

export class MocapSource {
  readonly frame: MocapFrame = {
    pose: null,
    leftHand: null,
    rightHand: null,
  };

  private readonly poseSmoother = new StableDataPoseSmoother(0.3);
  private readonly leftHandSmoother = new StableDataHandSmoother(0.3);
  private readonly rightHandSmoother = new StableDataHandSmoother(0.3);

  private worker: Worker | null = null;
  private stream: MediaStream | null = null;
  private rafId: number | null = null;
  private workerReady = false;
  private cameraReady = false;
  private sending = false;
  private stopped = false;
  private readyNotified = false;
  private generation = 0;
  private sampleId = 0;
  private latestHandSample: HandSample | null = null;
  private handsOnly = false;
  private videoFrameId: number | null = null;
  private lastVideoTime = -1;

  get handSample(): HandSample | null {
    return this.latestHandSample;
  }

  setHandsOnly(value: boolean): void {
    if (value === this.handsOnly) return;
    if (this.worker) this.stop();
    this.handsOnly = value;
  }

  constructor(private readonly options: MocapSourceOptions) {}

  get aspect(): number {
    const video = this.options.video;
    return video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 0;
  }

  get isReady(): boolean {
    return this.readyNotified;
  }

  start(): void {
    if (this.worker) return;
    this.stopped = false;
    const generation = ++this.generation;

    const worker = new Worker(import.meta.env.BASE_URL + 'detection.worker.js', {
      type: 'module',
    });
    this.worker = worker;

    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      if (generation !== this.generation) return;
      const msg = event.data;
      switch (msg.type) {
        case 'ready':
          this.workerReady = true;
          this.notifyReady();
          break;
        case 'loadProgress':
          this.options.onProgress?.(msg.loaded, msg.total);
          break;
        case 'results':
          this.sending = false;
          this.consumeResults(msg);
          break;
        case 'error':
          this.fail(msg.error);
          break;
      }
    };
    worker.onerror = () => {
      if (generation === this.generation) this.fail('识别进程启动失败，请重试或使用键盘');
    };

    worker.postMessage({
      type: 'init',
      config: {
        hands: this.options.hands === true,
        pose: !this.handsOnly,
        complexity: this.options.complexity ?? 'lite',
      },
    });

    void this.openCamera(generation);
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    this.workerReady = false;
    this.cameraReady = false;
    this.readyNotified = false;
    this.sending = false;
    this.latestHandSample = null;
    this.lastVideoTime = -1;
    if (this.videoFrameId !== null) {
      this.options.video.cancelVideoFrameCallback(this.videoFrameId);
      this.videoFrameId = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.options.video.srcObject = null;
    this.worker?.terminate();
    this.worker = null;
    this.frame.pose = null;
    this.frame.leftHand = null;
    this.frame.rightHand = null;
  }

  private consumeResults(msg: WorkerResults): void {
    if (this.stopped) return;

    if (msg.pose) {
      const pose = this.poseSmoother.smooth(
        msg.pose as Array<LandmarkLike & { visibility: number }>,
      );
      this.frame.pose = pose;
    } else {
      this.frame.pose = null;
    }
    this.latestHandSample = {
      id: ++this.sampleId,
      capturedAt: msg.timestamp,
      aspect: this.aspect,
      hands: (msg.hands ?? []).map((landmarks, i) => ({
        landmarks,
        handedness: msg.handedness?.[i]?.[0]?.categoryName ?? '',
      })),
    };

    let leftHand: MocapFrame['leftHand'] = null;
    let rightHand: MocapFrame['rightHand'] = null;

    const hands = msg.hands;
    const handedness = msg.handedness;
    if (hands && handedness) {
      for (let i = 0; i < hands.length; i++) {
        const raw = hands[i];
        const label = handedness[i]?.[0]?.categoryName;
        if (!raw || raw.length < 21) continue;

        if (label === 'Left') {
          leftHand = this.leftHandSmoother.smooth(raw);
        } else if (label === 'Right') {
          rightHand = this.rightHandSmoother.smooth(raw);
        }
      }
    }

    this.frame.leftHand = leftHand;
    this.frame.rightHand = rightHand;
  }

  private fail(message: string): void {
    this.stop();
    this.options.onError?.(message);
  }

  private async openCamera(generation: number): Promise<void> {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.getUserMedia) {
      const message = window.isSecureContext
        ? '当前浏览器不支持摄像头 API，请更换 Chrome/Edge'
        : '摄像头需要 HTTPS 或 localhost，当前地址不是安全上下文';
      this.fail(message);
      return;
    }

    try {
      const stream = await mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
      });

      if (this.stopped || generation !== this.generation) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      this.stream = stream;
      const video = this.options.video;
      video.srcObject = stream;

      const onLoaded = () => {
        if (this.stopped || generation !== this.generation) return;
        this.cameraReady = true;
        this.notifyReady();
        this.detectFrame();
      };

      if (video.readyState >= 2) {
        onLoaded();
      } else {
        video.addEventListener('loadeddata', onLoaded, { once: true });
      }
    } catch (error) {
      if (generation !== this.generation) return;
      console.warn('摄像头初始化失败', error);
      this.fail('摄像头访问失败，请检查浏览器权限设置，或切换键盘练习');
    }
  }

  private detectFrame = (timestamp = performance.now()): void => {
    if (this.stopped) return;
    const video = this.options.video;
    if (video.requestVideoFrameCallback) {
      this.videoFrameId = video.requestVideoFrameCallback(this.detectFrame);
    } else {
      this.rafId = requestAnimationFrame(this.detectFrame);
    }
    if (document.hidden || !this.workerReady || !this.worker || this.sending ||
      video.readyState < 2 || video.currentTime === this.lastVideoTime) return;

    this.lastVideoTime = video.currentTime;
    this.sending = true;
    const worker = this.worker;
    const generation = this.generation;
    createImageBitmap(video)
      .then((bitmap) => {
        if (this.stopped || generation !== this.generation) {
          bitmap.close();
          return;
        }
        worker.postMessage({ type: 'detect', bitmap, timestamp, handsOnly: this.handsOnly }, [bitmap]);
      })
      .catch(() => {
        if (generation === this.generation) this.sending = false;
      });
  };

  private notifyReady(): void {
    if (this.readyNotified || !this.workerReady || !this.cameraReady) return;
    this.readyNotified = true;
    this.options.onReady?.();
  }
}
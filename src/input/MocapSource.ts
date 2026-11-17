import type { LandmarkLike } from '../ik';
import type { MocapFrame, MocapSourceOptions } from '../motion/types';
import { StableDataHandSmoother, StableDataPoseSmoother } from './StableDataSmoother';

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

    const worker = new Worker(import.meta.env.BASE_URL + 'detection.worker.js', {
      type: 'module',
    });
    this.worker = worker;

    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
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
          this.sending = false;
          this.options.onError?.(msg.error);
          break;
      }
    };

    worker.postMessage({
      type: 'init',
      config: {
        hands: this.options.hands === true,
        complexity: this.options.complexity ?? 'lite',
      },
    });

    void this.openCamera();
  }

  stop(): void {
    this.stopped = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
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
      if (pose) this.frame.pose = pose;
    }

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

  private async openCamera(): Promise<void> {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.getUserMedia) {
      const message = window.isSecureContext
        ? '当前浏览器不支持摄像头 API，请更换 Chrome/Edge'
        : '摄像头需要 HTTPS 或 localhost，当前地址不是安全上下文';
      this.options.onError?.(message);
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

      if (this.stopped) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      this.stream = stream;
      const video = this.options.video;
      video.srcObject = stream;

      const onLoaded = () => {
        if (this.stopped) return;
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
      console.warn('摄像头初始化失败', error);
      this.options.onError?.('摄像头访问失败，请检查浏览器权限设置');
    }
  }

  private detectFrame = (): void => {
    if (this.stopped) return;

    const video = this.options.video;
    if (
      this.workerReady &&
      this.worker &&
      !this.sending &&
      video.readyState >= 2
    ) {
      this.sending = true;
      const timestamp = performance.now();
      createImageBitmap(video)
        .then((bitmap) => {
          if (this.stopped || !this.worker) {
            bitmap.close();
            this.sending = false;
            return;
          }
          this.worker.postMessage({ type: 'detect', bitmap, timestamp }, [bitmap]);
        })
        .catch(() => {
          this.sending = false;
        });
    }

    this.rafId = requestAnimationFrame(this.detectFrame);
  };

  private notifyReady(): void {
    if (this.readyNotified || !this.workerReady || !this.cameraReady) return;
    this.readyNotified = true;
    this.options.onReady?.();
  }
}
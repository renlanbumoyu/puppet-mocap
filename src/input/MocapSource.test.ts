import { afterEach, describe, expect, it, vi } from 'vitest';
import { MocapSource } from './MocapSource';
import { FingerController, followPalmX } from './FingerController';

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() { FakeWorker.instances.push(this); }
  receive(data: unknown) { this.onmessage?.({ data } as MessageEvent); }
}

async function setup(handsOnly = false) {
  FakeWorker.instances = [];
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  const request = vi.fn((callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  const cancel = vi.fn((id: number) => frames.delete(id));
  const stop = vi.fn();
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
  const bitmap = { close: vi.fn() };
  const createBitmap = vi.fn().mockResolvedValue(bitmap);
  const document = { hidden: false };
  const video = { videoWidth: 1280, videoHeight: 720, readyState: 2, currentTime: 0, srcObject: null };
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('window', { isSecureContext: true });
  vi.stubGlobal('document', document);
  vi.stubGlobal('requestAnimationFrame', request);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  vi.stubGlobal('createImageBitmap', createBitmap);
  const ready = vi.fn();
  const error = vi.fn();
  const source = new MocapSource({ video: video as unknown as HTMLVideoElement, hands: true, onReady: ready, onError: error });
  source.setHandsOnly(handsOnly);
  source.start();
  await Promise.resolve();
  const worker = FakeWorker.instances[0];
  worker.receive({ type: 'ready' });
  const tick = async (timestamp = 100) => {
    const entry = frames.entries().next().value!;
    frames.delete(entry[0]);
    entry[1](timestamp);
    await Promise.resolve();
  };
  return { source, worker, video, bitmap, createBitmap, stop, ready, error, getUserMedia, document, tick, frames };
}

const hand = () => Array.from({ length: 21 }, () => ({ x: .5, y: .5, z: 0 }));
const result = (timestamp: number, hands = [hand()]) => ({
  type: 'results', pose: null, hands, handedness: hands.map(() => [{ categoryName: 'Left' }]), timestamp,
});

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('MocapSource hand sampling', () => {
  it('publishes unsmoothed samples with capture time and unique IDs, clearing explicit lost hands', async () => {
    const { source, worker } = await setup();
    const first = result(42);
    worker.receive(first);
    expect(source.handSample).toMatchObject({ id: 1, capturedAt: 42, aspect: 1280 / 720 });
    expect(source.handSample!.hands[0].landmarks).toBe(first.hands[0]);
    const second = result(84);
    second.hands[0][8].x = .8;
    worker.receive(second);
    expect(source.handSample!.hands[0].landmarks[8].x).toBe(.8);
    expect(source.handSample!.id).toBe(2);
    worker.receive(result(126, []));
    expect(source.handSample!.hands).toEqual([]);
    expect(source.frame.leftHand).toBeNull();
  });

  it('follows absolute guide positions, freezes on loss and resumes from a fresh hand', async () => {
    const { source, worker } = await setup(true);
    const controller = new FingerController();
    let x = .8;
    const render = (now: number) => {
      const state = controller.update(source.handSample, now);
      if (state.phase === 'tracking') x = followPalmX(x, state.targetX, 1 / 60);
      return state;
    };
    const capture = (now: number, palmX: number | null) => {
      const landmarks = hand().map(point => ({ ...point, x: 1 - (palmX ?? 0) }));
      worker.receive(result(now, palmX === null ? [] : [landmarks]));
      return render(now);
    };
    expect(capture(100, .7).targetX).toBeCloseTo(2.5);
    expect(x).toBeCloseTo(.875);
    for (let frame = 1; frame <= 120; frame++) capture(100 + frame * 1000 / 60, .7);
    expect(x).toBeCloseTo(2.5, 8);
    const stopped = x;
    expect(capture(2200, null).phase).toBe('lost');
    render(2250);
    expect(x).toBe(stopped);
    expect(capture(2300, .3).targetX).toBeCloseTo(-2.5);
    expect(x).toBeLessThan(stopped);
    expect(capture(2350, .5).targetX).toBeCloseTo(0);
    const held = x;
    expect(render(2601).phase).toBe('lost');
    expect(x).toBe(held);
    source.stop();
  });

  it('deduplicates video frames and bounds in-flight inference while forwarding capture time', async () => {
    const { worker, video, tick, createBitmap } = await setup(true);
    expect(worker.postMessage.mock.calls[0][0]).toEqual({
      type: 'init', config: { hands: true, pose: false, complexity: 'lite' },
    });
    await tick(100);
    expect(worker.postMessage.mock.calls[1][0]).toMatchObject({ type: 'detect', timestamp: 100, handsOnly: true });
    video.currentTime = .033;
    await tick(110);
    expect(createBitmap).toHaveBeenCalledTimes(1);
    worker.receive(result(100));
    await tick(130);
    expect(createBitmap).toHaveBeenCalledTimes(2);
    worker.receive(result(130));
    await tick(140);
    expect(createBitmap).toHaveBeenCalledTimes(2);
  });

  it('switches model sets only after stopping, with no implicit camera restart', async () => {
    const { source, worker, stop, getUserMedia, frames } = await setup();
    expect(worker.postMessage.mock.calls[0][0]).toMatchObject({ config: { pose: true, hands: true } });
    source.setHandsOnly(false);
    expect(stop).not.toHaveBeenCalled();
    source.setHandsOnly(true);
    expect(stop).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(source.isReady).toBe(false);
    expect(frames.size).toBe(0);
    expect(getUserMedia).toHaveBeenCalledOnce();
    source.start();
    await Promise.resolve();
    const handWorker = FakeWorker.instances[1];
    expect(handWorker.postMessage.mock.calls[0][0]).toMatchObject({ config: { pose: false, hands: true } });
    handWorker.receive({ type: 'ready' });
    expect(source.isReady).toBe(true);
    source.setHandsOnly(false);
    expect(handWorker.terminate).toHaveBeenCalledOnce();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    source.start();
    expect(FakeWorker.instances[2].postMessage.mock.calls[0][0]).toMatchObject({ config: { pose: true, hands: true } });
  });

  it('stops tracks and frames, clears readiness, and ignores an old worker after restart', async () => {
    const { source, worker, stop, frames, ready } = await setup();
    worker.receive(result(10));
    source.stop();
    expect(stop).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
    expect(source.isReady).toBe(false);
    expect(source.handSample).toBeNull();
    source.start();
    await Promise.resolve();
    worker.receive(result(20));
    expect(source.handSample).toBeNull();
    FakeWorker.instances[1].receive({ type: 'ready' });
    expect(source.isReady).toBe(true);
    expect(ready).toHaveBeenCalledTimes(2);
  });

  it('closes a bitmap completing after stop instead of delivering it to another worker', async () => {
    const { source, worker, createBitmap, bitmap, tick } = await setup();
    let resolve!: (value: unknown) => void;
    createBitmap.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    await tick();
    source.stop();
    source.start();
    resolve(bitmap);
    await Promise.resolve();
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
  });

  it('does not capture while hidden and clears stale pose on empty detection', async () => {
    const { source, worker, document, tick, createBitmap } = await setup();
    document.hidden = true;
    await tick();
    expect(createBitmap).not.toHaveBeenCalled();
    worker.receive({ ...result(1), pose: [{ x: .5, y: .5, z: 0, visibility: 1 }] });
    expect(source.frame.pose).not.toBeNull();
    worker.receive(result(2));
    expect(source.frame.pose).toBeNull();
  });

  it('cleans up on worker errors so an explicit restart can work', async () => {
    const { source, worker, error, stop } = await setup();
    worker.receive(result(1));
    worker.onerror?.();
    expect(error).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(source.handSample).toBeNull();
    expect(source.isReady).toBe(false);
    source.start();
    await Promise.resolve();
    FakeWorker.instances[1].receive({ type: 'ready' });
    expect(source.isReady).toBe(true);
  });

  it('allows retry after denied camera access without granting permissions itself', async () => {
    const { source, getUserMedia, error } = await setup();
    source.stop();
    getUserMedia.mockRejectedValueOnce(new Error('NotAllowedError'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    source.start();
    await Promise.resolve();
    expect(error).toHaveBeenCalledOnce();
    expect(source.isReady).toBe(false);
    source.start();
    await Promise.resolve();
    FakeWorker.instances[2].receive({ type: 'ready' });
    expect(source.isReady).toBe(true);
  });
});

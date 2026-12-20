import type { BallDetection, PoseFrame } from './types';
import type { VideoSource } from '@/storage/types';

export type VideoInfo = { duration: number; width: number; height: number };

export type Transport = {
  /** Sends a plain message to the analyzer page. */
  send(msg: Record<string, unknown>): void;
  /** Hands a stored video to the analyzer page. */
  sendVideo(source: VideoSource, key: string): Promise<void>;
  /** Fallback when the page cannot read the video file directly: send its bytes. */
  sendBytes?(source: VideoSource, key: string): Promise<void>;
};

type Pending = {
  resolve: (v: any) => void;
  reject: (e: Error) => void;
  onProgress?: (p: number) => void;
};

/** Promise-based wrapper around the analyzer page's messages. */
export class AnalyzerClient {
  private pending = new Map<string, Pending>();
  private loadWaiter: Pending | null = null;
  private readyPromise: Promise<void>;
  private readyResolve!: () => void;
  private readyReject!: (e: Error) => void;
  private loadedKey: string | null = null;
  private loading: { source: VideoSource; key: string } | null = null;
  private loadedInfo: VideoInfo | null = null;
  private seq = 0;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private transport: Transport) {
    this.readyPromise = new Promise((res, rej) => {
      this.readyResolve = res;
      this.readyReject = rej;
    });
  }

  onMessage(m: any) {
    if (!m || typeof m !== 'object') return;
    switch (m.type) {
      case 'ready':
        this.readyResolve();
        break;
      case 'loaded':
        this.loadedInfo = { duration: m.duration, width: m.width, height: m.height };
        this.loadWaiter?.resolve(this.loadedInfo);
        this.loadWaiter = null;
        break;
      case 'need-bytes':
        if (this.loading && this.transport.sendBytes) {
          this.transport.sendBytes(this.loading.source, this.loading.key).catch((e) => {
            this.loadWaiter?.reject(e instanceof Error ? e : new Error(String(e)));
            this.loadWaiter = null;
          });
        } else {
          this.loadWaiter?.reject(new Error('This video could not be opened for analysis.'));
          this.loadWaiter = null;
        }
        break;
      case 'progress':
        this.pending.get(m.id)?.onProgress?.(m.value);
        break;
      case 'pose':
        this.pending.get(m.id)?.resolve({ frames: m.frames, fps: m.fps });
        this.pending.delete(m.id);
        break;
      case 'shaft':
        this.pending.get(m.id)?.resolve(m.frames);
        this.pending.delete(m.id);
        break;
      case 'ball':
        this.pending.get(m.id)?.resolve(m.result);
        this.pending.delete(m.id);
        break;
      case 'error': {
        const err = new Error(m.message || 'Analysis failed.');
        if (m.id && this.pending.has(m.id)) {
          this.pending.get(m.id)!.reject(err);
          this.pending.delete(m.id);
        } else if (this.loadWaiter) {
          this.loadWaiter.reject(err);
          this.loadWaiter = null;
        } else {
          this.readyReject(err);
        }
        break;
      }
    }
  }

  ready(timeoutMs = 60000): Promise<void> {
    return Promise.race([
      this.readyPromise,
      new Promise<void>((_, rej) =>
        setTimeout(() => rej(new Error('The pose model did not load. Check your internet connection and try again.')), timeoutMs),
      ),
    ]);
  }

  /** Runs jobs one at a time, since the page has a single video element. */
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  load(source: VideoSource, key: string): Promise<VideoInfo> {
    return this.serial(async () => {
      await this.ready();
      if (this.loadedKey === key && this.loadedInfo) return this.loadedInfo;
      const info = new Promise<VideoInfo>((resolve, reject) => {
        this.loadWaiter = { resolve, reject };
      });
      this.loading = { source, key };
      this.loadedKey = null;
      try {
        await this.transport.sendVideo(source, key);
        // Never wait forever: a phone that cannot open the video gets a clear error instead.
        const result = await Promise.race([
          info,
          new Promise<VideoInfo>((_, rej) =>
            setTimeout(() => rej(new Error('The video did not open for analysis. Try again, or try a shorter clip.')), 90000),
          ),
        ]);
        this.loadedKey = key;
        return result;
      } finally {
        this.loading = null;
      }
    });
  }

  pose(
    opts: { start: number; end: number; fps: number; mode: 'coarse' | 'dense' },
    onProgress?: (p: number) => void,
  ): Promise<{ frames: PoseFrame[]; fps: number }> {
    return this.serial(() => this.request({ type: 'pose', ...opts }, onProgress));
  }

  ball(opts: {
    address: number;
    impact: number;
    fps: number;
    roi: { x0: number; y0: number; x1: number; y1: number };
    expectedR: number;
    faceOn: boolean;
    targetSign: number;
  }): Promise<BallDetection> {
    return this.serial(() => this.request({ type: 'ball', ...opts }));
  }

  /** Scores possible club shaft directions around the hands in each frame. */
  shaft(
    opts: { frames: { t: number; hx: number; hy: number; unique: boolean }[]; lengthPx: number },
    onProgress?: (p: number) => void,
  ): Promise<{ t: number; scores: number[] }[]> {
    return this.serial(() => this.request({ type: 'shaft', ...opts }, onProgress));
  }

  private request<T>(msg: Record<string, unknown>, onProgress?: (p: number) => void): Promise<T> {
    const id = `r${++this.seq}`;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      this.transport.send({ ...msg, id });
    });
  }
}

import type { SwingSetup } from '@/analysis/types';
import type { VideoInput } from '@/storage/types';

/** A video waiting to be imported. Kept in memory because a Blob cannot travel in a URL. */
let pending: { input: VideoInput; setup: SwingSetup } | null = null;

export function setPending(p: { input: VideoInput; setup: SwingSetup }) {
  pending = p;
}

export function takePending() {
  const p = pending;
  pending = null;
  return p;
}

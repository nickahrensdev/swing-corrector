import { useEffect, useState } from 'react';

import type { SwingSetup } from '@/analysis/types';
import { loadSetup, saveSetup } from '@/storage/storage';

export const DEFAULT_SETUP: SwingSetup = { club: 'driver', view: 'face-on', handedness: 'right', heightM: 1.78 };

/** The last-used swing setup, saved between sessions. */
export function useSetup(): [SwingSetup, (s: SwingSetup) => void, boolean] {
  const [setup, setSetup] = useState<SwingSetup>(DEFAULT_SETUP);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    loadSetup()
      .then((s) => s && setSetup({ ...DEFAULT_SETUP, ...s }))
      .finally(() => setLoaded(true));
  }, []);
  const update = (s: SwingSetup) => {
    setSetup(s);
    saveSetup(s).catch(() => undefined);
  };
  return [setup, update, loaded];
}

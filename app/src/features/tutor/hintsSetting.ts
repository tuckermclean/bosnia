import { useCallback, useEffect, useState } from 'react';
import type { CefrLevel } from '@/types/api';
import { getStoredHints, setStoredHints } from './hintsStore';

/** The stored choice, or null when the learner has made none (or the store fails). */
export async function readHintsChoice(): Promise<boolean | null> {
  try {
    const raw = await getStoredHints();
    if (raw === 'on') return true;
    if (raw === 'off') return false;
    return null;
  } catch {
    return null;
  }
}

export async function writeHintsChoice(value: boolean): Promise<void> {
  await setStoredHints(value ? 'on' : 'off');
}

/** On at A1, off from A2 up. */
export function hintsDefaultForLevel(level: CefrLevel): boolean {
  return level === 'A1';
}

/** The switch applies at A1 and A2 only. */
function appliesAt(level: CefrLevel): boolean {
  return level === 'A1' || level === 'A2';
}

export interface HintsSetting {
  /** Effective value: the stored choice, else the level default; off from B1 up. */
  hints: boolean;
  applies: boolean;
  /** The stored choice has been read. */
  ready: boolean;
  setHints(value: boolean): Promise<void>;
}

/** An undefined level counts as A1, as deriveLearnerLevel falls back to A1. */
export function useHintsSetting(level: CefrLevel = 'A1'): HintsSetting {
  const [choice, setChoice] = useState<boolean | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    void readHintsChoice().then((value) => {
      if (!alive) return;
      setChoice(value);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const setHints = useCallback(async (value: boolean) => {
    await writeHintsChoice(value);
    setChoice(value);
  }, []);

  const applies = appliesAt(level);
  const hints = applies ? (choice ?? hintsDefaultForLevel(level)) : false;
  return { hints, applies, ready, setHints };
}

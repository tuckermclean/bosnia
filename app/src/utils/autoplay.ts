/** Minimal player shape: what a play by itself needs. */
export interface PlayablePlayer {
  seekTo: (seconds: number) => unknown;
  play: () => unknown;
}

/**
 * A browser may refuse audio before any user activation. Only a browser has `navigator.userActivation`
 * (React Native's navigator has none), so its presence is the web check, read at call time; with no
 * `userActivation` (native, or an older browser) the play is attempted.
 */
export function mayAutoplayNow(): boolean {
  const activation = (globalThis as { navigator?: { userActivation?: { hasBeenActive?: boolean } } }).navigator
    ?.userActivation;
  if (!activation) return true;
  return activation.hasBeenActive === true;
}

/**
 * Start a play the learner did not press (on open). Skipped on web before a user activation;
 * a thrown error or a rejected promise is swallowed and nothing is logged.
 * Returns true if a play was attempted.
 */
export function startAutoplay(player: PlayablePlayer, opts: { fromStart?: boolean; checkActivation?: boolean } = {}): boolean {
  const { fromStart = false, checkActivation = true } = opts;
  if (checkActivation && !mayAutoplayNow()) return false;
  try {
    if (fromStart) player.seekTo(0);
    const result = player.play();
    if (result && typeof (result as Promise<unknown>).catch === 'function') {
      (result as Promise<unknown>).catch(() => undefined);
    }
  } catch {
    // Refused or failed: the play button still works.
  }
  return true;
}

// Web store for the English-hints choice: localStorage, read at call time.
const KEY = 'ljiljan.englishHints';

export async function getStoredHints(): Promise<string | null> {
  return localStorage.getItem(KEY);
}

export async function setStoredHints(value: string): Promise<void> {
  localStorage.setItem(KEY, value);
}

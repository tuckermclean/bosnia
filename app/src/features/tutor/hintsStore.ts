import * as SecureStore from 'expo-secure-store';

const KEY = 'ljiljan.englishHints';

/** Raw stored value: 'on', 'off' or null (native: SecureStore). */
export async function getStoredHints(): Promise<string | null> {
  return SecureStore.getItemAsync(KEY);
}

export async function setStoredHints(value: string): Promise<void> {
  await SecureStore.setItemAsync(KEY, value);
}

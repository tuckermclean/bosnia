import * as SecureStore from 'expo-secure-store';

const PREFIX = 'ljiljan.setting.';

export async function getDeviceSetting(name: string): Promise<string | null> {
  return SecureStore.getItemAsync(PREFIX + name);
}

export async function setDeviceSetting(name: string, value: string): Promise<void> {
  await SecureStore.setItemAsync(PREFIX + name, value);
}

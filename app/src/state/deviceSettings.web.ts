// Web per-device settings in localStorage, read at call time.
const PREFIX = 'ljiljan.setting.';

export async function getDeviceSetting(name: string): Promise<string | null> {
  return localStorage.getItem(PREFIX + name);
}

export async function setDeviceSetting(name: string, value: string): Promise<void> {
  localStorage.setItem(PREFIX + name, value);
}

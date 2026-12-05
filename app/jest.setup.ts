// Every app test starts with a `fetch` that rejects, naming the URL, so a test
// that forgets to mock `fetch` fails loudly instead of reaching a network or
// resolving with an empty response. Tests that need `fetch` assign their own.
function describeTarget(input: unknown): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  if (input && typeof (input as { url?: unknown }).url === 'string') {
    return (input as { url: string }).url;
  }
  return String(input);
}

globalThis.fetch = function unmockedFetch(input: unknown): Promise<never> {
  return Promise.reject(
    new Error(`fetch(${describeTarget(input)}) called, but the test did not mock fetch`),
  );
} as unknown as typeof fetch;

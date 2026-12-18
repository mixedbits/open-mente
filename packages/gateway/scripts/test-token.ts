/**
 * The tests' launch token (D152). Every gateway a test makes is given it, and this file, loaded before each test
 * file (vitest's `setupFiles`), sends it with every request to this computer that has none: the tests' requests are
 * the app's page's. A test that wants a request without it, or with another, says so in that request's headers.
 */
export const TEST_TOKEN = "test-token-0123456789abcdef0123456789abcdef";

const TOKEN_HEADER = "x-openmente-token";

function toThisComputer(input: RequestInfo | URL): boolean {
  const address = input instanceof Request ? input.url : String(input);
  return address.startsWith("http://127.0.0.1:");
}

const platformFetch = globalThis.fetch;

globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  if (!toThisComputer(input)) return platformFetch(input, init);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  if (!headers.has(TOKEN_HEADER)) headers.set(TOKEN_HEADER, TEST_TOKEN);
  return platformFetch(input, { ...init, headers });
};

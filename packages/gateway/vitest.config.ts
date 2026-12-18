import { defineConfig } from "vitest/config";

// The checker tests run against is the one the app ships (packages/checker), built first when it is missing or out of date.
// Every request a test sends to a gateway carries the tests' launch token (scripts/test-token.ts).
export default defineConfig({
  test: { globalSetup: ["./scripts/build-checker.ts"], setupFiles: ["./scripts/test-token.ts"] },
});

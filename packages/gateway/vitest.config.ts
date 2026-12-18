import { defineConfig } from "vitest/config";

// The checker tests run against is the one the app ships (packages/checker), built first when it is missing or out of date.
export default defineConfig({
  test: { globalSetup: ["./scripts/build-checker.ts"] },
});

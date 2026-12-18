// Builds the math checker (packages/checker) when it is missing or out of date; quick when it is built.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export default function setup() {
  execFileSync(process.execPath, [fileURLToPath(new URL("../../checker/build.mjs", import.meta.url))], { stdio: "inherit" });
}

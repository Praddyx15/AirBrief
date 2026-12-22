import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": dirname(fileURLToPath(import.meta.url)) } },
  test: {
    // Unit tests only: the *.spec.ts files in e2e/ are Playwright's.
    include: ["lib/**/*.test.ts"],
  },
});

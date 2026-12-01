import { defineConfig } from "vitest/config";
import path from "node:path";

// Two kinds of tests (Technical Design section 8):
//   unit:        src/**/*.test.ts, no network and no database
//   integration: tests/integration/**/*.test.ts, against a fresh local Supabase (CI runs `supabase start`)
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      // `server-only` throws when imported outside a React Server environment; tests run in plain Node.
      "server-only": path.resolve(__dirname, "tests/server-only-stub.ts"),
    },
  },
  test: {
    environment: "node",
    projects: [
      { extends: true, test: { name: "unit", include: ["src/**/*.test.ts"] } },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          testTimeout: 30_000,
          fileParallelism: false,
        },
      },
    ],
  },
});

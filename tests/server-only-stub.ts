// Stand-in for the `server-only` package in tests. The real package throws when imported
// outside a React Server environment, which plain Node (Vitest) is not.
export {};

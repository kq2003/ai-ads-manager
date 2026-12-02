// Sessions (Kai, 12-02): one chat each, ChatGPT-style; a store has any number. Shared by the server
// (the sidebar route) and the browser (the sidebar), so no server-only imports.

export type SessionView = {
  id: string;
  brandId: string;
  /** Null until the model titles it after the first exchange, or the user renames it. */
  title: string | null;
  titleSetBy: "model" | "user" | null;
  brandName: string;
  storeUrl: string;
  updatedAt: string;
};

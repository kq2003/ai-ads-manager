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

/** The sidebar polls for a missing model title until 3 minutes after the session's last activity. */
const TITLE_WAIT_MS = 3 * 60 * 1000;

export const sessionsCache = {
  key: (brandId?: string) => ["sessions", brandId ?? "all"] as const,
  options: (brandId?: string) =>
    ({
      queryKey: sessionsCache.key(brandId),
      queryFn: async (): Promise<SessionView[]> => {
        const res = await fetch(`/api/sessions${brandId ? `?brand=${brandId}` : ""}`);
        if (!res.ok) throw new Error("Couldn't load your chats");
        return res.json();
      },
      staleTime: 15_000,
      // The model's title is written after the reply is sent, so poll while a recent chat has none.
      refetchInterval: (query: { state: { data?: SessionView[] } }) =>
        (query.state.data ?? []).some((s) => !s.title && Date.now() - new Date(s.updatedAt).getTime() < TITLE_WAIT_MS) ? 3_000 : false,
    }) as const,
};

/** Sidebar groups, like ChatGPT: Today, Yesterday, Previous 7 days, Older. */
export function dateGroup(iso: string, now = new Date()): "Today" | "Yesterday" | "Previous 7 days" | "Older" {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(now) - day(new Date(iso))) / 86_400_000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff <= 7) return "Previous 7 days";
  return "Older";
}

export function displayTitle(session: Pick<SessionView, "title" | "brandName">): string {
  return session.title ?? `New chat · ${session.brandName}`;
}

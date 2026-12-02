"use client";

import type { UIMessage } from "ai";
import { ChatPanel } from "./chat-panel";
import { Board } from "./board";

export type WorkspaceBrand = { id: string; storeUrl: string };

export function Workspace({ brand, initialMessages }: { brand: WorkspaceBrand; initialMessages: UIMessage[] }) {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[420px_1fr]">
      <ChatPanel brand={brand} initialMessages={initialMessages} />
      <Board brandId={brand.id} />
    </div>
  );
}

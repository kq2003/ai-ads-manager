"use client";

import type { UIMessage } from "ai";
import { ChatPanel } from "./chat-panel";
import { Board } from "./board";

export type WorkspaceBrand = {
  id: string;
  storeUrl: string;
  name: string | null;
  researchStatus: string;
};

export function Workspace({
  brand,
  productCount,
  initialMessages,
}: {
  brand: WorkspaceBrand;
  productCount: number;
  initialMessages: UIMessage[];
}) {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[380px_1fr]">
      <ChatPanel brand={brand} initialMessages={initialMessages} />
      <Board brand={brand} productCount={productCount} />
    </div>
  );
}

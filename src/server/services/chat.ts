import "server-only";
import type { UIMessage } from "ai";
import type { Json } from "@/lib/database.types";
import { chatMessagesRepo } from "../repositories/chatMessages";
import type { Db } from "../db";

// Chat service: the brand's one continuing chat (Technical Design section 3). History is loaded for
// every request and saved as one row per message, upserted by the AI SDK message id.

export async function loadHistory(brandId: string, db?: Db): Promise<UIMessage[]> {
  const rows = await chatMessagesRepo(db).listByBrand(brandId);
  return rows.map((r) => r.message as unknown as UIMessage);
}

export async function saveMessages(brandId: string, messages: UIMessage[], db?: Db): Promise<void> {
  await chatMessagesRepo(db).upsert(
    brandId,
    messages.map((m) => ({ id: m.id, message: m as unknown as Json })),
  );
}

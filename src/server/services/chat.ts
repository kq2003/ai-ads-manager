import "server-only";
import type { UIMessage } from "ai";
import type { Json } from "@/lib/database.types";
import { chatMessagesRepo } from "../repositories/chatMessages";
import type { Db } from "../db";
import { ValidationError } from "@/lib/errors";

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

/**
 * Checks the one message the browser sends (review finding): its id must not belong to another
 * brand's chat (ids are global keys, and the upsert would move that row), and an assistant message
 * is only accepted as a continuation of one already stored for this brand (after a stop card).
 */
export async function checkIncoming(brandId: string, incoming: UIMessage, history: UIMessage[], db?: Db): Promise<void> {
  const [owner] = await chatMessagesRepo(db).ownersOf([incoming.id]);
  if (owner && owner.brand_id !== brandId) throw new ValidationError("That message belongs to another chat");
  if (incoming.role === "assistant" && !history.some((m) => m.id === incoming.id)) {
    throw new ValidationError("Only a stored assistant message can be continued");
  }
}

/**
 * Saves a stop card's result on the server when the card's action runs (saveBrandKit,
 * saveCampaign), so a failed or lost continuation request can't leave the stored chat with an
 * unanswered tool call (which would show the card again and let it be saved twice).
 */
export async function recordToolOutput(brandId: string, toolCallId: string, output: unknown, db?: Db): Promise<void> {
  const history = await loadHistory(brandId, db);
  const message = history.find((m) => m.parts.some((p) => "toolCallId" in p && p.toolCallId === toolCallId));
  if (!message) return;
  const parts = message.parts.map((p) =>
    "toolCallId" in p && p.toolCallId === toolCallId && p.state === "input-available" ? { ...p, state: "output-available", output } : p,
  );
  await saveMessages(brandId, [{ ...message, parts } as UIMessage], db);
}

import {
  convertToModelMessages,
  createIdGenerator,
  createUIMessageStream,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  validateUIMessages,
  type UIMessage,
} from "ai";
import { after } from "next/server";
import { z } from "zod";
import { AppError, httpStatusFor } from "@/lib/errors";
import { mergeIncoming, responseMessageId } from "@/lib/chat";
import { TEXT_MODEL } from "@/server/clients/gateway";
import { getBrand } from "@/server/services/brand";
import { checkIncoming, getSession, loadHistory, saveMessages, titleSession } from "@/server/services/chat";
import { buildTools, type VariantEmitter } from "@/server/agent/tools";
import { systemPrompt } from "@/server/agent/prompts";

// POST /api/chat — the agent (Technical Design section 3; step by step in "Chat Streaming Explained").
// Request: the newest message + sessionId. Response: a UI message stream (Server-Sent Events).

export const maxDuration = 300; // Vercel Hobby maximum; image generation runs inside this request

const RequestBody = z.object({
  sessionId: z.string().uuid(),
  /** The campaign the board shows; the agent's ad tools act on it by position (Technical Design §3). */
  campaignId: z.string().uuid().nullish(),
  message: z.object({ id: z.string().min(1), role: z.enum(["user", "assistant"]) }).passthrough(),
});

const newMessageId = createIdGenerator({ prefix: "msg", size: 16 });

export async function POST(request: Request) {
  const parsed = RequestBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "ValidationError", message: "Expected { sessionId, message }" }, { status: 422 });
  }
  const { sessionId } = parsed.data;
  const campaignId = parsed.data.campaignId ?? null;
  const incoming = parsed.data.message as unknown as UIMessage;

  try {
    const session = await getSession(sessionId);
    const brandId = session.brandId;
    const brand = await getBrand(brandId);
    // generateAds reports each variant as a data-variant part; connected to the writer in execute.
    const stream: VariantEmitter = { emit: () => {} };
    const tools = buildTools({ brandId, sessionId, campaignId, stream });
    const history = await loadHistory(sessionId);
    await checkIncoming(sessionId, incoming, history);
    // After a stop card, the incoming assistant message replaces its stored copy (R5 #7).
    const messages = await validateUIMessages({ messages: mergeIncoming(history, incoming), tools });
    await saveMessages(sessionId, [incoming]);

    // After the first exchange, the model names the chat (Kai, 12-02). It runs once the response is
    // sent (after), so the reply doesn't wait for a second model call.
    let finished: (message: UIMessage | null) => void = () => {};
    const ended = new Promise<UIMessage | null>((resolve) => (finished = resolve));
    if (!session.title) {
      after(async () => {
        const reply = await ended;
        if (reply) await titleSession(sessionId, [...messages, reply]);
      });
    }

    const response = createUIMessageStream({
      originalMessages: messages,
      execute: async ({ writer }) => {
        writer.write({ type: "start", messageId: responseMessageId(messages, newMessageId) });
        stream.emit = (part) => writer.write(part);
        const result = streamText({
          model: TEXT_MODEL,
          system: systemPrompt(brand, campaignId),
          // A tool call left without a result (e.g. a response cut off mid-step) is dropped instead
          // of failing every later request for this brand.
          messages: await convertToModelMessages(messages, { ignoreIncompleteToolCalls: true }),
          tools,
          stopWhen: isStepCount(12),
        });
        // Keep the agent running and saving even if the browser disconnects (R4 #3).
        result.consumeStream();
        writer.merge(toUIMessageStream({ stream: result.stream, sendStart: false }));
      },
      onEnd: async ({ responseMessage }) => {
        try {
          await saveMessages(sessionId, [responseMessage]);
          finished(responseMessage);
        } finally {
          finished(null); // no-op once resolved; otherwise the title step stops waiting
        }
      },
      onError: (error) => {
        console.error("[chat]", error);
        finished(null);
        return "The agent hit an error. Try sending your message again.";
      },
    });
    return createUIMessageStreamResponse({
      stream: response,
      // Read a copy of the stream on the server to the end, so a closed tab or a reload doesn't
      // cancel it: onEnd then saves the finished message, not the part sent before the disconnect.
      consumeSseStream: ({ stream: copy }) => copy.pipeTo(new WritableStream()).catch(() => undefined),
    });
  } catch (error) {
    console.error("[chat]", error);
    // Only our own typed errors carry a message meant for users; anything else stays in the logs.
    return Response.json(
      { error: error instanceof AppError ? error.name : "Error", message: error instanceof AppError ? error.message : "Something went wrong on our side. Try again." },
      { status: httpStatusFor(error) },
    );
  }
}

"use client";

import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from "ai";
import { Conversation, ConversationContent, ConversationScrollButton } from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { PromptInput, PromptInputBody, PromptInputFooter, PromptInputSubmit, PromptInputTextarea } from "@/components/ai-elements/prompt-input";
import { brandKitCache } from "@/lib/brand-kit";
import { campaignsCache } from "@/lib/campaign";
import { useBrandKit } from "@/hooks/use-brand-kit";
import { applyVariant, boardCache, type BoardView, type VariantDataPart } from "@/lib/ads";
import { ToolProgress } from "./tool-progress";
import { BrandKitCard } from "./brand-kit-card";
import { CampaignCard, type CampaignSuggestion } from "./campaign-card";
import { StopCardDone } from "./stop-card-done";
import type { AskFn, WorkspaceBrand, WorkspaceSession } from "./workspace";

// The agent chat (Chat Streaming Explained, steps 1–5). Only the newest message is sent; the server
// has the session's history. A new session starts itself: research for a store never researched,
// otherwise straight to new ads (a known store's brand kit is reused, Kai 12-02).
// Stop cards (confirmBrandKit, confirmCampaign) are tool calls with no server-side execute: the card sends the result
// back with addToolOutput, and sendAutomaticallyWhen continues the agent.

type ToolPart = { type: string; toolCallId: string; state: string; input?: { note?: string } & CampaignSuggestion };

const STOP_CARDS = ["tool-confirmBrandKit", "tool-confirmCampaign"];

/** A stop card waiting for the user: a tool call with input but no result yet. */
function waitingCard(messages: UIMessage[]): ToolPart | undefined {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return undefined;
  return (last.parts as ToolPart[]).find((p) => STOP_CARDS.includes(p.type) && p.state === "input-available");
}

/** True when the last step of the last assistant message includes a stop card. */
function lastStepHasStopCard(messages: UIMessage[]): boolean {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return false;
  const lastStepStart = last.parts.map((p) => p.type).lastIndexOf("step-start");
  return last.parts.slice(lastStepStart + 1).some((p) => STOP_CARDS.includes(p.type));
}

/** Request errors arrive as the response body; show its message, not raw JSON. */
function readableError(error: Error): string {
  try {
    const body = JSON.parse(error.message) as { message?: string };
    if (body.message) return body.message;
  } catch {
    // not JSON
  }
  return error.message || "Something went wrong. Send your message again.";
}

export function ChatPanel({
  session,
  brand,
  campaignId,
  initialMessages,
  onCampaignConfirmed,
  registerAsk,
  className = "",
}: {
  session: WorkspaceSession;
  brand: WorkspaceBrand;
  /** The campaign the board shows; sent with each message so the agent knows what "these ads" are. */
  campaignId: string | null;
  initialMessages: UIMessage[];
  onCampaignConfirmed: (campaignId: string) => void;
  /** Lets the board send a chat message (e.g. "+ New campaign"). */
  registerAsk: (ask: AskFn) => void;
  className?: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: kit } = useBrandKit(brand.id);
  const { messages, sendMessage, addToolOutput, status, stop, error } = useChat({
    id: session.id,
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      // Each send passes the selected campaign in its body (see send() below).
      prepareSendMessagesRequest: ({ messages, body }) => ({ body: { ...body, sessionId: session.id, message: messages.at(-1) } }),
    }),
    // Continue automatically only after a stop card's result. Server tools already ran inside the
    // request; resending for them (e.g. when the step limit ends on a tool step) would loop.
    sendAutomaticallyWhen: ({ messages }) => lastAssistantMessageIsCompleteWithToolCalls({ messages }) && lastStepHasStopCard(messages),
    // Research and updateBrandKit change the brand kit; the sidebar shows the model's title for this
    // chat. Re-read both once a response finishes.
    // Tiles fill in one by one: each data-variant part goes straight into the board's cache.
    onData: (part) => {
      if (part.type !== "data-variant") return;
      const data = (part as unknown as VariantDataPart).data;
      queryClient.setQueryData<BoardView>(boardCache.key(brand.id, data.campaignId), (board) => applyVariant(board, data));
    },
    onFinish: () => {
      queryClient.invalidateQueries({ queryKey: brandKitCache.key(brand.id) });
      queryClient.invalidateQueries({ queryKey: campaignsCache.key(session.id) });
      queryClient.invalidateQueries({ queryKey: ["board", brand.id] });
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      router.refresh();
    },
  });

  const researched = !!kit && (kit.researchStatus !== "researching" || kit.productCount > 0);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || initialMessages.length > 0) return;
    started.current = true;
    sendMessage({ text: researched ? `Let's make new ads for ${kit?.name ?? brand.storeUrl}` : `Research ${brand.storeUrl}` });
    // useChat's own cleanup calls chat.stop(), which cancels this send when React unmounts and
    // remounts (Strict Mode in dev, Fast Refresh). Reset so the remount sends it again.
    return () => {
      started.current = false;
    };
  }, [brand.storeUrl, kit?.name, researched, initialMessages.length, sendMessage]);

  const busy = status === "submitted" || status === "streaming";
  const waiting = waitingCard(messages);
  /** Sends a user message with the campaign the board shows, so the agent knows what "these ads" are. */
  const send = useCallback((text: string) => sendMessage({ text }, { body: { campaignId } }), [sendMessage, campaignId]);

  useEffect(() => {
    registerAsk((text) => {
      if (waiting) return { sent: false, reason: "Confirm the card in the chat first." };
      if (busy) return { sent: false, reason: "The agent is still working; try again in a moment." };
      send(text);
      return { sent: true };
    });
  }, [registerAsk, send, busy, waiting]);

  return (
    <section aria-label="Agent chat" className={`flex min-h-0 flex-col ${className}`}>
      <Conversation className="min-h-0 flex-1">
        <ConversationContent>
          {messages.map((message) => (
            <Message key={message.id} from={message.role}>
              <MessageContent>
                {message.parts.map((part, index) => {
                  if (part.type === "text") {
                    return message.role === "assistant" ? (
                      <MessageResponse key={index}>{part.text}</MessageResponse>
                    ) : (
                      <p key={index}>{part.text}</p>
                    );
                  }
                  if (part.type === "tool-confirmBrandKit") {
                    const call = part as unknown as ToolPart;
                    if (call.state === "output-available") return <StopCardDone key={index} text="Brand kit confirmed" />;
                    if (call !== waiting) return null;
                    return (
                      <BrandKitCard
                        key={index}
                        brandId={brand.id}
                        sessionId={session.id}
                        toolCallId={call.toolCallId}
                        note={call.input?.note}
                        onConfirmed={() => addToolOutput({ tool: "confirmBrandKit", toolCallId: call.toolCallId, output: { confirmed: true } })}
                      />
                    );
                  }
                  if (part.type === "tool-confirmCampaign") {
                    const call = part as unknown as ToolPart;
                    if (call.state === "output-available") return <StopCardDone key={index} text="Campaign saved" />;
                    if (call !== waiting) return null;
                    return (
                      <CampaignCard
                        key={index}
                        brandId={brand.id}
                        sessionId={session.id}
                        suggestion={call.input ?? {}}
                        onConfirmed={(newCampaignId, productTitles) => {
                          onCampaignConfirmed(newCampaignId);
                          addToolOutput({ tool: "confirmCampaign", toolCallId: call.toolCallId, output: { confirmed: true, campaignId: newCampaignId, productTitles } });
                        }}
                      />
                    );
                  }
                  if (part.type.startsWith("tool-")) {
                    return <ToolProgress key={index} part={part as Parameters<typeof ToolProgress>[0]["part"]} />;
                  }
                  return null;
                })}
              </MessageContent>
            </Message>
          ))}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {readableError(error)}
            </p>
          ) : null}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      <div className="border-t p-3">
        <PromptInput
          onSubmit={({ text }) => {
            if (text.trim() && !waiting) send(text);
          }}
        >
          <PromptInputBody>
            <PromptInputTextarea
              placeholder={waiting ? "Confirm the card above to continue" : "Tell the agent what to change…"}
              disabled={busy || !!waiting}
            />
          </PromptInputBody>
          <PromptInputFooter className="justify-end">
            <PromptInputSubmit status={status} onStop={stop} />
          </PromptInputFooter>
        </PromptInput>
      </div>
    </section>
  );
}

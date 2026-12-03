"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from "ai";
import { Conversation, ConversationContent, ConversationScrollButton } from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { PromptInput, PromptInputBody, PromptInputFooter, PromptInputSubmit, PromptInputTextarea } from "@/components/ai-elements/prompt-input";
import { brandKitCache } from "@/lib/brand-kit";
import { campaignsCache } from "@/lib/campaign";
import { applyVariant, boardCache, type BoardView, type VariantDataPart } from "@/lib/ads";
import { ToolProgress } from "./tool-progress";
import { BrandKitCard } from "./brand-kit-card";
import { CampaignCard, type CampaignSuggestion } from "./campaign-card";
import { StopCardDone } from "./stop-card-done";
import type { AskFn, WorkspaceBrand, WorkspaceSession } from "./workspace";

// The agent chat (Chat Streaming Explained, steps 1–5). Only the newest message is sent; the server
// has the history. A brand that has never been researched starts research on first open.
// Stop cards (confirmBrandKit, confirmCampaign) are tool calls with no server-side execute: the card sends the result
// back with addToolOutput, and sendAutomaticallyWhen continues the agent.

type ToolPart = { type: string; toolCallId: string; state: string; input?: { note?: string } & CampaignSuggestion };

const STOP_CARDS = ["tool-confirmBrandKit", "tool-confirmCampaign"];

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

/** A stop card waiting for the user: a tool call with input but no result yet. */
function waitingCard(messages: UIMessage[]): ToolPart | undefined {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return undefined;
  return (last.parts as ToolPart[]).find((p) => STOP_CARDS.includes(p.type) && p.state === "input-available");
}

export function ChatPanel({
  session,
  brand,
  initialMessages,
  campaignId,
  onCampaignConfirmed,
  registerAsk,
  className = "",
}: {
  session: WorkspaceSession;
  brand: WorkspaceBrand;
  initialMessages: UIMessage[];
  /** The campaign the board shows (?campaign=); sent with each message so "ad 2" means its tile. */
  campaignId: string | null;
  onCampaignConfirmed: (campaignId: string) => void;
  /** Lets the board send a chat message (e.g. "+ New campaign"). */
  registerAsk: (ask: AskFn) => void;
  className?: string;
}) {
  const queryClient = useQueryClient();
  // A ref, read when a request is sent: the card's campaign is set below before its result is sent,
  // and before the URL (?campaign=) catches up.
  const selectedCampaign = useRef(campaignId);
  useEffect(() => {
    selectedCampaign.current = campaignId;
  }, [campaignId]);
  const { messages, sendMessage, addToolOutput, status, stop, error } = useChat({
    id: session.id,
    messages: initialMessages,
    // The ref is read when a message is sent, not during render.
    // eslint-disable-next-line react-hooks/refs
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ messages }) => ({ body: { sessionId: session.id, campaignId: selectedCampaign.current, message: messages.at(-1) } }),
    }),
    // Continue automatically only after a stop card's result. Server tools already ran inside the
    // request; resending for them (e.g. when the step limit ends on a tool step) would loop.
    sendAutomaticallyWhen: ({ messages }) => lastAssistantMessageIsCompleteWithToolCalls({ messages }) && lastStepHasStopCard(messages),
    // Tiles fill in one by one: each data-variant part goes straight into the board's cache.
    onData: (part) => {
      if (part.type !== "data-variant") return;
      const data = (part as unknown as VariantDataPart).data;
      queryClient.setQueryData<BoardView>(boardCache.key(brand.id, data.campaignId), (board) => applyVariant(board, data));
    },
    // Research and updateBrandKit change the brand kit; re-read it once a response finishes.
    onFinish: () => {
      queryClient.invalidateQueries({ queryKey: brandKitCache.key(brand.id) });
      queryClient.invalidateQueries({ queryKey: campaignsCache.key(session.id) });
      queryClient.invalidateQueries({ queryKey: ["sessions"] }); // the sidebar shows the model's title
      queryClient.invalidateQueries({ queryKey: ["board", brand.id] });
    },
  });

  // A store with products was researched; one without (never researched, or research found none)
  // starts with research, which then asks for product links when it finds none.
  const researched = brand.productCount > 0;
  const started = useRef(false);
  useEffect(() => {
    if (started.current || initialMessages.length > 0) return;
    started.current = true;
    // A new session starts itself: research for a store without products (never researched, or
    // research found none), otherwise straight to new ads with its brand kit (Kai 12-02).
    sendMessage({ text: researched ? `Let's make new ads for ${brand.name ?? brand.storeUrl}` : `Research ${brand.storeUrl}` });
    // useChat's own cleanup calls chat.stop(), which cancels this send when React unmounts and
    // remounts (Strict Mode in dev, Fast Refresh). Reset so the remount sends it again.
    return () => {
      started.current = false;
    };
  }, [brand.name, brand.storeUrl, researched, initialMessages.length, sendMessage]);

  const busy = status === "submitted" || status === "streaming";
  const waiting = waitingCard(messages);

  useEffect(() => {
    registerAsk((text) => {
      if (waiting) return { sent: false, reason: "Confirm the card in the chat first." };
      if (busy) return { sent: false, reason: "The agent is still working; try again in a moment." };
      sendMessage({ text });
      return { sent: true };
    });
  }, [registerAsk, sendMessage, busy, waiting]);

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
                        toolCallId={call.toolCallId}
                        suggestion={call.input ?? {}}
                        onConfirmed={(campaignId, productTitles) => {
                          selectedCampaign.current = campaignId;
                          onCampaignConfirmed(campaignId);
                          addToolOutput({ tool: "confirmCampaign", toolCallId: call.toolCallId, output: { confirmed: true, campaignId, productTitles } });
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
            if (text.trim() && !waiting) sendMessage({ text });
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

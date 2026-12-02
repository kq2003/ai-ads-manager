"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { Conversation, ConversationContent, ConversationScrollButton } from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { PromptInput, PromptInputBody, PromptInputFooter, PromptInputSubmit, PromptInputTextarea } from "@/components/ai-elements/prompt-input";
import { ToolProgress } from "./tool-progress";
import type { WorkspaceBrand, WorkspaceSession } from "./workspace";

// The agent chat (Chat Streaming Explained, steps 1–5). Only the newest message is sent; the server
// has the session's history. A new session starts itself: research for a store never researched,
// otherwise straight to new ads (a known store's brand kit is reused, Kai 12-02).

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
  productCount,
  initialMessages,
  className = "",
}: {
  session: WorkspaceSession;
  brand: WorkspaceBrand;
  productCount: number;
  initialMessages: UIMessage[];
  className?: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { messages, sendMessage, status, stop, error } = useChat({
    id: session.id,
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ messages }) => ({ body: { sessionId: session.id, message: messages.at(-1) } }),
    }),
    // The board's server data (brand name, product count) and the sidebar (the model's title for
    // this chat) are re-read once a response finishes.
    onFinish: () => {
      router.refresh();
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
    },
  });

  const researched = brand.researchStatus !== "researching" || productCount > 0;
  const started = useRef(false);
  useEffect(() => {
    if (started.current || initialMessages.length > 0) return;
    started.current = true;
    sendMessage({ text: researched ? `Let's make new ads for ${brand.name ?? brand.storeUrl}` : `Research ${brand.storeUrl}` });
    // useChat's own cleanup calls chat.stop(), which cancels this send when React unmounts and
    // remounts (Strict Mode in dev, Fast Refresh). Reset so the remount sends it again.
    return () => {
      started.current = false;
    };
  }, [brand.name, brand.storeUrl, researched, initialMessages.length, sendMessage]);

  const busy = status === "submitted" || status === "streaming";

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
            if (text.trim()) sendMessage({ text });
          }}
        >
          <PromptInputBody>
            <PromptInputTextarea placeholder="Tell the agent what to change…" disabled={busy} />
          </PromptInputBody>
          <PromptInputFooter className="justify-end">
            <PromptInputSubmit status={status} onStop={stop} />
          </PromptInputFooter>
        </PromptInput>
      </div>
    </section>
  );
}

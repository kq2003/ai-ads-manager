"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from "ai";
import { Conversation, ConversationContent, ConversationScrollButton } from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { PromptInput, PromptInputBody, PromptInputFooter, PromptInputSubmit, PromptInputTextarea } from "@/components/ai-elements/prompt-input";
import { ToolProgress } from "./tool-progress";
import type { WorkspaceBrand } from "./workspace";

// The agent chat (Chat Streaming Explained, steps 1–5). Only the newest message is sent; the server
// has the history. A brand that has never been researched starts research on first open.

export function ChatPanel({ brand, initialMessages }: { brand: WorkspaceBrand; initialMessages: UIMessage[] }) {
  const router = useRouter();
  const { messages, sendMessage, status, stop, error } = useChat({
    id: brand.id,
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ messages }) => ({ body: { brandId: brand.id, message: messages.at(-1) } }),
    }),
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
    // The board's server data (brand name, product count) is re-read once a response finishes.
    onFinish: () => router.refresh(),
  });

  const started = useRef(false);
  useEffect(() => {
    if (started.current || initialMessages.length > 0) return;
    started.current = true;
    sendMessage({ text: `Research ${brand.storeUrl}` });
  }, [brand.storeUrl, initialMessages.length, sendMessage]);

  const busy = status === "submitted" || status === "streaming";

  return (
    <section aria-label="Agent chat" className="flex min-h-0 flex-col border-r">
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
              {error.message || "Something went wrong. Send your message again."}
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

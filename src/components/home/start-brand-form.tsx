"use client";

import { useActionState, useRef } from "react";
import { startSessionAction, type ActionState } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

export const EXAMPLE_STORES = ["loopycases.com", "allbirds.com", "deathwishcoffee.com", "mejuri.com"];

/** Store first (Kai, 12-02): a URL or an example store; the user's stores come in as `children`. */
export function NewChatForm({ children }: { children?: React.ReactNode }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(startSessionAction, null);
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);

  const submitWith = (url: string) => {
    if (!form.current || !input.current) return;
    input.current.value = url;
    form.current.requestSubmit();
  };

  return (
    <div className="flex w-full flex-col items-center gap-4">
      <form ref={form} action={action} className="flex w-full gap-2">
        <Input
          ref={input}
          key={state?.value ?? ""}
          defaultValue={state?.value ?? ""}
          name="url"
          aria-label="Store URL"
          placeholder="https://yourstore.com"
          autoComplete="url"
          className="h-11 text-base"
          disabled={pending}
        />
        <Button type="submit" className="h-11 px-5" disabled={pending}>
          {pending ? <Spinner /> : null}
          Start
        </Button>
      </form>
      {state && !state.ok ? (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      ) : null}
      {children}
      <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground" aria-label="Example stores">
        <span>Try:</span>
        {EXAMPLE_STORES.map((store) => (
          <button
            key={store}
            type="button"
            disabled={pending}
            onClick={() => submitWith(store)}
            className="rounded-full border px-3 py-1 text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            {store}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One of the user's stores as a chip: starts a new session that reuses its research and brand kit. */
export function YourStores({ stores }: { stores: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(startSessionAction, null);
  if (stores.length === 0) return null;
  return (
    <form action={action} className="flex flex-col items-center gap-2">
      <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground" aria-label="Your stores">
        <span>Your stores:</span>
        {stores.map((store) => (
          <button
            key={store.id}
            type="submit"
            name="brandId"
            value={store.id}
            disabled={pending}
            className="rounded-full border px-3 py-1 text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            {store.name}
          </button>
        ))}
      </div>
      {state && !state.ok ? (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

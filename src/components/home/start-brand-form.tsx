"use client";

import { useActionState, useRef } from "react";
import { startSessionAction, type ActionState } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

export const EXAMPLE_STORES = ["loopycases.com", "allbirds.com", "deathwishcoffee.com", "mejuri.com"];

/** Store first (Kai, 12-02): a URL, an example store, or one of the user's stores as a chip. */
export function NewChatForm({ stores }: { stores: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(startSessionAction, null);
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);

  const submitWith = (fields: Record<string, string>) => {
    if (!form.current || !input.current) return;
    input.current.value = fields.url ?? "";
    const brand = form.current.elements.namedItem("brandId") as HTMLInputElement;
    brand.value = fields.brandId ?? "";
    form.current.requestSubmit();
  };

  return (
    <div className="flex w-full flex-col items-center gap-4">
      <form ref={form} action={action} className="flex w-full gap-2">
        <input type="hidden" name="brandId" defaultValue="" />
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
      {stores.length > 0 ? (
        <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground" aria-label="Your stores">
          <span>Your stores:</span>
          {stores.map((store) => (
            <button
              key={store.id}
              type="button"
              disabled={pending}
              onClick={() => submitWith({ brandId: store.id })}
              className="rounded-full border px-3 py-1 text-foreground transition-colors hover:bg-muted disabled:opacity-50"
            >
              {store.name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground" aria-label="Example stores">
        <span>Try:</span>
        {EXAMPLE_STORES.map((store) => (
          <button
            key={store}
            type="button"
            disabled={pending}
            onClick={() => submitWith({ url: store })}
            className="rounded-full border px-3 py-1 text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            {store}
          </button>
        ))}
      </div>
    </div>
  );
}

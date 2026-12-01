"use client";

import { useActionState, useRef } from "react";
import { startBrandAction, type ActionState } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

export const EXAMPLE_STORES = ["loopycases.com", "allbirds.com", "deathwishcoffee.com", "mejuri.com"];

export function StartBrandForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(startBrandAction, null);
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);

  const tryExample = (store: string) => {
    if (!input.current || !form.current) return;
    input.current.value = store;
    form.current.requestSubmit();
  };

  return (
    <div className="flex w-full max-w-xl flex-col items-center gap-3">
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
          Research store
        </Button>
      </form>
      {state && !state.ok ? (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground">
        <span>Try:</span>
        {EXAMPLE_STORES.map((store) => (
          <button
            key={store}
            type="button"
            disabled={pending}
            onClick={() => tryExample(store)}
            className="rounded-full border px-3 py-1 text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            {store}
          </button>
        ))}
      </div>
    </div>
  );
}

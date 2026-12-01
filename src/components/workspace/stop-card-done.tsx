import { CheckIcon } from "lucide-react";

/** What a stop card turns into once the user has confirmed it. */
export function StopCardDone({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
      <CheckIcon className="size-4 text-emerald-600" />
      {text}
    </div>
  );
}

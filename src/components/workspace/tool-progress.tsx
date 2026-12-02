"use client";

import { CheckIcon, AlertCircleIcon } from "lucide-react";
import { Shimmer } from "@/components/ai-elements/shimmer";

// One readable progress line per tool call, instead of raw JSON (Product & UX Design, step 2).

type ToolPartLike = {
  type: string;
  state: string;
  output?: unknown;
  errorText?: string;
};

type Output = { ok?: boolean; message?: string; [key: string]: unknown };

const RUNNING: Record<string, string> = {
  researchStore: "Reading the store: products, logo, colors and voice…",
  readProductPages: "Reading product pages…",
  listProducts: "Looking through the catalog…",
  updateBrandKit: "Updating the brand kit…",
  generateAds: "Writing 4 ads and making the images (about 30 s)…",
  regenerateVariant: "Making a new version (about 20 s)…",
};

function doneLine(tool: string, output: Output): string {
  if (output.ok === false) return output.message ?? "That step failed.";
  switch (tool) {
    case "researchStore": {
      const source = output.productSource === "shopify" ? "from the Shopify feed" : output.productSource === "page" ? "from product pages" : "";
      const count = Number(output.productCount ?? 0);
      const parts = [
        count ? `Read ${count} products ${source}`.trim() : "Found no products with photos",
        output.logoFound ? "found the logo" : "no logo found",
        `${output.colors ?? 0} colors`,
      ];
      return parts.join(" · ");
    }
    case "readProductPages":
      return Number(output.saved ?? 0) === 0
        ? `Couldn't read any of those pages${output.failed ? ` (${output.failed} failed)` : ""}`
        : `Saved ${output.saved} products from product pages${output.failed ? ` · ${output.failed} couldn't be read` : ""}`;
    case "generateAds": {
      const failed = Number(output.failed ?? 0);
      return `Made ${output.drafts ?? 0} of ${output.ads ?? 4} ads${failed ? ` · ${failed} didn't finish` : ""}`;
    }
    case "regenerateVariant":
      return output.status === "failed" ? `The new version didn't finish${output.error ? `: ${output.error}` : ""}` : `Made v${output.version ?? 2}`;
    case "updateBrandKit":
      return `Updated the brand kit: ${Array.isArray(output.changed) ? output.changed.join(", ") : "saved"}`;
    case "listProducts":
      return `Looked at ${Array.isArray(output.products) ? output.products.length : 0} products`;
    default:
      return "Done";
  }
}

export function ToolProgress({ part }: { part: ToolPartLike }) {
  const tool = part.type.replace(/^tool-/, "");
  if (part.state === "output-available") {
    const output = (part.output ?? {}) as Output;
    // ok: true can still mean nothing worked (0 pages read, a new version that failed).
    const failed =
      output.ok === false ||
      (tool === "readProductPages" && Number(output.saved ?? 0) === 0) ||
      (tool === "regenerateVariant" && output.status === "failed");
    return (
      <div className={`flex items-start gap-2 text-sm ${failed ? "text-destructive" : "text-muted-foreground"}`}>
        {failed ? <AlertCircleIcon className="mt-0.5 size-4 shrink-0" /> : <CheckIcon className="mt-0.5 size-4 shrink-0 text-emerald-600" />}
        <span>{doneLine(tool, output)}</span>
      </div>
    );
  }
  if (part.state === "output-error") {
    return (
      <div className="flex items-start gap-2 text-sm text-destructive">
        <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
        <span>{part.errorText ?? "That step failed."}</span>
      </div>
    );
  }
  return (
    <div className="text-sm">
      <Shimmer>{RUNNING[tool] ?? "Working…"}</Shimmer>
    </div>
  );
}

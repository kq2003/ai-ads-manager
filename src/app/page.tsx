import Link from "next/link";
import { Suspense } from "react";
import { StartBrandForm } from "@/components/home/start-brand-form";
import { listBrands } from "@/server/services/brand";

// Home (Product & UX Design, walkthrough step 1). The heading and form render immediately; the
// brand cards read the database, so they stream in behind <Suspense> (Cache Components, R4 #6).

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center gap-10 px-6 py-20">
      <div className="flex flex-col items-center gap-3 text-center">
        <h1 className="text-balance font-semibold text-4xl tracking-tight">Turn your store into ads you&apos;d run</h1>
        <p className="max-w-xl text-balance text-muted-foreground">
          Paste your store URL. The agent studies your brand and products, then drafts full-screen 9:16 ads from your
          real product photos.
        </p>
      </div>
      <StartBrandForm />
      <Suspense fallback={<BrandCardsSkeleton />}>
        <BrandCards />
      </Suspense>
    </main>
  );
}

const STATUS_LABEL: Record<string, string> = {
  researching: "researching…",
  needs_confirmation: "brand kit to confirm",
  ready: "ready",
  failed: "research failed",
};

async function BrandCards() {
  const brands = await listBrands();
  if (brands.length === 0) {
    return <p className="text-sm text-muted-foreground">No brands yet. Try one of the examples above.</p>;
  }
  return (
    <section aria-label="Your brands" className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {brands.map((brand) => (
        <Link
          key={brand.id}
          href={`/brands/${brand.id}`}
          className="flex flex-col gap-1 rounded-xl border p-4 transition-colors hover:bg-muted/60"
        >
          <span className="font-medium">{brand.name ?? new URL(brand.store_url).hostname}</span>
          <span className="text-xs text-muted-foreground">{new URL(brand.store_url).hostname}</span>
          <span className="text-xs text-muted-foreground">{STATUS_LABEL[brand.research_status] ?? brand.research_status}</span>
        </Link>
      ))}
    </section>
  );
}

function BrandCardsSkeleton() {
  return (
    <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-20 animate-pulse rounded-xl bg-muted" />
      ))}
    </div>
  );
}

import { notFound } from "next/navigation";
import { Suspense } from "react";
import Link from "next/link";
import { z } from "zod";
import { NotFoundError } from "@/lib/errors";
import { getBrand } from "@/server/services/brand";
import { loadHistory } from "@/server/services/chat";
import { countProducts } from "@/server/services/research";
import { Workspace } from "@/components/workspace/workspace";

// Brand workspace (Product & UX Design, walkthrough steps 2–8): chat on the left, board on the right.
// Reading params and the database is request-time work, so it all sits inside <Suspense> (R4 #6).

export default function BrandPage({ params }: PageProps<"/brands/[id]">) {
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-12 shrink-0 items-center border-b px-4">
        <Link href="/" className="font-medium text-sm">
          AI Ads Manager
        </Link>
      </header>
      <Suspense fallback={<WorkspaceSkeleton />}>
        <BrandWorkspace params={params} />
      </Suspense>
    </div>
  );
}

async function BrandWorkspace({ params }: { params: PageProps<"/brands/[id]">["params"] }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  let brand;
  try {
    brand = await getBrand(id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  const [history, productCount] = await Promise.all([loadHistory(id), countProducts(id)]);
  return (
    <Workspace
      brand={{
        id: brand.id,
        storeUrl: brand.store_url,
        name: brand.name,
        researchStatus: brand.research_status,
      }}
      productCount={productCount}
      initialMessages={history}
    />
  );
}

function WorkspaceSkeleton() {
  return (
    <div className="grid flex-1 grid-cols-1 md:grid-cols-[380px_1fr]" aria-hidden>
      <div className="animate-pulse border-r bg-muted/40" />
      <div className="animate-pulse bg-muted/20" />
    </div>
  );
}

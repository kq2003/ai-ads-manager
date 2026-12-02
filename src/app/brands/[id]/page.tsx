import { notFound } from "next/navigation";
import { Suspense } from "react";
import Link from "next/link";
import { z } from "zod";
import { NotFoundError } from "@/lib/errors";
import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { brandKitCache } from "@/lib/brand-kit";
import { getBrandKit } from "@/server/services/brand";
import { currentSession, loadHistory } from "@/server/services/chat";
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
  let kit;
  try {
    kit = await getBrandKit(id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  const history = await loadHistory((await currentSession(id)).id);
  // First paint: the brand kit goes into the browser's query cache, so useBrandKit doesn't refetch
  // on load (Technical Design section 6, HydrationBoundary).
  const queryClient = new QueryClient();
  queryClient.setQueryData(brandKitCache.key(id), kit);
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <Workspace brand={{ id: kit.id, storeUrl: kit.storeUrl }} initialMessages={history} />
    </HydrationBoundary>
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

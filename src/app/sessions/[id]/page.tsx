import { notFound } from "next/navigation";
import { Suspense } from "react";
import Link from "next/link";
import { z } from "zod";
import { NotFoundError } from "@/lib/errors";
import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { brandKitCache } from "@/lib/brand-kit";
import { getBrandKit } from "@/server/services/brand";
import { getSession, loadHistory } from "@/server/services/chat";
import { Workspace } from "@/components/workspace/workspace";
import { SidebarTrigger } from "@/components/ui/sidebar";

// A session (Kai, 12-02; Product & UX Design, walkthrough steps 2–8): its chat on the left, the
// board on the right. Reading params and the database is request-time work, so it all sits inside
// <Suspense> (R4 #6).

export default function SessionPage({ params }: PageProps<"/sessions/[id]">) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <SidebarTrigger />
        <Link href="/" className="font-medium text-sm">
          AI Ads Manager
        </Link>
      </header>
      <Suspense fallback={<WorkspaceSkeleton />}>
        <SessionWorkspace params={params} />
      </Suspense>
    </div>
  );
}

async function SessionWorkspace({ params }: { params: PageProps<"/sessions/[id]">["params"] }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  let session, kit;
  try {
    session = await getSession(id);
    kit = await getBrandKit(session.brandId);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  const history = await loadHistory(session.id);
  // First paint: the brand kit goes into the browser's query cache, so useBrandKit doesn't refetch
  // on load (Technical Design section 6, HydrationBoundary).
  const queryClient = new QueryClient();
  queryClient.setQueryData(brandKitCache.key(kit.id), kit);
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <Workspace
        session={{ id: session.id }}
        brand={{ id: kit.id, storeUrl: kit.storeUrl, name: kit.name, researchStatus: kit.researchStatus, productCount: kit.productCount }}
        initialMessages={history}
      />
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

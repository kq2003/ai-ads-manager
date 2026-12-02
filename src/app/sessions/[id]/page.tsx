import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { NotFoundError } from "@/lib/errors";
import { brandKitCache } from "@/lib/brand-kit";
import { getBrandKit } from "@/server/services/brand";
import { getSession, loadHistory } from "@/server/services/chat";
import { Workspace } from "@/components/workspace/workspace";

// A session (Kai, 12-02; Product & UX Design, walkthrough steps 2–8): the chat, centered, and the
// board panel on the right once there's something to show. Reading params and the database is
// request-time work, so it all sits inside <Suspense> (R4 #6).

// Server actions run with this page's limit; Research again re-reads a whole store.
export const maxDuration = 300;

export default function SessionPage({ params }: PageProps<"/sessions/[id]">) {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <SessionWorkspace params={params} />
    </Suspense>
  );
}

async function SessionWorkspace({ params }: { params: PageProps<"/sessions/[id]">["params"] }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  let session;
  try {
    session = await getSession(id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  const [kit, history] = await Promise.all([getBrandKit(session.brandId), loadHistory(id)]);
  // First paint: the brand kit goes into the browser's query cache, so useBrandKit doesn't refetch
  // on load (Technical Design section 6, HydrationBoundary).
  const queryClient = new QueryClient();
  queryClient.setQueryData(brandKitCache.key(kit.id), kit);
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <Workspace session={{ id: session.id, title: session.title }} brand={{ id: kit.id, storeUrl: kit.storeUrl }} initialMessages={history} />
    </HydrationBoundary>
  );
}

function WorkspaceSkeleton() {
  return <div className="flex-1 animate-pulse bg-muted/20" aria-hidden />;
}

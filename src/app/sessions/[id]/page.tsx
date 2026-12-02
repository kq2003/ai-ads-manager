import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { NotFoundError } from "@/lib/errors";
import { getBrand } from "@/server/services/brand";
import { getSession, loadHistory } from "@/server/services/chat";
import { countProducts } from "@/server/services/research";
import { Workspace } from "@/components/workspace/workspace";

// A session (Kai, 12-02; Product & UX Design, walkthrough steps 2–8): the chat, centered, and the
// board panel on the right once there's something to show. Reading params and the database is
// request-time work, so it all sits inside <Suspense> (R4 #6).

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
  const brand = await getBrand(session.brandId);
  const [history, productCount] = await Promise.all([loadHistory(id), countProducts(brand.id)]);
  return (
    <Workspace
      session={{ id: session.id, title: session.title }}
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
  return <div className="flex-1 animate-pulse bg-muted/20" aria-hidden />;
}

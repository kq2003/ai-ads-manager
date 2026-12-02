import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { NotFoundError } from "@/lib/errors";
import { currentSession } from "@/server/services/chat";

// Old brand links (before sessions, Kai 12-02) open the store's latest session.

export default function BrandPage({ params }: PageProps<"/brands/[id]">) {
  return (
    <Suspense>
      <ToLatestSession params={params} />
    </Suspense>
  );
}

async function ToLatestSession({ params }: { params: PageProps<"/brands/[id]">["params"] }): Promise<null> {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  let sessionId: string;
  try {
    sessionId = (await currentSession(id)).id;
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  redirect(`/sessions/${sessionId}`);
}

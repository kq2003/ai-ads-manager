import { Suspense } from "react";
import { NewChatForm, YourStores } from "@/components/home/start-brand-form";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { listBrands } from "@/server/services/brand";

// New chat (Kai, 12-02; Product & UX Design, walkthrough step 1): asks for the store first. A new
// store is researched; one of the user's stores starts a new session that reuses its brand kit.
// The user's stores read the database, so only those chips stream in behind <Suspense> (Cache
// Components, R4 #6); the URL form renders once, outside it.

export default function NewChat() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center px-3">
        <SidebarTrigger />
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-8 px-6 pb-24">
        <div className="flex flex-col items-center gap-2 text-center">
          <h1 className="text-balance font-semibold text-3xl tracking-tight">Which store are we making ads for?</h1>
          <p className="max-w-xl text-balance text-muted-foreground">
            The agent studies your brand and products, then drafts full-screen 9:16 ads from your real product photos.
          </p>
        </div>
        <NewChatForm>
          <Suspense fallback={null}>
            <WithStores />
          </Suspense>
        </NewChatForm>
      </main>
    </div>
  );
}

async function WithStores() {
  const brands = await listBrands();
  return <YourStores stores={brands.map((b) => ({ id: b.id, name: b.name ?? new URL(b.store_url).hostname }))} />;
}

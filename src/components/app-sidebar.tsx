"use client";

import { Suspense, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontalIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { deleteSessionAction, renameSessionAction } from "@/app/actions";
import { dateGroup, displayTitle, sessionsCache, type SessionView } from "@/lib/sessions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";

// The sidebar (Kai, 12-02): ChatGPT-style list of sessions. "New chat", a store filter, sessions
// grouped by date with the store's name under each title, and a ⋯ menu with Rename and Delete.

const GROUPS = ["Today", "Yesterday", "Previous 7 days", "Older"] as const;
const ALL = "all";

export function AppSidebar() {
  const { setOpenMobile } = useSidebar();
  const [store, setStore] = useState<string>(ALL);
  const { data: sessions = [], isPending, isError } = useQuery(sessionsCache.options());
  const stores = useMemo(() => {
    const seen = new Map<string, string>();
    for (const s of sessions) if (!seen.has(s.brandId)) seen.set(s.brandId, s.brandName);
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [sessions]);
  // A filter on a store whose last chat was deleted falls back to all stores.
  const filter = store !== ALL && stores.some(([id]) => id === store) ? store : ALL;
  const shown = filter === ALL ? sessions : sessions.filter((s) => s.brandId === filter);

  return (
    <Sidebar aria-label="Chats">
      <SidebarHeader className="gap-2">
        <Link href="/" className="px-2 py-1 font-semibold text-sm" onClick={() => setOpenMobile(false)}>
          AI Ads Manager
        </Link>
        <Button asChild variant="outline" className="justify-start">
          <Link href="/" onClick={() => setOpenMobile(false)}>
            <PlusIcon /> New chat
          </Link>
        </Button>
        {stores.length > 1 ? (
          <Select value={filter} onValueChange={(v) => v && setStore(v)}>
            <SelectTrigger aria-label="Filter by store" className="w-full">
              <SelectValue>{filter === ALL ? "All stores" : stores.find(([id]) => id === filter)?.[1]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All stores</SelectItem>
              {stores.map(([id, name]) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </SidebarHeader>
      <SidebarContent>
        {isPending ? <p className="px-4 text-muted-foreground text-xs">Loading…</p> : null}
        {isError ? <p className="px-4 text-destructive text-xs">Couldn&apos;t load your chats.</p> : null}
        {!isPending && !isError && shown.length === 0 ? <p className="px-4 text-muted-foreground text-xs">No chats yet</p> : null}
        {/* The open chat is highlighted from the URL, which is request-time data under Cache
            Components, so the list sits in its own Suspense boundary. */}
        <Suspense fallback={<Groups sessions={shown} activeId={null} />}>
          <ActiveGroups sessions={shown} all={sessions} loaded={!isPending} />
        </Suspense>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}

function ActiveGroups({ sessions, all, loaded }: { sessions: SessionView[]; all: SessionView[]; loaded: boolean }) {
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const activeId = pathname.startsWith("/sessions/") ? pathname.split("/")[2] : null;
  const missing = loaded && activeId !== null && !all.some((s) => s.id === activeId);
  // A chat just started on the New chat screen isn't in the list yet: read it again.
  useEffect(() => {
    if (missing) queryClient.invalidateQueries({ queryKey: ["sessions"] });
  }, [missing, queryClient]);
  return <Groups sessions={sessions} activeId={activeId} />;
}

function Groups({ sessions, activeId }: { sessions: SessionView[]; activeId: string | null }) {
  return GROUPS.map((group) => {
    const items = sessions.filter((s) => dateGroup(s.updatedAt) === group);
    if (items.length === 0) return null;
    return (
      <SidebarGroup key={group}>
        <SidebarGroupLabel>{group}</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu aria-label={group}>
            {items.map((session) => (
              <SessionRow key={session.id} session={session} active={session.id === activeId} />
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  });
}

function SessionRow({ session, active }: { session: SessionView; active: boolean }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [renaming, setRenaming] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { setOpenMobile } = useSidebar();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Escape, or a save already under way, means the blur that follows must not save (again).
  const settled = useRef(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["sessions"] });

  const startRename = () => {
    settled.current = false;
    setRenaming(true);
  };

  const rename = (title: string) => {
    if (settled.current) return;
    settled.current = true;
    startTransition(async () => {
      if (title.trim() === (session.title ?? "")) return setRenaming(false);
      const result = await renameSessionAction(session.id, title).catch(() => ({ ok: false as const, message: "Couldn't rename. Try again." }));
      if (!result.ok) {
        settled.current = false;
        setError(result.message);
        // The input was disabled while saving and lost focus; give it back so Enter, Escape or a
        // click elsewhere can finish the rename.
        requestAnimationFrame(() => input.current?.focus());
        return;
      }
      setError(null);
      await refresh(); // the new title is in the list before the input closes
      setRenaming(false);
    });
  };

  const remove = () =>
    startTransition(async () => {
      const result = await deleteSessionAction(session.id).catch(() => ({ ok: false as const, message: "Couldn't delete. Try again." }));
      if (!result.ok) return setDeleteError(result.message);
      setConfirming(false);
      await refresh();
      if (active) router.push("/");
    });

  return (
    <SidebarMenuItem data-session-id={session.id}>
      {renaming ? (
        <form
          className="px-1 py-0.5"
          onSubmit={(e) => {
            e.preventDefault();
            rename(String(new FormData(e.currentTarget).get("title") ?? ""));
          }}
        >
          <Input
            ref={input}
            name="title"
            aria-label="Chat name"
            autoFocus
            maxLength={80}
            defaultValue={session.title ?? ""}
            disabled={pending}
            onBlur={(e) => rename(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.stopPropagation(); // on a phone, Escape would also close the sidebar sheet
              settled.current = true;
              setError(null);
              setRenaming(false);
            }}
            className="h-8"
          />
        </form>
      ) : (
        <SidebarMenuButton asChild isActive={active} className="h-auto flex-col items-start gap-0 py-1.5">
          {/* On a phone the sidebar is a sheet over the page: close it when a chat opens. */}
          <Link href={`/sessions/${session.id}`} onClick={() => setOpenMobile(false)}>
            <span className="w-full truncate">{displayTitle(session)}</span>
            <span className="w-full truncate text-muted-foreground text-xs">{session.brandName}</span>
          </Link>
        </SidebarMenuButton>
      )}
      {/* Not modal: a modal menu that opens a dialog can leave the page ignoring clicks (Radix). */}
      {!renaming ? (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <SidebarMenuAction showOnHover aria-label={`Options for ${displayTitle(session)}`}>
              <MoreHorizontalIcon />
            </SidebarMenuAction>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" className="w-36">
            <DropdownMenuItem onSelect={startRename}>
              <PencilIcon /> Rename
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => setConfirming(true)}>
              <Trash2Icon /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {error ? (
        <p role="alert" className="px-2 text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <Dialog
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open);
          if (!open) setDeleteError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this chat?</DialogTitle>
            <DialogDescription>
              &ldquo;{displayTitle(session)}&rdquo; and its campaigns and ads will be deleted. {session.brandName}&apos;s brand kit and products stay.
            </DialogDescription>
          </DialogHeader>
          {deleteError ? (
            <p role="alert" className="text-destructive text-sm">
              {deleteError}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={remove} disabled={pending}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SidebarMenuItem>
  );
}

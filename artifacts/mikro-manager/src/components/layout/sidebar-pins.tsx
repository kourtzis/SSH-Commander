import { useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Pin, PinOff } from "lucide-react";
import { z } from "zod/v4";
import {
  getGetSidebarPinsQueryKey,
  useGetSidebarPins,
  saveSidebarPins,
  type SidebarPage,
  type User,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { Pinnable } from "./sidebar-nav";

const limit = 5;
const response = z.object({ viewerId: z.number().int().positive(), pins: z.array(z.string()).max(limit) });

export function usePersonalPins(user: User | null, pages: Pinnable[]) {
  const client = useQueryClient();
  // The editor and cached response belong to this exact account and scope.
  // Never construct a link from persisted input, even on a stale response.
  const identity = JSON.stringify([user?.id, user?.role, user?.accessRevision, pages.map((p) => p.pageId)]);
  const queryKey = [...getGetSidebarPinsQueryKey(), identity];
  const report = useGetSidebarPins({
    query: {
      queryKey,
      enabled: !!user?.id && pages.length > 0,
      staleTime: 15000,
      retry: false,
      refetchOnWindowFocus: "always",
    },
  });
  const result = report.isSuccess && !report.isPlaceholderData ? response.safeParse(report.data) : null;
  const ready = !!result?.success && result.data.viewerId === user?.id;
  const lookup = (ids: string[]) =>
    [...new Set(ids)].flatMap((id) => {
      const page = pages.find((p) => p.pageId === id);
      return page ? [page] : [];
    });
  const pinned = ready ? lookup(result.data.pins) : [];
  async function commit(pins: SidebarPage[]) {
    if (!user || !ready || lookup(pins).length !== pins.length) throw Error("Selection unavailable");
    await client.cancelQueries({ queryKey });
    const result = response.parse(
      await saveSidebarPins({ viewerId: user.id, pins }, { signal: AbortSignal.timeout(15000) }),
    );
    if (
      result.viewerId !== user.id ||
      result.pins.length !== pins.length ||
      result.pins.some((id, i) => id !== pins[i])
    )
      throw Error("Selection changed");
    await client.cancelQueries({ queryKey });
    client.setQueryData(queryKey, result);
  }
  return {
    identity,
    pages,
    pinned,
    ready,
    loading: report.isFetching,
    retry: report.refetch,
    commit,
    lookup,
  };
}

export function PinEditor({ personal }: { personal: ReturnType<typeof usePersonalPins> }) {
  const { pinned, pages, lookup } = personal;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SidebarPage[] | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const nextFocus = useRef<string | null>(null);
  // Pinning removes the active button; reordering can disable it at the
  // boundary. Keep keyboard focus on an available action for that same page.
  useLayoutEffect(() => {
    const id = nextFocus.current;
    nextFocus.current = null;
    if (!id) return;
    list.current?.querySelector<HTMLButtonElement>(`button[data-focus="${id}"]`)?.focus();
  }, [draft]);
  const ids = pinned.map((p) => p.pageId);
  const selected = lookup(draft ?? ids);
  const current = selected.map((p) => p.pageId);
  const changed = current.join(",") !== ids.join(",");
  const available = pages.filter((page) => !current.includes(page.pageId));
  function edit(next: SidebarPage[], status: string, focus?: string) {
    nextFocus.current = focus ?? null;
    setDraft(next);
    setMessage(status);
    setError(false);
  }
  function move(index: number, step: number) {
    const next = [...current];
    const destination = index + step;
    if (!next[destination]) return;
    [next[index], next[destination]] = [next[destination], next[index]];
    const direction = next[destination + step] ? step : -step;
    edit(
      next,
      `${selected[index].name} moved to position ${destination + 1}.`,
      `${direction < 0 ? "up" : "down"}-${next[destination]}`,
    );
  }
  async function save() {
    if (!changed || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(false);
    try {
      await personal.commit(current);
      setOpen(false);
    } catch {
      setError(true);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving.current) return;
        setDraft(null);
        setMessage("");
        setError(false);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={pinned.length ? "Edit pinned pages" : "Pin pages"}
          className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground md:min-h-9"
        >
          <Pin className="size-4" aria-hidden />
          {pinned.length ? (
            <>
              <span>Pinned pages</span>
              <span className="ml-auto text-xs underline">Edit</span>
            </>
          ) : (
            "Pin pages"
          )}
        </button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] flex-col gap-0 overflow-y-auto rounded-2xl p-0 [&>button]:-m-2 [&>button]:p-3">
        <DialogHeader className="border-b p-4 pr-12 text-left sm:p-5 sm:pr-14">
          <DialogTitle>Pinned pages</DialogTitle>
          <DialogDescription>
            Move up to five pages to the top of your menu. Fixed links stay in place.
          </DialogDescription>
        </DialogHeader>
        {!personal.ready ? (
          <div className="space-y-3 p-5">
            {personal.loading ? (
              <p role="status">Loading your pins…</p>
            ) : (
              <>
                <p role="alert">Could not load pinned pages. Your usual menu is still available.</p>
                <Button variant="outline" onClick={() => void personal.retry()}>
                  Retry
                </Button>
              </>
            )}
          </div>
        ) : (
          <>
            <div ref={list} className="min-h-32 overflow-y-auto overscroll-contain p-4 sm:p-5">
              <h3 className="text-sm font-semibold" aria-live="polite">
                Pinned · {selected.length} of {limit}
              </h3>
              <p className="sr-only" role="status">
                {message}
              </p>
              {selected.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">Choose a page below to pin it.</p>
              ) : (
                <ol className="mt-2 divide-y rounded-xl border" aria-label="Pinned order">
                  {selected.map((page, index) => (
                    <li key={page.pageId} className="flex items-center gap-1 py-1 pl-3 pr-1">
                      <span className="min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">
                        {page.name}
                      </span>
                      <Button
                        className="size-11 shrink-0"
                        variant="ghost"
                        size="icon"
                        disabled={!index || busy}
                        data-focus={`up-${page.pageId}`}
                        aria-label={`Move ${page.name} up`}
                        title="Move up"
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp aria-hidden />
                      </Button>
                      <Button
                        className="size-11 shrink-0"
                        variant="ghost"
                        size="icon"
                        disabled={index === selected.length - 1 || busy}
                        data-focus={`down-${page.pageId}`}
                        aria-label={`Move ${page.name} down`}
                        title="Move down"
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown aria-hidden />
                      </Button>
                      <Button
                        className="size-11 shrink-0"
                        variant="ghost"
                        size="icon"
                        disabled={busy}
                        data-focus={`unpin-${page.pageId}`}
                        aria-label={`Unpin ${page.name}`}
                        title="Unpin"
                        onClick={() =>
                          edit(
                            current.filter((id) => id !== page.pageId),
                            `${page.name} unpinned.`,
                            `pin-${page.pageId}`,
                          )
                        }
                      >
                        <PinOff aria-hidden />
                      </Button>
                    </li>
                  ))}
                </ol>
              )}
              {available.length > 0 && (
                <>
                  <h3 className="mb-2 mt-5 text-sm font-semibold">Available pages</h3>
                  {selected.length === limit && (
                    <p className="mb-2 text-sm text-muted-foreground">Unpin a page to add another.</p>
                  )}
                  <div className="grid gap-1 sm:grid-cols-2">
                    {available.map(({ pageId, name, icon: Icon }) => (
                      <button
                        key={pageId}
                        type="button"
                        disabled={busy || selected.length === limit}
                        className="flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                        aria-label={`Pin ${name}`}
                        data-focus={`pin-${pageId}`}
                        onClick={() => edit([...current, pageId], `${name} pinned.`, `unpin-${pageId}`)}
                      >
                        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="min-w-0 flex-1">{name}</span>
                        <Pin aria-hidden className="size-4 shrink-0" />
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            {error && (
              <p className="px-4 pb-3 text-sm" role="alert">
                Could not save pinned pages. Check your access and try again.
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2 border-t p-3 sm:p-4">
              <Button
                variant="ghost"
                className="mr-auto h-11 px-2"
                disabled={busy || !selected.length}
                onClick={() => edit([], "Default menu selected. Save to apply.", `pin-${pages[0].pageId}`)}
              >
                Restore defaults
              </Button>
              <div className="flex gap-2">
                <Button
                  className="h-11 px-3"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setOpen(false)}
                >
                  Cancel
                </Button>
                <Button className="h-11 px-3" disabled={!changed || busy} onClick={() => void save()}>
                  {busy ? "Saving…" : "Save pins"}
                </Button>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

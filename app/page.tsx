"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  DoorOpen,
  GraduationCap,
  Loader2,
  LogIn,
  Search,
  Ticket,
  Users,
  X,
} from "lucide-react";
import {
  PUBLIC_QUEUE_COLUMNS,
  getQueueDisplayName,
  stripPrivateQueueFields,
  supabase,
  type Queue,
} from "@/lib/supabase";
import { formatDateLabelIST, getTodayIST } from "@/lib/date";
import { BrandLogo } from "@/components/BrandLogo";
import { StatusBadge } from "@/components/StatusBadge";

const emptySubscribe = () => () => {};

export default function HomePage() {
  const [queues, setQueues] = useState<Queue[]>([]);
  const [waitingCounts, setWaitingCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDept, setSelectedDept] = useState("All");

  const today = useSyncExternalStore(emptySubscribe, getTodayIST, () => "");

  const refreshWaitingCounts = useCallback(async (dateStr: string) => {
    const { data, error: countsError } = await supabase
      .from("tokens")
      .select("queue_id")
      .eq("queue_date", dateStr)
      .eq("status", "waiting");

    if (countsError || !data) return;

    const counts: Record<string, number> = {};
    for (const row of data) {
      const qid = typeof row.queue_id === "string" ? row.queue_id : "";
      if (qid) {
        counts[qid] = (counts[qid] ?? 0) + 1;
      }
    }
    setWaitingCounts(counts);
  }, []);

  useEffect(() => {
    if (!today) return;
    let isCancelled = false;

    async function loadDirectory() {
      setLoading(true);
      setError(null);

      try {
        const [queuesRes, waitingRes] = await Promise.all([
          supabase
            .from("queues")
            .select(PUBLIC_QUEUE_COLUMNS)
            .order("created_at", { ascending: false }),
          supabase
            .from("tokens")
            .select("queue_id")
            .eq("queue_date", today)
            .eq("status", "waiting"),
        ]);

        if (isCancelled) return;

        if (queuesRes.error) {
          setError(queuesRes.error.message || "Failed to load faculty directory.");
          setLoading(false);
          return;
        }

        const loadedQueues = ((queuesRes.data ?? []) as unknown as Record<string, unknown>[])
          .map(stripPrivateQueueFields)
          .sort((a, b) =>
            getQueueDisplayName(a).localeCompare(getQueueDisplayName(b))
          );

        setQueues(loadedQueues);

        const counts: Record<string, number> = {};
        if (!waitingRes.error && waitingRes.data) {
          for (const row of waitingRes.data) {
            const qid = typeof row.queue_id === "string" ? row.queue_id : "";
            if (qid) {
              counts[qid] = (counts[qid] ?? 0) + 1;
            }
          }
        }
        setWaitingCounts(counts);
      } catch (err) {
        if (!isCancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Something went wrong while loading faculty queues."
          );
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    void loadDirectory();

    const channel = supabase
      .channel("gflow-directory-live")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "queues" },
        (payload) => {
          if (payload.eventType === "DELETE") {
            const deletedId = (payload.old as Partial<Queue>)?.id;
            if (deletedId) {
              setQueues((prev) => prev.filter((q) => q.id !== deletedId));
            }
            return;
          }
          if (payload.new) {
            const updated = stripPrivateQueueFields(
              payload.new as Record<string, unknown>
            );
            setQueues((prev) => {
              const exists = prev.some((q) => q.id === updated.id);
              const next = exists
                ? prev.map((q) => (q.id === updated.id ? updated : q))
                : [...prev, updated];
              return next.sort((a, b) =>
                getQueueDisplayName(a).localeCompare(getQueueDisplayName(b))
              );
            });
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tokens" },
        () => {
          void refreshWaitingCounts(today);
        }
      )
      .subscribe();

    return () => {
      isCancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [today, refreshWaitingCounts]);

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const q of queues) {
      const dept = q.department?.trim();
      if (dept) set.add(dept);
    }
    return ["All", ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [queues]);

  const effectiveDept = departments.includes(selectedDept)
    ? selectedDept
    : "All";

  const filteredQueues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return queues.filter((queue) => {
      if (effectiveDept !== "All") {
        if ((queue.department?.trim() ?? "") !== effectiveDept) {
          return false;
        }
      }
      if (!q) return true;
      const teacher = (queue.teacher_name ?? "").toLowerCase();
      const title = queue.name.toLowerCase();
      const dept = (queue.department ?? "").toLowerCase();
      const room = (queue.room_no ?? "").toLowerCase();
      return (
        teacher.includes(q) ||
        title.includes(q) ||
        dept.includes(q) ||
        room.includes(q)
      );
    });
  }, [queues, searchQuery, effectiveDept]);

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <Link href="/" className="transition-opacity hover:opacity-90">
            <BrandLogo size="md" />
          </Link>

          <Link
            href="/login"
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-600/20 transition hover:bg-indigo-700 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            <LogIn className="h-4 w-4" />
            <span>Teacher Login</span>
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        {/* Hero */}
        <section className="mb-8 text-center sm:mb-10">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-600/15">
            <GraduationCap className="h-3.5 w-3.5" />
            Campus Faculty Directory
            {today ? ` · ${formatDateLabelIST(today)}` : ""}
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            Skip the line. Track live tokens.
          </h1>
          <p className="mx-auto mt-2.5 max-w-xl text-sm text-slate-600 sm:text-base">
            Find your faculty member or counter, check today&apos;s live queue, and
            book your digital token right from your phone.
          </p>
        </section>

        {/* Search & Department Filters */}
        <section className="mb-7 space-y-4">
          <div className="relative mx-auto max-w-2xl">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by teacher name, counter, department, or room no..."
              aria-label="Search faculty queues"
              className="block w-full rounded-2xl border border-slate-200 bg-white py-3.5 pl-12 pr-11 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 sm:text-base"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {departments.length > 1 && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              {departments.map((dept) => {
                const active = effectiveDept === dept;
                return (
                  <button
                    key={dept}
                    type="button"
                    onClick={() => setSelectedDept(dept)}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                      active
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "border border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    {dept}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Loading / Error / Grid / Empty States */}
        {loading ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 shadow-sm">
            <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
            <p className="mt-3 text-sm font-medium text-slate-600">
              Loading faculty queues...
            </p>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="mx-auto max-w-lg rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center"
          >
            <AlertCircle className="mx-auto mb-2.5 h-8 w-8 text-rose-500" />
            <h2 className="text-base font-bold text-rose-900">
              Unable to load faculty directory
            </h2>
            <p className="mt-1 text-sm text-rose-700">{error}</p>
          </div>
        ) : filteredQueues.length === 0 ? (
          <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
              <GraduationCap className="h-7 w-7" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">
              {queues.length === 0
                ? "No faculty queues yet"
                : "No matching faculty queues"}
            </h2>
            <p className="mt-1.5 text-sm text-slate-500">
              {queues.length === 0
                ? "Register your teacher cabin or department counter to get a permanent door QR code."
                : "Try adjusting your search query or department filter."}
            </p>
            <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
              {(searchQuery || effectiveDept !== "All") && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setSelectedDept("All");
                  }}
                  className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  Clear Filters
                </button>
              )}
              <Link
                href="/login?tab=register"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
              >
                Register Teacher Queue
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        ) : (
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredQueues.map((queue) => {
              const displayName = getQueueDisplayName(queue);
              const showSubtitle =
                Boolean(queue.teacher_name?.trim()) &&
                queue.name.trim() !== displayName.trim();
              const waitingCount = waitingCounts[queue.id] ?? 0;
              const joinHref = `/q/${queue.slug || queue.id}`;

              return (
                <article
                  key={queue.id}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-200 hover:shadow-md"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="truncate text-lg font-bold text-slate-900">
                          {displayName}
                        </h2>
                        {showSubtitle && (
                          <p className="mt-0.5 truncate text-xs font-medium text-slate-500">
                            {queue.name}
                          </p>
                        )}
                      </div>
                      <div className="shrink-0">
                        <StatusBadge status={queue.status} />
                      </div>
                    </div>

                    <div className="mt-3.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      {queue.department && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                          <Building2 className="h-3.5 w-3.5 text-slate-400" />
                          {queue.department}
                        </span>
                      )}
                      {queue.room_no && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                          <DoorOpen className="h-3.5 w-3.5 text-slate-400" />
                          {queue.room_no}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-5 flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                      <Users className="h-4 w-4 text-indigo-600" />
                      <span className="tabular-nums">{waitingCount}</span>
                      <span className="text-xs font-normal text-slate-500">
                        waiting today
                      </span>
                    </div>

                    <Link
                      href={joinHref}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 active:scale-[0.99]"
                    >
                      <Ticket className="h-4 w-4" />
                      Book Token
                    </Link>
                  </div>
                </article>
              );
            })}
          </section>
        )}

        {/* Footer note */}
        <footer className="mt-12 border-t border-slate-200 pt-6 text-center text-xs text-slate-500">
          Are you a faculty member or counter admin?{" "}
          <Link
            href="/login?tab=register"
            className="font-semibold text-indigo-600 hover:text-indigo-700"
          >
            Register your permanent cabin queue
          </Link>{" "}
          or{" "}
          <Link
            href="/login"
            className="font-semibold text-indigo-600 hover:text-indigo-700"
          >
            sign in with your 4-digit PIN
          </Link>
          .
        </footer>
      </main>
    </div>
  );
}

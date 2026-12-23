"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock,
  Loader2,
  PauseCircle,
  RefreshCw,
  Ticket,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  isValidUuid,
  supabase,
  type Queue,
  type Token,
} from "@/lib/supabase";
import {
  createOrResumeAudioContext,
  playTurnChime,
  playUnlockPing,
} from "@/lib/audio";
import { BrandLogo } from "@/components/BrandLogo";
import { StatusBadge } from "@/components/StatusBadge";
import { QueueNotFound } from "@/components/QueueNotFound";

function formatToken(num: number): string {
  return `#${num}`;
}

function getStorageKey(queueId: string): string {
  return `gflow_token_${queueId}`;
}

export default function VisitorViewClient() {
  const params = useParams<{ id: string }>();
  const queueId = typeof params?.id === "string" ? params.id : "";
  const hasValidId = Boolean(queueId && isValidUuid(queueId));

  const [queue, setQueue] = useState<Queue | null>(null);
  const [tokens, setTokens] = useState<Token[]>([]);
  const [myTokenId, setMyTokenId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [visitorName, setVisitorName] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  const [soundEnabled, setSoundEnabled] = useState(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chimedTokenIdRef = useRef<string | null>(null);

  const clearSavedToken = useCallback(
    (id: string) => {
      try {
        localStorage.removeItem(getStorageKey(id));
      } catch {
        // Ignore storage errors
      }
      setMyTokenId(null);
      chimedTokenIdRef.current = null;
    },
    []
  );

  // Clean up Web Audio context on unmount
  useEffect(() => {
    return () => {
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        void audioCtxRef.current.close();
      }
    };
  }, []);

  const refetchTokensAndVerify = useCallback(
    async (id: string) => {
      const { data, error } = await supabase
        .from("tokens")
        .select("*")
        .eq("queue_id", id)
        .order("token_number", { ascending: true });

      if (error) return;
      const list = (data as Token[]) ?? [];
      setTokens(list);

      let savedId: string | null = null;
      try {
        savedId = localStorage.getItem(getStorageKey(id));
      } catch {
        savedId = null;
      }

      if (savedId && !list.some((t) => t.id === savedId)) {
        clearSavedToken(id);
        setResetNotice("The queue was reset. Feel free to grab a new token.");
      }
    },
    [clearSavedToken]
  );

  // Initial load + verify localStorage token + Realtime subscriptions
  useEffect(() => {
    if (!hasValidId) {
      return;
    }

    let isCancelled = false;

    async function loadInitial() {
      setLoading(true);
      setNotFound(false);
      setLoadError(null);

      try {
        const [queueRes, tokensRes] = await Promise.all([
          supabase.from("queues").select("*").eq("id", queueId).maybeSingle(),
          supabase
            .from("tokens")
            .select("*")
            .eq("queue_id", queueId)
            .order("token_number", { ascending: true }),
        ]);

        if (isCancelled) return;

        if (queueRes.error) {
          if (queueRes.error.code === "22P02") {
            setNotFound(true);
          } else {
            setLoadError(queueRes.error.message || "Failed to load queue.");
          }
          setLoading(false);
          return;
        }

        if (!queueRes.data) {
          setNotFound(true);
          setLoading(false);
          return;
        }

        setQueue(queueRes.data as Queue);

        const loadedTokens = (tokensRes.data as Token[]) ?? [];
        setTokens(loadedTokens);

        // Check localStorage for existing token and verify it still exists in Supabase
        let savedTokenId: string | null = null;
        try {
          savedTokenId = localStorage.getItem(getStorageKey(queueId));
        } catch {
          savedTokenId = null;
        }

        if (savedTokenId) {
          const existsInList = loadedTokens.some((t) => t.id === savedTokenId);
          if (existsInList) {
            setMyTokenId(savedTokenId);
          } else {
            // Double-check directly in Supabase in case list didn't include it
            const { data: verified } = await supabase
              .from("tokens")
              .select("*")
              .eq("id", savedTokenId)
              .eq("queue_id", queueId)
              .maybeSingle();

            if (isCancelled) return;

            if (verified) {
              const verifiedToken = verified as Token;
              setTokens((prev) =>
                prev.some((t) => t.id === verifiedToken.id)
                  ? prev
                  : [...prev, verifiedToken].sort(
                      (a, b) => a.token_number - b.token_number
                    )
              );
              setMyTokenId(verifiedToken.id);
            } else {
              // Queue was reset or token deleted — clear stale storage
              clearSavedToken(queueId);
            }
          }
        }
      } catch (err) {
        if (!isCancelled) {
          setLoadError(
            err instanceof Error ? err.message : "Failed to load live queue."
          );
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    void loadInitial();

    const channel = supabase
      .channel(`gflow-visitor-${queueId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "queues",
          filter: `id=eq.${queueId}`,
        },
        (payload) => {
          if (payload.eventType === "DELETE") {
            setNotFound(true);
            setQueue(null);
            return;
          }
          if (payload.new) {
            setQueue(payload.new as Queue);
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "tokens",
          filter: `queue_id=eq.${queueId}`,
        },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const incoming = payload.new as Token;
            setTokens((prev) => {
              if (prev.some((t) => t.id === incoming.id)) {
                return prev
                  .map((t) => (t.id === incoming.id ? incoming : t))
                  .sort((a, b) => a.token_number - b.token_number);
              }
              return [...prev, incoming].sort(
                (a, b) => a.token_number - b.token_number
              );
            });
          } else if (payload.eventType === "UPDATE") {
            const updated = payload.new as Token;
            setTokens((prev) => {
              const exists = prev.some((t) => t.id === updated.id);
              const next = exists
                ? prev.map((t) => (t.id === updated.id ? updated : t))
                : [...prev, updated];
              return next.sort((a, b) => a.token_number - b.token_number);
            });
          } else if (payload.eventType === "DELETE") {
            const deletedId = (payload.old as Partial<Token>)?.id;
            if (deletedId) {
              setTokens((prev) => prev.filter((t) => t.id !== deletedId));
              let savedId: string | null = null;
              try {
                savedId = localStorage.getItem(getStorageKey(queueId));
              } catch {
                savedId = null;
              }
              if (savedId && savedId === deletedId) {
                clearSavedToken(queueId);
                setResetNotice(
                  "The queue was reset. Feel free to grab a new token."
                );
              }
            } else {
              void refetchTokensAndVerify(queueId);
            }
          }
        }
      )
      .subscribe();

    return () => {
      isCancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [queueId, hasValidId, clearSavedToken, refetchTokensAndVerify]);

  const myToken = useMemo(() => {
    if (!myTokenId) return null;
    return tokens.find((t) => t.id === myTokenId) ?? null;
  }, [tokens, myTokenId]);

  const totalWaiting = useMemo(
    () => tokens.filter((t) => t.status === "waiting").length,
    [tokens]
  );

  const peopleAhead = useMemo(() => {
    if (!myToken) return 0;
    const count = tokens.filter(
      (t) =>
        t.status === "waiting" && t.token_number < myToken.token_number
    ).length;
    return Math.max(0, count);
  }, [tokens, myToken]);

  const estWaitMins = queue ? peopleAhead * queue.avg_service_mins : 0;

  const isCompleted = myToken?.status === "completed";
  const isSkipped = myToken?.status === "skipped";
  const isMyTurn = Boolean(
    myToken &&
      queue &&
      !isCompleted &&
      !isSkipped &&
      (myToken.status === "serving" ||
        (queue.current_token > 0 &&
          queue.current_token === myToken.token_number))
  );

  // Play Web Audio chime strictly once when it becomes the visitor's turn
  useEffect(() => {
    if (
      isMyTurn &&
      myToken &&
      soundEnabled &&
      chimedTokenIdRef.current !== myToken.id
    ) {
      chimedTokenIdRef.current = myToken.id;
      playTurnChime(audioCtxRef.current);
    }
  }, [isMyTurn, myToken, soundEnabled]);

  function handleToggleSound() {
    if (soundEnabled) {
      setSoundEnabled(false);
      return;
    }

    const ctx = createOrResumeAudioContext(audioCtxRef.current);
    audioCtxRef.current = ctx;
    setSoundEnabled(true);
    playUnlockPing(ctx);
  }

  async function handleJoinQueue(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!queue || joining) return;

    setJoinError(null);
    setResetNotice(null);

    if (queue.status !== "open") {
      setJoinError(
        "This queue is currently paused or closed. Please wait until it reopens."
      );
      return;
    }

    const trimmedName = visitorName.trim();
    if (!trimmedName) {
      setJoinError("Please enter your name to get a token.");
      return;
    }

    setJoining(true);
    try {
      const { data: latestRow, error: maxError } = await supabase
        .from("tokens")
        .select("token_number")
        .eq("queue_id", queue.id)
        .order("token_number", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (maxError) {
        throw new Error(maxError.message);
      }

      const maxNumber =
        latestRow && typeof latestRow.token_number === "number"
          ? latestRow.token_number
          : 0;
      const nextNumber = maxNumber + 1;

      const { data: inserted, error: insertError } = await supabase
        .from("tokens")
        .insert({
          queue_id: queue.id,
          token_number: nextNumber,
          visitor_name: trimmedName,
          status: "waiting",
        })
        .select("*")
        .single();

      if (insertError) {
        throw new Error(insertError.message);
      }

      const newToken = inserted as Token;

      try {
        localStorage.setItem(getStorageKey(queue.id), newToken.id);
      } catch {
        // Ignore storage restriction errors
      }

      chimedTokenIdRef.current = null;
      setTokens((prev) =>
        prev.some((t) => t.id === newToken.id)
          ? prev
          : [...prev, newToken].sort((a, b) => a.token_number - b.token_number)
      );
      setMyTokenId(newToken.id);
      setVisitorName("");
    } catch (err) {
      setJoinError(
        err instanceof Error
          ? err.message
          : "Could not issue your token. Please try again."
      );
    } finally {
      setJoining(false);
    }
  }

  function handleGetNewToken() {
    if (!queue) return;
    clearSavedToken(queue.id);
    setJoinError(null);
    setResetNotice(null);
  }

  if (!hasValidId) {
    return <QueueNotFound />;
  }

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
        <p className="mt-3 text-sm font-medium text-slate-600">
          Loading live queue...
        </p>
      </div>
    );
  }

  if (notFound || !queue) {
    return <QueueNotFound />;
  }

  if (loadError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-sm rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
          <AlertCircle className="mx-auto mb-3 h-10 w-10 text-rose-500" />
          <h1 className="text-lg font-bold text-slate-900">
            Unable to load queue
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">{loadError}</p>
          <Link
            href="/"
            className="mt-5 inline-flex items-center justify-center rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Back to Home
          </Link>
        </div>
      </div>
    );
  }

  const isQueueUnavailable = queue.status !== "open";

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 px-4 py-6 sm:py-10">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
        {/* Top Brand + Queue Header */}
        <header className="mb-6 flex flex-col items-center text-center">
          <Link href="/" className="mb-4 transition-opacity hover:opacity-90">
            <BrandLogo size="sm" />
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {queue.name}
          </h1>
          <div className="mt-2.5">
            <StatusBadge status={queue.status} />
          </div>
        </header>

        {/* STATE A: No active token yet */}
        {!myToken ? (
          <div className="space-y-4">
            {resetNotice && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-800"
              >
                <RefreshCw className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{resetNotice}</span>
              </div>
            )}

            {/* Quick Live Snapshot */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Now Serving
                </p>
                <p className="mt-1.5 text-3xl font-extrabold tabular-nums text-indigo-600">
                  {formatToken(queue.current_token)}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  People Waiting
                </p>
                <p className="mt-1.5 flex items-center justify-center gap-1.5 text-3xl font-extrabold tabular-nums text-slate-900">
                  <Users className="h-5 w-5 text-slate-400" />
                  {totalWaiting}
                </p>
              </div>
            </div>

            {/* Join Form Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7">
              <div className="mb-5 text-center">
                <h2 className="text-lg font-bold text-slate-900">
                  Get your digital token
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Track your turn live from your phone — no app required.
                </p>
              </div>

              {isQueueUnavailable && (
                <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-800">
                  <PauseCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {queue.status === "paused"
                      ? "This queue is currently paused. New tokens will open shortly."
                      : "This queue is currently closed."}
                  </span>
                </div>
              )}

              <form onSubmit={handleJoinQueue} noValidate className="space-y-4">
                <div>
                  <label
                    htmlFor="visitor-name"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Your Name
                  </label>
                  <input
                    id="visitor-name"
                    type="text"
                    required
                    maxLength={60}
                    autoComplete="name"
                    placeholder="Enter your name"
                    value={visitorName}
                    onChange={(e) => {
                      setVisitorName(e.target.value);
                      if (joinError) setJoinError(null);
                    }}
                    disabled={joining || isQueueUnavailable}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-3.5 text-base text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                  />
                </div>

                {joinError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{joinError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={joining || isQueueUnavailable}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-4 text-base font-semibold text-white shadow-sm shadow-indigo-600/20 transition hover:bg-indigo-700 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {joining ? (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin" />
                      Issuing Token...
                    </>
                  ) : (
                    <>
                      <Ticket className="h-5 w-5" />
                      Get My Token
                    </>
                  )}
                </button>
              </form>

              <p className="mt-4 text-center text-xs text-slate-500">
                Est. wait for next token: ~
                {(totalWaiting + 1) * queue.avg_service_mins} mins
              </p>
            </div>
          </div>
        ) : (
          /* STATE B: Live Token Card */
          <div className="space-y-4">
            {/* Dynamic Status Banners */}
            {isMyTurn && (
              <div
                role="alert"
                className="animate-turn-glow flex items-center justify-center gap-3 rounded-2xl bg-emerald-600 px-5 py-4 text-center text-white shadow-md"
              >
                <BellRing className="h-6 w-6 shrink-0 animate-bounce" />
                <div className="text-left">
                  <p className="text-lg font-extrabold leading-tight">
                    It&apos;s Your Turn!
                  </p>
                  <p className="text-xs font-medium text-emerald-100">
                    Please proceed to the counter now.
                  </p>
                </div>
              </div>
            )}

            {isCompleted && (
              <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-white px-6 py-7 text-center shadow-sm">
                <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                  <CheckCircle2 className="h-7 w-7" />
                </div>
                <h2 className="text-xl font-bold text-slate-900">
                  Thank You — Visit Complete
                </h2>
                <p className="mt-1.5 text-sm text-slate-500">
                  Token{" "}
                  <span className="font-semibold text-slate-700">
                    {formatToken(myToken.token_number)}
                  </span>{" "}
                  for {myToken.visitor_name} has been served.
                </p>
                <button
                  type="button"
                  onClick={handleGetNewToken}
                  className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
                >
                  <Ticket className="h-4 w-4" />
                  Get a New Token
                </button>
              </div>
            )}

            {isSkipped && (
              <div className="flex flex-col items-center rounded-2xl border border-amber-200 bg-amber-50 px-6 py-7 text-center shadow-sm">
                <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                  <AlertTriangle className="h-7 w-7" />
                </div>
                <h2 className="text-xl font-bold text-amber-900">
                  Token Skipped
                </h2>
                <p className="mt-1.5 text-sm text-amber-800">
                  Token{" "}
                  <span className="font-semibold">
                    {formatToken(myToken.token_number)}
                  </span>{" "}
                  was skipped. You can rejoin the queue below whenever you&apos;re
                  ready.
                </p>
                <button
                  type="button"
                  onClick={handleGetNewToken}
                  className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-700"
                >
                  <RefreshCw className="h-4 w-4" />
                  Join Queue Again
                </button>
              </div>
            )}

            {/* Main Live Token Display Card (for waiting / serving) */}
            {!isCompleted && !isSkipped && (
              <>
                <div
                  className={`rounded-2xl border p-7 text-center shadow-sm transition-colors ${
                    isMyTurn
                      ? "border-emerald-300 bg-emerald-50/70"
                      : "border-slate-200 bg-white"
                  }`}
                >
                  <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">
                    Your Token Number
                  </p>
                  <div
                    className={`mt-2 text-7xl font-extrabold tracking-tight tabular-nums sm:text-8xl ${
                      isMyTurn ? "text-emerald-600" : "text-indigo-600"
                    }`}
                  >
                    {formatToken(myToken.token_number)}
                  </div>
                  <p className="mt-3 text-lg font-semibold text-slate-900">
                    {myToken.visitor_name}
                  </p>

                  {/* Estimated Wait Time Badge */}
                  {!isMyTurn && (
                    <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3.5 py-1.5 text-sm font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-600/15">
                      <Clock className="h-4 w-4" />
                      {peopleAhead === 0
                        ? "You're up next!"
                        : `Est. wait: ~${estWaitMins} ${estWaitMins === 1 ? "min" : "mins"}`}
                    </div>
                  )}

                  {isMyTurn && (
                    <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3.5 py-1.5 text-sm font-semibold text-emerald-800">
                      Now being served
                    </div>
                  )}
                </div>

                {/* 2-Column Metric Grid */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-sm">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Now Serving
                    </p>
                    <p className="mt-2 text-3xl font-extrabold tabular-nums text-slate-900">
                      {formatToken(queue.current_token)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-sm">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      People Ahead
                    </p>
                    <p className="mt-2 text-3xl font-extrabold tabular-nums text-slate-900">
                      {isMyTurn ? 0 : peopleAhead}
                    </p>
                  </div>
                </div>

                {/* Sound Alerts Toggle */}
                <button
                  type="button"
                  onClick={handleToggleSound}
                  className={`flex w-full items-center justify-center gap-2.5 rounded-2xl border px-4 py-3.5 text-sm font-semibold shadow-sm transition ${
                    soundEnabled
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {soundEnabled ? (
                    <>
                      <Volume2 className="h-5 w-5 text-emerald-600" />
                      Sound Alerts: On
                    </>
                  ) : (
                    <>
                      <VolumeX className="h-5 w-5 text-slate-400" />
                      Sound Alerts: Off — Tap to Enable
                    </>
                  )}
                </button>

                {queue.status === "paused" && !isMyTurn && (
                  <div className="flex items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
                    <PauseCircle className="h-4 w-4 shrink-0" />
                    Queue is temporarily paused. Your spot is saved.
                  </div>
                )}

                <p className="pt-1 text-center text-xs text-slate-400">
                  This page updates automatically in real time. Keep this tab
                  open.
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

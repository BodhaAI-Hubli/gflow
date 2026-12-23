"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  Lock,
  Megaphone,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  UserCheck,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import {
  isValidUuid,
  supabase,
  type Queue,
  type Token,
} from "@/lib/supabase";
import { BrandLogo } from "@/components/BrandLogo";
import { StatusBadge } from "@/components/StatusBadge";
import { QueueNotFound } from "@/components/QueueNotFound";

type ConnectionState = "connecting" | "live" | "disconnected";
type ActionKey = "next" | "skip-current" | "toggle-status" | "reset" | null;

const emptySubscribe = () => () => {};

function formatToken(num: number): string {
  return `#${num}`;
}

export default function AdminDashboardClient() {
  const params = useParams<{ id: string }>();
  const queueId = typeof params?.id === "string" ? params.id : "";
  const hasValidId = Boolean(queueId && isValidUuid(queueId));

  const [queue, setQueue] = useState<Queue | null>(null);
  const [tokens, setTokens] = useState<Token[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const hasMounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const origin = useSyncExternalStore(
    emptySubscribe,
    () => window.location.origin,
    () => ""
  );
  const storageUnlocked = useSyncExternalStore(
    emptySubscribe,
    () => {
      if (!queueId) return false;
      try {
        return sessionStorage.getItem(`gflow_admin_${queueId}`) === "true";
      } catch {
        return false;
      }
    },
    () => false
  );
  const [pinUnlocked, setPinUnlocked] = useState(false);
  const isUnlocked = storageUnlocked || pinUnlocked;

  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);

  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [connectionState, setConnectionState] =
    useState<ConnectionState>("connecting");
  const [activeAction, setActiveAction] = useState<ActionKey>(null);
  const [skippingTokenId, setSkippingTokenId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const fetchTokens = useCallback(async (id: string) => {
    const { data, error } = await supabase
      .from("tokens")
      .select("*")
      .eq("queue_id", id)
      .order("token_number", { ascending: true });

    if (error) {
      setActionError(error.message || "Failed to refresh token list.");
      return;
    }
    setTokens((data as Token[]) ?? []);
  }, []);

  // Initial load + realtime subscription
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

        if (tokensRes.error) {
          setActionError(tokensRes.error.message || "Failed to load tokens.");
        } else {
          setTokens((tokensRes.data as Token[]) ?? []);
        }
      } catch (err) {
        if (!isCancelled) {
          setLoadError(
            err instanceof Error ? err.message : "Failed to load dashboard."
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
      .channel(`gflow-admin-${queueId}`)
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
            } else {
              void fetchTokens(queueId);
            }
          }
        }
      )
      .subscribe((status) => {
        if (isCancelled) return;
        if (status === "SUBSCRIBED") {
          setConnectionState("live");
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setConnectionState("disconnected");
        } else {
          setConnectionState("connecting");
        }
      });

    return () => {
      isCancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [queueId, hasValidId, fetchTokens]);

  const waitingTokens = useMemo(
    () =>
      tokens
        .filter((t) => t.status === "waiting")
        .sort((a, b) => a.token_number - b.token_number),
    [tokens]
  );

  const servingToken = useMemo(() => {
    const active = tokens.find((t) => t.status === "serving");
    if (active) return active;
    if (queue && queue.current_token > 0) {
      return (
        tokens.find((t) => t.token_number === queue.current_token && t.status !== "completed" && t.status !== "skipped") ??
        null
      );
    }
    return null;
  }, [tokens, queue]);

  const completedCount = useMemo(
    () => tokens.filter((t) => t.status === "completed").length,
    [tokens]
  );

  const displayedCurrentNumber = servingToken
    ? servingToken.token_number
    : queue?.current_token && queue.current_token > 0
      ? queue.current_token
      : 0;

  const joinUrl = origin ? `${origin}/q/${queueId}` : "";

  function handleUnlockSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPinError(null);

    if (!queue) return;
    if (!/^\d{4}$/.test(pinInput)) {
      setPinError("Enter a valid 4-digit PIN.");
      return;
    }

    if (pinInput !== queue.admin_pin) {
      setPinError("Incorrect PIN. Please try again.");
      setPinInput("");
      return;
    }

    try {
      sessionStorage.setItem(`gflow_admin_${queueId}`, "true");
    } catch {
      // Ignore storage failures
    }
    setPinUnlocked(true);
    setPinInput("");
  }

  async function handleCallNext() {
    if (!queue || activeAction) return;
    setActionError(null);
    setActiveAction("next");

    try {
      const currentServingIds = tokens
        .filter((t) => t.status === "serving")
        .map((t) => t.id);

      const nextWaiting = waitingTokens[0] ?? null;

      if (currentServingIds.length > 0) {
        const { error: completeErr } = await supabase
          .from("tokens")
          .update({ status: "completed" })
          .in("id", currentServingIds);

        if (completeErr) {
          throw new Error(completeErr.message);
        }
      }

      if (nextWaiting) {
        const { error: serveErr } = await supabase
          .from("tokens")
          .update({ status: "serving" })
          .eq("id", nextWaiting.id);

        if (serveErr) {
          throw new Error(serveErr.message);
        }

        const { error: queueErr } = await supabase
          .from("queues")
          .update({ current_token: nextWaiting.token_number })
          .eq("id", queue.id);

        if (queueErr) {
          throw new Error(queueErr.message);
        }

        setQueue((prev) =>
          prev ? { ...prev, current_token: nextWaiting.token_number } : prev
        );
        setTokens((prev) =>
          prev.map((t) => {
            if (currentServingIds.includes(t.id)) {
              return { ...t, status: "completed" };
            }
            if (t.id === nextWaiting.id) {
              return { ...t, status: "serving" };
            }
            return t;
          })
        );
      } else {
        // No waiting visitors left; finalize currently serving token and clear counter
        const { error: queueErr } = await supabase
          .from("queues")
          .update({ current_token: 0 })
          .eq("id", queue.id);

        if (queueErr) {
          throw new Error(queueErr.message);
        }

        setQueue((prev) => (prev ? { ...prev, current_token: 0 } : prev));
        setTokens((prev) =>
          prev.map((t) =>
            currentServingIds.includes(t.id) ? { ...t, status: "completed" } : t
          )
        );
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to call next token."
      );
      await fetchTokens(queue.id);
    } finally {
      setActiveAction(null);
    }
  }

  async function handleSkipCurrent() {
    if (!queue || activeAction || !servingToken) return;
    setActionError(null);
    setActiveAction("skip-current");

    try {
      const { error: skipErr } = await supabase
        .from("tokens")
        .update({ status: "skipped" })
        .eq("id", servingToken.id);

      if (skipErr) {
        throw new Error(skipErr.message);
      }

      const { error: queueErr } = await supabase
        .from("queues")
        .update({ current_token: 0 })
        .eq("id", queue.id);

      if (queueErr) {
        throw new Error(queueErr.message);
      }

      setQueue((prev) => (prev ? { ...prev, current_token: 0 } : prev));
      setTokens((prev) =>
        prev.map((t) =>
          t.id === servingToken.id ? { ...t, status: "skipped" } : t
        )
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to skip current token."
      );
      await fetchTokens(queue.id);
    } finally {
      setActiveAction(null);
    }
  }

  async function handleSkipWaitingToken(token: Token) {
    if (!queue || skippingTokenId) return;
    setActionError(null);
    setSkippingTokenId(token.id);

    try {
      const { error } = await supabase
        .from("tokens")
        .update({ status: "skipped" })
        .eq("id", token.id);

      if (error) {
        throw new Error(error.message);
      }

      setTokens((prev) =>
        prev.map((t) => (t.id === token.id ? { ...t, status: "skipped" } : t))
      );
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : `Failed to skip token ${formatToken(token.token_number)}.`
      );
    } finally {
      setSkippingTokenId(null);
    }
  }

  async function handleToggleStatus() {
    if (!queue || activeAction) return;
    setActionError(null);
    setActiveAction("toggle-status");

    const nextStatus = queue.status === "open" ? "paused" : "open";

    try {
      const { error } = await supabase
        .from("queues")
        .update({ status: nextStatus })
        .eq("id", queue.id);

      if (error) {
        throw new Error(error.message);
      }

      setQueue((prev) => (prev ? { ...prev, status: nextStatus } : prev));
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to update queue status."
      );
    } finally {
      setActiveAction(null);
    }
  }

  async function handleResetQueue() {
    if (!queue || activeAction) return;
    const confirmed = window.confirm(
      "Reset this queue? All tokens and history for this queue will be permanently deleted, and the counter will return to #0."
    );
    if (!confirmed) return;

    setActionError(null);
    setActiveAction("reset");

    try {
      const { error: deleteErr } = await supabase
        .from("tokens")
        .delete()
        .eq("queue_id", queue.id);

      if (deleteErr) {
        throw new Error(deleteErr.message);
      }

      const { error: queueErr } = await supabase
        .from("queues")
        .update({ current_token: 0 })
        .eq("id", queue.id);

      if (queueErr) {
        throw new Error(queueErr.message);
      }

      setTokens([]);
      setQueue((prev) => (prev ? { ...prev, current_token: 0 } : prev));
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to reset queue."
      );
      await fetchTokens(queue.id);
    } finally {
      setActiveAction(null);
    }
  }

  async function handleCopyLink() {
    if (!joinUrl) return;
    try {
      await navigator.clipboard.writeText(joinUrl);
    } catch {
      const input = document.createElement("input");
      input.value = joinUrl;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
    }
    setCopied(true);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopied(false);
    }, 2000);
  }

  if (!hasValidId) {
    return <QueueNotFound />;
  }

  if (loading || !hasMounted) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
        <p className="mt-3 text-sm font-medium text-slate-600">
          Loading counter dashboard...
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
        <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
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

  // 4-Digit Admin PIN Gate
  if (!isUnlocked) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-12">
        <div className="mb-8">
          <Link href="/" className="hover:opacity-90 transition-opacity">
            <BrandLogo size="md" />
          </Link>
        </div>

        <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="text-center text-xl font-bold tracking-tight text-slate-900">
            Admin PIN required
          </h1>
          <p className="mt-1.5 text-center text-sm text-slate-500">
            Enter the 4-digit PIN for{" "}
            <span className="font-semibold text-slate-700">{queue.name}</span>.
          </p>

          <form onSubmit={handleUnlockSubmit} noValidate className="mt-6 space-y-4">
            <input
              type="password"
              inputMode="numeric"
              pattern="\d{4}"
              maxLength={4}
              autoFocus
              aria-label="4-digit admin PIN"
              placeholder="••••"
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value.replace(/\D/g, "").slice(0, 4));
                if (pinError) setPinError(null);
              }}
              className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-3.5 text-center font-mono text-2xl tracking-[0.55em] text-slate-900 placeholder:tracking-[0.45em] placeholder:text-slate-300 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />

            {pinError && (
              <div
                role="alert"
                className="flex items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm font-medium text-rose-700"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{pinError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={pinInput.length !== 4}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Unlock Dashboard
            </button>
          </form>

          <div className="mt-6 border-t border-slate-100 pt-4 text-center">
            <Link
              href={`/q/${queue.id}`}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
            >
              Looking to join this queue? Open Visitor View
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="shrink-0 transition-opacity hover:opacity-90"
              aria-label="GFlow home"
            >
              <BrandLogo size="sm" />
            </Link>
            <span className="h-5 w-px bg-slate-200" aria-hidden="true" />
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold text-slate-900 sm:text-lg">
                {queue.name}
              </h1>
              <p className="hidden text-xs text-slate-500 sm:block">
                Admin Counter Dashboard
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Connection Badge */}
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${
                connectionState === "live"
                  ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20"
                  : connectionState === "connecting"
                    ? "bg-slate-100 text-slate-600 ring-slate-500/20"
                    : "bg-rose-50 text-rose-700 ring-rose-600/20"
              }`}
            >
              {connectionState === "disconnected" ? (
                <WifiOff className="h-3.5 w-3.5" />
              ) : (
                <Wifi className="h-3.5 w-3.5" />
              )}
              {connectionState === "live"
                ? "Live"
                : connectionState === "connecting"
                  ? "Connecting"
                  : "Reconnecting"}
            </span>

            <StatusBadge status={queue.status} />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {actionError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {actionError}
            </span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-xs font-semibold underline hover:text-rose-800"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Top 2-Column Workspace */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column — Control Panel */}
          <section className="flex flex-col rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7 sm:p-7">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
                Currently Serving
              </h2>
              <span className="text-xs font-medium text-slate-400">
                {waitingTokens.length} waiting next
              </span>
            </div>

            <div className="mt-4 flex flex-col items-center justify-center rounded-2xl border border-slate-100 bg-slate-50 px-4 py-8 text-center sm:py-10">
              <div
                className={`text-6xl font-extrabold tracking-tight tabular-nums sm:text-7xl ${
                  displayedCurrentNumber > 0
                    ? "text-emerald-600"
                    : "text-slate-300"
                }`}
              >
                {formatToken(displayedCurrentNumber)}
              </div>
              <p className="mt-3 flex items-center gap-2 text-base font-semibold text-slate-800">
                {servingToken ? (
                  <>
                    <UserCheck className="h-4 w-4 text-emerald-600" />
                    {servingToken.visitor_name}
                  </>
                ) : (
                  <span className="text-slate-400 font-medium">None</span>
                )}
              </p>
            </div>

            {/* Action Buttons */}
            <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => void handleCallNext()}
                disabled={
                  activeAction !== null ||
                  (waitingTokens.length === 0 && !servingToken)
                }
                className="sm:col-span-2 flex items-center justify-center gap-2.5 rounded-xl bg-indigo-600 px-5 py-4 text-base font-semibold text-white shadow-sm shadow-indigo-600/20 transition hover:bg-indigo-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {activeAction === "next" ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Megaphone className="h-5 w-5" />
                )}
                {waitingTokens.length > 0
                  ? `Call Next Token (${formatToken(waitingTokens[0].token_number)})`
                  : servingToken
                    ? "Complete Current Token"
                    : "Call Next Token"}
              </button>

              <button
                type="button"
                onClick={() => void handleSkipCurrent()}
                disabled={activeAction !== null || !servingToken}
                className="flex items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {activeAction === "skip-current" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <SkipForward className="h-4 w-4" />
                )}
                Skip Current
              </button>

              <button
                type="button"
                onClick={() => void handleToggleStatus()}
                disabled={activeAction !== null}
                className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  queue.status === "open"
                    ? "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                }`}
              >
                {activeAction === "toggle-status" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : queue.status === "open" ? (
                  <Pause className="h-4 w-4" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                {queue.status === "open" ? "Pause Queue" : "Resume Queue"}
              </button>

              <button
                type="button"
                onClick={() => void handleResetQueue()}
                disabled={activeAction !== null}
                className="sm:col-span-2 flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-rose-600 transition hover:border-rose-200 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {activeAction === "reset" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RotateCcw className="h-4 w-4" />
                )}
                Reset Queue
              </button>
            </div>
          </section>

          {/* Right Column — QR Code & Stats */}
          <aside className="flex flex-col gap-6 lg:col-span-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="text-center">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
                  Visitor Join QR Code
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Display at your counter for visitors to scan and join live.
                </p>
              </div>

              <div className="my-5 flex justify-center">
                <div className="inline-flex items-center justify-center rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                  {joinUrl ? (
                    <QRCodeSVG
                      value={joinUrl}
                      size={192}
                      level="M"
                      includeMargin={false}
                      fgColor="#0f172a"
                      bgColor="#ffffff"
                    />
                  ) : (
                    <div className="h-[192px] w-[192px] animate-pulse rounded-xl bg-slate-100" />
                  )}
                </div>
              </div>

              {joinUrl && (
                <p className="mb-4 truncate rounded-lg bg-slate-50 px-3 py-2 text-center font-mono text-xs text-slate-500">
                  {joinUrl}
                </p>
              )}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  disabled={!joinUrl}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition ${
                    copied
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  } disabled:opacity-50`}
                >
                  {copied ? (
                    <>
                      <Check className="h-4 w-4" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      Copy Join Link
                    </>
                  )}
                </button>

                <Link
                  href={`/q/${queue.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 rounded-xl bg-indigo-50 px-3.5 py-2.5 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100"
                >
                  Open Visitor View
                  <ExternalLink className="h-4 w-4" />
                </Link>
              </div>
            </div>

            {/* Quick Stats Cards */}
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <Users className="h-3.5 w-3.5 text-indigo-600" />
                  Waiting
                </div>
                <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">
                  {waitingTokens.length}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  Completed
                </div>
                <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">
                  {completedCount}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <Clock className="h-3.5 w-3.5 text-amber-600" />
                  Avg. Wait
                </div>
                <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">
                  {queue.avg_service_mins}
                  <span className="ml-0.5 text-xs font-medium text-slate-500">
                    m
                  </span>
                </p>
              </div>
            </div>
          </aside>
        </div>

        {/* Bottom Section — Live Waiting Queue */}
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Live Waiting Queue
              </h2>
              <p className="text-xs text-slate-500">
                Ordered by token number ascending. Updates automatically in real time.
              </p>
            </div>
            <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold tabular-nums text-indigo-700">
              {waitingTokens.length}{" "}
              {waitingTokens.length === 1 ? "person" : "people"}
            </span>
          </div>

          {waitingTokens.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                <Users className="h-6 w-6" />
              </div>
              <p className="text-sm font-semibold text-slate-700">
                No visitors waiting right now
              </p>
              <p className="mt-1 max-w-xs text-xs text-slate-500">
                New tokens will appear here instantly as visitors scan the QR code or open the join link.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {waitingTokens.map((token, index) => {
                const estWaitMins = (index + 1) * queue.avg_service_mins;
                const isSkipping = skippingTokenId === token.id;

                return (
                  <li
                    key={token.id}
                    className="flex items-center justify-between gap-4 px-6 py-4 transition hover:bg-slate-50/70"
                  >
                    <div className="flex min-w-0 items-center gap-4">
                      <span className="flex h-11 w-14 shrink-0 items-center justify-center rounded-xl bg-indigo-50 font-bold tabular-nums text-indigo-700 ring-1 ring-inset ring-indigo-600/15">
                        {formatToken(token.token_number)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {token.visitor_name}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          Est. wait: ~{estWaitMins}{" "}
                          {estWaitMins === 1 ? "min" : "mins"}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleSkipWaitingToken(token)}
                      disabled={isSkipping}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isSkipping ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <SkipForward className="h-3.5 w-3.5" />
                      )}
                      Skip
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}

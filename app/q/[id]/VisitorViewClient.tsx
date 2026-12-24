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
import {
  AlertCircle,
  AlertTriangle,
  BellRing,
  Building2,
  CheckCircle2,
  Clock,
  DoorOpen,
  IdCard,
  Loader2,
  PauseCircle,
  Phone,
  RefreshCw,
  Ticket,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  PUBLIC_QUEUE_COLUMNS,
  VISIT_PURPOSES,
  getQueueDisplayName,
  isValidUuid,
  stripPrivateQueueFields,
  supabase,
  type Queue,
  type Token,
} from "@/lib/supabase";
import { getTodayIST } from "@/lib/date";
import {
  createOrResumeAudioContext,
  playTurnChime,
  playUnlockPing,
} from "@/lib/audio";
import { BrandLogo } from "@/components/BrandLogo";
import { StatusBadge } from "@/components/StatusBadge";
import { QueueNotFound } from "@/components/QueueNotFound";

const VISITOR_PROFILE_KEY = "gflow_visitor_profile";
const MAX_INSERT_RETRIES = 3;

interface VisitorProfile {
  name?: string;
  usn?: string;
  phone?: string;
}

function formatToken(num: number): string {
  return `#${num}`;
}

function getTokenStorageKey(queueId: string, dateStr: string): string {
  return `gflow_token_${queueId}_${dateStr}`;
}

function loadVisitorProfile(): VisitorProfile | null {
  try {
    const raw = localStorage.getItem(VISITOR_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      return {
        name: typeof obj.name === "string" ? obj.name : "",
        usn: typeof obj.usn === "string" ? obj.usn : "",
        phone: typeof obj.phone === "string" ? obj.phone : "",
      };
    }
  } catch {
    // Ignore storage/parse errors
  }
  return null;
}

function saveVisitorProfile(profile: VisitorProfile): void {
  try {
    localStorage.setItem(VISITOR_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage errors
  }
}

const emptySubscribe = () => () => {};

export default function VisitorViewClient() {
  const params = useParams<{ id: string }>();
  const rawParam = typeof params?.id === "string" ? params.id.trim() : "";
  const today = useSyncExternalStore(emptySubscribe, getTodayIST, () => "");

  const [queue, setQueue] = useState<Queue | null>(null);
  const [tokens, setTokens] = useState<Token[]>([]);
  const [myTokenId, setMyTokenId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Booking form fields
  const [visitorName, setVisitorName] = useState("");
  const [usnOrId, setUsnOrId] = useState("");
  const [phone, setPhone] = useState("");
  const [purpose, setPurpose] = useState<string>(VISIT_PURPOSES[0]);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  // Sound alerts state
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [soundUnavailableNote, setSoundUnavailableNote] = useState<
    string | null
  >(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chimedTokenIdRef = useRef<string | null>(null);

  const clearSavedToken = useCallback(
    (qId: string) => {
      try {
        localStorage.removeItem(getTokenStorageKey(qId, today));
      } catch {
        // Ignore storage errors
      }
      setMyTokenId(null);
      chimedTokenIdRef.current = null;
    },
    [today]
  );

  useEffect(() => {
    return () => {
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        void audioCtxRef.current.close();
      }
    };
  }, []);

  const refetchTodayTokensAndVerify = useCallback(
    async (qId: string) => {
      if (!qId || !today) return;
      const { data, error } = await supabase
        .from("tokens")
        .select("*")
        .eq("queue_id", qId)
        .eq("queue_date", today)
        .order("token_number", { ascending: true });

      if (error) return;
      const list = (data as Token[]) ?? [];
      setTokens(list);

      let savedId: string | null = null;
      try {
        savedId = localStorage.getItem(getTokenStorageKey(qId, today));
      } catch {
        savedId = null;
      }

      if (savedId && !list.some((t) => t.id === savedId)) {
        clearSavedToken(qId);
        setResetNotice("Today's queue was cleared. You can book a new token.");
      }
    },
    [today, clearSavedToken]
  );

  // 1) Resolve queue by UUID or permanent slug & load today's tokens
  useEffect(() => {
    if (!rawParam || !today) {
      return;
    }

    let isCancelled = false;

    async function loadInitial() {
      setLoading(true);
      setNotFound(false);
      setLoadError(null);

      try {
        const lookupColumn = isValidUuid(rawParam) ? "id" : "slug";
        const { data: queueRow, error: queueError } = await supabase
          .from("queues")
          .select(PUBLIC_QUEUE_COLUMNS)
          .eq(lookupColumn, rawParam)
          .maybeSingle();

        if (isCancelled) return;

        if (queueError) {
          if (queueError.code === "22P02") {
            setNotFound(true);
          } else {
            setLoadError(queueError.message || "Failed to load queue.");
          }
          setLoading(false);
          return;
        }

        if (!queueRow) {
          setNotFound(true);
          setLoading(false);
          return;
        }

        const loadedQueue = stripPrivateQueueFields(
          queueRow as unknown as Record<string, unknown>
        );
        setQueue(loadedQueue);

        const { data: tokenRows, error: tokensError } = await supabase
          .from("tokens")
          .select("*")
          .eq("queue_id", loadedQueue.id)
          .eq("queue_date", today)
          .order("token_number", { ascending: true });

        if (isCancelled) return;

        const loadedTokens =
          !tokensError && tokenRows ? (tokenRows as Token[]) : [];
        setTokens(loadedTokens);

        // Pre-fill saved visitor profile for returning students
        const savedProfile = loadVisitorProfile();
        if (savedProfile) {
          if (savedProfile.name) setVisitorName((prev) => prev || savedProfile.name || "");
          if (savedProfile.usn) setUsnOrId((prev) => prev || (savedProfile.usn || "").toUpperCase());
          if (savedProfile.phone) setPhone((prev) => prev || savedProfile.phone || "");
        }

        // Check localStorage for today's active token and verify it still exists
        let savedTokenId: string | null = null;
        try {
          savedTokenId = localStorage.getItem(
            getTokenStorageKey(loadedQueue.id, today)
          );
        } catch {
          savedTokenId = null;
        }

        if (savedTokenId) {
          const existsInList = loadedTokens.some((t) => t.id === savedTokenId);
          if (existsInList) {
            setMyTokenId(savedTokenId);
          } else {
            const { data: verified } = await supabase
              .from("tokens")
              .select("*")
              .eq("id", savedTokenId)
              .eq("queue_id", loadedQueue.id)
              .eq("queue_date", today)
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
              clearSavedToken(loadedQueue.id);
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

    return () => {
      isCancelled = true;
    };
  }, [rawParam, today, clearSavedToken]);

  // 2) Subscribe to Supabase Realtime using the resolved queue UUID
  const resolvedQueueId = queue?.id ?? "";
  useEffect(() => {
    if (!resolvedQueueId || !today) return;

    const channel = supabase
      .channel(`gflow-visitor-${resolvedQueueId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "queues",
          filter: `id=eq.${resolvedQueueId}`,
        },
        (payload) => {
          if (payload.eventType === "DELETE") {
            setNotFound(true);
            setQueue(null);
            return;
          }
          if (payload.new) {
            setQueue(
              stripPrivateQueueFields(payload.new as Record<string, unknown>)
            );
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "tokens",
          filter: `queue_id=eq.${resolvedQueueId}`,
        },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const incoming = payload.new as Token;
            if (incoming.queue_date !== today) return;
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
            if (updated.queue_date !== today) return;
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
                savedId = localStorage.getItem(
                  getTokenStorageKey(resolvedQueueId, today)
                );
              } catch {
                savedId = null;
              }
              if (savedId && savedId === deletedId) {
                clearSavedToken(resolvedQueueId);
                setResetNotice(
                  "Today's queue was cleared. You can book a new token."
                );
              }
            } else {
              void refetchTodayTokensAndVerify(resolvedQueueId);
            }
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [resolvedQueueId, today, clearSavedToken, refetchTodayTokensAndVerify]);

  const myToken = useMemo(() => {
    if (!myTokenId) return null;
    return tokens.find((t) => t.id === myTokenId) ?? null;
  }, [tokens, myTokenId]);

  // Strictly derive today's Currently Serving # from today's tokens
  const todayServingToken = useMemo(
    () => tokens.find((t) => t.status === "serving") ?? null,
    [tokens]
  );
  const todayServingNumber = todayServingToken
    ? todayServingToken.token_number
    : 0;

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
    myToken && !isCompleted && !isSkipped && myToken.status === "serving"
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
    setSoundUnavailableNote(null);

    if (soundEnabled) {
      setSoundEnabled(false);
      return;
    }

    const ctx = createOrResumeAudioContext(audioCtxRef.current);
    if (!ctx) {
      setSoundUnavailableNote(
        "Audio alerts are not supported in this browser. Please keep this screen visible to watch for your turn."
      );
      return;
    }

    audioCtxRef.current = ctx;
    setSoundEnabled(true);
    playUnlockPing(ctx);

    if (ctx.state === "suspended") {
      setSoundUnavailableNote(
        "Sound may be muted by your device's silent mode. Keep this tab open for visual turn alerts."
      );
    }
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
    const normalizedUsn = usnOrId.trim().toUpperCase();
    const trimmedPhone = phone.trim();

    if (!trimmedName) {
      setJoinError("Please enter your full name.");
      return;
    }

    if (!normalizedUsn) {
      setJoinError("Please enter your USN / Student ID.");
      return;
    }

    setJoining(true);
    try {
      let issuedToken: Token | null = null;
      let lastErrorMessage = "Could not issue your token. Please try again.";

      // Retry up to 3 times on Postgres unique constraint collision (23505)
      for (let attempt = 1; attempt <= MAX_INSERT_RETRIES; attempt += 1) {
        const { data: latestRow, error: maxError } = await supabase
          .from("tokens")
          .select("token_number")
          .eq("queue_id", queue.id)
          .eq("queue_date", today)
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
            queue_date: today,
            token_number: nextNumber,
            visitor_name: trimmedName,
            usn_or_id: normalizedUsn,
            phone: trimmedPhone || null,
            purpose: purpose || "General",
            status: "waiting",
          })
          .select("*")
          .single();

        if (!insertError && inserted) {
          issuedToken = inserted as Token;
          break;
        }

        if (insertError?.code === "23505" && attempt < MAX_INSERT_RETRIES) {
          lastErrorMessage =
            "Another student booked at the exact same moment. Please tap Get My Token again.";
          continue;
        }

        throw new Error(insertError?.message || lastErrorMessage);
      }

      if (!issuedToken) {
        throw new Error(lastErrorMessage);
      }

      saveVisitorProfile({
        name: trimmedName,
        usn: normalizedUsn,
        phone: trimmedPhone,
      });

      try {
        localStorage.setItem(
          getTokenStorageKey(queue.id, today),
          issuedToken.id
        );
      } catch {
        // Ignore storage errors
      }

      chimedTokenIdRef.current = null;
      setTokens((prev) =>
        prev.some((t) => t.id === issuedToken.id)
          ? prev
          : [...prev, issuedToken].sort(
              (a, b) => a.token_number - b.token_number
            )
      );
      setMyTokenId(issuedToken.id);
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

  if (!rawParam) {
    return (
      <QueueNotFound
        title="Teacher queue not found"
        message="This QR link is invalid or the faculty queue could not be found."
      />
    );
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
    return (
      <QueueNotFound
        title="Teacher queue not found"
        message="This faculty queue doesn't exist or the permanent QR link may have changed."
      />
    );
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
            Back to Faculty Directory
          </Link>
        </div>
      </div>
    );
  }

  const displayTeacherName = getQueueDisplayName(queue);
  const showCounterSubtitle =
    Boolean(queue.teacher_name?.trim()) &&
    queue.name.trim() !== displayTeacherName.trim();
  const isQueueUnavailable = queue.status !== "open";

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 px-4 py-6 sm:py-10">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
        {/* Top Brand + Teacher Header */}
        <header className="mb-6 flex flex-col items-center text-center">
          <Link href="/" className="mb-4 transition-opacity hover:opacity-90">
            <BrandLogo size="sm" />
          </Link>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
            {displayTeacherName}
          </h1>
          {showCounterSubtitle && (
            <p className="mt-0.5 text-sm font-medium text-slate-500">
              {queue.name}
            </p>
          )}
          {(queue.department || queue.room_no) && (
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2 text-xs">
              {queue.department && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-medium text-slate-700 ring-1 ring-inset ring-slate-200">
                  <Building2 className="h-3.5 w-3.5 text-slate-400" />
                  {queue.department}
                </span>
              )}
              {queue.room_no && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-medium text-slate-700 ring-1 ring-inset ring-slate-200">
                  <DoorOpen className="h-3.5 w-3.5 text-slate-400" />
                  {queue.room_no}
                </span>
              )}
            </div>
          )}
          <div className="mt-3">
            <StatusBadge status={queue.status} />
          </div>
        </header>

        {/* STATE A: Booking Form */}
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

            {/* Today's Live Snapshot */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Now Serving
                </p>
                <p className="mt-1.5 text-3xl font-extrabold tabular-nums text-indigo-600">
                  {formatToken(todayServingNumber)}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Waiting Today
                </p>
                <p className="mt-1.5 flex items-center justify-center gap-1.5 text-3xl font-extrabold tabular-nums text-slate-900">
                  <Users className="h-5 w-5 text-slate-400" />
                  {totalWaiting}
                </p>
              </div>
            </div>

            {/* Booking Form Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7">
              <div className="mb-5 text-center">
                <h2 className="text-lg font-bold text-slate-900">
                  Book today&apos;s token
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Your details are saved on this phone for faster future scans.
                </p>
              </div>

              {isQueueUnavailable && (
                <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-800">
                  <PauseCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {queue.status === "paused"
                      ? "This queue is currently paused. New bookings will open shortly."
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
                    Full Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="visitor-name"
                    type="text"
                    required
                    maxLength={60}
                    autoComplete="name"
                    placeholder="Enter your full name"
                    value={visitorName}
                    onChange={(e) => {
                      setVisitorName(e.target.value);
                      if (joinError) setJoinError(null);
                    }}
                    disabled={joining || isQueueUnavailable}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-3.5 text-base text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="visitor-usn"
                    className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-slate-700"
                  >
                    <IdCard className="h-4 w-4 text-slate-400" />
                    USN / Student ID <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="visitor-usn"
                    type="text"
                    required
                    maxLength={32}
                    autoComplete="off"
                    autoCapitalize="characters"
                    placeholder="e.g., 1AB22BC001"
                    value={usnOrId}
                    onChange={(e) => {
                      setUsnOrId(e.target.value.toUpperCase());
                      if (joinError) setJoinError(null);
                    }}
                    disabled={joining || isQueueUnavailable}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-3.5 font-mono text-base uppercase text-slate-900 placeholder:normal-case placeholder:font-sans placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="visitor-phone"
                    className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-slate-700"
                  >
                    <Phone className="h-4 w-4 text-slate-400" />
                    Phone Number{" "}
                    <span className="font-normal text-slate-400">
                      (optional)
                    </span>
                  </label>
                  <input
                    id="visitor-phone"
                    type="tel"
                    inputMode="tel"
                    maxLength={15}
                    autoComplete="tel"
                    placeholder="10-digit mobile number"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    disabled={joining || isQueueUnavailable}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-3.5 text-base text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="visitor-purpose"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Purpose of Visit
                  </label>
                  <select
                    id="visitor-purpose"
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                    disabled={joining || isQueueUnavailable}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-3.5 text-base text-slate-900 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {VISIT_PURPOSES.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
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
                      Booking Token...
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
                    Please proceed to{" "}
                    {queue.room_no ? `Cabin ${queue.room_no}` : "the counter"}{" "}
                    now.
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
                  Book Another Token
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
                  <p className="mt-3 text-lg font-bold text-slate-900">
                    {myToken.visitor_name}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center justify-center gap-2 text-xs">
                    {myToken.usn_or_id && (
                      <span className="rounded-md bg-slate-100 px-2.5 py-0.5 font-mono font-semibold text-slate-700">
                        {myToken.usn_or_id}
                      </span>
                    )}
                    <span className="rounded-md bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700">
                      {myToken.purpose || "General"}
                    </span>
                  </div>

                  {!isMyTurn ? (
                    <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3.5 py-1.5 text-sm font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-600/15">
                      <Clock className="h-4 w-4" />
                      {peopleAhead === 0
                        ? "You're up next!"
                        : `Est. wait: ~${estWaitMins} ${estWaitMins === 1 ? "min" : "mins"}`}
                    </div>
                  ) : (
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
                      {formatToken(todayServingNumber)}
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

                {soundUnavailableNote && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-center text-xs text-amber-800">
                    {soundUnavailableNote}
                  </p>
                )}

                {queue.status === "paused" && !isMyTurn && (
                  <div className="flex items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
                    <PauseCircle className="h-4 w-4 shrink-0" />
                    Queue is temporarily paused. Your spot is saved.
                  </div>
                )}

                <p className="pt-1 text-center text-xs text-slate-400">
                  Live updates active for {today} (IST). Keep this tab open.
                </p>
              </>
            )}
          </div>
        )}

        <footer className="mt-6 text-center">
          <Link
            href="/"
            className="text-xs font-medium text-slate-400 transition hover:text-slate-600"
          >
            Browse all faculty queues
          </Link>
        </footer>
      </div>
    </div>
  );
}

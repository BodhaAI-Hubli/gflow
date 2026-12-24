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
import { useParams, useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertCircle,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogOut,
  Megaphone,
  Pause,
  Play,
  Printer,
  Radio,
  RotateCcw,
  Search,
  SkipForward,
  Trash2,
  UserCheck,
  Users,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import {
  PUBLIC_QUEUE_COLUMNS,
  getQueueDisplayName,
  getQueueMetaLabel,
  isValidUuid,
  stripPrivateQueueFields,
  supabase,
  type Queue,
  type Token,
  type TokenStatus,
} from "@/lib/supabase";
import {
  formatDateLabelIST,
  formatTimeIST,
  getTodayIST,
  getYesterdayIST,
} from "@/lib/date";
import { BrandLogo } from "@/components/BrandLogo";
import { StatusBadge } from "@/components/StatusBadge";
import { QueueNotFound } from "@/components/QueueNotFound";

type ConnectionState = "connecting" | "live" | "disconnected";
type ActionKey =
  | "next"
  | "complete-current"
  | "skip-current"
  | "toggle-status"
  | "reset"
  | null;
type DashboardTab = "live" | "history";

const emptySubscribe = () => () => {};

function formatToken(num: number): string {
  return `#${num}`;
}

function getTeacherInitials(name: string): string {
  const parts = name
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (parts.length === 0) return "T";
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function csvEscape(value: string | number | null | undefined): string {
  const str = value == null ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

const TOKEN_STATUS_BADGE: Record<
  TokenStatus,
  { label: string; className: string }
> = {
  waiting: {
    label: "Waiting",
    className: "bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-600/20",
  },
  serving: {
    label: "Serving",
    className:
      "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20",
  },
  completed: {
    label: "Completed",
    className: "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-500/20",
  },
  skipped: {
    label: "Skipped",
    className: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20",
  },
};

export default function AdminDashboardClient() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const queueId = typeof params?.id === "string" ? params.id : "";
  const hasValidId = Boolean(queueId && isValidUuid(queueId));

  const today = useSyncExternalStore(emptySubscribe, getTodayIST, () => "");
  const yesterday = useSyncExternalStore(
    emptySubscribe,
    getYesterdayIST,
    () => ""
  );

  const [queue, setQueue] = useState<Queue | null>(null);
  const [todayTokens, setTodayTokens] = useState<Token[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<DashboardTab>("live");

  // History tab state
  const [chosenDate, setChosenDate] = useState("");
  const selectedDate = chosenDate || today;
  const selectedDateRef = useRef(selectedDate);
  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);
  const [historyTokens, setHistoryTokens] = useState<Token[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState("");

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
  const [manuallyLocked, setManuallyLocked] = useState(false);
  const isUnlocked = !manuallyLocked && (storageUnlocked || pinUnlocked);

  const [pinInput, setPinInput] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [pinVerifying, setPinVerifying] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [connectionState, setConnectionState] =
    useState<ConnectionState>("connecting");
  const [activeAction, setActiveAction] = useState<ActionKey>(null);
  const [skippingTokenId, setSkippingTokenId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Realtime channel ref for clean unsubscribe before account deletion
  const realtimeChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(
    null
  );

  // Teacher Account Profile Menu & Delete Account Modal state
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletePin, setDeletePin] = useState("");
  const [showDeletePin, setShowDeletePin] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Close profile dropdown on outside click or Escape
  useEffect(() => {
    if (!profileMenuOpen) return;

    function handleMouseDown(event: MouseEvent) {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(event.target as Node)
      ) {
        setProfileMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setProfileMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [profileMenuOpen]);

  // Close Delete Account modal on Escape when not mid-delete
  useEffect(() => {
    if (!deleteModalOpen) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isDeletingAccount) {
        setDeleteModalOpen(false);
        setDeletePin("");
        setShowDeletePin(false);
        setDeleteError(null);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [deleteModalOpen, isDeletingAccount]);

  const fetchTodayTokens = useCallback(
    async (id: string) => {
      if (!id || !today) return;
      const { data, error } = await supabase
        .from("tokens")
        .select("*")
        .eq("queue_id", id)
        .eq("queue_date", today)
        .order("token_number", { ascending: true });

      if (error) {
        setActionError(error.message || "Failed to refresh today's tokens.");
        return;
      }
      setTodayTokens((data as Token[]) ?? []);
    },
    [today]
  );

  const fetchHistoryTokens = useCallback(
    async (id: string, dateStr: string) => {
      if (!id || !dateStr) return;
      setHistoryLoading(true);
      setHistoryError(null);
      const { data, error } = await supabase
        .from("tokens")
        .select("*")
        .eq("queue_id", id)
        .eq("queue_date", dateStr)
        .order("token_number", { ascending: true });

      if (error) {
        setHistoryError(error.message || "Failed to load history for this date.");
        setHistoryLoading(false);
        return;
      }
      setHistoryTokens((data as Token[]) ?? []);
      setHistoryLoading(false);
    },
    []
  );

  // Initial load + realtime subscription
  useEffect(() => {
    if (!hasValidId || !today) {
      return;
    }

    let isCancelled = false;

    async function loadInitial() {
      setLoading(true);
      setNotFound(false);
      setLoadError(null);

      try {
        const [queueRes, tokensRes] = await Promise.all([
          supabase
            .from("queues")
            .select(PUBLIC_QUEUE_COLUMNS)
            .eq("id", queueId)
            .maybeSingle(),
          supabase
            .from("tokens")
            .select("*")
            .eq("queue_id", queueId)
            .eq("queue_date", today)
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

        setQueue(
          stripPrivateQueueFields(
            queueRes.data as unknown as Record<string, unknown>
          )
        );

        if (tokensRes.error) {
          setActionError(tokensRes.error.message || "Failed to load tokens.");
        } else {
          setTodayTokens((tokensRes.data as Token[]) ?? []);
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
          filter: `queue_id=eq.${queueId}`,
        },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const incoming = payload.new as Token;
            if (incoming.queue_date === today) {
              setTodayTokens((prev) => {
                if (prev.some((t) => t.id === incoming.id)) {
                  return prev
                    .map((t) => (t.id === incoming.id ? incoming : t))
                    .sort((a, b) => a.token_number - b.token_number);
                }
                return [...prev, incoming].sort(
                  (a, b) => a.token_number - b.token_number
                );
              });
            }
            if (incoming.queue_date === selectedDateRef.current) {
              setHistoryTokens((prev) => {
                if (prev.some((t) => t.id === incoming.id)) {
                  return prev
                    .map((t) => (t.id === incoming.id ? incoming : t))
                    .sort((a, b) => a.token_number - b.token_number);
                }
                return [...prev, incoming].sort(
                  (a, b) => a.token_number - b.token_number
                );
              });
            }
          } else if (payload.eventType === "UPDATE") {
            const updated = payload.new as Token;
            if (updated.queue_date === today) {
              setTodayTokens((prev) => {
                const exists = prev.some((t) => t.id === updated.id);
                const next = exists
                  ? prev.map((t) => (t.id === updated.id ? updated : t))
                  : [...prev, updated];
                return next.sort((a, b) => a.token_number - b.token_number);
              });
            }
            if (updated.queue_date === selectedDateRef.current) {
              setHistoryTokens((prev) => {
                const exists = prev.some((t) => t.id === updated.id);
                const next = exists
                  ? prev.map((t) => (t.id === updated.id ? updated : t))
                  : [...prev, updated];
                return next.sort((a, b) => a.token_number - b.token_number);
              });
            }
          } else if (payload.eventType === "DELETE") {
            const deletedId = (payload.old as Partial<Token>)?.id;
            if (deletedId) {
              setTodayTokens((prev) => prev.filter((t) => t.id !== deletedId));
              setHistoryTokens((prev) => prev.filter((t) => t.id !== deletedId));
            } else {
              void fetchTodayTokens(queueId);
              if (selectedDateRef.current !== today) {
                void fetchHistoryTokens(queueId, selectedDateRef.current);
              }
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

    realtimeChannelRef.current = channel;

    return () => {
      isCancelled = true;
      if (realtimeChannelRef.current === channel) {
        realtimeChannelRef.current = null;
      }
      void supabase.removeChannel(channel);
    };
  }, [queueId, hasValidId, today, fetchTodayTokens, fetchHistoryTokens]);

  // Load history tokens whenever switching to history tab or changing date
  useEffect(() => {
    if (!hasValidId || !isUnlocked || activeTab !== "history" || !selectedDate) {
      return;
    }
    if (selectedDate === today) {
      // Query freshly so history tab always matches Supabase for today
      let cancelled = false;
      supabase
        .from("tokens")
        .select("*")
        .eq("queue_id", queueId)
        .eq("queue_date", today)
        .order("token_number", { ascending: true })
        .then(({ data, error }) => {
          if (cancelled) return;
          if (error) {
            setHistoryError(error.message || "Failed to load today's records.");
            return;
          }
          setHistoryError(null);
          setHistoryTokens((data as Token[]) ?? []);
        });
      return () => {
        cancelled = true;
      };
    }

    let cancelled = false;
    supabase
      .from("tokens")
      .select("*")
      .eq("queue_id", queueId)
      .eq("queue_date", selectedDate)
      .order("token_number", { ascending: true })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          setHistoryError(error.message || "Failed to load records for this date.");
          setHistoryLoading(false);
          return;
        }
        setHistoryError(null);
        setHistoryTokens((data as Token[]) ?? []);
        setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [hasValidId, isUnlocked, activeTab, selectedDate, queueId, today]);

  const waitingTokens = useMemo(
    () =>
      todayTokens
        .filter((t) => t.status === "waiting")
        .sort((a, b) => a.token_number - b.token_number),
    [todayTokens]
  );

  // Strictly derive Currently Serving from TODAY's 'serving' token row
  // so yesterday's queues.current_token never leaks onto today's screen.
  const servingToken = useMemo(
    () => todayTokens.find((t) => t.status === "serving") ?? null,
    [todayTokens]
  );

  const completedCount = useMemo(
    () => todayTokens.filter((t) => t.status === "completed").length,
    [todayTokens]
  );

  const displayedCurrentNumber = servingToken ? servingToken.token_number : 0;

  const permanentSlugOrId = queue?.slug || queueId;
  const joinPath = `/q/${permanentSlugOrId}`;
  const joinUrl = origin ? `${origin}${joinPath}` : "";

  const displayTeacherName = queue ? getQueueDisplayName(queue) : "";
  const metaLabel = queue ? getQueueMetaLabel(queue) : "";
  const showCounterSubtitle = Boolean(
    queue &&
      queue.teacher_name?.trim() &&
      queue.name.trim() !== displayTeacherName.trim()
  );

  // History computed data
  const activeHistoryRows = useMemo(
    () => (selectedDate === today ? todayTokens : historyTokens),
    [selectedDate, today, todayTokens, historyTokens]
  );

  const filteredHistoryRows = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return activeHistoryRows;
    return activeHistoryRows.filter((row) => {
      const name = row.visitor_name.toLowerCase();
      const usn = (row.usn_or_id ?? "").toLowerCase();
      return name.includes(q) || usn.includes(q);
    });
  }, [activeHistoryRows, historySearch]);

  const historySummary = useMemo(() => {
    let completed = 0;
    let skipped = 0;
    let waiting = 0;
    for (const row of activeHistoryRows) {
      if (row.status === "completed") completed += 1;
      else if (row.status === "skipped") skipped += 1;
      else if (row.status === "waiting") waiting += 1;
    }
    return {
      total: activeHistoryRows.length,
      completed,
      skipped,
      waiting,
    };
  }, [activeHistoryRows]);

  async function handleUnlockSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPinError(null);

    if (!queue) return;
    if (!/^\d{4}$/.test(pinInput)) {
      setPinError("Enter a valid 4-digit PIN.");
      return;
    }

    setPinVerifying(true);
    try {
      const { data, error } = await supabase
        .from("queues")
        .select("id")
        .eq("id", queue.id)
        .eq("admin_pin", pinInput)
        .maybeSingle();

      if (error) {
        setPinError(error.message || "Could not verify PIN right now.");
        setPinVerifying(false);
        return;
      }

      if (!data?.id) {
        setPinError("Incorrect 4-digit PIN. Please try again.");
        setPinInput("");
        setPinVerifying(false);
        return;
      }

      try {
        sessionStorage.setItem(`gflow_admin_${queueId}`, "true");
      } catch {
        // Ignore storage failures
      }
      setManuallyLocked(false);
      setPinUnlocked(true);
      setPinInput("");
    } catch (err) {
      setPinError(
        err instanceof Error ? err.message : "Failed to verify PIN."
      );
    } finally {
      setPinVerifying(false);
    }
  }

  function handleLockAndSwitch() {
    setProfileMenuOpen(false);
    try {
      sessionStorage.removeItem(`gflow_admin_${queueId}`);
    } catch {
      // Ignore storage errors
    }
    setPinUnlocked(false);
    setManuallyLocked(true);
    router.push("/login");
  }

  function handleOpenDeleteModal() {
    setProfileMenuOpen(false);
    setDeletePin("");
    setShowDeletePin(false);
    setDeleteError(null);
    setDeleteModalOpen(true);
  }

  function handleCloseDeleteModal() {
    if (isDeletingAccount) return;
    setDeleteModalOpen(false);
    setDeletePin("");
    setShowDeletePin(false);
    setDeleteError(null);
  }

  function handlePrintFromMenu() {
    setProfileMenuOpen(false);
    setTimeout(() => {
      window.print();
    }, 50);
  }

  async function handleDeleteAccountSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!queue || isDeletingAccount) return;

    setDeleteError(null);

    if (!/^\d{4}$/.test(deletePin)) {
      setDeleteError("Please enter your 4-digit numeric PIN.");
      return;
    }

    setIsDeletingAccount(true);
    try {
      // 1) Verify PIN against Supabase first
      const { data: verified, error: verifyError } = await supabase
        .from("queues")
        .select("id")
        .eq("id", queue.id)
        .eq("admin_pin", deletePin)
        .maybeSingle();

      if (verifyError) {
        console.error("Delete account PIN verification failed:", verifyError);
        setDeleteError(
          verifyError.message || "Could not verify PIN right now."
        );
        return;
      }

      if (!verified?.id) {
        setDeleteError("Incorrect 4-digit PIN.");
        setDeletePin("");
        return;
      }

      // 2) Delete linked tokens first (safe even without ON DELETE CASCADE)
      const { error: tokensDeleteError } = await supabase
        .from("tokens")
        .delete()
        .eq("queue_id", queue.id);

      if (tokensDeleteError) {
        console.error("Delete account tokens error:", tokensDeleteError);
        setDeleteError(
          tokensDeleteError.message ||
            "Failed to delete associated token records. Account was not deleted."
        );
        return;
      }

      // 3) Delete the queue row and verify a row was removed
      const { data: deletedQueue, error: queueDeleteError } = await supabase
        .from("queues")
        .delete()
        .eq("id", queue.id)
        .eq("admin_pin", deletePin)
        .select("id")
        .maybeSingle();

      if (queueDeleteError) {
        console.error("Delete account queue error:", queueDeleteError);
        setDeleteError(
          queueDeleteError.message || "Failed to delete teacher account."
        );
        return;
      }

      if (!deletedQueue?.id) {
        console.error("Delete account returned no deleted row:", {
          queueId: queue.id,
        });
        setDeleteError(
          "Account could not be deleted. Please check your PIN and try again."
        );
        return;
      }

      // 4) Unsubscribe Realtime channel cleanly & clear session flag
      if (realtimeChannelRef.current) {
        const ch = realtimeChannelRef.current;
        realtimeChannelRef.current = null;
        try {
          await supabase.removeChannel(ch);
        } catch {
          // Ignore unsubscribe errors during teardown
        }
      }

      try {
        sessionStorage.removeItem(`gflow_admin_${queue.id}`);
      } catch {
        // Ignore storage errors
      }

      window.location.assign("/login");
    } catch (err) {
      console.error("Delete account unexpected error:", err);
      setDeleteError(
        err instanceof Error
          ? err.message
          : "Something went wrong while deleting the account."
      );
    } finally {
      setIsDeletingAccount(false);
    }
  }

  async function handleCallNext() {
    if (!queue || activeAction) return;
    setActionError(null);
    setActiveAction("next");

    const nowIso = new Date().toISOString();

    try {
      const currentServingIds = todayTokens
        .filter((t) => t.status === "serving")
        .map((t) => t.id);

      const nextWaiting = waitingTokens[0] ?? null;

      if (currentServingIds.length > 0) {
        const { error: completeErr } = await supabase
          .from("tokens")
          .update({ status: "completed", completed_at: nowIso })
          .in("id", currentServingIds);

        if (completeErr) throw new Error(completeErr.message);
      }

      if (nextWaiting) {
        const { error: serveErr } = await supabase
          .from("tokens")
          .update({ status: "serving", called_at: nowIso })
          .eq("id", nextWaiting.id);

        if (serveErr) throw new Error(serveErr.message);

        const { error: queueErr } = await supabase
          .from("queues")
          .update({ current_token: nextWaiting.token_number })
          .eq("id", queue.id);

        if (queueErr) throw new Error(queueErr.message);

        setQueue((prev) =>
          prev ? { ...prev, current_token: nextWaiting.token_number } : prev
        );
        setTodayTokens((prev) =>
          prev.map((t) => {
            if (currentServingIds.includes(t.id)) {
              return { ...t, status: "completed", completed_at: nowIso };
            }
            if (t.id === nextWaiting.id) {
              return { ...t, status: "serving", called_at: nowIso };
            }
            return t;
          })
        );
      } else {
        const { error: queueErr } = await supabase
          .from("queues")
          .update({ current_token: 0 })
          .eq("id", queue.id);

        if (queueErr) throw new Error(queueErr.message);

        setQueue((prev) => (prev ? { ...prev, current_token: 0 } : prev));
        setTodayTokens((prev) =>
          prev.map((t) =>
            currentServingIds.includes(t.id)
              ? { ...t, status: "completed", completed_at: nowIso }
              : t
          )
        );
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to call next token."
      );
      await fetchTodayTokens(queue.id);
    } finally {
      setActiveAction(null);
    }
  }

  async function handleCompleteCurrent() {
    if (!queue || activeAction || !servingToken) return;
    setActionError(null);
    setActiveAction("complete-current");

    const nowIso = new Date().toISOString();

    try {
      const { error: completeErr } = await supabase
        .from("tokens")
        .update({ status: "completed", completed_at: nowIso })
        .eq("id", servingToken.id);

      if (completeErr) throw new Error(completeErr.message);

      const { error: queueErr } = await supabase
        .from("queues")
        .update({ current_token: 0 })
        .eq("id", queue.id);

      if (queueErr) throw new Error(queueErr.message);

      setQueue((prev) => (prev ? { ...prev, current_token: 0 } : prev));
      setTodayTokens((prev) =>
        prev.map((t) =>
          t.id === servingToken.id
            ? { ...t, status: "completed", completed_at: nowIso }
            : t
        )
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to complete current token."
      );
      await fetchTodayTokens(queue.id);
    } finally {
      setActiveAction(null);
    }
  }

  async function handleSkipCurrent() {
    if (!queue || activeAction || !servingToken) return;
    setActionError(null);
    setActiveAction("skip-current");

    const nowIso = new Date().toISOString();

    try {
      const { error: skipErr } = await supabase
        .from("tokens")
        .update({ status: "skipped", completed_at: nowIso })
        .eq("id", servingToken.id);

      if (skipErr) throw new Error(skipErr.message);

      const { error: queueErr } = await supabase
        .from("queues")
        .update({ current_token: 0 })
        .eq("id", queue.id);

      if (queueErr) throw new Error(queueErr.message);

      setQueue((prev) => (prev ? { ...prev, current_token: 0 } : prev));
      setTodayTokens((prev) =>
        prev.map((t) =>
          t.id === servingToken.id
            ? { ...t, status: "skipped", completed_at: nowIso }
            : t
        )
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to skip current token."
      );
      await fetchTodayTokens(queue.id);
    } finally {
      setActiveAction(null);
    }
  }

  async function handleSkipWaitingToken(token: Token) {
    if (!queue || skippingTokenId) return;
    setActionError(null);
    setSkippingTokenId(token.id);

    const nowIso = new Date().toISOString();

    try {
      const { error } = await supabase
        .from("tokens")
        .update({ status: "skipped", completed_at: nowIso })
        .eq("id", token.id);

      if (error) throw new Error(error.message);

      setTodayTokens((prev) =>
        prev.map((t) =>
          t.id === token.id
            ? { ...t, status: "skipped", completed_at: nowIso }
            : t
        )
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

      if (error) throw new Error(error.message);

      setQueue((prev) => (prev ? { ...prev, status: nextStatus } : prev));
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to update queue status."
      );
    } finally {
      setActiveAction(null);
    }
  }

  async function handleClearTodayQueue() {
    if (!queue || activeAction || !today) return;
    const confirmed = window.confirm(
      `Clear today's queue (${today})? Only today's tokens will be deleted and the counter will reset to #0. Previous days' history will remain archived.`
    );
    if (!confirmed) return;

    setActionError(null);
    setActiveAction("reset");

    try {
      const { error: deleteErr } = await supabase
        .from("tokens")
        .delete()
        .eq("queue_id", queue.id)
        .eq("queue_date", today);

      if (deleteErr) throw new Error(deleteErr.message);

      const { error: queueErr } = await supabase
        .from("queues")
        .update({ current_token: 0 })
        .eq("id", queue.id);

      if (queueErr) throw new Error(queueErr.message);

      setTodayTokens([]);
      if (selectedDate === today) {
        setHistoryTokens([]);
      }
      setQueue((prev) => (prev ? { ...prev, current_token: 0 } : prev));
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to clear today's queue."
      );
      await fetchTodayTokens(queue.id);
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

  function handleExportCsv() {
    if (!queue || filteredHistoryRows.length === 0) return;

    const headers = [
      "Token #",
      "Name",
      "USN / ID",
      "Purpose",
      "Phone",
      "Date",
      "Booked At (IST)",
      "Called At (IST)",
      "Completed At (IST)",
      "Status",
    ];

    const lines = [
      headers.map(csvEscape).join(","),
      ...filteredHistoryRows.map((row) =>
        [
          row.token_number,
          row.visitor_name,
          row.usn_or_id ?? "",
          row.purpose,
          row.phone ?? "",
          row.queue_date,
          formatTimeIST(row.created_at),
          formatTimeIST(row.called_at),
          formatTimeIST(row.completed_at),
          row.status,
        ]
          .map(csvEscape)
          .join(",")
      ),
    ];

    const blob = new Blob([lines.join("\r\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `gflow-${permanentSlugOrId}-${selectedDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  function handleSelectHistoryDate(dateStr: string) {
    if (!dateStr) return;
    setChosenDate(dateStr);
    if (dateStr !== today) {
      setHistoryLoading(true);
    }
  }

  if (!hasValidId) {
    return (
      <QueueNotFound
        title="Teacher queue not found"
        message="This admin dashboard link is invalid or the queue no longer exists."
      />
    );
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
    return (
      <QueueNotFound
        title="Teacher queue not found"
        message="This queue doesn't exist, may have been deleted, or the link is invalid."
      />
    );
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
            Back to Faculty Directory
          </Link>
        </div>
      </div>
    );
  }

  // 4-Digit Admin PIN Gate (public teacher info only; verified via filtered Supabase query)
  if (!isUnlocked) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-12">
        <div className="mb-8">
          <Link href="/" className="transition-opacity hover:opacity-90">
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
          <p className="mt-1.5 text-center text-sm text-slate-600">
            <span className="font-semibold text-slate-900">
              {displayTeacherName}
            </span>
            {metaLabel ? (
              <span className="block text-xs text-slate-500 mt-0.5">
                {metaLabel}
              </span>
            ) : null}
          </p>

          <form
            onSubmit={handleUnlockSubmit}
            noValidate
            className="mt-6 space-y-4"
          >
            <div className="relative">
              <input
                type={showPin ? "text" : "password"}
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
                disabled={pinVerifying}
                className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-3.5 pr-11 text-center font-mono text-2xl tracking-[0.55em] text-slate-900 placeholder:tracking-[0.45em] placeholder:text-slate-300 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowPin((prev) => !prev)}
                aria-label={showPin ? "Hide PIN" : "Show PIN"}
                className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-slate-400 hover:text-slate-600"
              >
                {showPin ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>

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
              disabled={pinInput.length !== 4 || pinVerifying}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pinVerifying ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Verifying...
                </>
              ) : (
                "Unlock Dashboard"
              )}
            </button>
          </form>

          <div className="mt-6 flex flex-col gap-2 border-t border-slate-100 pt-4 text-center text-xs">
            <Link
              href={joinPath}
              className="font-medium text-indigo-600 hover:text-indigo-700"
            >
              Student? Open booking view
            </Link>
            <Link
              href="/login"
              className="font-medium text-slate-500 hover:text-slate-700"
            >
              Switch teacher account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* PRINT-ONLY PERMANENT DOOR QR POSTER */}
      <section className="gflow-print-poster hidden bg-white text-center text-slate-900">
        <div className="mb-8 flex justify-center">
          <BrandLogo size="lg" />
        </div>

        <h1 className="text-4xl font-extrabold tracking-tight text-slate-900">
          {displayTeacherName}
        </h1>

        {showCounterSubtitle && (
          <p className="mt-2 text-lg font-medium text-slate-600">
            {queue.name}
          </p>
        )}

        {(queue.department || queue.room_no) && (
          <div className="mt-4 inline-flex items-center gap-3 rounded-full border border-slate-300 px-6 py-2 text-xl font-bold text-slate-800">
            {queue.department && <span>{queue.department}</span>}
            {queue.department && queue.room_no && (
              <span className="text-slate-400">&middot;</span>
            )}
            {queue.room_no && <span>Cabin {queue.room_no}</span>}
          </div>
        )}

        <div className="my-10 inline-flex items-center justify-center rounded-3xl border-4 border-indigo-600 bg-white p-7">
          {joinUrl && (
            <QRCodeSVG
              value={joinUrl}
              size={300}
              level="H"
              includeMargin={false}
              fgColor="#0f172a"
              bgColor="#ffffff"
            />
          )}
        </div>

        <p className="text-2xl font-bold text-indigo-700">
          Scan to book today&apos;s token &mdash; Permanent Cabin QR
        </p>

        <p className="mt-4 rounded-xl bg-slate-100 px-5 py-2.5 font-mono text-base font-semibold text-slate-700">
          {joinUrl}
        </p>

        <p className="mt-8 text-sm text-slate-500">
          No app download required &middot; Queue resets automatically every day
          at midnight IST
        </p>
      </section>

      {/* SCREEN DASHBOARD */}
      <div className="gflow-no-print min-h-screen bg-slate-50">
        {/* Header */}
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <Link
                href="/"
                className="shrink-0 transition-opacity hover:opacity-90"
                aria-label="GFlow faculty directory"
              >
                <BrandLogo size="sm" />
              </Link>
              <span className="h-6 w-px bg-slate-200" aria-hidden="true" />
              <div className="min-w-0">
                <h1 className="truncate text-base font-bold text-slate-900 sm:text-lg">
                  {displayTeacherName}
                </h1>
                <p className="truncate text-xs text-slate-500">
                  {[showCounterSubtitle ? queue.name : null, metaLabel]
                    .filter(Boolean)
                    .join(" · ") || "Teacher Counter Dashboard"}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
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

              {/* Teacher Account Profile Menu */}
              <div ref={profileMenuRef} className="relative gflow-no-print">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((prev) => !prev)}
                  aria-haspopup="menu"
                  aria-expanded={profileMenuOpen}
                  aria-label="Teacher account menu"
                  className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white py-1 pl-1 pr-2.5 text-xs font-semibold text-slate-700 shadow-2xs transition hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-[11px] font-bold tracking-wide text-white">
                    {getTeacherInitials(displayTeacherName)}
                  </span>
                  <span className="hidden max-w-[140px] truncate sm:inline">
                    {displayTeacherName}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                      profileMenuOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {profileMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Account options"
                    className="absolute right-0 z-40 mt-2 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg ring-1 ring-slate-900/5"
                  >
                    {/* Account Info Header (non-clickable) */}
                    <div className="border-b border-slate-100 bg-slate-50/80 px-4 py-3.5">
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold text-white">
                          {getTeacherInitials(displayTeacherName)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-900">
                            {displayTeacherName}
                          </p>
                          <p className="truncate text-xs text-slate-500">
                            {metaLabel || "Faculty Queue"}
                          </p>
                        </div>
                      </div>
                      <p className="mt-2.5 truncate rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-600">
                        {joinPath}
                      </p>
                    </div>

                    {/* Menu Items */}
                    <div className="p-1.5">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void handleCopyLink()}
                        disabled={!joinUrl}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                      >
                        {copied ? (
                          <>
                            <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                            <span className="text-emerald-700 font-semibold">
                              Copied!
                            </span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-4 w-4 shrink-0 text-slate-400" />
                            <span>Copy Permanent Link</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={handlePrintFromMenu}
                        disabled={!joinUrl}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Printer className="h-4 w-4 shrink-0 text-slate-400" />
                        <span>Print Door QR Poster</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={handleLockAndSwitch}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                      >
                        <LogOut className="h-4 w-4 shrink-0 text-slate-400" />
                        <span>Lock / Switch Teacher</span>
                      </button>

                      <div className="my-1.5 border-t border-slate-100" />

                      <button
                        type="button"
                        role="menuitem"
                        onClick={handleOpenDeleteModal}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-rose-600 transition hover:bg-rose-50"
                      >
                        <Trash2 className="h-4 w-4 shrink-0" />
                        <span>Delete Account</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
          {/* Navigation Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-xs">
              <button
                type="button"
                onClick={() => setActiveTab("live")}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${
                  activeTab === "live"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Radio className="h-4 w-4" />
                Live Counter
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("history");
                  if (selectedDate !== today) {
                    setHistoryLoading(true);
                  }
                }}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${
                  activeTab === "history"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <ClipboardList className="h-4 w-4" />
                Member Tracker &amp; History
              </button>
            </div>

            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
              <CalendarDays className="h-4 w-4 text-slate-400" />
              Today (IST):{" "}
              <span className="font-semibold text-slate-700">{today}</span>
            </div>
          </div>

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

          {/* TAB 1: LIVE COUNTER */}
          {activeTab === "live" ? (
            <>
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Left Column — Control Panel */}
                <section className="flex flex-col rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7 sm:p-7">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
                      Currently Serving (Today)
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
                    <div className="mt-3 text-center">
                      {servingToken ? (
                        <>
                          <p className="flex items-center justify-center gap-2 text-base font-bold text-slate-900">
                            <UserCheck className="h-4 w-4 text-emerald-600" />
                            {servingToken.visitor_name}
                          </p>
                          <p className="mt-1 text-xs font-medium text-slate-500">
                            {[servingToken.usn_or_id, servingToken.purpose]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </>
                      ) : (
                        <p className="text-base font-medium text-slate-400">
                          None
                        </p>
                      )}
                    </div>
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
                          ? "Complete & Clear Counter"
                          : "Call Next Token"}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCompleteCurrent()}
                      disabled={activeAction !== null || !servingToken}
                      className="flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {activeAction === "complete-current" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" />
                      )}
                      Complete Current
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
                      onClick={() => void handleClearTodayQueue()}
                      disabled={activeAction !== null}
                      className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-rose-600 transition hover:border-rose-200 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {activeAction === "reset" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <RotateCcw className="h-4 w-4" />
                      )}
                      Clear Today&apos;s Queue
                    </button>
                  </div>
                </section>

                {/* Right Column — Permanent Door QR Poster & Stats */}
                <aside className="flex flex-col gap-6 lg:col-span-5">
                  <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                    <div className="text-center">
                      <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
                        Permanent Door QR Poster
                      </h2>
                      <p className="mt-1 text-xs text-slate-500">
                        Print once and stick on your cabin door &mdash; works
                        every day.
                      </p>
                    </div>

                    <div className="my-5 flex justify-center">
                      <div className="inline-flex items-center justify-center rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                        {joinUrl ? (
                          <QRCodeSVG
                            value={joinUrl}
                            size={184}
                            level="M"
                            includeMargin={false}
                            fgColor="#0f172a"
                            bgColor="#ffffff"
                          />
                        ) : (
                          <div className="h-[184px] w-[184px] animate-pulse rounded-xl bg-slate-100" />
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
                            Copy Link
                          </>
                        )}
                      </button>

                      <Link
                        href={joinPath}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center gap-2 rounded-xl bg-indigo-50 px-3.5 py-2.5 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100"
                      >
                        Visitor View
                        <ExternalLink className="h-4 w-4" />
                      </Link>

                      <button
                        type="button"
                        onClick={() => window.print()}
                        disabled={!joinUrl}
                        className="sm:col-span-2 flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
                      >
                        <Printer className="h-4 w-4" />
                        Print Door QR Poster
                      </button>
                    </div>
                  </div>

                  {/* Today's Stats Cards */}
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

              {/* Bottom Section — Today's Waiting Queue */}
              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Today&apos;s Waiting Queue
                    </h2>
                    <p className="text-xs text-slate-500">
                      Ordered by token number ascending. Resets automatically at
                      midnight IST.
                    </p>
                  </div>
                  <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold tabular-nums text-indigo-700">
                    {waitingTokens.length}{" "}
                    {waitingTokens.length === 1 ? "student" : "students"}
                  </span>
                </div>

                {waitingTokens.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                    <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                      <Users className="h-6 w-6" />
                    </div>
                    <p className="text-sm font-semibold text-slate-700">
                      No students waiting right now
                    </p>
                    <p className="mt-1 max-w-xs text-xs text-slate-500">
                      Tokens booked today will appear here instantly as students
                      scan your permanent door QR.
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
                          className="flex items-center justify-between gap-4 px-5 py-4 transition hover:bg-slate-50/70 sm:px-6"
                        >
                          <div className="flex min-w-0 items-center gap-3.5 sm:gap-4">
                            <span className="flex h-11 w-14 shrink-0 items-center justify-center rounded-xl bg-indigo-50 font-bold tabular-nums text-indigo-700 ring-1 ring-inset ring-indigo-600/15">
                              {formatToken(token.token_number)}
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="truncate text-sm font-semibold text-slate-900">
                                  {token.visitor_name}
                                </p>
                                {token.usn_or_id && (
                                  <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                                    {token.usn_or_id}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
                                <span className="font-medium text-indigo-600">
                                  {token.purpose || "General"}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3.5 w-3.5 text-slate-400" />
                                  ~{estWaitMins}{" "}
                                  {estWaitMins === 1 ? "min" : "mins"}
                                </span>
                              </div>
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
            </>
          ) : (
            /* TAB 2: MEMBER TRACKER & HISTORY */
            <section className="space-y-5">
              {/* Filter Bar */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <CalendarDays className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="date"
                        value={selectedDate}
                        max={today}
                        onChange={(e) =>
                          handleSelectHistoryDate(e.target.value)
                        }
                        aria-label="Select history date"
                        className="rounded-xl border border-slate-200 bg-slate-50/50 py-2 pl-9 pr-3 text-sm font-medium text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSelectHistoryDate(today)}
                      className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                        selectedDate === today
                          ? "bg-indigo-600 text-white"
                          : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      Today
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectHistoryDate(yesterday)}
                      className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                        selectedDate === yesterday
                          ? "bg-indigo-600 text-white"
                          : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      Yesterday
                    </button>
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="search"
                        value={historySearch}
                        onChange={(e) => setHistorySearch(e.target.value)}
                        placeholder="Search name or USN / ID..."
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 sm:w-64"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleExportCsv}
                      disabled={filteredHistoryRows.length === 0}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Download className="h-4 w-4" />
                      Export CSV
                    </button>
                  </div>
                </div>
              </div>

              {/* Date Summary Cards */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-xs font-medium text-slate-500">
                    Total Booked
                  </p>
                  <p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">
                    {historySummary.total}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-xs font-medium text-emerald-700">
                    Completed
                  </p>
                  <p className="mt-1.5 text-2xl font-bold tabular-nums text-emerald-700">
                    {historySummary.completed}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-xs font-medium text-amber-700">Skipped</p>
                  <p className="mt-1.5 text-2xl font-bold tabular-nums text-amber-700">
                    {historySummary.skipped}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-xs font-medium text-indigo-700">Waiting</p>
                  <p className="mt-1.5 text-2xl font-bold tabular-nums text-indigo-700">
                    {historySummary.waiting}
                  </p>
                </div>
              </div>

              {/* History Table */}
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Booking Log &mdash; {formatDateLabelIST(selectedDate)}
                    </h2>
                    <p className="text-xs text-slate-500">
                      Showing {filteredHistoryRows.length} of{" "}
                      {activeHistoryRows.length} bookings
                    </p>
                  </div>
                </div>

                {historyError && (
                  <div
                    role="alert"
                    className="m-4 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{historyError}</span>
                  </div>
                )}

                {historyLoading ? (
                  <div className="flex flex-col items-center justify-center py-12">
                    <Loader2 className="h-7 w-7 animate-spin text-indigo-600" />
                    <p className="mt-2.5 text-sm text-slate-500">
                      Loading records...
                    </p>
                  </div>
                ) : filteredHistoryRows.length === 0 ? (
                  <div className="px-6 py-12 text-center">
                    <ClipboardList className="mx-auto mb-3 h-10 w-10 text-slate-300" />
                    <p className="text-sm font-semibold text-slate-700">
                      No bookings found
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {activeHistoryRows.length === 0
                        ? "No tokens were booked on this date."
                        : "Try clearing your search filter."}
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-100 text-left text-sm">
                      <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-4 py-3.5">#</th>
                          <th className="px-4 py-3.5">Name</th>
                          <th className="px-4 py-3.5">USN / ID</th>
                          <th className="px-4 py-3.5">Purpose</th>
                          <th className="px-4 py-3.5">Phone</th>
                          <th className="px-4 py-3.5">Booked At</th>
                          <th className="px-4 py-3.5">Called / Done</th>
                          <th className="px-4 py-3.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {filteredHistoryRows.map((row) => {
                          const badge =
                            TOKEN_STATUS_BADGE[row.status] ??
                            TOKEN_STATUS_BADGE.waiting;
                          return (
                            <tr
                              key={row.id}
                              className="transition hover:bg-slate-50/70"
                            >
                              <td className="whitespace-nowrap px-4 py-3.5 font-bold tabular-nums text-indigo-700">
                                {formatToken(row.token_number)}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 font-semibold text-slate-900">
                                {row.visitor_name}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 font-mono text-xs text-slate-600">
                                {row.usn_or_id || "—"}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 text-slate-700">
                                {row.purpose || "General"}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 font-mono text-xs text-slate-600">
                                {row.phone || "—"}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 text-xs text-slate-500">
                                {formatTimeIST(row.created_at)}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 text-xs text-slate-500">
                                {formatTimeIST(row.called_at)} /{" "}
                                {formatTimeIST(row.completed_at)}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5">
                                <span
                                  className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge.className}`}
                                >
                                  {badge.label}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          )}
        </main>
      </div>

      {/* Delete Account Confirmation Modal (hidden when printing) */}
      {deleteModalOpen && (
        <div
          className="gflow-no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          onClick={handleCloseDeleteModal}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-title"
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl sm:p-7"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
                  <Trash2 className="h-5 w-5" />
                </div>
                <div>
                  <h2
                    id="delete-account-title"
                    className="text-lg font-bold text-slate-900"
                  >
                    Delete Account?
                  </h2>
                  <p className="text-xs font-medium text-slate-500">
                    This action cannot be undone.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseDeleteModal}
                disabled={isDeletingAccount}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50/80 p-4 text-sm text-rose-800">
              <p className="font-semibold">
                Deleting <span className="underline">{displayTeacherName}</span>{" "}
                will permanently remove:
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-rose-700">
                <li>Your teacher profile and 4-digit PIN login</li>
                <li>
                  Your permanent door QR link{" "}
                  <span className="font-mono font-semibold">{joinPath}</span>
                </li>
                <li>
                  <strong>All</strong> current and historical token booking
                  records
                </li>
              </ul>
            </div>

            <form
              onSubmit={handleDeleteAccountSubmit}
              noValidate
              className="mt-5 space-y-4"
            >
              <div>
                <label
                  htmlFor="delete-confirm-pin"
                  className="mb-1.5 block text-sm font-medium text-slate-700"
                >
                  Re-enter your 4-digit PIN to confirm
                </label>
                <div className="relative">
                  <input
                    id="delete-confirm-pin"
                    type={showDeletePin ? "text" : "password"}
                    inputMode="numeric"
                    pattern="\d{4}"
                    maxLength={4}
                    autoFocus
                    autoComplete="off"
                    placeholder="••••"
                    value={deletePin}
                    onChange={(e) => {
                      setDeletePin(
                        e.target.value.replace(/\D/g, "").slice(0, 4)
                      );
                      if (deleteError) setDeleteError(null);
                    }}
                    disabled={isDeletingAccount}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-3 pr-11 text-center font-mono text-xl tracking-[0.5em] text-slate-900 placeholder:tracking-[0.4em] placeholder:text-slate-300 transition focus:border-rose-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20 disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowDeletePin((prev) => !prev)}
                    aria-label={showDeletePin ? "Hide PIN" : "Show PIN"}
                    className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-slate-400 hover:text-slate-600"
                  >
                    {showDeletePin ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {deleteError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{deleteError}</span>
                </div>
              )}

              <div className="flex flex-col-reverse gap-2.5 pt-1 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={handleCloseDeleteModal}
                  disabled={isDeletingAccount}
                  className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isDeletingAccount || deletePin.length !== 4}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isDeletingAccount ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Deleting...
                    </>
                  ) : (
                    <>
                      <Trash2 className="h-4 w-4" />
                      Delete Permanently
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

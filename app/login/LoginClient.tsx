"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Clock,
  Eye,
  EyeOff,
  Link2,
  Loader2,
  LogIn,
  Search,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import {
  PUBLIC_QUEUE_COLUMNS,
  getQueueDisplayName,
  getQueueMetaLabel,
  slugifyQueue,
  stripPrivateQueueFields,
  supabase,
  type Queue,
} from "@/lib/supabase";
import { BrandLogo } from "@/components/BrandLogo";

const emptySubscribe = () => () => {};

type ActiveTab = "login" | "register";

function formatOptionLabel(queue: Queue): string {
  const name = getQueueDisplayName(queue);
  const meta = getQueueMetaLabel(queue);
  return meta ? `${name} — ${meta}` : name;
}

export default function LoginClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialTab: ActiveTab =
    searchParams.get("tab") === "register" ? "register" : "login";

  const [activeTab, setActiveTab] = useState<ActiveTab>(initialTab);
  const origin = useSyncExternalStore(
    emptySubscribe,
    () => window.location.origin,
    () => ""
  );

  // Queue list for Teacher Login searchable dropdown
  const [queues, setQueues] = useState<Queue[]>([]);
  const [queuesLoading, setQueuesLoading] = useState(true);
  const [queuesError, setQueuesError] = useState<string | null>(null);

  // Login form state
  const [selectedQueueId, setSelectedQueueId] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [teacherSearch, setTeacherSearch] = useState("");
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const [loginPin, setLoginPin] = useState("");
  const [showLoginPin, setShowLoginPin] = useState(false);
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Register form state
  const [teacherName, setTeacherName] = useState("");
  const [department, setDepartment] = useState("");
  const [roomNo, setRoomNo] = useState("");
  const [counterTitle, setCounterTitle] = useState("");
  const [slugInput, setSlugInput] = useState("");
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [avgServiceMins, setAvgServiceMins] = useState("5");
  const [regPin, setRegPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [showRegPin, setShowRegPin] = useState(false);
  const [regSubmitting, setRegSubmitting] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;

    async function loadQueues() {
      setQueuesLoading(true);
      setQueuesError(null);
      try {
        const { data, error } = await supabase
          .from("queues")
          .select(PUBLIC_QUEUE_COLUMNS)
          .order("created_at", { ascending: false });

        if (isCancelled) return;

        if (error) {
          setQueuesError(error.message || "Failed to load teachers list.");
          setQueuesLoading(false);
          return;
        }

        const mapped = ((data ?? []) as unknown as Record<string, unknown>[])
          .map(stripPrivateQueueFields)
          .sort((a, b) =>
            getQueueDisplayName(a).localeCompare(getQueueDisplayName(b))
          );

        setQueues(mapped);
      } catch (err) {
        if (!isCancelled) {
          setQueuesError(
            err instanceof Error
              ? err.message
              : "Unable to load registered teachers."
          );
        }
      } finally {
        if (!isCancelled) {
          setQueuesLoading(false);
        }
      }
    }

    void loadQueues();
    return () => {
      isCancelled = true;
    };
  }, []);

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setDropdownOpen(false);
      }
    }
    if (dropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [dropdownOpen]);

  const selectedQueue = useMemo(
    () => queues.find((q) => q.id === selectedQueueId) ?? null,
    [queues, selectedQueueId]
  );

  const filteredLoginQueues = useMemo(() => {
    const q = teacherSearch.trim().toLowerCase();
    if (!q) return queues;
    return queues.filter((item) => {
      const label = formatOptionLabel(item).toLowerCase();
      return label.includes(q) || item.name.toLowerCase().includes(q);
    });
  }, [queues, teacherSearch]);

  const autoSlug = useMemo(() => {
    const parts = [teacherName, department, roomNo]
      .map((s) => s.trim())
      .filter(Boolean);
    return slugifyQueue(parts.join(" "));
  }, [teacherName, department, roomNo]);

  const effectiveSlug = slugManuallyEdited ? slugInput : autoSlug;

  function switchTab(tab: ActiveTab) {
    setActiveTab(tab);
    setLoginError(null);
    setRegError(null);
    router.replace(tab === "register" ? "/login?tab=register" : "/login", {
      scroll: false,
    });
  }

  async function handleLoginSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoginError(null);

    if (!selectedQueueId) {
      setLoginError("Please select your name from the teacher list.");
      return;
    }

    if (!/^\d{4}$/.test(loginPin)) {
      setLoginError("Please enter your 4-digit numeric PIN.");
      return;
    }

    setLoginSubmitting(true);
    try {
      const { data, error } = await supabase
        .from("queues")
        .select("id, name, teacher_name, slug")
        .eq("id", selectedQueueId)
        .eq("admin_pin", loginPin)
        .maybeSingle();

      if (error) {
        console.error("Teacher login PIN verification failed:", error);
        setLoginError(error.message || "Unable to verify PIN right now.");
        return;
      }

      if (!data?.id) {
        setLoginError("Incorrect 4-digit PIN for this teacher.");
        setLoginPin("");
        return;
      }

      try {
        sessionStorage.setItem(`gflow_admin_${data.id}`, "true");
      } catch {
        // Ignore storage restrictions
      }

      window.location.assign(`/admin/${data.id}`);
    } catch (err) {
      console.error("Teacher login unexpected error:", err);
      setLoginError(
        err instanceof Error
          ? err.message
          : "Something went wrong while signing in."
      );
    } finally {
      setLoginSubmitting(false);
    }
  }

  async function handleRegisterSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setRegError(null);

    const trimmedTeacher = teacherName.trim();
    const trimmedDept = department.trim();
    const trimmedRoom = roomNo.trim();
    const trimmedTitle =
      counterTitle.trim() || `${trimmedTeacher} — Cabin Queue`;
    const normalizedSlug = slugifyQueue(effectiveSlug);

    if (!trimmedTeacher) {
      setRegError("Please enter the teacher name.");
      return;
    }

    if (!normalizedSlug) {
      setRegError("Please enter a valid permanent QR link slug.");
      return;
    }

    const parsedMins = Number.parseInt(avgServiceMins, 10);
    if (Number.isNaN(parsedMins) || parsedMins < 1) {
      setRegError("Average service time must be at least 1 minute.");
      return;
    }

    if (!/^\d{4}$/.test(regPin)) {
      setRegError("Admin PIN must be strictly 4 numeric digits.");
      return;
    }

    if (regPin !== confirmPin) {
      setRegError("PINs do not match. Please re-enter the same 4 digits.");
      return;
    }

    setRegSubmitting(true);
    try {
      const { data: inserted, error: insertError } = await supabase
        .from("queues")
        .insert({
          name: trimmedTitle,
          teacher_name: trimmedTeacher,
          department: trimmedDept || null,
          room_no: trimmedRoom || null,
          slug: normalizedSlug,
          avg_service_mins: parsedMins,
          admin_pin: regPin,
          status: "open",
          current_token: 0,
        })
        .select(PUBLIC_QUEUE_COLUMNS)
        .single();

      if (insertError) {
        console.error("Register teacher insert error:", insertError);
        if (insertError.code === "23505") {
          setRegError(
            "This QR link is already taken — try adding department or room no."
          );
        } else {
          setRegError(
            insertError.message || "Failed to register teacher queue."
          );
        }
        return;
      }

      const createdQueue = inserted as unknown as Record<string, unknown> | null;
      const createdId =
        createdQueue && typeof createdQueue.id === "string"
          ? createdQueue.id
          : "";

      if (!createdId) {
        console.error("Register teacher returned empty data:", inserted);
        setRegError("Queue created, but no ID was returned. Please try again.");
        return;
      }

      try {
        sessionStorage.setItem(`gflow_admin_${createdId}`, "true");
      } catch {
        // Ignore storage restrictions
      }

      window.location.assign(`/admin/${createdId}`);
    } catch (err) {
      console.error("Register teacher unexpected error:", err);
      setRegError(
        err instanceof Error
          ? err.message
          : "Something went wrong while registering."
      );
    } finally {
      setRegSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10 sm:py-14">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 -z-0 h-80 bg-[radial-gradient(ellipse_at_top,rgba(79,70,229,0.10),transparent_65%)]"
      />

      <main className="relative z-10 w-full max-w-lg">
        {/* Brand & Back link */}
        <div className="mb-6 flex flex-col items-center text-center">
          <Link href="/" className="mb-3 transition-opacity hover:opacity-90">
            <BrandLogo size="lg" />
          </Link>
          <p className="text-sm font-medium text-slate-600">
            Faculty &amp; Counter Admin Portal
          </p>
        </div>

        {/* Main Card */}
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          {/* Tabs */}
          <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-50/70 p-1.5">
            <button
              type="button"
              onClick={() => switchTab("login")}
              className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                activeTab === "login"
                  ? "bg-white text-indigo-700 shadow-sm ring-1 ring-slate-200/80"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <LogIn className="h-4 w-4" />
              Teacher Login
            </button>
            <button
              type="button"
              onClick={() => switchTab("register")}
              className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                activeTab === "register"
                  ? "bg-white text-indigo-700 shadow-sm ring-1 ring-slate-200/80"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <UserPlus className="h-4 w-4" />
              Register Teacher
            </button>
          </div>

          {/* Tab 1: Teacher Login */}
          {activeTab === "login" ? (
            <div className="p-6 sm:p-8">
              <div className="mb-5">
                <h1 className="text-xl font-bold tracking-tight text-slate-900">
                  Open your counter
                </h1>
                <p className="mt-1 text-sm text-slate-500">
                  Your same queue and permanent door QR reopen every day.
                </p>
              </div>

              {queuesError && (
                <div
                  role="alert"
                  className="mb-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{queuesError}</span>
                </div>
              )}

              <form onSubmit={handleLoginSubmit} noValidate className="space-y-5">
                {/* Searchable Teacher Dropdown */}
                <div ref={dropdownRef} className="relative">
                  <label className="mb-1.5 block text-sm font-medium text-slate-700">
                    Select Teacher / Counter
                  </label>
                  <button
                    type="button"
                    onClick={() => setDropdownOpen((prev) => !prev)}
                    disabled={queuesLoading}
                    aria-expanded={dropdownOpen}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 text-left text-sm transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                  >
                    <span
                      className={`truncate ${
                        selectedQueue
                          ? "font-medium text-slate-900"
                          : "text-slate-400"
                      }`}
                    >
                      {queuesLoading
                        ? "Loading faculty list..."
                        : selectedQueue
                          ? formatOptionLabel(selectedQueue)
                          : queues.length === 0
                            ? "No teachers registered yet"
                            : "Choose your name..."}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                        dropdownOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {dropdownOpen && (
                    <div className="absolute left-0 right-0 z-30 mt-2 rounded-xl border border-slate-200 bg-white shadow-lg overflow-hidden">
                      <div className="relative border-b border-slate-100 p-2">
                        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          autoFocus
                          value={teacherSearch}
                          onChange={(e) => setTeacherSearch(e.target.value)}
                          placeholder="Search name, dept, or room..."
                          className="w-full rounded-lg bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                        />
                      </div>
                      <ul className="max-h-56 overflow-y-auto divide-y divide-slate-50 py-1">
                        {filteredLoginQueues.length === 0 ? (
                          <li className="px-4 py-3 text-center text-xs text-slate-500">
                            No matching teachers found.
                          </li>
                        ) : (
                          filteredLoginQueues.map((q) => {
                            const isSelected = q.id === selectedQueueId;
                            return (
                              <li key={q.id}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedQueueId(q.id);
                                    setDropdownOpen(false);
                                    setTeacherSearch("");
                                    setLoginError(null);
                                  }}
                                  className={`flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-sm transition hover:bg-indigo-50 ${
                                    isSelected
                                      ? "bg-indigo-50/70 font-semibold text-indigo-700"
                                      : "text-slate-700"
                                  }`}
                                >
                                  <span className="truncate">
                                    {formatOptionLabel(q)}
                                  </span>
                                  {isSelected && (
                                    <Check className="h-4 w-4 shrink-0 text-indigo-600" />
                                  )}
                                </button>
                              </li>
                            );
                          })
                        )}
                      </ul>
                    </div>
                  )}
                </div>

                {/* 4-Digit PIN */}
                <div>
                  <label
                    htmlFor="login-pin"
                    className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-slate-700"
                  >
                    <ShieldCheck className="h-4 w-4 text-slate-400" />
                    4-Digit PIN
                  </label>
                  <div className="relative">
                    <input
                      id="login-pin"
                      type={showLoginPin ? "text" : "password"}
                      inputMode="numeric"
                      pattern="\d{4}"
                      maxLength={4}
                      required
                      autoComplete="off"
                      placeholder="••••"
                      value={loginPin}
                      onChange={(e) => {
                        setLoginPin(
                          e.target.value.replace(/\D/g, "").slice(0, 4)
                        );
                        if (loginError) setLoginError(null);
                      }}
                      disabled={loginSubmitting}
                      className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 pr-11 font-mono text-lg tracking-[0.45em] text-slate-900 placeholder:tracking-[0.35em] placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPin((prev) => !prev)}
                      aria-label={showLoginPin ? "Hide PIN" : "Show PIN"}
                      className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-slate-400 transition hover:text-slate-600"
                    >
                      {showLoginPin ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                {loginError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{loginError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loginSubmitting || queues.length === 0}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-semibold text-white shadow-sm shadow-indigo-600/20 transition hover:bg-indigo-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loginSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Verifying PIN...
                    </>
                  ) : (
                    <>
                      Open My Counter
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </form>

              <p className="mt-5 text-center text-xs text-slate-500">
                New faculty member?{" "}
                <button
                  type="button"
                  onClick={() => switchTab("register")}
                  className="font-semibold text-indigo-600 hover:text-indigo-700"
                >
                  Register your permanent door QR
                </button>
              </p>
            </div>
          ) : (
            /* Tab 2: Register Teacher */
            <div className="p-6 sm:p-8">
              <div className="mb-5">
                <h1 className="text-xl font-bold tracking-tight text-slate-900">
                  Register faculty queue
                </h1>
                <p className="mt-1 text-sm text-slate-500">
                  Create once, print your door QR, and reuse it every single day.
                </p>
              </div>

              <form
                onSubmit={handleRegisterSubmit}
                noValidate
                className="space-y-4"
              >
                <div>
                  <label
                    htmlFor="reg-teacher-name"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Teacher Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="reg-teacher-name"
                    type="text"
                    required
                    maxLength={80}
                    placeholder="e.g., Prof. Sharma"
                    value={teacherName}
                    onChange={(e) => setTeacherName(e.target.value)}
                    disabled={regSubmitting}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="reg-department"
                      className="mb-1.5 block text-sm font-medium text-slate-700"
                    >
                      Department
                    </label>
                    <input
                      id="reg-department"
                      type="text"
                      maxLength={40}
                      placeholder="e.g., BCA, CSE, ECE"
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      disabled={regSubmitting}
                      className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="reg-room"
                      className="mb-1.5 block text-sm font-medium text-slate-700"
                    >
                      Room / Cabin No.
                    </label>
                    <input
                      id="reg-room"
                      type="text"
                      maxLength={30}
                      placeholder="e.g., B-204"
                      value={roomNo}
                      onChange={(e) => setRoomNo(e.target.value)}
                      disabled={regSubmitting}
                      className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="reg-title"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Counter Title{" "}
                    <span className="font-normal text-slate-400">
                      (optional)
                    </span>
                  </label>
                  <input
                    id="reg-title"
                    type="text"
                    maxLength={100}
                    placeholder={
                      teacherName.trim()
                        ? `${teacherName.trim()} — Cabin Queue`
                        : "Defaults to Teacher Name — Cabin Queue"
                    }
                    value={counterTitle}
                    onChange={(e) => setCounterTitle(e.target.value)}
                    disabled={regSubmitting}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="reg-slug"
                    className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-slate-700"
                  >
                    <Link2 className="h-4 w-4 text-slate-400" />
                    Permanent QR Link Slug
                  </label>
                  <input
                    id="reg-slug"
                    type="text"
                    required
                    maxLength={64}
                    placeholder="prof-sharma-bca-b-204"
                    value={effectiveSlug}
                    onChange={(e) => {
                      setSlugManuallyEdited(true);
                      setSlugInput(
                        e.target.value
                          .toLowerCase()
                          .replace(/[^a-z0-9-]/g, "-")
                          .replace(/-{2,}/g, "-")
                      );
                      if (regError) setRegError(null);
                    }}
                    onBlur={() => {
                      if (slugManuallyEdited) {
                        setSlugInput((prev) => slugifyQueue(prev));
                      }
                    }}
                    disabled={regSubmitting}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 font-mono text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                  />
                  <p className="mt-1.5 truncate font-mono text-xs text-slate-500">
                    {origin ? `${origin}/q/` : "/q/"}
                    <span className="font-semibold text-indigo-600">
                      {slugifyQueue(effectiveSlug) || "your-link"}
                    </span>
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="reg-avg-mins"
                    className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-slate-700"
                  >
                    <Clock className="h-4 w-4 text-slate-400" />
                    Avg. Service Time (mins)
                  </label>
                  <input
                    id="reg-avg-mins"
                    type="number"
                    required
                    min={1}
                    max={240}
                    step={1}
                    inputMode="numeric"
                    value={avgServiceMins}
                    onChange={(e) => setAvgServiceMins(e.target.value)}
                    disabled={regSubmitting}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 text-sm tabular-nums text-slate-900 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="reg-pin"
                      className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-slate-700"
                    >
                      <ShieldCheck className="h-4 w-4 text-slate-400" />
                      4-Digit PIN <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        id="reg-pin"
                        type={showRegPin ? "text" : "password"}
                        inputMode="numeric"
                        pattern="\d{4}"
                        maxLength={4}
                        required
                        autoComplete="new-password"
                        placeholder="••••"
                        value={regPin}
                        onChange={(e) =>
                          setRegPin(
                            e.target.value.replace(/\D/g, "").slice(0, 4)
                          )
                        }
                        disabled={regSubmitting}
                        className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 pr-10 font-mono text-base tracking-[0.4em] text-slate-900 placeholder:tracking-[0.35em] placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegPin((prev) => !prev)}
                        aria-label={showRegPin ? "Hide PIN" : "Show PIN"}
                        className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-600"
                      >
                        {showRegPin ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-confirm-pin"
                      className="mb-1.5 block text-sm font-medium text-slate-700"
                    >
                      Confirm PIN <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="reg-confirm-pin"
                      type={showRegPin ? "text" : "password"}
                      inputMode="numeric"
                      pattern="\d{4}"
                      maxLength={4}
                      required
                      autoComplete="new-password"
                      placeholder="••••"
                      value={confirmPin}
                      onChange={(e) =>
                        setConfirmPin(
                          e.target.value.replace(/\D/g, "").slice(0, 4)
                        )
                      }
                      disabled={regSubmitting}
                      className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 font-mono text-base tracking-[0.4em] text-slate-900 placeholder:tracking-[0.35em] placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                    />
                  </div>
                </div>

                {regError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{regError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={regSubmitting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-semibold text-white shadow-sm shadow-indigo-600/20 transition hover:bg-indigo-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {regSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Registering Queue...
                    </>
                  ) : (
                    <>
                      Register &amp; Open Counter
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </form>
            </div>
          )}
        </div>

        <div className="mt-6 text-center">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-slate-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Faculty Directory
          </Link>
        </div>
      </main>
    </div>
  );
}

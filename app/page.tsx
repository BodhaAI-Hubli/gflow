"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Clock,
  Eye,
  EyeOff,
  Loader2,
  QrCode,
  ShieldCheck,
  Smartphone,
  Zap,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { BrandLogo } from "@/components/BrandLogo";

export default function HomePage() {
  const router = useRouter();

  const [name, setName] = useState("");
  const [avgServiceMins, setAvgServiceMins] = useState("5");
  const [adminPin, setAdminPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Please enter a queue or counter name.");
      return;
    }

    const parsedMins = Number.parseInt(avgServiceMins, 10);
    if (Number.isNaN(parsedMins) || parsedMins < 1) {
      setError("Average service time must be at least 1 minute.");
      return;
    }

    if (!/^\d{4}$/.test(adminPin)) {
      setError("Admin PIN must be exactly 4 numeric digits.");
      return;
    }

    setSubmitting(true);
    try {
      const { data, error: insertError } = await supabase
        .from("queues")
        .insert({
          name: trimmedName,
          avg_service_mins: parsedMins,
          admin_pin: adminPin,
          current_token: 0,
          status: "open",
        })
        .select("id")
        .single();

      if (insertError) {
        setError(insertError.message || "Failed to create queue. Please try again.");
        setSubmitting(false);
        return;
      }

      if (!data?.id) {
        setError("Queue was created but no ID was returned. Please try again.");
        setSubmitting(false);
        return;
      }

      try {
        sessionStorage.setItem(`gflow_admin_${data.id}`, "true");
      } catch {
        // Ignore storage restrictions; admin PIN gate will still work
      }

      router.push(`/admin/${data.id}`);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while creating the queue."
      );
      setSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-x-hidden bg-slate-50 px-4 py-10 sm:py-14">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 -z-0 h-80 bg-[radial-gradient(ellipse_at_top,rgba(79,70,229,0.10),transparent_65%)]"
      />

      <main className="relative z-10 w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mb-4 flex justify-center">
            <BrandLogo size="lg" />
          </div>
          <p className="text-base font-medium text-slate-600 sm:text-lg">
            Skip the line. Track live tokens.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-6">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Create a new queue
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Launch a live counter in seconds and share a QR code with visitors.
            </p>
          </div>

          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            <div>
              <label
                htmlFor="queue-name"
                className="mb-1.5 block text-sm font-medium text-slate-700"
              >
                Queue / Counter Name
              </label>
              <input
                id="queue-name"
                type="text"
                required
                autoComplete="off"
                maxLength={80}
                placeholder="e.g., Reception Desk, Pharmacy Counter"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={submitting}
                className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
              />
            </div>

            <div>
              <label
                htmlFor="avg-service-mins"
                className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-slate-700"
              >
                <Clock className="h-4 w-4 text-slate-400" />
                Avg. Service Time (mins)
              </label>
              <input
                id="avg-service-mins"
                type="number"
                required
                min={1}
                max={240}
                step={1}
                inputMode="numeric"
                value={avgServiceMins}
                onChange={(e) => setAvgServiceMins(e.target.value)}
                disabled={submitting}
                className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 text-sm tabular-nums text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
              />
              <p className="mt-1.5 text-xs text-slate-500">
                Used to estimate live wait times for each waiting visitor.
              </p>
            </div>

            <div>
              <label
                htmlFor="admin-pin"
                className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-slate-700"
              >
                <ShieldCheck className="h-4 w-4 text-slate-400" />
                4-Digit Admin PIN
              </label>
              <div className="relative">
                <input
                  id="admin-pin"
                  type={showPin ? "text" : "password"}
                  required
                  inputMode="numeric"
                  pattern="\d{4}"
                  maxLength={4}
                  autoComplete="new-password"
                  placeholder="••••"
                  value={adminPin}
                  onChange={(e) =>
                    setAdminPin(e.target.value.replace(/\D/g, "").slice(0, 4))
                  }
                  disabled={submitting}
                  className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 pr-11 font-mono text-base tracking-[0.4em] text-slate-900 placeholder:tracking-[0.35em] placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((prev) => !prev)}
                  aria-label={showPin ? "Hide PIN" : "Show PIN"}
                  className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-slate-400 transition hover:text-slate-600"
                >
                  {showPin ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Protects your counter dashboard from unauthorized access.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-semibold text-white shadow-sm shadow-indigo-600/20 transition hover:bg-indigo-700 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-65"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Creating Queue...
                </>
              ) : (
                <>
                  Create Queue &amp; Open Counter
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>
        </div>

        <div className="mt-6 grid grid-cols-3 gap-3 text-center">
          <div className="rounded-xl border border-slate-200/80 bg-white/70 px-2.5 py-3">
            <QrCode className="mx-auto mb-1.5 h-4 w-4 text-indigo-600" />
            <p className="text-[11px] font-medium text-slate-600">
              Instant QR Code
            </p>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white/70 px-2.5 py-3">
            <Zap className="mx-auto mb-1.5 h-4 w-4 text-emerald-600" />
            <p className="text-[11px] font-medium text-slate-600">
              Live Sync
            </p>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white/70 px-2.5 py-3">
            <Smartphone className="mx-auto mb-1.5 h-4 w-4 text-indigo-600" />
            <p className="text-[11px] font-medium text-slate-600">
              No App Needed
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}

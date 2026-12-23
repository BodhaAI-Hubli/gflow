import type { QueueStatus } from "@/lib/supabase";

interface StatusBadgeProps {
  status: QueueStatus;
}

const STATUS_STYLES: Record<
  QueueStatus,
  { wrapper: string; dot: string; label: string }
> = {
  open: {
    wrapper: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20",
    dot: "bg-emerald-500",
    label: "OPEN",
  },
  paused: {
    wrapper: "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20",
    dot: "bg-amber-500",
    label: "PAUSED",
  },
  closed: {
    wrapper: "bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-500/20",
    dot: "bg-slate-400",
    label: "CLOSED",
  },
};

export function StatusBadge({ status }: StatusBadgeProps) {
  const style = STATUS_STYLES[status] ?? STATUS_STYLES.closed;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold tracking-wide ${style.wrapper}`}
    >
      <span className="relative flex h-2 w-2">
        {status === "open" && (
          <span
            className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${style.dot}`}
          />
        )}
        <span
          className={`relative inline-flex h-2 w-2 rounded-full ${style.dot}`}
        />
      </span>
      {style.label}
    </span>
  );
}

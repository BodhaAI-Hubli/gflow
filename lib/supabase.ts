import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabasePublishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

export const supabase = createClient(supabaseUrl, supabasePublishableKey);

export type QueueStatus = "open" | "paused" | "closed";
export type TokenStatus = "waiting" | "serving" | "completed" | "skipped";

export const PUBLIC_QUEUE_COLUMNS =
  "id, name, teacher_name, department, room_no, slug, avg_service_mins, current_token, status, created_at";

export const VISIT_PURPOSES = [
  "Doubt Clearing",
  "Record / Assignment Sign",
  "Project Review",
  "Attendance / Leave",
  "General",
] as const;

export type VisitPurpose = (typeof VISIT_PURPOSES)[number];

export interface Queue {
  id: string;
  name: string;
  teacher_name: string | null;
  department: string | null;
  room_no: string | null;
  slug: string | null;
  avg_service_mins: number;
  current_token: number;
  status: QueueStatus;
  admin_pin?: string;
  created_at: string;
}

export interface Token {
  id: string;
  queue_id: string;
  token_number: number;
  visitor_name: string;
  usn_or_id: string | null;
  phone: string | null;
  purpose: string;
  queue_date: string;
  status: TokenStatus;
  created_at: string;
  called_at: string | null;
  completed_at: string | null;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

export function stripPrivateQueueFields(raw: Record<string, unknown>): Queue {
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    teacher_name:
      typeof raw.teacher_name === "string" ? raw.teacher_name : null,
    department: typeof raw.department === "string" ? raw.department : null,
    room_no: typeof raw.room_no === "string" ? raw.room_no : null,
    slug: typeof raw.slug === "string" ? raw.slug : null,
    avg_service_mins:
      typeof raw.avg_service_mins === "number" ? raw.avg_service_mins : 5,
    current_token:
      typeof raw.current_token === "number" ? raw.current_token : 0,
    status:
      raw.status === "open" || raw.status === "paused" || raw.status === "closed"
        ? raw.status
        : "open",
    created_at: String(raw.created_at ?? ""),
  };
}

export function getQueueDisplayName(
  queue: Pick<Queue, "name" | "teacher_name">
): string {
  const teacher = queue.teacher_name?.trim();
  return teacher && teacher.length > 0 ? teacher : queue.name;
}

export function getQueueMetaLabel(
  queue: Pick<Queue, "department" | "room_no">
): string {
  const dept = queue.department?.trim();
  const room = queue.room_no?.trim();
  if (dept && room) return `${dept} (${room})`;
  if (dept) return dept;
  if (room) return `Room ${room}`;
  return "";
}

export function slugifyQueue(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

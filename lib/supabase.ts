import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabasePublishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

export const supabase = createClient(supabaseUrl, supabasePublishableKey);

export type QueueStatus = "open" | "paused" | "closed";
export type TokenStatus = "waiting" | "serving" | "completed" | "skipped";

export interface Queue {
  id: string;
  name: string;
  avg_service_mins: number;
  current_token: number;
  status: QueueStatus;
  admin_pin: string;
  created_at: string;
}

export interface Token {
  id: string;
  queue_id: string;
  token_number: number;
  visitor_name: string;
  status: TokenStatus;
  created_at: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

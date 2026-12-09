import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? "").trim();
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();

const hasValidUrl =
  /^https?:\/\//i.test(supabaseUrl) && !supabaseUrl.includes("YOUR-PROJECT");
const hasValidKey =
  supabaseAnonKey.length > 0 && supabaseAnonKey !== "your-anon-key";

export const isSupabaseConfigured = hasValidUrl && hasValidKey;

export const sb: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

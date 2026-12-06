import { supabase } from "@/lib/supabase";

export type CalendarTokenResult = {
  id: string;
  token: string;
  /** Chemin relatif Edge Function, ex. /functions/v1/calendar-ics?token=… */
  path: string;
  /** URL absolue à coller dans Google Calendar / Apple / Outlook */
  feedUrl: string;
};

function projectBaseUrl(): string {
  const fromEnv = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, "");
  if (fromEnv) return fromEnv;
  return "";
}

/**
 * Crée un jeton aléatoire 48 caractères hex via RPC `create_calendar_token`,
 * puis construit l’URL ICS abonnable (poll périodique côté calendrier).
 */
export async function createCalendarToken(label?: string): Promise<CalendarTokenResult> {
  if (!supabase) {
    throw new Error("Supabase n'est pas configuré.");
  }

  const { data, error } = await supabase.rpc("create_calendar_token", {
    p_label: label?.trim() ? label.trim() : null,
  });

  if (error) {
    throw new Error(error.message ?? "Impossible de générer le lien calendrier.");
  }

  const payload = data as { id?: string; token?: string; path?: string } | null;
  if (!payload?.id || !payload.token || !payload.path) {
    throw new Error("Réponse create_calendar_token invalide.");
  }

  if (!/^[a-f0-9]{48}$/i.test(payload.token)) {
    throw new Error("Le jeton généré n'a pas le format attendu (48 hex).");
  }

  const base = projectBaseUrl();
  const feedUrl = base ? `${base}${payload.path}` : payload.path;

  return {
    id: payload.id,
    token: payload.token,
    path: payload.path,
    feedUrl,
  };
}

export async function listCalendarTokens() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("calendar_sync_tokens")
    .select("id, label, created_at, revoked_at, token")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function revokeCalendarToken(id: string): Promise<void> {
  if (!supabase) throw new Error("Supabase n'est pas configuré.");
  const { error } = await supabase.rpc("revoke_calendar_token", { p_id: id });
  if (error) throw new Error(error.message);
}

export function feedUrlFromToken(token: string): string {
  const base = projectBaseUrl();
  const path = `/functions/v1/calendar-ics?token=${token}`;
  return base ? `${base}${path}` : path;
}

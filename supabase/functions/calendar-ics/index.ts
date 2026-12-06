// @ts-nocheck — Edge Function Deno (Supabase)
// Flux ICS public (abonné via URL). Google / Apple / Outlook interrogent périodiquement ce flux.
// verify_jwt = false : les apps calendrier n'envoient pas de JWT ; auth = token secret dans l'URL.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const GUADELOUPE_TZ = "America/Guadeloupe";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function parseHour(heure_rdv: string): { hour: number; minute: number } {
  const match = heure_rdv.match(/^(\d+)h(\d*)$/i);
  if (match) {
    return { hour: parseInt(match[1], 10), minute: match[2] ? parseInt(match[2], 10) : 0 };
  }
  const colon = heure_rdv.match(/^(\d{1,2}):(\d{2})$/);
  if (colon) {
    return { hour: parseInt(colon[1], 10), minute: parseInt(colon[2], 10) };
  }
  return { hour: 9, minute: 0 };
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** Format local ICS sans Z : YYYYMMDDTHHMMSS */
function toLocalIcs(dateStr: string, hour: number, minute: number): string {
  const [y, m, d] = dateStr.split("-");
  return `${y}${m}${d}T${pad(hour)}${pad(minute)}00`;
}

function addMinutes(hour: number, minute: number, durationMinutes: number) {
  const total = hour * 60 + minute + durationMinutes;
  return { hour: Math.floor(total / 60), minute: total % 60 };
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function foldLine(line: string): string {
  const max = 75;
  if (line.length <= max) return line;
  let out = line.slice(0, max);
  let rest = line.slice(max);
  while (rest.length > 0) {
    out += "\r\n " + rest.slice(0, max - 1);
    rest = rest.slice(max - 1);
  }
  return out;
}

function utcStamp(d = new Date()): string {
  return (
    d.getUTCFullYear() +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    "T" +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    "Z"
  );
}

interface BookingRow {
  id: string;
  prenom: string;
  nom: string;
  telephone?: string | null;
  email?: string | null;
  date_rdv: string;
  heure_rdv: string;
  prestation: string;
  session: string;
  statut_paiement?: string | null;
}

function buildIcs(bookings: BookingRow[], durationMinutes: number): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//KaruZen//Bookings//FR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:KaruZen RDV",
    `X-WR-TIMEZONE:${GUADELOUPE_TZ}`,
  ];

  const stamp = utcStamp();

  for (const b of bookings) {
    const { hour, minute } = parseHour(b.heure_rdv);
    const end = addMinutes(hour, minute, durationMinutes);
    const startLocal = toLocalIcs(b.date_rdv, hour, minute);
    const endLocal = toLocalIcs(b.date_rdv, end.hour, end.minute);
    const summary = escapeIcsText(`${b.prestation} – ${b.session}`);
    const description = escapeIcsText(
      `Client: ${b.prenom} ${b.nom}\nTél: ${b.telephone ?? ""}\nEmail: ${b.email ?? ""}\nPaiement: ${b.statut_paiement ?? ""}`,
    );

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:booking-${b.id}@karuzen`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART;TZID=${GUADELOUPE_TZ}:${startLocal}`);
    lines.push(`DTEND;TZID=${GUADELOUPE_TZ}:${endLocal}`);
    lines.push(foldLine(`SUMMARY:${summary}`));
    lines.push(foldLine(`DESCRIPTION:${description}`));
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "GET") {
    return new Response("Method not allowed", {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "text/plain" },
    });
  }

  const url = new URL(req.url);
  const token = (url.searchParams.get("token") ?? "").trim();
  if (!/^[a-f0-9]{48}$/i.test(token)) {
    return new Response("Unauthorized", {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "text/plain" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return new Response("Server misconfigured", {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "text/plain" },
    });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const { data: tokenRow, error: tokenErr } = await supabase
    .from("calendar_sync_tokens")
    .select("id")
    .eq("token", token)
    .is("revoked_at", null)
    .maybeSingle();

  if (tokenErr || !tokenRow) {
    return new Response("Unauthorized", {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "text/plain" },
    });
  }

  const { data: durationCfg } = await supabase
    .from("site_config")
    .select("value")
    .eq("key", "slot_duration_minutes")
    .maybeSingle();

  let durationMinutes = 60;
  if (durationCfg?.value != null) {
    const n = typeof durationCfg.value === "number" ? durationCfg.value : Number(durationCfg.value);
    if (Number.isFinite(n) && n > 0) durationMinutes = n;
  }

  const { data: bookings, error: bookingsErr } = await supabase
    .from("bookings")
    .select("id, prenom, nom, telephone, email, date_rdv, heure_rdv, prestation, session, statut_paiement")
    .gte("date_rdv", new Date().toISOString().slice(0, 10))
    .order("date_rdv", { ascending: true })
    .order("heure_rdv", { ascending: true });

  if (bookingsErr) {
    console.error(bookingsErr);
    return new Response("Failed to load bookings", {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "text/plain" },
    });
  }

  const ics = buildIcs((bookings ?? []) as BookingRow[], durationMinutes);

  return new Response(ics, {
    status: 200,
    headers: {
      ...corsHeaders,
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "no-cache, max-age=0",
      "Content-Disposition": 'inline; filename="karuzen-rdv.ics"',
    },
  });
});

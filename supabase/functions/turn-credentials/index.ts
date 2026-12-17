// NEXA — credenciales temporales de TURN para las llamadas.
//
// Las llamadas entre dos redes distintas (empresa, datos móviles, NAT
// simétrico) necesitan un servidor TURN. Aquí se piden credenciales de corta
// duración a Cloudflare Realtime TURN y se devuelven al navegador, para no
// poner nunca la clave de TURN en js/config.js.
//
// Secretos necesarios en la función:
//   TURN_KEY_ID       (TURN Token ID de Cloudflare, no la clave secreta)
//   TURN_KEY_API_TOKEN (API token con permiso Realtime)
//
// Sin esos secretos responde 503 turn_not_configured y la app sigue usando
// STUN. Documentación:
// https://developers.cloudflare.com/realtime/turn/generate-credentials/
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });

const TTL_SECONDS = 3600;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const keyId = Deno.env.get("TURN_KEY_ID");
  const apiToken = Deno.env.get("TURN_KEY_API_TOKEN");
  if (!keyId || !apiToken) {
    return json({
      error: "turn_not_configured",
      detail: "Faltan los secretos TURN_KEY_ID y TURN_KEY_API_TOKEN en la función.",
    }, 503);
  }

  // Solo personas con sesión: las credenciales de TURN son de uso interno.
  const auth = req.headers.get("Authorization") ?? "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  let userId: string | null = null;
  if (supabaseUrl && anonKey) {
    const token = auth.replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "unauthorized" }, 401);
    const sb = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
    const { data, error } = await sb.auth.getUser(token);
    if (error || !data?.user) return json({ error: "unauthorized" }, 401);
    userId = data.user.id;
  }

  const body: Record<string, unknown> = { ttl: TTL_SECONDS };
  if (userId) body.customIdentifier = userId;

  let resp: Response;
  try {
    resp = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );
  } catch (e) {
    return json({
      error: "turn_unreachable",
      detail: String(e instanceof Error ? e.message : e).slice(0, 200),
    }, 502);
  }

  if (!resp.ok) {
    const detail = (await resp.text()).slice(0, 300);
    return json({ error: "turn_provider_error", status: resp.status, detail }, 502);
  }

  const data = await resp.json().catch(() => null);
  const servers = Array.isArray(data?.iceServers) ? data.iceServers : [];
  if (!servers.length) return json({ error: "turn_empty_response" }, 502);

  return json({ iceServers: servers, ttl: TTL_SECONDS });
});

// NEXA — envío de los avisos por correo de los canales de difusión.
//
// Toma las filas de channel_email_outbox que ya tocan, resuelve el correo de
// cada suscriptor con la API de administración y lo envía con Resend. Marca el
// resultado en la misma fila. Necesita el secreto RESEND_API_KEY (y, si quieres
// otro remitente, CHANNEL_EMAIL_FROM). Sin ese secreto no envía nada y lo dice.
import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string)
  );

Deno.serve(async () => {
  const resendKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("CHANNEL_EMAIL_FROM") ?? "NEXA <no-reply@nexa.app>";

  if (!resendKey) {
    return json({
      error: "email_provider_not_configured",
      detail: "Falta el secreto RESEND_API_KEY en la función.",
    }, 503);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json({ error: "missing_service_config" }, 500);

  const sb = createClient(supabaseUrl, serviceKey);

  const { data: rows, error } = await sb
    .from("channel_email_outbox")
    .select("id,post_id,channel_id,user_id,attempts")
    .is("sent_at", null)
    .lte("send_after", new Date().toISOString())
    .order("send_after")
    .limit(50);

  if (error) return json({ error: error.message }, 500);

  let sent = 0;
  let failed = 0;

  for (const row of rows ?? []) {
    try {
      const [userRes, postRes, channelRes] = await Promise.all([
        sb.auth.admin.getUserById(row.user_id),
        sb.from("broadcast_posts").select("body").eq("id", row.post_id).maybeSingle(),
        sb.from("broadcast_channels").select("name").eq("id", row.channel_id).maybeSingle(),
      ]);

      const email = userRes?.data?.user?.email;
      if (!email) throw new Error("sin correo");
      const channelName = channelRes?.data?.name ?? "tu canal";
      const body = postRes?.data?.body ?? "";

      const html = `<div style="font-family:system-ui,sans-serif;line-height:1.5">
        <p>Hay una publicación nueva en <strong>${escapeHtml(channelName)}</strong>.</p>
        <blockquote style="border-left:3px solid #8b7cff;margin:12px 0;padding:8px 12px;color:#333">
          ${escapeHtml(body).replace(/\n/g, "<br>")}
        </blockquote>
        <p style="color:#666;font-size:13px">Recibes este aviso por estar suscrito al canal. Puedes dejar de seguirlo desde NEXA.</p>
      </div>`;

      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [email],
          subject: `Nueva publicación en ${channelName}`,
          html,
        }),
      });

      if (!resp.ok) throw new Error(`proveedor ${resp.status}`);

      await sb.from("channel_email_outbox")
        .update({ sent_at: new Date().toISOString(), attempts: (row.attempts ?? 0) + 1, last_error: null })
        .eq("id", row.id);
      sent++;
    } catch (e) {
      failed++;
      await sb.from("channel_email_outbox")
        .update({
          attempts: (row.attempts ?? 0) + 1,
          last_error: String(e instanceof Error ? e.message : e).slice(0, 500),
        })
        .eq("id", row.id);
    }
  }

  return json({ sent, failed, taken: (rows ?? []).length });
});

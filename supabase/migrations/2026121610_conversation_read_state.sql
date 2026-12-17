-- 2026121610_conversation_read_state.sql
-- Estado de lectura por miembro, para los no leídos de cada grupo.
--
-- Los mensajes directos ya saben si están leídos con messages.read_at, porque
-- hay un solo destinatario. En un grupo hay varios lectores, así que la marca
-- va en la membresía: conversation_members.last_read_at.
--
-- Un mensaje de grupo está sin leer para alguien cuando su created_at es
-- posterior a su last_read_at y no lo escribió esa misma persona.
--
-- Solo se permite que cada miembro escriba su propia marca: el permiso es de
-- columna (update (last_read_at)) y la política exige user_id = auth.uid(),
-- así que nadie puede alterar el rol ni la marca de otra persona.

alter table public.conversation_members
  add column if not exists last_read_at timestamptz not null default now();

drop policy if exists conversation_members_update_read on public.conversation_members;

create policy conversation_members_update_read on public.conversation_members
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke update on public.conversation_members from anon, authenticated;
grant update (last_read_at) on public.conversation_members to authenticated;

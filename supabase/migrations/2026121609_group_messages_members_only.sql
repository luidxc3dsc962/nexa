-- 2026121609_group_messages_members_only.sql
-- Cierra un hueco de la política de lectura de mensajes de grupo.
--
-- messages_read dejaba leer siempre los mensajes propios
-- ((select auth.uid()) in (sender_id, receiver_id)). En un grupo eso significa
-- que quien sale del grupo, o a quien el dueño expulsa, seguía leyendo los
-- mensajes que había escrito, y la app le mostraría una conversación fantasma.
-- Comprobado: tras borrar su membresía, la cuenta seguía recibiendo su mensaje
-- del grupo con HTTP 200.
--
-- Ahora los mensajes de grupo exigen pertenencia vigente, sin excepción para el
-- autor. Los mensajes 1:1 mantienen la regla de siempre (remitente o
-- destinatario), así que nada cambia para los mensajes directos.

drop policy if exists messages_read on public.messages;

create policy messages_read on public.messages
  for select to authenticated
  using (
    (conversation_id is null and (select auth.uid()) in (sender_id, receiver_id))
    or (conversation_id is not null and public.is_conversation_member(conversation_id))
  );

-- 2026121611_group_unread_count.sql
-- Cuenta total de mensajes de grupo sin leer para quien llama.
--
-- Hace falta para el contador del menú de mensajes: los mensajes directos se
-- cuentan con messages.read_at, pero en los grupos la marca es por miembro
-- (conversation_members.last_read_at) y cada grupo puede tener una fecha
-- distinta, algo que PostgREST no puede comparar fila a fila desde el cliente.
--
-- SECURITY INVOKER: se ejecuta con los permisos de quien llama, así que RLS
-- sigue aplicando y solo cuenta mensajes de grupos a los que pertenece.
-- Devuelve 0 a quien no tiene sesión.

create or replace function public.group_unread_count()
returns integer
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(count(*), 0)::int
  from public.messages msg
  join public.conversation_members m
    on m.conversation_id = msg.conversation_id
  where m.user_id = (select auth.uid())
    and msg.sender_id <> (select auth.uid())
    and msg.created_at > m.last_read_at;
$$;

revoke execute on function public.group_unread_count() from public, anon;
grant execute on function public.group_unread_count() to authenticated;

-- 2026121608_conversations_read_returning.sql
-- Corrige el mismo patrón de fallo que la migración 2026121602 con las historias.
--
-- conversations_read comprobaba solo la pertenencia (is_conversation_member).
-- El alta del grupo la hace un disparador AFTER INSERT, que se ejecuta después
-- de calcular el RETURNING; al insertar con "returning" desde la app
-- (PostgREST con return=representation) la fila todavía no tenía membresía y la
-- política devolvía 42501 new row violates row-level security policy.
-- Comprobado: el insert sin returning devolvía 201 y con returning 42501.
--
-- El creador puede leer siempre su propio grupo, así que la política lo incluye
-- de forma explícita y el RETURNING funciona sin depender del disparador.

drop policy if exists conversations_read on public.conversations;

create policy conversations_read on public.conversations
  for select to authenticated
  using (created_by = (select auth.uid()) or public.is_conversation_member(id));

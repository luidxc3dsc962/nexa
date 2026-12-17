-- =====================================================================
-- NEXA — fotos, videos, audios y archivos en el chat (directo y de grupo)
-- =====================================================================
-- Qué añade:
--   * Columnas de adjunto en public.messages.
--   * El cuerpo del mensaje puede ir vacío si hay adjunto (sigue limitado a
--     2000 caracteres).
--   * Un bucket privado "chat" con RLS: solo los dos participantes de un chat
--     directo o los miembros del grupo pueden subir y firmar sus archivos.
--
-- Los archivos NO son públicos: la app los pide con enlaces firmados de una
-- hora (createSignedUrls), así que una URL filtrada deja de servir.
--
-- No borra datos ni cambia mensajes existentes.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Columnas de adjunto
-- ---------------------------------------------------------------------
alter table public.messages add column if not exists attachment_path  text;
alter table public.messages add column if not exists attachment_type  text;
alter table public.messages add column if not exists attachment_name  text;
alter table public.messages add column if not exists attachment_mime  text;
alter table public.messages add column if not exists attachment_bytes bigint;

alter table public.messages alter column body set default '';

-- El cuerpo puede quedar vacío solo cuando el mensaje lleva adjunto.
alter table public.messages drop constraint if exists messages_body_check;
alter table public.messages add constraint messages_body_check check (
  char_length(body) <= 2000
  and (char_length(body) >= 1 or attachment_path is not null)
);

alter table public.messages drop constraint if exists messages_attachment_type_check;
alter table public.messages add constraint messages_attachment_type_check check (
  attachment_type is null or attachment_type in ('image', 'video', 'audio', 'file')
);

alter table public.messages drop constraint if exists messages_attachment_name_check;
alter table public.messages add constraint messages_attachment_name_check check (
  attachment_name is null or char_length(attachment_name) <= 200
);

create index if not exists messages_attachment_idx
  on public.messages (attachment_path)
  where attachment_path is not null;

-- ---------------------------------------------------------------------
-- 2. Bucket privado "chat"
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('chat', 'chat', false, 26214400)
on conflict (id) do update set public = false, file_size_limit = 26214400;

-- ---------------------------------------------------------------------
-- 3. Quién puede tocar un archivo de chat
-- ---------------------------------------------------------------------
-- Rutas:
--   d/<uuid_menor>_<uuid_mayor>/<archivo>   chat directo
--   g/<conversation_id>/<archivo>            chat de grupo
create or replace function public.can_use_chat_file(obj_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  parts text[];
  kind  text;
  key   text;
  me    uuid := (select auth.uid());
begin
  if me is null then return false; end if;
  parts := storage.foldername(obj_name);
  if parts is null or array_length(parts, 1) < 2 then return false; end if;
  kind := parts[1];
  key  := parts[2];

  if kind = 'd' then
    return me::text = split_part(key, '_', 1) or me::text = split_part(key, '_', 2);
  end if;

  if kind = 'g' then
    return exists (
      select 1 from public.conversation_members m
      where m.conversation_id::text = key and m.user_id = me
    );
  end if;

  return false;
exception when others then
  return false;
end $$;

revoke execute on function public.can_use_chat_file(text) from public, anon;
grant execute on function public.can_use_chat_file(text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Políticas del bucket
-- ---------------------------------------------------------------------
drop policy if exists "chat_files_read"   on storage.objects;
drop policy if exists "chat_files_insert" on storage.objects;

create policy "chat_files_read" on storage.objects
  for select to authenticated
  using (bucket_id = 'chat' and public.can_use_chat_file(name));

create policy "chat_files_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'chat' and public.can_use_chat_file(name));

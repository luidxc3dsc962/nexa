-- 2026121805_notes_music_group_photos.sql
-- Música en las notas y foto de perfil para los grupos.
--
-- 1) user_notes gana una columna jsonb "music" con el mismo formato que usa una
--    historia (provider, título, artista, preview...). No se suben archivos de
--    audio: la música de una nota se elige del catálogo o con un enlace.
-- 2) conversations gana "avatar_path" y se permite al dueño actualizarlo.
--    La imagen vive en el bucket privado "groups", en una carpeta por
--    conversación; solo los miembros pueden firmar la lectura y solo el dueño
--    puede subir, reemplazar o borrar.

alter table public.user_notes add column if not exists music jsonb;

alter table public.conversations add column if not exists avatar_path text;
grant update (avatar_path) on public.conversations to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('groups', 'groups', false, 10485760)
on conflict (id) do update set public = false;

create or replace function public.can_view_group_object(obj_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  sid uuid;
begin
  begin
    sid := (storage.foldername(obj_name))[1]::uuid;
  exception when others then
    return false;
  end;
  return public.is_conversation_member(sid);
end $$;

create or replace function public.can_manage_group_object(obj_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  sid uuid;
begin
  begin
    sid := (storage.foldername(obj_name))[1]::uuid;
  exception when others then
    return false;
  end;
  return public.is_conversation_owner(sid);
end $$;

revoke execute on function public.can_view_group_object(text) from public, anon;
revoke execute on function public.can_manage_group_object(text) from public, anon;
grant execute on function public.can_view_group_object(text) to authenticated;
grant execute on function public.can_manage_group_object(text) to authenticated;

drop policy if exists "groups_media_read"   on storage.objects;
drop policy if exists "groups_media_insert" on storage.objects;
drop policy if exists "groups_media_update" on storage.objects;
drop policy if exists "groups_media_delete" on storage.objects;

create policy "groups_media_read" on storage.objects for select to authenticated
  using (bucket_id = 'groups' and public.can_view_group_object(name));

create policy "groups_media_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'groups' and public.can_manage_group_object(name));

create policy "groups_media_update" on storage.objects for update to authenticated
  using (bucket_id = 'groups' and public.can_manage_group_object(name))
  with check (bucket_id = 'groups' and public.can_manage_group_object(name));

create policy "groups_media_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'groups' and public.can_manage_group_object(name));

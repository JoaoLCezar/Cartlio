-- Keep R2 reserved in the schema until its full upload lifecycle is enabled.
do $$
begin
  if exists (select 1 from public.upload_sessions where storage_provider <> 'supabase')
    or exists (select 1 from public.photos where storage_provider <> 'supabase') then
    raise exception 'R2_PROVIDER_DATA_PRESENT';
  end if;
end;
$$;

alter table public.upload_sessions
  drop constraint if exists upload_sessions_storage_provider_check,
  add constraint upload_sessions_storage_provider_check check (storage_provider = 'supabase');

alter table public.photos
  drop constraint if exists photos_storage_provider_check,
  add constraint photos_storage_provider_check check (storage_provider = 'supabase');

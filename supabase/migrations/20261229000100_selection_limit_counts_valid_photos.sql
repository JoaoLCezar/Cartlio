-- The selection limit and the returned count must match what the client sees:
-- only photos that are ready and not pending deletion. Stale rows (a photo the
-- photographer deleted or that is being reprocessed) no longer consume the limit.
-- The rows themselves are kept, so a photo that becomes ready again is still selected.
create function private.gallery_selection_valid_count(p_share_id uuid, p_tenant_id uuid, p_gallery_id uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer
    from public.gallery_selection_items i
    join public.photos p on p.id = i.photo_id and p.tenant_id = p_tenant_id and p.gallery_id = p_gallery_id
      and p.processing_status = 'ready' and p.deletion_requested_at is null
    where i.share_id = p_share_id;
$$;
revoke all on function private.gallery_selection_valid_count(uuid, uuid, uuid) from public, anon, authenticated, service_role;

create or replace function public.set_gallery_selection(
  p_token text,
  p_photo_id uuid,
  p_selected boolean,
  p_access_token text default null
)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_share public.gallery_shares%rowtype;
  v_photo public.photos%rowtype;
  v_count integer;
  v_retry_after integer;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' or p_photo_id is null or p_selected is null then
    raise exception 'SELECTION_INVALID' using errcode = '22023';
  end if;
  select * into v_share from public.gallery_shares s
    where s.token_hash = extensions.digest(p_token, 'sha256') for update;
  if not found or v_share.revoked_at is not null or v_share.expires_at <= clock_timestamp()
    or not exists (select 1 from public.galleries g where g.tenant_id = v_share.tenant_id
      and g.id = v_share.gallery_id and g.status = 'published') then
    raise exception 'SHARE_INACTIVE' using errcode = '42501';
  end if;
  if not private.gallery_share_pin_authorized(v_share.id, p_access_token) then return -1; end if;
  if v_share.share_mode <> 'selection' then
    raise exception 'SELECTION_MODE_DISABLED' using errcode = '42501';
  end if;
  if v_share.submitted_at is not null then raise exception 'SELECTION_SUBMITTED' using errcode = '42501'; end if;

  v_retry_after := private.consume_gallery_selection_write_limit(v_share.id);
  if v_retry_after > 0 then
    raise exception 'SELECTION_RATE_LIMITED' using errcode = 'PT429', detail = v_retry_after::text;
  end if;

  if p_selected then
    select * into v_photo from public.photos p where p.tenant_id = v_share.tenant_id
      and p.gallery_id = v_share.gallery_id and p.id = p_photo_id
      and p.processing_status = 'ready' and p.deletion_requested_at is null;
    if not found then raise exception 'PHOTO_NOT_SELECTABLE' using errcode = '42501'; end if;
    v_count := private.gallery_selection_valid_count(v_share.id, v_share.tenant_id, v_share.gallery_id);
    if v_count >= v_share.selection_limit and not exists (
      select 1 from public.gallery_selection_items i where i.share_id = v_share.id and i.photo_id = p_photo_id
    ) then
      raise exception 'SELECTION_LIMIT' using errcode = '22023';
    end if;
    insert into public.gallery_selection_items (share_id, photo_id, original_filename)
      values (v_share.id, v_photo.id, v_photo.original_filename) on conflict do nothing;
  else
    delete from public.gallery_selection_items i where i.share_id = v_share.id and i.photo_id = p_photo_id;
  end if;
  return private.gallery_selection_valid_count(v_share.id, v_share.tenant_id, v_share.gallery_id);
end;
$$;
revoke all on function public.set_gallery_selection(text, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.set_gallery_selection(text, uuid, boolean, text) to anon, authenticated;

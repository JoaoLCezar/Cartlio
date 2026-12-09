-- The maintenance worker must be able to close R2 reservations on its own.
-- The existing finish function requires the original uploader to still be a
-- tenant member, so uploads of removed members stayed held forever, and direct
-- uploads with an issued PUT URL had no closing path at all.
--
-- Both functions are service_role only and never touch storage: the caller has
-- to prove closure and object absence first, and the database enforces the time
-- windows so a bug in the worker cannot release quota early.

-- Closes a multipart cancellation without a human actor. An upload whose
-- provider ID was never recorded has no URL or part ever issued (part URLs need
-- the recorded ID), so it can never produce an original; it is closed only after
-- a settle window, and the caller has verified the destination is absent.
create function public.finish_r2_multipart_cancellation_worker(
  p_tenant_id uuid, p_gallery_id uuid, p_upload_id uuid,
  p_upload_closed boolean, p_object_absent boolean
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_session public.upload_sessions%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'UPLOAD_RECONCILIATION_DENIED' using errcode = '42501';
  end if;
  perform 1 from public.tenants where id = p_tenant_id for update;
  perform 1 from public.galleries where id = p_gallery_id and tenant_id = p_tenant_id for share;
  if not found then raise exception 'UPLOAD_NOT_FOUND'; end if;
  select * into v_session from public.upload_sessions
    where id = p_upload_id and tenant_id = p_tenant_id and gallery_id = p_gallery_id for update;
  if not found or v_session.state = 'canceled' then return true; end if;
  if v_session.storage_provider <> 'r2' then raise exception 'UPLOAD_PROVIDER_UNSUPPORTED'; end if;
  if v_session.state <> 'canceling' or v_session.r2_multipart_state is distinct from 'canceling' then return false; end if;
  if p_upload_closed is distinct from true or p_object_absent is distinct from true then return false; end if;
  if v_session.r2_multipart_upload_id is null
    and coalesce(v_session.r2_multipart_started_at, v_session.created_at) > clock_timestamp() - interval '5 minutes' then
    return false;
  end if;

  update public.upload_sessions set state = 'canceled', r2_multipart_state = null,
    r2_multipart_upload_id = null, r2_multipart_started_at = null, r2_multipart_claimed_at = null
    where id = v_session.id;
  return true;
end;
$$;
revoke all on function public.finish_r2_multipart_cancellation_worker(uuid, uuid, uuid, boolean, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.finish_r2_multipart_cancellation_worker(uuid, uuid, uuid, boolean, boolean) to service_role;

-- Closes a direct upload whose PUT URL was issued. Signed URLs never outlive the
-- reservation expiry, so after expires_at plus a settle window no new PUT can
-- start; the caller has verified that the object is absent (or deleted it).
create function public.finish_r2_direct_upload_cancellation_worker(
  p_tenant_id uuid, p_gallery_id uuid, p_upload_id uuid, p_object_absent boolean
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_session public.upload_sessions%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'UPLOAD_RECONCILIATION_DENIED' using errcode = '42501';
  end if;
  perform 1 from public.tenants where id = p_tenant_id for update;
  perform 1 from public.galleries where id = p_gallery_id and tenant_id = p_tenant_id for share;
  if not found then raise exception 'UPLOAD_NOT_FOUND'; end if;
  select * into v_session from public.upload_sessions
    where id = p_upload_id and tenant_id = p_tenant_id and gallery_id = p_gallery_id for update;
  if not found or v_session.state = 'canceled' then return true; end if;
  if v_session.storage_provider <> 'r2' then raise exception 'UPLOAD_PROVIDER_UNSUPPORTED'; end if;
  if v_session.state <> 'canceling' or v_session.r2_multipart_state is not null
    or v_session.r2_multipart_upload_id is not null or v_session.r2_put_authorized_at is null then
    return false;
  end if;
  if p_object_absent is distinct from true then return false; end if;
  if v_session.expires_at + interval '10 minutes' > clock_timestamp() then return false; end if;

  update public.upload_sessions set state = 'canceled' where id = v_session.id;
  return true;
end;
$$;
revoke all on function public.finish_r2_direct_upload_cancellation_worker(uuid, uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.finish_r2_direct_upload_cancellation_worker(uuid, uuid, uuid, boolean) to service_role;

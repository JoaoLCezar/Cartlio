-- An issued PUT URL may finish a request after its expiration time. Therefore
-- cancellation holds the reservation once direct-write authorization exists.
create function public.begin_r2_direct_upload_cancellation(
  p_actor_id uuid, p_tenant_id uuid, p_gallery_id uuid, p_upload_id uuid
)
returns public.upload_sessions language plpgsql security definer set search_path = '' as $$
declare v_session public.upload_sessions%rowtype;
begin
  perform private.assert_r2_multipart_actor(p_actor_id, p_tenant_id);
  perform 1 from public.tenants where id = p_tenant_id for update;
  perform 1 from public.galleries where id = p_gallery_id and tenant_id = p_tenant_id for share;
  if not found then raise exception 'UPLOAD_NOT_FOUND'; end if;
  select * into v_session from public.upload_sessions
    where id = p_upload_id and tenant_id = p_tenant_id and gallery_id = p_gallery_id for update;
  if not found then raise exception 'UPLOAD_NOT_FOUND'; end if;
  if v_session.storage_provider <> 'r2' then raise exception 'UPLOAD_PROVIDER_UNSUPPORTED'; end if;
  if v_session.state = 'completed' then raise exception 'UPLOAD_COMPLETED'; end if;
  if v_session.state = 'canceled' then return v_session; end if;
  if v_session.r2_multipart_state is not null or v_session.r2_multipart_upload_id is not null then
    raise exception 'R2_MULTIPART_OPERATION_IN_PROGRESS';
  end if;
  if v_session.state not in ('reserved', 'canceling') then raise exception 'UPLOAD_CLOSED'; end if;

  if v_session.r2_put_authorized_at is null then
    update public.upload_sessions set state = 'canceled' where id = v_session.id returning * into v_session;
    return v_session;
  end if;

  update public.upload_sessions set state = 'canceling'
    where id = v_session.id returning * into v_session;
  return v_session;
end;
$$;
revoke all on function public.begin_r2_direct_upload_cancellation(uuid, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.begin_r2_direct_upload_cancellation(uuid, uuid, uuid, uuid) to service_role;

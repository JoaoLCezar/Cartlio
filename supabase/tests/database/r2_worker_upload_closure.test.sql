begin;
select no_plan();

insert into auth.users (id, instance_id, aud, role, email) values
  ('38383838-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'r2-worker-owner@quadrics.test'),
  ('38383838-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'r2-worker-removed@quadrics.test');
insert into public.tenants (id, slug, name, created_by) values
  ('38383838-0000-4000-8000-000000000003', 'r2-worker-closure', 'R2 worker closure', '38383838-0000-4000-8000-000000000001');
insert into public.tenant_members (tenant_id, user_id, role) values
  ('38383838-0000-4000-8000-000000000003', '38383838-0000-4000-8000-000000000001', 'owner');
insert into public.galleries (id, tenant_id, title, slug) values
  ('38383838-0000-4000-8000-000000000004', '38383838-0000-4000-8000-000000000003', 'Worker closure', 'worker-closure');

select ok(not has_function_privilege('authenticated',
  'public.finish_r2_multipart_cancellation_worker(uuid,uuid,uuid,boolean,boolean)', 'EXECUTE'),
  'Browser sessions cannot run the worker multipart closure');
select ok(not has_function_privilege('anon',
  'public.finish_r2_direct_upload_cancellation_worker(uuid,uuid,uuid,boolean)', 'EXECUTE'),
  'Anonymous visitors cannot run the worker direct closure');

alter table public.upload_sessions drop constraint upload_sessions_storage_provider_check;
-- Sessions 5 (recorded ID) and 6 (unrecorded ID) belong to a user who is no longer a member.
-- Session 7 is a direct upload with an issued PUT URL.
insert into public.upload_sessions (
  id, tenant_id, gallery_id, object_path, original_filename, content_type, byte_size,
  created_by, storage_provider, r2_put_authorized_at
) values
  ('38383838-0000-4000-8000-000000000005', '38383838-0000-4000-8000-000000000003', '38383838-0000-4000-8000-000000000004',
   '38383838-0000-4000-8000-000000000003/38383838-0000-4000-8000-000000000004/38383838-0000-4000-8000-000000000005.png',
   'recorded.png', 'image/png', 128, '38383838-0000-4000-8000-000000000002', 'r2', null),
  ('38383838-0000-4000-8000-000000000006', '38383838-0000-4000-8000-000000000003', '38383838-0000-4000-8000-000000000004',
   '38383838-0000-4000-8000-000000000003/38383838-0000-4000-8000-000000000004/38383838-0000-4000-8000-000000000006.png',
   'unrecorded.png', 'image/png', 128, '38383838-0000-4000-8000-000000000002', 'r2', null),
  ('38383838-0000-4000-8000-000000000007', '38383838-0000-4000-8000-000000000003', '38383838-0000-4000-8000-000000000004',
   '38383838-0000-4000-8000-000000000003/38383838-0000-4000-8000-000000000004/38383838-0000-4000-8000-000000000007.png',
   'direct.png', 'image/png', 128, '38383838-0000-4000-8000-000000000002', 'r2', clock_timestamp());

update public.upload_sessions set state = 'canceling', r2_multipart_state = 'canceling',
  r2_multipart_upload_id = 'multipart-recorded', r2_multipart_started_at = clock_timestamp() - interval '1 hour'
  where id = '38383838-0000-4000-8000-000000000005';
update public.upload_sessions set state = 'canceling', r2_multipart_state = 'canceling',
  r2_multipart_started_at = clock_timestamp() - interval '1 minute'
  where id = '38383838-0000-4000-8000-000000000006';
update public.upload_sessions set state = 'canceling' where id = '38383838-0000-4000-8000-000000000007';

create function pg_temp.finish_multipart(upload_id uuid, closed boolean default true, absent boolean default true)
returns boolean language sql as $$
  select public.finish_r2_multipart_cancellation_worker('38383838-0000-4000-8000-000000000003',
    '38383838-0000-4000-8000-000000000004', upload_id, closed, absent);
$$;
create function pg_temp.finish_direct(upload_id uuid, absent boolean default true)
returns boolean language sql as $$
  select public.finish_r2_direct_upload_cancellation_worker('38383838-0000-4000-8000-000000000003',
    '38383838-0000-4000-8000-000000000004', upload_id, absent);
$$;
create function pg_temp.state_of(upload_id uuid) returns text language sql as $$
  select state from public.upload_sessions where id = upload_id;
$$;

set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select throws_ok($$select pg_temp.finish_multipart('38383838-0000-4000-8000-000000000005')$$,
  '42501', 'permission denied for function finish_r2_multipart_cancellation_worker',
  'A signed-in user cannot call the worker multipart closure');

set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);

select is(pg_temp.finish_multipart('38383838-0000-4000-8000-000000000005', false, true), false,
  'Multipart closure is refused if the abort was not confirmed');
select is(pg_temp.finish_multipart('38383838-0000-4000-8000-000000000005', true, false), false,
  'Multipart closure is refused if the destination object was not verified absent');
select is(pg_temp.state_of('38383838-0000-4000-8000-000000000005'), 'canceling',
  'Refused closures keep the reservation');
select is(pg_temp.finish_multipart('38383838-0000-4000-8000-000000000005'), true,
  'The worker closes a verified multipart cancellation without a tenant-member actor');
select is(pg_temp.state_of('38383838-0000-4000-8000-000000000005'), 'canceled',
  'The reservation of a removed member is released');
select is(pg_temp.finish_multipart('38383838-0000-4000-8000-000000000005'), true,
  'Closing an already canceled reservation is idempotent');

select is(pg_temp.finish_multipart('38383838-0000-4000-8000-000000000006'), false,
  'An unrecorded multipart start is held inside its settle window');
reset role;
update public.upload_sessions set r2_multipart_started_at = clock_timestamp() - interval '10 minutes'
  where id = '38383838-0000-4000-8000-000000000006';
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select is(pg_temp.finish_multipart('38383838-0000-4000-8000-000000000006'), true,
  'An unrecorded multipart start is closed after its settle window');
select is(pg_temp.state_of('38383838-0000-4000-8000-000000000006'), 'canceled',
  'The unrecorded multipart reservation is released');

select is(pg_temp.finish_direct('38383838-0000-4000-8000-000000000007'), false,
  'A direct upload is held while its signed URL could still be used');
reset role;
update public.upload_sessions set expires_at = clock_timestamp() - interval '5 minutes'
  where id = '38383838-0000-4000-8000-000000000007';
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select is(pg_temp.finish_direct('38383838-0000-4000-8000-000000000007'), false,
  'A direct upload is held inside the settle window after expiry');
reset role;
update public.upload_sessions set expires_at = clock_timestamp() - interval '11 minutes'
  where id = '38383838-0000-4000-8000-000000000007';
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select is(pg_temp.finish_direct('38383838-0000-4000-8000-000000000007', false), false,
  'A direct upload is held while the object is not verified absent');
select is(pg_temp.finish_direct('38383838-0000-4000-8000-000000000007'), true,
  'A direct upload is closed after expiry, settle window and verified absence');
select is(pg_temp.state_of('38383838-0000-4000-8000-000000000007'), 'canceled',
  'The direct upload reservation is released');

select * from finish();
rollback;

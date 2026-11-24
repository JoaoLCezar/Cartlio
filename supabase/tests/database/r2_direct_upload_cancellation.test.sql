begin;
select no_plan();

insert into auth.users (id, instance_id, aud, role, email) values
  ('37373737-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'r2-direct-owner@quadrics.test'),
  ('37373737-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'r2-direct-outsider@quadrics.test');
insert into public.tenants (id, slug, name, created_by) values
  ('37373737-0000-4000-8000-000000000003', 'r2-direct-cancel', 'R2 direct cancel', '37373737-0000-4000-8000-000000000001');
insert into public.tenant_members (tenant_id, user_id, role) values
  ('37373737-0000-4000-8000-000000000003', '37373737-0000-4000-8000-000000000001', 'owner');
insert into public.galleries (id, tenant_id, title, slug) values
  ('37373737-0000-4000-8000-000000000004', '37373737-0000-4000-8000-000000000003', 'Direct cancel', 'direct-cancel');

select ok(not has_function_privilege('authenticated',
  'public.begin_r2_direct_upload_cancellation(uuid,uuid,uuid,uuid)', 'EXECUTE'),
  'Browser sessions cannot begin privileged R2 direct cancellation');

alter table public.upload_sessions drop constraint upload_sessions_storage_provider_check;
insert into public.upload_sessions (
  id, tenant_id, gallery_id, object_path, original_filename, content_type, byte_size,
  created_by, storage_provider, r2_put_authorized_at
) values
  ('37373737-0000-4000-8000-000000000005', '37373737-0000-4000-8000-000000000003', '37373737-0000-4000-8000-000000000004',
   '37373737-0000-4000-8000-000000000003/37373737-0000-4000-8000-000000000004/37373737-0000-4000-8000-000000000005.png',
   'never-issued.png', 'image/png', 128, '37373737-0000-4000-8000-000000000001', 'r2', null),
  ('37373737-0000-4000-8000-000000000006', '37373737-0000-4000-8000-000000000003', '37373737-0000-4000-8000-000000000004',
   '37373737-0000-4000-8000-000000000003/37373737-0000-4000-8000-000000000004/37373737-0000-4000-8000-000000000006.png',
   'issued.png', 'image/png', 128, '37373737-0000-4000-8000-000000000001', 'r2', clock_timestamp());

create function pg_temp.begin_direct_cancel(upload_id uuid, actor uuid default '37373737-0000-4000-8000-000000000001')
returns public.upload_sessions language sql as $$
  select public.begin_r2_direct_upload_cancellation(actor,
    '37373737-0000-4000-8000-000000000003', '37373737-0000-4000-8000-000000000004', upload_id);
$$;

set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select is((pg_temp.begin_direct_cancel('37373737-0000-4000-8000-000000000005')).state,
  'canceled', 'A reservation without an issued URL can be canceled immediately');
select is((pg_temp.begin_direct_cancel('37373737-0000-4000-8000-000000000006')).state,
  'canceling', 'An issued URL keeps the reservation held');
select throws_ok($$select pg_temp.begin_direct_cancel('37373737-0000-4000-8000-000000000006',
  '37373737-0000-4000-8000-000000000002')$$, '42501', 'UPLOAD_CONFIRMATION_DENIED',
  'A nonmember cannot cancel an R2 reservation');
select throws_ok($$select public.prepare_r2_upload_put(
  '37373737-0000-4000-8000-000000000001', '37373737-0000-4000-8000-000000000003',
  '37373737-0000-4000-8000-000000000004', '37373737-0000-4000-8000-000000000006')$$,
  'P0001', 'UPLOAD_CLOSED', 'A canceling direct upload cannot receive another signed URL');
select is((select reserved_bytes from public.upload_sessions where id = '37373737-0000-4000-8000-000000000006'),
  52428800::bigint, 'The authorized direct upload keeps its quota reservation');
select is(public.reconcile_r2_upload_reservations('37373737-0000-4000-8000-000000000003'),
  '{"examined":0,"cleaned":0,"held":1}'::jsonb,
  'Maintenance preserves an authorized direct upload whose in-flight PUT cannot be revoked');

select * from finish();
rollback;

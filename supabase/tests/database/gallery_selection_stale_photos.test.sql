begin;
select no_plan();
insert into auth.users (id, instance_id, aud, role, email) values
('77770000-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'stale-selection@cartlio.test');
insert into public.tenants (id, slug, name, created_by) values
('77770000-3333-4333-8333-333333333333', 'stale-selection', 'Stale Selection', '77770000-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into public.tenant_members (tenant_id, user_id, role) values
('77770000-3333-4333-8333-333333333333', '77770000-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'owner');
insert into public.galleries (id, tenant_id, title, slug, status) values
('77770000-0000-4000-8000-000000000001', '77770000-3333-4333-8333-333333333333', 'Stale gallery', 'stale', 'published');
insert into public.photos (id, tenant_id, gallery_id, object_path, original_filename, content_type, byte_size, created_by, processing_status) values
('77770000-0000-4000-8000-000000000101', '77770000-3333-4333-8333-333333333333', '77770000-0000-4000-8000-000000000001', '77770000-3333-4333-8333-333333333333/77770000-0000-4000-8000-000000000001/77770000-0000-4000-8000-000000000101.png', 'one.png', 'image/png', 128, '77770000-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ready'),
('77770000-0000-4000-8000-000000000102', '77770000-3333-4333-8333-333333333333', '77770000-0000-4000-8000-000000000001', '77770000-3333-4333-8333-333333333333/77770000-0000-4000-8000-000000000001/77770000-0000-4000-8000-000000000102.png', 'two.png', 'image/png', 128, '77770000-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ready'),
('77770000-0000-4000-8000-000000000103', '77770000-3333-4333-8333-333333333333', '77770000-0000-4000-8000-000000000001', '77770000-3333-4333-8333-333333333333/77770000-0000-4000-8000-000000000001/77770000-0000-4000-8000-000000000103.png', 'three.png', 'image/png', 128, '77770000-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ready');

set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '77770000-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.stale_token', public.create_gallery_share('77770000-3333-4333-8333-333333333333', '77770000-0000-4000-8000-000000000001', now() + interval '7 days', 2), true);

set local role anon;
select set_config('request.jwt.claim.role', 'anon', true);
select is(public.set_gallery_selection(current_setting('test.stale_token'), '77770000-0000-4000-8000-000000000101', true), 1, 'First photo is selected');
select is(public.set_gallery_selection(current_setting('test.stale_token'), '77770000-0000-4000-8000-000000000102', true), 2, 'Second photo reaches the limit');
select throws_ok($$select public.set_gallery_selection(current_setting('test.stale_token'), '77770000-0000-4000-8000-000000000103', true)$$,
  '22023', 'SELECTION_LIMIT', 'A third photo is refused while both selections are valid');

reset role;
update public.photos set deletion_requested_at = now() where id = '77770000-0000-4000-8000-000000000102';
set local role anon;
select set_config('request.jwt.claim.role', 'anon', true);
select is((public.get_shared_gallery(current_setting('test.stale_token'))->>'selected_count')::integer, 1, 'The client already sees only one valid selection');
select is(public.set_gallery_selection(current_setting('test.stale_token'), '77770000-0000-4000-8000-000000000103', true), 2,
  'A deleted photo no longer consumes the limit and the returned count matches what the client sees');
select is((public.get_shared_gallery(current_setting('test.stale_token'))->>'selected_count')::integer, 2, 'Visible count agrees with the value returned by the write');
select throws_ok($$select public.set_gallery_selection(current_setting('test.stale_token'), '77770000-0000-4000-8000-000000000102', true)$$,
  '42501', 'PHOTO_NOT_SELECTABLE', 'A deleted photo cannot be selected again');

reset role;
update public.photos set deletion_requested_at = null where id = '77770000-0000-4000-8000-000000000102';
set local role anon;
select set_config('request.jwt.claim.role', 'anon', true);
select is(public.set_gallery_selection(current_setting('test.stale_token'), '77770000-0000-4000-8000-000000000101', true), 3,
  'Idempotent re-selection returns the real count after the photo becomes valid again');
select * from finish();
rollback;

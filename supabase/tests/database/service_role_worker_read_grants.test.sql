begin;
select no_plan();
select ok(has_table_privilege('service_role', 'public.photos', 'SELECT'), 'service_role can read photos for the maintenance worker');
select ok(has_table_privilege('service_role', 'public.upload_sessions', 'SELECT'), 'service_role can read upload_sessions for the maintenance worker');
select ok(has_table_privilege('service_role', 'public.tenants', 'SELECT'), 'service_role can read tenants for the maintenance worker');
select ok(not has_table_privilege('anon', 'public.photos', 'SELECT'), 'anon still cannot read photos');
select ok(not has_table_privilege('anon', 'public.upload_sessions', 'SELECT'), 'anon still cannot read upload_sessions');
select * from finish();
rollback;

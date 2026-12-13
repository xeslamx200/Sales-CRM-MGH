-- Ready messages (migration 1037): managers write, every member of the company reads, other companies see nothing.
begin;
select tests.logout();
create temp table r (q uuid, q2 uuid);
insert into r default values;
grant all on r to public;

-- nobody writes the table directly, not even an admin
select tests.login('admin_a');
select tests.throws($q$insert into public.quick_replies (company_id, title, body) values (tests.ref('alpha'), 'direct', 'x')$q$, 'permission denied', 'no direct insert');

-- a manager creates one: text only, then one with a file
select tests.login('mgr_a');
update r set q = public.save_quick_reply(null, tests.ref('alpha'), '  Course info  ', 'Hello {{name}}, here is the course.', '[]'::jsonb, true);
select tests.eq((select title from public.quick_replies where id = (select q from r)), 'Course info', 'the title is trimmed');
update r set q2 = public.save_quick_reply(null, tests.ref('alpha'), 'Axes', '',
  jsonb_build_array(jsonb_build_object('storage_path', 'quick-replies/' || tests.ref('alpha') || '/abc123/axes.jpg', 'mime_type', 'image/jpeg', 'filename', 'axes.jpg', 'size', 1000)), true);
select tests.eq((select jsonb_array_length(attachments) from public.quick_replies where id = (select q2 from r)), 1, 'a file-only message is allowed');

-- validation
select tests.throws($q$select public.save_quick_reply(null, tests.ref('alpha'), 'course info', 'dup', '[]'::jsonb, true)$q$, 'quick_reply.title_taken', 'the title is unique in the company, case aside');
select tests.throws($q$select public.save_quick_reply(null, tests.ref('alpha'), 'Empty', '   ', '[]'::jsonb, true)$q$, 'quick_reply.empty', 'needs text or a file');
select tests.throws($q$select public.save_quick_reply(null, tests.ref('alpha'), 'Bad path', 'x',
  jsonb_build_array(jsonb_build_object('storage_path', 'quick-replies/' || tests.ref('beta') || '/abc/x.jpg', 'mime_type', 'image/jpeg', 'filename', 'x.jpg', 'size', 10)), true)$q$,
  'quick_reply.invalid_attachment', 'a file under another company''s folder is refused');
select tests.throws($q$select public.save_quick_reply(null, tests.ref('alpha'), 'Bad path 2', 'x',
  jsonb_build_array(jsonb_build_object('storage_path', 'outbound/abc/def/x.jpg', 'mime_type', 'image/jpeg', 'filename', 'x.jpg', 'size', 10)), true)$q$,
  'quick_reply.invalid_attachment', 'and so is one outside the quick-replies folder');

-- the other company's manager cannot touch it
select tests.login('admin_b');
select tests.eq((select count(*) from public.quick_replies), 0::bigint, 'another company sees nothing');
select tests.throws($q$select public.save_quick_reply((select q from r), null, 'Hijack', 'x', '[]'::jsonb, true)$q$, 'auth.forbidden', 'and cannot edit it');
select tests.throws($q$select public.delete_quick_reply((select q from r))$q$, 'auth.forbidden', 'or delete it');

-- a salesperson reads the active ones but can neither write nor see the switched-off ones
select tests.login('mgr_a');
select public.save_quick_reply((select q2 from r), null, 'Axes', '', (select attachments from public.quick_replies where id = (select q2 from r)), false);
select tests.login('agent_a1');
select tests.eq((select count(*) from public.quick_replies), 1::bigint, 'a salesperson sees only the active one');
select tests.throws($q$select public.save_quick_reply(null, tests.ref('alpha'), 'Mine', 'x', '[]'::jsonb, true)$q$, 'auth.forbidden', 'and cannot create');
select tests.throws($q$select public.delete_quick_reply((select q from r))$q$, 'auth.forbidden', 'or delete');

-- a manager sees both, edits, and deletes (the files come back to be removed from Storage)
select tests.login('mgr_a');
select tests.eq((select count(*) from public.quick_replies), 2::bigint, 'a manager sees the switched-off one too');
select public.save_quick_reply((select q from r), null, 'Course info', 'Updated text', '[]'::jsonb, true);
select tests.eq((select body from public.quick_replies where id = (select q from r)), 'Updated text', 'edit works');
select tests.eq((select jsonb_array_length(public.delete_quick_reply((select q2 from r)))), 1, 'delete returns the files');
select tests.eq((select count(*) from public.quick_replies), 1::bigint, 'and removes the row');
select tests.logout();
select tests.eq((select count(*) from public.audit_logs where action like 'quick_reply.%'), 5::bigint, 'every change is audited (2 created, 1 deactivated, 1 updated, 1 deleted)');

-- where the text goes (1039)
select tests.eq((select text_position from public.quick_replies where id = (select q from r)), 'caption', 'the text rides under the first file unless told otherwise');
select tests.login('mgr_a');
select public.save_quick_reply((select q from r), null, 'Course info', 'Updated text', '[]'::jsonb, true, 'after');
select public.save_quick_reply((select q from r), null, 'Course info', 'Updated text', '[]'::jsonb, true);
select tests.eq((select text_position from public.quick_replies where id = (select q from r)), 'after', 'the position is saved, and kept when not given');
select tests.throws($q$select public.save_quick_reply((select q from r), null, 'Course info', 'x', '[]'::jsonb, true, 'middle')$q$, 'quick_reply.invalid', 'only the three positions');
select tests.logout();
rollback;

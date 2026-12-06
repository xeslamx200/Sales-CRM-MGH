-- Video messages through queue_outbound (migration 1029): accepted with or without a caption, inside the 24-hour window only, the file must belong to the conversation.
begin;
select tests.service();
select * from public.ingest_whatsapp_message('PNID_ALPHA', 'wamid.VID1', '97455554050', 'Video Fresh', 'text', 'hello', null, now() - interval '1 hour');
select * from public.ingest_whatsapp_message('PNID_ALPHA', 'wamid.VID2', '97455554051', 'Video Stale', 'text', 'hello', null, now() - interval '3 days');
select tests.logout();
insert into tests.refs select 'vid_fresh', id from public.conversations where customer_wa_id = '97455554050';
insert into tests.refs select 'vid_stale', id from public.conversations where customer_wa_id = '97455554051';

select tests.login('agent_a1');
select tests.lives(format($q$select * from public.queue_outbound(%L::uuid, gen_random_uuid(), 'video', 'the workshop intro',
  jsonb_build_object('storage_path', 'outbound/%s/abc123/intro.mp4', 'mime_type', 'video/mp4', 'filename', 'intro.mp4', 'size', 900000))$q$,
  tests.ref('vid_fresh'), tests.ref('vid_fresh')), 'a video with a caption is queued');
select tests.lives(format($q$select * from public.queue_outbound(%L::uuid, gen_random_uuid(), 'video', null,
  jsonb_build_object('storage_path', 'outbound/%s/abc124/clip.mp4', 'mime_type', 'video/mp4', 'filename', 'clip.mp4', 'size', 500000))$q$,
  tests.ref('vid_fresh'), tests.ref('vid_fresh')), 'and one without a caption');
select tests.eq((select count(*) from public.messages where conversation_id = tests.ref('vid_fresh') and direction = 'outbound' and message_type = 'video' and status = 'queued'), 2::bigint,
  'both are stored as queued video messages');
select tests.eq((select media ->> 'mime_type' from public.messages where conversation_id = tests.ref('vid_fresh') and body = 'the workshop intro'), 'video/mp4', 'with their file');
select tests.throws(format($q$select * from public.queue_outbound(%L::uuid, gen_random_uuid(), 'video', null,
  jsonb_build_object('storage_path', 'outbound/%s/abc125/clip.mp4', 'mime_type', 'video/mp4', 'filename', 'clip.mp4', 'size', 500000))$q$,
  tests.ref('vid_stale'), tests.ref('vid_stale')), 'whatsapp.outside_service_window', 'after 24 hours only a template may be sent, video included');
select tests.throws(format($q$select * from public.queue_outbound(%L::uuid, gen_random_uuid(), 'video', null,
  jsonb_build_object('storage_path', 'outbound/%s/abc126/clip.mp4', 'mime_type', 'video/mp4', 'filename', 'clip.mp4', 'size', 500000))$q$,
  tests.ref('vid_fresh'), tests.ref('vid_stale')), 'message.invalid_media', 'the file must belong to this conversation');
select tests.throws($q$select * from public.queue_outbound(null, gen_random_uuid(), 'sticker', null, null)$q$, 'message.invalid_body', 'other types are still refused');
select tests.logout();
rollback;

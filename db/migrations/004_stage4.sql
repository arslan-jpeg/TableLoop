-- Stage 4: reminders, birthday gifts, opt-outs, message wording and recovery.
-- Business dates use the demo clock (app_now). Retries and leases use real time (now).

alter table guests add column lang text not null default 'en', add column joined_on date not null default app_today();
update guests g set joined_on = (g.created_at at time zone coalesce((select timezone from locations l where l.business_id = g.business_id order by name limit 1), 'Asia/Karachi'))::date;

-- Birthday gifts are rewards too, one for each year.
alter table rewards drop constraint rewards_kind_check, add constraint rewards_kind_check check (kind in ('welcome','birthday'));
alter table rewards add column occurrence int not null default 0, alter column claimed_seating_id drop not null;
alter table rewards drop constraint rewards_business_id_guest_id_kind_key, add constraint one_reward_per_occurrence unique (guest_id, kind, occurrence);
alter table rewards add check ((kind = 'welcome') = (claimed_seating_id is not null)), add check ((kind = 'birthday') = (occurrence > 0));

create table campaign_settings (
  business_id uuid primary key references businesses(id),
  welcome_on boolean not null default true, birthday_on boolean not null default true, feedback_on boolean not null default true,
  birthday_cap_minor int not null default 50000 check (birthday_cap_minor > 0),
  from_hour int not null default 10 check (from_hour between 0 and 23), to_hour int not null default 18 check (to_hour between 1 and 24), check (to_hour > from_hour),
  gap_hours int not null default 48 check (gap_hours between 1 and 720), per_week int not null default 2 check (per_week between 1 and 7),
  -- Estimates. Confirm the provider's real prices before going live.
  whatsapp_cost_minor int not null default 1500 check (whatsapp_cost_minor >= 0), email_cost_minor int not null default 50 check (email_cost_minor >= 0),
  month_cap_minor int not null default 200000 check (month_cap_minor >= 0)
);
create table message_templates (
  business_id uuid not null references businesses(id), kind text not null check (kind in ('welcome_reminder','birthday','feedback')), lang text not null,
  body text not null, approved boolean not null default false, primary key (business_id, kind, lang)
);

-- Written in the same transaction as the change it describes, so an event is never lost or invented.
create table outbox_events (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id),
  type text not null check (type in ('reward.issued','visit.completed','welcome.redeemed')), subject_id uuid not null, schema_version int not null default 1,
  occurred_at timestamptz not null default app_now(), attempts int not null default 0, next_try timestamptz not null default now(), done_at timestamptz, failed_at timestamptz,
  unique (type, subject_id)
);
create index outbox_open on outbox_events(business_id, next_try) where done_at is null and failed_at is null;

create table jobs (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, guest_id uuid not null,
  kind text not null check (kind in ('welcome_reminder','birthday','feedback')), key text not null, subject_id uuid not null,
  channel text check (channel in ('whatsapp','email')),
  status text not null default 'waiting' check (status in ('waiting','sending','sent','skipped','failed')), reason text not null default '',
  due_at timestamptz not null, expires_at timestamptz not null, next_try timestamptz not null default now(), attempts int not null default 0,
  created_at timestamptz not null default app_now(), updated_at timestamptz not null default app_now(),
  unique (business_id, key), unique (id, business_id), foreign key (guest_id, business_id) references guests(id, business_id)
);
create index jobs_due on jobs(business_id, status, due_at);
create table deliveries (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, job_id uuid not null unique, guest_id uuid not null,
  channel text not null check (channel in ('whatsapp','email')), masked text not null,
  status text not null check (status in ('sending','unknown','sent','delivered','read','failed')), provider_id text unique,
  cost_minor int not null, lease_until timestamptz not null, checks int not null default 0, sent_at timestamptz not null default app_now(),
  unique (id, business_id), foreign key (job_id, business_id) references jobs(id, business_id), foreign key (guest_id, business_id) references guests(id, business_id)
);
create index deliveries_guest on deliveries(guest_id, sent_at);
create table provider_callbacks (
  business_id uuid not null references businesses(id), callback_id text not null, received_at timestamptz not null default now(), primary key (business_id, callback_id)
);
create table incidents (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id), key text not null, message text not null,
  times int not null default 1, first_at timestamptz not null default now(), last_at timestamptz not null default now(), resolved_at timestamptz
);
create unique index one_open_incident on incidents(business_id, key) where resolved_at is null;
create table worker_heartbeat (id int primary key check (id = 1), at timestamptz not null);
grant select on worker_heartbeat to tableloop_app;

alter table mock_messages add column delivery_id uuid unique;

-- Rewards claimed before this update also get their reminder.
insert into outbox_events(business_id, type, subject_id, occurred_at) select business_id, 'reward.issued', id, issued_at from rewards where status <> 'redeemed';

do $$
declare t text;
begin
  foreach t in array array['campaign_settings','message_templates','outbox_events','jobs','deliveries','provider_callbacks','incidents'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I using (business_id = nullif(current_setting(''app.business_id'', true), '''')::uuid) with check (business_id = nullif(current_setting(''app.business_id'', true), '''')::uuid)', t);
    execute format('grant select, insert, update on %I to tableloop_app', t);
  end loop;
end $$;

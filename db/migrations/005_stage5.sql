-- Stage 5: bring a friend, reports, plans and usage, translations, setup guide, guest data requests.

/* ---------- Bring a friend ---------- */
alter table loyalty_settings add column referral_on boolean not null default true,
  add column referral_percent int not null default 10 check (referral_percent between 1 and 50), add column referral_days int not null default 30 check (referral_days between 1 and 365);
-- One invitation for each used welcome reward. The terms are copied, so later setting changes do not affect it.
create table invitations (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, inviter_id uuid not null, source_reward_id uuid not null unique,
  code_lookup text not null unique, code_enc text not null, percent int not null check (percent between 1 and 50),
  status text not null default 'open' check (status in ('open','accepted','converted','refunded','revoked')),
  friend_id uuid, accepted_at timestamptz, converted_at timestamptz, created_at timestamptz not null default app_now(), expires_at timestamptz not null,
  unique (id, business_id), check (friend_id <> inviter_id), check (status in ('open','revoked') or friend_id is not null), check ((status in ('converted','refunded')) = (converted_at is not null)),
  foreign key (inviter_id, business_id) references guests(id, business_id), foreign key (friend_id, business_id) references guests(id, business_id),
  foreign key (source_reward_id, business_id) references rewards(id, business_id)
);
create unique index one_referral_per_friend on invitations(friend_id) where friend_id is not null;
create index invitations_inviter on invitations(inviter_id);

do $$
declare c text;
begin
  select conname into strict c from pg_constraint where conrelid = 'benefit_holds'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%reward_id IS NULL%item_id IS NULL%';
  execute format('alter table benefit_holds drop constraint %I', c);
end $$;
alter table benefit_holds add column invitation_id uuid, add column percent int,
  add constraint one_source check (num_nonnulls(reward_id, item_id, invitation_id) = 1), add constraint invitation_percent check ((invitation_id is null) = (percent is null)),
  add foreign key (invitation_id, business_id) references invitations(id, business_id);
create unique index one_hold_per_invited on benefit_holds(invitation_id, guest_id) where status <> 'released';

alter table campaign_settings add column referral_on boolean not null default true;
alter table jobs drop constraint jobs_kind_check, add constraint jobs_kind_check check (kind in ('welcome_reminder','birthday','feedback','referral'));
alter table message_templates drop constraint message_templates_kind_check, add constraint message_templates_kind_check check (kind in ('welcome_reminder','birthday','feedback','referral'));
-- Opt-outs are counted in reports by business date. The latest choice is still found by id.
alter table consent_events alter column created_at set default app_now();

/* ---------- Plans and usage ---------- */
alter table businesses add column paid_until date,
  add column order_until date; -- while suspended, phone ordering keeps working up to and including this day
alter table subscription_payments add column months int not null default 1 check (months between 1 and 36), add column covers_to date;
create function service_open(b businesses) returns boolean language sql stable as
  $$ select b.status <> 'suspended' or coalesce(b.order_until >= (now() at time zone 'Asia/Karachi')::date, false) $$;
-- The operator may look at a restaurant's screens for a short time, with a reason the owner can read. It never allows changes.
create table support_access (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id), user_id uuid not null references users(id),
  reason text not null check (length(reason) between 5 and 200), started_at timestamptz not null default now(), expires_at timestamptz not null, ended_at timestamptz
);
alter table support_access enable row level security;
create table platform_settings (id int primary key check (id = 1), costs jsonb not null default '{}');
alter table platform_settings enable row level security;

/* ---------- Translations ---------- */
alter table translations add column approved boolean not null default true;
create table ui_texts (
  business_id uuid not null references businesses(id), lang text not null, key text not null, text text not null, approved boolean not null default false,
  primary key (business_id, lang, key)
);

/* ---------- Setup guide and guest data requests ---------- */
alter table locations add column setup_done text[] not null default '{}';
update locations l set setup_done = '{hidden}' where exists (select 1 from dishes d where d.business_id = l.business_id);
alter table guests add column deleted_at timestamptz;

do $$
declare t text;
begin
  foreach t in array array['invitations','ui_texts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I using (business_id = nullif(current_setting(''app.business_id'', true), '''')::uuid) with check (business_id = nullif(current_setting(''app.business_id'', true), '''')::uuid)', t);
    execute format('grant select, insert, update on %I to tableloop_app', t);
  end loop;
end $$;
grant delete on ui_texts, verified_contacts, verification_attempts, mock_messages, wallet_sessions to tableloop_app;
grant select (guest_id, business_id) on wallet_sessions to tableloop_app;
grant update (guest_id) on guest_sessions to tableloop_app;

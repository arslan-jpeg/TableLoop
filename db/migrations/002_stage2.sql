-- Stage 2: verified guests, welcome reward, points, feedback and the demo clock.

-- The demo clock moves business dates only. Sign-in, codes and security always use real time.
alter table locations add column clock_offset_min int not null default 0;
create function app_now() returns timestamptz language sql stable as
  $$ select now() + make_interval(mins => coalesce((select clock_offset_min from locations order by name limit 1), 0)) $$;
create function app_today() returns date language sql stable as
  $$ select (app_now() at time zone coalesce((select timezone from locations order by name limit 1), 'Asia/Karachi'))::date $$;

alter table seatings add column local_date date;
update seatings s set local_date = (s.created_at at time zone l.timezone)::date from tables t join locations l on l.id = t.location_id where t.id = s.table_id;
alter table seatings alter column local_date set default app_today(), alter column local_date set not null;

alter table categories add column kind text not null default 'other' check (kind in ('starter','main','other'));
update categories set kind = 'starter' where name = 'Starters';
update categories set kind = 'main' where name in ('Grill', 'Mains');

create table loyalty_settings (
  business_id uuid primary key references businesses(id),
  welcome_on boolean not null default true, welcome_cap_minor int not null default 80000 check (welcome_cap_minor > 0),
  welcome_hours int not null default 336 check (welcome_hours between 24 and 2160), email_claims boolean not null default false,
  points_on boolean not null default true, points_per_visit int not null default 10 check (points_per_visit between 0 and 10000),
  welcome_bonus int not null default 5 check (welcome_bonus between 0 and 10000), review_url text not null default ''
);
create table guests (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id), first_name text not null,
  birth_month int check (birth_month between 1 and 12), birth_day int check (birth_day between 1 and 31),
  created_at timestamptz not null default now(), unique (id, business_id)
);
create table verified_contacts (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, guest_id uuid not null, kind text not null check (kind in ('phone','email')),
  lookup text not null, value_enc text not null, masked text not null, verified_at timestamptz not null default now(),
  unique (business_id, kind, lookup), foreign key (guest_id, business_id) references guests(id, business_id)
);
create table verification_attempts (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id), guest_session_id uuid not null,
  kind text not null check (kind in ('phone','email')), lookup text not null, value_enc text not null, masked text not null,
  code_hash text not null, tries int not null default 0, expires_at timestamptz not null, used_at timestamptz, created_at timestamptz not null default now(),
  foreign key (guest_session_id, business_id) references guest_sessions(id, business_id)
);
create index verification_recent on verification_attempts(business_id, lookup, created_at);
create table consent_events (
  id bigint generated always as identity primary key, business_id uuid not null, guest_id uuid not null, channel text not null check (channel in ('whatsapp','email')),
  granted boolean not null, wording text not null, created_at timestamptz not null default now(), foreign key (guest_id, business_id) references guests(id, business_id)
);
create table wallet_sessions (
  token_hash text primary key, business_id uuid not null, guest_id uuid not null, expires_at timestamptz not null, created_at timestamptz not null default now(),
  foreign key (guest_id, business_id) references guests(id, business_id)
);
alter table guest_sessions add column guest_id uuid, add foreign key (guest_id, business_id) references guests(id, business_id);

alter table checks add column guest_id uuid, add foreign key (guest_id, business_id) references guests(id, business_id);

create table visits (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, guest_id uuid not null, seating_id uuid not null, check_id uuid not null,
  local_date date not null default app_today(), completed_at timestamptz, refunded_at timestamptz,
  unique (guest_id, seating_id), unique (id, business_id), foreign key (guest_id, business_id) references guests(id, business_id),
  foreign key (seating_id, business_id) references seatings(id, business_id), foreign key (check_id, business_id) references checks(id, business_id)
);
create table rewards (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, guest_id uuid not null, kind text not null default 'welcome' check (kind = 'welcome'),
  status text not null default 'pending' check (status in ('pending','active','redeemed')), code_lookup text not null, code_enc text not null,
  cap_minor int not null, claimed_seating_id uuid not null, issued_on date not null default app_today(), issued_at timestamptz not null default app_now(),
  expires_at timestamptz not null, activated_by uuid, unique (business_id, guest_id, kind), unique (business_id, code_lookup), unique (id, business_id),
  foreign key (guest_id, business_id) references guests(id, business_id), foreign key (claimed_seating_id, business_id) references seatings(id, business_id)
);
create table points_catalog_items (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, dish_id uuid not null, points int not null check (points > 0),
  daily_limit int check (daily_limit > 0), active boolean not null default true, unique (id, business_id), unique (dish_id),
  foreign key (dish_id, business_id) references dishes(id, business_id)
);
-- A hold promises a reward or points item to one table until the bill is paid or the table closes.
create table benefit_holds (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, guest_id uuid not null, seating_id uuid not null,
  reward_id uuid, item_id uuid, dish_id uuid, points int not null default 0 check (points >= 0), cap_minor int,
  status text not null default 'held' check (status in ('held','committed','released')),
  line_id uuid, amount_minor int not null default 0 check (amount_minor >= 0), check_id uuid,
  local_date date not null default app_today(), created_at timestamptz not null default now(),
  check ((reward_id is null) <> (item_id is null)), check (status <> 'committed' or (line_id is not null and amount_minor > 0 and check_id is not null)),
  unique (id, business_id), foreign key (guest_id, business_id) references guests(id, business_id), foreign key (seating_id, business_id) references seatings(id, business_id),
  foreign key (reward_id, business_id) references rewards(id, business_id), foreign key (item_id, business_id) references points_catalog_items(id, business_id),
  foreign key (line_id, business_id) references order_lines(id, business_id), foreign key (check_id, business_id) references checks(id, business_id)
);
create unique index one_hold_per_reward on benefit_holds(reward_id) where status <> 'released';
create unique index no_stacking on benefit_holds(guest_id, seating_id) where status <> 'released';
create index holds_seating on benefit_holds(seating_id);
create table loyalty_entries (
  id bigint generated always as identity primary key, business_id uuid not null, guest_id uuid not null, points int not null check (points <> 0),
  source text not null, source_id uuid not null, note text not null default '', by_user uuid, created_at timestamptz not null default app_now(),
  unique (source, source_id), foreign key (guest_id, business_id) references guests(id, business_id)
);
create index ledger_guest on loyalty_entries(guest_id);

create table feedback (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, seating_id uuid not null, guest_session_id uuid not null unique,
  rating int not null check (rating between 1 and 5), comment text not null default '', handled boolean not null default false, created_at timestamptz not null default app_now(),
  foreign key (seating_id, business_id) references seatings(id, business_id), foreign key (guest_session_id, business_id) references guest_sessions(id, business_id)
);
create table review_clicks (
  guest_session_id uuid primary key, business_id uuid not null, created_at timestamptz not null default app_now(),
  foreign key (guest_session_id, business_id) references guest_sessions(id, business_id)
);
-- Practice inbox. Only the mock sender writes message text here.
create table mock_messages (
  id bigint generated always as identity primary key, business_id uuid not null references businesses(id), channel text not null, masked text not null,
  kind text not null, body text not null, created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['loyalty_settings','guests','verified_contacts','verification_attempts','consent_events','wallet_sessions','visits','rewards',
    'points_catalog_items','benefit_holds','loyalty_entries','feedback','review_clicks','mock_messages'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I using (business_id = nullif(current_setting(''app.business_id'', true), '''')::uuid) with check (business_id = nullif(current_setting(''app.business_id'', true), '''')::uuid)', t);
  end loop;
end $$;
grant select, insert, update on loyalty_settings, guests, verified_contacts, verification_attempts, visits, rewards, points_catalog_items, benefit_holds, feedback to tableloop_app;
grant select, insert on consent_events, loyalty_entries, review_clicks, mock_messages to tableloop_app;
grant insert on wallet_sessions to tableloop_app;

-- Money is stored in minor units (paisa). Times are UTC.
create table plans (
  id text primary key, name text not null, price_minor int not null check (price_minor >= 0), max_tables int not null check (max_tables > 0)
);
create table businesses (
  id uuid primary key default gen_random_uuid(), name text not null, city text not null default '',
  status text not null default 'trial' check (status in ('trial','active','suspended')),
  plan_id text not null references plans(id), trial_ends date, created_at timestamptz not null default now()
);
create table subscription_payments (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id),
  amount_minor int not null check (amount_minor > 0), method text not null, note text not null default '',
  recorded_by uuid not null, created_at timestamptz not null default now()
);
create table users (
  id uuid primary key default gen_random_uuid(), business_id uuid references businesses(id),
  name text not null, email text unique, pw_hash text, pin_hash text,
  role text not null check (role in ('platform','owner','manager','cashier','waiter','kitchen')),
  active boolean not null default true, created_at timestamptz not null default now(),
  check ((role = 'platform') = (business_id is null))
);
create table sessions (
  token_hash text primary key, user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null, created_at timestamptz not null default now()
);
create table staff_devices (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id),
  token_hash text not null unique, label text not null, active boolean not null default true, created_at timestamptz not null default now()
);

create table locations (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id),
  name text not null, address text not null default '', phone text not null default '',
  timezone text not null default 'Asia/Karachi', currency text not null default 'PKR',
  languages text[] not null default '{en,ur}', pos_mode text not null default 'companion' check (pos_mode in ('companion','standalone')),
  service_fee_bp int not null default 0 check (service_fee_bp between 0 and 5000),
  accepting_orders boolean not null default true, next_order_no int not null default 1, unique (id, business_id)
);
create table tax_rates (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, location_id uuid not null,
  payment_type text not null check (payment_type in ('cash','card','wallet','bank')),
  rate_bp int not null check (rate_bp between 0 and 10000), effective_from date not null,
  unique (location_id, payment_type, effective_from), foreign key (location_id, business_id) references locations(id, business_id)
);
create table tables (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, location_id uuid not null,
  label text not null, token text not null unique, active boolean not null default true,
  unique (location_id, label), unique (id, business_id), foreign key (location_id, business_id) references locations(id, business_id)
);
create table seatings (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, table_id uuid not null,
  status text not null default 'requested' check (status in ('requested','open','closed')),
  created_at timestamptz not null default now(), opened_at timestamptz, closed_at timestamptz,
  close_reason text, unique (id, business_id), foreign key (table_id, business_id) references tables(id, business_id)
);
create unique index one_live_seating on seatings(table_id) where status <> 'closed';
create table guest_sessions (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, seating_id uuid not null,
  token_hash text not null unique, label text not null, expires_at timestamptz not null, created_at timestamptz not null default now(),
  unique (id, business_id), foreign key (seating_id, business_id) references seatings(id, business_id)
);

create table categories (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, location_id uuid not null,
  name text not null, sort int not null default 0, unique (id, business_id),
  foreign key (location_id, business_id) references locations(id, business_id)
);
create table dishes (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, category_id uuid not null,
  name text not null, description text not null default '', price_minor int not null check (price_minor >= 0),
  emoji text not null default '🍽️', tags text[] not null default '{}', available boolean not null default true,
  archived boolean not null default false, sort int not null default 0,
  allergens text[] not null default '{}', cross_contact text[] not null default '{}', free_from text[] not null default '{}',
  recipe_version int not null default 1, approved_version int, approved_by uuid references users(id), approved_at timestamptz,
  unique (id, business_id), foreign key (category_id, business_id) references categories(id, business_id)
);
create table modifier_groups (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, dish_id uuid not null,
  name text not null, min_pick int not null default 0, max_pick int not null default 1, sort int not null default 0,
  check (min_pick >= 0 and max_pick >= min_pick), unique (id, business_id),
  foreign key (dish_id, business_id) references dishes(id, business_id)
);
create table modifier_options (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, group_id uuid not null,
  name text not null, price_minor int not null default 0 check (price_minor >= 0), available boolean not null default true,
  allergens text[] not null default '{}', sort int not null default 0,
  foreign key (group_id, business_id) references modifier_groups(id, business_id)
);
create table translations (
  business_id uuid not null references businesses(id), entity_id uuid not null, lang text not null,
  name text not null, description text not null default '', primary key (entity_id, lang)
);

create table orders (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, location_id uuid not null,
  seating_id uuid not null, guest_session_id uuid, number int not null,
  status text not null default 'submitted' check (status in ('submitted','accepted','preparing','ready','served','rejected','cancelled')),
  note text not null default '', allergy_note text not null default '', idem_key text not null, payload_hash text not null,
  reason text, pos_entered_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (guest_session_id, idem_key), unique (location_id, number), unique (id, business_id),
  foreign key (seating_id, business_id) references seatings(id, business_id),
  foreign key (guest_session_id, business_id) references guest_sessions(id, business_id),
  foreign key (location_id, business_id) references locations(id, business_id)
);
create index orders_live on orders(business_id, status, created_at);
create index orders_seating on orders(seating_id);
create table order_lines (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, order_id uuid not null, dish_id uuid not null,
  name text not null, options jsonb not null default '[]', unit_minor int not null check (unit_minor >= 0),
  qty int not null check (qty between 1 and 50), total_minor int not null check (total_minor = unit_minor * qty), sort int not null default 0,
  unique (id, business_id), foreign key (order_id, business_id) references orders(id, business_id), foreign key (dish_id, business_id) references dishes(id, business_id)
);
create index order_lines_order on order_lines(order_id);
create table order_transitions (
  id bigint generated always as identity primary key, business_id uuid not null, order_id uuid not null,
  from_status text, to_status text not null, by_user uuid, reason text, created_at timestamptz not null default now(),
  foreign key (order_id, business_id) references orders(id, business_id)
);

create table checks (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, seating_id uuid not null, label text not null,
  status text not null default 'open' check (status in ('open','paid','refunded')),
  subtotal_minor int, fee_minor int, tax_bp int, tax_minor int, total_minor int, tip_minor int not null default 0,
  payment_type text check (payment_type in ('cash','card','wallet','bank')), pos_invoice text, pos_total_minor int,
  cashier_id uuid, paid_at timestamptz, created_at timestamptz not null default now(),
  check (status = 'open' or (paid_at is not null and payment_type is not null and total_minor = subtotal_minor + fee_minor + tax_minor)),
  unique (id, business_id), foreign key (seating_id, business_id) references seatings(id, business_id)
);
create index checks_seating on checks(seating_id);
create index checks_paid on checks(business_id, paid_at);
create table check_allocations (
  business_id uuid not null, check_id uuid not null, line_id uuid not null, amount_minor int not null check (amount_minor >= 0),
  primary key (check_id, line_id), foreign key (check_id, business_id) references checks(id, business_id) on delete cascade,
  foreign key (line_id, business_id) references order_lines(id, business_id)
);
create index alloc_line on check_allocations(line_id);
create function enforce_allocation() returns trigger language plpgsql as $$
begin
  if (select coalesce(sum(amount_minor),0) from check_allocations where line_id = new.line_id)
     > (select total_minor from order_lines where id = new.line_id) then
    raise exception 'allocation exceeds line total';
  end if;
  return null;
end $$;
create constraint trigger allocation_limit after insert or update on check_allocations
  deferrable initially deferred for each row execute function enforce_allocation();
create table refunds (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, check_id uuid not null unique,
  amount_minor int not null, reason text not null, by_user uuid not null, created_at timestamptz not null default now(),
  foreign key (check_id, business_id) references checks(id, business_id)
);
create table cash_closings (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id),
  day date not null, expected_minor int not null, counted_minor int not null check (counted_minor >= 0), by_user uuid not null, created_at timestamptz not null default now()
);
create table assistance_requests (
  id uuid primary key default gen_random_uuid(), business_id uuid not null, seating_id uuid not null, guest_session_id uuid,
  kind text not null check (kind in ('help','allergy','bill','split')), message text not null default '',
  status text not null default 'open' check (status in ('open','done')), created_at timestamptz not null default now(), done_at timestamptz,
  foreign key (seating_id, business_id) references seatings(id, business_id)
);
create table audit_log (
  id bigint generated always as identity primary key, business_id uuid, user_id uuid, action text not null,
  detail jsonb not null default '{}', created_at timestamptz not null default now()
);

-- The web app connects as tableloop_app, which can only see the restaurant set for the transaction.
do $$
declare t text;
begin
  foreach t in array array['locations','tax_rates','tables','seatings','guest_sessions','categories','dishes','modifier_groups','modifier_options',
    'translations','orders','order_lines','order_transitions','checks','check_allocations','refunds','cash_closings','assistance_requests','audit_log','users','staff_devices'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I using (business_id = nullif(current_setting(''app.business_id'', true), '''')::uuid) with check (business_id = nullif(current_setting(''app.business_id'', true), '''')::uuid)', t);
  end loop;
  alter table businesses enable row level security;
  create policy tenant on businesses for select using (id = nullif(current_setting('app.business_id', true), '')::uuid);
end $$;
grant usage on schema public to tableloop_app;
grant select, insert, update, delete on locations, tax_rates, tables, seatings, guest_sessions, categories, dishes, modifier_groups, modifier_options,
  translations, orders, order_lines, checks, check_allocations, assistance_requests to tableloop_app;
grant select, insert on order_transitions, refunds, cash_closings, audit_log to tableloop_app;
grant select on businesses to tableloop_app;
grant select (id, business_id, name, email, role, active) on users to tableloop_app;
grant select (id, business_id, label, active, created_at) on staff_devices to tableloop_app;

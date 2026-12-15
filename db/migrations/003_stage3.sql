-- Stage 3: optional AI help for menu questions, with a monthly limit per restaurant.
-- 0 means off. Only the platform operator can change it, because the platform pays for it.
alter table businesses add column ai_cap_cents int not null default 0 check (ai_cap_cents between 0 and 100000);
-- Languages whose allergen wording a fluent person has checked. Others show the English statement.
alter table locations add column allergen_langs text[] not null default '{}';
create table ai_usage (
  business_id uuid not null references businesses(id), month date not null,
  questions int not null default 0, failures int not null default 0,
  input_tokens bigint not null default 0, output_tokens bigint not null default 0,
  cost_micro bigint not null default 0, -- millionths of a US dollar
  primary key (business_id, month)
);
alter table ai_usage enable row level security;
create policy tenant on ai_usage using (business_id = nullif(current_setting('app.business_id', true), '')::uuid) with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);
grant select, insert, update on ai_usage to tableloop_app;

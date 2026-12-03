alter table public.companies
  add column if not exists storage_folder_name text;

update public.companies
set storage_folder_name = coalesce(
  nullif(
    btrim(
      left(
        regexp_replace(lower(coalesce(name, '')), '[^a-z0-9]+', '-', 'g'),
        100
      ),
      '-'
    ),
    ''
  ),
  'company'
) || '--' || id::text
where storage_folder_name is null or btrim(storage_folder_name) = '';

alter table public.companies
  alter column storage_folder_name set not null;

create unique index if not exists companies_storage_folder_name_key
  on public.companies (storage_folder_name);

create or replace function public.set_company_storage_folder_name()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  company_slug text;
begin
  if tg_op = 'UPDATE' then
    new.storage_folder_name := old.storage_folder_name;
    return new;
  end if;

  company_slug := btrim(
    left(
      regexp_replace(lower(coalesce(new.name, '')), '[^a-z0-9]+', '-', 'g'),
      100
    ),
    '-'
  );
  if company_slug = '' then
    company_slug := 'company';
  end if;

  new.storage_folder_name := company_slug || '--' || new.id::text;
  return new;
end;
$$;

revoke all on function public.set_company_storage_folder_name() from PUBLIC, anon, authenticated;

drop trigger if exists companies_set_storage_folder_name on public.companies;
create trigger companies_set_storage_folder_name
before insert or update of storage_folder_name on public.companies
for each row
execute function public.set_company_storage_folder_name();

comment on column public.companies.storage_folder_name is
  'Stable readable directory name used for the company root on InterServer FTP.';
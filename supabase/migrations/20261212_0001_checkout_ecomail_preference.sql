begin;

alter table public."order" add column checkout_ecomail_allowed boolean;

create function public.place_checkout_order(payload jsonb, ecomail_allowed boolean)
returns text
language plpgsql
set search_path = ''
as $$
declare
  order_number text;
begin
  order_number := public.place_order(payload);

  update public."order"
     set checkout_ecomail_allowed = coalesce(ecomail_allowed, false)
   where number = order_number;

  return order_number;
end;
$$;

revoke all on function public.place_checkout_order(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.place_checkout_order(jsonb, boolean) to service_role;

commit;

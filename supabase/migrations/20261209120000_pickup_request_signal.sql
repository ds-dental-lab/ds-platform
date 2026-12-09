-- =========================================================
-- 수거 요청 — 치과가 누르고, 센터가 배송 업체를 부릅니다 (2026-12-09)
--
-- ★ 왜: 수거는 치과기공물 전문 배송 업체가 다닙니다. 치과는 그 업체에 직접
--   신청하지 못하고 센터를 거칩니다. 그래서 치과가 "가지러 와 주세요" 를
--   누르면 센터에 신호가 서고, 센터가 업체 앱에 신청한 뒤 '업체 신청함' 을
--   찍습니다. (나중에 업체와 연동하면 이 단계가 자동이 됩니다.)
--
-- 넷을 합니다.
--   ① 주문 없이 만든 수거는 받는 곳을 센터로 채웁니다 — 안 그러면 아무도 못 닫습니다
--   ② 센터가 거래 치과의 수거를 고칠 수 있게 (업체 신청함)
--      치과는 자기 것 가운데 아직 수거대기인 것만 취소
--   ③ 그 밖의 손은 문지기 트리거가 막습니다 — 화면이 아니라 DB 에서
--   ④ 주문 없이 낸 수거 요청은 센터 종에 올립니다
-- =========================================================

-- ---------- ① 주문 없는 수거의 받는 곳 ----------
create or replace function pickup_default_lab()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if new.order_id is null and new.lab_org_id is null then
    select id into new.lab_org_id
    from organizations
    where org_type = 'design_center' and deleted_at is null
    order by created_at
    limit 1;
  end if;
  return new;
end;
$$;

drop trigger if exists pickup_requests_default_lab on pickup_requests;
create trigger pickup_requests_default_lab
  before insert on pickup_requests
  for each row execute function pickup_default_lab();

-- ---------- ② 누가 고칠 수 있나 ----------
drop policy if exists pickup_update on pickup_requests;

create policy pickup_update on pickup_requests
  for update
  using (
    lab_org_id = my_org_id()
    or (my_org_type() = 'design_center' and is_partner_org(clinic_org_id))
    or (my_org_type() = 'clinic' and clinic_org_id = my_org_id())
  )
  with check (
    lab_org_id = my_org_id()
    or (my_org_type() = 'design_center' and is_partner_org(clinic_org_id))
    or (my_org_type() = 'clinic' and clinic_org_id = my_org_id())
  );

-- ---------- ③ 문지기 ----------
-- ★ 정책은 "이 줄을 만질 수 있나" 만 봅니다. "무엇으로 바꾸나" 는 여기서 봅니다.
create or replace function pickup_guard()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_org  uuid;
  v_type text;
begin
  -- 서버 열쇠(로그인 없는 손)는 지나갑니다 — 트리거·관리 작업
  if auth.uid() is null then return new; end if;

  v_org  := my_org_id();
  v_type := my_org_type()::text;

  -- 누구도 치과·주문·종류를 바꿔 끼우지 못합니다
  if new.clinic_org_id is distinct from old.clinic_org_id
     or new.order_id is distinct from old.order_id
     or new.kind is distinct from old.kind then
    raise exception '수거요청의 치과·주문·종류는 바꿀 수 없습니다';
  end if;

  -- 받는 곳은 지나갑니다 (수거완료는 받은 사람이 누릅니다)
  if old.lab_org_id is not null and old.lab_org_id = v_org then
    return new;
  end if;

  /*
    ★ 비어 있던 받는 곳이 채워지는 것은 지나갑니다.
      기공소를 배정하면 orders 의 트리거(pickup_fill_lab)가 이 줄을 채웁니다.
      그 손은 배정한 사람의 로그인으로 들어오므로, 여기서 막으면 배정 자체가 깨집니다.
  */
  if old.lab_org_id is null and new.lab_org_id is not null
     and new.status is not distinct from old.status
     and new.memo is not distinct from old.memo then
    return new;
  end if;

  if new.lab_org_id is distinct from old.lab_org_id then
    raise exception '받는 곳은 여기서 바꿀 수 없습니다';
  end if;

  /*
    ★ 수거대기를 취소하는 것은 치과와 센터 둘 다 됩니다.
      주문 종류를 아날로그에서 다른 것으로 바꾸면 서비스가 딸린 수거를 거둡니다
      (services/order closeOrderTypeExtras). 전에는 정책이 '받는 곳만' 이라
      그 거둠이 **0줄로 조용히 지나갔습니다** — 수거가 남아 제작 시작을 막았습니다.
  */
  if v_type in ('design_center', 'clinic')
     and old.status = 'open' and new.status = 'cancelled'
     and new.memo is not distinct from old.memo then
    return new;
  end if;

  -- 센터: 업체에 신청했다는 표시까지만. 받지 않은 물건을 받았다고는 못 합니다
  if v_type = 'design_center' then
    if new.status is distinct from old.status
       and not (old.status = 'open' and new.status = 'assigned')
       and not (old.status = 'assigned' and new.status = 'open') then
      raise exception '센터는 업체 신청 표시만 바꿀 수 있습니다';
    end if;
    return new;
  end if;

  raise exception '수거대기인 요청만 취소할 수 있습니다';
end;
$$;

drop trigger if exists pickup_requests_guard on pickup_requests;
create trigger pickup_requests_guard
  before update on pickup_requests
  for each row execute function pickup_guard();

-- ---------- ④ 센터 종 ----------
-- ★ 주문에 딸려 자동으로 서는 수거(아날로그·리페어)는 안 올립니다 —
--   그 주문의 접수 알림이 이미 갑니다. 같은 일로 종이 두 번 울리면 안 봅니다.
create or replace function pickup_requests_notify()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_name text;
begin
  if new.order_id is not null or new.status <> 'open' then return new; end if;

  select name into v_name from organizations where id = new.clinic_org_id;

  perform notify_design_center(
    'pickup.requested',
    '수거 요청이 들어왔습니다',
    coalesce(v_name, '') ||
      case when coalesce(new.memo, '') <> '' then ' · ' || left(new.memo, 60) else '' end,
    '/design/pickups',
    jsonb_build_object('pickupId', new.id)
  );
  return new;
end;
$$;

drop trigger if exists pickup_requests_notify on pickup_requests;
create trigger pickup_requests_notify
  after insert on pickup_requests
  for each row execute function pickup_requests_notify();

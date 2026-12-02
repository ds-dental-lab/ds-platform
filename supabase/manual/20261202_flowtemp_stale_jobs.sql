-- FlowTemp 대기 줄에 남은 묵은 시험 일감을 치웁니다. (일회용, 2026-12-02)
--
-- 왜: 취소된 주문의 FlowTemp 일감이 '그만둠' 표시 없이 남아 있습니다 (2026-12-02 에 2건, 둘 다 12-01 의 취소 주문).
--   · 일꾼은 이미 포기한 일감이라 다시 집지 않습니다. 줄을 막지는 않습니다.
--   · 다만 "걸린 일감이 있는데 PC 가 꺼져 있다" 알림은 이 줄을 **살아 있는 일감**으로 셉니다 —
--     그 치과 PC 가 꺼질 때마다 센터에 헛알림이 울립니다.
--
-- 치우는 것: 하루 넘게 묵은 대기 일감 중 **시험 치과(DC-005)의 것**과 **취소된 주문의 것**만.
--   다른 치과의 살아 있는 주문은 건드리지 않습니다.
-- 하는 일: 일감을 '그만둠' 으로 표시합니다(치과가 ✕ 를 누른 것과 같습니다). 주문·파일은 그대로입니다.
-- 여러 번 돌려도 같습니다.

-- ① 먼저 볼 것 — 치워질 줄 (2026-12-02 에는 2줄)
select g.code, o.order_no, o.status, j.step, j.design_stage, j.created_at::date as made
from auto_jobs j
join orders o on o.id = j.order_id
join organizations g on g.id = o.clinic_org_id
where j.step in ('waiting_design', 'queued')
  and j.dismissed_at is null
  and j.created_at < now() - interval '1 day'
  and (g.code = 'DC-005' or o.status = 'cancelled')
order by j.created_at;

-- ② 치우기
update auto_jobs j
set dismissed_at = now(),
    design_stage = case when j.step = 'waiting_design' then 'ended' else j.design_stage end
from orders o
join organizations g on g.id = o.clinic_org_id
where o.id = j.order_id
  and j.step in ('waiting_design', 'queued')
  and j.dismissed_at is null
  and j.created_at < now() - interval '1 day'
  and (g.code = 'DC-005' or o.status = 'cancelled');

-- ③ 확인 — 0 이 나오면 다 치워진 것입니다
select count(*) as left_over
from auto_jobs j
join orders o on o.id = j.order_id
join organizations g on g.id = o.clinic_org_id
where j.step in ('waiting_design', 'queued')
  and j.dismissed_at is null
  and j.created_at < now() - interval '1 day'
  and (g.code = 'DC-005' or o.status = 'cancelled');

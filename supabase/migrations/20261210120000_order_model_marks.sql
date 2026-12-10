-- =========================================================
-- 모델을 만든 주문의 표시 (2026-12-10)
--
-- 센터 주문 화면의 「모델」 단추로 확인용 모델을 만들면, 그 PC 의 런처가 끝나며 여기 한 줄을
-- 남깁니다. 화면은 이것을 보고 단추 옆에 ✓ 를 그립니다 (사용자 "모델 뽑은 부분은 체크표시가
-- 나왔으면 좋겠어").
--
-- ★ 주문 표는 건드리지 않습니다 — 주문 줄을 고치면 알림·감사 기록이 따라 움직입니다.
-- ★ 주문 하나에 한 줄. 다시 만들면 시각만 새로 적습니다.
-- ★ 읽기는 디자인센터만. 쓰기는 서버(런처의 토큰을 확인한 뒤)만 — 정책을 안 둡니다.
-- =========================================================

create table if not exists order_model_marks (
  order_id  uuid primary key references orders(id) on delete cascade,
  made_at   timestamptz not null default now()
);

comment on table order_model_marks is '확인용 모델을 만든 주문. 런처(PC)가 끝나며 적습니다';

alter table order_model_marks enable row level security;

drop policy if exists order_model_marks_select on order_model_marks;
create policy order_model_marks_select on order_model_marks
  for select using (my_org_type() = 'design_center');

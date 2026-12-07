-- =========================================================
-- 아침 "오늘 도착 예정" 안내 — 한 사람에게 하루 한 통을 DB 가 막습니다 (2026-12-07)
--
-- ★ 왜 — 시계가 부르는 일이 한 번에 **두 번** 불리는 일이 있습니다. 알림톡 발송(12-02, 한 통이 두 번 감)과
--   파기(12-07 03:00, 같은 시각 기록 두 줄)에서 확인됐습니다. 도착 안내는 "오늘 이미 쌓였으면 건너뜀" 을
--   코드로 보지만, 두 번이 같은 순간에 들어오면 둘 다 "아직 없다" 로 읽고 둘 다 쌓습니다.
--   그러면 같은 치과에 같은 아침 안내가 두 통 갑니다(아직 일어난 적은 없음 — 기록으로 확인).
-- ★ 그래서 (사람, 한국 날짜) 에 한 줄만 들어가게 DB 에 못 박습니다. 두 번째 넣기는 거절되고,
--   코드는 그 거절(23505)을 "이미 쌓임" 으로 조용히 넘깁니다(events/alimtalk).
-- ★ 아침 안내만입니다. 다른 알림톡(접수·제작 의뢰 등)은 하루에 여러 통이 맞습니다.
-- ★ 지금 표에 겹친 줄이 없어서(확인함) 바로 만들어집니다. 여러 번 돌려도 같습니다.
-- =========================================================

create unique index if not exists alimtalk_queue_arrival_once
  on public.alimtalk_queue (to_user_id, ((created_at at time zone 'Asia/Seoul')::date))
  where event = 'arrival_notice' and to_user_id is not null;

-- 확인 — 한 줄이 나오면 만들어진 것입니다
select indexname from pg_indexes where indexname = 'alimtalk_queue_arrival_once';

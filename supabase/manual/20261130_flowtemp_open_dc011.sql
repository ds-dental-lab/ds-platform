-- DC-011 계정에 FlowTemp 를 보이게 합니다. (일회용, 2026-11-30)
--
-- FlowTemp 는 내부 제품(is_internal)이라 sees_internal 이 켜진 치과에만 보입니다.
-- 화면에 스위치가 없어 SQL 로 켭니다 (DC-012 때와 같은 방법).
--
-- 가격: 지금 FlowTemp 제품 기본가가 0원이라 따로 넣지 않습니다.
--       기본가를 나중에 바꾸면 이 치과도 같이 따라갑니다.
-- 여러 번 돌려도 같습니다.

update organizations
set sees_internal = true
where code = 'DC-011' and org_type = 'clinic';

-- 확인 — sees_internal true, price 0 이 나오면 맞습니다
select o.code, o.sees_internal, coalesce(p.price, m.price) as flowtemp_price
from organizations o
join prosthesis_types t on t.auto_pipeline
join prosthesis_materials m on m.type_id = t.id
left join clinic_product_prices p on p.material_id = m.id and p.clinic_org_id = o.id
where o.code = 'DC-011';

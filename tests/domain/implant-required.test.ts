// 임플란트 정보 없이 임플란트로 들어가는 줄 (2026-11-30)
// 리메이크에서 크라운을 임플란트로 바꾸면 DB 가 뒤에서 막아 주문 껍데기가 남았습니다.
import { describe, expect, it } from 'vitest';
import { lacksImplantInfo } from '@/server/domain/implant';

describe('lacksImplantInfo — DB 의 order_items_implant_required 와 같은 규칙', () => {
  it('크라운이던 치아를 임플란트로 바꾸면 정보가 없어 막힙니다', () => {
    expect(lacksImplantInfo({ typeCode: 'implant', isPontic: false, manufacturer: null, type: null })).toBe(true);
  });
  it('제조사만 있고 종류가 없어도 막힙니다', () => {
    expect(lacksImplantInfo({ typeCode: 'implant', isPontic: false, manufacturer: 'OST', type: null })).toBe(true);
    expect(lacksImplantInfo({ typeCode: 'implant', isPontic: false, manufacturer: 'OST', type: '' })).toBe(true);
  });
  it('원래 임플란트이던 치아는 정보가 있어 지나갑니다', () => {
    expect(lacksImplantInfo({ typeCode: 'implant', isPontic: false, manufacturer: 'OST', type: 'TS' })).toBe(false);
  });
  it('임플란트 폰틱은 정보가 없어도 됩니다', () => {
    expect(lacksImplantInfo({ typeCode: 'implant', isPontic: true, manufacturer: null, type: null })).toBe(false);
  });
  it('임플란트가 아니면 안 봅니다', () => {
    expect(lacksImplantInfo({ typeCode: 'crown', isPontic: false, manufacturer: null, type: null })).toBe(false);
  });
});

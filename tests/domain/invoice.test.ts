// =========================================================
// 놓을 위치: tests/domain/invoice.test.ts
// 기준: 사용자 요청 2026-08-12 — 청구 내역 · 정산(입금) · 조정 내역
// =========================================================

import { describe, it, expect } from 'vitest';
import {
  unpaidAmount,
  overpaidAmount,
  invoiceStatus,
  checkPayment,
  paymentDueDate,
  summarize,
  groupAdjustments,
  PAYMENT_DAY,
  type AdjustmentRow,
  checkCredit,
  checkCreditReason,
  canCredit,
} from '@/server/domain/invoice';

describe('미납', () => {
  it('청구액에서 들어온 돈을 뺍니다', () => {
    expect(unpaidAmount(490000, 0)).toBe(490000);
    expect(unpaidAmount(490000, 200000)).toBe(290000);
    expect(unpaidAmount(490000, 490000)).toBe(0);
  });

  // ★ 미납이 음수로 찍히면 목록 합계가 줄어 다른 청구서까지 틀려 보입니다
  it('★ 더 들어와도 미납은 0 아래로 안 갑니다', () => {
    expect(unpaidAmount(490000, 500000)).toBe(0);
    expect(overpaidAmount(490000, 500000)).toBe(10000);
  });

  it('과입금이 없으면 0입니다', () => {
    expect(overpaidAmount(490000, 490000)).toBe(0);
  });
});

describe('상태', () => {
  // ★ 딱지를 따로 두면 '완료' 인데 미납이 남는 줄이 생깁니다
  it('★ 미납이 정합니다 — 따로 켜는 딱지가 아닙니다', () => {
    expect(invoiceStatus(490000, 0)).toBe('unpaid');
    expect(invoiceStatus(490000, 489999)).toBe('unpaid');
    expect(invoiceStatus(490000, 490000)).toBe('paid');
    expect(invoiceStatus(490000, 600000)).toBe('paid');
  });

  it('0원 청구서는 처음부터 완료입니다', () => {
    expect(invoiceStatus(0, 0)).toBe('paid');
  });
});

describe('입금 적기', () => {
  it('0원은 막습니다', () => {
    expect(checkPayment(0, 490000)).toEqual({ ok: false, reason: '0원은 적을 수 없습니다' });
  });

  it('소수점은 막습니다', () => {
    expect(checkPayment(1000.5, 490000).ok).toBe(false);
  });

  // ★ 막으면 사람이 숫자를 고쳐 적습니다 — 그러면 통장과 장부가 안 맞습니다
  it('★ 남은 것보다 많이 넣는 것은 막지 않습니다', () => {
    expect(checkPayment(500000, 490000)).toEqual({ ok: true });
  });

  it('되돌리는 줄(음수)도 적을 수 있습니다', () => {
    expect(checkPayment(-100000, 390000)).toEqual({ ok: true });
  });
});

describe('납부기한', () => {
  it('발행한 달의 15일입니다', () => {
    expect(paymentDueDate('2026-08-03')).toBe('2026-08-15');
    expect(paymentDueDate('2026-08-10')).toBe('2026-08-15');
    expect(paymentDueDate('2026-08-15')).toBe('2026-08-15');
  });

  it('15일이 지났으면 다음 달 15일', () => {
    expect(paymentDueDate('2026-08-16')).toBe('2026-09-15');
    expect(paymentDueDate('2026-08-31')).toBe('2026-09-15');
  });

  it('12월은 해를 넘깁니다', () => {
    expect(paymentDueDate('2026-12-20')).toBe('2027-01-15');
  });

  it('날짜를 바꿔 쓸 수 있습니다', () => {
    expect(paymentDueDate('2026-08-03', 25)).toBe('2026-08-25');
    expect(PAYMENT_DAY).toBe(15);
  });
});

describe('한 장 요약', () => {
  it('나눠 들어온 입금을 더합니다', () => {
    expect(summarize(490000, [200000, 190000])).toEqual({
      total: 490000,
      // 안 깎았으면 청구액이 그대로 받을 돈입니다
      credited: 0,
      billed: 490000,
      paid: 390000,
      unpaid: 100000,
      overpaid: 0,
      status: 'unpaid',
    });
  });

  it('다 차면 완료입니다', () => {
    expect(summarize(490000, [200000, 290000]).status).toBe('paid');
  });

  it('되돌린 줄이 있으면 다시 미입금이 됩니다', () => {
    expect(summarize(490000, [490000, -490000])).toMatchObject({
      paid: 0,
      unpaid: 490000,
      status: 'unpaid',
    });
  });

  it('입금이 없으면 통째로 미납입니다', () => {
    expect(summarize(490000, []).unpaid).toBe(490000);
  });
});

describe('조정 묶기', () => {
  const row = (over: Partial<AdjustmentRow>): AdjustmentRow => ({
    id: 'a',
    invoiceNo: 'INV-26000489',
    partyName: '한마음치과',
    authorName: '이대신',
    reason: '우수고객할인',
    amount: -150000,
    createdAt: '2026-08-03T08:19:19Z',
    ...over,
  });

  // ★ 목록만 있으면 '이번 달 할인 얼마' 를 사람이 눈으로 더합니다. 그 셈은 늘 틀립니다
  it('★ 사유가 같은 줄을 묶어 합을 냅니다', () => {
    const groups = groupAdjustments([
      row({ id: '1', reason: '우수고객할인', amount: -150000 }),
      row({ id: '2', reason: '우수고객할인', amount: -150000 }),
      row({ id: '3', reason: '실사용금액청구', amount: -110000 }),
    ]);

    expect(groups).toEqual([
      { reason: '우수고객할인', count: 2, amount: -300000 },
      { reason: '실사용금액청구', count: 1, amount: -110000 },
    ]);
  });

  it('많이 나간 사유가 위로 옵니다', () => {
    const groups = groupAdjustments([
      row({ id: '1', reason: '소액', amount: -10000 }),
      row({ id: '2', reason: '플랜 조정', amount: -500000 }),
    ]);

    expect(groups[0].reason).toBe('플랜 조정');
  });

  // ★ -₩150,000 만 남으면 몇 달 뒤에 아무도 설명하지 못합니다
  it('★ 사유가 빈 줄도 묶여서 눈에 띕니다', () => {
    expect(groupAdjustments([row({ reason: '  ' })])[0].reason).toBe('(사유 없음)');
  });

  it('아무것도 없으면 빈 배열', () => {
    expect(groupAdjustments([])).toEqual([]);
  });
});

// =========================================================
// 마이너스 청구서 (CRD-) — 사용자 요청 2026-08-12
// =========================================================

describe('마이너스 청구서', () => {
  // ★ 깎는 것은 청구액에서 빼지, 입금으로 적지 않습니다.
  //   '입금 -50,000' 으로 적으면 통장에 없는 돈이 들어온 것이 됩니다.
  it('★ 깎은 만큼 받을 돈이 줄지, 받은 돈이 늘지 않습니다', () => {
    const money = summarize(100_000, [], [30_000]);

    expect(money.total).toBe(100_000);
    expect(money.credited).toBe(30_000);
    expect(money.billed).toBe(70_000);
    expect(money.paid).toBe(0);
    expect(money.unpaid).toBe(70_000);
  });

  it('깎고 남은 만큼 넣으면 완료입니다', () => {
    const money = summarize(100_000, [70_000], [30_000]);

    expect(money.unpaid).toBe(0);
    expect(money.status).toBe('paid');
  });

  // ★ 이미 다 낸 뒤에 깎으면 그만큼 돌려줄 돈이 됩니다
  it('★ 다 낸 뒤에 깎으면 과입금으로 남습니다', () => {
    const money = summarize(100_000, [100_000], [30_000]);

    expect(money.overpaid).toBe(30_000);
    expect(money.status).toBe('paid');
  });

  it('여러 장을 내면 합쳐집니다', () => {
    expect(summarize(100_000, [], [10_000, 20_000]).billed).toBe(70_000);
  });

  it('안 깎았으면 전과 똑같습니다', () => {
    const money = summarize(100_000, [40_000]);

    expect(money.credited).toBe(0);
    expect(money.billed).toBe(100_000);
    expect(money.unpaid).toBe(60_000);
  });
});

describe('깎을 수 있는 금액', () => {
  it('청구액 안이면 됩니다', () => {
    expect(checkCredit(30_000, 100_000, 0)).toEqual({ ok: true });
  });

  // ★ 음수를 넣게 두면 부호가 두 번 뒤집힙니다
  it('★ 0 이하는 못 넣습니다 — 양수로 받고 화면이 −를 붙입니다', () => {
    expect(checkCredit(0, 100_000, 0).ok).toBe(false);
    expect(checkCredit(-30_000, 100_000, 0).ok).toBe(false);
  });

  // ★ 더 깎으면 받을 돈이 음수가 됩니다 — 그건 환불이지 청구서가 아닙니다
  it('★ 청구액보다 많이는 못 깎습니다', () => {
    const verdict = checkCredit(120_000, 100_000, 0);

    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.reason).toContain('100,000');
  });

  it('이미 깎은 것을 빼고 셉니다', () => {
    expect(checkCredit(30_000, 100_000, 80_000).ok).toBe(false);
    expect(checkCredit(20_000, 100_000, 80_000).ok).toBe(true);
  });

  it('전액을 깎았으면 그렇게 말해 줍니다', () => {
    const verdict = checkCredit(1, 100_000, 100_000);

    expect(verdict.ok === false && verdict.reason).toContain('전액');
  });

  it('소수점은 안 받습니다', () => {
    expect(checkCredit(1000.5, 100_000, 0).ok).toBe(false);
  });
});

describe('마이너스 청구서를 낼 수 있는 청구서인가', () => {
  // ★ 나가지도 않은 문서를 깎는 문서가 먼저 생기면 순서가 뒤집힙니다
  it('★ 발행 전에는 못 냅니다 — 마감을 되돌려 다시 만들면 됩니다', () => {
    expect(canCredit(null, null).ok).toBe(false);
  });

  it('취소된 청구서에는 못 냅니다', () => {
    expect(canCredit('INV-26000001', '2026-08-12T00:00:00Z').ok).toBe(false);
  });

  it('발행됐고 살아 있으면 냅니다', () => {
    expect(canCredit('INV-26000001', null)).toEqual({ ok: true });
  });

  it('사유가 없으면 못 냅니다', () => {
    expect(checkCreditReason('  ').ok).toBe(false);
    expect(checkCreditReason('리메이크 차감')).toEqual({ ok: true });
  });
});

// ---------- 거래처별 미납 (2026-12-09) ----------
import { balancesByParty, totalBalance, type BalanceSource } from '@/server/domain/invoice';

describe('balancesByParty — 청구서를 거래처별로 더합니다', () => {
  const inv = (over: Partial<BalanceSource>): BalanceSource => ({
    partyOrgId: 'a',
    partyName: '가치과',
    partyType: 'clinic',
    yearMonth: '2026-10',
    billed: 100_000,
    paid: 0,
    unpaid: 100_000,
    overpaid: 0,
    dueDate: '2026-11-10',
    ...over,
  });
  const TODAY = '2026-12-09';

  it('한 거래처의 여러 달을 더합니다', () => {
    const [a] = balancesByParty(
      [
        inv({ yearMonth: '2026-10', dueDate: '2026-11-10' }),
        inv({ yearMonth: '2026-11', billed: 50_000, paid: 20_000, unpaid: 30_000, dueDate: '2026-12-10' }),
        inv({ yearMonth: '2026-09', billed: 70_000, paid: 70_000, unpaid: 0, dueDate: '2026-10-10' }),
      ],
      TODAY,
    );
    expect(a).toMatchObject({
      invoices: 3,
      unpaidInvoices: 2,
      billed: 220_000,
      paid: 90_000,
      unpaid: 130_000,
      overdue: 100_000, // 11-10 기한만 지났습니다
      oldestDue: '2026-11-10',
      oldestMonth: '2026-10', // 다 낸 9월은 '가장 오래된 미납' 이 아닙니다
    });
  });

  it('납부기한 당일은 연체가 아닙니다', () => {
    expect(balancesByParty([inv({ dueDate: TODAY })], TODAY)[0].overdue).toBe(0);
    expect(balancesByParty([inv({ dueDate: '2026-12-08' })], TODAY)[0].overdue).toBe(100_000);
  });

  it('기한이 없는 청구서는 연체로 안 셉니다', () => {
    const [a] = balancesByParty([inv({ dueDate: null })], TODAY);
    expect([a.unpaid, a.overdue, a.oldestDue]).toEqual([100_000, 0, null]);
  });

  it('더 들어온 돈으로 다른 청구서의 미납을 지우지 않습니다', () => {
    const [a] = balancesByParty(
      [inv({}), inv({ yearMonth: '2026-11', paid: 130_000, unpaid: 0, overpaid: 30_000 })],
      TODAY,
    );
    expect([a.unpaid, a.overpaid]).toEqual([100_000, 30_000]);
  });

  it('미납이 큰 거래처부터, 다 낸 거래처도 남깁니다', () => {
    const rows = balancesByParty(
      [
        inv({ partyOrgId: 'c', partyName: '다치과', paid: 100_000, unpaid: 0 }),
        inv({ partyOrgId: 'a', partyName: '가치과', unpaid: 10_000, paid: 90_000 }),
        inv({ partyOrgId: 'b', partyName: '나치과' }),
      ],
      TODAY,
    );
    expect(rows.map((r) => r.partyName)).toEqual(['나치과', '가치과', '다치과']);
    expect(totalBalance(rows)).toEqual({
      parties: 3,
      billed: 300_000,
      paid: 190_000,
      unpaid: 110_000,
      overdue: 110_000,
    });
  });

  it('청구서가 없으면 빈 표', () => {
    expect(balancesByParty([], TODAY)).toEqual([]);
    expect(totalBalance([]).unpaid).toBe(0);
  });
});

// ---------- 월별 현황판 (2026-12-09) ----------
import { boardRows, boardStage, boardTotal, type BoardSource } from '@/server/domain/invoice';

describe('boardStage — 이 달의 정산이 어디까지 됐나', () => {
  it('열린 달은 줄이 있으면 진행 중, 없으면 내역 없음', () => {
    expect(boardStage({ closed: false, issued: false, lines: 3, unpaid: 0 })).toBe('open');
    expect(boardStage({ closed: false, issued: false, lines: 0, unpaid: 0 })).toBe('empty');
  });
  it('마감만 한 달은 0원이어도 입금 완료가 아닙니다', () => {
    expect(boardStage({ closed: true, issued: false, lines: 0, unpaid: 0 })).toBe('closed');
  });
  it('청구서가 나간 뒤에는 미납으로 가릅니다', () => {
    expect(boardStage({ closed: true, issued: true, lines: 2, unpaid: 10 })).toBe('issued');
    expect(boardStage({ closed: true, issued: true, lines: 2, unpaid: 0 })).toBe('paid');
  });
});

describe('boardRows — 한 달, 거래처마다 한 줄', () => {
  const src = (over: Partial<BoardSource>): BoardSource => ({
    partyOrgId: 'a',
    partyName: '가치과',
    isActive: true,
    closingDay: 1,
    from: '2026-12-01',
    to: '2026-12-31',
    orders: 2,
    lines: 3,
    amount: 300_000,
    unpricedCount: 0,
    closed: false,
    issued: false,
    ...over,
  });
  const inv = (partyOrgId: string, yearMonth: string, billed: number, paid: number, dueDate: string) => ({
    partyOrgId,
    partyName: partyOrgId,
    partyType: 'clinic' as const,
    yearMonth,
    billed,
    paid,
    unpaid: billed - paid,
    overpaid: 0,
    dueDate,
  });
  const TODAY = '2026-12-09';

  it('안 보낸 달의 금액은 미납으로 안 셉니다 — 쌓인 미납만 따라옵니다', () => {
    const [row] = boardRows([src({})], [inv('a', '2026-11', 200_000, 50_000, '2026-12-05')], '2026-12', TODAY);
    expect(row).toMatchObject({ stage: 'open', paid: 0, unpaid: 0, totalUnpaid: 150_000, overdue: 150_000 });
  });

  it('보낸 달은 그 달 청구서의 입금과 미납을 씁니다', () => {
    const [row] = boardRows(
      [src({ closed: true, issued: true })],
      [inv('a', '2026-12', 300_000, 100_000, '2027-01-10'), inv('a', '2026-11', 200_000, 200_000, '2026-12-05')],
      '2026-12',
      TODAY,
    );
    expect(row).toMatchObject({ stage: 'issued', paid: 100_000, unpaid: 200_000, totalUnpaid: 200_000, overdue: 0 });
  });

  it('손이 필요한 것부터 — 진행 중, 마감함, 청구서 보냄, 입금 완료, 내역 없음', () => {
    const rows = boardRows(
      [
        src({ partyOrgId: 'e', partyName: '마', lines: 0, orders: 0, amount: 0 }),
        src({ partyOrgId: 'd', partyName: '라', closed: true, issued: true }),
        src({ partyOrgId: 'c', partyName: '다', closed: true, issued: true }),
        src({ partyOrgId: 'b', partyName: '나', closed: true }),
        src({ partyOrgId: 'a', partyName: '가', amount: 100_000 }),
        src({ partyOrgId: 'f', partyName: '바', amount: 900_000 }),
      ],
      [inv('c', '2026-12', 300_000, 0, '2027-01-10'), inv('d', '2026-12', 300_000, 300_000, '2027-01-10')],
      '2026-12',
      TODAY,
    );
    expect(rows.map((r) => r.partyName)).toEqual(['바', '가', '나', '다', '라', '마']);
    const t = boardTotal(rows);
    expect(t.stages).toEqual({ open: 2, closed: 1, issued: 1, paid: 1, empty: 1 });
    expect([t.amount, t.paid, t.unpaid]).toEqual([1_900_000, 300_000, 300_000]);
  });
});

import { carryOver, carryOverMonths } from '@/server/domain/invoice';

describe('이월 미납 — 청구서의 참고 줄 (2026-12-09)', () => {
  const rows = [
    { yearMonth: '2026-09', unpaid: 100000 },
    { yearMonth: '2026-10', unpaid: 0 },
    { yearMonth: '2026-11', unpaid: 50000 },
    { yearMonth: '2026-12', unpaid: 300000 },
  ];

  it('앞선 달의 미납만 더하고, 다 낸 달은 뺀다', () => {
    expect(carryOver(rows, '2026-12', 300000, '2026-12-09')).toEqual({
      amount: 150000,
      months: ['2026-09', '2026-11'],
      withCurrent: 450000,
      asOf: '2026-12-09',
    });
  });

  it('앞선 달에 미납이 없으면 아무것도 안 적는다', () => {
    expect(carryOver(rows, '2026-09', 100000, '2026-12-09')).toBeNull();
  });

  it('이번 달이 일부 들어왔으면 남은 것만 합친다', () => {
    const partly = rows.map((r) => (r.yearMonth === '2026-12' ? { ...r, unpaid: 120000 } : r));
    expect(carryOver(partly, '2026-12', 300000, '2026-12-09')?.withCurrent).toBe(270000);
  });

  it('이번 달이 발행 전이면 마감 금액으로 합친다', () => {
    const before = rows.filter((r) => r.yearMonth !== '2026-12');
    expect(carryOver(before, '2026-12', 300000, '2026-12-09')?.withCurrent).toBe(450000);
  });

  it('뒤의 달은 세지 않는다', () => {
    expect(carryOver(rows, '2026-11', 50000, '2026-12-09')?.amount).toBe(100000);
  });

  it('달 이름 — 해가 다르면 해를 적는다', () => {
    expect(carryOverMonths(['2025-12', '2026-01'], '2026-02')).toBe('2025년 12월 · 1월');
  });
});

import { formatBizNo, partyLines } from '@/server/domain/invoice';

describe('청구서 머리의 받는 곳 — 두 줄 (2026-12-09)', () => {
  it('사업자번호 열 자리에 줄표를 넣는다', () => {
    expect(formatBizNo('1234567890')).toBe('123-45-67890');
    expect(formatBizNo('123-45-67890')).toBe('123-45-67890');
    expect(formatBizNo('12345')).toBe('12345');
    expect(formatBizNo(null)).toBe('');
  });

  it('대표·사업자번호 한 줄, 주소 한 줄', () => {
    expect(partyLines({ ceoName: '홍길동', bizNo: '1234567890', address: '서울시 어딘가 1' })).toEqual([
      '대표 홍길동 · 사업자번호 123-45-67890',
      '서울시 어딘가 1',
    ]);
  });

  it('없는 것은 빼고, 빈 줄은 안 만든다', () => {
    expect(partyLines({ ceoName: null, bizNo: null, address: '서울시 어딘가 1' })).toEqual(['서울시 어딘가 1']);
    expect(partyLines({ ceoName: null, bizNo: null, address: null })).toEqual([]);
  });
});

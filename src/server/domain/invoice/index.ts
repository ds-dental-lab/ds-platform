// =========================================================
// 놓을 위치: src/server/domain/invoice/index.ts
//
// 청구서 한 장의 셈. (사용자 요청 2026-08-12)
//
// ★ 미납은 '청구액 − 들어온 돈' 입니다. 따로 안 적습니다.
//   미납 칸을 두고 손으로 줄이면, 입금 줄과 미납 칸이 언젠가 어긋납니다.
//   어긋나면 어느 쪽이 맞는지 아무도 모릅니다 — 돈 이야기에서 제일
//   나쁜 상태입니다. 늘 빼서 셉니다.
//
// ★ 상태는 미납이 정합니다.
//   '완료' 딱지를 따로 두고 손으로 켜면, 딱지는 완료인데 미납이 남는
//   경우가 생깁니다. 미납이 0 이하면 완료, 아니면 미입금입니다.
//
// ★ 입금은 여러 번 나눠 들어옵니다.
//   반만 넣고 나머지는 다음 달에 넣는 일이 흔합니다.
// =========================================================

/** 납부기한을 매기는 날. 쓰던 시스템과 같게 15일입니다 */
export const PAYMENT_DAY = 15;

export type InvoiceStatus = 'unpaid' | 'paid';

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  unpaid: '미입금',
  paid: '완료',
};

/**
 * 아직 안 들어온 돈. 음수는 안 나옵니다 (더 들어왔으면 0).
 *
 * ★ 과입금은 0 으로 보여 주되 사라지지 않습니다.
 *   `overpaid` 로 따로 알려 주어야 다음 달에 떼어 쓸 수 있습니다.
 */
export function unpaidAmount(total: number, paid: number): number {
  return Math.max(0, total - paid);
}

/** 넘게 들어온 돈. 없으면 0 */
export function overpaidAmount(total: number, paid: number): number {
  return Math.max(0, paid - total);
}

export function invoiceStatus(total: number, paid: number): InvoiceStatus {
  return unpaidAmount(total, paid) === 0 ? 'paid' : 'unpaid';
}

export type PaymentVerdict = { ok: true } | { ok: false; reason: string };

/**
 * 이 금액을 입금으로 적을 수 있는가.
 *
 * ★ 0원을 막습니다. 아무것도 안 바뀌는 줄이 이력에 쌓입니다.
 *
 * ★ 남은 것보다 많이 넣는 것은 **막지 않고 알려만 줍니다.**
 *   반올림·수수료·합쳐 보낸 입금 때문에 실제로 넘게 들어옵니다.
 *   막아 버리면 사람은 숫자를 고쳐 적습니다 — 그러면 통장과 장부가
 *   영영 안 맞습니다. 들어온 대로 적고 남는 것은 남는 대로 둡니다.
 */
export function checkPayment(amount: number, unpaid: number): PaymentVerdict {
  if (!Number.isFinite(amount) || Math.trunc(amount) !== amount) {
    return { ok: false, reason: '금액을 숫자로 넣어 주세요' };
  }
  if (amount === 0) return { ok: false, reason: '0원은 적을 수 없습니다' };

  // 되돌리는 줄(음수)은 남은 미납보다 크게 뺄 수 없습니다
  if (amount < 0 && unpaid + amount > Number.MAX_SAFE_INTEGER) {
    return { ok: false, reason: '금액이 너무 큽니다' };
  }

  return { ok: true };
}

// ---------- 정산 창에 적는 글자 (2026-11-24) ----------

/**
 * 금액 칸의 글자를 숫자로. 못 읽으면 NaN.
 *
 * ★ 쉼표·빈칸만 뗍니다. 다른 글자가 섞였으면 **읽지 않습니다** —
 *   '100만' 을 100 으로 읽으면 만 배가 틀립니다.
 */
export function parseAmountText(text: string): number {
  const bare = text.replace(/[,\s]/g, '');
  if (!/^-?\d+$/.test(bare)) return Number.NaN;
  return Number(bare);
}

/**
 * 금액 칸에 치는 대로 쉼표를 넣습니다 — '2052000' → '2,052,000'.
 *
 * ★ 붙은 숫자는 자릿수를 눈으로 못 셉니다. 100만과 1,000만이 한 글자 차이입니다.
 * ★ 숫자와 맨 앞 '-' 만 남깁니다. 되돌리는 줄(음수)을 적을 수 있어야 합니다.
 */
export function formatAmountText(text: string): string {
  const negative = text.trim().startsWith('-');
  const digits = text.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (!digits) return negative ? '-' : '';
  return (negative ? '-' : '') + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * 메모에 적은 것이 실은 금액인가. 그렇게 보이면 그 숫자, 아니면 null.
 *
 * ★★ 왜 — 2026-11-23, 100만원을 받았는데 금액 칸(미납 전액이 채워져 있음)은
 *   그대로 두고 **메모 칸에 1000000** 을 적어 전액 입금으로 들어갔습니다.
 *   청구서가 '완료' 가 됐고, 되돌린 뒤 다시 적어야 했습니다.
 *
 * ★ 숫자만(쉼표·빈칸·'원' 까지) 적혀 있고, 금액 칸과 **다를 때만** 묻습니다.
 *   '8월분' · '3차 분할' 같은 메모는 숫자만이 아니라 안 걸립니다.
 * ★ 1,000 아래는 안 묻습니다 — '2' · '11' 은 회차나 달일 가능성이 큽니다.
 */
export function memoAsAmount(memo: string, amount: number): number | null {
  const bare = memo.replace(/[,\s]/g, '').replace(/원$/, '');
  if (!/^\d+$/.test(bare)) return null;

  const value = Number(bare);
  if (!Number.isSafeInteger(value) || value < 1000) return null;
  if (value === amount) return null;

  return value;
}

/**
 * 납부기한 — 발행일이 든 달의 15일. 그날이 지났으면 다음 달 15일.
 *
 * ★ 발행일에 며칠을 더하는 식이 아닙니다.
 *   거래처마다 "매달 15일에 결제" 로 잡아 두는 것이 실제 관행이라,
 *   3일에 발행하든 10일에 발행하든 같은 날이 되어야 헷갈리지 않습니다.
 */
/**
 * 청구서에 찍는 입금 계좌 한 줄 — 번호가 없으면 null (2026-11-02).
 * 화면·PDF·메일이 같은 글을 쓰도록 여기 한 곳에 둡니다.
 */
export function bankLine(bank: {
  bankName?: string | null;
  bankAccount?: string | null;
  bankHolder?: string | null;
}): string | null {
  const account = bank.bankAccount?.trim();
  if (!account) return null;
  const holder = bank.bankHolder?.trim();
  return [bank.bankName?.trim(), account, holder ? `(예금주 ${holder})` : ''].filter(Boolean).join(' ');
}

export function paymentDueDate(issuedOn: string, day = PAYMENT_DAY): string {
  const year = Number(issuedOn.slice(0, 4));
  const month = Number(issuedOn.slice(5, 7));
  const dayOfMonth = Number(issuedOn.slice(8, 10));

  const shift = dayOfMonth > day ? 1 : 0;
  const y = month + shift > 12 ? year + 1 : year;
  const m = ((month + shift - 1) % 12) + 1;

  return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * 청구서 한 줄이 목록에서 보이는 모양.
 *
 * ★ 화면이 셈하지 않게 여기서 다 만들어 보냅니다.
 *   같은 뺄셈을 목록·상세·인쇄 세 곳에서 하면 언젠가 하나가 달라집니다.
 */
export interface InvoiceSummary {
  /** 청구서에 찍힌 금액. 한 번 나가면 안 바뀝니다 */
  total: number;
  /** 마이너스 청구서로 깎은 합 (양수) */
  credited: number;
  /** 실제로 받을 돈 — total 에서 깎은 것을 뺀 값 */
  billed: number;
  paid: number;
  unpaid: number;
  overpaid: number;
  status: InvoiceStatus;
}

export function summarize(
  total: number,
  payments: number[],
  credits: number[] = [],
): InvoiceSummary {
  const paid = payments.reduce((sum, v) => sum + v, 0);
  const credited = credits.reduce((sum, v) => sum + v, 0);

  /*
    ★ 깎는 것은 청구액에서 빼지, 입금으로 적지 않습니다.
      마이너스 청구서를 '입금 -50,000' 으로 적으면 통장에 없는 돈이
      들어온 것이 됩니다. 그러면 '얼마 받았나' 를 물을 때마다 틀립니다.
      받을 돈이 줄어든 것이지, 받은 돈이 는 것이 아닙니다.
  */
  const billed = total - credited;

  return {
    total,
    credited,
    billed,
    paid,
    unpaid: unpaidAmount(billed, paid),
    overpaid: overpaidAmount(billed, paid),
    status: invoiceStatus(billed, paid),
  };
}

// ---------- 마이너스 청구서 (CRD-) ----------

/**
 * ★ 나간 청구서는 못 고칩니다. 대신 **깎는 문서를 새로 냅니다.**
 *   "한 번 나간 문서의 숫자가 나중에 달라지면 신뢰가 무너집니다" 는
 *   이 프로젝트가 처음부터 지켜 온 규칙입니다. 그런데 리메이크·과청구처럼
 *   나중에 되돌려야 하는 일은 실제로 생깁니다. 그때 원본을 손대는 대신
 *   **CRD- 번호가 붙은 마이너스 청구서**를 한 장 더 냅니다.
 *   원본과 깎은 문서가 나란히 남아, 몇 달 뒤에도 설명이 됩니다.
 */
export const CREDIT_PREFIX = 'CRD-';

/**
 * 이 금액을 깎을 수 있는가.
 *
 * ★ 양수로 받습니다. 화면에서 −를 붙여 보여 줍니다.
 *   음수를 입력하게 두면 "−50000 을 깎는다" 가 되어 부호가 두 번
 *   뒤집힙니다. 적는 사람도 읽는 사람도 헷갈립니다.
 *
 * ★ 청구액보다 많이 못 깎습니다.
 *   더 깎으면 받을 돈이 음수가 됩니다 — 그건 청구서가 아니라 환불이고,
 *   여기서 다룰 일이 아닙니다.
 */
export function checkCredit(
  amount: number,
  total: number,
  alreadyCredited: number,
): PaymentVerdict {
  if (!Number.isFinite(amount) || Math.trunc(amount) !== amount) {
    return { ok: false, reason: '금액을 숫자로 넣어 주세요' };
  }
  if (amount <= 0) return { ok: false, reason: '깎을 금액을 넣어 주세요' };

  const room = total - alreadyCredited;

  if (amount > room) {
    return {
      ok: false,
      reason:
        room > 0
          ? `이 청구서에서 더 깎을 수 있는 금액은 ${room.toLocaleString('ko-KR')}원입니다`
          : '이미 전액을 깎았습니다',
    };
  }

  return { ok: true };
}

/** 마이너스 청구서에는 사유가 반드시 있어야 합니다 */
export function checkCreditReason(reason: string): PaymentVerdict {
  if (!reason.trim()) return { ok: false, reason: '사유를 적어 주세요' };
  return { ok: true };
}

/**
 * ★ 발행된 청구서에만 붙습니다.
 *   아직 안 나간 것은 그냥 마감을 되돌려 다시 만들면 됩니다.
 *   나가지도 않은 문서를 깎는 문서가 먼저 생기면 순서가 뒤집힙니다.
 */
export function canCredit(invoiceNo: string | null, cancelledAt: string | null): PaymentVerdict {
  if (!invoiceNo) return { ok: false, reason: '아직 발행되지 않은 청구서입니다' };
  if (cancelledAt) return { ok: false, reason: '취소된 청구서입니다' };
  return { ok: true };
}

// ---------- 조정 내역 ----------

/**
 * 조정 한 줄. 청구서에서 깎거나 더한 금액입니다.
 *
 * ★ 조정은 '왜' 가 금액보다 중요합니다.
 *   -₩150,000 만 남으면 몇 달 뒤에 아무도 설명하지 못합니다.
 *   사유가 빈 줄은 목록에서 눈에 띄어야 합니다.
 */
export interface AdjustmentRow {
  id: string;
  invoiceNo: string | null;
  partyName: string;
  authorName: string;
  reason: string;
  amount: number;
  createdAt: string;
}

/** 사유별로 묶은 것 — 무엇 때문에 얼마나 깎았는지 */
export interface AdjustmentGroup {
  reason: string;
  count: number;
  amount: number;
}

/**
 * 사유가 같은 줄을 묶습니다.
 *
 * ★ 목록만 있으면 '이번 달에 우수고객할인으로 얼마나 나갔나' 를
 *   사람이 눈으로 더해야 합니다. 그 셈은 늘 틀립니다.
 */
export function groupAdjustments(rows: AdjustmentRow[]): AdjustmentGroup[] {
  const map = new Map<string, AdjustmentGroup>();

  for (const row of rows) {
    const reason = row.reason.trim() || '(사유 없음)';
    const found = map.get(reason) ?? { reason, count: 0, amount: 0 };

    found.count += 1;
    found.amount += row.amount;
    map.set(reason, found);
  }

  // 많이 나간 것부터 (음수라 절댓값으로 봅니다)
  return [...map.values()].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
}

// ---------- 거래처별 미납 (2026-12-09) ----------
//
// ★★ **왜 — 청구 내역은 청구서 한 장씩입니다.** "이 치과가 지금까지 얼마를 안 냈나" 를 보려면
//   달을 넓혀 놓고 눈으로 더해야 했습니다. 거래처가 늘면 그 일을 엑셀로 따로 하게 됩니다.
//   (다른 기공소 장부의 '수납 관리 — 누적 잔액' 을 보고 사용자가 넣자고 한 것.)
// ★ **새로 적는 것은 없습니다.** 이미 나간 청구서와 이미 적힌 입금을 거래처별로 더할 뿐입니다 —
//   입금은 지금처럼 청구 내역에서 청구서마다 적습니다. 적는 자리가 둘이면 숫자가 갈립니다.

export interface BalanceSource {
  partyOrgId: string;
  partyName: string;
  partyType: 'clinic' | 'lab';
  yearMonth: string;
  billed: number;
  paid: number;
  unpaid: number;
  overpaid: number;
  dueDate: string | null;
}

export interface PartyBalance {
  partyOrgId: string;
  partyName: string;
  partyType: 'clinic' | 'lab';
  /** 나간 청구서 수 · 그중 아직 덜 들어온 것 */
  invoices: number;
  unpaidInvoices: number;
  /** 누적 — 받을 돈(깎은 것 뺀 값) · 들어온 돈 · 남은 돈 */
  billed: number;
  paid: number;
  unpaid: number;
  /** 청구액보다 더 들어온 돈의 합. 미납과 서로 지우지 않습니다 — 다른 청구서의 일입니다 */
  overpaid: number;
  /** 납부기한이 지난 미납 */
  overdue: number;
  /** 덜 들어온 청구서 가운데 가장 이른 납부기한 · 가장 오래된 정산 달 */
  oldestDue: string | null;
  oldestMonth: string | null;
}

/**
 * 청구서들을 거래처별로 더합니다.
 *
 * ★ **납부기한 당일은 연체가 아닙니다.** 그날까지 내면 되는 날입니다.
 * ★ 순서 — 미납이 큰 거래처부터, 같으면 이름순. 다 낸 거래처도 **빼지 않습니다**:
 *   "이 치과는 깨끗하다" 도 이 표가 답할 질문입니다.
 * ★ 더 들어온 돈(overpaid)으로 다른 청구서의 미납을 지우지 않습니다. 어느 청구서에 붙일지는
 *   사람이 정할 일이고, 조용히 상계하면 청구 내역의 숫자와 달라집니다.
 */
export function balancesByParty(rows: BalanceSource[], today: string): PartyBalance[] {
  const byParty = new Map<string, PartyBalance>();

  for (const row of rows) {
    let b = byParty.get(row.partyOrgId);
    if (!b) {
      b = {
        partyOrgId: row.partyOrgId,
        partyName: row.partyName,
        partyType: row.partyType,
        invoices: 0,
        unpaidInvoices: 0,
        billed: 0,
        paid: 0,
        unpaid: 0,
        overpaid: 0,
        overdue: 0,
        oldestDue: null,
        oldestMonth: null,
      };
      byParty.set(row.partyOrgId, b);
    }

    b.invoices += 1;
    b.billed += row.billed;
    b.paid += row.paid;
    b.unpaid += row.unpaid;
    b.overpaid += row.overpaid;

    if (row.unpaid > 0) {
      b.unpaidInvoices += 1;
      if (row.dueDate && row.dueDate < today) b.overdue += row.unpaid;
      if (row.dueDate && (b.oldestDue === null || row.dueDate < b.oldestDue)) b.oldestDue = row.dueDate;
      if (b.oldestMonth === null || row.yearMonth < b.oldestMonth) b.oldestMonth = row.yearMonth;
    }
  }

  return [...byParty.values()].sort(
    (a, b) => b.unpaid - a.unpaid || a.partyName.localeCompare(b.partyName, 'ko'),
  );
}

export interface BalanceTotal {
  parties: number;
  billed: number;
  paid: number;
  unpaid: number;
  overdue: number;
}

export function totalBalance(rows: PartyBalance[]): BalanceTotal {
  return rows.reduce(
    (t, r) => ({
      parties: t.parties + 1,
      billed: t.billed + r.billed,
      paid: t.paid + r.paid,
      unpaid: t.unpaid + r.unpaid,
      overdue: t.overdue + r.overdue,
    }),
    { parties: 0, billed: 0, paid: 0, unpaid: 0, overdue: 0 },
  );
}

// ---------- 월별 현황판 (2026-12-09) ----------
//
// ★★ **왜 — 정산 탭의 첫 화면이 셀렉박스 둘뿐이었습니다.** 거래처를 하나씩 골라 들어가야
//   그 달의 금액이 보였고, "이번 달에 누가 얼마고 어디까지 됐나" 를 한 번에 볼 자리가 없었습니다
//   (사용자 "정산 탭이 너무 복잡하다 · 날짜별로 쉽게 보게").
// ★ 한 달을 놓고 거래처마다 한 줄 — 금액, 어디까지 됐는지, 들어온 돈, 남은 돈, 그리고 지금까지 쌓인 미납.

/** 이 달의 정산이 어디까지 됐나 — 뒤로 갈수록 끝에 가깝습니다 */
export type BoardStage = 'empty' | 'open' | 'closed' | 'issued' | 'paid';

export const BOARD_STAGE_LABEL: Record<BoardStage, string> = {
  empty: '내역 없음',
  open: '진행 중',
  closed: '마감함',
  issued: '청구서 보냄',
  paid: '입금 완료',
};

/**
 * ★ '입금 완료' 는 **청구서가 나갔고 미납이 0** 일 때입니다. 0원짜리 달을 마감만 한 것은
 *   '마감함' — 보낸 적 없는 것을 완료라고 하면 "보냈나" 를 다시 확인하게 됩니다.
 * ★ 열린 달에 줄이 하나도 없으면 '내역 없음'. '진행 중' 이라고 하면 할 일이 있는 줄 압니다.
 */
export function boardStage(input: {
  closed: boolean;
  issued: boolean;
  lines: number;
  unpaid: number;
}): BoardStage {
  if (input.issued) return input.unpaid > 0 ? 'issued' : 'paid';
  if (input.closed) return 'closed';
  return input.lines > 0 ? 'open' : 'empty';
}

export interface BoardSource {
  partyOrgId: string;
  partyName: string;
  isActive: boolean;
  closingDay: number;
  from: string;
  to: string;
  /** 이 달의 주문 수 · 줄 수 · 금액 (열린 달은 지금 셈, 닫힌 달은 굳은 값) */
  orders: number;
  lines: number;
  amount: number;
  unpricedCount: number;
  closed: boolean;
  issued: boolean;
}

export interface BoardRow extends BoardSource {
  stage: BoardStage;
  /** 이 달 청구서에 들어온 돈 · 남은 돈. 청구서가 안 나갔으면 둘 다 0 */
  paid: number;
  unpaid: number;
  /** 지금까지 나간 모든 청구서의 남은 돈 · 그중 기한 지난 것 */
  totalUnpaid: number;
  overdue: number;
}

/**
 * 거래처별 한 줄.
 *
 * ★ **이 달의 미납은 청구서가 나간 뒤에만 셉니다.** 아직 안 보낸 금액을 미납이라 부르면
 *   받을 수 없는 돈을 받을 돈으로 읽습니다.
 * ★ 순서 — 손이 필요한 것부터: 진행 중 → 마감함 → 청구서 보냄 → 입금 완료 → 내역 없음.
 *   같은 단계에서는 금액 큰 순.
 */
export function boardRows(
  sources: BoardSource[],
  invoices: BalanceSource[],
  yearMonth: string,
  today: string,
): BoardRow[] {
  const balance = new Map(balancesByParty(invoices, today).map((b) => [b.partyOrgId, b]));
  const thisMonth = new Map(
    invoices.filter((i) => i.yearMonth === yearMonth).map((i) => [i.partyOrgId, i]),
  );
  const order: BoardStage[] = ['open', 'closed', 'issued', 'paid', 'empty'];

  return sources
    .map((s) => {
      const inv = s.issued ? thisMonth.get(s.partyOrgId) : undefined;
      const unpaid = inv?.unpaid ?? 0;
      const b = balance.get(s.partyOrgId);
      return {
        ...s,
        stage: boardStage({ closed: s.closed, issued: s.issued, lines: s.lines, unpaid }),
        paid: inv?.paid ?? 0,
        unpaid,
        totalUnpaid: b?.unpaid ?? 0,
        overdue: b?.overdue ?? 0,
      };
    })
    .sort(
      (a, b) =>
        order.indexOf(a.stage) - order.indexOf(b.stage) ||
        b.amount - a.amount ||
        a.partyName.localeCompare(b.partyName, 'ko'),
    );
}

export interface BoardTotal {
  parties: number;
  amount: number;
  paid: number;
  unpaid: number;
  totalUnpaid: number;
  overdue: number;
  /** 단계별 거래처 수 */
  stages: Record<BoardStage, number>;
}

export function boardTotal(rows: BoardRow[]): BoardTotal {
  const t: BoardTotal = {
    parties: rows.length,
    amount: 0,
    paid: 0,
    unpaid: 0,
    totalUnpaid: 0,
    overdue: 0,
    stages: { empty: 0, open: 0, closed: 0, issued: 0, paid: 0 },
  };
  for (const r of rows) {
    t.amount += r.amount;
    t.paid += r.paid;
    t.unpaid += r.unpaid;
    t.totalUnpaid += r.totalUnpaid;
    t.overdue += r.overdue;
    t.stages[r.stage] += 1;
  }
  return t;
}

// ---------- 이월 미납 — 청구서에 참고로 적는 지난달까지의 미납 (2026-12-09) ----------

/**
 * ★ **이번 달 청구 금액은 건드리지 않습니다.** 맨 위의 큰 숫자는 이번 달 것 그대로이고,
 *   지난달까지 덜 들어온 돈은 **따로 한 줄**로 적습니다. 합쳐서 한 숫자로 찍으면
 *   "이번 달에 이만큼 만들었다" 와 "지금 내야 할 돈" 이 섞입니다.
 * ★ **기준일을 같이 적습니다.** 미납은 입금이 들어오면 줄어드는 살아 있는 숫자입니다.
 *   발행한 날의 값으로 굳히지 않으므로, 언제 본 값인지가 문서에 있어야 합니다.
 * ★ 치과로 가는 청구서에만 씁니다. 기공료(센터가 주는 돈)에는 안 붙입니다.
 */
export interface CarryOver {
  /** 이 달보다 앞선 청구서들의 미납 합 */
  amount: number;
  /** 미납이 남은 달 — 오래된 것부터 */
  months: string[];
  /** 이번 달에 아직 안 들어온 돈과 합친 값 */
  withCurrent: number;
  /** 이 값을 본 날 (KST) */
  asOf: string;
}

/**
 * @param invoices     이 거래처의 발행된 청구서 (이번 달 것이 있으면 같이)
 * @param currentTotal 이번 달이 아직 발행 전일 때 쓸 금액 — 발행됐으면 그 청구서의 미납을 씁니다
 * @returns 앞선 달에 미납이 없으면 null — 그때는 청구서에 아무것도 안 적습니다
 */
export function carryOver(
  invoices: { yearMonth: string; unpaid: number }[],
  yearMonth: string,
  currentTotal: number,
  asOf: string,
): CarryOver | null {
  const prior = invoices
    .filter((i) => i.yearMonth < yearMonth && i.unpaid > 0)
    .sort((a, b) => a.yearMonth.localeCompare(b.yearMonth));

  if (prior.length === 0) return null;

  const amount = prior.reduce((sum, i) => sum + i.unpaid, 0);
  const current = invoices.find((i) => i.yearMonth === yearMonth);

  return {
    amount,
    months: [...new Set(prior.map((i) => i.yearMonth))],
    withCurrent: amount + (current ? current.unpaid : Math.max(0, currentTotal)),
    asOf,
  };
}

/** '2026-09' → '9월', 해가 다르면 '2025년 12월' */
export function carryOverMonths(months: string[], yearMonth: string): string {
  const year = yearMonth.slice(0, 4);
  return months
    .map((m) => (m.slice(0, 4) === year ? `${Number(m.slice(5, 7))}월` : `${m.slice(0, 4)}년 ${Number(m.slice(5, 7))}월`))
    .join(' · ');
}

// ---------- 청구서 머리의 받는 곳 (2026-12-09) ----------

/** 사업자번호 열 자리를 000-00-00000 으로. 열 자리가 아니면 적힌 그대로 둡니다 */
export function formatBizNo(bizNo: string | null | undefined): string {
  const raw = (bizNo ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  return digits.length === 10 ? `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}` : raw;
}

/**
 * 받는 곳 이름 아래 글 — **두 줄**로 나눕니다 (사용자: "너무 길어 보이는데 · 줄바꿈으로 깔끔하게").
 *   첫 줄  대표 · 사업자번호
 *   둘째 줄 주소
 * 없는 것은 빼고, 줄이 통째로 비면 그 줄도 뺍니다. 화면과 PDF 가 같이 씁니다.
 */
export function partyLines(party: { ceoName: string | null; bizNo: string | null; address: string | null }): string[] {
  const who = [party.ceoName?.trim() && `대표 ${party.ceoName.trim()}`, formatBizNo(party.bizNo) && `사업자번호 ${formatBizNo(party.bizNo)}`]
    .filter(Boolean)
    .join(' · ');
  return [who, party.address?.trim() ?? ''].filter(Boolean);
}

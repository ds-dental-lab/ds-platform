// =========================================================
// 놓을 위치: src/server/domain/signup/index.ts
//
// 가입 신청과 승인. (사용자 결정 2026-08-12 —
//   "회원가입창에서 유저가 디자인 가입 못하게 화면에서 없애줘",
//    "치과랑 기공사 회원 가입이 완료되면 디자인 센터가 승인을 해줘야
//     이용할수 잇게 해줘")
//
// ★ 디자인센터는 **고를 수조차 없습니다.**
//   이 판은 디자인센터가 가운데에 서서 치과와 기공소를 잇는 구조입니다
//   ([[조직 구조]]). 아무나 디자인센터로 가입하면 승인해 줄 사람이
//   자기 자신이 되어, 승인이라는 절차 자체가 뜻을 잃습니다.
//   화면에서 빼는 것으로 끝내지 않고 **표에 제약**을 겁니다.
//
// ★ 가입했다고 쓸 수 있는 것은 아닙니다.
//   가입은 '문을 두드린 것' 이고, 자리에 앉는 것은 승인입니다.
//   승인 전에는 소속이 없어 RLS 가 전부 가립니다 — 화면을 따로
//   잠글 필요가 없습니다. 대신 **왜 안 보이는지**는 말해 줘야 합니다.
// =========================================================
import { LEAKED_PASSWORD_MESSAGE } from '../password-reset';
import { normalizePhone } from '../alimtalk';

/** 스스로 가입할 수 있는 곳. 디자인센터는 여기 없습니다 */
export const SIGNUP_SECTORS = ['clinic', 'lab'] as const;

export type SignupSector = (typeof SIGNUP_SECTORS)[number];

export const SECTOR_LABEL: Record<SignupSector, string> = {
  clinic: '치과',
  lab: '기공소',
};

export const SECTOR_HINT: Record<SignupSector, string> = {
  clinic: '스캔을 보내고 보철을 받습니다',
  lab: '디자인을 받아 보철을 만듭니다',
};

export type SignupStatus = 'pending' | 'approved' | 'rejected';

export const STATUS_LABEL: Record<SignupStatus, string> = {
  pending: '승인 대기',
  approved: '승인됨',
  rejected: '반려',
};

export type Verdict = { ok: true } | { ok: false; reason: string };

/** 최소 비밀번호 길이 — 다른 곳과 같은 값입니다 */
export const MIN_PASSWORD = 8;

export interface SignupForm {
  name: string;
  email: string;
  password: string;
  orgType: string;
  orgName: string;
  /**
   * 휴대전화 — **필수** (사용자 결정 2026-09-11).
   * 가입 알림톡(접수·승인)이 이 번호로 가고, 가입하는 순간 알림톡 번호로 저장됩니다.
   */
  phone: string;
  /** 비밀번호 확인 — 같아야 합니다 (사용자 요청 2026-09-14). 승인 대기 사이에 오타를 잊기 쉽습니다 */
  passwordConfirm: string;
  /**
   * 이메일 확인 — 같아야 합니다 (2026-12-02).
   *
   * ★ 가입할 때의 메일 인증을 없애기로 했습니다 (사용자 — "실제 해보니 번거롭다, 어차피 내가 승인한다").
   *   인증이 하던 일 둘 중 '아무나 못 들어오게' 는 센터의 승인이 이미 막습니다. 남는 것은
   *   '주소를 틀리게 적는 것' 입니다 — 틀린 주소가 남의 메일이면 **비밀번호 찾기 번호가 그 사람에게**
   *   갑니다. 환자 정보가 든 계정입니다. 그래서 두 번 적게 합니다.
   */
  emailConfirm: string;
  /**
   * 이용약관과 개인정보 처리방침에 동의했는가.
   *
   * ★ 약관 제5조 — 이용계약은 **동의하고 신청한 뒤 승인**으로 성립합니다.
   *   동의를 안 받고 가입시키면 그 약관은 그 사람에게 효력이 없습니다.
   *   그래서 화면의 체크박스로 끝내지 않고 규칙으로 막습니다.
   */
  agreed: boolean;
}

/**
 * 가입 신청을 보낼 수 있는가.
 *
 * ★ 순서가 있습니다. 빈 칸부터, 그 다음 모양, 그 다음 길이.
 *   한 번에 다 쏟아 내면 무엇부터 고칠지 모릅니다.
 */
export function checkSignup(form: SignupForm): Verdict {
  if (!form.name.trim()) return { ok: false, reason: '이름을 넣어 주세요' };
  if (!form.orgName.trim()) return { ok: false, reason: '기관 이름을 넣어 주세요' };

  if (!form.phone.trim()) return { ok: false, reason: '휴대전화 번호를 넣어 주세요' };
  // ★ 휴대전화만 — 알림톡은 카카오톡이 깔린 폰으로 갑니다. 유선번호는 조용히 실패합니다
  if (!normalizePhone(form.phone)) return { ok: false, reason: '휴대전화 번호를 확인해 주세요 (010으로 시작)' };

  if (!isSignupSector(form.orgType)) {
    return { ok: false, reason: '치과 또는 기공소를 골라 주세요' };
  }

  const email = form.email.trim();
  if (!email) return { ok: false, reason: '이메일을 넣어 주세요' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, reason: '이메일 모양이 아닙니다' };
  }
  // ★ 대소문자는 가리지 않습니다 — 메일 주소는 그렇게 씁니다. 앞뒤 빈칸도 봐줍니다
  if (email.toLowerCase() !== form.emailConfirm.trim().toLowerCase()) {
    return { ok: false, reason: '이메일이 서로 다릅니다 — 한 번 더 확인해 주세요' };
  }

  if (!form.password) return { ok: false, reason: '비밀번호를 넣어 주세요' };
  if (form.password.length < MIN_PASSWORD) {
    return { ok: false, reason: `비밀번호는 ${MIN_PASSWORD}자 이상으로 해 주세요` };
  }
  if (form.password !== form.passwordConfirm) {
    return { ok: false, reason: '비밀번호가 서로 다릅니다' };
  }

  // ★ 맨 마지막에 봅니다.
  //   동의는 다 적고 나서 하는 것입니다. 빈 칸이 남았는데 "동의해 주세요"
  //   부터 뜨면, 정작 무엇에 동의하는지 못 읽은 채로 체크하게 됩니다.
  if (!form.agreed) {
    return { ok: false, reason: '이용약관과 개인정보 처리방침에 동의해 주세요' };
  }

  return { ok: true };
}

/**
 * ★ 화면이 보낸 값을 믿지 않는 자리입니다.
 *   셀렉박스에서 디자인센터를 지운 것만으로는 아무것도 못 막습니다.
 *   주소로 직접 보내면 그만입니다.
 */
export function isSignupSector(value: string): value is SignupSector {
  return (SIGNUP_SECTORS as readonly string[]).includes(value);
}

// ---------- 승인 ----------

export interface Reviewer {
  orgType: string | null;
  isManager: boolean;
}

/**
 * 승인·반려를 할 수 있는가.
 *
 * ★ 디자인센터의 **관리자**만입니다.
 *   거래처가 하나 늘어난다는 것은 단가·정산이 걸리는 일이라,
 *   금액을 못 보는 사용자가 결정할 일이 아닙니다.
 */
export function canReview(reviewer: Reviewer): boolean {
  return reviewer.orgType === 'design_center' && reviewer.isManager;
}

/** 이미 처리된 신청을 또 만지지 않도록 */
export function checkReviewable(status: SignupStatus): Verdict {
  if (status === 'pending') return { ok: true };

  return {
    ok: false,
    reason:
      status === 'approved'
        ? '이미 승인된 신청입니다'
        : '이미 반려한 신청입니다. 다시 가입해 달라고 안내해 주세요',
  };
}

/**
 * 반려에는 사유가 있어야 합니다.
 *
 * ★ 이유 없이 반려하면 그 사람은 무엇을 고쳐야 할지 모른 채
 *   같은 내용으로 또 신청합니다. 사유는 본인에게 그대로 보입니다.
 */
export function checkRejectReason(reason: string): Verdict {
  if (!reason.trim()) return { ok: false, reason: '반려 사유를 적어 주세요' };
  return { ok: true };
}

// ---------- 기다리는 사람에게 보여 줄 말 ----------

export interface WaitingView {
  title: string;
  body: string;
  /** 다시 가입하라고 안내할 것인가 */
  canRetry: boolean;
}

/**
 * ★ "소속된 조직이 없습니다" 만 띄우면 안 됩니다.
 *   가입은 했는데 화면이 텅 비어 있으면, 사람은 자기가 뭘 잘못했는지
 *   찾다가 전화를 겁니다. 지금 어느 단계인지 말해 줍니다.
 */
export function waitingView(
  status: SignupStatus | null,
  orgName: string,
  rejectReason: string,
): WaitingView {
  if (status === 'pending') {
    return {
      title: '승인을 기다리는 중입니다',
      body: `${orgName} 로 신청하셨습니다. 디자인센터가 확인하면 바로 쓰실 수 있습니다.`,
      canRetry: false,
    };
  }

  if (status === 'rejected') {
    return {
      title: '가입이 반려됐습니다',
      body: rejectReason.trim() || '사유가 적혀 있지 않습니다. 디자인센터에 문의해 주세요.',
      canRetry: true,
    };
  }

  // 신청 기록이 없습니다 — 초대장으로 들어왔는데 자리가 안 붙은 경우
  return {
    title: '소속된 조직이 없습니다',
    body: '초대받은 이메일로 가입했는지 확인해 주세요. 계속 이러면 관리자에게 문의해 주세요.',
    canRetry: false,
  };
}

/**
 * 소속을 **묻다가 실패**했을 때 띄울 말. (2026-10-10 사건)
 *
 * ★★ 전에는 이 경우에도 "소속된 조직이 없습니다" 가 떴습니다.
 *   소속은 멀쩡히 있는데 서버가 답을 못 준 것인데, 화면은 **가입이
 *   잘못된 것처럼** 말했습니다. 사장님은 초대 메일을 뒤지러 갔고,
 *   진짜 까닭(Supabase 쪽 시계 어긋남)을 찾기까지 41시간이 걸렸습니다.
 *
 * ★ **무엇을 하면 되는지**를 적습니다 — 기다렸다 다시 열기. 사람이
 *   할 수 있는 일이 그것뿐일 때는 그렇게 말해 주는 것이 맞습니다.
 *
 * ★★ **말은 부드럽게, 코드는 따로** 둡니다 (사용자 요청 2026-10-10 —
 *   "이용자가 이 글을 보면 당황스러울 것 아니야").
 *   처음 글은 '소속을 서버가 확인해 주지 못한다' 였습니다. 치과 선생님이
 *   읽으면 자기 계정이 잘못된 줄 압니다 — 안심시키려고 쓴 글이 되레
 *   겁을 줍니다. 본문에서 기계 이야기를 걷어내고, 코드는 본문 밖에
 *   **작게 흐리게** 둡니다.
 *
 * ★ 코드를 아예 지우지는 않습니다. 치과에는 뜻 없는 글자지만, 화면을
 *   찍어 보내 주시면 사진만으로 같은 고장인지 압니다. 이번에는 그게
 *   없어서 진단 창을 새로 만들어 배포해야 했습니다.
 */
export function serverTroubleView(code: string | null): WaitingView & {
  /** 화면 구석에 작게. 사람에게 읽히라고 두는 글자가 아닙니다 */
  code: string | null;
} {
  return {
    title: '잠시만 기다려 주세요',
    body:
      '지금 연결이 잠시 고르지 않습니다. 조금 뒤 새로고침하시면 ' +
      '그대로 이어서 쓰실 수 있습니다. 맡기신 자료와 계정은 아무 이상 없습니다.',
    canRetry: false,
    code,
  };
}

// ---------- 가입이 막혔을 때 뭐라고 할 것인가 ----------

/**
 * 인증 서버가 가입을 거절했을 때 화면에 띄울 말.
 *
 * ★★ **영어가 그대로 새고 있었습니다** (2026-08-21).
 *   전에는 `가입하지 못했습니다: ${message}` 였습니다. 치과 원장님이
 *   보는 화면에 `email rate limit exceeded` 가 그대로 찍힙니다.
 *   무슨 말인지도, 무엇을 해야 하는지도 알 수 없습니다.
 *
 * ★ 실제로 그 일이 났습니다. 메일이 안 온다는 말을 듣고 찔러 보니
 *   `over_email_send_rate_limit` 이었습니다 — 기본 메일 서비스는
 *   시간당 몇 통뿐입니다. 그때 화면이 저 영어를 보여 줬습니다.
 *
 * ★ **무엇을 하면 되는지**까지 말합니다. "안 됩니다" 만으로는
 *   전화를 걸게 만듭니다.
 */
export function signupFailure(raw: string | null | undefined): string {
  const text = (raw ?? '').toLowerCase();

  if (text.includes('already')) return '이미 가입된 이메일입니다. 로그인해 주세요.';

  if (text.includes('rate limit') || text.includes('too many')) {
    return (
      '지금은 확인 메일을 더 보낼 수 없습니다. ' +
      '잠시 뒤(한 시간쯤) 다시 해 주시거나, 디자인센터로 연락 주시면 바로 열어 드립니다.'
    );
  }

  if (text.includes('weak') || text.includes('easy to guess') || text.includes('pwned')) {
    // ★ 문장은 password-reset 이 쥡니다 — 가입과 찾기가 같은 말을 해야 합니다
    return LEAKED_PASSWORD_MESSAGE;
  }

  if (text.includes('at least')) {
    return `비밀번호는 ${MIN_PASSWORD}자 이상으로 해 주세요.`;
  }

  if (text.includes('email address') && text.includes('invalid')) {
    return '이메일 주소를 다시 확인해 주세요.';
  }

  if (text.includes('signups not allowed') || text.includes('disabled')) {
    return '지금은 가입을 받지 않습니다. 디자인센터로 연락 주세요.';
  }

  return '가입하지 못했습니다. 잠시 뒤에 다시 해 주세요.';
}

/**
 * 인증 서버가 "성공" 이라고 했지만 실은 **이미 있는 주소**인가.
 *
 * ★★ **화면이 거짓말을 하고 있었습니다** (2026-08-21).
 *   사장님이 이미 쓰는 주소로 가입해 보고 "메일이 안 온다" 고
 *   하셨습니다. 찔러 보니 메일은 애초에 안 나갔습니다 —
 *   `confirmation_sent_at` 이 그대로였습니다.
 *
 * ★ 왜 오류가 안 오나. **주소 캐내기를 막으려고** 그렇습니다.
 *   "이미 가입됨" 을 그대로 알려 주면, 주소를 하나씩 넣어 보며
 *   "이 사람이 여기 회원이구나" 를 알아낼 수 있습니다.
 *   그래서 인증 서버는 가짜 성공을 돌려줍니다.
 *
 * ★ 다만 **표시는 남습니다** — `identities` 가 빈 배열로 옵니다.
 *   진짜 새 가입이면 한 개 이상 들어 있습니다.
 *
 * ★ 아직 메일 확인을 안 한 계정은 다릅니다. 그때는 확인 메일을
 *   **다시 보내 주고** identities 도 채워서 줍니다 — 그건 진짜로
 *   메일이 간 것이니 "보냈습니다" 가 맞습니다.
 */
export function looksAlreadyRegistered(
  user: { identities?: unknown[] | null } | null | undefined,
): boolean {
  if (!user) return false;
  return Array.isArray(user.identities) && user.identities.length === 0;
}

// ---------- 비밀번호 적합성 막대 (2026-09-14) ----------

export interface PasswordStrength {
  /** 0 = 아직 안 적음, 1~4 = 채워질 칸 수 */
  level: 0 | 1 | 2 | 3 | 4;
  label: string;
}

/**
 * 가입 화면의 적합성 막대. **안내일 뿐 막지는 않습니다** — 막는 것은 8자 규칙과
 * 인증 서버의 유출 비밀번호 검사입니다. 막대가 '보통' 이어도 가입됩니다.
 *
 *   8자 미만                         1 짧음
 *   8자 이상 · 한 종류(숫자만 등)     1 약함
 *   8자 이상 · 두 종류               2 보통
 *   8자 이상 · 세 종류 / 12자 · 두 종류 3 안전
 *   12자 이상 · 세 종류 이상          4 매우 안전
 *   (종류 = 소문자 · 대문자 · 숫자 · 기호)
 */
export function passwordStrength(password: string): PasswordStrength {
  if (!password) return { level: 0, label: '' };
  if (password.length < MIN_PASSWORD) return { level: 1, label: '짧음' };

  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((re) => re.test(password)).length;
  const long = password.length >= 12;

  if (long && kinds >= 3) return { level: 4, label: '매우 안전' };
  if (kinds >= 3 || (long && kinds >= 2)) return { level: 3, label: '안전' };
  if (kinds === 2) return { level: 2, label: '보통' };
  return { level: 1, label: '약함' };
}

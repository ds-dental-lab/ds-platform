// =========================================================
// 놓을 위치: src/app/(auth)/signup/page.tsx
//
// 가입. 로그인 화면과 같은 모양을 씁니다.
//
// ★ 가입만으로는 아무 데도 못 들어갑니다.
//   소속이 있어야 자리에 앉습니다. 소속이 없으면 볼 화면도 데이터도
//   없습니다 — RLS 가 전부 가립니다. 그래서 가입 자체를 잠글 필요가
//   없습니다. 막는 것은 소속입니다.
//
// ★ 들어오는 길이 둘입니다.
//   ① 스스로 신청 — 치과·기공소가 기관 이름을 적고 신청하면
//      **디자인센터가 승인**해야 자리가 생깁니다 (사용자 결정 2026-08-12).
//   ② 초대장 — 이미 있는 조직의 관리자가 직원을 부른 경우.
//      이때는 초대받은 그 이메일로 가입해야 합니다.
//
// ★ 디자인센터는 고를 수 없습니다.
//   *"회원가입창에서 유저가 디자인 가입 못하게 화면에서 없애줘"*.
//   화면에서 지우는 것으로 끝내지 않습니다 — signup_requests 의 check
//   제약이 마지막으로 막습니다. 주소로 직접 보내면 그만이니까요.
//
// ★ 메일 확인이 켜져 있으면 가입 직후 세션이 없습니다.
//   그때는 "메일함을 확인해 주세요" 로 갈라 줍니다. 그냥 로그인 화면으로
//   보내면 왜 안 되는지 모른 채 비밀번호만 다시 칩니다.
// =========================================================

'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { normalizePhone } from '@/server/domain/alimtalk';
import { notifySignupRequested } from '@/server/actions/signup-notify';
import DenFlowLogo from '@/components/brand/DenFlowLogo';
import {
  SIGNUP_SECTORS,
  SECTOR_LABEL,
  SECTOR_HINT,
  checkSignup,
  signupFailure,
  looksAlreadyRegistered,
  MIN_PASSWORD,
  type SignupSector,
  passwordStrength,
} from '@/server/domain/signup';

/**
 * 고르는 칸에 들어가는 그림.
 *
 * ★ 둘 다 이(齒)를 씁니다 — 다만 **주변이 다릅니다.**
 *   전혀 다른 물건(의자·작업대)으로 그려 봤더니 44px 에서는 무슨
 *   모양인지 안 읽혔습니다. 같은 이를 놓고 **치과는 사람이 오는 곳,
 *   기공소는 만드는 곳**이라는 것만 덧붙이는 편이 훨씬 빨리 갈립니다.
 *
 * ★ 이 모양은 지어내지 않고 치식도가 쓰는 것을 그대로 씁니다
 *   (components/dental/ToothChart/toothShapes — 제1대구치).
 *   같은 제품 안에서 이가 두 가지 모양으로 그려지면 안 됩니다.
 */
const TOOTH =
  'M 3 42 C 3 14 22 2 38 10 C 45 14 48 22 50 28 C 52 22 55 14 62 10 C 78 2 97 14 97 42 ' +
  'C 97 72 84 96 62 98 C 54 99 46 99 38 98 C 16 96 3 72 3 42 Z';

const SECTOR_ART: Record<SignupSector, React.ReactNode> = {
  // 치과 — 이 + 의료 십자. 진료하는 곳입니다
  clinic: (
    <svg viewBox="0 0 100 100" fill="none" aria-hidden="true">
      <path
        d={TOOTH}
        transform="translate(2 2) scale(0.6)"
        stroke="currentColor"
        strokeWidth="7"
        strokeLinejoin="round"
      />
      <circle cx="76" cy="76" r="16" stroke="currentColor" strokeWidth="7" />
      <path d="M76 68v16M68 76h16" stroke="currentColor" strokeWidth="7" strokeLinecap="round" />
    </svg>
  ),
  // 기공소 — 이 + 톱니바퀴. 만드는 곳입니다
  lab: (
    <svg viewBox="0 0 100 100" fill="none" aria-hidden="true">
      <path
        d={TOOTH}
        transform="translate(2 2) scale(0.6)"
        stroke="currentColor"
        strokeWidth="7"
        strokeLinejoin="round"
      />
      <circle cx="76" cy="76" r="9" stroke="currentColor" strokeWidth="7" />
      <path
        d="M76 58v5M76 89v5M94 76h-5M63 76h-5M88.7 63.3l-3.5 3.5M66.8 85.2l-3.5 3.5M88.7 88.7l-3.5-3.5M66.8 66.8l-3.5-3.5"
        stroke="currentColor"
        strokeWidth="7"
        strokeLinecap="round"
      />
    </svg>
  ),
};

export default function SignupPage() {
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [emailConfirm, setEmailConfirm] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [name, setName] = useState('');
  const [orgType, setOrgType] = useState<SignupSector>('clinic');
  const [orgName, setOrgName] = useState('');
  const [phone, setPhone] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const [mailSent, setMailSent] = useState(false);
  const [loading, setLoading] = useState(false);

  /*
    ★ 홈페이지의 '무료 테스트 신청' 으로 왔으면 안내 한 줄을 띄웁니다 (사용자 2026-11-19).
      왜 가입 화면이 떴는지 모르면 여기서 닫습니다.
    ★ 주소의 표시만 읽습니다. 가입 신청에는 아무것도 싣지 않습니다 — 승인 목록에
      표시를 남기려면 DB 칸이 필요하고, 그것은 따로 하기로 했습니다.
  */
  // ★ 서버가 그릴 때는 false, 브라우저에서만 주소를 읽습니다 — 그려 놓은 것과 어긋나지 않게
  const fromTrial = useSyncExternalStore(
    () => () => {},
    () => new URLSearchParams(window.location.search).get('trial') === '1',
    () => false,
  );

  const strength = passwordStrength(password);
  // 다 적기 전에는 빨간 말을 안 띄웁니다 — 확인 칸 길이가 비밀번호 이상일 때부터
  // 다 적었는데 다를 때만 — 치는 도중에는 빨갛게 하지 않습니다
  const emailMismatch =
    emailConfirm.trim().length > 0 &&
    emailConfirm.trim().length >= email.trim().length &&
    emailConfirm.trim().toLowerCase() !== email.trim().toLowerCase();
  const confirmMismatch = passwordConfirm.length > 0 && passwordConfirm.length >= password.length && passwordConfirm !== password;

  async function handleSignup() {
    const verdict = checkSignup({ name, email, emailConfirm, password, passwordConfirm, orgType, orgName, phone, agreed });
    if (!verdict.ok) {
      setError(verdict.reason);
      return;
    }

    setError('');
    setLoading(true);

    const supabase = createClient();
    const { data, error: signError } = await supabase.auth.signUp({
      email,
      password,
      /*
        ★ 기관 정보를 여기 실어 보냅니다.
          가입 직후에는 세션이 없어(메일 확인) 서버 액션을 부를 수
          없습니다. DB 트리거(handle_new_user)가 이 값을 읽어
          신청서를 만듭니다 — 사람 손을 한 번도 안 거칩니다.
      */
      options: { data: { name: name.trim(), org_type: orgType, org_name: orgName.trim(), tel: normalizePhone(phone) } },
    });

    setLoading(false);

    if (signError) {
      /*
        ★ 인증 서버의 말은 영어입니다. 그대로 보여 주면 치과 원장님
          화면에 `email rate limit exceeded` 가 찍힙니다 — 실제로
          그랬습니다 (2026-08-21). 무슨 말인지도, 무엇을 해야 하는지도
          알 수 없습니다.
      */
      setError(signupFailure(signError.message));
      return;
    }

    /*
      ★★ **여기서 화면이 거짓말을 하고 있었습니다** (2026-08-21).
        이미 가입된 주소로 신청하면 인증 서버가 **오류 대신 성공**을
        돌려줍니다(주소 캐내기 방지). 그대로 믿고 "확인 메일을
        보냈습니다" 를 띄웠는데, 메일은 애초에 안 나갑니다.
        사장님이 오지 않을 메일을 기다리셨습니다.

        빈 identities 가 그 표시입니다.
    */
    if (looksAlreadyRegistered(data.user)) {
      setError('이미 가입된 이메일입니다. 로그인해 주세요.');
      return;
    }

    /*
      ★ 센터에 알립니다 (2026-09-05 — "실제로 해보니까 알림이 오는 게 없어").
        신청서는 DB 트리거가 만들고 종도 트리거가 넣지만, 푸시·메일은
        Node 가 해야 해서 여기서 한 번 찔러 줍니다. 기다리지 않습니다 —
        가입한 사람이 센터 알림 때문에 멈춰 있을 이유가 없습니다.
        (한 번만 가도록 서버가 표시를 찍습니다 — events/approval-alert)
    */
    if (data.user?.id) void notifySignupRequested(data.user.id);

    // 메일 확인이 켜져 있으면 여기서 세션이 없습니다
    if (!data.session) {
      setMailSent(true);
      return;
    }

    router.push('/');
    router.refresh();
  }

  return (
    <div className="auth-stage">
      <style>{css}</style>

      <div className="auth-card">
        <div className="auth-logo">
          <DenFlowLogo markHeight={26} fontSize={24} />
        </div>

        {mailSent ? (
          <>
            <p className="auth-done">
              <b>{email}</b> 으로 확인 메일을 보냈습니다.
              <br />
              메일 안의 링크를 누르면 가입이 끝납니다.
            </p>

            {/* ★ 여기서 끝이 아니라는 것을 지금 말해 줍니다.
                메일 확인만 하고 "왜 안 들어가지네" 하며 기다리는 일을 막습니다 */}
            <p className="auth-hint">
              그다음 <b>디자인센터의 승인</b>이 있어야 이용할 수 있습니다. 승인되면
              바로 로그인하실 수 있습니다.
            </p>
            <Link href="/login" className="btn-primary btn-link">
              로그인으로
            </Link>
          </>
        ) : (
          <>
            {fromTrial && (
              <p className="auth-trial">
                <b>처음 두 건은 무료 테스트입니다.</b>
                <br />
                가입이 승인되면 바로 주문하실 수 있습니다.
              </p>
            )}

            {/* ★ 승인이 필요하다는 것을 누르기 전에 알려 줍니다 */}
            <p className="auth-hint">
              가입하면 <b>디자인센터의 승인</b> 뒤에 이용할 수 있습니다. 직원으로
              초대받으셨다면 <b>초대받은 그 이메일</b>로 가입해 주세요.
            </p>

            {/*
              ★ 어느 쪽인지부터 크게 묻습니다.
                이 화면에서 가장 중요한 갈림길입니다 — 여기가 갈리면
                기관 이름의 뜻도, 승인 뒤에 열리는 화면도 통째로 달라집니다.
                셀렉박스 한 줄로 두면 이메일·비밀번호 사이에 묻혀서,
                잘못 고른 채 끝까지 가서 승인 단계에서야 발견됩니다.

              ★ 디자인센터는 여기 없습니다 (domain/signup 의 SIGNUP_SECTORS).
                화면에서 빼는 것으로 끝내지 않습니다 — 표의 check 제약이
                마지막으로 막습니다.
            */}
            <p className="pick-ask">어디에서 쓰시나요?</p>

            <div className="sector-pick">
              {SIGNUP_SECTORS.map((sector) => (
                <button
                  key={sector}
                  type="button"
                  className={'sector' + (orgType === sector ? ' on' : '')}
                  aria-pressed={orgType === sector}
                  onClick={() => setOrgType(sector)}
                >
                  <span className="sector-art">{SECTOR_ART[sector]}</span>
                  <b>{SECTOR_LABEL[sector]}</b>
                  <i>{SECTOR_HINT[sector]}</i>
                  <span className="sector-tick" aria-hidden="true">
                    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2.5 7.4 5.6 10.5 11.5 3.8" />
                    </svg>
                  </span>
                </button>
              ))}
            </div>

            <div className="auth-fields">
              <input
                className="ctl"
                type="text"
                placeholder={`${SECTOR_LABEL[orgType]} 이름`}
                value={orgName}
                autoComplete="organization"
                onChange={(e) => setOrgName(e.target.value)}
              />

              <input
                className="ctl"
                type="text"
                placeholder="이름 (담당자)"
                value={name}
                autoComplete="name"
                onChange={(e) => setName(e.target.value)}
              />

              {/*
                ★ 필수 (사용자 결정 2026-09-11). 가입 접수·승인 알림톡이 이 번호로 가고,
                  가입하는 순간 알림톡 받을 번호로 저장됩니다(계정정보에서 끄거나 바꿈).
              */}
              <input
                className="ctl"
                type="tel"
                inputMode="numeric"
                placeholder="휴대전화 (알림톡 받을 번호)"
                value={phone}
                autoComplete="tel"
                onChange={(e) => setPhone(e.target.value)}
              />

              <input
                className="ctl"
                type="email"
                /*
                  ★ 이 주소로 로그인합니다.
                    가입할 때만 쓰는 확인용 주소라고 오해하면, 회사 대표
                    메일이나 원장님 개인 메일을 아무거나 적습니다. 그러면
                    나중에 "아이디가 뭐였죠" 가 반드시 옵니다.
                    다른 칸과 같은 방식으로 괄호 안에 적습니다.
                */
                placeholder="이메일 (로그인 아이디)"
                value={email}
                autoComplete="username"
                onChange={(e) => setEmail(e.target.value)}
              />

              {/*
                ★ 이메일을 한 번 더 (2026-12-02). 가입 때의 메일 인증을 없애는 대신입니다 —
                  틀린 주소로 가입되면 비밀번호 찾기 번호가 남에게 갑니다 (domain/signup 의 주석).
                ★ 붙여넣기를 막지 않습니다. 막으면 긴 주소를 두 번 치다 둘 다 틀립니다.
              */}
              <input
                className={'ctl' + (emailMismatch ? ' bad' : '')}
                type="email"
                placeholder="이메일 한 번 더"
                value={emailConfirm}
                autoComplete="off"
                aria-invalid={emailMismatch || undefined}
                onChange={(e) => setEmailConfirm(e.target.value)}
              />
              {emailMismatch && <p className="pw-mismatch">이메일이 서로 다릅니다</p>}

              <div className="pw-wrap">
                <input
                  className="ctl"
                  type={showPw ? 'text' : 'password'}
                  placeholder={`비밀번호 (${MIN_PASSWORD}자 이상)`}
                  value={password}
                  autoComplete="new-password"
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSignup()}
                />
                <button
                  type="button"
                  className="eye"
                  aria-label="비밀번호 표시"
                  onClick={() => setShowPw(!showPw)}
                >
                  <svg width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M1.8 10S4.7 4.8 10 4.8 18.2 10 18.2 10 15.3 15.2 10 15.2 1.8 10 1.8 10Z" />
                    <circle cx="10" cy="10" r="2.6" />
                  </svg>
                </button>
              </div>

              {/*
                ★ 적합성 막대 (사용자 요청 2026-09-14). 안내일 뿐 막지 않습니다 —
                  막는 것은 8자 규칙과 인증 서버의 유출 비밀번호 검사입니다.
              */}
              {password && (
                <div className={`pw-meter lv${strength.level}`} aria-live="polite">
                  <span className="pw-meter-name">비밀번호 적합성</span>
                  <span className="pw-bars" aria-hidden="true">
                    {[1, 2, 3, 4].map((n) => (
                      <i key={n} className={n <= strength.level ? 'on' : ''} />
                    ))}
                  </span>
                  <b>{strength.label}</b>
                </div>
              )}

              {/* ★ 비밀번호 확인 (2026-09-14) — 승인을 기다리는 사이 오타를 잊습니다 */}
              <input
                className={'ctl' + (confirmMismatch ? ' bad' : '')}
                type={showPw ? 'text' : 'password'}
                placeholder="비밀번호 확인"
                value={passwordConfirm}
                autoComplete="new-password"
                onChange={(e) => setPasswordConfirm(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSignup()}
              />
              {confirmMismatch && <p className="pw-mismatch">비밀번호가 서로 다릅니다</p>}
            </div>

            {/*
              ★ 동의를 받고 나서야 이용계약이 섭니다 (약관 제5조).
                전에는 "가입하면 처리방침에 따라 처리됩니다" 라는 안내문만
                있었습니다. 그건 알림이지 동의가 아닙니다.

              ★ 두 문서를 **새 탭**으로 엽니다.
                같은 탭에서 열면 여기까지 적은 것이 전부 날아갑니다.
                읽고 오라고 해 놓고 처음부터 다시 적게 하면 안 읽습니다.

              ★ 한 칸으로 묶었습니다.
                둘 다 필수라 따로 받아도 고를 여지가 없습니다. 나중에
                광고 수신처럼 **선택** 동의가 생기면 그때 칸을 나눕니다.
            */}
            <label className="agree">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
              />
              <span>
                <Link href="/terms" className="link strong" target="_blank" rel="noreferrer">
                  이용약관
                </Link>
                과{' '}
                <Link href="/privacy" className="link strong" target="_blank" rel="noreferrer">
                  개인정보 처리방침
                </Link>
                에 동의합니다.
              </span>
            </label>

            {error && <p className="auth-err">{error}</p>}

            <button className="btn-primary" onClick={handleSignup} disabled={loading}>
              {loading ? '가입 중…' : '가입'}
            </button>

            <p className="auth-join">
              이미 계정이 있으신가요?{' '}
              <Link href="/login" className="link strong">
                로그인
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}

const css = `
.auth-stage{
  --surface:#FFFFFF; --line-2:#DDE2EA; --ink:#1A2130; --ink-2:#4A5567;
  --brand:#1279E8; --brand-dark:#0F68C9; --danger:#D8453F; --bg:#F4F6F9;
  min-height:100vh; background:var(--bg); color:var(--ink);
  display:grid; place-items:center; padding:24px;
  font-family:Pretendard,-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo',sans-serif;
}
.auth-card{
  width:100%; max-width:380px; background:var(--surface);
  border:1px solid #E8EBF0; border-radius:10px; padding:38px 32px 30px;
  box-shadow:0 1px 3px rgba(26,33,48,.04);
}
.auth-logo{display:flex; align-items:center; justify-content:center; gap:10px; margin-bottom:26px}
.auth-hint{
  margin:0 0 16px; padding:10px 12px; border-radius:6px; background:#FEF8EC;
  font-size:12.5px; line-height:1.6; color:#8A6320;
}
.auth-hint b{font-weight:700}
.auth-trial{
  margin:0 0 12px; padding:12px 14px; border-radius:6px; border:1px solid #C9D3D9; background:#fff;
  font-size:13.5px; line-height:1.65; color:#3D4E60;
}
.auth-trial b{font-weight:800; color:#14263A; font-size:15px}
.pick-ask{margin:0 0 9px; font-size:12.5px; font-weight:700; color:var(--ink-2)}
.sector-pick{display:grid; grid-template-columns:1fr 1fr; gap:9px; margin-bottom:14px}
.sector{
  position:relative; display:flex; flex-direction:column; align-items:center; gap:3px;
  padding:18px 10px 15px; border-radius:9px; border:1.5px solid var(--line-2);
  background:var(--surface); cursor:pointer; text-align:center; color:#98A2B3;
  transition:border-color .12s, background .12s, color .12s, box-shadow .12s;
}
.sector-art{display:block; width:54px; height:54px; margin-bottom:5px}
.sector-art svg{width:100%; height:100%; display:block}
.sector b{font-size:16px; font-weight:800; letter-spacing:-0.02em; color:var(--ink)}
.sector i{font-size:11.5px; font-style:normal; color:#98A2B3; line-height:1.45; word-break:keep-all}
.sector:hover{border-color:#B6C6DC; background:#FAFCFF}
.sector.on{border-color:var(--brand); background:#F2F7FE; color:var(--brand);
  box-shadow:0 0 0 3px rgba(18,121,232,.10)}
.sector.on b{color:var(--brand)}
.sector.on i{color:#5B7FB0}
.sector-tick{
  position:absolute; top:8px; right:8px; width:17px; height:17px; border-radius:50%;
  display:grid; place-items:center; background:var(--brand); color:#fff; opacity:0;
  transition:opacity .12s;
}
.sector.on .sector-tick{opacity:1}
.auth-done{margin:0 0 20px; text-align:center; font-size:13.5px; line-height:1.7; color:var(--ink-2)}
.auth-done b{color:var(--ink); font-weight:700}
.auth-fields{display:flex; flex-direction:column; gap:9px}
.ctl{
  width:100%; height:44px; padding:0 13px; border-radius:5px;
  border:1px solid var(--line-2); background:var(--surface); outline:none; font-size:14px;
  transition:border-color .12s, box-shadow .12s;
}
.ctl:focus{border-color:var(--brand); box-shadow:0 0 0 3px rgba(18,121,232,.12)}
.ctl::placeholder{color:#BAC2CE}
.pw-wrap{position:relative}
.pw-wrap .ctl{padding-right:44px}
.eye{
  position:absolute; right:11px; top:50%; transform:translateY(-50%);
  width:26px; height:26px; border-radius:5px; display:grid; place-items:center;
  color:#98A2B3; background:none; border:none; cursor:pointer;
}
.eye:hover{color:var(--ink-2); background:var(--bg)}
.pw-meter{display:flex; align-items:center; gap:10px; margin:-1px 1px 2px; font-size:12px; color:#98A2B3}
.pw-meter-name{flex-shrink:0}
.pw-bars{flex:1; display:grid; grid-template-columns:repeat(4,1fr); gap:5px}
.pw-bars i{height:5px; border-radius:3px; background:#E8EBF0; transition:background .15s}
.pw-meter b{flex-shrink:0; min-width:52px; text-align:right; font-weight:700; color:var(--ink-2)}
.pw-meter.lv1 .pw-bars i.on{background:#E5484D} .pw-meter.lv1 b{color:#D8453F}
.pw-meter.lv2 .pw-bars i.on{background:#F5A524} .pw-meter.lv2 b{color:#B7791F}
.pw-meter.lv3 .pw-bars i.on, .pw-meter.lv4 .pw-bars i.on{background:#3DC46E}
.pw-meter.lv3 b, .pw-meter.lv4 b{color:#1A7F37}
.ctl.bad{border-color:var(--danger)}
.pw-mismatch{margin:-4px 1px 0; font-size:12px; color:var(--danger)}
.agree{
  display:flex; align-items:flex-start; gap:8px; margin-top:14px;
  font-size:12.5px; line-height:1.55; color:var(--ink-2); cursor:pointer;
}
.agree input{
  width:15px; height:15px; margin:1px 0 0; flex-shrink:0;
  accent-color:var(--brand); cursor:pointer;
}
.auth-err{margin:12px 0 0; font-size:13px; color:var(--danger); line-height:1.5}
.btn-primary{
  display:block; width:100%; height:48px; margin-top:18px; border-radius:5px; border:none;
  background:var(--brand); color:#fff; font-size:15px; font-weight:700;
  letter-spacing:-0.02em; cursor:pointer; transition:background .12s; text-align:center;
}
.btn-link{line-height:48px; text-decoration:none}
.btn-primary:hover:not(:disabled){background:var(--brand-dark)}
.btn-primary:disabled{background:#D5DAE2; color:#8E98A8; cursor:not-allowed}
.auth-join{margin:22px 0 0; text-align:center; font-size:13px; color:var(--ink-2)}
.link{color:var(--ink-2); cursor:pointer; text-decoration:none}
.link.strong{font-weight:600; color:var(--brand)}
`;

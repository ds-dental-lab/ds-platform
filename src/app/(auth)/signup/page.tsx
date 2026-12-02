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

  const fields = (
    <>
      {/*
        ★ 어느 쪽인지부터 묻습니다. 이 화면에서 가장 중요한 갈림길입니다 — 여기가 갈리면
          기관 이름의 뜻도, 승인 뒤에 열리는 화면도 통째로 달라집니다.
        ★ 디자인센터는 여기 없습니다 (domain/signup 의 SIGNUP_SECTORS). 화면에서 빼는 것으로
          끝내지 않습니다 — 표의 check 제약이 마지막으로 막습니다.
        ★ 큰 그림 카드 둘이던 것을 **한 줄 고르기**로 줄였습니다 (2026-12-02 — "구식인 것 같네").
          고른 쪽의 설명은 바로 아래 한 줄로 나옵니다.
      */}
      <div className="su-group">
        <p className="su-label" id="su-sector">
          어디에서 쓰시나요?
        </p>
        <div className="su-seg" role="group" aria-labelledby="su-sector">
          {SIGNUP_SECTORS.map((sector) => (
            <button
              key={sector}
              type="button"
              className={'su-seg-btn' + (orgType === sector ? ' on' : '')}
              aria-pressed={orgType === sector}
              onClick={() => setOrgType(sector)}
            >
              {SECTOR_LABEL[sector]}
            </button>
          ))}
        </div>
        <p className="su-help">{SECTOR_HINT[orgType]}</p>
      </div>

      <div className="su-group">
        <label className="su-field">
          <span className="su-label">{SECTOR_LABEL[orgType]} 이름</span>
          <input
            className="su-ctl"
            type="text"
            value={orgName}
            autoComplete="organization"
            onChange={(e) => setOrgName(e.target.value)}
          />
        </label>

        <div className="su-row">
          <label className="su-field">
            <span className="su-label">담당자 이름</span>
            <input className="su-ctl" type="text" value={name} autoComplete="name" onChange={(e) => setName(e.target.value)} />
          </label>

          {/*
            ★ 필수 (사용자 결정 2026-09-11). 가입 접수·승인 알림톡이 이 번호로 가고,
              가입하는 순간 알림톡 받을 번호로 저장됩니다(계정정보에서 끄거나 바꿈).
          */}
          <label className="su-field">
            <span className="su-label">휴대전화</span>
            <input
              className="su-ctl"
              type="tel"
              inputMode="numeric"
              placeholder="010-0000-0000"
              value={phone}
              autoComplete="tel"
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
        </div>
        <p className="su-help">승인 소식을 이 번호의 카카오톡으로 알려 드립니다.</p>
      </div>

      <div className="su-group">
        {/*
          ★ 이 주소로 로그인합니다. 가입할 때만 쓰는 확인용 주소라고 오해하면 아무 메일이나 적고,
            나중에 "아이디가 뭐였죠" 가 반드시 옵니다. 그래서 이름표에 적습니다.
        */}
        <label className="su-field">
          <span className="su-label">이메일 (로그인 아이디)</span>
          <input
            className="su-ctl"
            type="email"
            value={email}
            autoComplete="username"
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>

        {/*
          ★ 이메일을 한 번 더 (2026-12-02). 가입 때의 메일 인증을 없애는 대신입니다 —
            틀린 주소로 가입되면 비밀번호 찾기 번호가 남에게 갑니다 (domain/signup 의 주석).
          ★ 붙여넣기를 막지 않습니다. 막으면 긴 주소를 두 번 치다 둘 다 틀립니다.
        */}
        <label className="su-field">
          <span className="su-label">이메일 한 번 더</span>
          <input
            className={'su-ctl' + (emailMismatch ? ' bad' : '')}
            type="email"
            value={emailConfirm}
            autoComplete="off"
            aria-invalid={emailMismatch || undefined}
            onChange={(e) => setEmailConfirm(e.target.value)}
          />
        </label>
        {emailMismatch && <p className="su-bad">이메일이 서로 다릅니다</p>}
        <p className="su-help">직원으로 초대받으셨다면 초대받은 그 이메일로 가입해 주세요.</p>
      </div>

      <div className="su-group">
        <label className="su-field">
          <span className="su-label">비밀번호 ({MIN_PASSWORD}자 이상)</span>
          <span className="su-pw">
            <input
              className="su-ctl"
              type={showPw ? 'text' : 'password'}
              value={password}
              autoComplete="new-password"
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSignup()}
            />
            <button
              type="button"
              className="su-eye"
              aria-label={showPw ? '비밀번호 가리기' : '비밀번호 보기'}
              aria-pressed={showPw}
              onClick={() => setShowPw(!showPw)}
            >
              <svg width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M1.8 10S4.7 4.8 10 4.8 18.2 10 18.2 10 15.3 15.2 10 15.2 1.8 10 1.8 10Z" />
                <circle cx="10" cy="10" r="2.6" />
              </svg>
            </button>
          </span>
        </label>

        {/*
          ★ 적합성 막대 (사용자 요청 2026-09-14). 안내일 뿐 막지 않습니다 —
            막는 것은 8자 규칙과 인증 서버의 유출 비밀번호 검사입니다.
        */}
        {password && (
          <div className={`su-meter lv${strength.level}`} aria-live="polite">
            <span className="su-bars" aria-hidden="true">
              {[1, 2, 3, 4].map((n) => (
                <i key={n} className={n <= strength.level ? 'on' : ''} />
              ))}
            </span>
            <b>{strength.label}</b>
          </div>
        )}

        {/* ★ 비밀번호 확인 (2026-09-14) — 승인을 기다리는 사이 오타를 잊습니다 */}
        <label className="su-field">
          <span className="su-label">비밀번호 한 번 더</span>
          <input
            className={'su-ctl' + (confirmMismatch ? ' bad' : '')}
            type={showPw ? 'text' : 'password'}
            value={passwordConfirm}
            autoComplete="new-password"
            aria-invalid={confirmMismatch || undefined}
            onChange={(e) => setPasswordConfirm(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSignup()}
          />
        </label>
        {confirmMismatch && <p className="su-bad">비밀번호가 서로 다릅니다</p>}
      </div>

      {/*
        ★ 동의를 받고 나서야 이용계약이 섭니다 (약관 제5조). 안내문이 아니라 동의입니다.
        ★ 두 문서를 **새 탭**으로 엽니다. 같은 탭에서 열면 여기까지 적은 것이 전부 날아갑니다.
        ★ 한 칸으로 묶었습니다. 둘 다 필수라 따로 받아도 고를 여지가 없습니다.
      */}
      <label className="su-agree">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>
          <Link href="/terms" className="su-link" target="_blank" rel="noreferrer">
            이용약관
          </Link>
          과{' '}
          <Link href="/privacy" className="su-link" target="_blank" rel="noreferrer">
            개인정보 처리방침
          </Link>
          에 동의합니다.
        </span>
      </label>

      {error && (
        <p className="su-err" role="alert">
          {error}
        </p>
      )}

      {/* ★ 단추는 일어나는 일을 그대로 말합니다 — 누르면 '신청' 이 들어가고, 승인은 그다음입니다 */}
      <button className="su-btn" onClick={handleSignup} disabled={loading}>
        {loading ? '신청하는 중…' : '거래 신청하기'}
      </button>

      <p className="su-foot">
        이미 계정이 있으신가요?{' '}
        <Link href="/login" className="su-link">
          로그인
        </Link>
      </p>
    </>
  );

  return (
    <div className="su-stage">
      <style>{css}</style>
      {/* ★ 글꼴은 홈페이지와 같은 프리텐다드 — 홈페이지에서 넘어온 사람에게 같은 회사로 보이게 */}
      <link
        rel="stylesheet"
        precedence="default"
        href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
      />

      {/*
        ★ 왼쪽은 **이 다음에 무슨 일이 일어나는가** 입니다 (2026-12-02 다시 짬).
          전에는 노란 상자 한 줄로 "승인 뒤에 이용할 수 있습니다" 만 적혀 있었습니다. 신청 → 승인 → 주문은
          진짜 순서라 번호를 붙입니다. 폰에서는 위쪽 띠로 접힙니다.
      */}
      <aside className="su-side">
        <Link href="/" className="su-home" aria-label="덴플로우 홈페이지로">
          <DenFlowLogo brochure onDark fontSize={24} />
        </Link>

        <div className="su-pitch">
          <h1 className="su-title">
            <span>스캔 다음은,</span>
            <b>덴플로우가 맡습니다</b>
          </h1>

          {/*
            ★ 적는 대로 채워지는 **거래 신청서** (2026-12-02 두 번째 손질 — 플러그인으로 한 번 더).
              이 일은 종이 의뢰서에서 시작한 일입니다. 오른쪽에 적는 것이 왼쪽 신청서에 그대로 찍혀,
              "지금 무엇을 내는지" 와 "낸 뒤에 무엇이 남는지" 가 한눈에 보입니다. 번호 목록 셋보다
              이 화면이 무슨 화면인지를 더 빨리 말해 줍니다.
            ★ 꾸밈이 아니라 확인입니다 — 치과 이름·연락처를 틀리게 적으면 여기서 먼저 눈에 띕니다.
            ★ 비밀번호는 여기 안 나옵니다. 화면 밖으로 나가는 것도 없습니다 — 이 칸은 적은 값을 비출 뿐입니다.
            ★ 화면낭독기에는 숨깁니다(aria-hidden). 같은 값이 오른쪽 입력 칸에 이미 있습니다.
          */}
          <div className="su-slip" aria-hidden="true">
            <div className="su-slip-head">
              <b>거래 신청서</b>
              <span>받는 곳 덴플로우</span>
            </div>
            <dl className="su-slip-rows">
              <div>
                <dt>{SECTOR_LABEL[orgType]}</dt>
                <dd className={orgName.trim() ? 'on' : ''}>{orgName.trim() || ' '}</dd>
              </div>
              <div>
                <dt>담당자</dt>
                <dd className={name.trim() ? 'on' : ''}>{name.trim() || ' '}</dd>
              </div>
              <div>
                <dt>휴대전화</dt>
                <dd className={phone.trim() ? 'on' : ''}>{phone.trim() || ' '}</dd>
              </div>
              <div>
                <dt>이메일</dt>
                <dd className={email.trim() ? 'on' : ''}>{email.trim() || ' '}</dd>
              </div>
            </dl>
            {/* 신청 → 승인 → 주문 — 진짜 순서라 번호를 붙입니다. 지금 자리는 첫째입니다 */}
            <ol className="su-track">
              <li className="now">신청</li>
              <li>승인</li>
              <li>주문</li>
            </ol>
          </div>

          <p className="su-after">
            신청하시면 센터가 확인한 뒤 카카오톡으로 알려 드립니다. 승인되면 바로 스캔을 올려 주문하실 수 있습니다.
          </p>

          {fromTrial && <p className="su-trial">처음 두 건은 무료 테스트입니다.</p>}
        </div>
      </aside>

      <main className="su-main">
        <div className="su-form">
          {mailSent ? (
            <>
              <h2 className="su-h2">메일을 확인해 주세요</h2>
              <p className="su-done">
                <b>{email}</b> 으로 확인 메일을 보냈습니다. 메일 안의 링크를 누르면 신청이 들어갑니다.
              </p>
              {/* ★ 여기서 끝이 아니라는 것을 지금 말해 줍니다 — 메일 확인만 하고 기다리는 일을 막습니다 */}
              <p className="su-help">그다음 센터의 승인이 있어야 이용할 수 있습니다. 승인되면 바로 로그인하실 수 있습니다.</p>
              <Link href="/login" className="su-btn su-btn-link">
                로그인으로
              </Link>
            </>
          ) : (
            <>
              <h2 className="su-h2">거래 신청</h2>
              {fields}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

const css = `
.su-stage{
  --navy:#16324F; --ink:#14263A; --ink-2:#3D4E60; --ink-3:#5B6C7D; --porcelain:#F3F6F7; --line:#C9D3D9;
  --blue:#1279E8; --blue-dark:#0F68C9; --danger:#C2372F;
  min-height:100vh; display:grid; grid-template-columns:minmax(0,5fr) minmax(0,7fr);
  background:#fff; color:var(--ink);
  font-family:'Pretendard Variable',Pretendard,-apple-system,BlinkMacSystemFont,'Segoe UI','Malgun Gothic',sans-serif;
}
.su-side{
  background:var(--navy); color:#fff; padding:40px 48px 48px;
  display:flex; flex-direction:column; position:sticky; top:0; height:100vh;
}
.su-home{display:inline-flex; align-self:flex-start; border-radius:4px}
.su-home:focus-visible{outline:2px solid #fff; outline-offset:4px}
.su-pitch{margin-top:auto; margin-bottom:auto; max-width:380px}
.su-title{margin:0; font-size:38px; line-height:1.22; letter-spacing:-0.045em; word-break:keep-all}
.su-title span{display:block; font-weight:300; color:#B9C6D4}
.su-title b{display:block; font-weight:800}
.su-slip{
  margin-top:36px; background:#fff; color:var(--ink); border-radius:14px; padding:20px 22px 18px;
  box-shadow:0 18px 40px rgba(6,18,32,.35);
}
.su-slip-head{display:flex; align-items:baseline; justify-content:space-between; gap:12px; padding-bottom:12px; border-bottom:1.5px solid var(--ink)}
.su-slip-head b{font-size:16px; font-weight:800; letter-spacing:-0.03em}
.su-slip-head span{font-size:12px; color:var(--ink-3)}
.su-slip-rows{margin:0}
.su-slip-rows div{display:grid; grid-template-columns:64px minmax(0,1fr); align-items:baseline; gap:10px; padding:11px 0; border-bottom:1px solid #E3E8EB}
.su-slip-rows dt{font-size:12.5px; font-weight:600; color:var(--ink-3)}
.su-slip-rows dd{
  margin:0; min-height:21px; font-size:15px; font-weight:700; letter-spacing:-0.02em;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--ink);
}
/* 아직 안 적은 칸 — 점선 한 줄. 적으면 글자로 바뀝니다 */
.su-slip-rows dd:not(.on){background:linear-gradient(to right,#C9D3D9 55%,transparent 0) left 14px/7px 1.5px repeat-x}
.su-track{list-style:none; margin:16px 0 0; padding:0; display:grid; grid-template-columns:repeat(3,1fr); gap:6px; counter-reset:step}
.su-track li{
  counter-increment:step; padding-top:9px; border-top:3px solid #E3E8EB;
  font-size:12.5px; font-weight:600; color:#8A97A5;
}
.su-track li::before{content:counter(step) ' '; font-variant-numeric:tabular-nums}
.su-track li.now{border-top-color:var(--blue); color:var(--ink); font-weight:800}
.su-after{margin:18px 0 0; font-size:13.5px; line-height:1.65; color:#B9C6D4; word-break:keep-all}
.su-trial{margin:22px 0 0; font-size:15px; font-weight:700; letter-spacing:-0.02em}

.su-main{display:flex; justify-content:center; padding:56px 24px 64px}
.su-form{width:100%; max-width:440px}
.su-h2{margin:0 0 26px; font-size:26px; font-weight:800; letter-spacing:-0.04em}
.su-group{margin-bottom:22px; display:flex; flex-direction:column; gap:12px}
.su-row{display:grid; grid-template-columns:1fr 1fr; gap:12px}
.su-field{display:flex; flex-direction:column; gap:6px; min-width:0}
.su-label{margin:0; font-size:13px; font-weight:600; color:var(--ink-2); letter-spacing:-0.01em}
.su-help{margin:-4px 0 0; font-size:12.5px; line-height:1.55; color:var(--ink-3); word-break:keep-all}
.su-ctl{
  width:100%; height:48px; padding:0 14px; border-radius:10px; border:1.5px solid transparent;
  background:var(--porcelain); color:var(--ink); font:inherit; font-size:15px; outline:none;
  transition:border-color .12s, background .12s;
}
.su-ctl::placeholder{color:#9AA7B4}
.su-ctl:hover{background:#EBF0F2}
.su-ctl:focus-visible{border-color:var(--blue); background:#fff}
.su-ctl.bad{border-color:var(--danger); background:#fff}
.su-bad{margin:-6px 0 0; font-size:12.5px; font-weight:600; color:var(--danger)}

.su-seg{display:grid; grid-template-columns:1fr 1fr; gap:4px; padding:4px; border-radius:12px; background:var(--porcelain)}
.su-seg-btn{
  height:44px; border:none; border-radius:9px; background:transparent; cursor:pointer;
  font:inherit; font-size:15px; font-weight:600; color:var(--ink-3); transition:background .12s, color .12s;
}
.su-seg-btn:hover{color:var(--ink)}
.su-seg-btn.on{background:#fff; color:var(--ink); font-weight:800; box-shadow:0 1px 2px rgba(20,38,58,.14)}
.su-seg-btn:focus-visible{outline:2px solid var(--blue); outline-offset:2px}

.su-pw{position:relative; display:block}
.su-pw .su-ctl{padding-right:48px}
.su-eye{
  position:absolute; right:8px; top:50%; transform:translateY(-50%);
  width:34px; height:34px; border-radius:8px; display:grid; place-items:center;
  color:var(--ink-3); background:none; border:none; cursor:pointer;
}
.su-eye:hover{color:var(--ink); background:#E1E8EB}
.su-eye[aria-pressed=true]{color:var(--blue)}
.su-eye:focus-visible{outline:2px solid var(--blue); outline-offset:1px}
.su-meter{display:flex; align-items:center; gap:10px; margin-top:-4px; font-size:12.5px}
.su-bars{flex:1; display:grid; grid-template-columns:repeat(4,1fr); gap:5px}
.su-bars i{height:4px; border-radius:2px; background:#E1E8EB; transition:background .15s}
.su-meter b{flex-shrink:0; min-width:52px; text-align:right; font-weight:700; color:var(--ink-2)}
.su-meter.lv1 .su-bars i.on{background:#D64545} .su-meter.lv1 b{color:#A32F2F}
.su-meter.lv2 .su-bars i.on{background:#E09A1B} .su-meter.lv2 b{color:#8A5A12}
.su-meter.lv3 .su-bars i.on, .su-meter.lv4 .su-bars i.on{background:#12855B}
.su-meter.lv3 b, .su-meter.lv4 b{color:#0E6B49}

.su-agree{display:flex; align-items:flex-start; gap:10px; margin-top:4px; font-size:14px; line-height:1.5; color:var(--ink-2); cursor:pointer}
.su-agree input{width:18px; height:18px; margin:1px 0 0; flex-shrink:0; accent-color:var(--blue); cursor:pointer}
.su-link{color:var(--blue); font-weight:600; text-decoration:none}
.su-link:hover{text-decoration:underline}
.su-link:focus-visible{outline:2px solid var(--blue); outline-offset:2px; border-radius:3px}
.su-err{margin:16px 0 0; padding:12px 14px; border-radius:10px; background:#FDECEA; font-size:13.5px; line-height:1.5; font-weight:600; color:#A32F2F}
.su-btn{
  display:block; width:100%; height:54px; margin-top:22px; border-radius:10px; border:none;
  background:var(--blue); color:#fff; font:inherit; font-size:16px; font-weight:700; letter-spacing:-0.02em;
  cursor:pointer; text-align:center; transition:background .12s;
}
.su-btn:hover:not(:disabled){background:var(--blue-dark)}
.su-btn:focus-visible{outline:2px solid var(--blue); outline-offset:3px}
.su-btn:disabled{background:#D5DCE1; color:#7C8A97; cursor:not-allowed}
.su-btn-link{line-height:54px; text-decoration:none}
.su-foot{margin:20px 0 0; text-align:center; font-size:14px; color:var(--ink-3)}
.su-done{margin:0 0 14px; font-size:15px; line-height:1.7; color:var(--ink-2); word-break:keep-all}
.su-done b{color:var(--ink); font-weight:700}

@media (max-width:899px){
  .su-stage{grid-template-columns:1fr; grid-template-rows:auto 1fr}
  .su-side{position:static; height:auto; padding:22px 20px 24px}
  .su-pitch{margin:22px 0 0; max-width:none}
  .su-title{font-size:25px}
  .su-slip{margin-top:16px; padding:0; background:none; box-shadow:none; color:#fff; border-radius:0}
  .su-slip-head,.su-slip-rows{display:none}
  .su-track{margin:0}
  .su-track li{border-top-color:rgba(255,255,255,.28); color:#B9C6D4; font-size:13.5px}
  .su-track li.now{border-top-color:#fff; color:#fff}
  .su-after{display:none}
  .su-trial{margin-top:14px; font-size:14px}
  .su-main{padding:28px 20px 44px}
  .su-h2{font-size:22px; margin-bottom:20px}
}
@media (max-width:379px){
  .su-row{grid-template-columns:1fr}
}
@media (prefers-reduced-motion:reduce){
  .su-ctl,.su-seg-btn,.su-btn,.su-bars i{transition:none}
}
`;

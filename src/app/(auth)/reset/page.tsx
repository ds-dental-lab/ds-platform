// =========================================================
// 놓을 위치: src/app/(auth)/reset/page.tsx
//
// 비밀번호 찾기. (사용자 요청 2026-08-12)
//   ① 가입한 이메일 → 메일 발송
//   ② 메일로 온 인증번호 → 확인      ┐ 둘 중 아무 쪽이나
//   ②' 메일의 링크를 누름            ┘
//   ③ 새 비밀번호 → 저장하고 로그인 화면으로
//
// ★ 들어오는 길이 둘입니다.
//   번호를 옮겨 적는 쪽이 기기를 안 가려서 좋지만, 메일 본문에 번호가
//   들어가려면 Supabase 쪽 템플릿에 `{{ .Token }}` 을 넣어야 합니다.
//   그 설정은 프로젝트에 따라 손을 못 대기도 합니다 (실제로 막혔습니다).
//   그래서 **기본 메일에 들어 있는 링크**로도 같은 자리에 닿게 했습니다.
//   템플릿을 못 고쳐도 오늘 당장 됩니다.
//
// ★ 한 화면에서 걷습니다.
//   페이지를 옮기면 새로고침 한 번에 인증이 날아갑니다. 사람은 메일을
//   보러 창을 왔다 갔다 하므로, 그 사이에 화면이 초기화되면 안 됩니다.
//   링크로 돌아오는 곳도 이 화면이라, 돌아오면 ③ 부터 이어집니다.
//
// ★ 규칙은 domain/password-reset 이 쥡니다. 여기는 그리기만 합니다.
// =========================================================

'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createRecoveryClient } from '@/lib/supabase/client';
import DenFlowLogo from '@/components/brand/DenFlowLogo';
import { passwordStrength } from '@/server/domain/signup';
import {
  checkEmail,
  checkCode,
  checkNewPassword,
  passwordSaveFailure,
  normalizeCode,
  sentMessage,
  resendLabel,
  MAX_CODE,
  MIN_PASSWORD,
  RESEND_COOLDOWN,
  type Step,
} from '@/server/domain/password-reset';

export default function ResetPasswordPage() {
  const router = useRouter();

  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);

  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // 적합성 막대 · 확인 불일치 — 가입 화면과 같은 규칙 (2026-09-14)
  const strength = passwordStrength(password);
  const confirmMismatch = confirm.length > 0 && confirm.length >= password.length && confirm !== password;
  const [cooldown, setCooldown] = useState(0);

  /**
   * ★ 연결은 **하나**를 끝까지 씁니다.
   *   이 연결은 세션을 저장하지 않고 제 안에만 들고 있습니다. 걸음마다
   *   새로 만들면, 인증까지 해 놓고 새 비밀번호를 저장하려는 순간
   *   "로그인이 필요합니다" 를 만납니다 — 방금 인증한 사람에게.
   *
   *   ref 로 미룹니다. 화면을 그리는 도중(서버)에는 만들 일이 없습니다.
   */
  const clientRef = useRef<ReturnType<typeof createRecoveryClient> | null>(null);
  const client = () => (clientRef.current ??= createRecoveryClient());

  // 재발송까지 남은 시간
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  /**
   * 메일의 링크를 눌러 돌아온 경우.
   *
   * ★ 링크에 실려 온 값은 supabase 가 알아서 읽습니다.
   *   주소를 직접 뜯지 않습니다 — 형식이 바뀌면 조용히 안 듣게 됩니다.
   *   다 읽고 나면 PASSWORD_RECOVERY 를 알려 주므로 그때 ③ 으로 넘깁니다.
   *
   * ★ 링크가 상했으면 주소에 이유가 실려 옵니다.
   *   아무 말 없이 첫 칸을 보여 주면, 방금 링크를 누른 사람은 자기가
   *   무엇을 잘못했는지 모릅니다.
   */
  useEffect(() => {
    const { data } = client().auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setNotice('');
        setError('');
        setStep('password');
      }
    });

    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const failed = params.get('error_description') ?? params.get('error');

    if (failed) {
      /*
        ★ 첫 그림을 그린 뒤에 띄웁니다.
          이 화면은 미리 만들어 두는(prerender) HTML 이라, 그리는 도중에
          주소를 보고 글을 얹으면 서버가 만든 것과 달라집니다.
          한 박자 늦추면 빈 폼이 먼저 서고 그 위에 메시지가 붙습니다.

        ★ 주소를 지우는 것도 여기서 합니다.
          Next 가 자리를 잡으면서 주소를 한 번 다시 씁니다 — 먼저 지우면
          그때 되살아납니다. 새로고침할 때마다 같은 말이 또 뜨면 안 됩니다.
      */
      queueMicrotask(() => {
        history.replaceState(null, '', window.location.pathname);
        setError(
          failed.toLowerCase().includes('expired')
            ? '링크가 만료됐습니다. 아래에서 다시 받아 주세요.'
            : '링크가 올바르지 않습니다. 아래에서 다시 받아 주세요.',
        );
      });
    }

    return () => data.subscription.unsubscribe();
  }, []);

  /**
   * ★ 그 이메일이 있는지 없는지 말하지 않습니다.
   *   "가입되지 않은 이메일입니다" 는 남의 가입 여부를 확인해 주는
   *   창구가 됩니다. 무엇을 넣든 보냈다고 답합니다.
   */
  async function sendCode() {
    const verdict = checkEmail(email);
    if (!verdict.ok) {
      setError(verdict.reason);
      return;
    }

    setError('');
    setLoading(true);

    /*
      ★ 돌아올 곳을 이 화면으로 잡습니다.
        메일의 링크를 누르면 여기로 돌아오고, 위 useEffect 가 알아채
        새 비밀번호 칸부터 이어집니다. 따로 만든 페이지로 보내면
        같은 화면을 두 벌 만들게 됩니다.
    */
    const { error: sendError } = await client().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset`,
    });

    setLoading(false);

    // 너무 자주 누른 것만은 알려 줍니다 — 기다리면 되는 일이라서
    if (sendError?.message?.toLowerCase().includes('rate limit')) {
      setError('메일을 너무 자주 보냈습니다. 잠시 뒤에 다시 눌러 주세요.');
      return;
    }

    setNotice(sentMessage(email));
    setCooldown(RESEND_COOLDOWN);
    setStep('code');
  }

  async function verify() {
    const verdict = checkCode(code);
    if (!verdict.ok) {
      setError(verdict.reason);
      return;
    }

    setError('');
    setLoading(true);

    const { error: otpError } = await client().auth.verifyOtp({
      email: email.trim(),
      token: normalizeCode(code),
      type: 'recovery',
    });

    setLoading(false);

    if (otpError) {
      setError('인증번호가 맞지 않거나 시간이 지났습니다. 다시 받아 주세요.');
      return;
    }

    setNotice('');
    setStep('password');
  }

  async function save() {
    const verdict = checkNewPassword(password, confirm);
    if (!verdict.ok) {
      setError(verdict.reason);
      return;
    }

    setError('');
    setLoading(true);

    const { error: saveError } = await client().auth.updateUser({ password });

    if (saveError) {
      setLoading(false);

      /*
        ★ 여기서 고칠 수 있는 것과, 처음부터 해야 하는 것을 갈라
          말합니다 (2026-08-21 — 유출 비밀번호 차단을 켠 뒤로 앞의
          것이 흔한 길이 됐습니다). 그냥 다른 비밀번호를 지으면 될
          일로 인증번호부터 다시 받게 하면 안 됩니다.
      */
      const failure = passwordSaveFailure(saveError.message);
      setError(failure.message);

      if (failure.retry) {
        // 이 칸에 그대로 둡니다 — 두 칸을 비워 다시 넣게만 합니다
        setPassword('');
        setConfirm('');
      }

      return;
    }

    /*
      ★ 바꾸고 나서 로그아웃합니다.
        인증번호를 확인하는 순간 이미 로그인된 상태가 됩니다. 그대로
        들여보내면 **새 비밀번호가 진짜 되는지 아무도 확인하지 않은 채**
        넘어갑니다. 한 번 쳐 보고 들어가는 편이 안전합니다.
    */
    await client().auth.signOut();
    setLoading(false);
    setStep('done');
    router.refresh();
  }

  // 왼쪽 순서에서 지금 자리 — 메일 → 번호 → 새 비밀번호 (다 끝나면 셋 다 지난 것)
  const at = step === 'email' ? 0 : step === 'code' ? 1 : step === 'password' ? 2 : 3;
  const heading =
    step === 'email'
      ? '가입한 이메일을 알려 주세요'
      : step === 'code'
        ? '메일로 온 번호를 넣어 주세요'
        : step === 'password'
          ? '새 비밀번호를 정해 주세요'
          : '비밀번호를 바꿨습니다';

  return (
    <div className="su-stage">
      <style>{css}</style>
      {/* ★ 글꼴·색·짜임은 가입 화면과 같습니다 (2026-12-02 — 가입 화면을 새로 짜며 따라 맞춤) */}
      <link
        rel="stylesheet"
        precedence="default"
        href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
      />

      <aside className="su-side">
        <Link href="/" className="su-home" aria-label="덴플로우 홈페이지로">
          <DenFlowLogo brochure onDark fontSize={24} />
        </Link>

        <div className="su-pitch">
          <h1 className="su-title">
            <span>비밀번호를</span>
            <b>다시 정합니다</b>
          </h1>

          {/* 메일 → 번호 → 새 비밀번호는 진짜 순서라 번호를 붙입니다. 지금 자리에 줄이 그어집니다 */}
          <ol className="su-steps">
            {[
              ['이메일', '가입할 때 쓴 주소를 넣습니다.'],
              ['번호 확인', '그 주소로 간 번호를 넣습니다.'],
              ['새 비밀번호', '새로 정하면 바로 로그인하실 수 있습니다.'],
            ].map(([name, note], i) => (
              <li key={name} className={i === at ? 'now' : i < at ? 'past' : ''} aria-current={i === at ? 'step' : undefined}>
                <b>{name}</b>
                <span>{note}</span>
              </li>
            ))}
          </ol>
        </div>
      </aside>

      <main className="su-main">
        <div className="su-form">
          <h2 className="su-h2">{heading}</h2>
          <p className="su-lead">
            {step === 'email' && '그 주소로 비밀번호를 다시 정할 번호를 보내 드립니다.'}
            {step === 'code' && '메일에 번호가 있으면 그대로 넣고, 없으면 메일 속 링크를 눌러 주세요.'}
            {step === 'password' && `${MIN_PASSWORD}자 이상으로 정해 주세요.`}
            {step === 'done' && '새 비밀번호로 로그인해 주세요.'}
          </p>

          <div className="su-group">
            {step === 'email' && (
              <label className="su-field">
                <span className="su-label">이메일 (로그인 아이디)</span>
                <input
                  className="su-ctl"
                  type="email"
                  value={email}
                  autoComplete="username"
                  autoFocus
                  onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && sendCode()}
                />
              </label>
            )}

            {step === 'code' && (
              <label className="su-field">
                <span className="su-label">메일로 온 번호</span>
                <input
                  className="su-ctl su-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={MAX_CODE}
                  value={code}
                  autoComplete="one-time-code"
                  autoFocus
                  onChange={(e) => setCode(normalizeCode(e.target.value))}
                  onKeyDown={(e) => e.key === 'Enter' && verify()}
                />
              </label>
            )}

            {step === 'password' && (
              <>
                <label className="su-field">
                  <span className="su-label">새 비밀번호</span>
                  <span className="su-pw">
                    <input
                      className="su-ctl"
                      type={showPw ? 'text' : 'password'}
                      value={password}
                      autoComplete="new-password"
                      autoFocus
                      onChange={(e) => setPassword(e.target.value)}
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

                {/* ★ 적합성 막대 (사용자 요청 2026-09-14) — 안내만, 막지 않습니다 */}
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

                <label className="su-field">
                  <span className="su-label">새 비밀번호 한 번 더</span>
                  <input
                    className={'su-ctl' + (confirmMismatch ? ' bad' : '')}
                    type={showPw ? 'text' : 'password'}
                    value={confirm}
                    autoComplete="new-password"
                    aria-invalid={confirmMismatch || undefined}
                    onChange={(e) => setConfirm(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && save()}
                  />
                </label>
                {confirmMismatch && <p className="su-bad">비밀번호가 서로 다릅니다</p>}
              </>
            )}
          </div>

          {notice && step === 'code' && <p className="su-notice">{notice}</p>}
          {error && (
            <p className="su-err" role="alert">
              {error}
            </p>
          )}

          {step === 'email' && (
            <button className="su-btn" onClick={sendCode} disabled={loading}>
              {loading ? '보내는 중…' : '번호 받기'}
            </button>
          )}

          {step === 'code' && (
            <>
              <button className="su-btn" onClick={verify} disabled={loading}>
                {loading ? '확인하는 중…' : '번호 확인'}
              </button>

              <button className="su-btn-ghost" onClick={sendCode} disabled={loading || cooldown > 0}>
                {resendLabel(cooldown)}
              </button>
            </>
          )}

          {step === 'password' && (
            <button className="su-btn" onClick={save} disabled={loading}>
              {loading ? '바꾸는 중…' : '비밀번호 바꾸기'}
            </button>
          )}

          {step === 'done' && (
            <Link href="/login" className="su-btn su-btn-link">
              로그인하기
            </Link>
          )}

          {step !== 'done' && (
            <p className="su-foot">
              <Link href="/login" className="su-link">
                로그인으로 돌아가기
              </Link>
            </p>
          )}
        </div>
      </main>
    </div>
  );
}

// ★ 가입 화면(signup/page.tsx)의 것과 같은 이름·같은 값입니다. 한쪽을 고치면 다른 쪽도 맞춥니다.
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
.su-steps{list-style:none; margin:40px 0 0; padding:0; counter-reset:step}
.su-steps li{
  counter-increment:step; position:relative; padding:15px 0 15px 44px;
  border-top:1px solid rgba(255,255,255,.18); color:#8FA2B6;
}
.su-steps li:last-child{border-bottom:1px solid rgba(255,255,255,.18)}
.su-steps li::before{
  content:counter(step); position:absolute; left:0; top:14px;
  font-size:22px; font-weight:300; line-height:1; font-variant-numeric:tabular-nums;
}
.su-steps b{display:block; font-size:16px; font-weight:600; letter-spacing:-0.02em}
.su-steps span{display:block; margin-top:3px; font-size:13.5px; line-height:1.55; word-break:keep-all}
.su-steps li.now{color:#fff; border-top:2px solid #fff}
.su-steps li.now b{font-weight:800}
.su-steps li.now span{color:#B9C6D4}
.su-steps li.past b{text-decoration:line-through; text-decoration-thickness:1px}

.su-main{display:flex; justify-content:center; align-items:center; padding:56px 24px 64px}
.su-form{width:100%; max-width:440px}
.su-h2{margin:0 0 10px; font-size:26px; font-weight:800; letter-spacing:-0.04em; word-break:keep-all}
.su-lead{margin:0 0 26px; font-size:14.5px; line-height:1.65; color:var(--ink-2); word-break:keep-all}
.su-group{display:flex; flex-direction:column; gap:12px}
.su-field{display:flex; flex-direction:column; gap:6px; min-width:0}
.su-label{margin:0; font-size:13px; font-weight:600; color:var(--ink-2); letter-spacing:-0.01em}
.su-ctl{
  width:100%; height:48px; padding:0 14px; border-radius:10px; border:1.5px solid transparent;
  background:var(--porcelain); color:var(--ink); font:inherit; font-size:15px; outline:none;
  transition:border-color .12s, background .12s;
}
.su-ctl:hover{background:#EBF0F2}
.su-ctl:focus-visible{border-color:var(--blue); background:#fff}
.su-ctl.bad{border-color:var(--danger); background:#fff}
.su-code{
  height:60px; text-align:center; font-size:26px; font-weight:700;
  letter-spacing:.3em; text-indent:.3em; font-variant-numeric:tabular-nums;
}
.su-bad{margin:-6px 0 0; font-size:12.5px; font-weight:600; color:var(--danger)}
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
.su-notice{margin:14px 0 0; font-size:13.5px; line-height:1.6; color:var(--ink-2)}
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
.su-btn-ghost{
  display:block; width:100%; height:46px; margin-top:10px; border-radius:10px; border:1.5px solid var(--line);
  background:#fff; color:var(--ink-2); font:inherit; font-size:14.5px; font-weight:600; cursor:pointer;
}
.su-btn-ghost:hover:not(:disabled){border-color:var(--ink)}
.su-btn-ghost:focus-visible{outline:2px solid var(--blue); outline-offset:2px}
.su-btn-ghost:disabled{color:#9AA7B4; cursor:not-allowed}
.su-link{color:var(--blue); font-weight:600; text-decoration:none}
.su-link:hover{text-decoration:underline}
.su-link:focus-visible{outline:2px solid var(--blue); outline-offset:2px; border-radius:3px}
.su-foot{margin:20px 0 0; text-align:center; font-size:14px; color:var(--ink-3)}

@media (max-width:899px){
  .su-stage{grid-template-columns:1fr; grid-template-rows:auto 1fr}
  .su-side{position:static; height:auto; padding:22px 20px 24px}
  .su-pitch{margin:22px 0 0; max-width:none}
  .su-title{font-size:25px}
  .su-steps{margin-top:16px; display:grid; grid-template-columns:repeat(3,1fr); gap:6px}
  .su-steps li{padding:9px 0 0; border-top:3px solid rgba(255,255,255,.28); font-size:13.5px}
  .su-steps li:last-child{border-bottom:none}
  .su-steps li::before{position:static; display:inline; font-size:13.5px; font-weight:600; margin-right:4px}
  .su-steps b{display:inline; font-size:13.5px}
  .su-steps span{display:none}
  .su-steps li.now{border-top:3px solid #fff}
  .su-main{align-items:flex-start; padding:28px 20px 44px}
  .su-h2{font-size:22px}
}
@media (prefers-reduced-motion:reduce){
  .su-ctl,.su-btn,.su-bars i{transition:none}
}
`;

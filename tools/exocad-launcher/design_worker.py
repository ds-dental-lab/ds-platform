# -*- coding: utf-8 -*-
"""
설계 PC 일꾼 — 새 FlowTemp 주문을 알아채 덴트버드 매크로를 겁니다 (2026-10-15).

    서버에 묻기 → 잡기 → 스캔 받기·풀기 → 턱 고르기
    → 덴트버드(올리기·분석·치식 대조·생성) → 설계값 고정 → 내보내기
    → (여기서부터는 지켜보기가) 집기 → 자르기 → 주문에 올리기

★★ 사용자 중간점검 — "에이전트 하나로 디자인부터 출력까지 원격으로 되는 거 맞지?"
  아니었습니다. 새 주문을 알아채 매크로를 거는 손이 없어 제가 명령을 쳤습니다.
  이 일꾼이 그 손입니다.

★ 한 번에 하나. 덴트버드 창은 하나뿐입니다.
★ **어디서 멈추든 주문 화면에 적습니다**(design_stage='stalled' + 까닭).
  치과에는 '디자인 지연', 센터에는 까닭이 뜹니다. 멈춘 건은 서버가 다시 안
  줍니다 — 사람이 보고 「다시 걸기」 해야 합니다. 같은 데서 또 멈추며 덴트버드
  건수만 쓰는 일을 막습니다.
★ 내보낸 뒤 **올라올 때까지 지켜봅니다.** 지켜보기가 죽어 있으면 주문이
  '디자인' 칸에 영영 서 있다가, 30분 뒤 서버가 다시 내주어 건수를 또 씁니다.
  그래서 10분 안에 안 올라오면 '확인 중' 으로 세워 둡니다.

혼자 돌려 보기:
    python design_worker.py --once            # 일감 하나만
    python design_worker.py --once --no-export  # 내보내기 창 확인까지만 (건수 안 씀)
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import export_tag
from dentbird_macro import Reporter, SessionLost, Stop, assemble, export, run, screen_labels, session_problem
from dentbird_params import ParamError, apply_each, bridge_rule
from dentbird_web import WORKER_WANTS, alive, attach, batch_running, open_browser, reap_drivers
from design_scans import PickError, candidates, ensure_meshes, pick, to_stl, unzip_all
from watch_common import beat, revive, single_instance

STATE = Path(os.environ.get("APPDATA", Path.home())) / "DenFlow"
DESIGN_SETTINGS = STATE / "design_agent.json"
WORK = STATE / "설계일감"
LOG = STATE / "launcher" / "설계-일꾼.txt"

#: 얼마에 한 번 일감을 묻나
#: ★ 30 → 5 (사용자 2026-10-25 "3분 25초면 오래 걸린다") — 등록하고 잡기까지 33초를 기다렸습니다.
#:   묻기(peek)는 덴플로우에만 가고 덴트버드 창은 안 건드리니 자주 물어도 됩니다
#: ★ 5 → 12 (2026-10-27) — Vercel 무료 한도(CDN 요청 100만/월)의 75% 경고. 5초면 이 묻기 하나가
#:   달 52만 건입니다.
#: ★ 낮(KST 08~21) 5초 · 밤 60초 (2026-10-27, 사용자 "등록 뒤 설계는 최대한 빨라야") — 하루 약 9,500
POLL_SECONDS = 5
POLL_IDLE_SECONDS = 60
#: 덴트버드 창이 못 쓰는 상태(로그인 풀림 등)일 때 쉬는 시간
#: ★ 300 → 60 (2026-10-26 리허설 — 다시 로그인하고도 4분 넘게 기다렸습니다)
SESSION_PAUSE_SECONDS = 60
#: 내보낸 STL 이 주문에 올라오기를 기다리는 한도
DELIVER_WAIT_SECONDS = 600
NAME = "design_worker"


def say(line: str) -> None:
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    text = f"[{stamp}] {line}"
    print(text, flush=True)
    try:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with LOG.open("a", encoding="utf-8") as f:
            f.write(text + "\n")
    except OSError:
        pass
    # ★ 저장소의 _real_state.txt 에도 (2026-10-16) — 작업 도구 쪽에서는 실제 AppData 가
    #   안 보여서, 실제로 무슨 일이 있었는지 볼 길이 이것뿐입니다
    try:
        from watch_common import REAL_STATE  # noqa: PLC0415
        with REAL_STATE.open("a", encoding="utf-8") as f:
            f.write("일꾼 " + text + "\n")
    except OSError:
        pass
    # ★ 오류로 보이는 줄은 센터 '기기 상태' 로도 (2026-10-16)
    if _heart is not None:
        from heartbeat import looks_like_error  # noqa: PLC0415
        if looks_like_error(line):
            _heart.report(line)


def post(url: str, body: dict, token: str) -> dict:
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"content-type": "application/json", "authorization": f"Bearer {token}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode("utf-8", "replace"))
        except (ValueError, OSError):
            return {"ok": False, "error": f"서버가 {e.code} 로 답했습니다"}
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        return {"ok": False, "error": f"서버에 닿지 못했습니다 — {e}"}


class Transient(Exception):
    """잠깐의 끊김 — 일감을 내려놓고 다음 바퀴에 다시 합니다 (2026-10-16 점검)"""


def download(files: list[dict], folder: Path) -> None:
    if folder.exists():
        shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True, exist_ok=True)
    for f in files:
        # ★ 이름에서 경로 조각을 떼어 냅니다 — 받은 이름으로 바깥에 쓰지 않게
        name = Path(f["name"]).name or "scan"
        try:
            with urllib.request.urlopen(f["url"], timeout=600) as r:
                (folder / name).write_bytes(r.read())
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            # ★ 스캔을 받다 끊긴 것은 주문 탓이 아닙니다 — 멈춤으로 세우지 않습니다
            raise Transient(f"스캔을 받다 끊겼습니다 — {e}") from e


#: 덴트버드 창이 못 쓰는 상태를 본 때 — 그 뒤 잠시 일감을 안 잡습니다
_session_bad_at = 0.0
#: 전용 창이 없는 것을 처음 본 때 (0 = 떠 있음) — 3분 넘으면 센터에 알립니다 (2026-11-26)
_window_off_since = 0.0


#: 일감 처리 중에 서버에 다시 물을 때 쓰는 주소·기기 열쇠 (main 이 채움)
_CTX: dict[str, str] = {}

#: DS Core 에서 바꾼 ply 를 주문에 되돌려 올릴 것인가 — 꺼 둠 (사용자 2026-10-22 "저장소가 아깝다")
SHARE_CONVERTED = False


def _fresh_order_token(order_id: str, teeth: list[int]) -> str:
    """
    주문 열쇠를 **새로** 받습니다 (2026-10-22). 일감에 실려 온 열쇠는 10분짜리라, DS Core 왕복
    (3~5분, 줄 서면 더)이 끝난 뒤에는 만료됐을 수 있습니다. match API 가 같은 주문의 새 열쇠를 줍니다.
    """
    if not _CTX.get("base") or not _CTX.get("token"):
        return ""
    got = post(f"{_CTX['base']}/api/device/auto-print/match", {"teeth": teeth, "orderId": order_id}, _CTX["token"])
    return str(got.get("token") or "") if got.get("ok") else ""


def handle(job: dict, spend: bool) -> None:
    global _doing
    _doing = f"디자인 중 · {job['orderNo']}"
    try:
        _handle(job, spend)
    finally:
        _doing = "대기"
_missing_seen: list[str] = []


def _handle(job: dict, spend: bool) -> None:
    order_id = job["orderId"]
    # ★ 묶음 단위 (2026-10-26) — 싱글은 치아 하나, 브릿지는 지대치+폰틱. 옛 서버가 groups 를
    #   안 주면 치식 목록을 싱글 하나로 봅니다.
    groups = job.get("groups") or [{"teeth": list(job.get("teeth") or []), "pontics": []}]
    mark = Reporter(order_id, say=say)
    say(f"일감 {job['orderNo']} — 묶음 {[g['teeth'] for g in groups]}, 스캔 {len(job['files'])}개")

    try:
        # ★ 한 주문에 묶음 하나까지 — 묶음마다 내보낸 STL 을 한 판에 모으는 길이 아직 없습니다
        if len(groups) != 1:
            raise Stop(f"한 주문에 설계 묶음이 {len(groups)}개입니다 — 지금은 한 주문에 하나(싱글 또는 브릿지 하나)만 자동으로 합니다")
        teeth = sorted(int(t) for t in groups[0]["teeth"])
        pontics = sorted(int(t) for t in groups[0].get("pontics") or [])
        if pontics and len(pontics) >= len(teeth):
            raise Stop(f"폰틱만 있고 지대치가 없습니다 — 치식 {teeth}")
        # ★ 지대치 = 덴트버드가 크라운으로 잡는 이. 폰틱은 따로 찍습니다 (브릿지 가지 2026-10-28).
        abutments = [t for t in teeth if t not in pontics]
        if len(abutments) > 1 and not pontics and any(b - a > 1 for a, b in zip(abutments, abutments[1:])):
            # 떨어진 크라운 둘(예: 24·26)은 브릿지가 아닙니다 — 묶음 하나로 왔다면 의뢰서가 이상한 것
            raise Stop(f"치식이 {abutments} 로 떨어져 있는데 폰틱이 없습니다 — 의뢰서의 연결 표시를 봐 주세요")

        folder = WORK / order_id
        download(job["files"], folder)
        unzip_all(folder)
        # ★ 시로나 dxd 만 왔으면 DS Core 에서 ply 로 (2026-10-22). 다른 스캔이 있으면 그냥 지나감
        _meshes, converted = ensure_meshes(folder, order_id, say=say)
        # ★ 바꾼 ply 를 주문에 되돌려 올리는 것은 **꺼 둡니다** (사용자 결정 2026-10-22).
        #   DS Core 변환이 1분이라 런처가 건너뛰어 버는 게 작고, 주문마다 20MB 가 쌓이며,
        #   치과 화면에 자기가 안 올린 ply 셋이 보입니다. 길(deliver.upload_scans, API scan 모드,
        #   런처의 건너뛰기)은 남겨 두었으니 필요해지면 SHARE_CONVERTED 를 켭니다.
        if converted and SHARE_CONVERTED:
            from deliver import upload_scans  # noqa: PLC0415

            fresh = _fresh_order_token(order_id, teeth) or job.get("token", "")
            upload_scans(order_id, fresh, [p for p in converted if p.suffix.lower() == ".ply"], say=say)
        prep, anta = pick(candidates(folder), abutments[0])
        say(f"작업치 {prep.name} · 대합치 {anta.name}")
        # ★ obj(메딧 기본)는 STL 로 바꿔 올립니다 (2026-10-22)
        prep, anta = to_stl(prep), to_stl(anta)
        # ★ 주문번호를 이름 앞에 붙여 올립니다 — 내보낸 크라운 이름에 따라와 늦은 파일을 가립니다 (2026-11-30)
        prep = export_tag.named(job["orderNo"], prep, folder / "_named")
        anta = export_tag.named(job["orderNo"], anta, folder / "_named")

        run([prep, anta], abutments, say=say, mark=mark, pontics=pontics)
        # ★ 브릿지는 지대치마다 값을 넣고 **그 뒤에** 합칩니다 — 합치면 패널이 잠깁니다 (2026-10-28 실측)
        say("설계값을 맞춥니다 — 내면 · 교합/인접 · 최소 두께")
        import dentbird_params  # noqa: PLC0415
        dentbird_params.ADAPT_SKIPPED.clear()  # 앞 건에서 남은 것을 비움
        try:
            apply_each(attach(), abutments, say=say, proximal=len(teeth) == 1)
            # ★★ 교합을 못 맞췄으면 **내보내지 않고 멈춥니다** (사용자 결정 2026-12-02).
            #   위아래 스캔이 안 맞물려 있으면 설계 화면이 교합 거리 칸을 잠급니다. 전에는 그 조정만 건너뛰고
            #   출력까지 갔습니다 — 교합이 높은 임시치아가 환자 입에 들어갑니다. 서버가 이 말을 '스캔 문제' 로
            #   읽어 치과에 "교합을 다시 스캔해 올려 주세요" 를 보내고, 다시 올리면 저절로 이어집니다.
            if "occlusal" in dentbird_params.ADAPT_SKIPPED:
                raise Stop("위아래 스캔이 맞물리지 않아 교합을 맞추지 못했습니다 — 교합(바이트)을 다시 스캔해 올려 주세요")
            report = []
            if len(teeth) > 1:
                # ★ 밤 실행과 같은 브릿지 규칙 (docs/bridge_rules.md, 2026-11-06 사용자 "서버 PC 일꾼에도 늘리기 넣어줘"):
                #   자연치 쪽 -0.02 → 안쪽 유닛 겹침 훑기 → + 면적이 2.0 아래면 '이동 및 변형' 늘리기 → 접합마다 + / 원형.
                #   전에는 고정 순서(proximal_plan)로 넣고 모두 + 로 합쳤습니다.
                report = bridge_rule(attach(), teeth, screen_labels(attach()), say=say)
        except ParamError as e:
            raise Stop(f"설계값을 못 맞췄습니다 — {e}") from e
        if len(teeth) > 1:
            # ★ 원형으로 갈 접합이 있으면 내보내지 않습니다 — 원형은 사람 판정 10번이 모두 비정상이었고,
            #   이 일꾼은 사람이 안 보고 바로 출력합니다. 센터가 보게 세웁니다 (서버 stallKind: 'unsupported').
            round_ = [j for j in report if j.get("name") != "_sweep" and j.get("choice") == "원형"]
            if round_:
                names = ", ".join(f"{j['name']}(+ 면적 {j.get('area')})" for j in round_)
                raise Stop(f"브릿지 연결부를 자동으로 못 만듭니다 — {names}, 사람이 봐 주세요")
            assemble(attach(), abutments, teeth, say=say, connectors=False)

        if spend:
            mark("exporting")
            # ★ 지난 내보내기를 먼저 치웁니다 — 새 크라운이 옛 정보 파일과 짝지어지지 않게 (2026-11-11)
            swept = export_tag.sweep(export_tag.watch_dir())
            if swept:
                say(f"내려받기 폴더의 지난 내보내기 {swept}개를 옆 폴더로 옮겼습니다")
            export_tag.clear()
            # ★ 이름표 — 지켜보기가 이 크라운을 이 주문에 붙입니다 (2026-10-16 점검).
            #   브릿지는 유닛 전부(지대치+폰틱) — 내보낸 파일 이름의 범위(25-27)와 맞춥니다
            export_tag.write(order_id, teeth, job["orderNo"])
        clicked = export(attach(), abutments, spend, say=say, units=teeth)
        if not clicked:
            mark("stalled", "시험으로 돌렸습니다 — 내보내기 직전에서 멈췄습니다 (--no-export)")
            return

        # ★ 지켜보기가 집어 올릴 때까지. 올라가면 서버가 '디자인 차례가 아니다' 라고
        #   답합니다 — 그게 다 됐다는 뜻입니다. 묻는 김에 잡은 표시도 새로 둡니다.
        until = time.time() + DELIVER_WAIT_SECONDS
        while time.time() < until:
            # ★ 지켜보기가 "못 올립니다" 라고 했으면 10분을 안 기다립니다 — 까닭 그대로 세웁니다 (2026-11-11)
            for _ in range(3):
                time.sleep(5)
                why = export_tag.refused(order_id)
                if why:
                    mark("stalled", f"내보낸 파일이 주문과 안 맞습니다 — {why}")
                    say(f"멈춤: 내보낸 파일이 주문과 안 맞습니다 — {why}")
                    export_tag.clear(order_id)
                    return
            if not mark.still_designing():
                say("주문에 올라갔습니다 — 출력 대기로 넘어갑니다")
                export_tag.clear(order_id)
                return
        mark("stalled", f"내보냈는데 {DELIVER_WAIT_SECONDS // 60}분 안에 주문에 안 올라왔습니다 — 임시치아 지켜보기를 봐 주세요")
        say("내보냈는데 안 올라왔습니다 — 확인 중으로 세웁니다")
    except SessionLost as e:
        # ★ 창 탓이지 주문 탓이 아닙니다 — 내려놓고 쉽니다 (2026-10-16 점검)
        global _session_bad_at
        _session_bad_at = time.time()
        mark.release()
        say(f"덴트버드 창이 못 쓰는 상태라 일감을 내려놓습니다 — {e}")
    except Transient as e:
        mark.release()
        say(f"잠깐 끊겨 일감을 내려놓습니다 — 다음 바퀴에 다시 합니다 ({e})")
    except (Stop, PickError) as e:
        mark("stalled", str(e))
        say(f"멈춤: {e}")
    except Exception as e:  # noqa: BLE001 — 까닭을 삼키면 아무도 모릅니다
        mark("stalled", f"알 수 없는 문제 — {e}")
        say(f"멈춤(알 수 없음): {e}")


#: 센터에 상태를 보내는 것 · 지금 하는 일
_heart = None
_doing = "대기"


def _health() -> dict:
    """설계 PC 상태 — 덴트버드 창은 **붙지 않고** 크롬 목록만 봅니다(창이 앞으로 안 튀게)"""
    from watch_common import _age  # noqa: PLC0415
    from dentbird_web import PORT, window_word  # noqa: PLC0415
    global _window_off_since
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=3) as r:
            tabs = json.loads(r.read().decode("utf-8", "replace"))
        urls = [t.get("url", "") for t in tabs if t.get("type") == "page"]
        if any("accounts-highdental" in u for u in urls):
            dentbird = "로그인 풀림"
        elif any("dentbird.com" in u for u in urls):
            dentbird = "켜짐"
        else:
            dentbird = "덴트버드 페이지 없음"
        _window_off_since = 0.0
    except Exception:  # noqa: BLE001
        if not _window_off_since:
            _window_off_since = time.time()
        dentbird = window_word(_window_off_since, time.time())
    # ★ 쉬는 동안 읽어 본 것이 '풀림' 이면 그 말이 먼저 — 서버가 이 말로 알림을 보냅니다
    if _login_lost:
        dentbird = f"로그인 풀림 — {_login_lost}"
    # ★ 붙을 수 없는 상태면 그 말이 맨 먼저 — 서버가 '못 붙음' 으로 시작하는 말을 보고 센터에 알립니다 (2026-11-11)
    if _driver_bad:
        dentbird = f"못 붙음 — {_driver_bad}"
    if time.time() - _session_bad_at < SESSION_PAUSE_SECONDS:
        dentbird += " · 못 쓰는 상태(쉬는 중)"
    # ★ 빠진 것이 **바뀔 때만** 오류로 남깁니다 — 1분마다 같은 말이 쌓이지 않게
    global _missing_seen
    from watch_common import preflight, expected_scripts as _expected_scripts  # noqa: PLC0415
    missing = preflight()
    if missing and missing != _missing_seen and _heart is not None:
        _heart.report("설계 PC 에 빠진 것: " + ", ".join(missing))
    _missing_seen = missing
    return {
        "kind": "design",
        "missing": missing,
        "dentbird": dentbird,
        # ★ 이 PC 가 맡은 것만 — 서버 PC 에는 exocad 지켜보기가 없습니다 (2026-10-20)
        "watchers": {n: min(_age(n), 999999) for n in _expected_scripts() if n != "design_worker"},
        "doing": _doing,
        # ★ 마지막 내보내기 뒤 남은 횟수 — 못 읽었으면 안 보냅니다 (2026-12-02)
        **({"credits": q} if (q := __import__("dentbird_web").read_quota()) is not None else {}),
    }


#: 쉬는 동안 로그인 확인 — 글자만 읽기 / 새로 고쳐서 확인 (2026-10-23)
LOGIN_PROBE_SECONDS = 120
LOGIN_LOST_PROBE_SECONDS = 20
LOGIN_RELOAD_SECONDS = 30 * 60
#: 확인할 때 새로 고치나 — 끔 (새로 고침마다 덴트버드가 '새 로그인' 메일을 보냈습니다)
RELOAD_ON_PROBE = False
_next_probe = 0.0
_next_reload = 0.0
#: 로그인이 풀린 까닭 — 풀린 동안만 들어 있습니다
_login_lost: str | None = None


def _probe_login() -> None:
    """
    ★ 일감이 없을 때도 덴트버드 로그인이 살아 있는지 봅니다 (사용자 2026-10-23 "3번 넣어줘").
      다른 PC 에서 같은 계정으로 로그인하면 이 창이 끊깁니다. 전에는 주문이 와서야
      알아 그 주문이 멈췄습니다. 이제 2분마다 글자를 읽습니다(새로 고침은 뺌 — 아래).
    ★ 풀리면 상태 보고에 '로그인 풀림' 을 싣습니다 — 서버가 센터에 알림·푸시를 보냅니다.
      그동안 일감은 안 잡습니다(_session_bad_at). 다시 로그인하면 2분 안에 풀립니다.
    """
    global _next_probe, _next_reload, _login_lost, _session_bad_at
    now = time.time()
    if now < _next_probe:
        return
    # ★ 풀려 있는 동안은 20초마다 — 다시 로그인하면 곧바로 일감을 받게 (2026-10-26)
    _next_probe = now + (LOGIN_LOST_PROBE_SECONDS if _login_lost else LOGIN_PROBE_SECONDS)
    # ★★ 새로 고침은 **안 합니다** (2026-10-23 같은 날 뺌). 넣자마자 아무도 로그인 안 했는데
    #   덴트버드가 "New login detected" 메일을 보냈습니다 — 일꾼이 다시 뜰 때마다 첫 확인에서
    #   새로 고쳤고, 시각이 맞았습니다. 글자만 읽는 것은 덴트버드에 요청을 안 보냅니다.
    #   다른 PC 로그인으로 끊기면 덴트버드 화면이 스스로 'Multiple login detected' 를 띄웁니다
    #   (2026-10-16 아침 실제로 뜸) — 그걸 읽으면 됩니다.
    reload = RELOAD_ON_PROBE and now >= _next_reload
    if reload:
        _next_reload = now + LOGIN_RELOAD_SECONDS

    from dentbird_macro import session_problem_of  # noqa: PLC0415
    from dentbird_web import page_snapshot  # noqa: PLC0415
    snap = page_snapshot(reload=reload)
    if snap is None:
        return  # 창이 없거나 못 읽음 — '꺼짐' 은 상태 보고가 따로 봅니다
    why = session_problem_of(*snap)
    if why and not _login_lost:
        say(f"덴트버드 로그인이 풀렸습니다 — {why}")
        if _heart is not None:
            _heart.report(f"덴트버드 로그인 풀림 — {why}")
    elif not why and _login_lost:
        say("덴트버드 로그인이 돌아왔습니다 — 일감을 다시 받습니다")
        _session_bad_at = 0.0
    _login_lost = why
    if why:
        _session_bad_at = now


#: 쉬는 동안 '크롬에 붙을 수 있나' 확인 — 멀쩡할 때 10분, 막혀 있는 동안 1분 (2026-11-11)
DRIVER_PROBE_SECONDS = 600
DRIVER_BAD_PROBE_SECONDS = 60
_next_driver_probe = 0.0
#: 못 붙는 까닭 — 못 붙는 동안만 들어 있습니다
_driver_bad: str | None = None


def _probe_driver(check=None) -> None:
    """
    ★ 일감이 없을 때도 크롬에 붙을 수 있는지 봅니다 (2026-11-11 치과 시연이 '차례를 기다립니다' 에서 멈춤).
      윈도우가 보조 프로그램을 막았는데 주문이 와서야 알았습니다. 막히면 상태 보고에 '못 붙음' 을 싣고
      (서버가 **디자인센터에만** 알림·푸시), 그동안 일감은 안 잡습니다. 풀리면 1분 안에 다시 받습니다.
    """
    global _next_driver_probe, _driver_bad, _session_bad_at
    now = time.time()
    if now < _next_driver_probe:
        return
    _next_driver_probe = now + (DRIVER_BAD_PROBE_SECONDS if _driver_bad else DRIVER_PROBE_SECONDS)
    if check is None:
        from dentbird_web import driver_problem as check  # noqa: PLC0415
    why = check()
    if why and not _driver_bad:
        say(f"크롬에 붙을 수 없습니다 — {why}")
        if _heart is not None:
            _heart.report(f"FlowTemp 설계 멈춤 — {why}")
    elif not why and _driver_bad:
        say("크롬에 다시 붙을 수 있습니다 — 일감을 다시 받습니다")
        _session_bad_at = 0.0
    _driver_bad = why
    if why:
        _session_bad_at = now


def _window_bad() -> bool:
    """일감을 잡기 **전에** 덴트버드 창이 쓸 만한지 봅니다 (2026-10-16 점검)

    ★ 잡은 뒤에 알면 그 주문이 하나씩 멈춥니다. 잡기 전에 보고, 못 쓰면 안 잡습니다.
    ★ 할 일이 있을 때만 부릅니다 — 평소에 붙으면 창이 앞으로 튀어나옵니다.
    """
    global _session_bad_at
    try:
        why = session_problem(attach())
    except Exception as e:  # noqa: BLE001
        why = f"덴트버드 창에 붙지 못했습니다 — {e}"
    if why:
        _session_bad_at = time.time()
        say(f"일감을 잠시 안 받습니다 — {why}")
        return True
    return False


#: 밤 실행을 띄우는 시각 (2026-11-04 사용자 "분석은 서버PC 에서"). 이 시각부터 아침 6시 전까지, 하룻밤에 한 번.
NIGHT_START_HOUR = 21
NIGHT_END_HOUR = 6
#: 밤 한 번에 할 최대 건수 — 건당 5~8분이라 30건이면 4시간 안쪽, 아침 6시 전에 끝납니다
NIGHT_LIMIT = 30
NIGHT_STAMP = Path(os.environ.get("APPDATA", Path.home())) / "DenFlow" / "launcher" / "batch_last_night.txt"


def night_key(now: time.struct_time) -> str | None:
    """밤 실행할 때면 그 밤의 이름(시작한 날짜), 아니면 None — 새벽 2시도 전날 밤으로 셉니다"""
    if now.tm_hour >= NIGHT_START_HOUR:
        return time.strftime("%Y-%m-%d", now)
    if now.tm_hour < NIGHT_END_HOUR:
        return time.strftime("%Y-%m-%d", time.localtime(time.mktime(now) - 86400))
    return None


def maybe_start_batch() -> bool:
    """밤이고, 오늘 밤 아직 안 했고, 공유 폴더에 새 파일이 있으면 밤 실행을 띄웁니다.

    ★ 일꾼이 일감을 들고 있지 않은 자리에서만 부릅니다 — 그래서 둘이 크롬을 같이 쓰지 않습니다.
    ★ python.exe 로 띄웁니다(pythonw 아님). 밤중에 새 코드가 와서 update_server.cmd 가 pythonw 를 모두 끄더라도
      밤 실행은 하던 건을 끝까지 합니다.
    """
    key = night_key(time.localtime())
    if key is None:
        return False
    try:
        if NIGHT_STAMP.read_text(encoding="utf-8").strip() == key:
            return False
    except OSError:
        pass
    try:
        from batch_review import SERVER_FOLDER, items_in, load_log  # noqa: PLC0415
        if not SERVER_FOLDER.is_dir():
            return False
        log = load_log(SERVER_FOLDER)
        seen = {it["file"] for it in log["items"] if not it.get("retry")}
        if not [x for x in items_in(SERVER_FOLDER) if x.name not in seen]:
            return False
    except Exception as e:  # noqa: BLE001
        say(f"밤작업 폴더를 못 읽었습니다 — {e!r}")
        return False
    NIGHT_STAMP.parent.mkdir(parents=True, exist_ok=True)
    NIGHT_STAMP.write_text(key, encoding="utf-8")
    import subprocess  # noqa: PLC0415
    here = Path(__file__).resolve().parent
    py = Path(sys.executable)
    if py.name.lower() == "pythonw.exe":
        py = py.with_name("python.exe")
    subprocess.Popen(
        [str(py), str(here / "batch_review.py"), "--limit", str(NIGHT_LIMIT)],
        cwd=str(here), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        close_fds=True, creationflags=0x00000008 | 0x00000200 | 0x08000000,  # 떼어서·새 묶음·창 없이
    )
    say(f"밤 실행을 띄웠습니다 (최대 {NIGHT_LIMIT}건)")
    return True


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="설계 PC 일꾼 — FlowTemp 자동 설계")
    ap.add_argument("--once", action="store_true", help="일감 하나만 하고 끝냅니다")
    ap.add_argument("--no-export", action="store_true", help="내보내기 창 확인까지만 (덴트버드 건수를 안 씁니다)")
    args = ap.parse_args(argv)

    from watch_common import ensure_design_key, log_to_crash  # noqa: PLC0415
    ensure_design_key(NAME)
    log_to_crash(NAME)
    if not single_instance(NAME):
        say("이미 떠 있습니다 — 물러납니다")
        from watch_common import ALREADY_RUNNING  # noqa: PLC0415
        return ALREADY_RUNNING

    if not DESIGN_SETTINGS.is_file():
        say(f"설계 PC 열쇠가 없습니다 — {DESIGN_SETTINGS}")
        return 1
    cfg = json.loads(DESIGN_SETTINGS.read_text(encoding="utf-8"))
    base = cfg.get("base_url", "https://denflow.kr").rstrip("/")
    token = cfg.get("token")
    if not token:
        say("설정에 기기 열쇠가 없습니다")
        return 1
    _CTX.update(base=base, token=token)
    from probe import Gate  # noqa: PLC0415
    _gate = Gate("design")

    # ★ 매크로가 7분씩 도는 동안에도 살아 있다는 표시를 남깁니다
    stop = threading.Event()

    def heart():
        while not stop.is_set():
            beat(NAME)
            stop.wait(30)

    threading.Thread(target=heart, daemon=True).start()
    # ★ 앞선 일꾼이 남긴 고아 크롬드라이버 — 시작프로그램의 crash.txt 를 쥐고 있을 수 있습니다
    gone = reap_drivers()
    if gone:
        say(f"남아 있던 크롬드라이버 {gone}개를 껐습니다")
    say("설계 일꾼을 켰습니다" + (" (시험 — 내보내기 안 함)" if args.no_export else ""))

    # ★ 1분마다 센터 '기기 상태' 로 (2026-10-16) — 설계 PC 가 꺼진 것을 아무도 몰랐던 일
    global _heart
    try:
        from heartbeat import Heartbeat  # noqa: PLC0415
        _heart = Heartbeat(base, lambda: token, None, _health)
        _heart.start()
    except Exception:  # noqa: BLE001
        _heart = None

    opened_once = False

    def open_window(why: str) -> None:
        # ★ 로그인은 전용 프로필에 남아 있습니다 — 풀렸으면 사람이 한 번 해야 합니다
        say(f"{why} — 덴트버드 전용 창을 띄웁니다(최소화)")
        try:
            open_browser("https://ai.dentbird.com/cloud/design", background=True)
        except Exception as e:  # noqa: BLE001
            say(f"덴트버드 창을 못 띄웠습니다 — {e}")

    try:
        while True:
            # ★ 지켜보기 둘이 죽었으면 살립니다 (그쪽도 이 일꾼을 살핍니다)
            revive(NAME, say=say)
            # ★ 새 코드가 있으면 스스로 받고 다시 뜹니다 (2026-10-23 — update_server.cmd 손으로 안 눌러도).
            #   여기는 일감을 들고 있지 않은 자리입니다. 5분에 한 번만 봅니다.
            # ★ 쉬는 동안 덴트버드 로그인 확인 (2026-10-23)
            try:
                _probe_login()
            except Exception as e:  # noqa: BLE001 — 확인이 일꾼을 죽이면 안 됩니다
                say(f"로그인 확인 중 문제 — {e!r}")
            try:
                _probe_driver()
            except Exception as e:  # noqa: BLE001
                say(f"크롬 붙기 확인 중 문제 — {e!r}")
            from watch_common import self_update  # noqa: PLC0415
            if self_update(say=say):
                time.sleep(30)  # 곧 taskkill 이 옵니다 — 그 사이 새 일감을 잡지 않게
                continue
            if not opened_once and not alive():
                # ★ PC 를 켠 직후 한 번 — 로그인이 풀렸으면 사람이 아침에 볼 수 있게
                opened_once = True
                open_window("PC 를 켠 뒤라")
            if time.time() - _session_bad_at < SESSION_PAUSE_SECONDS:
                pass  # 덴트버드 창이 돌아올 때까지 일감을 안 잡습니다
            elif batch_running():
                # ★ 밤 실행(batch_review.py)이 전용 크롬을 쓰는 중 — 끝나면 다시 잡습니다 (2026-11-03)
                # ★ 그래도 주문이 와 있는지는 묻고, 와 있으면 표시를 남깁니다. 밤 실행이 건 사이에 보고 크롬을
                #   내줍니다 (2026-11-04 서버PC 로 옮기며 — 덴플로우 주문이 밤 검토보다 먼저).
                if _gate.should_ask(cfg.get("probe_secret")):
                    _gate.asked()
                    peek = post(f"{base}/api/device/auto-print/next-design", {"peek": True}, token)
                    if peek.get("ok") and peek.get("available"):
                        try:
                            WORKER_WANTS.parent.mkdir(parents=True, exist_ok=True)
                            WORKER_WANTS.write_text(time.strftime("%Y-%m-%d %H:%M:%S"), encoding="utf-8")
                        except OSError:
                            pass
            elif maybe_start_batch():
                pass
            else:
                # ★★ 잡지 않고 **묻기만** 합니다 (2026-10-16). 할 일이 있을 때만 덴트버드
                #   창을 확인합니다 — 전에는 5분마다 창에 붙어 디자이너 화면 앞으로
                #   덴트버드 창을 끌어왔습니다 ("왜 자꾸 활성화되는 거야").
                # ★★ 창이 닫혀 있어도 **다시 띄우지 않습니다** — 일감이 올 때만 띄웁니다
                #   (사용자 2026-10-19 "크롬창이 계속 뜨네": 닫으면 5분 뒤 또 떴습니다).
                # ★★ 묻기 전에 DB 에 먼저 (2026-10-27, Vercel Hobby CPU 한도) — DB 가 '없다' 면
                #   버셀에 안 갑니다. 1분에 한 번은 그래도 묻습니다 (probe.py)
                if not _gate.should_ask(cfg.get("probe_secret")):
                    got = {"ok": True}
                else:
                    _gate.asked()
                    got = post(f"{base}/api/device/auto-print/next-design", {"peek": True}, token)
                if got.get("ok") and not got.get("job") and got.get("available"):
                    if not alive():
                        open_window("일감이 와서")
                    got = {"ok": True} if _window_bad() else post(
                        f"{base}/api/device/auto-print/next-design", {}, token)
                if got.get("ok") and not got.get("job"):
                    try:
                        WORKER_WANTS.unlink()  # 와 있던 주문이 다른 데서 처리됐으면 밤 실행을 붙잡아 두지 않게
                    except OSError:
                        pass
                if not got.get("ok"):
                    say(f"일감 묻기 실패: {got.get('error')}")
                elif got.get("job"):
                    try:
                        handle(got["job"], spend=not args.no_export)
                    finally:
                        try:
                            WORKER_WANTS.unlink()  # 밤 실행이 기다리고 있으면 이어서 하라고
                        except OSError:
                            pass
                    # ★ 일감 하나에 창에 여러 번 붙으며 크롬드라이버가 남습니다 — 끝나면 치웁니다.
                    #   일꾼만 쓰는 것이라 쉬는 지금 꺼도 됩니다 (2026-10-16, 한때 5개 쌓임)
                    reap_drivers()
                    if args.once:
                        return 0
                    # ★ 한 건 끝나면 30초 쉬지 않고 바로 다음 것을 묻습니다 (사용자 2026-10-22
                    #   "30초 쉬는 거 없애줘"). 주문이 몰리면 건마다 30초씩 밀렸습니다.
                    #   잡은 일감은 design_stage 가 바뀌어 다시 오지 않으니 헛돌지 않습니다 —
                    #   그래도 만일을 위해 2초는 둡니다.
                    time.sleep(2)
                    continue
                elif args.once:
                    say("일감 없음")
                    return 0
            from heartbeat import poll_seconds  # noqa: PLC0415
            time.sleep(poll_seconds(POLL_SECONDS, POLL_IDLE_SECONDS))
    except KeyboardInterrupt:
        return 0
    finally:
        stop.set()


if __name__ == "__main__":
    raise SystemExit(main())

# -*- coding: utf-8 -*-
r"""모델 만들기용 덴트버드 크롬 (2026-12-10).

    python model_web.py          띄웁니다 (사람이 모델용 계정으로 한 번 로그인)
    python model_web.py read     지금 화면의 구조를 읽습니다
    python model_web.py shot     화면을 그림으로 뜹니다

★ dentbird_web.py 와 같은 도구이고 **자리만 다릅니다** — 프로필 chrome-dentbird-model, 포트 9334.
  임시치아 쪽 크롬(9333)과 로그인·창이 섞이지 않습니다.
★ [디자인PC] 에서만 씁니다.
"""
import os
import sys

os.environ["DENFLOW_DENTBIRD_SEAT"] = "model"

import dentbird_web  # noqa: E402  (자리를 정한 뒤에 불러야 합니다)

if __name__ == "__main__":
    sys.exit(dentbird_web.main())

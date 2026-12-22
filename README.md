# 트레이드 모니터

공식 통계로 한국 수출과 글로벌 공급망을 추적하는 개인 리서치 사이트입니다. GitHub Actions가 원자료를 받아 `data/`를 갱신하고, GitHub Pages가 그대로 보여 줍니다.

- 사이트: https://asss4508.github.io/trade-monitor/
- 화면: 요약 · 한국 수출 속보 · 섹터 트래커 · 글로벌 무역 탐색 · 자료·업데이트

## 자료와 갱신

| 자료 | 내용 | 수집기 | 갱신 |
|---|---|---|---|
| 관세청 수출입 현황(정책브리핑 보도자료) | 1~10일·1~20일 잠정치, 월간 잠정·확정치의 총괄·10대 품목·국가 | `scripts/kcs_press.py` (HWPX 표 해석) | 매시간 최신 목록 확인 |
| 관세청 품목별·국가별 수출입실적(공공데이터포털) | 섹터 HS 코드의 월별 수출액·중량(2021년~), 10단위 세부 품목, 19개국 수출(최근 37개월) | `scripts/kcs_api.py` | 새 달 공표 시, 그 외 7일마다 재확인 |
| UN Comtrade 공개 API | 24개 보고국 × 51개 HS4 × 수출입, 상대국 전 세계(2021년~)·10개국(최근 37개월) | `scripts/comtrade.py` | 시간당 약 95회 호출, 최근 13개월 주간 재확인 |

워크플로(`.github/workflows/update.yml`)는 관세청·Comtrade 수집을 병렬로 돌린 뒤 `scripts/build.py`가 최신 main에서 결과를 검증하고 화면용 파일(`data/site/`, `data/comtrade/r/`)을 만듭니다. 서로 맞지 않는 숫자(예: 1~10일 누계가 1~20일보다 큰 발표)는 그 항목만 화면에서 빼고 '자료·업데이트' 화면과 상단 표시줄에 경고로 알리며, 나머지는 그대로 갱신됩니다. 마지막 정리가 36시간 넘게 지나면 상단에 '업데이트 멈춤'이 표시됩니다. 밀린 수집이 남아 있고 실행에서 진전이 있었으면 다음 실행을 스스로 예약합니다(연속 48회까지).

GitHub의 예약 실행(cron)이 이 저장소에서는 거의 동작하지 않아, `.github/workflows/clock.yml`이 시계 역할을 합니다. 한 번 켜지면 5시간 동안 깨어 있으면서 약 1시간마다 `update.yml`을 실행하고(이미 실행 중이거나 대기 중이면 건너뜀), 끝날 때 자기 자신을 다시 실행합니다. 시계가 멈췄다면 Actions 탭에서 'Hourly update clock'을 한 번 수동 실행하면 됩니다.

2025년 7월 이전의 관세청 속보는 HWP 첨부만 있어 수집하지 않습니다.

## 섹터와 세부 구성

`config/sectors.json`이 15개 섹터의 HS 코드, 관련 종목, 세부 구성을 정의합니다. 세부 구성은 HS 2022의 6자리 소호(예: 변압기 8504.21~23의 용량별 구분, 승용차 8703.40~80의 동력원별 구분)로 묶으며, 관세청 API가 돌려주는 10단위 품목을 합산합니다. 각 섹터 화면에서 10단위 품목명과 금액도 볼 수 있습니다.

관세청 속보의 '반도체'는 집적회로(8542)뿐 아니라 메모리 모듈(8473.30)과 개별소자(8541)를 포함하므로 반도체 섹터에 함께 넣었습니다. SSD는 HS 2022에서 8523.51입니다.

## 공공데이터포털 인증키

1. data.go.kr에서 `관세청_품목별 수출입실적(GW)`, `관세청_품목별 국가별 수출입실적(GW)`, `관세청_수출입총괄(GW)`을 활용신청합니다(모두 자동 승인).
2. 마이페이지의 일반 인증키(Decoding)를 저장소 Settings → Secrets and variables → Actions에 `DATA_GO_KR_KEY`로 저장합니다.
3. 실행할 때마다 세 API의 상태를 기록하며, '자료·업데이트' 화면에서 확인할 수 있습니다. 로그와 오류 메시지에는 키를 남기지 않습니다.

## 로컬에서

```bash
python scripts/kcs_press.py               # 최신 관세청 발표
python scripts/comtrade.py --max-calls 20 # Comtrade 일부
python scripts/build.py
python -m http.server 8000                # http://localhost:8000
python -m unittest discover -s tests && node --test tests/data.test.mjs
```

설정 파일: `config/products.json`(HS4 품목), `config/countries.json`(보고국·상대국), `config/sectors.json`(섹터·HS·세부 구성·관련 종목, 종목코드는 2026-12-22 KRX 상장법인 목록으로 확인).

숫자는 공식 원자료를 그대로 옮긴 것이며 투자 권유가 아닙니다.

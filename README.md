# 트레이드 모니터

공식 통계로 한국 수출과 글로벌 공급망을 추적하는 개인 리서치 사이트입니다. GitHub Actions가 매시간 원자료를 받아 `data/`를 갱신하고, GitHub Pages가 그대로 보여 줍니다.

- 사이트: https://asss4508.github.io/trade-monitor/
- 화면: 요약 · 한국 수출 속보 · 섹터 트래커 · 글로벌 무역 탐색 · 자료·업데이트

## 자료와 갱신

| 자료 | 내용 | 수집기 | 갱신 |
|---|---|---|---|
| 관세청 수출입 현황(정책브리핑 보도자료) | 1~10일·1~20일 잠정치, 월간 잠정·확정치의 총괄·10대 품목·국가 | `scripts/kcs_press.py` (HWPX 표 해석) | 매시간 최신 목록 확인 |
| 관세청 품목별·국가별 수출입실적(공공데이터포털) | 섹터 HS 코드의 월별 수출액·중량, 19개국 수출 | `scripts/kcs_api.py` | 새 달 공표 시, 그 외 7일마다 재확인 |
| UN Comtrade 공개 API | 24개 보고국 × 50개 HS4 × 수출입, 상대국 전 세계·10개국 | `scripts/comtrade.py` | 시간당 약 95회 호출, 최근 13개월 주간 재확인 |

`scripts/build.py`가 수집 결과를 검증하고 화면용 파일(`data/site/`, `data/comtrade/r/`)을 만듭니다. 검증에 실패하면 워크플로가 커밋하지 않습니다.

2025년 7월 이전의 관세청 속보는 HWP 첨부만 있어 아직 수집하지 않습니다.

## 공공데이터포털 인증키 등록(선택)

섹터 트래커의 품목별 월간 수출은 인증키가 있어야 채워집니다.

1. data.go.kr에서 `관세청_품목별 수출입실적(GW)`, `관세청_품목별 국가별 수출입실적(GW)`, `관세청_수출입총괄(GW)`을 활용신청합니다.
2. 마이페이지의 일반 인증키(Decoding)를 복사합니다.
3. 저장소 Settings → Secrets and variables → Actions에 `DATA_GO_KR_KEY`로 저장하고, Actions의 `Update data`를 수동 실행합니다.

## 로컬에서

```bash
python scripts/kcs_press.py               # 최신 관세청 발표
python scripts/comtrade.py --max-calls 20 # Comtrade 일부
python scripts/build.py
python -m http.server 8000                # http://localhost:8000
python -m unittest discover -s tests && node --test tests/data.test.mjs
```

설정 파일: `config/products.json`(HS4 품목), `config/countries.json`(보고국·상대국), `config/sectors.json`(섹터·HS·관련 종목, 종목코드는 2026-12-22 KRX 상장법인 목록으로 확인).

숫자는 공식 원자료를 그대로 옮긴 것이며 투자 권유가 아닙니다.

"""Unit tests for the collectors and the build step. Run: python -m unittest discover -s tests"""
import io
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'scripts'))

import build  # noqa: E402
import common  # noqa: E402
import comtrade  # noqa: E402
import kcs_api  # noqa: E402
import kcs_press  # noqa: E402


class Months(unittest.TestCase):
    def test_arithmetic(self):
        self.assertEqual(common.ym_add('2026-11', 2), '2027-01')
        self.assertEqual(common.ym_add('2026-01', -1), '2025-12')
        self.assertEqual(common.ym_diff('2021-01', '2026-12'), 71)
        self.assertEqual(common.ym_range('2026-11', '2027-01'), ['2026-11', '2026-12', '2027-01'])
        self.assertEqual(common.ym_parse('202607'), (2026, 7))


class Titles(unittest.TestCase):
    def test_current_and_older_formats(self):
        cases = {
            '2026년 12월 1일 ~ 12월 20일 수출입 현황 [잠정치]': ('2026-12', '1-20'),
            '2026년 11월 1일 ~ 11월 10일 수출입 현황 [잠정치]': ('2026-11', '1-10'),
            '2026년 11월 수출입 현황 [잠정치]': ('2026-11', 'month_prelim'),
            '2026년 11월 월간 수출입 현황 [확정치]': ('2026-11', 'month_final'),
            "'25년 6월 1일 ~ 6월 20일 수출입 현황": ('2025-06', '1-20'),
            "'25년 5월 수출입 현황(잠정치)": ('2025-05', 'month_prelim'),
            '’24년 1월 1일~1월 10일 수출입 현황': ('2024-01', '1-10'),
        }
        for title, expected in cases.items():
            self.assertEqual(kcs_press.classify(title), expected, title)

    def test_unrelated_titles(self):
        for title in ['2026년 11월 수출입 운송비용 현황', '2026년 7월 기업규모별 수출입 현황', '관세청, 마약 단속 강화']:
            self.assertIsNone(kcs_press.classify(title), title)


class Numbers(unittest.TestCase):
    def test_korean_release_notation(self):
        self.assertEqual(kcs_press.number('16,632'), 16632.0)
        self.assertEqual(kcs_press.number('△4.3'), -4.3)
        self.assertEqual(kcs_press.number('(102.2)'), 102.2)
        self.assertEqual(kcs_press.number('-1,241'), -1241.0)
        self.assertIsNone(kcs_press.number(''))
        self.assertIsNone(kcs_press.number('구분'))


TENDAY_TOTALS = [
    ['구분', '2025년', '2026년'],
    ['당 월(11.1.-10.)', '연간누계(1.1.-11.10.)', '전 월(10.1.-10.)', '당 월(11.1.-10.)', '연간누계(1.1.-11.10.)'],
    ['수 출(전년동기대비 증감률)', '15,794', '594,858', '26,141', '33,460', '963,663'],
    ['(6.2)', '(2.4)', '(102.2)', '(111.9)', '(62.0)'],
    ['수 입(전년동기대비 증감률)', '17,035', '540,278', '22,311', '24,710', '659,924'],
    ['(8.1)', '(△0.3)', '(65.5)', '(45.0)', '(22.1)'],
    ['무역수지', '-1,241', '54,580', '3,831', '8,751', '303,739'],
]
FINAL_TOTALS = [
    ['구분', '2025년', '2026년'],
    ['11월', '1~11월', '10월', '11월', '1~11월'],
    ['수 출(전년동기대비)', '60,753(7.9)', '639,816(2.8)', '115,375(93.9)', '121,674(100.3)', '1,051,813(64.4)'],
    ['수 입(전년동기대비)', '51,285(1.1)', '574,528(△0.4)', '72,748(36.0)', '73,024(42.4)', '708,561(23.3)'],
    ['무역수지', '9,468', '65,289', '42,627', '48,650', '343,252'],
]


class Releases(unittest.TestCase):
    def test_totals_with_growth_on_next_row(self):
        t = kcs_press.parse_totals([TENDAY_TOTALS])
        self.assertEqual(t['exports']['cur'], 33460)
        self.assertEqual(t['exports_yoy']['cur'], 111.9)
        self.assertEqual(t['imports_yoy']['py_ytd'], -0.3)
        self.assertEqual(t['balance']['py_cur'], -1241)

    def test_totals_with_inline_growth(self):
        t = kcs_press.parse_totals([FINAL_TOTALS])
        self.assertEqual(t['exports']['cur'], 121674)
        self.assertEqual(t['exports_yoy']['cur'], 100.3)
        self.assertEqual(t['imports_yoy']['py_ytd'], -0.4)

    def test_top10_tables(self):
        table = [['수출(11.1.~10.)', '수입(11.1.~10.)'],
                 ['주요품목', '금액', '증감률', '주요품목', '금액', '증감률'],
                 ['반도체', '16,632', '331.2', '반도체', '4,688', '101.3'],
                 ['승용차', '1,474', '△4.3', '원유', '3,253', '75.8'],
                 ['석유제품', '2,012', '100.7', '가스', '1,404', '192.1']]
        out = kcs_press.parse_top10([table])
        self.assertEqual(out['items']['exports'][0], {'name': '반도체', 'value': 16632.0, 'yoy': 331.2})
        self.assertEqual(out['items']['exports'][1]['yoy'], -4.3)
        self.assertEqual(out['items']['imports'][1]['name'], '원유')

    def test_hwpx_tables_are_read_in_order(self):
        hp = 'http://www.hancom.co.kr/hwpml/2011/paragraph'
        def cell(text):
            return f'<hp:tc><hp:subList><hp:p><hp:run><hp:t>{text}</hp:t></hp:run></hp:p></hp:subList></hp:tc>'
        rows = ''.join('<hp:tr>' + ''.join(cell(c) for c in row) + '</hp:tr>' for row in TENDAY_TOTALS)
        xml = (f'<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="{hp}">'
               '<hp:p><hp:run><hp:t>◇ 요약 문장</hp:t></hp:run></hp:p>'
               f'<hp:p><hp:run><hp:tbl>{rows}</hp:tbl></hp:run></hp:p></hs:sec>')
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as zf:
            zf.writestr('Contents/section0.xml', xml)
        paras, tables = kcs_press.hwpx_content(buf.getvalue())
        self.assertIn('◇ 요약 문장', paras)
        self.assertEqual(kcs_press.parse_totals(tables)['exports']['cur'], 33460)


class OpenAPI(unittest.TestCase):
    def test_items_and_totals_row(self):
        xml = ('<response><header><resultCode>00</resultCode><resultMsg>NORMAL SERVICE.</resultMsg></header><body><items>'
               '<item><year>2026.10</year><hsCode>8542</hsCode><expDlr>27516000000</expDlr><expWgt>1200000</expWgt><impDlr>5</impDlr></item>'
               '<item><year>총계</year><hsCode>8542</hsCode><expDlr>1</expDlr></item>'
               '</items></body></response>')
        rows = kcs_api.parse_items(xml)
        self.assertEqual(len(rows), 2)
        summed = kcs_api.sum_rows(rows, ('expDlr', 'expWgt'))
        self.assertEqual(list(summed), ['2026-10'])
        self.assertEqual(summed['2026-10']['expDlr'], 27516000000)

    def test_gateway_error_is_a_key_problem(self):
        xml = ('<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg>'
               '<returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg><returnReasonCode>30</returnReasonCode>'
               '</cmmMsgHeader></OpenAPI_ServiceResponse>')
        with self.assertRaises(kcs_api.KeyError_):
            kcs_api.parse_items(xml)

    def test_one_hs_level_is_summed(self):
        rows = [{'hsCode': '8542', 'year': '2026.10', 'expDlr': '100'},
                {'hsCode': '8542311000', 'year': '2026.10', 'expDlr': '60'},
                {'hsCode': '8542321000', 'year': '2026.10', 'expDlr': '40'}]
        self.assertEqual([r['expDlr'] for r in kcs_api.pick_level(rows, '8542')], ['100'])
        sub = rows[1:] + [{'hsCode': '854231', 'year': '2026.10', 'expDlr': '60'}]
        self.assertEqual(len(kcs_api.pick_level(sub, '8542')), 1)  # the 6-digit level, not 6 + 10 digits
        self.assertEqual(kcs_api.pick_level([{'year': '2026.10', 'expDlr': '5'}], '8542'), [{'year': '2026.10', 'expDlr': '5'}])

    def test_windows_never_exceed_twelve_months(self):
        w = kcs_api.windows('2021-01', '2023-02')
        self.assertEqual(w[0], ('2021-01', '2021-12'))
        self.assertEqual(w[-1], ('2023-01', '2023-02'))
        for a, b in w:
            self.assertLessEqual(common.ym_diff(a, b), 11)

    def test_published_month_without_a_row_is_zero_trade(self):
        store = {'code': '8905', 'start': '2021-01', 'n': 0}
        kcs_api.ensure(store, 5)
        store['exp'][:] = [None, 10, None, 7, None]  # first figure 2021-02; 2021-03 had no row
        months = ['2021-01', '2021-02', '2021-03', '2021-04', '2021-05']
        self.assertEqual(kcs_api.fill_quiet_months(store, months, '2021-04'), 1)
        # Before the first figure (code may not exist yet) and after the published month: unknown.
        self.assertEqual(store['exp'], [None, 10, 0, 7, None])
        self.assertEqual((store['imp'][2], store['exp_t'][2]), (0, 0.0))
        self.assertEqual(kcs_api.fill_quiet_months(store, months, None), 0)


class SubCategories(unittest.TestCase):
    def test_hs10_lines_are_kept_with_names(self):
        store = {'code': '8504', 'start': '2021-01', 'n': 0}
        kcs_api.ensure(store, 0)
        rows = [{'hsCode': '8504231000', 'statKor': '용량 10,000kVA 초과 100,000kVA 이하', 'year': '2021.02', 'expDlr': '5000000', 'expWgt': '200000'},
                {'hsCode': '8504', 'year': '2021.02', 'expDlr': '9000000'},
                {'hsCode': '', 'year': '총계', 'expDlr': '1'}]
        kcs_api.record_lines(store, '8504', rows)
        self.assertEqual(list(store['sub']), ['8504231000'])
        line = store['sub']['8504231000']
        self.assertEqual(line['n'], '용량 10,000kVA 초과 100,000kVA 이하')
        self.assertEqual(line['e'][1], 5000)
        self.assertEqual(line['w'][1], 200.0)
        self.assertEqual(len(line['e']), store['n'])

    def test_group_series(self):
        store = {'code': '8504', 'start': '2021-01', 'n': 3, 'exp': [None, 100, 120], 'exp_t': [None, 10, 12],
                 'sub': {'8504231000': {'n': 'a', 'e': [None, 30, 40], 'w': [None, 3, 4]},
                         '8504232000': {'n': 'b', 'e': [None, None, 10], 'w': [None, None, 1]},
                         '8504400000': {'n': 'c', 'e': [None, 70, 70], 'w': [None, 7, 7]}}}
        whole = {'code': '8544', 'start': '2021-01', 'n': 3, 'exp': [5, 6, 7], 'exp_t': [1, 1, 1]}
        groups = [{'id': 'big', 'hs': ['850423']}, {'id': 'conv', 'hs': ['850440']},
                  {'id': 'cable', 'hs': ['8544']}, {'id': 'none', 'hs': ['850490']}]
        got = build.group_series({'8504': store, '8544': whole}, groups, 3)
        self.assertEqual(got['big'], ([None, 30, 50], [None, 3.0, 5.0]))  # month 0 not collected; a missing line is zero
        self.assertEqual(got['conv'][0], [None, 70, 70])
        self.assertEqual(got['cable'][0], [5, 6, 7])  # a code no group splits counts whole
        self.assertNotIn('none', got)  # no line matches
        # A narrower prefix wins; the broad one keeps the rest, and nothing is counted twice.
        nested = [{'id': 'a', 'hs': ['8504231000']}, {'id': 'rest', 'hs': ['8504']}]
        got = build.group_series({'8504': store}, nested, 3)
        self.assertEqual(got['a'][0], [None, 30, 40])
        self.assertEqual(got['rest'][0], [None, 70, 80])
        self.assertEqual([x + y for x, y in zip(got['a'][0][1:], got['rest'][0][1:])], store['exp'][1:])
        # A 10-digit code that only exists from a later HSK edition has no history (None), not zeros.
        late = {'code': '2841', 'start': '2021-01', 'n': 3, 'exp': [50, 60, 70], 'exp_t': [1, 1, 1],
                'sub': {'2841909000': {'n': 'old other', 'e': [50, None, None], 'w': [1, None, None]},
                        '2841909020': {'n': 'NCM', 'e': [None, 40, 45], 'w': [None, 1, 1]},
                        '2841909090': {'n': 'new other', 'e': [None, 20, 25], 'w': [None, 0, 0]}}}
        got = build.group_series({'2841': late}, [{'id': 'ncm', 'hs': ['2841909020']}, {'id': 'rest', 'hs': ['2841']}], 3)
        self.assertEqual(got['ncm'][0], [None, 40, 45])
        self.assertEqual(got['rest'][0], [50, 20, 25])


class ComtradeMerge(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.saved = comtrade.STORE
        comtrade.STORE = Path(self.tmp.name)

    def tearDown(self):
        comtrade.STORE = self.saved
        self.tmp.cleanup()

    def row(self, rep, flow, partner, value, weight=None):
        return {'reporterCode': rep, 'flowCode': flow, 'cmdCode': '8542', 'partnerCode': partner,
                'primaryValue': value, 'cifvalue': value if flow == 'M' else None, 'fobvalue': value if flow == 'X' else None,
                'netWgt': weight, 'isNetWgtEstimated': False}

    def test_world_and_partner_calls_touch_only_their_cells(self):
        status = {}
        comtrade.merge('2026-07', [self.row(842, 'M', 0, 4_396_076_000, 5_000_000)], ['8542'], 'world', status)
        comtrade.merge('2026-07', [self.row(842, 'M', 410, 588_428_000)], ['8542'], 'partner', status)
        store = json.loads((comtrade.STORE / 'p' / '8542.json').read_text(encoding='utf-8'))
        idx = common.ym_diff('2021-01', '2026-07')
        self.assertEqual(store['v']['842']['M']['0'][idx], 4_396_076)
        self.assertEqual(store['v']['842']['M']['410'][idx], 588_428)
        self.assertEqual(store['w']['842']['M'][idx], 5000.0)
        self.assertEqual(status['valuation']['842']['M'], 'CIF')
        # A refreshed world answer without the US clears the US world cell but keeps the partner cell.
        comtrade.merge('2026-07', [self.row(392, 'M', 0, 1000)], ['8542'], 'world', status)
        store = json.loads((comtrade.STORE / 'p' / '8542.json').read_text(encoding='utf-8'))
        self.assertIsNone(store['v']['842']['M']['0'][idx])
        self.assertEqual(store['v']['842']['M']['410'][idx], 588_428)
        self.assertEqual(len({len(s) for f in store['v'].values() for p in f.values() for s in p.values()}), 1)

    def test_plan_puts_recent_world_data_first(self):
        months = common.ym_range('2025-01', '2026-06')
        queue = comtrade.plan({}, ['8542', '8471'], months)
        self.assertEqual(queue[0], ('world', '2026-06', ['8542', '8471']))
        kinds = [k for k, _, _ in queue]
        self.assertLess(kinds.index('world'), kinds.index('partner'))
        self.assertEqual(kinds.count('partner'), 2 * len(months))


class Growth(unittest.TestCase):
    def test_growth_windows(self):
        s = [100] * 12 + [110] * 12
        self.assertAlmostEqual(build.growth(s, 23), 0.1)
        self.assertAlmostEqual(build.growth(s, 23, 3), 0.1)
        self.assertIsNone(build.growth(s, 5))
        self.assertIsNone(build.growth([None] * 24, 23))


class BuildChecks(unittest.TestCase):
    """A broken item leaves the site with a warning; everything else still updates."""

    def test_contradicting_releases_leave_together(self):
        def rel(rid, period, span, cur):
            return {'id': rid, 'period': period, 'span': span, 'exports': {'cur': cur}}
        rows = [rel('a', '2026-10', '1-10', 100), rel('b', '2026-10', '1-20', 200), rel('c', '2026-10', 'month_final', 400),
                rel('d', '2026-11', '1-10', 100), rel('e', '2026-11', '1-20', 90), rel('f', '2026-11', 'month_prelim', 300)]
        problems = []
        kept = build.drop_contradictions(rows, problems)
        self.assertEqual([r['id'] for r in kept], ['a', 'b', 'c', 'f'])
        self.assertEqual(len(problems), 1)
        self.assertIn('2026-11', problems[0])

    def test_damaged_product_store_is_left_out(self):
        problems = []
        good = {'hs': '8504', 'n': 2, 'v': {'842': {'M': {'0': [1, 2]}}}}
        short = {'hs': '8542', 'n': 2, 'v': {'842': {'M': {'0': [1]}, 'X': {'0': [-1, 2]}}}}
        self.assertTrue(build.check_product(good, problems))
        self.assertFalse(build.check_product(short, problems))
        self.assertEqual(len(problems), 1)
        self.assertIn('8542', problems[0])


if __name__ == '__main__':
    unittest.main()

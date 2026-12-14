#!/usr/bin/env python3
"""以只读方式核对间序交付包，不解压、不访问网络。只使用 Python 3 标准库。"""
import argparse
import base64
import csv
import html
import io
import json
from collections import Counter
from decimal import Decimal, ROUND_HALF_UP
from math import floor
from pathlib import Path
import re
import struct
import sys
import zipfile
import zlib

MONEY = Decimal('0.01')
SHEETS = {'费用明细': 9, '电路需求': 11, '地墙顶': 7, '家具与设备': 8, '现场复核': 6, '待确认事项': 2}
DRAWINGS = ['平面布置', '电路需求', '硬装选材', '软装布置']
LIMIT = 256 * 1024 * 1024


def check(ok, message):
    if not ok:
        raise ValueError(message)


def read_sheet(archive, key, cols):
    data = archive.read('清单/' + key + '.csv')
    check(data.startswith(b'\xef\xbb\xbf'), key + ' 缺少 UTF-8 BOM')
    rows = list(csv.reader(io.StringIO(data.decode('utf-8-sig'), newline=''), strict=True))
    check(rows and all(len(row) == cols for row in rows), key + ' 列数异常')
    return rows[1:]


def check_png(data):
    check(data.startswith(b'\x89PNG\r\n\x1a\n'), '图片格式错误')
    offset, chunks = 8, []
    while offset + 12 <= len(data):
        size, name = struct.unpack_from('>I4s', data, offset)
        end = offset + 8 + size
        check(end + 4 <= len(data), 'PNG 数据不完整')
        crc = struct.unpack_from('>I', data, end)[0]
        check(crc == zlib.crc32(data[offset + 4:end]), 'PNG 数据校验失败')
        if name == b'IHDR':
            w, h = struct.unpack_from('>II', data, offset + 8)
            check(min(w, h) > 0 and max(w, h) == 2800, '图纸输出尺寸异常')
        chunks.append(name)
        offset = end + 4
    check(offset == len(data) and chunks and chunks[0] == b'IHDR' and b'IDAT' in chunks
          and chunks[-1] == b'IEND', '缺少 PNG 关键数据块')


def plain(value):
    """还原 CSV 文本首位的公式转义，只用于与用户输入做比较。"""
    return re.sub(r"^'(?=[\s\x00-\x1f]*[=+\-@＝＋－＠])", '', value)


def check_price(rows, items, report):
    check(rows and rows[-1][0] == '总计', '费用明细缺少总计')
    total = Decimal(0)
    for i, row in enumerate(rows[:-1], 2):
        amount = (Decimal(row[3]) * Decimal(row[5])).quantize(MONEY, rounding=ROUND_HALF_UP)
        check(amount == Decimal(row[6]), f'费用明细第 {i} 行的数量、单价与小计不符')
        total += amount
    check(total == Decimal(rows[-1][6]), '清单合计有误')
    check(f'已列费用　¥{total:,.2f}' in report, '交底书与清单总计不符')
    billed = Counter((r[1], r[2], Decimal(r[3]), Decimal(r[5])) for r in rows[:-1] if r[4] == '件')
    for row in items:
        key = (row[0], row[1], Decimal(row[5]), Decimal(row[6]))
        check(billed[key] > 0, '家具或设备的单价与费用明细不一致')
        billed[key] -= 1
    return total


def check_points(plan, points):
    data = plan['design']['points']
    check(len(data) == len(points), '方案和点位清单行数不符')
    codes = {p['code'] for p in data}
    by_id = {p['id']: p for p in data}
    check(len(data) == len(codes) == len(by_id), '点号或点位标识重复')
    items = {f['id']: f for f in plan['furniture']}
    for i, (p, row) in enumerate(zip(data, points), 2):
        error = f'电路需求第 {i} 行'
        check(row[0] == p['code'] and plain(row[3]) == p['group'], error + ' 点号或分组不符')
        for key, pos in [('x', 4), ('y', 5)]:
            check(Decimal(row[pos]) == floor(Decimal(str(p[key])) + Decimal('0.5')),
                  error + ' 坐标不符')
        for key, pos, blank in [('height', 6, '待核'), ('watts', 7, '')]:
            value = p.get(key)
            check(row[pos] == blank if value is None else Decimal(row[pos]) == Decimal(str(value)),
                  error + ' 高度或功率不符')
        lamp = by_id.get(p.get('controls'))
        control = lamp['code'] if lamp and lamp['kind'] == 'light' else '待定' if p['kind'] == 'switch' else ''
        check(row[8] == control, error + ' 开关控制关系不符')
        item = items.get(p.get('itemId'))
        name = item['name'] if item else '物件已移除' if p.get('itemId') else ''
        check(plain(row[9]) == name and plain(row[10]) == (p.get('note') or ''), error + ' 关联或备注有误')


def verify(file):
    with zipfile.ZipFile(file) as archive:
        members = archive.infolist()
        check(len(members) <= 13 and sum(m.file_size for m in members) <= LIMIT, '超出标准交付包大小或条目限制')
        check(archive.testzip() is None, 'ZIP 文件校验失败')
        raw = archive.read('plan.json').decode('utf-8')
        plan = json.loads(raw)
        design = plan['design']
        private = {'underlay', 'imageDataUrl', 'refDataUrl', 'thumbnailDataUrl', 'chat'}
        check(not private.intersection(plan) and not {'lastGoal', 'pending'}.intersection(design)
              and 'data:image/' not in raw, '交付副本含底图或未采纳的对话字段')
        defects = design.get('defects', [])
        sheets = dict(SHEETS)
        if defects:
            sheets['整改跟进'] = 11
        pictures = DRAWINGS if plan['geometry']['walls'] else []
        expected = {'plan.json', '设计交底书.html'}
        expected.update(f'清单/{name}.csv' for name in sheets)
        expected.update(f'图纸/{name}.png' for name in pictures)
        check(len(members) == len(expected) and set(archive.namelist()) == expected, '条目缺失、重复或包含额外文件')
        report = archive.read('设计交底书.html').decode('utf-8')
        check('<script' not in report.lower(), '交底书含脚本')
        images = re.findall(r'<img src="data:image/png;base64,([^"]+)" alt="([^"]+)">', report)
        check([n for _, n in images] == pictures, '交底书图层或顺序不符')
        for url, name in images:
            image = archive.read(f'图纸/{name}.png')
            check(image == base64.b64decode(url, validate=True), name + ' 与交底书图片不一致')
            check_png(image)
        tables = {key: read_sheet(archive, key, cols) for key, cols in sheets.items()}
        items = tables['家具与设备']
        check(len(items) == len(plan['furniture']), '物件数量不一致')
        for row, item in zip(items, plan['furniture']):
            check(plain(row[1]) == item['name'] and row[4] == item['color'] and
                  plain(row[7]) == (item.get('status') or '待选购'), '物件名称、颜色或采购状态不符')
        check(len(tables['地墙顶']) == len(plan['geometry']['rooms']), '地墙顶空间数量不符')
        check(len(tables['现场复核']) == 7, '现场节点不完整')
        check(len(tables.get('整改跟进', [])) == len(defects), '整改数量不符')
        for row, issue in zip(tables.get('整改跟进', []), defects):
            check(row[0] == issue['code'] and plain(row[3]) == issue['text'] and
                  plain(row[7]) == issue['result'] and html.escape(row[6]) in report, '整改记录与交底书不一致')
        check_points(plan, tables['电路需求'])
        total = check_price(tables['费用明细'], items, report)
        return (f'{len(members)} 份文件，{len(images)} 张图，{len(items)} 件物件，'
                f'{len(design["points"])} 处点位，{len(defects)} 条整改，'
                f'{len(tables["费用明细"]) - 1} 条费用，共 ¥{total:,.2f}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('packages', nargs='+', type=Path)
    args = parser.parse_args()
    failed = False
    for file in args.packages:
        try:
            print(f'通过　{file.name}　{verify(file)}')
        except (OSError, ValueError, ArithmeticError, KeyError, AttributeError, TypeError, csv.Error,
                RuntimeError, zipfile.BadZipFile, struct.error, zlib.error) as e:
            print(f'失败　{file.name}　{e}', file=sys.stderr)
            failed = True
    return int(failed)


if __name__ == '__main__':
    sys.exit(main())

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
from math import cos, floor, hypot, radians, sin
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


def check_overrides(plan, costs, items):
    """费用顺序与 Design.roomBudget 相同。按对象 ID 查价，避免同名家具互相抵消。"""
    design = plan['design']
    rates = design['prices']
    sources = [('point-' + point['id'], None) for point in design['points']]
    sources += [('item-' + item['id'], Decimal(row[6])) for item, row in zip(plan['furniture'], items)]
    sources += [('extra-' + line['id'], Decimal(str(line['price']))) for line in design.get('extras', [])]
    first = len(costs) - 1 - len(sources)
    check(first >= 0, '费用明细缺少点位、物件或补录费用')
    for i, (key, fallback) in enumerate(sources, first):
        row = costs[i]
        label = f'费用明细第 {i + 2} 行'
        manual = key in rates or key.startswith('extra-')
        check(row[8] == ('手填' if manual else '参考'), label + ' 的价格来源与方案不符')
        value = Decimal(str(rates[key])) if key in rates else fallback
        if value is not None:
            check(Decimal(row[5]) == value, label + ' 的单价与方案不符')
        if key.startswith('item-'):
            check(fallback == value, label + ' 的物件单价与采购表不符')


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


CAD = '图纸/会审底图.dxf'


def check_cad(raw, plan):
    """按间序自己的 DXF 输出顺序比对原始图元。外部软件编辑后需另行审图。"""
    data = raw.decode('utf-8').replace('\r\n', '\n')
    check(data.startswith('0\nSECTION\n2\nHEADER\n') and data.endswith('0\nENDSEC\n0\nEOF\n'),
          'DXF 文件起止标记不完整')
    header, boundary, entities = data.partition('0\nSECTION\n2\nENTITIES\n')
    check(boundary and '\n9\n$ACADVER\n1\nAC1021\n' in header and
          '\n9\n$INSUNITS\n70\n4\n' in header, 'DXF 缺少模型空间、版本或毫米单位')

    # 只按组码读取图元，不依赖 CAD 软件或图层的显示状态。
    stream = io.StringIO(entities)
    layers = {}
    item_shapes = []
    current = {}
    for key in stream:
        value = stream.readline()
        check(value and key.strip().isdigit(), 'DXF 组码不完整')
        code = int(key)
        value = value.rstrip('\n')
        if code == 0:
            if current:
                layer = current[8][0]
                layers.setdefault(layer, []).append(current)
                if layer in ('I-FIXTURE', 'I-FURN', 'I-EQUIP'):
                    item_shapes.append(current)
            if value == 'ENDSEC':
                break
            current = {}
        current.setdefault(code, []).append(value)
    check(stream.read() == '0\nEOF\n', 'DXF 图元区未正常结束')

    def near(a, b):
        return abs(float(a) - b) < .0001

    def at(entity, x, y, key=10):
        return near(entity[key][0], x) and near(entity[key + 10][0], -y)

    def outline(entity, points):
        return (entity[0][0] == 'LWPOLYLINE' and entity[70][0] == '1' and
                len(points) == len(entity[10]) == len(entity[20]) and
                all(near(a, x) and near(b, -y) for a, b, (x, y) in zip(entity[10], entity[20], points)))

    check(any(e[0][0] == 'LINE' and near(float(e[11][0]) - float(e[10][0]), 1000)
              and near(e[21][0], float(e[20][0])) for e in layers.get('N-NOTE', [])), 'DXF 缺少 1000 mm 校核段')
    rooms = [] if plan['design'].get('dirty') else plan['geometry']['rooms']
    borders = layers.get('A-ROOM', [])
    check(len(rooms) == len(borders) and all(outline(e, r['poly']) for e, r in zip(borders, rooms)),
          'DXF 与方案房间边界不符')
    check(len(item_shapes) == len(plan['furniture']), 'DXF 物件数量不符')
    for e, item in zip(item_shapes, plan['furniture']):
        angle = radians(item['rot'])
        c, s = cos(angle), sin(angle)
        w, d = item['w'] / 2, item['d'] / 2
        points = [(item['cx'] + x*c - y*s, item['cy'] + x*s + y*c)
                  for x, y in ((-w, -d), (w, -d), (w, d), (-w, d))]
        check(outline(e, points), 'DXF 物件位置、尺寸或朝向不符')

    points = plan['design']['points']
    ids = {p['id']: p for p in points}
    marks, codes = layers.get('E-POINT', []), layers.get('E-ID', [])
    check(len(points) == len(marks) == len(codes), 'DXF 点位数量不符')
    expected = []
    for p, mark, label in zip(points, marks, codes):
        x, y = p['x'], p['y']
        check(mark[0][0] == 'CIRCLE' and label[0][0] == 'TEXT' and p['code'] == label[1][0] and
              at(mark, x, y) and at(label, x, y, 11), 'DXF 点号或坐标与方案不符')
        lamp = ids.get(p.get('controls'))
        if p['kind'] == 'switch' and lamp and lamp['kind'] == 'light':
            dx, dy = lamp['x'] - x, lamp['y'] - y
            length = hypot(dx, dy)
            if length < .00001:
                continue
            k = 125 / length if length > 250 else 0
            expected.append((x + dx*k, y + dy*k, lamp['x'] - dx*k, lamp['y'] - dy*k))
    lines = layers.get('E-CONTROL', [])
    check(len(lines) == len(expected) and all(e[0][0] == 'LINE' and at(e, x, y) and at(e, u, v, 11)
          for e, (x, y, u, v) in zip(lines, expected)), 'DXF 开关控制关系不符')



def verify(file):
    with zipfile.ZipFile(file) as archive:
        members = archive.infolist()
        check(len(members) <= 14 and sum(m.file_size for m in members) <= LIMIT, '超出标准交付包大小或条目限制')
        check(archive.testzip() is None, 'ZIP 文件校验失败')
        raw = archive.read('plan.json').decode('utf-8')
        plan = json.loads(raw)
        design = plan['design']
        private = {'underlay', 'imageDataUrl', 'refDataUrl', 'thumbnailDataUrl', 'chat', 'draft'}
        check(not private.intersection(plan) and not {'lastGoal', 'pending'}.intersection(design)
              and 'data:image/' not in raw, '交付副本含底图、预览草稿或未采纳的对话字段')
        defects = design.get('defects', [])
        sheets = dict(SHEETS)
        if defects:
            sheets['整改跟进'] = 11
        pictures = DRAWINGS if plan['geometry']['walls'] else []
        expected = {'plan.json', '设计交底书.html'}
        expected.update(f'清单/{name}.csv' for name in sheets)
        expected.update(f'图纸/{name}.png' for name in pictures)
        with_cad = CAD in archive.namelist()
        if with_cad:
            g = plan['geometry']
            check(pictures and (g.get('source') == 'template' or g.get('calib') or design.get('knownScale')),
                  '未标定的方案不应附带 DXF')
            expected.add(CAD)
            check_cad(archive.read(CAD), plan)
        check(len(members) == len(expected) and set(archive.namelist()) == expected, '条目缺失、重复或包含额外文件')
        report = archive.read('设计交底书.html').decode('utf-8')
        check(('<b>随附 CAD 会审底图</b>' in report) == with_cad, '交底书与附带的 DXF 不符')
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
        check_overrides(plan, tables['费用明细'], items)
        cad_note = '含 DXF，' if with_cad else ''
        return (f'{len(members)} 份文件，{len(images)} 张图，{cad_note}{len(items)} 件物件，'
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
        except (OSError, ValueError, ArithmeticError, IndexError, KeyError, AttributeError, TypeError, csv.Error,
                RuntimeError, zipfile.BadZipFile, struct.error, zlib.error) as e:
            print(f'失败　{file.name}　{e}', file=sys.stderr)
            failed = True
    return int(failed)


if __name__ == '__main__':
    sys.exit(main())

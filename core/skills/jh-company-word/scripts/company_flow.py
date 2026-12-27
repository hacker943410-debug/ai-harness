"""Create editable DrawingML procedure diagrams for the company Word builder."""
from collections import defaultdict
from dataclasses import dataclass, field
from hashlib import sha256
from heapq import heappop, heappush
from itertools import count
from math import ceil
import json
import re
from typing import NamedTuple
import unicodedata
from xml.etree import ElementTree as ET


NAMESPACES = {
    'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'wp': 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'wpc': 'http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas',
    'wps': 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape',
}
EMU = 12700
INK, SECONDARY, LINE, RULE = '171A1D', '41464C', '353A40', '6A7077'
TYPES = {'start', 'step', 'decision', 'end'}
CARD_ROUNDING = 13000
FLOW_CONTRACT_VERSION = 5
LINK_THICKNESS = .9
LINK_DASHES = {'return': 'dashDot', 'exception': 'dash'}


class TextLine(NamedTuple):
    value: str
    size: int
    bold: bool = False
    color: str = INK
    before: int = 0


class Panel(NamedTuple):
    ids: list
    boxes: dict
    lanes: list
    paths: list
    captions: list
    references: list
    height: int


@dataclass
class DrawingPlan:
    tag: str
    attributes: dict = field(default_factory=dict)
    text: str = ''
    children: list = field(default_factory=list)

    def render(self):
        node = ET.Element(self.tag, self.attributes)
        if self.text:
            node.text = self.text
        node.extend(child.render() for child in self.children)
        return node

    def to_xml(self):
        return ET.tostring(self.render(), encoding='utf-8')

    def canonical(self):
        attrs = {qualified(key) if ':' in key else key: value for key, value in self.attributes.items()
                 if not key.startswith('xmlns:')}
        return qualified(self.tag), attrs, normalized_text(self.text), [child.canonical() for child in self.children], ''


def add(parent, tag, attributes=None, value=None):
    node = DrawingPlan(tag, {key: str(val) for key, val in (attributes or {}).items()},
                       value if value is not None else '')
    parent.children.append(node)
    return node


def width(value, size):
    return sum(1 if unicodedata.east_asian_width(c) in 'WF' else 0.62 for c in value) * size


def wrap(value, measure, size):
    lines = []
    for paragraph in value.splitlines():
        line = ''
        for word in paragraph.split():
            candidate = (line + ' ' + word).strip()
            if line and width(candidate, size) > measure:
                lines.append(line)
                line = ''
            if line:
                line += ' '
            for char in word:
                if width(line + char, size) > measure:
                    lines.append(line)
                    line = ''
                line += char
        if line:
            lines.append(line)
    return lines


def validate(flow):
    if (not isinstance(flow, dict) or not {'nodes', 'edges'} <= set(flow)
            or set(flow) - {'nodes', 'edges', 'role_order'}):
        raise ValueError('FLOW_OBJECT_REQUIRES_NODES_AND_EDGES')
    nodes, edges = flow['nodes'], flow['edges']
    if not isinstance(nodes, list) or not 1 <= len(nodes) <= 240 or not isinstance(edges, list) or len(edges) > 480:
        raise ValueError('FLOW_SIZE_INVALID')

    def label(value, limit):
        return (isinstance(value, str) and len(value) <= limit
                and all(0x20 <= ord(c) <= 0xD7FF or 0xE000 <= ord(c) <= 0xFFFD
                        or 0x10000 <= ord(c) <= 0x10FFFF or c == '\n' for c in value))

    known = set()
    for node in nodes:
        if not isinstance(node, dict) or set(node) - {'id', 'label', 'kind', 'owner', 'roles'}:
            raise ValueError('FLOW_NODE_INVALID')
        identity = node.get('id')
        if (not isinstance(identity, str) or not re.fullmatch(r'[\w.-]{1,40}', identity)
                or identity in known or node.get('kind', 'step') not in tuple(TYPES)
                or not label(node.get('label'), 180) or not node['label'].strip()
                or not label(node.get('owner', ''), 80)):
            raise ValueError('FLOW_NODE_INVALID')
        known.add(identity)
        if 'roles' in node:
            assigned_roles = node['roles']
            if not isinstance(assigned_roles, list) or len(assigned_roles) > 12:
                raise ValueError('FLOW_ROLES_INVALID')
            for role in assigned_roles:
                if isinstance(role, str) and label(role, 80) and role.strip():
                    continue
                if (not isinstance(role, dict) or set(role) - {'name', 'responsibility'}
                        or not label(role.get('name'), 80) or not role['name'].strip()
                        or not label(role.get('responsibility', ''), 24)):
                    raise ValueError('FLOW_ROLE_INVALID')
    if 'role_order' in flow:
        order = flow['role_order']
        if (not isinstance(order, list) or any(not label(name, 80) or not name.strip() for name in order)
                or len({name.strip() for name in order}) != len(order)
                or any(name.strip() not in {n for node in nodes for n, _ in roles(node)} for name in order)):
            raise ValueError('FLOW_ROLE_ORDER_INVALID')
    for edge in edges:
        if not isinstance(edge, dict) or set(edge) - {'from', 'to', 'label', 'kind'}:
            raise ValueError('FLOW_EDGE_INVALID')
        if (not all(isinstance(edge.get(key), str) and edge[key] in known for key in ('from', 'to'))
                or not label(edge.get('label', ''), 40) or '\n' in edge.get('label', '')
                or edge.get('kind', 'normal') not in ('normal', 'return', 'exception')):
            raise ValueError('FLOW_EDGE_INVALID')


def roles(node):
    """Keep the source assignment and any explicit designation."""
    result = []
    for role in node.get('roles', [node.get('owner', '')]):
        name = role.strip() if isinstance(role, str) else role['name'].strip()
        if name:
            result.append((name, role.get('responsibility', '').strip() if isinstance(role, dict) else ''))
    return result


def primary_role(assigned):
    if not assigned:
        return ''
    lead = next((name for name, job in assigned if job.casefold() in ('주관', 'lead')), None)
    return lead or assigned[0][0]


def step_lines(node, assigned, lane, number, card_width):
    title = f'{number}  {node["label"]}'
    result = [TextLine(line, 11, True) for line in wrap(title, card_width-26, 11)]
    for name, job in assigned:
        if name == lane and not job:
            continue
        caption = job if name == lane else f'{job or "공동"} · {name}'
        result.extend(TextLine(line, 9, color=SECONDARY) for line in wrap(caption, card_width-24, 9))
    return result


def positions(ids, columns, ranking, primary):
    """Read down a time column and then continue at the top of the next column."""
    cells = {}
    column, last = 0, -1
    for identity in ids:
        row = ranking[primary[identity]]
        if row <= last:
            column += 1
        if column == columns:
            break
        cells[identity] = column
        last = row
    return cells


def crossing(a, b):
    """A shared run or transverse crossing needs a numbered reference instead."""
    for (x, y), (X, Y) in zip(a, a[1:]):
        for (u, v), (U, V) in zip(b, b[1:]):
            if x == X and u == U:
                if x == u and min(max(y, Y), max(v, V)) > max(min(y, Y), min(v, V)):
                    return True
            elif y == Y and v == V:
                if y == v and min(max(x, X), max(u, U)) > max(min(x, X), min(u, U)):
                    return True
            else:
                if y == Y:
                    vx, top, bottom, hy, left, right = u, min(v, V), max(v, V), y, min(x, X), max(x, X)
                else:
                    vx, top, bottom, hy, left, right = x, min(y, Y), max(y, Y), v, min(u, U), max(u, U)
                if (left <= vx <= right and top <= hy <= bottom
                        and not (vx in (left, right) and hy in (top, bottom))):
                    return True
    return False


def reference_lines(edge, edge_number, numbers, mode, where, width_pt):
    marker = f'E{edge_number:02}  {numbers[edge["from"]]} → {numbers[edge["to"]]}'
    prefix = {'in': '받음', 'out': '보냄', 'local': '이 구간'}[mode]
    caption = f'{marker}  {prefix} {where}'.strip()
    detail = edge.get('label', '').strip()
    if not detail:
        detail = {'exception': '분기', 'return': '되돌림'}.get(edge.get('kind'), '')
    if detail:
        caption += f'  ·  {detail}'
    return [TextLine(line, 9) for line in wrap(caption, width_pt-10, 9)]


def place_panel(cells, nodes, assigned, primary, order, numbers, edges, page_width, left):
    ids = list(cells)
    active_roles = {name for identity in ids for name, _ in assigned[identity]} | {primary[i] for i in ids}
    visible_roles = order if len(order) <= 4 else [name for name in order if name in active_roles]
    columns = max(cells.values())+1
    gap, margin = 29, 9
    card_width = (page_width-left-margin-gap*(columns-1))//columns
    y, lanes, boxes = 31, [], {}
    for role in visible_roles:
        names = [identity for identity in ids if primary[identity] == role]
        labels = [TextLine(line, 10, True) for line in wrap(role, left-29, 10)]
        prepared = {i:step_lines(nodes[i], assigned[i], role, numbers[i], card_width) for i in names}
        card_heights = {i:max(34, 14*len(lines)+10) for i, lines in prepared.items()}
        lane_height = max([36, 14*len(labels)+14]+[h+20 for h in card_heights.values()])
        for i, lines in prepared.items():
            height = card_heights[i]
            boxes[i] = (left+(card_width+gap)*cells[i], y+(lane_height-height)//2, card_width, height, lines)
        lanes.append((role, y, lane_height, labels))
        y += lane_height

    references, local = [], []
    for index, edge in enumerate(edges, 1):
        start, end = edge['from'] in boxes, edge['to'] in boxes
        if start and end:
            local.append((index, edge))
        elif start or end:
            references.append((index, 'out' if start else 'in'))
    panel_bottom = y
    choices = list(route(boxes, [edge for _, edge in local], page_width, y,
                         decisions={i for i in ids if nodes[i].get('kind') == 'decision'},
                         left_limit=left-7, top_limit=26))
    accepted = []
    for (index, edge), (_, path) in zip(local, choices):
        if not path or any(crossing(path, prior) for _, _, prior in accepted):
            references.append((index, 'local'))
        else:
            accepted.append((index, edge, path))
    # A labelled edge must have room for its text as well as an unobstructed path.
    # Convert crowded connections to exact numbered references and then place the remaining labels.
    while True:
        captions = list(label_boxes([(edge, path) for _, edge, path in accepted], boxes,
                                    page_width, y, left_limit=left-7))
        misplaced = {index for index, box, _ in captions if box is None}
        if not misplaced:
            break
        references.extend((entry[0], 'local') for j, entry in enumerate(accepted, 1) if j in misplaced)
        accepted = [entry for j, entry in enumerate(accepted, 1) if j not in misplaced]
    if references:
        y += 20
        for index, mode in references:
            # Reserve enough space for the longest page/segment locator in the supported graph.
            stub = '' if mode == 'local' else '도식 240쪽 / 구간 240'
            y += 14*len(reference_lines(edges[index-1], index, numbers, mode, stub, page_width-28))+3
    return Panel(ids, boxes, lanes, accepted, captions, sorted(references), max(y, panel_bottom))


def paginate(flow, page_width, page_height):
    if page_width < 300:
        raise ValueError('FLOW_PAGE_TOO_NARROW')
    page_width = min(470, page_width)
    nodes = {node['id']:node for node in flow['nodes']}
    ids = list(nodes)
    assigned = {i:roles(n) for i, n in nodes.items()}
    primary = {i:primary_role(values) for i, values in assigned.items()}
    order = list(dict.fromkeys([r.strip() for r in flow.get('role_order', [])]
                               + [name for values in assigned.values() for name, _ in values]))
    if '' in primary.values():
        order.append('')
    rank = {name:i for i,name in enumerate(order)}
    numbers = {i:f'{n:02}' for n,i in enumerate(ids, 1)}
    left = min(110, max(83, page_width//5+9))
    widest = min(3, (page_width-left+20)//115)
    panels = []
    start = 0
    limit = page_height-32
    while start < len(ids):
        best = None
        considered = set()
        for columns in range(widest, 0, -1):
            cells = positions(ids[start:], columns, rank, primary)
            while cells:
                fingerprint = tuple(cells)
                if fingerprint in considered or best and len(cells) <= len(best.ids):
                    break
                considered.add(fingerprint)
                panel = place_panel(cells, nodes, assigned, primary, order, numbers, flow['edges'], page_width, left)
                if panel.height <= limit:
                    best = panel
                    break
                cells.popitem()
        if best is None:
            raise ValueError('FLOW_STEP_EXCEEDS_PRINTABLE_HEIGHT')
        panels.append(best)
        start += len(best.ids)

    pages, offset = [], 0
    for index, panel in enumerate(panels, 1):
        if not pages or offset+panel.height > limit:
            pages.append([])
            offset = 0
        pages[-1].append((index, offset, panel))
        offset += panel.height+13
    locations = {identity:(number, index) for number, page in enumerate(pages, 1)
                 for index, _, panel in page for identity in panel.ids}
    return page_width, left, numbers, pages, locations


def card_ports(box):
    x, y, w, h = box[:4]
    # Keep the secondary side port on the straight edge of the roundRect.
    corner = ceil(min(w, h)*CARD_ROUNDING/100000)
    secondary_y = y+h//2-min(16, h//2-corner-1)
    return [(x+w//2, y+h, x+w//2, y+h+7), (x+w, y+h//2, x+w+7, y+h//2),
            (x, y+h//2, x-7, y+h//2), (x+w//2, y, x+w//2, y-7),
            (x+w, secondary_y, x+w+7, secondary_y)]

def route(boxes, edges, diagram_width, diagram_height, *, decisions=(), left_limit=4, top_limit=4):
    x_grid, y_grid = {left_limit, diagram_width-5, diagram_width-10}, {top_limit, diagram_height-4}
    for box in boxes.values():
        for _, _, x, y in card_ports(box):
            x_grid.add(x)
            y_grid.add(y)
        left, top, width_pt, height_pt, _ = box
        x_grid.update(x for x in (left-17, left+width_pt+17) if left_limit <= x <= diagram_width-3)
        y_grid.update(y for y in (top-14, top+height_pt+14) if top_limit <= y <= diagram_height-4)
    xs, ys = sorted(x_grid), sorted(y_grid)
    obstacles = [(x-4, y-4, x+w+4, y+h+4) for x, y, w, h, _ in boxes.values()]

    def open_segment(start, end):
        x, y = start
        X, Y = end
        return not any(max(x, X) > left and min(x, X) < right and max(y, Y) > top and min(y, Y) < bottom
                       for left, top, right, bottom in obstacles)

    graph = defaultdict(list)
    for x_axis, y_axis, vertical in ((xs, ys, False), (ys, xs, True)):
        for fixed in y_axis:
            for low, high in zip(x_axis, x_axis[1:]):
                a, b = ((fixed, low), (fixed, high)) if vertical else ((low, fixed), (high, fixed))
                if open_segment(a, b):
                    graph[a].append((b, high-low, vertical))
                    graph[b].append((a, high-low, vertical))

    used = defaultdict(int)
    prior_paths = []

    def clearance(a, b):
        return 500*sum(crossing([a, b], previous) for previous in prior_paths)

    for edge in edges:
        start, end = edge['from'], edge['to']
        sources, targets = card_ports(boxes[start]), card_ports(boxes[end])
        same_row = abs(sources[1][1]-targets[1][1]) < 2
        upward = targets[0][1] <= sources[3][1]
        source_preference = (1 if sources[1][0] < targets[2][0] else 2) if same_row else (1 if upward else 0)
        target_preference = (2 if source_preference == 1 else 1) if same_row else (1 if upward else 3)
        from_right = sources[2][0] > targets[1][0]
        to_right = targets[2][0] > sources[1][0]
        if to_right:
            source_preference, target_preference = 1, 2
        elif from_right:
            source_preference, target_preference = 2, 1
        returning = edge.get('kind') == 'return' and (upward or same_row and from_right) and start != end
        if returning:
            source_preference = 3 if from_right else 1
            target_preference = 4 if same_row or end in decisions and from_right else 1
        elif edge.get('kind') == 'exception' and start in decisions and to_right:
            source_preference = 4
        side_change = from_right or to_right
        port_cost = 54 if returning or side_change else 38
        source_order = [source_preference] + [i for i in range(4) if i != source_preference]
        target_order = [target_preference] + [i for i in range(4) if i != target_preference]
        ticket = count()
        queue = []
        best = {}
        winner = None
        destinations = {(targets[i][2], targets[i][3]): (rank, i) for rank, i in enumerate(target_order)}
        for rank, i in enumerate(source_order):
            x, y, px, py = sources[i]
            cost = rank*port_cost+clearance((x, y), (px, py))
            key = ((px, py), i, i in (0, 3))
            best[key] = cost
            heappush(queue, (cost, next(ticket), key, [(x, y), (px, py)]))
        while queue:
            cost, _, key, points = heappop(queue)
            if winner is not None and cost > winner[0]:
                break
            here, origin, vertical = key
            if cost != best[key]:
                continue
            if here in destinations:
                rank, target = destinations[here]
                if start != end or origin != target:
                    final = cost+rank*port_cost+clearance(here, targets[target][:2])
                    final += 12 if vertical != (target in (0, 3)) else 0
                    if winner is None or final < winner[0]:
                        winner = final, points + [targets[target][:2]]
            for nxt, length, direction in graph[here]:
                segment = tuple(sorted((here, nxt)))
                cost_next = cost+length+(14 if direction != vertical else 0)+used[segment]*60+clearance(here, nxt)
                next_key = (nxt, origin, direction)
                if cost_next < best.get(next_key, float('inf')):
                    best[next_key] = cost_next
                    heappush(queue, (cost_next, next(ticket), next_key, points + [nxt]))
        if winner is None:
            yield edge, None
            continue
        points = winner[1]
        for a, b in zip(points, points[1:]):
            used[tuple(sorted((a, b)))] += 1
        compact = [points[0]]
        for a, b, c in zip(points, points[1:], points[2:]):
            if (a[0] != b[0] or b[0] != c[0]) and (a[1] != b[1] or b[1] != c[1]):
                compact.append(b)
        compact.append(points[-1])
        if not any(crossing(compact, previous) for previous in prior_paths):
            prior_paths.append(compact)
        yield edge, compact


def label_boxes(paths, boxes, diagram_width, diagram_height, *, left_limit=2):
    def overlaps(a, b):
        x, y, w, h = a
        X, Y, W, H = b
        return x < X+W and X < x+w and y < Y+H and Y < y+h

    occupied = [(x-2, y-2, w+4, h+4) for x, y, w, h, _ in boxes.values()]
    strokes = [(min(x, X)-2, min(y, Y)-2, abs(X-x)+4, abs(Y-y)+4)
               for _, path in paths for (x, y), (X, Y) in zip(path, path[1:])]
    for index, (edge, path) in enumerate(paths, 1):
        label = edge.get('label', '').strip()
        if not label:
            continue
        full_width = min(124, int(width(label, 9))+9)
        candidates = []
        for (x, y), (X, Y) in zip(path, path[1:]):
            mid_x, mid_y = (x+X)//2, (y+Y)//2
            length = abs(X-x)+abs(Y-y)
            along_options = [0, -length//4, length//4]
            widths = [full_width]
            if y == Y and int(max(width(word, 9) for word in label.split()))+8 <= length < full_width:
                widths.append(length)
            for lw in widths:
                lines = [TextLine(line, 9, edge.get('kind') != 'return') for line in wrap(label, lw-7, 9)]
                lh = 15*len(lines)
                for gap in (3, 8, 15, 23, 33, 46):
                    for along in along_options:
                        if y == Y:
                            positions = ((mid_x-lw//2+along, y-lh-gap), (mid_x-lw//2+along, y+gap))
                        else:
                            positions = ((x+gap, mid_y-lh//2+along), (x-lw-gap, mid_y-lh//2+along))
                        for preference, (left, top) in enumerate(positions):
                            rect = (left, top, lw, lh)
                            if (left < left_limit or top < 29 or left+lw > diagram_width-2 or top+lh > diagram_height-2
                                    or any(overlaps(rect, used) for used in occupied)
                                    or any(overlaps(rect, stroke) for stroke in strokes)):
                                continue
                            score = gap*2+abs(along)+preference-min(length, 60)/4+4*len(lines)
                            candidates.append((score, rect, lines))
        if not candidates:
            yield index, None, []
            continue
        _, box, lines = min(candidates)
        occupied.append(box)
        yield index, box, lines

def shape(group, canvas_id, name, box, geometry, lines=(), *, stroke=LINE, fill='FFFFFF',
          dash=None, points=None, thickness=0.75, arrow=True, alignment='center', inset=0, line_spacing=15):
    x, y, w, h = box
    node = add(group, 'wps:wsp')
    add(node, 'wps:cNvPr', {'id': canvas_id*1000+len(group.children), 'name': name})
    add(node, 'wps:cNvSpPr', {'txBox': 1} if geometry == 'textbox' else {})
    props = add(node, 'wps:spPr')
    transform = add(props, 'a:xfrm')
    add(transform, 'a:off', {'x': x * EMU, 'y': y * EMU})
    add(transform, 'a:ext', {'cx': w * EMU, 'cy': h * EMU})
    if points is None:
        preset = add(props, 'a:prstGeom', {'prst': 'rect' if geometry == 'textbox' else geometry})
        guides = add(preset, 'a:avLst')
        if geometry == 'roundRect':
            add(guides, 'a:gd', {'name': 'adj', 'fmla': f'val {CARD_ROUNDING}'})
    else:
        custom = add(props, 'a:custGeom')
        add(custom, 'a:avLst')
        add(custom, 'a:gdLst')
        add(custom, 'a:ahLst')
        add(custom, 'a:cxnLst')
        add(custom, 'a:rect', {'l': 'l', 't': 't', 'r': 'r', 'b': 'b'})
        path = add(add(custom, 'a:pathLst'), 'a:path', {'w': w * EMU, 'h': h * EMU, 'fill': 'none'})
        for i, (px, py) in enumerate(points):
            add(add(path, 'a:moveTo' if i == 0 else 'a:lnTo'), 'a:pt',
                {'x': (px-x)*EMU, 'y': (py-y)*EMU})
    if fill:
        add(add(props, 'a:solidFill'), 'a:srgbClr', {'val': fill})
    else:
        add(props, 'a:noFill')
    line = add(props, 'a:ln', {'w': round(EMU*thickness), 'cap': 'flat'})
    if stroke:
        add(add(line, 'a:solidFill'), 'a:srgbClr', {'val': stroke})
    else:
        add(line, 'a:noFill')
    if dash:
        add(line, 'a:prstDash', {'val': dash})
    if points is not None and arrow:
        add(line, 'a:tailEnd', {'type': 'triangle', 'w': 'med', 'len': 'med'})
    if lines:
        content = add(add(node, 'wps:txbx'), 'w:txbxContent')
        for value, size, bold, color, before in lines:
            p = add(content, 'w:p')
            ppr = add(p, 'w:pPr')
            add(ppr, 'w:snapToGrid', {'w:val': 0})
            add(ppr, 'w:spacing', {'w:before': 20*before, 'w:after': 0,
                                  'w:line': 20*line_spacing, 'w:lineRule': 'exact'})
            add(ppr, 'w:jc', {'w:val': alignment})
            # A hidden paragraph mark can merge distinct card lines in Word.
            add(add(ppr, 'w:rPr'), 'w:vanish', {'w:val': 0})
            r = add(p, 'w:r')
            rpr = add(r, 'w:rPr')
            add(rpr, 'w:rFonts', {'w:ascii': 'Malgun Gothic', 'w:hAnsi': 'Malgun Gothic',
                                  'w:eastAsia': 'Malgun Gothic', 'w:cs': 'Malgun Gothic'})
            if bold:
                add(rpr, 'w:b')
            add(rpr, 'w:vanish', {'w:val': 0})
            add(rpr, 'w:color', {'w:val': color})
            add(rpr, 'w:sz', {'w:val': size*2})
            add(r, 'w:t', value=value)
    body = add(node, 'wps:bodyPr', {'lIns': inset*EMU, 'tIns': 0, 'rIns': inset*EMU, 'bIns': 0,
                                     'anchor': 'ctr', 'wrap': 'square', 'vert': 'horz',
                                     'horzOverflow': 'overflow', 'vertOverflow': 'overflow',
                                     'anchorCtr': 0, 'compatLnSpc': 1})
    add(add(body, 'a:prstTxWarp', {'prst': 'textNoShape'}), 'a:avLst')
    add(body, 'a:noAutofit')


def drawing_plan(flow, layout, first_identity, *, keep_with_table=False):
    width_pt, left, numbers, pages, locations = layout
    nodes = {node['id']:node for node in flow['nodes']}
    for number, page in enumerate(pages, 1):
        identity = first_identity+number-1
        header = 23 if len(pages) > 1 else 0
        height = header+page[-1][1]+page[-1][2].height+4
        p = DrawingPlan('w:p', {'xmlns:'+key: val for key, val in NAMESPACES.items()})
        props = add(p, 'w:pPr')
        if keep_with_table and number == len(pages):
            add(props, 'w:keepNext')
        if number > 1:
            add(props, 'w:pageBreakBefore')
        add(props, 'w:snapToGrid', {'w:val': 0})
        add(props, 'w:spacing', {'w:before': 60, 'w:after': 100})
        add(props, 'w:jc', {'w:val': 'center'})
        add(add(props, 'w:rPr'), 'w:vanish', {'w:val': 0})
        run = add(p, 'w:r')
        # The copied template can default all new Word runs to hidden.
        add(add(run, 'w:rPr'), 'w:vanish', {'w:val': 0})
        drawing = add(run, 'w:drawing')
        inline = add(drawing, 'wp:inline', {'distT': 0, 'distB': 0, 'distL': 0, 'distR': 0})
        add(inline, 'wp:extent', {'cx': width_pt*EMU, 'cy': height*EMU})
        add(inline, 'wp:docPr', {'id': identity, 'name': 'Procedure flow' if number == 1 else 'Procedure flow continuation',
                                 'descr': f'도식 {number}/{len(pages)}쪽'})
        carrier = add(add(inline, 'a:graphic'), 'a:graphicData', {'uri': NAMESPACES['wpc']})
        group = add(carrier, 'wpc:wpc')
        add(add(add(group, 'wpc:bg'), 'a:solidFill'), 'a:srgbClr', {'val': 'FFFFFF'})
        add(group, 'wpc:whole')
        if header:
            caption = diagram_page_title(number, len(pages))
            shape(group, identity, 'Flow page number', (9, 1, width_pt-18, 18), 'textbox',
                  [TextLine(caption, 11, True)], stroke=None, fill=None, alignment='left')
        for panel_index, top, panel in page:
            render_panel(group, identity, panel, top+header, width_pt, left, panel_index,
                         numbers, nodes, flow['edges'], locations)
        yield p


def drawings(flow, page_width, page_height, first_identity):
    layout = paginate(flow, page_width, page_height)
    for page in drawing_plan(flow, layout, first_identity):
        yield page.to_xml()


def reference_caption(edge, i, numbers, mode, locations, width_pt):
    other = edge['from'] if mode == 'in' else edge['to']
    page, linked_panel = locations[other]
    where = '' if mode == 'local' else f'도식 {page}쪽 / 구간 {linked_panel}'
    return reference_lines(edge, i, numbers, mode, where, width_pt-28)


def diagram_page_title(page, total):
    return f'절차 흐름 · 도식 {page}/{total}쪽'


def segment_title(index, ids, numbers):
    first, last = numbers[ids[0]], numbers[ids[-1]]
    step_range = first if first == last else first+'–'+last
    return f'구간 {index:02}  ·  {step_range} 단계'


def render_panel(group, identity, panel, top, width_pt, left, index, numbers, nodes, edges, locations):
    def label(name, x, y, w, h, lines):
        shape(group, identity, name, (x, top+y, w, h), 'textbox', lines,
              stroke=None, fill=None, alignment='left')
    def rule(name, x, y, end, weight, color=RULE):
        shape(group, identity, name, (x, top+y, end-x, 1), 'path', stroke=color, fill=None,
              points=[(x, top+y), (end, top+y)], thickness=weight, arrow=False)

    label('Lane header', 9, 3, left-18, 18, [TextLine('수행 역할', 10, True)])
    label(f'Segment {index}', left, 3, width_pt-left-103, 18,
          [TextLine(segment_title(index, panel.ids, numbers), 10, True)])
    shape(group, identity, 'Time direction', (width_pt-108, top+3, 99, 18), 'textbox',
          [TextLine('번호순  ↓ →', 9, color=SECONDARY)], stroke=None, fill=None, alignment='right')
    rule('Header rule', 9, 25, width_pt-9, .65)
    for role, y, h, lines in panel.lanes:
        if lines:
            label('Lane: '+role, 9, y, left-20, h, lines)
        rule('Lane boundary', 9, y+h, width_pt-9, .42, 'A4A8AD')
    end_y = panel.lanes[-1][1]+panel.lanes[-1][2]
    shape(group, identity, 'Lane divider', (left-13, top+26, 1, end_y-26), 'path',
          stroke='A4A8AD', fill=None, points=[(left-13, top+26), (left-13, top+end_y)],
          thickness=.5, arrow=False)

    for key in panel.ids:
        x, y, w, h, lines = panel.boxes[key]
        kind = nodes[key].get('kind', 'step')
        fill = 'F2F3F4' if kind in ('start','decision','end') else 'FFFFFF'
        shape(group, identity, f'Step {numbers[key]}: {key}', (x, top+y, w, h), 'roundRect', lines, fill=fill,
              alignment='left', inset=8, line_spacing=14, thickness=1 if kind=='decision' else .75)

    for i, edge, path in panel.paths:
        points = [(x, y+top) for x,y in path]
        x, y = min(x for x, _ in points), min(y for _, y in points)
        w, h = max(1, max(x for x,_ in points)-x), max(1, max(y for _,y in points)-y)
        shape(group, identity, f'Link E{i:02}', (x, y, w, h), 'path', fill=None,
              dash=LINK_DASHES.get(edge.get('kind')), points=points, thickness=LINK_THICKNESS)
    for order, (x, y, w, h), lines in panel.captions:
        shape(group, identity, f'Link label E{panel.paths[order-1][0]:02}',
              (x, top+y, w, h), 'textbox', lines, stroke=None, line_spacing=14)
    if panel.references:
        label('Continuation title', 9, end_y+2, width_pt-18, 15, [TextLine('이어지는 연결', 9, True)])
    y = end_y+18
    for i, mode in panel.references:
        lines = reference_caption(edges[i-1], i, numbers, mode, locations, width_pt)
        h = 14*len(lines)+3
        shape(group, identity, f'Reference {mode} E{i:02}', (13, top+y, width_pt-26, h),
              'textbox', lines, stroke=None, fill=None, alignment='left', line_spacing=14)
        y += h


def text_signature(lines):
    return sha256('\0'.join(lines).encode('utf-8')).hexdigest()


def expected_pages(flow, layout, plans):
    width_pt, left, numbers, pages, locations = layout
    names = {key: f'Step {number}: {key}' for key, number in numbers.items()}
    result = []
    for page, panels in enumerate(pages, 1):
        steps, links, labels, sequence = {}, {}, {}, []
        header = 23 if len(pages) > 1 else 0

        def caption(name, box, lines, spacing):
            sequence.append(name)
            labels[name] = {'box': box, 'text': text_signature(line.value for line in lines),
                            'size': lines[0].size, 'bold': lines[0].bold, 'spacing': spacing}

        if header:
            caption('Flow page number', [9, 1, width_pt-18, 18],
                    [TextLine(diagram_page_title(page, len(pages)), 11, True)], 15)
        for segment, offset, panel in panels:
            top = offset+header
            sequence.append('Lane header')
            caption(f'Segment {segment}', [left, top+3, width_pt-left-103, 18],
                    [TextLine(segment_title(segment, panel.ids, numbers), 10, True)], 15)
            sequence.extend(('Time direction', 'Header rule'))
            for role, _, _, lines in panel.lanes:
                if lines:
                    sequence.append('Lane: '+role)
                sequence.append('Lane boundary')
            sequence.append('Lane divider')
            for key in panel.ids:
                x, y, w, h, lines = panel.boxes[key]
                sequence.append(names[key])
                steps[names[key]] = {'box': [x, y+top, w, h],
                                     'text': text_signature(line.value for line in lines)}
            for i, edge, path in panel.paths:
                name = f'Link E{i:02}'
                sequence.append(name)
                links[name] = {'from': names[edge['from']], 'to': names[edge['to']],
                               'points': [[x, y+top] for x, y in path],
                               'dash': LINK_DASHES.get(edge.get('kind'))}
            sequence.extend(f'Link label E{panel.paths[order-1][0]:02}' for order, _, _ in panel.captions)
            if panel.references:
                sequence.append('Continuation title')
            y = panel.lanes[-1][1]+panel.lanes[-1][2]+18
            for i, mode in panel.references:
                lines = reference_caption(flow['edges'][i-1], i, numbers, mode, locations, width_pt)
                height = 14*len(lines)+3
                caption(f'Reference {mode} E{i:02}', [13, top+y, width_pt-26, height], lines, 14)
                y += height
        height = header+panels[-1][1]+panels[-1][2].height+4
        result.append({'label': f'도식 {page}/{len(pages)}쪽', 'extent': [width_pt, height],
                       'steps': steps, 'links': links, 'labels': labels, 'sequence': sequence,
                       'paragraph_structure': structure_digest(plans[page-1].canonical())})
    return result


def qualified(name):
    namespace, local = name.split(':', 1)
    return f'{{{NAMESPACES[namespace]}}}{local}'


def element_model(name, attributes=None, *children):
    return qualified(name), {key: str(value) for key, value in (attributes or {}).items()}, '', children


def displayed_tree(node):
    return node.tag, node.attrib, node.text or '', tuple(displayed_tree(child) for child in node)


def normalized_text(value):
    return (value or '').replace('\r\n', '\n').replace('\r', '\n')


def canonical_paragraph(node, *, root=False):
    text = normalized_text(node.text) if node.tag == qualified('w:t') or (node.text or '').strip() else ''
    tail = normalized_text(node.tail) if not root and (node.tail or '').strip() else ''
    return node.tag, node.attrib, text, [canonical_paragraph(child) for child in node], tail


def structure_digest(tree):
    return sha256(json.dumps(tree, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf-8')).hexdigest()


def matches_children(node, *names):
    return [child.tag for child in node] == [qualified(name) for name in names]


def required(node, name):
    result = node.find(name, NAMESPACES)
    if result is None:
        raise ValueError('FLOW_DRAWING_ELEMENT_MISSING')
    return result


def verify_frame(properties, box):
    x, y, w, h = (v*EMU for v in box)
    expected = element_model('a:xfrm', None, element_model('a:off', {'x': x, 'y': y}),
                             element_model('a:ext', {'cx': w, 'cy': h}))
    if displayed_tree(required(properties, 'a:xfrm')) != expected:
        raise ValueError('FLOW_TRANSFORM_MISMATCH')


def verify_link(node, link):
    props = required(node, 'wps:spPr')
    if props.attrib or not matches_children(props, 'a:xfrm', 'a:custGeom', 'a:noFill', 'a:ln'):
        raise ValueError('FLOW_LINK_APPEARANCE_MISMATCH')
    points = link['points']
    xs, ys = zip(*points)
    x, y = min(xs), min(ys)
    w, h = max(1, max(xs)-x), max(1, max(ys)-y)
    verify_frame(props, [x, y, w, h])
    segments = [element_model('a:moveTo' if i == 0 else 'a:lnTo', None,
                              element_model('a:pt', {'x': (px-x)*EMU, 'y': (py-y)*EMU}))
                for i, (px, py) in enumerate(points)]
    geom = element_model('a:custGeom', None, *(element_model('a:'+n) for n in ('avLst', 'gdLst', 'ahLst', 'cxnLst')),
                         element_model('a:rect', {'l': 'l', 't': 't', 'r': 'r', 'b': 'b'}),
                         element_model('a:pathLst', None,
                                       element_model('a:path', {'w': w*EMU, 'h': h*EMU, 'fill': 'none'}, *segments)))
    if displayed_tree(required(props, 'a:custGeom')) != geom:
        raise ValueError('FLOW_LINK_GEOMETRY_MISMATCH')
    brush = [element_model('a:solidFill', None, element_model('a:srgbClr', {'val': LINE}))]
    if link['dash']:
        brush.append(element_model('a:prstDash', {'val': link['dash']}))
    brush.append(element_model('a:tailEnd', {'type': 'triangle', 'w': 'med', 'len': 'med'}))
    if displayed_tree(required(props, 'a:ln')) != element_model('a:ln', {'w': round(LINK_THICKNESS*EMU), 'cap': 'flat'}, *brush):
        raise ValueError('FLOW_LINK_APPEARANCE_MISMATCH')


def verify_label(node, label, failure):
    props = required(node, 'wps:spPr')
    verify_frame(props, label['box'])
    # These captions use a plain rectangle and one explicitly visible run per paragraph.
    expected_box = element_model('a:prstGeom', {'prst': 'rect'}, element_model('a:avLst'))
    expected_outline = element_model('a:ln', {'w': round(.75*EMU), 'cap': 'flat'}, element_model('a:noFill'))
    if (not matches_children(node, 'wps:cNvPr', 'wps:cNvSpPr', 'wps:spPr', 'wps:txbx', 'wps:bodyPr')
            or props.attrib or not matches_children(props, 'a:xfrm', 'a:prstGeom', 'a:noFill', 'a:ln')
            or displayed_tree(required(props, 'a:prstGeom')) != expected_box
            or displayed_tree(required(props, 'a:ln')) != expected_outline):
        raise ValueError('FLOW_LABEL_APPEARANCE_MISMATCH')
    body = required(node, 'wps:bodyPr')
    body_style = element_model('wps:bodyPr',
                               {'lIns': '0', 'tIns': '0', 'rIns': '0', 'bIns': '0', 'anchor': 'ctr',
                                'wrap': 'square', 'vert': 'horz', 'horzOverflow': 'overflow',
                                'vertOverflow': 'overflow', 'anchorCtr': '0', 'compatLnSpc': '1'},
                               element_model('a:prstTxWarp', {'prst': 'textNoShape'}, element_model('a:avLst')),
                               element_model('a:noAutofit'))
    if displayed_tree(body) != body_style:
        raise ValueError('FLOW_LABEL_APPEARANCE_MISMATCH')
    font = {qualified('w:'+key): 'Malgun Gothic' for key in ('ascii', 'hAnsi', 'eastAsia', 'cs')}
    styles = [element_model('w:rFonts', font)]
    if label['bold']:
        styles.append(element_model('w:b'))
    styles.extend((element_model('w:vanish', {qualified('w:val'): 0}),
                   element_model('w:color', {qualified('w:val'): INK}),
                   element_model('w:sz', {qualified('w:val'): label['size']*2})))
    expected_style = element_model('w:rPr', None, *styles)
    paragraph_style = element_model('w:pPr', None,
                                    element_model('w:snapToGrid', {qualified('w:val'): 0}),
                                    element_model('w:spacing', {qualified('w:before'): 0, qualified('w:after'): 0,
                                                                qualified('w:line'): 20*label['spacing'],
                                                                qualified('w:lineRule'): 'exact'}),
                                    element_model('w:jc', {qualified('w:val'): 'left'}),
                                    element_model('w:rPr', None, element_model('w:vanish', {qualified('w:val'): 0})))
    lines = []
    for paragraph in required(node, 'wps:txbx/w:txbxContent'):
        run = required(paragraph, 'w:r')
        if (paragraph.tag != qualified('w:p') or paragraph.attrib
                or not matches_children(paragraph, 'w:pPr', 'w:r') or run.attrib
                or not matches_children(run, 'w:rPr', 'w:t')
                or displayed_tree(required(paragraph, 'w:pPr')) != paragraph_style
                or displayed_tree(required(run, 'w:rPr')) != expected_style):
            raise ValueError('FLOW_LABEL_APPEARANCE_MISMATCH')
        lines.append(required(run, 'w:t').text or '')
    if text_signature(lines) != label['text']:
        raise ValueError(failure)


def check_pages(document, expected):
    def signature(node):
        return text_signature(child.text or '' for child in node.findall('.//w:t', NAMESPACES))

    def touches(box, tip, adjacent):
        for x, y, ox, oy in card_ports(box):
            if tip == [x, y]:
                if ((ox != x and adjacent[1] == y and (adjacent[0]-x)*(ox-x) > 0)
                        or (oy != y and adjacent[0] == x and (adjacent[1]-y)*(oy-y) > 0)):
                    return True
        return False

    body = required(ET.fromstring(document), 'w:body')
    inlines = []
    for paragraph in body.findall('w:p', NAMESPACES):
        for inline in paragraph.findall('.//wp:inline', NAMESPACES):
            props = inline.find('wp:docPr', NAMESPACES)
            if props is not None and props.get('name') in ('Procedure flow', 'Procedure flow continuation'):
                inlines.append((paragraph, inline))
    if len(inlines) != len(expected):
        raise ValueError('FLOW_PAGE_COUNT_MISMATCH')
    for (paragraph, inline), page in zip(inlines, expected):
        description = required(inline, 'wp:docPr')
        extent = required(inline, 'wp:extent')
        data = required(inline, 'a:graphic/a:graphicData')
        if (not matches_children(inline, 'wp:extent', 'wp:docPr', 'a:graphic')
                or description.attrib.keys() != {'id', 'name', 'descr'} or description.get('descr') != page['label']
                or extent.attrib != dict(zip(('cx', 'cy'), (str(v*EMU) for v in page['extent'])))
                or not matches_children(data, 'wpc:wpc') or data.attrib != {'uri': NAMESPACES['wpc']}):
            raise ValueError('FLOW_PAGE_IDENTITY_MISMATCH')
        canvas = required(data, 'wpc:wpc')
        background = element_model('wpc:bg', None,
                                   element_model('a:solidFill', None, element_model('a:srgbClr', {'val': 'FFFFFF'})))
        if (canvas.attrib or not matches_children(canvas, 'wpc:bg', 'wpc:whole', *(['wps:wsp']*len(page['sequence'])))
                or displayed_tree(required(canvas, 'wpc:bg')) != background
                or displayed_tree(required(canvas, 'wpc:whole')) != element_model('wpc:whole')):
            raise ValueError('FLOW_SHAPE_IDENTITY_MISMATCH')
        actual = {}
        for order, (node, name) in enumerate(zip(list(canvas)[2:], page['sequence'])):
            marker = required(node, 'wps:cNvPr')
            if node.attrib or marker.attrib.keys() != {'id', 'name'} or marker.get('name') != name or len(marker):
                raise ValueError('FLOW_SHAPE_IDENTITY_MISMATCH')
            actual[name] = (order, node)
        steps = page['steps']
        for name, step in steps.items():
            _, node = actual[name]
            props = required(node, 'wps:spPr')
            verify_frame(props, step['box'])
            geom = required(props, 'a:prstGeom')
            rounding = required(geom, 'a:avLst/a:gd')
            if (signature(node) != step['text'] or geom.get('prst') != 'roundRect'
                    or rounding.get('fmla') != f'val {CARD_ROUNDING}'):
                raise ValueError('FLOW_STEP_MISMATCH')
        for name, link in page['links'].items():
            order, node = actual[name]
            if not matches_children(node, 'wps:cNvPr', 'wps:cNvSpPr', 'wps:spPr', 'wps:bodyPr'):
                raise ValueError('FLOW_LINK_APPEARANCE_MISMATCH')
            verify_link(node, link)
            start, end = link['from'], link['to']
            path_pt = link['points']
            if (order <= max(actual[start][0], actual[end][0])
                    or not touches(steps[start]['box'], path_pt[0], path_pt[1])
                    or not touches(steps[end]['box'], path_pt[-1], path_pt[-2])):
                raise ValueError('FLOW_LINK_ENDPOINT_MISMATCH')
        for name, caption in page['labels'].items():
            failure = 'FLOW_REFERENCE_MISMATCH' if name.startswith('Reference ') else 'FLOW_DISPLAY_LABEL_MISMATCH'
            verify_label(actual[name][1], caption, failure)
        if structure_digest(canonical_paragraph(paragraph, root=True)) != page['paragraph_structure']:
            raise ValueError('FLOW_PARAGRAPH_APPEARANCE_MISMATCH')

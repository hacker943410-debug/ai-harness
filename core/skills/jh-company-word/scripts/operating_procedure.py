"""Structured Korean operating procedures. Images and navigation are internal to the DOCX."""
import hashlib
from pathlib import Path, PureWindowsPath
import re
import struct
from xml.dom import minidom
from xml.sax.saxutils import quoteattr
import zlib

TYPE = 'operating_procedure'
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types'
WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture'
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
RELS_PATH = 'word/_rels/document.xml.rels'
TYPES_PATH = '[Content_Types].xml'
MEDIA_PATTERN = r'word/media/jh-sop-([0-9a-f]{64})\.png'
HEADINGS = {
    'control': '문서 관리', 'overview': '1. 업무 개요', 'flow': '2. 역할별 업무 흐름',
    'triggers': '3. 시작 조건', 'access': '4. 권한 및 작업 전 주의사항', 'steps': '5. 단계별 작업 절차',
    'exceptions': '6. 예외 처리 및 에스컬레이션', 'completion': '7. 완료 확인·기록·인계',
    'contacts': '8. 연락처', 'appendix': '부록',
}


def string(value, key):
    if not isinstance(value, str) or not value.strip() or len(value) > 3000 or re.search(
            r'[\x00-\x08\x0B\x0C\x0E-\x1F\uD800-\uDFFF\uFFFE\uFFFF]', value):
        raise ValueError('SOP_TEXT_INVALID: ' + key)
    return value


def keys(obj, required, optional=()):
    if not isinstance(obj, dict) or set(required) - obj.keys() or obj.keys() - set(required) - set(optional):
        raise ValueError('SOP_KEYS_INVALID: expected ' + ', '.join(required))


def records(content, key, fields, optional=(), allow_empty=False):
    values = content[key]
    if not isinstance(values, list) or not int(not allow_empty) <= len(values) <= 250:
        raise ValueError('SOP_ROWS_INVALID: ' + key)
    for row in values:
        keys(row, fields, optional)
        for field in fields:
            if field != 'exception_ids':
                string(row[field], field)
    return values


def strings(values, key):
    if not isinstance(values, list) or len(values) > 250:
        raise ValueError('SOP_LIST_INVALID: ' + key)
    return [string(v, key) for v in values]


def identifiers(rows, prefix):
    ids = [row['id'] for row in rows]
    if len(set(ids)) != len(ids) or any(not re.fullmatch(prefix+r'[0-9]{2,4}', i) for i in ids):
        raise ValueError('SOP_ID_INVALID_OR_DUPLICATE: ' + prefix)
    return set(ids)


def image_descriptor(obj):
    keys(obj, ('path', 'alt'))
    string(obj['path'], 'path')
    string(obj['alt'], 'alt')
    return obj


def table(headers, values, fields=None, widths=None):
    rows = [[row[k] for k in fields] for row in values] if fields else values
    return ('table', (headers, rows, widths))


def form(values, *, task=False):
    return ('task_table' if task else 'table', (['항목', '내용'], values, [24, 76]))


def plan(content):
    required = ('document_type', 'title', 'document_id', 'effective_date', 'history', 'approvals', 'overview',
                'flow', 'triggers', 'permissions', 'precautions', 'steps', 'exceptions', 'completion', 'contacts')
    optional = ('subject', 'subtitle', 'version', 'owner', 'summary', 'running_title', 'flow_image', 'appendix')
    keys(content, required, optional)
    for k in ('title', 'document_id', 'effective_date', *optional[:6]):
        if k in content:
            string(content[k], k)
    if len(content['title']) > 80:
        raise ValueError('SOP_TITLE_CAPACITY_EXCEEDED')
    overview = ('purpose', 'scope', 'inputs', 'outputs')
    completion = ('criteria', 'record', 'storage', 'handoff')
    for key, fields in (('overview', overview), ('completion', completion)):
        keys(content[key], fields)
        for field in fields:
            string(content[key][field], field)
    history = ('version', 'date', 'change', 'author')
    approvals = ('role', 'team', 'name', 'status')
    flow = ('actor', 'action', 'handoff')
    triggers = ('id', 'condition', 'signal', 'first_step')
    permissions = ('role', 'access', 'check')
    steps = ('id', 'title', 'actor', 'action', 'expected', 'exception_ids')
    exceptions = ('id', 'condition', 'action', 'escalate', 'contact_id')
    contacts = ('id', 'position', 'team', 'name', 'email', 'phone')
    for key, fields in (('history', history), ('approvals', approvals), ('flow', flow),
                        ('permissions', permissions), ('exceptions', exceptions), ('contacts', contacts)):
        records(content, key, fields, allow_empty=key == 'exceptions')
    records(content, 'triggers', triggers, ('actor', 'action'))
    records(content, 'steps', steps, ('screenshot', 'screenshot_caption'))
    ids = {k: identifiers(content[k], prefix) for k, prefix in (
        ('triggers', 'G'), ('steps', 'T'), ('exceptions', 'E'), ('contacts', 'C'))}
    if any(row['first_step'] not in ids['steps'] for row in content['triggers']):
        raise ValueError('SOP_UNKNOWN_FIRST_STEP')
    if any(row['contact_id'] not in ids['contacts'] for row in content['exceptions']):
        raise ValueError('SOP_UNKNOWN_CONTACT')
    for step in content['steps']:
        if set(strings(step['exception_ids'], 'exception_ids')) - ids['exceptions']:
            raise ValueError('SOP_UNKNOWN_EXCEPTION')
    precautions = strings(content['precautions'], 'precautions')
    if not precautions:
        raise ValueError('SOP_PRECAUTIONS_REQUIRED')

    sections = {}
    sections['control'] = [
        form([['문서 번호', content['document_id']], ['시행일', content['effective_date']]]),
        ('label', '개정 이력'), table(['버전', '개정일', '변경 내용', '작성자'], content['history'], history, [14, 22, 42, 22]),
        ('label', '검토 및 승인'), table(['구분', '부서', '담당자', '상태·일자'], content['approvals'], approvals)]
    sections['overview'] = [form(list(zip(['업무 목적', '적용 범위', '시작 전 입력', '결과물'], [content['overview'][k] for k in overview])))]
    sections['flow'] = []
    if 'flow_image' in content:
        sections['flow'].append(('image', image_descriptor(content['flow_image'])))
    flow_rows = [[str(i), row['actor'], row['action'], row['handoff']] for i, row in enumerate(content['flow'], 1)]
    sections['flow'].append(table(['순서', '담당 역할', '수행 업무', '다음 인계'], flow_rows, widths=[10, 20, 35, 35]))
    first_steps = {step['id']: step for step in content['steps']}
    trigger_rows = []
    for row in content['triggers']:
        first = first_steps[row['first_step']]
        trigger_rows.append([row['id'], row['condition']+' / '+row['signal'],
                             string(row.get('actor', first['actor']), 'actor'),
                             string(row.get('action', first['action']), 'action'), first['id']])
    sections['triggers'] = [table(['ID', '시작 조건·접수 근거', '최초 대응', '초동 조치', '단계'], trigger_rows,
                                 widths=[10, 31, 18, 31, 10])]
    sections['access'] = [table(['담당 역할', '필요 권한', '사전 확인 방법'], content['permissions'], permissions),
                          ('label', '작업 전 주의사항'), *[('body', v) for v in precautions]]
    sections['steps'] = []
    for row in content['steps']:
        sections['steps'].extend([
            ('label', row['id']+'  '+row['title']),
            form([['담당 역할', row['actor']], ['실행 절차', row['action']], ['예상 결과·확인', row['expected']],
                  ['예외 참조', ', '.join(row['exception_ids']) or '해당 없음']], task=True)])
        caption = string(row.get('screenshot_caption', '작업 화면'), 'screenshot_caption')
        if 'screenshot' in row:
            sections['steps'].extend([('image', image_descriptor(row['screenshot'])), ('body', caption)])
        else:
            sections['steps'].append(table(['화면 삽입 위치 · '+row['id']], [[caption]]))
    sections['exceptions'] = [table(['ID', '예외 조건', '조치', '보고 시점·전달 내용', '연락처'], content['exceptions'],
                                     exceptions, [10, 22, 24, 32, 12])] if content['exceptions'] else [('body', '등록된 예외 없음')]
    sections['completion'] = [form(list(zip(['완료 기준', '기록·증적', '보관 위치·기간', '인계·인수 확인'], [content['completion'][k] for k in completion])))]
    # Separate contact channels from names to leave enough room for real email addresses.
    sections['contacts'] = [
        table(['ID', '직책·역할', '부서', '이름'], content['contacts'], contacts[:4], [12, 29, 34, 25]),
        ('label', '연락 수단'), table(['ID', '이메일', '전화번호'], content['contacts'], ('id', 'email', 'phone'), [12, 56, 32])]
    appendix = records(content, 'appendix', ('title', 'text'), allow_empty=True) if 'appendix' in content else []
    if appendix:
        sections['appendix'] = [(kind, value) for item in appendix for kind, value in (('label', item['title']), ('body', item['text']))]
    return sections


def png_file(directory, path):
    candidate = Path(path)
    if candidate.is_absolute() or PureWindowsPath(path).drive or path.startswith(('\\', '/')) or candidate.suffix.lower() != '.png':
        raise ValueError('SOP_LOCAL_RELATIVE_PNG_REQUIRED')
    base = directory.resolve()
    candidate = (base/candidate).resolve()
    if base not in candidate.parents or not candidate.is_file() or candidate.stat().st_size > 8*1024*1024:
        raise ValueError('SOP_PNG_LOCATION_OR_SIZE_INVALID')
    data = candidate.read_bytes()
    return data, *png_dimensions(data)


def validate_scanlines(compressed, passes):
    # Consume only small output blocks. Each decompressed row starts with its PNG filter byte.
    sizes = (stride for stride, count in passes for _ in range(count))
    remaining = 0
    decoder = zlib.decompressobj()
    pending = compressed
    try:
        while True:
            block = decoder.decompress(pending, 65536)
            pending = decoder.unconsumed_tail
            cursor = 0
            while cursor < len(block):
                if not remaining:
                    remaining = next(sizes, 0)
                    if not remaining or block[cursor] > 4:
                        raise ValueError('SOP_PNG_SCANLINE_INVALID')
                consumed = min(len(block)-cursor, remaining)
                cursor += consumed
                remaining -= consumed
            if decoder.eof or (not pending and len(block) < 65536):
                break
    except zlib.error as error:
        raise ValueError('SOP_PNG_DEFLATE_INVALID') from error
    if not decoder.eof or decoder.unused_data or remaining or next(sizes, None) is not None:
        raise ValueError('SOP_PNG_SCANLINE_LENGTH_INVALID')


def png_dimensions(data):
    if not data.startswith(b'\x89PNG\r\n\x1a\n') or data[8:16] != b'\0\0\0\rIHDR' or len(data) < 45:
        raise ValueError('SOP_PNG_HEADER_INVALID')
    width, height, depth, color, compression, filtering, interlace = struct.unpack('>IIBBBBB', data[16:29])
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}
    depths = {0: (1, 2, 4, 8, 16), 2: (8, 16), 3: (1, 2, 4, 8), 4: (8, 16), 6: (8, 16)}
    if not 0 < width*height <= 40000000 or max(width, height) > 65535:
        raise ValueError('SOP_PNG_DIMENSIONS_INVALID')
    if color not in depths or depth not in depths[color] or compression or filtering or interlace not in (0, 1):
        raise ValueError('SOP_PNG_METADATA_INVALID')
    pattern = [(0, 0, 1, 1)] if not interlace else [
        (0, 0, 8, 8), (4, 0, 8, 8), (0, 4, 4, 8), (2, 0, 4, 4),
        (0, 2, 2, 4), (1, 0, 2, 2), (0, 1, 1, 2)]
    passes = []
    for x, y, dx, dy in pattern:
        if width > x and height > y:
            pixels = (width-x+dx-1)//dx
            stride = 1 + (pixels*channels[color]*depth+7)//8
            passes.append((stride, (height-y+dy-1)//dy))
    if sum(stride*count for stride, count in passes) > 96*1024*1024:
        raise ValueError('SOP_PNG_DECODED_LIMIT')
    pos = 8
    image_data = bytearray()
    palette = past_idat = False
    while pos+12 <= len(data):
        size = int.from_bytes(data[pos:pos+4], 'big')
        kind = data[pos+4:pos+8]
        end = pos+8+size
        if end+4 > len(data) or zlib.crc32(data[pos+4:end]) != int.from_bytes(data[end:end+4], 'big'):
            raise ValueError('SOP_PNG_CHUNK_INVALID')
        if not re.fullmatch(b'[A-Za-z]{4}', kind):
            raise ValueError('SOP_PNG_CHUNK_TYPE_INVALID')
        if kind == b'PLTE':
            if palette or image_data or color in (0, 4) or not 0 < size <= 768 or size % 3 or (
                    color == 3 and size//3 > 2**depth):
                raise ValueError('SOP_PNG_PALETTE_INVALID')
            palette = True
        elif kind == b'IDAT':
            if past_idat or (color == 3 and not palette):
                raise ValueError('SOP_PNG_IDAT_ORDER_INVALID')
            image_data.extend(data[pos+8:end])
        elif kind == b'IHDR':
            if pos != 8:
                raise ValueError('SOP_PNG_DUPLICATE_HEADER')
        elif kind != b'IEND' and not (kind[0] & 32):
            raise ValueError('SOP_PNG_CRITICAL_CHUNK_UNSUPPORTED')
        if kind != b'IDAT' and image_data:
            past_idat = True
        if kind == b'IEND':
            if size == 0 and end+4 == len(data) and image_data:
                validate_scanlines(image_data, passes)
                return width, height
            break
        pos = end+4
    raise ValueError('SOP_PNG_INCOMPLETE')


def child_in_root_namespace(doc, local):
    root = doc.documentElement
    return doc.createElementNS(root.namespaceURI, (root.prefix+':' if root.prefix else '')+local)


def image_paragraph(document, data, directory, descriptor, available, drawing_id, assets):
    raw, width, height = png_file(directory, descriptor['path'])
    sha = hashlib.sha256(raw).hexdigest()
    part = 'word/media/jh-sop-'+sha+'.png'
    if part not in assets:
        if part in data or sum(map(len, data.values()))+len(raw) > 64*1024*1024:
            raise ValueError('SOP_IMAGE_COLLISION_OR_PACKAGE_LIMIT')
        rels = minidom.parseString(data.get(RELS_PATH, ('<Relationships xmlns="'+PACKAGE_REL+'"/>').encode()))
        existing = {node.getAttribute('Id') for node in rels.getElementsByTagNameNS(PACKAGE_REL, 'Relationship')}
        i = 1
        while 'rIdJhSop'+str(i) in existing:
            i += 1
        rid = 'rIdJhSop'+str(i)
        rel = child_in_root_namespace(rels, 'Relationship')
        for k, v in [('Id', rid), ('Type', REL+'/image'), ('Target', part[len('word/'):])]:
            rel.setAttribute(k, v)
        rels.documentElement.appendChild(rel)
        types = minidom.parseString(data[TYPES_PATH])
        override = child_in_root_namespace(types, 'Override')
        override.setAttribute('PartName', '/'+part)
        override.setAttribute('ContentType', 'image/png')
        types.documentElement.appendChild(override)
        data[RELS_PATH] = rels.toxml(encoding='utf-8')
        data[TYPES_PATH] = types.toxml(encoding='utf-8')
        data[part] = raw
        assets[part] = rid
    scale = min(9525, available*635/width, 2743200/height)
    cx, cy = max(1, int(width*scale)), max(1, int(height*scale))
    alt = quoteattr(descriptor['alt'])
    drawing = minidom.parseString(f'''<w:p xmlns:w="{W}" xmlns:wp="{WP}" xmlns:a="{A}" xmlns:pic="{PIC}" xmlns:r="{REL}">
<w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline>
<wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{drawing_id}" name="SOP image {drawing_id}" descr={alt}/>
<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="{PIC}">
<pic:pic><pic:nvPicPr><pic:cNvPr id="{drawing_id}" name="SOP image {drawing_id}"/><pic:cNvPicPr/></pic:nvPicPr>
<pic:blipFill><a:blip r:embed="{assets[part]}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>
<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>
</wp:inline></w:drawing></w:r></w:p>''')
    return document.importNode(drawing.documentElement, True)


def verify_assets(source, actual, assets, document):
    if not isinstance(assets, dict):
        raise ValueError('SOP_ASSET_MAP_INVALID')
    if not assets:
        return set(), set()
    base = source.get(RELS_PATH, ('<Relationships xmlns="'+PACKAGE_REL+'"/>').encode())
    rels = minidom.parseString(actual[RELS_PATH])
    types = minidom.parseString(actual[TYPES_PATH])
    embeds = {n.getAttributeNS(REL, 'embed') for n in document.getElementsByTagNameNS(A, 'blip')}
    for part, rid in assets.items():
        m = re.fullmatch(MEDIA_PATTERN, part)
        if not m or part in source or not re.fullmatch(r'rIdJhSop[1-9]\d*', rid) or rid not in embeds or (
                part not in actual or hashlib.sha256(actual[part]).hexdigest() != m.group(1)):
            raise ValueError('SOP_IMAGE_HASH_OR_REFERENCE_MISMATCH')
        png_dimensions(actual[part])
        for doc, ns, tag, match, expected in [
                (rels, PACKAGE_REL, 'Relationship', 'Id', {'Id': rid, 'Type': REL+'/image', 'Target': part[5:]}),
                (types, TYPES, 'Override', 'PartName', {'PartName': '/'+part, 'ContentType': 'image/png'})]:
            nodes = [n for n in doc.getElementsByTagNameNS(ns, tag) if n.getAttribute(match) == expected[match]]
            if len(nodes) != 1 or dict(nodes[0].attributes.items()) != expected or nodes[0].childNodes:
                raise ValueError('SOP_IMAGE_DECLARATION_MISMATCH')
            nodes[0].parentNode.removeChild(nodes[0])
    if rels.toxml() != minidom.parseString(base).toxml() or types.toxml() != minidom.parseString(source[TYPES_PATH]).toxml():
        raise ValueError('SOP_SOURCE_RELATIONSHIPS_OR_TYPES_CHANGED')
    added = set(assets)
    if RELS_PATH not in source:
        added.add(RELS_PATH)
    return added, {RELS_PATH, TYPES_PATH} | set(assets)

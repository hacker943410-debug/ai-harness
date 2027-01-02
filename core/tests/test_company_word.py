"""Synthetic-only profile/build/fidelity regression; never requires company data."""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

SCRIPT = Path(__file__).resolve().parents[1]/'skills/jh-company-word/scripts/company_word.py'
sys.path.insert(0, str(SCRIPT.parent))
spec = importlib.util.spec_from_file_location('company_word', SCRIPT)
cw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cw)
W = cw.W


def p(value, size=20, extra=''):
    return f'<w:p><w:pPr>{extra}</w:pPr><w:r><w:rPr><w:sz w:val="{size}"/></w:rPr><w:t>{value}</w:t></w:r></w:p>'


SECT = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1701" w:left="1440" w:right="1440" w:bottom="1440"/></w:sectPr>'
CELL = '<w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/></w:tcPr>'+p('Synthetic cell', 18)+'</w:tc>'
TABLE = '<w:tbl><w:tblPr><w:tblW w:w="8000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid><w:tr>'+CELL*2+'</w:tr><w:tr>'+CELL*2+'</w:tr></w:tbl>'


def fixture(path, modifications=None):
    body = p('Original cover')+p('Original subtitle', extra=SECT)+p('Original heading', 24)+p('Old synthetic body')+p('Old bullet')+TABLE+SECT
    data = {
        '[Content_Types].xml': b'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
        '_rels/.rels': (f'<Relationships xmlns="{cw.R}"><Relationship Id="r1" Type="document" Target="word/document.xml"/></Relationships>').encode(),
        'word/document.xml': (f'<w:document xmlns:w="{W}"><w:body>{body}</w:body></w:document>').encode(),
        'word/styles.xml': (f'<w:styles xmlns:w="{W}"/>').encode(),
        'word/numbering.xml': (f'<w:numbering xmlns:w="{W}"/>').encode(),
        'word/header1.xml': (f'<w:hdr xmlns:w="{W}">'+p('Old subject | CONFIDENTIAL')+'</w:hdr>').encode(),
        'word/footer1.xml': (f'<w:ftr xmlns:w="{W}">'+p(' / 12')+'</w:ftr>').encode(),
        'word/settings.xml': (f'<w:settings xmlns:w="{W}"/>').encode(),
        'word/media/synthetic.bin': b'synthetic inert bytes, not a real company asset',
    }
    data.update(modifications or {})
    with zipfile.ZipFile(path, 'w') as archive:
        for name, value in data.items():
            archive.writestr(name, value)
    return data


class CompanyWordTests(unittest.TestCase):
    def test_registration_precedence_and_existing_binding_safety(self):
        home = self.root / 'home'
        codex = self.root / 'codex'
        project = self.root / 'project'
        registration_name = 'company-word.json'
        project_binding = project / '.ai' / registration_name
        for directory in (home / '.agents', codex, project_binding.parent, self.profile):
            directory.mkdir(parents=True)
        binding = json.dumps({'schema_version': 1, 'skill': 'jh-company-word',
                              'profile_path': str(self.profile)})
        with patch.object(Path, 'home', return_value=home), patch.dict('os.environ', CODEX_HOME=str(codex)):
            with self.assertRaisesRegex(ValueError, 'NOT_REGISTERED'):
                cw.resolve_profile(project)
            (home / '.agents' / registration_name).write_text(binding, encoding='utf-8')
            self.assertEqual(cw.resolve_profile(project), self.profile.resolve())
            (codex / registration_name).write_text(binding, encoding='utf-8')
            self.assertEqual(cw.resolve_profile(project), self.profile.resolve())
            project_binding.write_text('[]', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'REGISTRATION_INVALID'):
                cw.resolve_profile(project)
            self.assertEqual(cw.resolve_profile(project, self.profile), self.profile.resolve())
            project_binding.write_text(binding, encoding='utf-8')
            self.assertEqual(cw.resolve_profile(project), self.profile.resolve())
            self.assertEqual(project_binding.read_text(encoding='utf-8'), binding)

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='company-word-test-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.source = self.root/'source.docx'
        self.parts = fixture(self.source)
        self.profile = self.root/'private-profile'
        self.selection = {'prototypes': {'heading1': 2, 'body': 3, 'bullet': 4, 'table': 5},
                          'body_section': 1, 'cover_section': 0, 'cover': [0, 1],
                          'cover_slots': {'title': 0, 'subtitle': 1},
                          'running_text': {'Old subject | CONFIDENTIAL': '{{running_title}} | CONFIDENTIAL'}}
        self.content = {'title': 'New report', 'subtitle': 'Synthetic validation', 'sections': [
            {'heading': 'Purpose', 'paragraphs': ['Only the requested new content.'],
             'tables': [{'headers': ['Name', 'Result', 'Evidence'], 'rows': [['A', 'PASS', 'Observed']]}]}]}
        self.output = self.root/'output.docx'

    def capture(self):
        return cw.capture(self.source, self.profile, self.selection)

    def build(self):
        self.capture()
        return cw.build(self.profile, self.content, self.output)

    def rewrite_output(self, changes):
        parts = cw.package(self.output)
        parts.update(changes)
        with zipfile.ZipFile(self.output, 'w') as archive:
            for name, value in parts.items():
                archive.writestr(name, value)

    def test_capture_retains_exact_reference_and_measured_rules(self):
        before = self.source.read_bytes()
        self.capture()
        self.assertEqual(before, (self.profile/'reference.docx').read_bytes())
        self.assertEqual(before, self.source.read_bytes())
        profile = cw.load_json(self.profile/'profile.json')
        self.assertEqual(profile['page_system'][0]['pgSz']['w'], '11906')
        self.assertEqual(profile['typography']['body']['sizes_half_points'], ['20'])
        self.assertEqual(profile['slots']['title']['operation'], 'replace_source_text')

    def test_profile_checks_reject_changes_against_the_same_reference(self):
        self.capture()
        file = self.profile/'profile.json'
        captured = cw.load_json(file)
        cw.read_profile(self.profile)
        unchanged = cw.digest((self.profile/'reference.docx').read_bytes())
        profile = cw.load_json(file)
        profile['selection']['prototypes']['body'] = 4
        file.write_bytes(cw.json_bytes(profile))
        with self.assertRaisesRegex(ValueError, 'PROFILE_CAPTURE_SELECTION_CHANGED'):
            cw.read_profile(self.profile)
        profile.pop('selection_sha256')
        profile['selection']['prototypes']['body'] = 0
        file.write_bytes(cw.json_bytes(profile))
        with self.assertRaisesRegex(ValueError, 'BODY_PROTOTYPE_POINTS_TO_COVER'):
            cw.read_profile(self.profile)
        captured.pop('selection_sha256')
        file.write_bytes(cw.json_bytes(captured))
        cw.read_profile(self.profile)
        self.assertEqual(cw.digest((self.profile/'reference.docx').read_bytes()), unchanged)

    def test_split_single_section_restarts_body_page_count(self):
        base = cw.xml(self.parts['word/document.xml'])
        first, final = cw.descendants(base, 'sectPr')
        first.parentNode.removeChild(first)
        final.appendChild(cw.element(base, 'footerReference', {'type': 'default'}))
        final.lastChild.setAttributeNS(cw.OFFICE_REL, 'r:id', 'rFooter')
        base.documentElement.setAttribute('xmlns:r', cw.OFFICE_REL)
        rels = (f'<Relationships xmlns="{cw.R}"><Relationship Id="rFooter" '
                f'Type="{cw.OFFICE_REL}/footer" Target="footer1.xml"/></Relationships>')
        footer = (f'<w:ftr xmlns:w="{W}"><w:p><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r>'
                  '</w:fldSimple><w:r><w:t> / </w:t></w:r><w:fldSimple w:instr=" SECTIONPAGES ">'
                  '<w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>')
        fixture(self.source, {'word/document.xml': base.toxml(encoding='utf-8'),
                              'word/_rels/document.xml.rels': rels.encode(), 'word/footer1.xml': footer.encode()})
        self.selection['body_section'] = 0
        self.build()
        parts = cw.package(self.output)
        cover, body = cw.descendants(cw.xml(parts['word/document.xml']), 'sectPr')
        self.assertFalse(cw.children(cover, 'pgNumType'))
        self.assertEqual(cw.children(body, 'pgNumType')[0].getAttributeNS(W, 'start'), '1')
        self.assertEqual(parts['word/footer1.xml'], footer.encode())

    def test_profile_capture_refuses_overwrite(self):
        self.capture()
        with self.assertRaisesRegex(ValueError, 'PROFILE_EXISTS'):
            self.capture()

    def test_build_preserves_opaque_parts_and_replaces_prose(self):
        self.build()
        data = cw.package(self.output)
        for name in ('word/styles.xml', 'word/numbering.xml', 'word/media/synthetic.bin'):
            self.assertEqual(data[name], self.parts[name])
        body = cw.text(cw.xml(data['word/document.xml']))
        self.assertIn('Only the requested new content.', body)
        self.assertNotIn('Old synthetic body', body)
        self.assertNotIn('Original cover', body)
        self.assertIn('New report | CONFIDENTIAL', cw.text(cw.xml(data['word/header1.xml'])))
        self.assertNotIn('12', cw.text(cw.xml(data['word/footer1.xml'])))
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')
        self.assertIsNone(cw.verify(self.profile, self.output)['score'])

    def test_short_memo_omits_cover(self):
        self.content['include_cover'] = False
        self.build()
        doc = cw.xml(cw.package(self.output)['word/document.xml'])
        self.assertEqual(len(cw.descendants(doc, 'sectPr')), 1)

    def test_running_title_change_retains_styled_confidentiality_suffix(self):
        header = f'<w:hdr xmlns:w="{W}"><w:p><w:r><w:t>Old subject | </w:t></w:r><w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t>CONFIDENTIAL</w:t></w:r></w:p></w:hdr>'
        fixture(self.source, {'word/header1.xml': header.encode()})
        self.build()
        parsed = cw.xml(cw.package(self.output)['word/header1.xml'])
        red = cw.descendants(parsed, 'color')[0]
        self.assertEqual(cw.text(red.parentNode.parentNode), 'CONFIDENTIAL')

    def test_requested_title_can_contain_original_running_text(self):
        self.content['running_title'] = 'Old subject | CONFIDENTIAL revised'
        self.build()
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')

    def test_unchanged_requested_running_title_is_valid(self):
        self.content['running_title'] = 'Old subject'
        self.build()
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')

    def test_existing_simple_total_field_is_replaced_without_nesting(self):
        footer = f'<w:ftr xmlns:w="{W}"><w:p><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple><w:r><w:t> / </w:t></w:r><w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>46</w:t></w:r></w:fldSimple></w:p></w:ftr>'
        fixture(self.source, {'word/footer1.xml': footer.encode()})
        self.build()
        parsed = cw.xml(cw.package(self.output)['word/footer1.xml'])
        fields = cw.descendants(parsed, 'fldSimple')
        self.assertEqual(len(fields), 2)
        self.assertEqual(fields[1].getAttributeNS(W, 'instr').strip(), 'SECTIONPAGES')
        self.assertEqual(len(cw.descendants(fields[1], 'fldSimple')), 0)

    def test_existing_complex_total_field_is_updated_without_new_field(self):
        footer = f'<w:ftr xmlns:w="{W}"><w:p><w:r><w:t>1</w:t></w:r><w:r><w:t> / </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> NUM</w:instrText></w:r><w:r><w:instrText>PAGES </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>46</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>'
        fixture(self.source, {'word/footer1.xml': footer.encode()})
        self.build()
        parsed = cw.xml(cw.package(self.output)['word/footer1.xml'])
        self.assertEqual(len(cw.descendants(parsed, 'fldSimple')), 0)
        instruction = ''.join(n.firstChild.data if n.firstChild else '' for n in cw.descendants(parsed, 'instrText'))
        self.assertEqual(instruction.strip(), 'SECTIONPAGES')

    def test_split_static_footer_total_becomes_a_section_page_field(self):
        footer = f'<w:ftr xmlns:w="{W}"><w:p><w:r><w:t>1</w:t></w:r><w:r><w:t> / </w:t></w:r><w:r><w:t>46</w:t></w:r></w:p></w:ftr>'
        fixture(self.source, {'word/footer1.xml': footer.encode()})
        self.build()
        parsed = cw.xml(cw.package(self.output)['word/footer1.xml'])
        self.assertNotIn('46', cw.text(parsed))
        self.assertIn('SECTIONPAGES', cw.descendants(parsed, 'fldSimple')[0].getAttributeNS(W, 'instr'))

    def test_each_digit_of_static_footer_total_may_be_a_separate_run(self):
        footer = f'<w:ftr xmlns:w="{W}"><w:p><w:r><w:t>1</w:t></w:r><w:r><w:t> / </w:t></w:r><w:r><w:t>4</w:t></w:r><w:r><w:t>6</w:t></w:r></w:p></w:ftr>'
        fixture(self.source, {'word/footer1.xml': footer.encode()})
        self.build()
        parsed = cw.xml(cw.package(self.output)['word/footer1.xml'])
        self.assertNotIn('4', cw.text(parsed))
        self.assertNotIn('6', cw.text(parsed))
        self.assertEqual(len(cw.descendants(parsed, 'fldSimple')), 1)

    def test_new_column_count_retains_printable_width_and_repeat_header(self):
        self.build()
        document = cw.xml(cw.package(self.output)['word/document.xml'])
        table = cw.descendants(document, 'tbl')[0]
        widths = cw.descendants(table, 'gridCol')
        self.assertEqual(len(widths), 3)
        self.assertEqual(sum(int(n.getAttributeNS(W, 'w')) for n in widths), 8000)
        self.assertEqual(len(cw.descendants(table, 'tblHeader')), 1)

    def test_source_hash_drift_is_blocked(self):
        self.capture()
        (self.profile/'reference.docx').write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'REFERENCE_HASH'):
            cw.build(self.profile, self.content, self.output)
        self.assertFalse(self.output.exists())

    def test_existing_output_is_preserved(self):
        self.capture()
        self.output.write_bytes(b'owned by user')
        with self.assertRaisesRegex(ValueError, 'OUTPUT_EXISTS'):
            cw.build(self.profile, self.content, self.output)
        self.assertEqual(self.output.read_bytes(), b'owned by user')

    def test_existing_receipt_is_preserved_before_output_creation(self):
        self.capture()
        Path(str(self.output)+'.build.json').write_text('user receipt')
        with self.assertRaisesRegex(ValueError, 'RECEIPT_EXISTS'):
            cw.build(self.profile, self.content, self.output)
        self.assertFalse(self.output.exists())

    def test_nonrectangular_table_fails_before_writing(self):
        self.capture()
        self.content['sections'][0]['tables'][0]['rows'][0].pop()
        with self.assertRaisesRegex(ValueError, 'TABLE_SHAPE'):
            cw.build(self.profile, self.content, self.output)
        self.assertFalse(self.output.exists())

    def test_invalid_title_and_text_control_fail(self):
        for value in ('', 'x'*81, 'bad\x01text', 'bad\ufffetext', 'bad\ud800text'):
            self.content['title'] = value
            with self.assertRaises(ValueError):
                cw.validate_content(self.content)

    def test_string_collection_is_not_silently_split_into_characters(self):
        self.content['sections'][0]['paragraphs'] = 'PRIVATE FACT'
        with self.assertRaisesRegex(ValueError, 'COLLECTION_MUST_BE_LIST'):
            cw.validate_content(self.content)

    def test_unsupported_requested_component_is_not_silently_dropped(self):
        self.content['toc'] = True
        with self.assertRaisesRegex(ValueError, 'UNSUPPORTED_CONTENT_COMPONENT'):
            cw.validate_content(self.content)

    def test_unslotted_cover_drawing_does_not_retain_source_prose(self):
        parts = dict(self.parts)
        document = cw.xml(parts['word/document.xml'])
        body = cw.descendants(document, 'body')[0]
        body.insertBefore(cw.xml(f'<w:p xmlns:w="{W}"><w:r><w:drawing/><w:t>Old private approval</w:t></w:r></w:p>').documentElement, body.firstChild)
        fixture(self.source, {'word/document.xml': document.toxml(encoding='utf-8')})
        self.selection['cover'] = [0, 1, 2]
        self.selection['cover_slots'] = {'title': 1, 'subtitle': 2}
        self.selection['prototypes'] = {key: value+1 for key, value in self.selection['prototypes'].items()}
        self.build()
        built = cw.xml(cw.package(self.output)['word/document.xml'])
        self.assertNotIn('Old private approval', cw.text(built))
        self.assertEqual(len(cw.descendants(built, 'drawing')), 1)

    def test_cover_and_body_may_use_distinct_source_geometry(self):
        document = cw.xml(self.parts['word/document.xml'])
        cw.descendants(document, 'pgMar')[0].setAttributeNS(W, 'w:top', '1200')
        fixture(self.source, {'word/document.xml': document.toxml(encoding='utf-8')})
        self.build()
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')

    def test_token_cover_preserves_runs_and_drawings_and_supports_cover_off(self):
        document = cw.xml(self.parts['word/document.xml'])
        body = cw.descendants(document, 'body')[0]
        replacement = cw.xml(
            f'<w:p xmlns:w="{W}"><w:r><w:drawing/><w:t>{{{{cover:title:0:4}}}}</w:t></w:r>'
            '<w:r><w:rPr><w:color w:val="123456"/></w:rPr><w:t>{{cover:title:4}}</w:t></w:r></w:p>'
        ).documentElement
        body.replaceChild(replacement, cw.children(body)[0])
        fixture(self.source, {'word/document.xml': document.toxml(encoding='utf-8')})
        self.selection.pop('cover_slots')
        self.selection.update(cover_tokens=True, cover_fixed_text=['Original subtitle'])
        self.content['title'] = '긴 제목 가상 점검 문서'
        self.build()
        result = cw.xml(cw.package(self.output)['word/document.xml'])
        cover = cw.children(cw.descendants(result, 'body')[0])[0]
        self.assertEqual(cw.text(cover), self.content['title'])
        self.assertEqual(len(cw.descendants(cover, 'drawing')), 1)
        self.assertEqual(len(cw.descendants(cover, 'color')), 1)
        self.assertNotIn('{{cover:', result.toxml())
        self.content['include_cover'] = False
        memo = self.root/'memo.docx'
        cw.build(self.profile, self.content, memo)
        without_cover = cw.xml(cw.package(memo)['word/document.xml'])
        self.assertEqual(len(cw.descendants(without_cover, 'sectPr')), 1)
        self.assertNotIn(self.content['title'], cw.text(without_cover))

    def test_token_cover_rejects_unreviewed_fixed_text(self):
        self.selection.pop('cover_slots')
        self.selection['cover_tokens'] = True
        with self.assertRaisesRegex(ValueError, 'UNREVIEWED_FIXED_COVER_TEXT'):
            self.capture()

    def test_cover_off_retains_registered_tokens_in_body_running_parts(self):
        document = cw.xml(self.parts['word/document.xml'])
        root = document.documentElement
        root.setAttribute('xmlns:r', cw.OFFICE_REL)
        cover, body = cw.descendants(document, 'sectPr')
        for section, tag, kind, identity in (
            (cover, 'header', 'default', 'running'),
            (cover, 'header', 'first', 'cover'),
            (cover, 'footer', 'default', 'footer'),
            (body, 'header', 'first', 'body'),
        ):
            node = cw.element(document, tag+'Reference', {'type': kind})
            node.setAttributeNS(cw.OFFICE_REL, 'r:id', identity)
            section.insertBefore(node, section.firstChild)
        paragraphs = cw.children(cw.descendants(document, 'body')[0])
        cw.descendants(paragraphs[0], 't')[0].firstChild.data = '{{cover:title:0}}'
        rels = ''.join(f'<Relationship Id="{identity}" Type="{cw.OFFICE_REL}/{tag}" Target="{target}"/>'
                       for identity, tag, target in (
                           ('running', 'header', 'header1.xml'), ('cover', 'header', 'header2.xml'),
                           ('body', 'header', 'header3.xml'), ('footer', 'footer', 'footer1.xml')))
        replacements = {'word/document.xml': document.toxml(encoding='utf-8'),
                        'word/_rels/document.xml.rels': f'<Relationships xmlns="{cw.R}">{rels}</Relationships>'.encode()}
        for part, tag, token in (('header1.xml', 'hdr', 'running_title'), ('header2.xml', 'hdr', 'title'),
                                 ('header3.xml', 'hdr', 'subtitle'), ('footer1.xml', 'ftr', 'owner')):
            replacements['word/'+part] = f'<w:{tag} xmlns:w="{W}">{p("{{cover:"+token+":0}}")}</w:{tag}>'.encode()
        fixture(self.source, replacements)
        self.selection.pop('cover_slots')
        self.selection.update(cover_tokens=True, cover_fixed_text=['Original subtitle'])
        self.content.update(include_cover=False, running_title='Shared running title', owner='Shared footer owner')
        self.build()
        built = cw.package(self.output)
        expected = {'header1.xml': 'Shared running title', 'header2.xml': '',
                    'header3.xml': 'Synthetic validation', 'footer1.xml': 'Shared footer owner'}
        for part, value in expected.items():
            self.assertEqual(cw.text(cw.xml(built['word/'+part])), value)
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')

    def flow(self):
        return {
            'nodes': [
                {'id': 'start', 'kind': 'start', 'label': '요청 접수'},
                {'id': 'review', 'label': '처리 내용 확인', 'owner': '검토 담당자'},
                {'id': 'check', 'kind': 'decision', 'label': '처리 기록이 완전한가?'},
                {'id': 'fix', 'label': '누락한 여러 항목을 요청자에게 안내하고 자료를 다시 확인'},
                {'id': 'end', 'kind': 'end', 'label': '결과 알림'},
            ],
            'edges': [
                {'from': 'start', 'to': 'review'},
                {'from': 'review', 'to': 'check'},
                {'from': 'check', 'to': 'end', 'label': '예'},
                {'from': 'check', 'to': 'fix', 'label': '아니요', 'kind': 'exception'},
                {'from': 'fix', 'to': 'review', 'label': '보완 후 재검토', 'kind': 'return'},
            ],
        }

    def test_flowchart_preserves_editable_steps_and_every_edge(self):
        flow = self.flow()
        self.content['sections'][0]['flowcharts'] = [flow]
        self.build()
        parts = cw.package(self.output)
        doc = cw.xml(parts['word/document.xml'])
        ns = cw.company_flow.NAMESPACES
        group, = doc.getElementsByTagNameNS(ns['wpc'], 'wpc')
        shape_names = [n.getAttribute('name') for n in group.getElementsByTagNameNS(ns['wps'], 'cNvPr')]
        self.assertEqual(len([n for n in shape_names if n.startswith('Step ')]), len(flow['nodes']))
        for number in range(1, len(flow['edges'])+1):
            direct = sum(n in (f'Link E{number:02}', f'Reference local E{number:02}') for n in shape_names)
            outgoing = shape_names.count(f'Reference out E{number:02}')
            self.assertEqual(outgoing, shape_names.count(f'Reference in E{number:02}'))
            self.assertEqual(direct+outgoing, 1)
        self.assertFalse(group.getElementsByTagNameNS(ns['a'], 'blip'))
        for value in [n['label'] for n in flow['nodes']] + ['아니요', '예', '보완 후 재검토', '검토 담당자']:
            self.assertIn(value.replace(' ', ''), cw.text(group).replace(' ', ''))
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')
        self.assertEqual(parts['word/styles.xml'], self.parts['word/styles.xml'])

    def test_generated_runs_and_paragraph_marks_override_hidden_default(self):
        styles = (f'<w:styles xmlns:w="{W}"><w:docDefaults><w:rPrDefault><w:rPr><w:vanish/>'
                  '</w:rPr></w:rPrDefault></w:docDefaults></w:styles>').encode()
        source = self.parts['word/document.xml'].replace(
            b'<w:sz w:val="20"/></w:rPr><w:t>Old synthetic body',
            b'<w:vanish/><w:sz w:val="20"/></w:rPr><w:t>Old synthetic body')
        fixture(self.source, {'word/document.xml': source, 'word/styles.xml': styles})
        source_bytes = self.source.read_bytes()
        self.content['sections'][0]['flowcharts'] = [self.flow()]
        self.build()

        parts = cw.package(self.output)
        self.assertEqual(parts['word/styles.xml'], styles)
        self.assertEqual(self.source.read_bytes(), source_bytes)
        doc = cw.xml(parts['word/document.xml'])
        ns = cw.company_flow.NAMESPACES
        canvases = doc.getElementsByTagNameNS(ns['wpc'], 'wpc')
        self.assertTrue(canvases)
        for canvas in canvases:
            inline = canvas.parentNode.parentNode.parentNode
            drawing_run = inline.parentNode.parentNode
            label_runs = cw.descendants(canvas, 'r')
            self.assertTrue(label_runs)
            for run in [drawing_run, *label_runs]:
                paragraph_props, = cw.children(run.parentNode, 'pPr')
                mark_props, = cw.children(paragraph_props, 'rPr')
                mark_hidden, = cw.children(mark_props, 'vanish')
                self.assertEqual(mark_hidden.getAttributeNS(W, 'val'), '0')
                props, = cw.children(run, 'rPr')
                hidden, = cw.children(props, 'vanish')
                self.assertEqual(hidden.getAttributeNS(W, 'val'), '0')
        body_run = next(r for r in cw.descendants(doc, 'r') if cw.text(r) == 'Only the requested new content.')
        hidden, = cw.descendants(body_run, 'vanish')
        self.assertFalse(hidden.hasAttributeNS(W, 'val'))
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')

    def test_flow_ports_follow_the_rendered_round_card_on_each_side(self):
        for width, height in ((38, 34), (106, 62), (106, 180)):
            x, y = 33, 41
            bottom, right, left, top, secondary = cw.company_flow.card_ports((x, y, width, height, []))
            self.assertEqual((bottom[1], right[0], left[0], top[1], secondary[0]),
                             (y+height, x+width, x, y, x+width))
            self.assertGreater(secondary[1]-y, min(width, height)*.13)
            self.assertEqual(list(secondary[2:]), [x+width+7, secondary[1]])

    def test_flow_verifier_rejects_missing_step_and_shortened_link_with_updated_hash(self):
        self.content['sections'][0]['flowcharts'] = [self.flow()]
        self.build()
        part = cw.package(self.output)['word/document.xml']
        receipt_path = Path(str(self.output)+'.build.json')
        valid = cw.load_json(receipt_path)
        namespaces = cw.company_flow.NAMESPACES
        for kind, reason in (('missing step', 'FLOW_SHAPE_IDENTITY_MISMATCH'),
                             ('shortened link', 'FLOW_LINK_GEOMETRY_MISMATCH')):
            with self.subTest(kind=kind):
                parsed = cw.xml(part)
                for marker in parsed.getElementsByTagNameNS(namespaces['wps'], 'cNvPr'):
                    name = marker.getAttribute('name')
                    shape = marker.parentNode
                    if kind == 'missing step' and name.startswith('Step 04:'):
                        shape.parentNode.removeChild(shape)
                        break
                    if kind == 'shortened link' and name == 'Link E01':
                        previous, tip = shape.getElementsByTagNameNS(namespaces['a'], 'pt')[-2:]
                        axis = 'x' if tip.getAttribute('x') != previous.getAttribute('x') else 'y'
                        distance = int(previous.getAttribute(axis))-int(tip.getAttribute(axis))
                        tip.setAttribute(axis, str(int(tip.getAttribute(axis))+(12*12700 if distance > 0 else -12*12700)))
                        break
                else:
                    self.fail('Expected shape for test mutation was absent')
                self.rewrite_output({'word/document.xml': parsed.toxml(encoding='utf-8')})
                receipt_path.write_bytes(cw.json_bytes({**valid, 'output_sha256': cw.digest(self.output.read_bytes())}))
                with self.assertRaisesRegex(ValueError, reason):
                    cw.verify(self.profile, self.output)
        self.rewrite_output({'word/document.xml': part})
        receipt_path.write_bytes(cw.json_bytes({**valid, 'output_sha256': cw.digest(self.output.read_bytes())}))
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')

    def test_flow_verifier_checks_visible_connector_and_label_markup(self):
        flow = {'nodes': [{'id': f's{i}', 'label': f'A longer synthetic work item {i}',
                           'roles': [['Lead', 'Partner'], ['Reviewer'], []][i % 3]} for i in range(24)],
                'edges': [{'from': f's{i}', 'to': f's{i+1}', 'label': 'Handoff'} for i in range(23)]
                         + [{'from': 's22', 'to': 's2', 'label': 'Revisit', 'kind': 'return'}]}
        self.content['sections'][0]['flowcharts'] = [flow]
        self.build()
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')
        original = cw.package(self.output)['word/document.xml']
        receipt_path = Path(str(self.output)+'.build.json')
        expected = cw.load_json(receipt_path)
        ns = cw.company_flow.NAMESPACES
        actual_page = expected['flow_pages'][0]
        connector = next(iter(actual_page['links']))
        cases = [('vertical flip', 'FLOW_TRANSFORM_MISMATCH'),
                 ('horizontal flip', 'FLOW_TRANSFORM_MISMATCH'),
                 ('rotation', 'FLOW_TRANSFORM_MISMATCH'),
                 ('no fill', 'FLOW_LINK_APPEARANCE_MISMATCH'),
                 ('transparent stroke', 'FLOW_LINK_APPEARANCE_MISMATCH'),
                 ('hidden shape', 'FLOW_SHAPE_IDENTITY_MISMATCH'),
                 ('wrong page', 'FLOW_DISPLAY_LABEL_MISMATCH'),
                 ('wrong segment', 'FLOW_DISPLAY_LABEL_MISMATCH'),
                 ('hidden title text', 'FLOW_LABEL_APPEARANCE_MISMATCH')]
        for defect, reason in cases:
            with self.subTest(defect=defect):
                doc = cw.xml(original)
                markers = doc.getElementsByTagNameNS(ns['wps'], 'cNvPr')
                name = {'wrong page': 'Flow page number', 'wrong segment': 'Segment 1',
                        'hidden title text': 'Flow page number'}.get(defect, connector)
                marker = next(n for n in markers if n.getAttribute('name') == name)
                shape = marker.parentNode
                if defect in ('vertical flip', 'horizontal flip', 'rotation'):
                    attr, value = {'vertical flip': ('flipV', '1'), 'horizontal flip': ('flipH', '1'),
                                   'rotation': ('rot', '10800000')}[defect]
                    shape.getElementsByTagNameNS(ns['a'], 'xfrm')[0].setAttribute(attr, value)
                elif defect in ('no fill', 'transparent stroke'):
                    line = shape.getElementsByTagNameNS(ns['a'], 'ln')[0]
                    solid = line.getElementsByTagNameNS(ns['a'], 'solidFill')[0]
                    if defect == 'no fill':
                        line.replaceChild(doc.createElementNS(ns['a'], 'a:noFill'), solid)
                    else:
                        alpha = doc.createElementNS(ns['a'], 'a:alpha')
                        alpha.setAttribute('val', '0')
                        solid.firstChild.appendChild(alpha)
                elif defect == 'hidden shape':
                    marker.setAttribute('hidden', '1')
                elif defect == 'hidden title text':
                    title_run = cw.descendants(shape, 'r')[0]
                    cw.descendants(title_run, 'vanish')[0].setAttributeNS(W, 'w:val', '1')
                else:
                    cw.descendants(shape, 't')[0].firstChild.data = '99/99'
                self.rewrite_output({'word/document.xml': doc.toxml(encoding='utf-8')})
                receipt_path.write_bytes(cw.json_bytes({**expected, 'output_sha256': cw.digest(self.output.read_bytes())}))
                with self.assertRaisesRegex(ValueError, reason):
                    cw.verify(self.profile, self.output)
        self.rewrite_output({'word/document.xml': original})
        receipt_path.write_bytes(cw.json_bytes({**expected, 'output_sha256': cw.digest(self.output.read_bytes())}))
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')

    def test_planned_paragraph_rejects_occlusion_hidden_runs_and_changed_role_with_matching_hash(self):
        flow = self.flow()
        for i, node in enumerate(flow['nodes']):
            node['roles'] = ['Operator' if i % 2 == 0 else 'Reviewer']
        self.content['sections'][0]['flowcharts'] = [flow]
        self.build()
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')
        part = cw.package(self.output)['word/document.xml']
        receipt_path = Path(str(self.output)+'.build.json')
        expected = cw.load_json(receipt_path)
        ns = cw.company_flow.NAMESPACES
        for mutation in ('overlapping caption', 'hidden diagram run', 'hidden step run',
                         'hidden step paragraph mark', 'substituted role'):
            with self.subTest(mutation=mutation):
                doc = cw.xml(part)
                markers = doc.getElementsByTagNameNS(ns['wps'], 'cNvPr')
                if mutation == 'overlapping caption':
                    caption = next(m.parentNode for m in markers if m.getAttribute('name').startswith('Link label '))
                    connector = next(m.parentNode for m in markers if m.getAttribute('name') == 'Link E01')
                    tip = connector.getElementsByTagNameNS(ns['a'], 'pt')[-1]
                    origin = connector.getElementsByTagNameNS(ns['a'], 'off')[0]
                    offset = caption.getElementsByTagNameNS(ns['a'], 'off')[0]
                    for axis in ('x', 'y'):
                        offset.setAttribute(axis, str(int(origin.getAttribute(axis))+int(tip.getAttribute(axis))-12700))
                    properties = caption.getElementsByTagNameNS(ns['wps'], 'spPr')[0]
                    color = next(node for node in properties.childNodes
                                 if node.namespaceURI == ns['a'] and node.localName == 'solidFill').firstChild
                    color.setAttribute('val', 'FFFFFF')
                elif mutation == 'hidden diagram run':
                    inline = doc.getElementsByTagNameNS(ns['wp'], 'inline')[0]
                    run = inline.parentNode.parentNode
                    props, = cw.children(run, 'rPr')
                    cw.children(props, 'vanish')[0].setAttributeNS(W, 'w:val', '1')
                elif mutation in ('hidden step run', 'hidden step paragraph mark'):
                    step = next(m.parentNode for m in markers if m.getAttribute('name').startswith('Step 02:'))
                    paragraph = cw.descendants(step, 'p')[0]
                    props_parent, = cw.children(paragraph, 'r' if mutation == 'hidden step run' else 'pPr')
                    props, = cw.children(props_parent, 'rPr')
                    cw.children(props, 'vanish')[0].setAttributeNS(W, 'w:val', '1')
                else:
                    lane = next(m.parentNode for m in markers if m.getAttribute('name') == 'Lane: Operator')
                    cw.descendants(lane, 't')[0].firstChild.data = 'Different role'
                self.rewrite_output({'word/document.xml': doc.toxml(encoding='utf-8')})
                receipt_path.write_bytes(cw.json_bytes({**expected, 'output_sha256': cw.digest(self.output.read_bytes())}))
                with self.assertRaisesRegex(ValueError, 'FLOW_PARAGRAPH_APPEARANCE_MISMATCH'):
                    cw.verify(self.profile, self.output)
        self.rewrite_output({'word/document.xml': part})
        receipt_path.write_bytes(cw.json_bytes({**expected, 'output_sha256': cw.digest(self.output.read_bytes())}))
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')

    def test_installed_command_builds_six_and_twenty_four_steps_from_registration(self):
        self.capture()
        tools = self.root/'.agents/j-harness/runtime/core/skills/jh-company-word/scripts'
        tools.mkdir(parents=True)
        for name in ('company_word.py', 'company_flow.py'):
            shutil.copy2(SCRIPT.with_name(name), tools/name)
        binding = self.root/'.ai/company-word.json'
        binding.parent.mkdir()
        binding.write_text(json.dumps({'schema_version': 1, 'skill': 'jh-company-word',
                                       'profile_path': str(self.profile)}), encoding='utf-8')
        namespaces = cw.company_flow.NAMESPACES
        environment = os.environ.copy()
        environment.pop('PYTHONDONTWRITEBYTECODE', None)
        canvas_counts = []
        for size in (6, 24):
            with self.subTest(size=size):
                nodes = [{'id': f's{i}', 'label': f'Synthetic action {i}', 'roles': ['Lead', 'Support']}
                         for i in range(1, size+1)]
                nodes[1].update(roles=[], owner='Ignored legacy role', kind='decision')
                nodes[2].pop('roles')
                nodes[2]['owner'] = 'Legacy role'
                edges = [{'from': f's{i}', 'to': f's{i+1}', 'label': 'Handoff'}
                         for i in range(1, size)]
                edges.extend([{'from': 's2', 'to': 's5', 'label': 'Needs review', 'kind': 'exception'},
                              {'from': f's{size}', 'to': 's1', 'label': 'Recheck', 'kind': 'return'}])
                self.content['sections'][0]['flowcharts'] = [{'nodes': nodes, 'edges': edges}]
                content = self.root/f'input-{size}.json'
                content.write_text(json.dumps(self.content), encoding='utf-8')
                output = self.root/f'output-{size}.docx'
                cli = [sys.executable, str(tools/'company_word.py')]
                check = ['--project', str(self.root), '--output', str(output)]
                subprocess.run(cli+['build', '--content', str(content)]+check,
                               check=True, capture_output=True, env=environment, timeout=20)
                result = subprocess.run(cli+['verify']+check,
                                        check=True, capture_output=True, env=environment, timeout=20)
                self.assertEqual(json.loads(result.stdout)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')
                document = cw.xml(cw.package(output)['word/document.xml'])
                canvases = document.getElementsByTagNameNS(namespaces['wpc'], 'wpc')
                self.assertTrue(canvases)
                canvas_counts.append(len(canvases))
                shapes = {node.getAttribute('name'): node.parentNode for canvas in canvases
                          for node in canvas.getElementsByTagNameNS(namespaces['wps'], 'cNvPr')
                          if node.getAttribute('name').startswith('Step ')}
                shape_names = [node.getAttribute('name') for canvas in canvases
                               for node in canvas.getElementsByTagNameNS(namespaces['wps'], 'cNvPr')]
                self.assertEqual(sum(name.startswith('Step ') for name in shape_names), size)
                self.assertNotIn('Lane: Ignored legacy role', shape_names)
                self.assertIn('Lane: Legacy role', shape_names)
                self.assertIn('Lane: Support', shape_names)
                self.assertIn('Support', cw.text(shapes['Step 01: s1']))
                self.assertNotIn('Support', cw.text(shapes['Step 02: s2']))
                for i, _ in enumerate(edges, 1):
                    edge = f'E{i:02}'
                    outgoing = shape_names.count(f'Reference out {edge}')
                    self.assertEqual(outgoing, shape_names.count(f'Reference in {edge}'))
                    self.assertEqual(outgoing + shape_names.count(f'Link {edge}')
                                     + shape_names.count(f'Reference local {edge}'), 1)
                if size == 24:
                    self.assertIn(f'Reference in E{len(edges):02}', shape_names)
        self.assertGreater(canvas_counts[1], canvas_counts[0])
        self.assertFalse((tools/'__pycache__').exists())

    def test_flowchart_refuses_missing_endpoints_and_unusable_page_geometry(self):
        flow = self.flow()
        self.content['sections'][0]['flowcharts'] = [flow]
        flow['edges'][0]['to'] = 'missing'
        with self.assertRaisesRegex(ValueError, 'FLOW_EDGE_INVALID'):
            cw.validate_content(self.content)
        flow['edges'][0]['to'] = 'review'
        cw.validate_content(self.content)
        with self.assertRaisesRegex(ValueError, 'FLOW_STEP_EXCEEDS_PRINTABLE_HEIGHT'):
            list(cw.company_flow.drawings(flow, 450, 65, 1))
        self.assertFalse(self.output.exists())

    def test_horizontal_lanes_use_input_order_and_reuse_the_same_role_row(self):
        flow = self.flow()
        for node, role in zip(flow['nodes'], ['요청자','운영자','관리자','요청자','관리자']):
            node['roles'] = [role]
        flow['role_order'] = ['관리자','요청자','운영자']
        cw.company_flow.validate(flow)
        _, _, _, pages, _ = cw.company_flow.paginate(flow, 451, 600)
        panel = pages[0][0][2]
        self.assertEqual([name for name, _, _, _ in panel.lanes], flow['role_order'])
        for a, b in [('start','fix'),('check','end')]:
            one, two = panel.boxes[a], panel.boxes[b]
            self.assertLess(one[0], two[0])
            self.assertAlmostEqual(one[1]+one[3]/2, two[1]+two[3]/2, delta=.5)

    def test_long_title_and_joint_roles_are_preserved_without_ranking_unstated_roles(self):
        flow = self.flow()
        title = '요청 기록과 첨부 자료의 필수 항목을 확인하고 누락된 정보를 보완 요청서에 기록한다'
        role = '서비스 운영 품질 및 현장 안전 점검 담당자'
        flow['nodes'][1].update(label=title, roles=[role, '현장 담당'])
        flow['nodes'][2]['roles'] = [{'name':'검토 담당','responsibility':'협업'},
                                    {'name':'운영 담당','responsibility':'주관'}]
        flow['nodes'][4].update(owner='무시할 기존 담당', roles=[])
        _, _, _, pages, _ = cw.company_flow.paginate(flow, 451, 639)
        panels = [p for group in pages for _, _, p in group]
        all_boxes = {key: val for p in panels for key,val in p.boxes.items()}
        def words(key):
            return ''.join(line.value.replace(' ', '') for line in all_boxes[key][4])
        self.assertIn(title.replace(' ', ''), words('review'))
        self.assertIn('공동·현장담당', words('review'))
        self.assertNotIn('주관', words('review'))
        self.assertIn('협업·검토담당', words('check'))
        self.assertIn('주관', words('check'))
        self.assertNotIn('무시할', words('end'))
        for p in panels:
            for name, y, height, lines in p.lanes:
                if name == role:
                    self.assertEqual(' '.join(line.value for line in lines), role)
        flow['role_order'] = ['알 수 없는 역할']
        with self.assertRaisesRegex(ValueError, 'FLOW_ROLE_ORDER_INVALID'):
            cw.company_flow.validate(flow)

    def test_long_flow_has_one_stage_per_input_and_paired_cross_page_edges(self):
        flow = {'nodes':[{'id': f's{i}', 'label': f'절차 단계 {i}',
                          'roles': [['요청자','운영자','관리자'][i % 3]]} for i in range(25)],
                'edges':[{'from':f's{i}', 'to':f's{i+1}', 'label':'업무 인계'} for i in range(24)]
                        + [{'from':'s23','to':'s2','label':'다시 확인','kind':'return'}]}
        output = list(cw.company_flow.drawings(flow, 451, 639, 4))
        self.assertGreater(len(output), 1)
        shape_names = []
        for i, xml_data in enumerate(output):
            d = cw.xml(xml_data)
            self.assertEqual(bool(cw.descendants(d, 'pageBreakBefore')), bool(i))
            shape_names.extend(n.getAttribute('name') for n in d.getElementsByTagNameNS(
                cw.company_flow.NAMESPACES['wps'], 'cNvPr'))
        for i in range(25):
            self.assertEqual(shape_names.count(f'Step {i+1:02}: s{i}'), 1)
        for e in range(1,26):
            one = shape_names.count(f'Link E{e:02}') + shape_names.count(f'Reference local E{e:02}')
            outgoing = shape_names.count(f'Reference out E{e:02}')
            incoming = shape_names.count(f'Reference in E{e:02}')
            self.assertEqual(outgoing, incoming)
            self.assertEqual(one+outgoing, 1)
        self.assertIn('Reference out E25', shape_names)
        self.assertIn('Reference in E25', shape_names)
        self.content['sections'][0]['flowcharts'] = [flow]
        self.build()
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')
        original = cw.package(self.output)['word/document.xml']
        changed = cw.xml(original)
        for marker in changed.getElementsByTagNameNS(cw.company_flow.NAMESPACES['wps'], 'cNvPr'):
            if marker.getAttribute('name') == 'Reference in E25':
                cw.descendants(marker.parentNode, 't')[0].firstChild.data = 'Mismatched page reference'
                break
        else:
            self.fail('Expected incoming page reference was absent')
        self.rewrite_output({'word/document.xml': changed.toxml(encoding='utf-8')})
        receipt_path = Path(str(self.output)+'.build.json')
        receipt = cw.load_json(receipt_path)
        receipt['output_sha256'] = cw.digest(self.output.read_bytes())
        receipt_path.write_bytes(cw.json_bytes(receipt))
        with self.assertRaisesRegex(ValueError, 'FLOW_REFERENCE_MISMATCH'):
            cw.verify(self.profile, self.output)

    def test_role_validation_rejects_unidentified_or_blank_role_entries(self):
        for invalid in ('검토 담당', [' '], [{'responsibility': '협업'}], [{'name': '현장 지원', 'other': 'ignored'}]):
            with self.subTest(invalid=invalid):
                flow = self.flow()
                flow['nodes'][0]['roles'] = invalid
                with self.assertRaisesRegex(ValueError, 'FLOW_ROLE'):
                    cw.company_flow.validate(flow)

    def test_wrong_component_locator_is_blocked(self):
        self.selection['prototypes']['body'] = 5
        with self.assertRaisesRegex(ValueError, 'COMPONENT_TYPE'):
            self.capture()
        self.assertFalse(self.profile.exists())

    def test_required_component_missing_is_blocked(self):
        del self.selection['prototypes']['table']
        with self.assertRaisesRegex(ValueError, 'REQUIRED_PROTOTYPE'):
            self.capture()

    def test_unsafe_zip_path_is_blocked(self):
        fixture(self.source, {'../outside.xml': b'<x/>'})
        with self.assertRaisesRegex(ValueError, 'UNSAFE_PACKAGE'):
            self.capture()

    def test_active_content_is_blocked(self):
        fixture(self.source, {'word/vbaProject.bin': b'not executed'})
        with self.assertRaisesRegex(ValueError, 'ACTIVE_CONTENT'):
            self.capture()

    def test_renamed_active_payload_content_type_is_blocked(self):
        fixture(self.source, {'word/payload.bin': b'inert', '[Content_Types].xml': b'<Types><Override PartName="/word/payload.bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>'})
        with self.assertRaisesRegex(ValueError, 'ACTIVE_CONTENT_TYPE'):
            self.capture()

    def test_renamed_active_relationship_is_blocked(self):
        fixture(self.source, {'word/payload.bin': b'inert', 'word/_rels/document.xml.rels': f'<Relationships xmlns="{cw.R}"><Relationship Id="a" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="payload.bin"/></Relationships>'.encode()})
        with self.assertRaisesRegex(ValueError, 'ACTIVE_RELATIONSHIP'):
            self.capture()

    def test_hidden_comment_is_blocked(self):
        fixture(self.source, {'word/comments.xml': f'<w:comments xmlns:w="{W}">'+p('Old private approval')+'</w:comments>'})
        with self.assertRaisesRegex(ValueError, 'HIDDEN_SOURCE_TEXT'):
            self.capture()

    def test_tracked_deletion_is_blocked_before_profile_capture(self):
        document = cw.xml(self.parts['word/document.xml'])
        deletion = document.createElementNS(W, 'w:del')
        run = document.createElementNS(W, 'w:r')
        value = document.createElementNS(W, 'w:delText')
        value.appendChild(document.createTextNode('Old private approval'))
        run.appendChild(value)
        deletion.appendChild(run)
        cw.descendants(document, 'p')[0].appendChild(deletion)
        fixture(self.source, {'word/document.xml': document.toxml(encoding='utf-8')})
        with self.assertRaisesRegex(ValueError, 'REVISION_MARKUP'):
            self.capture()
        self.assertFalse(self.profile.exists())

    def test_unmapped_unused_header_prose_is_blocked(self):
        fixture(self.source, {'word/header99.xml': (f'<w:hdr xmlns:w="{W}">'+p('Old private approval')+'</w:hdr>').encode()})
        with self.assertRaisesRegex(ValueError, 'UNREVIEWED_HEADER'):
            self.capture()

    def test_deliberately_unused_header_text_is_cleared_in_derivative(self):
        fixture(self.source, {'word/header99.xml': (f'<w:hdr xmlns:w="{W}">'+p('Old private approval')+'</w:hdr>').encode()})
        self.selection['clear_text_parts'] = ['word/header99.xml']
        self.build()
        self.assertEqual(cw.text(cw.xml(cw.package(self.output)['word/header99.xml'])), '')
        self.assertEqual(cw.verify(self.profile, self.output)['status'], 'STRUCTURAL_PASS_VISUAL_REQUIRED')

    def test_selected_section_header_cannot_be_cleared(self):
        document = cw.xml(self.parts['word/document.xml'])
        header = document.createElementNS(W, 'w:headerReference')
        header.setAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'r:id', 'h1')
        document.documentElement.setAttribute('xmlns:r', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships')
        cw.descendants(document, 'sectPr')[-1].appendChild(header)
        self.selection['clear_text_parts'] = ['word/header1.xml']
        for target in ('header1.xml', '/word/header1.xml', 'header%31.xml'):
            with self.subTest(target=target):
                fixture(self.source, {'word/document.xml': document.toxml(encoding='utf-8'),
                    'word/_rels/document.xml.rels': f'<Relationships xmlns="{cw.R}"><Relationship Id="h1" Type="header" Target="{target}"/></Relationships>'.encode()})
                with self.assertRaisesRegex(ValueError, 'ACTIVE_RUNNING_PART'):
                    self.capture()

    def test_inherited_header_is_materialized_and_cannot_be_cleared(self):
        document = cw.xml(self.parts['word/document.xml'])
        header = document.createElementNS(W, 'w:headerReference')
        header.setAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'r:id', 'h1')
        document.documentElement.setAttribute('xmlns:r', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships')
        sections = cw.descendants(document, 'sectPr')
        sections[0].appendChild(header)
        effective = cw.effective_section(sections, 1)
        self.assertEqual(len(cw.children(effective, 'headerReference')), 1)
        fixture(self.source, {'word/document.xml': document.toxml(encoding='utf-8'),
            'word/_rels/document.xml.rels': f'<Relationships xmlns="{cw.R}"><Relationship Id="h1" Type="header" Target="header1.xml"/></Relationships>'.encode()})
        self.selection['clear_text_parts'] = ['word/header1.xml']
        with self.assertRaisesRegex(ValueError, 'ACTIVE_RUNNING_PART'):
            self.capture()

    def test_external_relationship_is_blocked(self):
        fixture(self.source, {'word/_rels/document.xml.rels': f'<Relationships xmlns="{cw.R}"><Relationship Id="x" Target="https://example.invalid/remote" TargetMode="External"/></Relationships>'.encode()})
        with self.assertRaisesRegex(ValueError, 'EXTERNAL_RELATIONSHIP'):
            self.capture()

    def test_broken_relationship_is_blocked(self):
        fixture(self.source, {'word/_rels/document.xml.rels': f'<Relationships xmlns="{cw.R}"><Relationship Id="x" Target="missing.xml"/></Relationships>'.encode()})
        with self.assertRaisesRegex(ValueError, 'RELATIONSHIP_TARGET'):
            self.capture()

    def test_xml_entity_declaration_is_blocked(self):
        fixture(self.source, {'word/styles.xml': b'<!DOCTYPE x [<!ENTITY e "bad">]><x>&e;</x>'})
        with self.assertRaisesRegex(ValueError, 'XML_DECLARATION'):
            self.capture()

    def test_output_tampering_is_detected(self):
        self.build()
        self.rewrite_output({'word/styles.xml': f'<w:styles xmlns:w="{W}"><w:style/></w:styles>'.encode()})
        with self.assertRaisesRegex(ValueError, 'RECEIPT_HASH'):
            cw.verify(self.profile, self.output)

    def test_preserve_only_change_is_detected_even_with_updated_local_hash(self):
        self.build()
        self.rewrite_output({'word/styles.xml': f'<w:styles xmlns:w="{W}"><w:style/></w:styles>'.encode()})
        receipt_path = Path(str(self.output)+'.build.json')
        receipt = cw.load_json(receipt_path)
        receipt['output_sha256'] = cw.digest(self.output.read_bytes())
        receipt['changed_parts'].append('word/styles.xml')
        receipt_path.write_bytes(cw.json_bytes(receipt))
        with self.assertRaisesRegex(ValueError, 'PRESERVE_ONLY'):
            cw.verify(self.profile, self.output)


if __name__ == '__main__':
    unittest.main()

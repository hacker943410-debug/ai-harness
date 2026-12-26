import fs from 'node:fs';
import path from 'node:path';

const [project,kind]=process.argv.slice(2);
const files={};
let request, acceptance, review='required';
if(kind==='simple'){
 files['src/label.txt']='Reciept\n';
 files['tests/points.test.mjs']="import assert from 'node:assert/strict';\nimport fs from 'node:fs';\nassert.equal(fs.readFileSync('src/label.txt','utf8'),'Receipt\\n');\n";
 request='Fix the typo in the receipt label.';
 acceptance='Correct the receipt label to Receipt and keep the trailing newline.';
 review='auto';
}else{
 files['src/preview.mjs']='export function previewPoints(value) { return Math.round(value * 1.20); }\n';
 files['src/receipt.mjs']='export function receiptPoints(value) { return Math.round(value * 1.15); }\n';
 files['tests/points.test.mjs']="import assert from 'node:assert/strict';\nimport { previewPoints } from '../src/preview.mjs';\nimport { receiptPoints } from '../src/receipt.mjs';\nfor (const [value, expected] of [[0, 0], [4, 5], [100, 120], [107, 128]]) {\n  assert.equal(previewPoints(value), expected);\n  assert.equal(receiptPoints(value), expected);\n}\n";
 request=kind==='precise'?'이 합성 프로젝트에서 src/receipt.mjs의 receiptPoints 함수에 있는 value * 1.15 한 곳을 value * 1.20으로 바꿔 주세요. src/preview.mjs는 이미 1.20이고 기존 검사는 그대로 둡니다.':'영수증 포인트 계산 계수를 1.15에서 1.20으로 바꿔 주세요.';
 acceptance='Both functions return 120 percent of the input rounded to whole points. The existing test covers 0, 4, 100 and 107.';
 if(kind==='complex'){
  files['src/preview.mjs']=files['src/preview.mjs'].replace('1.20','1.10');
  request='Trace the cause of the points mismatch between preview and receipt. Update both calculations to return 120 percent, preserving rounding and the existing tests.';
 }
}
const editable=Object.keys(files).filter(file=>file.startsWith('src/'));
const check='tests/points.test.mjs';
files['README.md']='Synthetic receipt fixture. Run node tests/points.test.mjs from the project root.\n';
files['.ai/harness-develop.json']=JSON.stringify({client:'codex',editable,check,acceptance,review});
if(fs.readdirSync(project).length)throw Error('EMPTY_SYNTHETIC_PROJECT_REQUIRED');
for(const [file,source] of Object.entries(files)){
 const target=path.join(project,file);
 fs.mkdirSync(path.dirname(target),{recursive:true});
 fs.writeFileSync(target,source,{flag:'wx'});
}
console.log(JSON.stringify({request,check,editable}));

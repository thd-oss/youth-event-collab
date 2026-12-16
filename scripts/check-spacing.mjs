#!/usr/bin/env node
/**
 * 여백 5단계(T1~T5) 재유입 방지 검사.
 * - space-y / gap / gap-x / gap-y / mt / mb 에 숫자 값(0 · 0.5 미세 보정 제외)을 쓰면 실패한다.
 * - 인쇄용 문서 파일과 print:/print-* 클래스가 포함된 문자열은 검사에서 제외한다.
 * 사용: npm run check:spacing
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd(), 'src');
const PRINT_TUNED_FILES = new Set([
  'finance/components/A4ScalePreview.tsx',
  'finance/components/AnnualBudgetChurchSheet.tsx',
  'finance/components/PrintCenterView.tsx',
  'finance/components/ReceiptPlacementBoard.tsx',
]);

const LAYOUT_RE =
  /(?:^|[\s"'`{(])(?:[^\s"'`{}()]*:)?(space-y|space-x|gap-x|gap-y|gap|mt|mb)-(\d+(?:\.\d+)?)(?=$|[\s"'`})])/g;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

const violations = [];
for (const file of walk(ROOT)) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  if (PRINT_TUNED_FILES.has(rel)) continue;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (/print[:-]/.test(line)) return;
    for (const m of line.matchAll(LAYOUT_RE)) {
      const value = Number(m[2]);
      if (value === 0 || value === 0.5) continue;
      violations.push(`${rel}:${i + 1}  ${m[1]}-${m[2]}`);
    }
  });
}

if (violations.length > 0) {
  console.error(`여백 단계 밖의 값 ${violations.length}건 (T1~T5 토큰 사용: gap-t2, space-y-t5 등)`);
  for (const v of violations.slice(0, 80)) console.error('  ' + v);
  process.exit(1);
}
console.log('여백 5단계 검사 통과');

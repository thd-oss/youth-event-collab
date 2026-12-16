#!/usr/bin/env node
/**
 * 여백 5단계(T1~T5) 일괄 변환 코드모드.
 * - 대상: space-y / gap / gap-x / gap-y / mt / mb (레이아웃 여백) + 비컨트롤 컨테이너 p-*
 * - 제외: 버튼·칩 내부 px/py(컨트롤 크기 체계), 0 · 0.5 미세 보정, 인쇄용 문서(print:/print-* 포함 문자열 및 지정 파일)
 * 사용: node scripts/spacing-codemod.mjs [--dry]
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd(), 'src');
const DRY = process.argv.includes('--dry');

export const PRINT_TUNED_FILES = new Set([
  'finance/components/A4ScalePreview.tsx',
  'finance/components/AnnualBudgetChurchSheet.tsx',
  'finance/components/PrintCenterView.tsx',
  'finance/components/ReceiptPlacementBoard.tsx',
]);

const CONTROL_TAGS = new Set(['button', 'a', 'input', 'select', 'textarea', 'label', 'summary', 'option']);

const TOKEN_RE =
  /(^|[\s"'`{(])((?:[^\s"'`{}()]*:)?)(space-y|space-x|gap-x|gap-y|gap|mt|mb|p)-(\d+(?:\.\d+)?)(?=$|[\s"'`})])/g;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

function enclosingLiteral(text, idx) {
  let start = idx;
  while (start > 0 && !`"'\``.includes(text[start - 1]) && text[start - 1] !== '\n' && idx - start < 600) start -= 1;
  let end = idx;
  while (end < text.length && !`"'\``.includes(text[end]) && end - idx < 600) end += 1;
  // 줄바꿈이 포함된 템플릿 클래스 문자열까지 포괄하도록 앞뒤 2줄 확장
  const lineStart = text.lastIndexOf('\n', text.lastIndexOf('\n', start - 1) - 1);
  const lineEnd = text.indexOf('\n', text.indexOf('\n', end) + 1);
  return {
    literal: text.slice(start, end),
    neighborhood: text.slice(Math.max(0, lineStart), lineEnd === -1 ? text.length : lineEnd),
  };
}

function enclosingTag(text, idx) {
  const before = text.slice(Math.max(0, idx - 3000), idx);
  const re = /<([A-Za-z][\w.]*)/g;
  let m;
  let last = '';
  while ((m = re.exec(before))) last = m[1];
  return last;
}

const isPill = (lit) => /\binline-flex\b/.test(lit) && /\brounded-/.test(lit) && /\bpx-/.test(lit);

function mapValue(prop, value, ctx) {
  const n = Number(value);
  if (n === 0 || n === 0.5) return null;
  if (prop === 'space-y' || prop === 'space-x') {
    if (n <= 1) return 't1';
    if (n <= 2) return 't2';
    if (n <= 3) return 't3';
    if (n === 3.5) return ctx.tag === 'ContentZone' ? 't4' : 't3';
    if (n <= 5) return 't4';
    return 't5';
  }
  if (prop.startsWith('gap')) {
    if (n <= 1) return 't1';
    if (n === 1.5) return ctx.isControl || isPill(ctx.literal) ? 't1' : 't2';
    if (n === 2) return 't2';
    if (n === 2.5) return /\bgrid\b/.test(ctx.literal) ? 't3' : 't2';
    if (n <= 3.5) return 't3';
    if (n <= 5) return 't4';
    return 't5';
  }
  if (prop === 'mt' || prop === 'mb') {
    if (ctx.tag === 'label' && prop === 'mb' && n <= 2) return 't2';
    if (n <= 1) return 't1';
    if (n <= 2) return 't2';
    if (n <= 3.5) return 't3';
    if (n <= 5) return 't4';
    return 't5';
  }
  if (prop === 'p') {
    if (ctx.isControl || isPill(ctx.literal)) return null;
    if (/\bui-target-btn\b/.test(ctx.literal)) return null;
    if (n < 2.5) return null;
    if (n <= 3.5) return 't3';
    if (n === 4) return /\brounded-(xl|2xl)\b/.test(ctx.literal) ? 't3' : 't4';
    return 't4';
  }
  return null;
}

function dedupe(literal) {
  // "space-y-t5 md:space-y-t5" 같은 중복 반응형 토큰 제거
  return literal.replace(
    /(^|\s)((?:[^\s"'`{}()]+:))(space-y|space-x|gap-x|gap-y|gap|mt|mb|p)-(t[1-5])(?=\s|$)/g,
    (full, lead, prefix, prop, tier, offset, src) => {
      const baseRe = new RegExp(`(^|\\s)${prop}-${tier}(\\s|$)`);
      return baseRe.test(src) ? lead.trimEnd() === '' ? '' : lead : full;
    }
  );
}

let totalReplacements = 0;
const changedFiles = [];

for (const file of walk(ROOT)) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  if (PRINT_TUNED_FILES.has(rel)) continue;
  const src = fs.readFileSync(file, 'utf8');
  let count = 0;

  // 1) 페이지 섹션 스택: "space-y-X md:space-y-Y(>=4)" -> "space-y-t5"
  let next = src.replace(
    /(^|[\s"'`])space-y-(\d+(?:\.\d+)?)\s+md:space-y-(\d+(?:\.\d+)?)(?=[\s"'`])/g,
    (full, lead, a, b, offset, whole) => {
      const { literal } = enclosingLiteral(whole, offset + lead.length);
      if (/print[:-]/.test(literal)) return full;
      if (Number(b) >= 4) {
        count += 1;
        return `${lead}space-y-t5`;
      }
      return full;
    }
  );

  // 2) 개별 토큰 변환
  next = next.replace(TOKEN_RE, (full, lead, prefix, prop, value, offset, whole) => {
    const tokenIdx = offset + lead.length;
    const { literal, neighborhood } = enclosingLiteral(whole, tokenIdx);
    if (/print[:-]/.test(literal) || /\bprint:/.test(neighborhood)) return full;
    const tag = enclosingTag(whole, tokenIdx);
    const ctx = { literal, tag, isControl: CONTROL_TAGS.has(tag) };
    const tier = mapValue(prop, value, ctx);
    if (!tier) return full;
    count += 1;
    return `${lead}${prefix}${prop}-${tier}`;
  });

  // 3) 중복 반응형 토큰 정리 (한 줄짜리 클래스 문자열에 한정)
  next = next.replace(/(["'`])([^"'`\n]*?)\1/g, (full, q, body) => {
    if (!/-t[1-5]\b/.test(body)) return full;
    const deduped = dedupe(body);
    if (deduped === body) return full;
    return `${q}${deduped.replace(/ {2,}/g, ' ')}${q}`;
  });

  if (next !== src) {
    totalReplacements += count;
    changedFiles.push(`${rel} (${count})`);
    if (!DRY) fs.writeFileSync(file, next);
  }
}

console.log(`${DRY ? '[dry] ' : ''}변환 ${totalReplacements}건 · 파일 ${changedFiles.length}개`);
for (const f of changedFiles) console.log('  ' + f);

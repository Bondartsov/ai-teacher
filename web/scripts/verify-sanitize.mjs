#!/usr/bin/env node
/**
 * verify:sanitize — статический контракт безопасности markdown.
 *
 * Гарантирует, что в веб-приложении ровно один санитизированный рендерер
 * markdown и что в него нельзя подмешать второй (встроенное превью MDEditor,
 * raw HTML, dangerouslySetInnerHTML).
 *
 * Зависимости — только node:fs / node:path / node:url.
 * При нарушении печатает список проблем и завершается кодом 1.
 */

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = path.join(webRoot, 'src');

const problems = [];

function read(relPath) {
  try {
    return readFileSync(path.join(srcRoot, relPath), 'utf8');
  } catch {
    problems.push(`${relPath}: файл не найден`);
    return null;
  }
}

function collectSources(dir, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSources(abs, acc);
      continue;
    }
    if (/\.(?:tsx?|jsx?|mjs)$/.test(entry.name)) acc.push(abs);
  }
  return acc;
}

// (а) Markdown.tsx — единственный рендерер и обязательная санитизация.
const markdown = read('components/Markdown.tsx');
if (markdown !== null) {
  const markdownChecks = [
    ['не найден rehypeSanitize', /rehypeSanitize/.test(markdown)],
    ['не найден skipHtml (raw HTML должен отбрасываться)', /skipHtml/.test(markdown)],
    ['rehype-raw запрещён', !/rehype[-_]?raw/i.test(markdown)],
    ['dangerouslySetInnerHTML запрещён', !markdown.includes('dangerouslySetInnerHTML')],
  ];
  for (const [message, ok] of markdownChecks) {
    if (!ok) problems.push(`components/Markdown.tsx: ${message}`);
  }
}

// (б) Никакого dangerouslySetInnerHTML во всём web/src.
const files = collectSources(srcRoot);
for (const abs of files) {
  const rel = path.relative(srcRoot, abs).replaceAll('\\', '/');
  if (rel === 'components/Markdown.tsx') continue;
  if (readFileSync(abs, 'utf8').includes('dangerouslySetInnerHTML')) {
    problems.push(`${rel}: dangerouslySetInnerHTML запрещён вне components/Markdown.tsx`);
  }
}

// (в) Тексты квиза рендерятся общим <Markdown>, а не как сырые строки.
const quiz = read('components/Quiz.tsx');
if (quiz !== null) {
  const quizChecks = [
    ['вопрос', /<Markdown[^>]*\bsource=\{question\.q\}/s],
    ['вариант/пункт', /<Markdown[^>]*\bsource=\{option\}/s],
    ['подсказка', /<Markdown[^>]*\bsource=\{question\.hint\}/s],
  ];
  for (const [what, pattern] of quizChecks) {
    if (!pattern.test(quiz)) {
      problems.push(`components/Quiz.tsx: текст «${what}» должен рендериться через <Markdown source={…}>`);
    }
  }
}

// (г) В редакторе узла нет второго превью MDEditor.
const editor = read('admin/NodeEditor.tsx');
if (editor !== null) {
  const editorChecks = [
    ['MDEditor должен использовать preview="edit" (только редактор)', /preview="edit"/.test(editor)],
    ['встроенное превью MDEditor (preview="live"|"preview") запрещено', !/preview="(?:live|preview)"/.test(editor)],
    ['тулбар не должен включать codeLive/codePreview', !/\bcodeLive\b|\bcodePreview\b/.test(editor)],
    ['второй рендерер MarkdownPreview запрещён', !/MarkdownPreview|react-markdown-preview/.test(editor)],
  ];
  for (const [message, ok] of editorChecks) {
    if (!ok) problems.push(`admin/NodeEditor.tsx: ${message}`);
  }
}

if (problems.length > 0) {
  console.error('[verify:sanitize] FAIL — нарушен контракт безопасности markdown:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log(
  `[verify:sanitize] OK — один санитизированный рендерер markdown; проверено исходников: ${files.length}.`,
);

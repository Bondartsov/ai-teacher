// @vitest-environment jsdom

/**
 * Smoke-тест компонента Markdown.
 *
 * Проверяет два контракта:
 * 1) GFM-разметка (жирный текст, ссылки, таблицы) действительно рендерится;
 * 2) опасная разметка (`<script>`, `onerror`, `javascript:`) не попадает в DOM:
 *    raw HTML отбрасывается `skipHtml`, а rehype-sanitize вырезает опасные
 *    протоколы и атрибуты.
 *
 * Окружение `jsdom` включено docblock'ом выше: в vitest 5 опции
 * `environmentMatchGlobs` нет, docblock — поддерживаемый способ.
 */

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Markdown } from './Markdown';

afterEach(cleanup);

const SOURCE = [
  '**жирный** и [ссылка](https://example.com)',
  '',
  '| A | B |',
  '| - | - |',
  '| 1 | 2 |',
  '',
  '<script>window.__xss = true;</script>',
  '<img src="x" onerror="window.__xss = true">',
  '',
  '[опасная ссылка](javascript:window.__xss = true)',
].join('\n');

describe('Markdown', () => {
  it('выполняется в окружении jsdom', () => {
    expect(typeof window).toBe('object');
    expect(typeof document).toBe('object');
  });

  it('рендерит GFM: жирный текст, ссылку и таблицу', () => {
    const { container } = render(<Markdown source={SOURCE} />);

    const strong = container.querySelector('strong');
    expect(strong?.textContent).toBe('жирный');

    const link = container.querySelector<HTMLAnchorElement>('a[href="https://example.com"]');
    expect(link).not.toBeNull();
    expect(link?.textContent).toBe('ссылка');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');

    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    expect(table?.querySelectorAll('th')).toHaveLength(2);
    expect(table?.querySelectorAll('td')).toHaveLength(2);
  });

  it('не пропускает опасную разметку в DOM', () => {
    const { container } = render(<Markdown source={SOURCE} />);

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('[onerror]')).toBeNull();

    const javascriptHrefs = [...container.querySelectorAll('a')]
      .map((anchor) => anchor.getAttribute('href') ?? '')
      .filter((href) => /^javascript:/i.test(href));
    expect(javascriptHrefs).toEqual([]);
    expect(container.innerHTML.toLowerCase()).not.toContain('onerror');

    expect((window as unknown as { __xss?: boolean }).__xss).toBeUndefined();
  });

  it('собирает ссылку и вырезает опасный HTML из её текста', () => {
    const { container } = render(
      <Markdown source={'[клик <img src=x onerror=alert(1)>](https://example.com)'} />,
    );

    // Ссылка действительно распарсена, а не потеряна вместе с HTML-меткой.
    const link = container.querySelector<HTMLAnchorElement>('a[href="https://example.com"]');
    expect(link).not.toBeNull();
    expect(link?.textContent?.trim()).toBe('клик');

    // Опасный тег и его атрибут в DOM не попали.
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[onerror]')).toBeNull();
    expect(container.innerHTML.toLowerCase()).not.toContain('<img');
    expect(container.innerHTML.toLowerCase()).not.toContain('onerror');
  });

  it('inline-режим рендерит markdown в span и сохраняет санитизацию', () => {
    const { container } = render(
      <Markdown
        inline
        source={'**жирный** [ссылка](https://example.com) <script>window.__xss = true;</script>'}
      />,
    );

    const root = container.querySelector('span.md-body--inline');
    expect(root).not.toBeNull();
    expect(container.querySelector('div')).toBeNull();
    expect(container.querySelector('p')).toBeNull();

    expect(root?.querySelector('strong')?.textContent).toBe('жирный');
    expect(root?.querySelector('a')?.getAttribute('href')).toBe('https://example.com');

    expect(container.querySelector('script')).toBeNull();
    expect((window as unknown as { __xss?: boolean }).__xss).toBeUndefined();
  });
});

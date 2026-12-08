import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import { memo, useMemo } from 'react';

/**
 * Санитизация markdown.
 * - raw HTML не рендерится: включён skipHtml, плагин raw не подключён;
 * - rehype-sanitize снят с дефолтной схемы, расширен только подсветкой кода;
 * - ссылки: http/https/mailto, внешние — rel=noopener noreferrer;
 * - javascript:, data: и прочие протоколы вырезаются схемой.
 */
const sanitizeSchema = {
  ...defaultSchema,
  protocols: {
    ...defaultSchema.protocols,
    href: ['http', 'https', 'mailto'],
    src: ['http', 'https'],
  },
  attributes: {
    ...defaultSchema.attributes,
    code: [...(defaultSchema.attributes?.code ?? []), 'className'],
    span: [...(defaultSchema.attributes?.span ?? []), 'className'],
    a: [...(defaultSchema.attributes?.a ?? []), 'target', 'rel'],
  },
};

interface MarkdownProps {
  source: string;
  className?: string;
  emptyText?: string;
  /**
   * Inline-режим для коротких текстов (вопросы/варианты/подсказки квиза):
   * корень и абзацы рендерятся `<span>`, чтобы markdown не ломал фразовую
   * вёрстку (legend/label), а блоковые отступы снимает `md-body--inline`.
   */
  inline?: boolean;
}

/**
 * Единственный рендерер markdown в приложении: и публичная страница, и превью
 * в админке, и тексты квиза используют этот компонент и эту санитизацию.
 *
 * `memo` важен для квиза: при выборе ответа перерисовывается весь список, но
 * текст вопроса/вариантов не меняется — повторный парсинг markdown не нужен.
 */
export const Markdown = memo(function Markdown({
  source,
  className = '',
  emptyText,
  inline = false,
}: MarkdownProps) {
  const content = source?.trim() ?? '';
  const plugins = useMemo(
    () =>
      [
        [rehypeHighlight, { detect: false, ignoreMissing: true }],
        [rehypeSanitize, sanitizeSchema],
      ] as const,
    [],
  );

  const components = useMemo<Components>(
    () => ({
      a: ({ href, children, ...props }) => {
        const external = typeof href === 'string' && /^https?:\/\//i.test(href);
        return (
          <a
            {...props}
            href={href}
            target={external ? '_blank' : undefined}
            rel={external ? 'noopener noreferrer' : undefined}
          >
            {children}
          </a>
        );
      },
      img: ({ src, alt, ...props }) => (
        <img {...props} src={src} alt={alt ?? ''} loading="lazy" decoding="async" />
      ),
      ...(inline
        ? {
            // В inline-режиме абзац не должен создавать блок внутри span/legend.
            p: ({ children }) => <span>{children}</span>,
          }
        : {}),
    }),
    [inline],
  );

  if (!content) {
    if (!emptyText) return null;
    return inline ? (
      <span className="text-sm italic text-faint">{emptyText}</span>
    ) : (
      <p className="text-sm italic text-faint">{emptyText}</p>
    );
  }

  const wrapperClass = `md-body${inline ? ' md-body--inline' : ''} ${className}`.trim();
  const Wrapper = inline ? 'span' : 'div';

  return (
    <Wrapper className={wrapperClass}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={plugins as unknown as Parameters<typeof ReactMarkdown>[0]['rehypePlugins']}
        skipHtml
        components={components}
      >
        {content}
      </ReactMarkdown>
    </Wrapper>
  );
});

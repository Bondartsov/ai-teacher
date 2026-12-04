import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import { useMemo } from 'react';

/**
 * Санитизация markdown.
 * - raw HTML не рендерится (skipHtml), rehype-raw не подключён;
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
}

export function Markdown({ source, className = '', emptyText }: MarkdownProps) {
  const content = source?.trim() ?? '';
  const plugins = useMemo(
    () =>
      [
        [rehypeHighlight, { detect: false, ignoreMissing: true }],
        [rehypeSanitize, sanitizeSchema],
      ] as const,
    [],
  );

  if (!content) {
    return emptyText ? <p className="text-sm italic text-faint">{emptyText}</p> : null;
  }

  return (
    <div className={`md-body ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={plugins as unknown as Parameters<typeof ReactMarkdown>[0]['rehypePlugins']}
        skipHtml
        components={{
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
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

/**
 * Markdown — renders assistant/user message content as GitHub-flavored markdown.
 *
 * Layout safety:
 *  - All content is wrapped in a `prose-chat` container with `overflow-x-auto`
 *    so wide code blocks scroll horizontally instead of pushing the sidebar or
 *    blowing out the flex layout.
 *  - `break-words` + `overflow-wrap: anywhere` on text ensures long URLs /
 *    unbroken strings wrap rather than overflow.
 *  - Code blocks get a scrollable, max-height container so giant pastes don't
 *    dominate the viewport.
 *  - During streaming, partial markdown is still rendered (react-markdown is
 *    resilient to incomplete fences).
 */

import { memo, type ComponentPropsWithoutRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '@/lib/utils';

type MarkdownProps = {
  content: string;
  className?: string;
};

/**
 * react-markdown v9+ no longer passes an `inline` prop to `code`. Block code
 * is wrapped in a `pre` element, so we override `pre` to render the scrollable
 * container and let `code` handle only inline styling.
 */

/** Custom component overrides for react-markdown — scoped + safe. */
const components: ComponentPropsWithoutRef<typeof ReactMarkdown>['components'] = {
  // Force links to open safely and not break layout.
  a: ({ children, href, ...rest }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary underline underline-offset-2 hover:no-underline break-words"
      {...rest}
    >
      {children}
    </a>
  ),
  // Block code container — scrollable, max-height, bordered.
  pre: ({ children, ...rest }) => (
    <div className="my-2 overflow-x-auto rounded-lg border bg-muted/50">
      <div className="max-h-[28rem] overflow-y-auto">
        <pre className="p-3 text-xs leading-relaxed" {...rest}>
          {children}
        </pre>
      </div>
    </div>
  ),
  // Inline code (block code is inside `pre` above) — muted pill.
  code: ({ children, className, ...rest }) => (
    <code
      className={cn(
        'rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground/90',
        'break-words [overflow-wrap:anywhere]',
        className,
      )}
      {...rest}
    >
      {children}
    </code>
  ),
  // Tables — wrap in scrollable container so wide tables don't overflow.
  table: ({ children, ...rest }) => (
    <div className="my-2 overflow-x-auto">
      <table
        className="w-full border-collapse text-xs [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_th]:font-semibold"
        {...rest}
      >
        {children}
      </table>
    </div>
  ),
  // Lists — tight spacing.
  ul: ({ children, ...rest }) => (
    <ul className="my-1.5 list-disc space-y-1 pl-5" {...rest}>
      {children}
    </ul>
  ),
  ol: ({ children, ...rest }) => (
    <ol className="my-1.5 list-decimal space-y-1 pl-5" {...rest}>
      {children}
    </ol>
  ),
  // Headings — compact, don't dominate chat.
  h1: ({ children, ...rest }) => (
    <h1 className="mb-1 mt-2 text-base font-semibold first:mt-0" {...rest}>
      {children}
    </h1>
  ),
  h2: ({ children, ...rest }) => (
    <h2 className="mb-1 mt-2 text-sm font-semibold first:mt-0" {...rest}>
      {children}
    </h2>
  ),
  h3: ({ children, ...rest }) => (
    <h3 className="mb-1 mt-1.5 text-sm font-medium first:mt-0" {...rest}>
      {children}
    </h3>
  ),
  // Blockquotes — left border accent.
  blockquote: ({ children, ...rest }) => (
    <blockquote
      className="my-2 border-l-2 border-border pl-3 italic text-muted-foreground"
      {...rest}
    >
      {children}
    </blockquote>
  ),
  // Paragraphs — tight spacing, break long words.
  p: ({ children, ...rest }) => (
    <p className="my-1.5 first:mt-0 last:mb-0 leading-relaxed [overflow-wrap:anywhere]" {...rest}>
      {children}
    </p>
  ),
  // Horizontal rule — subtle.
  hr: (props) => <hr className="my-3 border-border" {...props} />,
};

export const Markdown = memo(function Markdown({ content, className }: MarkdownProps) {
  return (
    <div
      className={cn(
        'prose-chat text-sm leading-relaxed [overflow-wrap:anywhere] break-words',
        className,
      )}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
});

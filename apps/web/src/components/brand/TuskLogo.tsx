/**
 * TuskLogo — the app's custom brand mark.
 *
 * A filled elephant-tusk silhouette (Flask-icon-inspired): a thick rounded
 * base on the left tapering to a sharp point curving up-right. Combines the
 * product name ("Tusk") with a distinctive, ownable shape. Rendered inline
 * as SVG so it inherits color and scales crisply at any size.
 *
 * The mark has no background chip — it is a standalone tusk that uses
 * `currentColor`, so set the text color on the element or via `className`
 * (e.g. `text-white` for the sidebar, `text-primary` for brand-teal usage).
 */

import { cn } from '@/lib/utils';

export interface TuskLogoProps {
  className?: string;
  /** Accessible label; set to empty string for decorative logos next to a text wordmark. */
  title?: string;
}

// Filled tusk silhouette: thick rounded base -> outer convex curve to tip ->
// inner concave curve back to base -> small curve rounding the base -> close.
const TUSK_PATH = 'M6 24 Q13 19 27 5 Q16 9 6 20 Q6 22 6 24 Z';

export function TuskLogo({ className, title = 'Tusk' }: TuskLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      fill="none"
      role={title ? 'img' : 'presentation'}
      aria-label={title || undefined}
      className={cn('h-7 w-7', className)}
    >
      <path fill="currentColor" d={TUSK_PATH} />
    </svg>
  );
}

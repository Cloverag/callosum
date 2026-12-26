/** The Meridian mark: a globe and the line of reference the product is named for. */
export function MeridianMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className={className} aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3c3.4 2.5 3.4 15.5 0 18" />
      <line x1="3" y1="12" x2="21" y2="12" opacity="0.5" />
    </svg>
  );
}

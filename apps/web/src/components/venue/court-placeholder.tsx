/** Stands in for a missing photo: an empty court seen from above. */
export function CourtPlaceholder({ label }: { label?: string }) {
  return (
    <svg
      viewBox="0 0 120 80"
      preserveAspectRatio="xMidYMid slice"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className="size-full bg-court-cover"
    >
      <g fill="none" className="stroke-line" strokeWidth="0.8">
        <path d="M18 18h84v44H18zM18 23h84M18 57h84M48 18v44M72 18v44M18 40h30M72 40h30" />
        <path d="M60 14v52" className="stroke-ink" />
      </g>
    </svg>
  );
}

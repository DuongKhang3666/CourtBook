/** A page that has nothing to show but a message: not found, no access, something broke. */
export function PageMessage({
  title,
  children,
  actions,
}: {
  title: string;
  children: React.ReactNode;
  /** Buttons and links that lead somewhere useful */
  actions: React.ReactNode;
}) {
  return (
    <div className="flex max-w-prose flex-col items-start gap-3">
      <h1 className="type-page-title">{title}</h1>
      <p>{children}</p>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

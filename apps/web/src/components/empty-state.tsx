/** Nothing to show: says why and what to do next (spec 12.6). */
export function EmptyState({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-input p-4 sm:p-6">
      <p className="max-w-prose">{children}</p>
      {action}
    </div>
  );
}

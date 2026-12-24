// Columns drawn with plain boxes: two simple charts do not justify a chart library. The drawing
// is for the eyes only; the same numbers are in a table below it.
import { cn } from 'cn';

export type Column = {
  key: string;
  /** Under the axis, written for some columns only */
  tick: string;
  /** In words, for the table */
  name: string;
  text: string;
  /** Null when there is nothing to measure */
  value: number | null;
};

/** From this many columns on they keep a width of their own and the chart scrolls sideways. */
const DENSE = 62;

export function ColumnChart({
  title,
  nameHeading,
  valueHeading,
  columns,
  top,
  formatTick,
  tickEvery,
}: {
  title: string;
  nameHeading: string;
  valueHeading: string;
  columns: Column[];
  /** The value of a column that fills the height */
  top: number;
  formatTick: (value: number) => string;
  tickEvery: number;
}) {
  const dense = columns.length > DENSE;

  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <h2 className="type-section-title">{title}</h2>
      <div className="flex gap-2 rounded-lg border border-court-cover bg-card p-3">
        <div
          aria-hidden="true"
          className="type-numeric flex h-48 shrink-0 flex-col justify-between text-right text-muted-foreground"
        >
          <span className="-translate-y-1/2">{formatTick(top)}</span>
          <span>{formatTick(top / 2)}</span>
          <span className="translate-y-1/2">{formatTick(0)}</span>
        </div>
        <div
          // Only a chart that scrolls needs to be reached by the keyboard
          {...(dense && {
            tabIndex: 0,
            role: 'group',
            'aria-label': `${title}: cuộn ngang để xem hết, số liệu có trong bảng bên dưới`,
          })}
          className={cn('min-w-0 flex-1', dense && 'overflow-x-auto')}
        >
          <div aria-hidden="true" style={dense ? { minWidth: columns.length * 4 } : undefined}>
            <div className="flex h-48 items-end border-y border-court-cover bg-linear-to-t from-transparent from-50% via-court-cover via-50% to-transparent to-[calc(50%+1px)]">
              {columns.map((column) => (
                <div
                  key={column.key}
                  title={`${column.name}: ${column.text}`}
                  className={cn('flex h-full min-w-0 flex-1 items-end', dense ? 'pr-px' : 'px-px')}
                >
                  {column.value === null ? (
                    <div className="h-full w-full bg-hatch" />
                  ) : (
                    column.value > 0 && (
                      <div
                        data-column
                        className="min-h-0.5 w-full bg-court-badminton"
                        style={{ height: `${Math.min(column.value / top, 1) * 100}%` }}
                      />
                    )
                  )}
                </div>
              ))}
            </div>
            <div className="type-numeric flex h-6 text-muted-foreground">
              {columns.map((column, index) => (
                <div key={column.key} className="relative min-w-0 flex-1">
                  {/* Not so close to the end that the text would stick out */}
                  {index % tickEvery === 0 && columns.length - index >= tickEvery / 2 && (
                    <span className="absolute top-1 left-0 whitespace-nowrap">{column.tick}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center font-medium text-primary">
          Bảng số liệu: {title.toLowerCase()}
        </summary>
        <table className="w-full max-w-md border-collapse bg-card tabular-nums">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr>
              <th scope="col" className="border-b border-court-cover p-2 text-left">
                {nameHeading}
              </th>
              <th scope="col" className="border-b border-court-cover p-2 text-right">
                {valueHeading}
              </th>
            </tr>
          </thead>
          <tbody>
            {columns.map((column) => (
              <tr key={column.key}>
                <th scope="row" className="border-b border-court-cover p-2 text-left font-normal">
                  {column.name}
                </th>
                <td className="border-b border-court-cover p-2 text-right">{column.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

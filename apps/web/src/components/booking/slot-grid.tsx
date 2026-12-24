'use client';

// A grid of time slots following the WAI-ARIA grid pattern: Tab enters it once, the arrow keys
// move, Enter or Space picks. It knows nothing about bookings: what a cell shows, says and does
// comes from outside, so the owner calendar can use it too.
import { cn } from 'cn';
import { useEffect, useRef, useState } from 'react';

export type GridCell = {
  /** Stays the same across refreshes, so that focus stays on the same time */
  key: string;
  /** The whole description, read by screen readers */
  label: string;
  content?: React.ReactNode;
  className?: string;
  selected?: boolean;
  /** Can be focused and read, but picking it only explains why not */
  disabled?: boolean;
  onActivate: () => void;
};

export type GridRow = {
  key: string;
  header: React.ReactNode;
  /** One entry per column. Null where there is nothing, such as before opening time. */
  cells: (GridCell | null)[];
};

type Position = { row: number; column: number };

/** The next cell in one direction, skipping the holes. */
function step(rows: GridRow[], from: Position, down: number, right: number): Position | null {
  let { row, column } = from;
  for (;;) {
    row += down;
    column += right;
    const cells = rows[row]?.cells;
    if (!cells || column < 0 || column >= cells.length) return null;
    if (cells[column]) return { row, column };
  }
}

export function SlotGrid({
  label,
  corner,
  columns,
  rows,
  rowHeaderWidth,
  columnWidth,
  preferredKey,
  scrollToColumn,
  scrollResetKey,
  onEscape,
}: {
  label: string;
  corner: React.ReactNode;
  columns: { key: string; header: React.ReactNode }[];
  rows: GridRow[];
  rowHeaderWidth: string;
  /** Fixed width of each column, the grid then scrolls sideways. Without it the grid fits. */
  columnWidth?: string;
  /** The cell that Tab reaches before the user has moved inside the grid */
  preferredKey?: string;
  /** Scrolls sideways to this column when `scrollResetKey` changes, not on every refresh */
  scrollToColumn?: number;
  scrollResetKey?: string;
  onEscape?: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  const keys = rows.flatMap((row) => row.cells.flatMap((cell) => (cell ? [cell.key] : [])));
  const tabKey = [focusedKey, preferredKey].find((key) => key && keys.includes(key)) ?? keys[0];

  useEffect(() => {
    const box = scroller.current;
    const header = box?.querySelector<HTMLElement>('thead th');
    const column = box?.querySelectorAll<HTMLElement>('thead th')[(scrollToColumn ?? 0) + 1];
    if (box && header && column) box.scrollLeft = column.offsetLeft - header.offsetWidth;
    // Only when the grid shows something new, so a refresh does not move it under the finger
  }, [scrollResetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  function onKeyDown(event: React.KeyboardEvent<HTMLTableElement>) {
    if (event.key === 'Escape') return onEscape?.();
    const key = (event.target as HTMLElement).dataset.key;
    const row = rows.findIndex((item) => item.cells.some((cell) => cell?.key === key));
    if (row < 0) return;
    const from = { row, column: rows[row]!.cells.findIndex((cell) => cell?.key === key) };

    const edge = (rowIndex: number, direction: 1 | -1) => {
      const before = direction === 1 ? -1 : columns.length;
      return step(rows, { row: rowIndex, column: before }, 0, direction);
    };
    const moves: Record<string, () => Position | null> = {
      ArrowUp: () => step(rows, from, -1, 0),
      ArrowDown: () => step(rows, from, 1, 0),
      ArrowLeft: () => step(rows, from, 0, -1),
      ArrowRight: () => step(rows, from, 0, 1),
      Home: () => edge(event.ctrlKey ? 0 : from.row, 1),
      End: () => edge(event.ctrlKey ? rows.length - 1 : from.row, -1),
    };
    const move = moves[event.key];
    if (!move) return;
    // Otherwise the arrow keys would scroll the page as well
    event.preventDefault();
    const to = move();
    if (!to) return;
    const target = rows[to.row]!.cells[to.column]!.key;
    scroller.current?.querySelector<HTMLElement>(`[data-key="${target}"]`)?.focus();
  }

  return (
    <div
      ref={scroller}
      className="overflow-x-auto border border-court-cover bg-line"
      // Keeps a focused cell out from under the fixed first column
      style={{ scrollPaddingLeft: rowHeaderWidth }}
    >
      <table
        role="grid"
        aria-label={label}
        aria-multiselectable="true"
        onKeyDown={onKeyDown}
        className="table-fixed border-separate border-spacing-0"
        style={{
          width: columnWidth
            ? `calc(${rowHeaderWidth} + ${columns.length} * ${columnWidth})`
            : '100%',
        }}
      >
        <colgroup>
          <col style={{ width: rowHeaderWidth }} />
          {columns.map((column) => (
            <col key={column.key} style={{ width: columnWidth }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="type-caption sticky left-0 z-30 bg-line font-normal">
              {corner}
            </th>
            {columns.map((column) => (
              <th key={column.key} scope="col" className="type-numeric py-1">
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row" className="sticky left-0 z-30 bg-line px-1 text-left font-medium">
                {row.header}
              </th>
              {row.cells.map((cell, index) =>
                cell ? (
                  <td key={cell.key} aria-selected={cell.selected ?? false} className="p-0">
                    <button
                      type="button"
                      data-slot-cell=""
                      data-key={cell.key}
                      tabIndex={cell.key === tabKey ? 0 : -1}
                      aria-label={cell.label}
                      aria-disabled={cell.disabled || undefined}
                      onClick={cell.onActivate}
                      onFocus={() => setFocusedKey(cell.key)}
                      className={cn(
                        // The scroll margin keeps a focused cell above the booking bar
                        'type-numeric relative flex w-full scroll-mb-64 items-center justify-center focus-visible:z-20 aria-disabled:cursor-default',
                        cell.className,
                      )}
                    >
                      {cell.content}
                    </button>
                  </td>
                ) : (
                  <td key={columns[index]!.key} />
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

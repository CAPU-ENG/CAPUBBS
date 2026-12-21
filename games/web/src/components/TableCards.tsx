import { useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';

const GAP = 8;
const MAX_WIDTH = 150;

/**
 * tableRows splits the played cards into full rows of `cols`; the leftover
 * cards, if any, lead on the first row.
 */
export function tableRows(count: number, cols = 2): number[] {
  if (count <= 0) return [];
  const rest = count % cols;
  const rows: number[] = rest ? [rest] : [];
  for (let i = 0; i < Math.floor(count / cols); i++) rows.push(cols);
  return rows;
}

export interface TableFit {
  cols: number;
  /** Card width in pixels, 0 until the area has been measured. */
  width: number;
}

/**
 * fitTable picks two or three cards per row, whichever lets the cards be
 * bigger while every card still fits in the area without scrolling.
 */
export function fitTable(count: number, width: number, height: number): TableFit {
  let best: TableFit = { cols: 2, width: 0 };
  if (count <= 0 || width <= 0 || height <= 0) return best;
  for (const cols of [2, 3]) {
    const rows = tableRows(count, cols).length;
    const byWidth = (width - (cols - 1) * GAP) / cols;
    const byHeight = ((height - (rows - 1) * GAP) / rows) * (2 / 3);
    const size = Math.floor(Math.min(byWidth, byHeight, MAX_WIDTH));
    if (size > best.width) best = { cols, width: size };
  }
  return best;
}

/** useTableFit measures the card area and keeps the fit up to date. */
export function useTableFit(ref: RefObject<HTMLElement | null>, count: number): TableFit {
  const [box, setBox] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setBox({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return fitTable(count, box.width, box.height);
}

interface LayoutProps<T> {
  items: T[];
  fit?: TableFit;
  render: (item: T, index: number) => ReactNode;
}

export default function TableLayout<T>({ items, fit, render }: LayoutProps<T>) {
  const cols = fit?.cols ?? 2;
  const style = fit?.width ? ({ '--card-w': `${fit.width}px` } as React.CSSProperties) : undefined;
  const rows: T[][] = [];
  let start = 0;
  for (const size of tableRows(items.length, cols)) {
    rows.push(items.slice(start, start + size));
    start += size;
  }
  let index = 0;
  return (
    <div className="table-rows" style={style}>
      {rows.map((row, rowIndex) => (
        <div className="table-row" key={rowIndex}>
          {row.map((item) => render(item, index++))}
        </div>
      ))}
    </div>
  );
}

import type { ReactNode } from 'react';

/**
 * tableRows lays the played cards out in centred rows, so the table reads the
 * same way it would in front of you.
 */
export function tableRows(count: number): number[] {
  switch (count) {
    case 1:
      return [1];
    case 2:
      return [2];
    case 3:
      return [1, 2];
    case 4:
      return [2, 2];
    case 5:
      return [2, 3];
    case 6:
      return [3, 3];
    case 7:
      return [2, 3, 2];
    case 8:
      return [3, 2, 3];
    case 9:
      return [3, 3, 3];
    case 10:
      return [3, 4, 3];
    default: {
      const rows: number[] = [];
      for (let left = count; left > 0; left -= 4) rows.push(Math.min(4, left));
      return rows;
    }
  }
}

export function splitRows<T>(items: T[]): T[][] {
  const rows: T[][] = [];
  let index = 0;
  for (const size of tableRows(items.length)) {
    rows.push(items.slice(index, index + size));
    index += size;
  }
  return rows;
}

export default function TableLayout<T>({ items, render }: { items: T[]; render: (item: T, index: number) => ReactNode }) {
  let index = 0;
  return (
    <div className="table-rows">
      {splitRows(items).map((row, rowIndex) => (
        <div className="table-row" key={rowIndex}>
          {row.map((item) => render(item, index++))}
        </div>
      ))}
    </div>
  );
}

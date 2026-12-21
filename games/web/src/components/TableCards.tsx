import type { ReactNode } from 'react';

/**
 * tableRows lays the played cards out two to a row so each one is big enough
 * to study; with an odd count the single card leads on the first row.
 */
export function tableRows(count: number): number[] {
  if (count <= 0) return [];
  const rows: number[] = count % 2 === 1 ? [1] : [];
  for (let left = count - (count % 2); left > 0; left -= 2) rows.push(2);
  return rows;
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

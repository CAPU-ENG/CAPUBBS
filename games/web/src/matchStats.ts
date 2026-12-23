import type { TurnView } from './api';

export interface Honour {
  id: string;
  /** Reads on from a name: “ID 猜中了 3 次”. */
  text: (value: number) => string;
  /** One value per seat. */
  values: number[];
}

/** Counts, over the whole match, what each seat did. Honours nobody earned are left out. */
export function matchHonours(history: TurnView[], seats: number): Honour[] {
  const zero = () => Array<number>(seats).fill(0);
  const found = zero(); // turns in which a listener named the storyteller's card
  const foundBy = zero(); // listeners who found a storyteller's card
  const decoyed = zero(); // votes a listener's own card drew away
  const told = zero(); // turns told that some, not all, listeners saw through
  const fooled = zero(); // turns in which a listener named only decoys
  const best = zero(); // most points in a single turn
  const encores = zero();

  for (const turn of history) {
    turn.deltas.forEach((points, seat) => (best[seat] = Math.max(best[seat], points)));
    if (turn.encore === 'approved') encores[turn.storyteller]++;
    if (turn.outcome === 'partial') told[turn.storyteller]++;
    const hits = new Set(turn.table.find((card) => card.isStory)?.voters);
    hits.forEach((voter) => found[voter]++);
    new Set(turn.table.flatMap((card) => card.voters ?? [])).forEach((voter) => {
      if (!hits.has(voter)) fooled[voter]++;
    });
    for (const card of turn.table) {
      const voters = card.voters ?? [];
      if (card.owner !== undefined) (card.isStory ? foundBy : decoyed)[card.owner] += voters.length;
    }
  }

  return [
    { id: 'found', text: (n: number) => `猜中了 ${n} 次`, values: found },
    { id: 'foundBy', text: (n: number) => `被猜中了 ${n} 次`, values: foundBy },
    { id: 'decoyed', text: (n: number) => `仿写成功了 ${n} 次`, values: decoyed },
    { id: 'told', text: (n: number) => `说书成功了 ${n} 次`, values: told },
    { id: 'fooled', text: (n: number) => `猜错了 ${n} 次`, values: fooled },
    { id: 'best', text: (n: number) => `单回合最高得了 ${n} 分`, values: best },
    { id: 'encores', text: (n: number) => `加戏了 ${n} 次`, values: encores },
  ].filter((honour) => Math.max(...honour.values) > 0);
}

/** Running totals per seat; index 0 is the start, index n the score after turn n. */
export function scoreCurves(history: TurnView[], seats: number): number[][] {
  return Array.from({ length: seats }, (_, seat) => {
    let total = 0;
    return [0, ...history.map((turn) => (total += turn.deltas[seat] ?? 0))];
  });
}

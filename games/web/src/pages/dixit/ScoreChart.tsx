import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import Avatar from '../../components/Avatar';

export interface ChartPlayer {
  username: string;
  avatar?: string;
  bot?: boolean;
}

interface Props {
  players: ChartPlayer[];
  /** Running totals per player, starting at 0. */
  curves: number[][];
  selected: number;
  onSelect: (player: number) => void;
}

const FACE = 24;
const FACE_GAP = 2;
const LEFT = 26;
const RIGHT = FACE + 18;
const TOP = FACE / 2 + 2;
const BOTTOM = 24;

function niceStep(max: number) {
  return [1, 2, 5, 10, 20, 50, 100].find((step) => max / step <= 5) ?? 200;
}

/** Spreads the faces at the line ends so that none covers another. */
function spread(ys: number[], top: number, bottom: number) {
  const pitch = FACE + FACE_GAP;
  const order = ys.map((_, i) => i).sort((a, b) => ys[a] - ys[b] || a - b);
  const out = [...ys];
  order.forEach((player, k) => (out[player] = Math.max(ys[player], k ? out[order[k - 1]] + pitch : top)));
  [...order].reverse().forEach((player, k, list) => {
    out[player] = Math.min(out[player], k ? out[list[k - 1]] - pitch : bottom);
  });
  return out;
}

/**
 * Everyone's running score. Ten hues cannot be told apart, so one player's
 * line is coloured and the rest stay grey; the faces at the ends say whose is
 * whose and choose the coloured one.
 */
export default function ScoreChart({ players, curves, selected, onSelect }: Props) {
  const box = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(340);
  const [turn, setTurn] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth || 340);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const turns = Math.max(1, (curves[0]?.length ?? 1) - 1);
  const plot = Math.max(180, players.length * (FACE + FACE_GAP));
  const height = TOP + plot + BOTTOM;
  const max = Math.max(1, ...curves.flat());
  const step = niceStep(max);
  const ceiling = Math.ceil(max / step) * step;
  const x = (i: number) => LEFT + (i / turns) * (width - LEFT - RIGHT);
  const y = (score: number) => TOP + plot * (1 - score / ceiling);
  const path = (curve: number[]) => curve.map((score, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(score).toFixed(1)}`).join('');
  const ends = curves.map((curve) => y(curve[curve.length - 1]));
  const faces = spread(ends, TOP, TOP + plot);
  const every = Math.ceil(turns / 8);

  const mine = curves[selected] ?? [0];
  const at = Math.min(turn ?? turns, mine.length - 1);
  const gain = at > 0 ? mine[at] - mine[at - 1] : 0;
  const track = (event: PointerEvent<SVGSVGElement>) => {
    const left = event.currentTarget.getBoundingClientRect().left;
    const i = Math.round(((event.clientX - left - LEFT) / (width - LEFT - RIGHT)) * turns);
    setTurn(Math.min(turns, Math.max(0, i)));
  };

  return (
    <div className="score-chart">
      <p className="chart-readout">
        <strong>{players[selected]?.username}</strong>
        <span>第 {at} 回合</span>
        <span>{mine[at]} 分{gain > 0 && `（+${gain}）`}</span>
      </p>
      <div className="chart-box" ref={box} style={{ height }}>
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="分数曲线"
          onPointerDown={track}
          onPointerMove={track}
          onPointerLeave={() => setTurn(null)}
        >
          {Array.from({ length: ceiling / step + 1 }, (_, i) => i * step).map((score) => (
            <g key={score}>
              <line className="chart-grid" x1={LEFT} x2={width - RIGHT} y1={y(score)} y2={y(score)} />
              <text className="chart-tick" x={LEFT - 6} y={y(score)} textAnchor="end" dominantBaseline="middle">{score}</text>
            </g>
          ))}
          {Array.from({ length: turns + 1 }, (_, i) => i)
            .filter((i) => i % every === 0)
            .map((i) => (
              <text className="chart-tick" key={i} x={x(i)} y={height - 6} textAnchor="middle">{i}</text>
            ))}
          {curves.map((curve, i) => (i === selected ? null : <path className="chart-line" key={i} d={path(curve)} />))}
          {faces.map((face, i) => (
            <line className="chart-lead" key={i} x1={x(turns)} y1={ends[i]} x2={width - FACE - 2} y2={face} />
          ))}
          {curves[selected] && <path className="chart-line on" d={path(curves[selected])} />}
          {turn !== null && <line className="chart-cross" x1={x(at)} x2={x(at)} y1={TOP} y2={TOP + plot} />}
          <circle className="chart-dot" cx={x(at)} cy={y(mine[at])} r="5" />
        </svg>
        {players.map((p, i) => (
          <button
            key={p.username}
            className={`chart-face${i === selected ? ' on' : ''}`}
            style={{ top: faces[i] - FACE / 2 }}
            aria-label={p.username}
            aria-pressed={i === selected}
            onClick={() => onSelect(i)}
          >
            <Avatar username={p.username} avatar={p.avatar} bot={p.bot} size={FACE} />
          </button>
        ))}
      </div>
    </div>
  );
}

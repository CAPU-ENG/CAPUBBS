import { useEffect, useRef, type ReactNode } from 'react';
import type { Card } from '../api';

export interface ViewerItem {
  card: Card;
  caption?: ReactNode;
  selectable?: boolean;
  selected?: boolean;
}

interface Props {
  items: ViewerItem[];
  index: number;
  onIndex: (index: number) => void;
  onToggle?: (card: Card) => void;
  onClose: () => void;
}

export default function CardViewer({ items, index, onIndex, onToggle, onClose }: Props) {
  const item = items[index];
  const touchX = useRef<number | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
      if (e.key === 'ArrowRight' && index < items.length - 1) onIndex(index + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, items.length, onClose, onIndex]);

  if (!item) return null;

  return (
    <div
      className="viewer"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchX.current === null) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        touchX.current = null;
        if (dx > 50 && index > 0) onIndex(index - 1);
        if (dx < -50 && index < items.length - 1) onIndex(index + 1);
      }}
    >
      <div className="viewer-body" onClick={(e) => e.stopPropagation()}>
        <img className="viewer-img" src={item.card.src} alt="" draggable={false} />
        {item.caption && <div className="viewer-caption">{item.caption}</div>}
        <div className="viewer-actions">
          <button className="btn ghost-light" disabled={index === 0} onClick={() => onIndex(index - 1)} aria-label="上一张">‹</button>
          {item.selectable && onToggle ? (
            <button className={`btn ${item.selected ? '' : 'primary'}`} onClick={() => onToggle(item.card)}>
              {item.selected ? '取消选择' : '选择'}
            </button>
          ) : (
            <span className="viewer-count">{index + 1} / {items.length}</span>
          )}
          <button className="btn ghost-light" disabled={index === items.length - 1} onClick={() => onIndex(index + 1)} aria-label="下一张">›</button>
        </div>
      </div>
      <button className="viewer-close" aria-label="关闭" onClick={onClose}>×</button>
    </div>
  );
}

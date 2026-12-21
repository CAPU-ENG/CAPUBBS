import { DIXIT_RULES } from '../rules';

export default function RulesSheet({ onClose }: { onClose: () => void }) {
  return (
    <div className="overlay sheet-overlay" onClick={onClose}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label="游戏规则" onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2 className="panel-title">游戏规则</h2>
          <button className="icon-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>
        {DIXIT_RULES.map((section) => (
          <section className="rule-block" key={section.title}>
            <h3 className="rule-title">{section.title}</h3>
            <ul className="rule-list">
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
      </section>
    </div>
  );
}

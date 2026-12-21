interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

export default function Stepper({ label, value, min, max, step = 1, unit = '', disabled, onChange }: Props) {
  return (
    <div className="setting-row">
      <span className="setting-label">{label}</span>
      {disabled ? (
        <span className="setting-value">{value}{unit}</span>
      ) : (
        <span className="stepper">
          <button className="stepper-btn" aria-label={`减少${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}>−</button>
          <span className="stepper-value">{value}{unit}</span>
          <button className="stepper-btn" aria-label={`增加${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}>+</button>
        </span>
      )}
    </div>
  );
}

interface ToggleProps {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}

export function Toggle({ label, checked, disabled, onChange }: ToggleProps) {
  return (
    <div className="setting-row">
      <span className="setting-label">{label}</span>
      {disabled ? (
        <span className="setting-value">{checked ? '开' : '关'}</span>
      ) : (
        <button
          className={`switch ${checked ? 'on' : ''}`}
          role="switch"
          aria-checked={checked}
          aria-label={label}
          onClick={() => onChange(!checked)}
        >
          <span className="switch-knob" />
        </button>
      )}
    </div>
  );
}

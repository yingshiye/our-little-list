export function Segments<Value extends string>({ label, choices, current, busy, onChange }: {
  label: string;
  choices: Record<Value, string>;
  current?: Value;
  busy?: boolean;
  onChange: (value: Value, trigger: HTMLButtonElement) => void;
}) {
  return <div className="quick-edit-segments" role="group" aria-label={label}>
    {(Object.keys(choices) as Value[]).map(value => <button key={value} type="button" disabled={busy}
      aria-pressed={current === value} onClick={event => onChange(value, event.currentTarget)}>{choices[value]}</button>)}
  </div>;
}

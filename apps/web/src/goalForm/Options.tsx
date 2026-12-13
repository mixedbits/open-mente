/** A list of choices, one picked: each with its label and a line about it. */
export function Options<T extends string>({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: T;
  options: { value: T; label: string; hint: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="options" role="radiogroup">
      {options.map((o) => (
        <label key={o.value} className={`option ${value === o.value ? "selected" : ""}`}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          <span className="dot" aria-hidden="true" />
          <span className="option-label">{o.label}</span>
          <span className="option-hint">{o.hint}</span>
        </label>
      ))}
    </div>
  );
}

import type { PracticeItem } from "../api.ts";

/** "C3H8" → C₃H₈ with real subscripts. */
function Formula({ f }: { f: string }) {
  return (
    <span className="formula">
      {f.split(/(\d+)/).map((part, i) => (/^\d+$/.test(part) ? <sub key={i}>{part}</sub> : <span key={i}>{part}</span>))}
    </span>
  );
}

/** Balance an equation: one small number box in front of each substance. */
export function EquationInput({ item, value, onChange, disabled }: { item: PracticeItem; value: string[]; onChange: (v: string[]) => void; disabled: boolean }) {
  const species = [...(item.reactants ?? []), ...(item.products ?? [])];
  const nR = item.reactants?.length ?? 0;
  return (
    <div className="equation" aria-label="Balance the equation">
      {species.map((f, i) => (
        <span key={`${f}-${i}`} className="term">
          {i > 0 && <span className="op">{i === nR ? "→" : "+"}</span>}
          <input
            className="coef"
            inputMode="numeric"
            aria-label={`Coefficient for ${f}`}
            value={value[i] ?? ""}
            disabled={disabled}
            onChange={(e) => onChange(species.map((_, j) => (j === i ? e.target.value.replace(/\D/g, "").slice(0, 3) : (value[j] ?? ""))))}
          />
          <Formula f={f} />
        </span>
      ))}
    </div>
  );
}

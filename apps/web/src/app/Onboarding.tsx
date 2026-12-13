import type { ReactNode } from "react";
import type { View } from "./views.ts";

const STEPS = ["Connect a model", "About you", "First goal"];

export function Brand() {
  return (
    <div className="brand">
      <img src="/logo.svg" alt="" />
      <span>OpenMente</span>
    </div>
  );
}

function stepClass(i: number, current: number): string {
  if (i === current) return "current";
  if (i < current) return "done";
  return "";
}

function Stepper({ current }: { current: number }) {
  return (
    <ol className="stepper" aria-label="Setup progress">
      {STEPS.map((label, i) => (
        <li key={label} className={stepClass(i, current)} aria-current={i === current ? "step" : undefined}>
          <span className="n">{i < current ? "✓" : i + 1}</span>
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}

export function Onboarding({ step, children }: { step?: number; children: ReactNode }) {
  return (
    <main className="onboarding">
      <div className="onboarding-top">
        <Brand />
        {step !== undefined && <Stepper current={step} />}
      </div>
      {children}
    </main>
  );
}

/** Which setup step a page is (its place in the stepper), if it is one. */
export function onboardingStep(view: View): number | undefined {
  if (view === "connect") return 0;
  if (view === "profile") return 1;
  if (view === "goal-new") return 2;
  return undefined;
}

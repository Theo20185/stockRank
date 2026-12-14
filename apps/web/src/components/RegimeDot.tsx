/**
 * Tiny market-regime state indicator for the "Market" section tab, so
 * the risk-on/risk-off answer is visible from every screen without
 * opening the page. The dot itself is decorative (aria-hidden); the
 * state rides into the tab's accessible name through visually-hidden
 * text, so it is never conveyed by color alone. Renders nothing when
 * the state is unknown (artifact missing or insufficient data) — the
 * tab then reads plain "Market".
 */

export type RegimeDotProps = {
  state: "risk-on" | "risk-off" | null;
};

export function RegimeDot({ state }: RegimeDotProps) {
  if (state === null) return null;
  const on = state === "risk-on";
  return (
    <>
      <span
        className={`regime-dot ${on ? "regime-dot--on" : "regime-dot--off"}`}
        aria-hidden="true"
      />
      <span className="visually-hidden">{on ? "Risk On" : "Risk Off"}</span>
    </>
  );
}

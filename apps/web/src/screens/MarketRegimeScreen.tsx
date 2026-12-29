import type { MarketRegimeArtifact } from "@stockrank/core";
import {
  computeMarketRegime,
  pctDistance,
  MARKET_REGIME_INDEX_SYMBOL,
  MARKET_REGIME_LOOKBACK,
} from "@stockrank/core";
import { AppHeader } from "../components/AppHeader.js";
import { RegimeDot } from "../components/RegimeDot.js";
import { formatPrice } from "../lib/format.js";

export type MarketRegimeScreenProps = {
  /** null = sidecar missing/unreadable → plain unavailable message. */
  artifact: MarketRegimeArtifact | null;
  onSelectTab: (tab: "composite" | "portfolio" | "regime") => void;
};

/** Signed percentage, always carrying its sign: "+1.93%" / "-0.40%". */
function signedPct(value: number): string {
  const fixed = value.toFixed(2);
  return value >= 0 ? `+${fixed}%` : `${fixed}%`;
}

function formatInstant(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString();
}

function SectionTabs({
  onSelectTab,
  regimeState,
}: {
  onSelectTab: MarketRegimeScreenProps["onSelectTab"];
  regimeState: "risk-on" | "risk-off" | null;
}) {
  return (
    <nav className="app__tabs" aria-label="Sections">
      <button type="button" aria-pressed={false} onClick={() => onSelectTab("composite")}>
        Composite
      </button>
      <button type="button" aria-pressed={false} onClick={() => onSelectTab("portfolio")}>
        Portfolio
      </button>
      <button type="button" aria-pressed={true} onClick={() => onSelectTab("regime")}>
        Market
        <RegimeDot state={regimeState} />
      </button>
    </nav>
  );
}

export function MarketRegimeScreen({
  artifact,
  onSelectTab,
}: MarketRegimeScreenProps) {
  if (!artifact) {
    return (
      <div className="screen screen--regime">
        <AppHeader title="Market Regime" />
        <SectionTabs onSelectTab={onSelectTab} regimeState={null} />
        <section className="regime">
          <p role="status">
            Market regime data is not available yet. It is produced by the
            data refresh (<code>npm run market-regime</code>) and committed
            under <code>public/data/market-regime.json</code>.
          </p>
        </section>
      </div>
    );
  }

  const signal = computeMarketRegime(artifact.closes);
  const subtitle = `${artifact.symbol} · retrieved ${formatInstant(artifact.retrievedAt)}`;

  if (signal.state === "insufficient-data") {
    return (
      <div className="screen screen--regime">
        <AppHeader title="Market Regime" subtitle={subtitle} />
        <SectionTabs onSelectTab={onSelectTab} regimeState={null} />
        <section className="regime">
          <p role="status">
            Signal unavailable: only {signal.completedCloses} of the{" "}
            {signal.required} daily closes needed for the{" "}
            {MARKET_REGIME_LOOKBACK}-day average are present.
          </p>
        </section>
      </div>
    );
  }

  const riskOn = signal.state === "risk-on";
  const currentDistance =
    artifact.currentPrice !== null && artifact.currentPrice > 0
      ? signedPct(pctDistance(artifact.currentPrice, signal.movingAverage))
      : null;

  return (
    <div className="screen screen--regime">
      <AppHeader title="Market Regime" subtitle={subtitle} />
      <SectionTabs onSelectTab={onSelectTab} regimeState={signal.state} />

      <section className="regime" aria-label="Market regime signal">
        <div className="regime__status">
          <span
            className={`regime__chip ${riskOn ? "regime__chip--on" : "regime__chip--off"}`}
          >
            {riskOn ? "Risk On" : "Risk Off"}
          </span>
          <span className="regime__distance" aria-label="Last close vs 200-day average">
            {signedPct(signal.distancePct)}
          </span>
          <span className="regime__distance-label">
            last close vs {MARKET_REGIME_LOOKBACK}-day average
          </span>
        </div>

        <p className="regime__action">
          {riskOn
            ? "Hold SPXL (3× daily S&P 500)"
            : "Hold BIL or another near-risk-free investment (T-bills, money market)"}
        </p>

        <div className="regime__guidance">
          <p className="regime__rule">
            {riskOn
              ? "When Risk Off: BIL or another near-risk-free investment (T-bills, money market)."
              : "When Risk On: SPXL (3× daily S&P 500)."}
          </p>
          <p className="regime__rule-note">
            The signal flips Risk On after a daily close of{" "}
            {MARKET_REGIME_INDEX_SYMBOL} more than 0.5% above its{" "}
            {MARKET_REGIME_LOOKBACK}-day average, and Risk Off after a close
            more than 0.5% below it; between those levels the state holds. A
            change is acted on the next trading day.
          </p>
        </div>

        <div className="regime__stats">
          <div className="regime__stat" role="group" aria-label="Current price">
            <span className="regime__stat-label">Current price</span>
            <span className="regime__stat-value">
              {formatPrice(artifact.currentPrice)}
            </span>
            <span className="regime__stat-sub">
              as of {formatInstant(artifact.currentPriceTime)}
            </span>
            {currentDistance !== null && (
              <span className="regime__stat-sub">
                {currentDistance} vs average (informational — the intraday
                price does not set the signal)
              </span>
            )}
          </div>
          <div className="regime__stat" role="group" aria-label="Last close">
            <span className="regime__stat-label">Last close</span>
            <span className="regime__stat-value">
              {formatPrice(signal.lastClose)}
            </span>
            <span className="regime__stat-sub">{signal.lastCloseDate}</span>
          </div>
          <div className="regime__stat" role="group" aria-label="200-day average">
            <span className="regime__stat-label">
              {MARKET_REGIME_LOOKBACK}-day average
            </span>
            <span className="regime__stat-value">
              {formatPrice(signal.movingAverage)}
            </span>
            <span className="regime__stat-sub">
              simple mean of the last {MARKET_REGIME_LOOKBACK} completed closes
            </span>
          </div>
          <div className="regime__stat" role="group" aria-label="Enter above">
            <span className="regime__stat-label">Enter above</span>
            <span className="regime__stat-value">
              {formatPrice(signal.entryClose)}
            </span>
            <span className="regime__stat-sub">
              a next completed close above this flips to Risk On
            </span>
          </div>
          <div className="regime__stat" role="group" aria-label="Exit below">
            <span className="regime__stat-label">Exit below</span>
            <span className="regime__stat-value">
              {formatPrice(signal.exitClose)}
            </span>
            <span className="regime__stat-sub">
              a next completed close below this flips to Risk Off
            </span>
          </div>
        </div>

        <p className="regime__disclaimer">
          Display-only indicator based on a backtested rule — not investment
          advice.
        </p>
      </section>
    </div>
  );
}

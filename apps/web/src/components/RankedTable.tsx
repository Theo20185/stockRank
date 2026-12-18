import { useMemo, useState } from "react";
import type { RankedRow } from "@stockrank/ranking";
import {
  formatPercent,
  formatPrice,
  formatScore,
} from "../lib/format.js";
import { FairValueBar } from "./FairValueBar.js";
import { StockSignals } from "./StockSignals.js";

export type SortKey =
  | "universeRank"
  | "industryRank"
  | "composite"
  | "upside";

export type RankedTableProps = {
  rows: RankedRow[];
  selectedSymbol: string | null;
  onSelect: (symbol: string) => void;
};

const SORT_HEADERS: Array<{
  key: SortKey;
  label: string;
  shortLabel: string;
  defaultDesc: boolean;
}> = [
  { key: "universeRank", label: "Rank", shortLabel: "#", defaultDesc: false },
  { key: "industryRank", label: "Ind. #", shortLabel: "Ind.", defaultDesc: false },
  { key: "composite", label: "Composite", shortLabel: "Score", defaultDesc: true },
  { key: "upside", label: "Upside", shortLabel: "Upside", defaultDesc: true },
];

function upsideOf(row: RankedRow): number {
  // Headline upside is now computed against the conservative tail (p25)
  // rather than the median. Sentinel: rows with no fair value sort to
  // the bottom either direction.
  const v = row.fairValue?.upsideToP25Pct;
  return v === null || v === undefined ? -Infinity : v;
}

export function RankedTable({
  rows,
  selectedSymbol,
  onSelect,
}: RankedTableProps) {
  const [sortKey, setSortKey] = useState<SortKey>("universeRank");
  const [sortDesc, setSortDesc] = useState(false);

  const sorted = useMemo(() => {
    const out = [...rows];
    out.sort((a, b) => {
      const av = sortKey === "upside" ? upsideOf(a) : a[sortKey];
      const bv = sortKey === "upside" ? upsideOf(b) : b[sortKey];
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      return sortDesc ? -cmp : cmp;
    });
    return out;
  }, [rows, sortKey, sortDesc]);

  return (
    <div className="ranked-table-wrap">
      <table className="ranked-table" aria-label="Ranked stocks">
        <thead>
          <tr>
            {SORT_HEADERS.map((h) => (
              <th
                key={h.key}
                role="columnheader"
                aria-sort={
                  sortKey !== h.key
                    ? "none"
                    : sortDesc
                      ? "descending"
                      : "ascending"
                }
                className="num"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (sortKey === h.key) {
                      setSortDesc((d) => !d);
                    } else {
                      setSortKey(h.key);
                      setSortDesc(h.defaultDesc);
                    }
                  }}
                >
                  <span className="th-long">{h.label}</span>
                  <span className="th-short">{h.shortLabel}</span>
                  {sortKey === h.key && (
                    <span className="th-arrow" aria-hidden>
                      {sortDesc ? "▾" : "▴"}
                    </span>
                  )}
                </button>
              </th>
            ))}
            <th>Symbol · Price</th>
            <th className="ranked-table__signals-th">Signals</th>
            <th className="hide-mobile">Name</th>
            <th className="hide-mobile">Fair value</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => {
            const upside = row.fairValue?.upsideToP25Pct;
            return (
              <tr
                key={row.symbol}
                className={row.symbol === selectedSymbol ? "is-selected" : undefined}
                onClick={() => onSelect(row.symbol)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(row.symbol);
                  }
                }}
              >
                <td className="num">{row.universeRank}</td>
                <td className="num">{row.industryRank}</td>
                <td className="num">{formatScore(row.composite)}</td>
                <td className="num">
                  {upside === null || upside === undefined
                    ? "—"
                    : `${upside >= 0 ? "+" : ""}${formatPercent(upside, 0)}`}
                </td>
                <td className="ranked-table__symbol">
                  <span className="ranked-table__sym">{row.symbol}</span>
                  {row.negativeEquity && (
                    <span
                      className="ranked-table__chip"
                      title="Negative shareholders' equity from buybacks — ROIC and P/B are structurally null"
                    >
                      neg-eq
                    </span>
                  )}
                  <span className="ranked-table__price">{formatPrice(row.price)}</span>
                </td>
                <td className="ranked-table__signals">
                  <StockSignals trend={row.trend} fairValue={row.fairValue} />
                </td>
                <td className="hide-mobile">{row.name}</td>
                <td className="hide-mobile">
                  <FairValueBar fairValue={row.fairValue} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

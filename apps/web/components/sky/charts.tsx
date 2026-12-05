import type { ReactNode } from "react";
import { linePoints, niceMax, weekLabel, yTicks } from "./member-data";

// Two small charts for the member dashboard, drawn the way Sky 04 asks: flat, two series at most (the second dashed),
// grey structure, three y ticks, a fixed height, no motion. The drawing is aria-hidden: the text summary the caller
// puts under it is what a screen reader gets. Axis words are HTML around the SVG, so they never stretch with it.

const labelsAt = (weeks: string[]) => [0, 3, weeks.length - 1].filter((i, n, all) => i >= 0 && all.indexOf(i) === n).map((i) => weekLabel(weeks[i]));

function Frame({ top, xs, children }: { top: number; xs: string[]; children: ReactNode }) {
  return (
    <div className="sd-chart" aria-hidden="true">
      <div className="sd-chart__y">{yTicks(top).map((t) => <span key={t}>{t}</span>)}</div>
      <div className="sd-chart__plot">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          {[0, 50, 100].map((y) => <line key={y} className="g" x1="0" x2="100" y1={y} y2={y} />)}
          {children}
        </svg>
      </div>
      <div className="sd-chart__x">{xs.map((x) => <span key={x}>{x}</span>)}</div>
    </div>
  );
}

/** This period (solid) against the one before (dashed), over the same eight weeks. */
export function CompareLines({ now, before, nowWeeks }: { now: number[]; before: number[]; nowWeeks: string[] }) {
  const top = niceMax(Math.max(0, ...now, ...before));
  return (
    <Frame top={top} xs={labelsAt(nowWeeks)}>
      <polyline className="s2" points={linePoints(before, top)} />
      <polyline className="s1" points={linePoints(now, top)} />
    </Frame>
  );
}

/** One line with a pale fill under it: the running total. */
export function AreaTrend({ values, weeks }: { values: number[]; weeks: string[] }) {
  const top = niceMax(Math.max(0, ...values));
  const line = linePoints(values, top);
  return (
    <Frame top={top} xs={labelsAt(weeks)}>
      <polygon className="a" points={`0,100 ${line} 100,100`} />
      <polyline className="s1" points={line} />
    </Frame>
  );
}

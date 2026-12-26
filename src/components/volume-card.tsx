"use client";

import { useState } from "react";
import { HorizontalBarChart } from "@/components/charts";
import { toggleButton } from "@/components/styles";
import { formatDecimal } from "@/domain/format";
import {
  VOLUME_WINDOWS,
  volumeSummaryLabel,
  volumeWindowCaption,
  type VolumeWindow,
  type WeeklyVolume,
} from "@/domain/volume";

/**
 * Weekly working-set volume by primary muscle group on `/history` (#36, W4-14,
 * ADR-015): `This week | Last week | 4w avg` toggle above a pure SVG horizontal
 * bar chart with fixed anatomical row order.
 */
export function VolumeCard({ volume }: { volume: WeeklyVolume }) {
  const [window, setWindow] = useState<VolumeWindow>("this_week");
  const active = volume[window];

  return (
    <section id="volume" aria-labelledby="volume-heading" className="flex scroll-mt-4 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="volume-heading" className="text-lg font-semibold">
          Volume
        </h2>
        <div role="group" aria-label="Volume window" className="flex flex-wrap gap-1">
          {VOLUME_WINDOWS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={window === option.id}
              onClick={() => setWindow(option.id)}
              className={toggleButton}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
        {volumeWindowCaption(active)}
      </p>
      {active.totalSets === 0 ? (
        <p className="text-neutral-600 dark:text-neutral-400">No working sets in this window.</p>
      ) : (
        <HorizontalBarChart
          label={volumeSummaryLabel(active)}
          bars={active.rows.map((row) => ({
            label: row.group,
            value: row.sets,
            text: formatDecimal(row.sets),
          }))}
        />
      )}
    </section>
  );
}

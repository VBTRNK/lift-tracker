"use client";

import { useState, type ReactNode } from "react";
import { toggleButton } from "@/components/styles";

export interface LiftView {
  id: string;
  label?: string;
  title: string;
  summary: string | null;
  /** The graph and the dated log, drawn on the server. */
  content: ReactNode;
}

/**
 * One exercise's graph and log on `/history`. A bodyweight lift with both BW
 * and weighted sets switches between two (#20, ADR-015); the first opens.
 */
export function LiftProgress({ views }: { views: readonly LiftView[] }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const view = views.find((option) => option.id === chosen) ?? views[0];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{view.title}</h3>
          {views.length > 1 ? (
            <div role="group" aria-label="Series" className="flex flex-wrap gap-1">
              {views.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={option.id === view.id}
                  onClick={() => setChosen(option.id)}
                  className={toggleButton}
                >
                  {option.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {view.summary ? (
          <p className="text-sm text-neutral-700 tabular-nums dark:text-neutral-300">{view.summary}</p>
        ) : null}
      </div>
      {view.content}
    </div>
  );
}

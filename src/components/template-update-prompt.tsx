"use client";

import { useEffect, useRef, useState } from "react";
import { saveRoutineTemplate } from "@/app/actions/routines";
import { NavLink } from "@/components/nav-link";
import { useSession } from "@/components/session-gate";
import { buttonQuiet, buttonSecondary, errorText, noticeRule, part } from "@/components/styles";
import type { TemplateUpdatePromptData } from "@/lib/routines";

type Phase =
  | { kind: "prompt"; busy: boolean; error: string | null }
  | { kind: "updated"; revision: number; busy: boolean; error: string | null }
  | { kind: "undone" }
  | { kind: "conflict"; message: string }
  | { kind: "dismissed" };

/**
 * Inline post-workout template update prompt on live `/` (#33 part 2, W4-10,
 * Decision 8A). Never renders on `/offline`, never opens a modal, and never
 * touches finished workouts.
 */
export function TemplateUpdatePrompt({ prompt }: { prompt: TemplateUpdatePromptData }) {
  const session = useSession();
  const [phase, setPhase] = useState<Phase>({ kind: "prompt", busy: false, error: null });
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function applyUpdate() {
    if (phase.kind !== "prompt" || phase.busy || session.ended()) return;
    setPhase({ kind: "prompt", busy: true, error: null });

    let result: Awaited<ReturnType<typeof saveRoutineTemplate>> | undefined;
    try {
      result = await saveRoutineTemplate(
        prompt.routineKey,
        prompt.revision,
        prompt.nextTemplate,
        session.id,
      );
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;

    switch (result?.status) {
      case "saved":
        setPhase({ kind: "updated", revision: result.revision, busy: false, error: null });
        return;
      case "changed":
        setPhase({
          kind: "conflict",
          message: `${prompt.title} changed elsewhere. Nothing was overwritten.`,
        });
        return;
      case "deleted":
        setPhase({
          kind: "conflict",
          message: `${prompt.title} was deleted elsewhere. Nothing was overwritten.`,
        });
        return;
      case "denied":
        session.end();
        return;
      case "invalid":
        setPhase({
          kind: "conflict",
          message: `${prompt.title} couldn't be updated here. Edit it in Routines.`,
        });
        return;
      default:
        setPhase({
          kind: "prompt",
          busy: false,
          error: "Update not confirmed. Try again.",
        });
        return;
    }
  }

  async function applyUndo() {
    if (phase.kind !== "updated" || phase.busy || session.ended()) return;
    const currentRevision = phase.revision;
    setPhase({ kind: "updated", revision: currentRevision, busy: true, error: null });

    let result: Awaited<ReturnType<typeof saveRoutineTemplate>> | undefined;
    try {
      result = await saveRoutineTemplate(
        prompt.routineKey,
        currentRevision,
        prompt.previousTemplate,
        session.id,
      );
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;

    switch (result?.status) {
      case "saved":
        setPhase({ kind: "undone" });
        return;
      case "changed":
        setPhase({
          kind: "conflict",
          message: `${prompt.title} changed elsewhere. Nothing was overwritten.`,
        });
        return;
      case "deleted":
        setPhase({
          kind: "conflict",
          message: `${prompt.title} was deleted elsewhere. Nothing was overwritten.`,
        });
        return;
      case "denied":
        session.end();
        return;
      case "invalid":
        setPhase({
          kind: "conflict",
          message: `${prompt.title} couldn't be restored here. Edit it in Routines.`,
        });
        return;
      default:
        setPhase({
          kind: "updated",
          revision: currentRevision,
          busy: false,
          error: "Undo not confirmed. Try again.",
        });
        return;
    }
  }

  if (phase.kind === "dismissed") return null;

  if (phase.kind === "conflict") {
    return (
      <section
        aria-label="Template update"
        className={`flex flex-col gap-2 ${noticeRule}`}
      >
        <p role="alert" className="font-semibold wrap-anywhere">
          {phase.message}
        </p>
        <NavLink href="/routines" className={`${buttonQuiet} self-start`} pendingLabel="Opening routines…">
          Edit routines
        </NavLink>
      </section>
    );
  }

  if (phase.kind === "updated") {
    return (
      <section
        aria-label="Template update"
        className={`flex flex-col gap-2 ${part}`}
      >
        <p role="status" className="font-semibold wrap-anywhere">
          {prompt.title} updated
        </p>
        {phase.error ? (
          <p role="alert" className={`text-meta ${errorText}`}>
            {phase.error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <button
            type="button"
            className={`${buttonSecondary} min-w-[44px]`}
            disabled={phase.busy}
            onClick={() => void applyUndo()}
          >
            {phase.busy ? "Undoing…" : "Undo"}
          </button>
          <NavLink href="/routines" className={buttonQuiet} pendingLabel="Opening routines…">
            Edit routines
          </NavLink>
        </div>
      </section>
    );
  }

  if (phase.kind === "undone") {
    return (
      <section
        aria-label="Template update"
        className={`flex flex-col gap-2 ${part}`}
      >
        <p role="status" className="font-semibold wrap-anywhere">
          {prompt.title} restored
        </p>
        <NavLink href="/routines" className={`${buttonQuiet} self-start`} pendingLabel="Opening routines…">
          Edit routines
        </NavLink>
      </section>
    );
  }

  return (
    <section
      aria-label="Template update"
      className={`flex flex-col gap-2 ${part}`}
    >
      <p className="text-meta wrap-anywhere">
        <span className="font-semibold">{prompt.title}:</span> {prompt.summary.join(" · ")}
      </p>
      {phase.error ? (
        <p role="alert" className={`text-meta ${errorText}`}>
          {phase.error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <button
          type="button"
          className={`${buttonSecondary} max-w-full py-2 text-left wrap-anywhere`}
          disabled={phase.busy}
          onClick={() => void applyUpdate()}
        >
          {phase.busy ? "Updating…" : `Update ${prompt.title}`}
        </button>
        <button
          type="button"
          className={buttonQuiet}
          disabled={phase.busy}
          onClick={() => setPhase({ kind: "dismissed" })}
        >
          Keep template
        </button>
      </div>
    </section>
  );
}

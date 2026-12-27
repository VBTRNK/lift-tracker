"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { saveRoutineTemplate } from "@/app/actions/routines";
import { NavLink } from "@/components/nav-link";
import { useSession } from "@/components/session-gate";
import { buttonQuiet, buttonSecondary, errorText } from "@/components/styles";
import type { TemplateUpdatePromptData } from "@/lib/routines";

type Phase =
  | { kind: "prompt"; busy: boolean; error: string | null }
  | { kind: "updated"; revision: number; busy: boolean; error: string | null }
  | { kind: "undone" }
  | { kind: "conflict"; message: string };

/**
 * Inline post-workout template update prompt on live `/` (#33 part 2, W4-10,
 * Decision 8A): one line per change and one Update; ignoring it keeps the
 * routine. Never renders on `/offline`, never opens a modal, and never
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

  if (phase.kind === "prompt") {
    return (
      <Row
        error={phase.error}
        button={
          <button
            type="button"
            className={`${buttonSecondary} min-w-21`}
            // The visible word, and what it updates.
            aria-label={phase.busy ? undefined : `Update ${prompt.title}`}
            disabled={phase.busy}
            onClick={() => void applyUpdate()}
          >
            {phase.busy ? "Updating…" : "Update"}
          </button>
        }
      >
        <ul className="flex flex-col gap-1">
          {prompt.summary.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      </Row>
    );
  }

  if (phase.kind === "updated") {
    return (
      <Row
        error={phase.error}
        editRoutines
        button={
          <button
            type="button"
            className={`${buttonSecondary} min-w-21`}
            disabled={phase.busy}
            onClick={() => void applyUndo()}
          >
            {phase.busy ? "Undoing…" : "Undo"}
          </button>
        }
      >
        <p role="status">{prompt.title} updated</p>
      </Row>
    );
  }

  return (
    <Row editRoutines>
      {phase.kind === "undone" ? (
        <p role="status">{prompt.title} restored</p>
      ) : (
        <p role="alert" className="font-semibold">
          {phase.message}
        </p>
      )}
    </Row>
  );
}

function Row({
  children,
  button,
  error = null,
  editRoutines = false,
}: {
  children: ReactNode;
  button?: ReactNode;
  error?: string | null;
  editRoutines?: boolean;
}) {
  return (
    <section
      aria-label="Template update"
      className="grid min-h-[54px] grid-cols-[5rem_minmax(0,1fr)_auto] items-center py-1.5"
    >
      <span className="font-bold">Routine</span>
      <div className="wrap-anywhere">{children}</div>
      <div className="pl-3">{button}</div>
      {error ? (
        <p role="alert" className={`col-span-2 col-start-2 pt-1 text-meta ${errorText}`}>
          {error}
        </p>
      ) : null}
      {editRoutines ? (
        <div className="col-span-2 col-start-2">
          <NavLink href="/routines" className={buttonQuiet} pendingLabel="Opening routines…">
            Edit routines
          </NavLink>
        </div>
      ) : null}
    </section>
  );
}

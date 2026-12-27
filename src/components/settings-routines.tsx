"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  deleteRoutineTemplate,
  restoreDefaultRoutine,
  restoreDefaultRoutines,
  saveRoutineTemplate,
} from "@/app/actions/routines";
import { Icon } from "@/components/icon";
import { NavLink } from "@/components/nav-link";
import { useSession } from "@/components/session-gate";
import { buttonPrimary, buttonSecondary, errorText, heading } from "@/components/styles";
import { ConfirmPanel } from "@/components/ui";
import { itemKey, rotationNumbers } from "@/domain/routine-editor";
import {
  DEFAULT_ROUTINES,
  isDefaultRoutineKey,
  restIdsToClearOnReset,
  type Routine,
} from "@/domain/routines";
import { MAX_ROUTINE_TEMPLATES } from "@/domain/validate-routine";
import { clearRestDefaults } from "@/lib/draft-storage";
import type { RoutineReadItem } from "@/lib/routines";

const routineRow =
  "grid min-h-[54px] w-full grid-cols-[5rem_minmax(0,1fr)_auto] items-center border-t border-line py-2 text-left";

/**
 * Routine list in `/settings` (#85 S5b, Proposal 5): shows each routine's
 * place in the rotation (blank when outside it), `+ New routine` up to the
 * limit of 20, `Restore Workout A` / `Restore Workout B` when deleted, and
 * inline repair actions for any unreadable stored row.
 */
export function SettingsRoutines({
  userId,
  initialItems,
}: {
  userId: string;
  initialItems: RoutineReadItem[];
}) {
  const router = useRouter();
  const session = useSession();
  const items = initialItems;
  const [busyAction, setBusyAction] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [alert, setAlert] = useState<{ text: string; reload?: boolean } | null>(null);
  const [confirming, setConfirming] = useState<
    | null
    | { kind: "reset"; key: string; revision: number; title: string }
    | { kind: "delete"; key: string; revision: number; title: string }
    | { kind: "restore"; key: string; revision: number; title: string }
  >(null);
  const mounted = useRef(false);
  const alertRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!alert) return;
    alertRef.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
    alertRef.current?.focus({ preventScroll: true });
  }, [alert]);

  const busy = busyAction || refreshing;
  const rotNumbers = rotationNumbers(items);
  const missingDefaults = (["A", "B"] as const).filter(
    (defaultKey) => !items.some((item) => itemKey(item) === defaultKey),
  );
  const atLimit = items.length >= MAX_ROUTINE_TEMPLATES;

  async function performRestoreDefault(key: "A" | "B") {
    if (busy) return;
    setBusyAction(true);
    setAlert(null);
    setConfirming(null);

    let result: Awaited<ReturnType<typeof restoreDefaultRoutine>> | undefined;
    try {
      result = await restoreDefaultRoutine(key, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;
    setBusyAction(false);

    switch (result?.status) {
      case "saved":
        startRefresh(() => router.refresh());
        return;
      case "changed":
        setAlert({ text: "Routines changed elsewhere. Reload.", reload: true });
        return;
      case "denied":
        session.end();
        return;
      case "invalid":
        setAlert({ text: result.problems.join("; ") });
        return;
      default:
        setAlert({ text: "Restore not confirmed." });
        return;
    }
  }

  async function confirmReset(key: string, revision: number) {
    if (!isDefaultRoutineKey(key) || busy) return;
    const fallback = DEFAULT_ROUTINES[key];
    const stored = items.find((item) => itemKey(item) === key);
    const position =
      stored?.status === "ok"
        ? stored.routine.position
        : stored?.status === "invalid"
          ? stored.position
          : fallback.position;
    const inRotation =
      stored?.status === "ok"
        ? stored.routine.in_rotation
        : stored?.status === "invalid"
          ? stored.inRotation
          : fallback.in_rotation;
    const resetRoutine: Routine = { ...fallback, position, in_rotation: inRotation };

    setBusyAction(true);
    setAlert(null);
    setConfirming(null);

    let result: Awaited<ReturnType<typeof saveRoutineTemplate>> | undefined;
    try {
      result = await saveRoutineTemplate(key, revision, resetRoutine, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;
    setBusyAction(false);

    switch (result?.status) {
      case "saved":
        clearRestDefaults(userId, restIdsToClearOnReset(resetRoutine));
        startRefresh(() => router.refresh());
        return;
      case "changed":
        setAlert({ text: "This routine changed elsewhere. Reload.", reload: true });
        return;
      case "deleted":
        setAlert({ text: "This routine was deleted elsewhere. Reload.", reload: true });
        return;
      case "denied":
        session.end();
        return;
      default:
        setAlert({ text: "Reset not confirmed. Try again." });
        return;
    }
  }

  async function confirmDelete(key: string, revision: number) {
    if (busy) return;
    setBusyAction(true);
    setAlert(null);
    setConfirming(null);

    let result: Awaited<ReturnType<typeof deleteRoutineTemplate>> | undefined;
    try {
      result = await deleteRoutineTemplate(key, revision, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;
    setBusyAction(false);

    switch (result?.status) {
      case "deleted":
        startRefresh(() => router.refresh());
        return;
      case "last_routine":
        setAlert({ text: "Keep at least one routine." });
        return;
      case "changed":
        setAlert({ text: "This routine changed elsewhere. Reload.", reload: true });
        return;
      case "denied":
        session.end();
        return;
      default:
        setAlert({ text: "Delete not confirmed. Try again." });
        return;
    }
  }

  async function confirmRestoreDefaults(key: string, revision: number) {
    if (busy) return;
    setBusyAction(true);
    setAlert(null);
    setConfirming(null);

    let result: Awaited<ReturnType<typeof restoreDefaultRoutines>> | undefined;
    try {
      result = await restoreDefaultRoutines(key, revision, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;
    setBusyAction(false);

    switch (result?.status) {
      case "restored":
        startRefresh(() => router.refresh());
        return;
      case "changed":
        setAlert({ text: "Routines changed elsewhere. Reload.", reload: true });
        return;
      case "denied":
        session.end();
        return;
      default:
        setAlert({ text: "Restore not confirmed. Try again." });
        return;
    }
  }

  return (
    <section aria-labelledby="routines-heading" className="flex flex-col border-t-3 border-ink">
      <h2 id="routines-heading" className={`flex min-h-[46px] items-center ${heading}`}>
        Routines
      </h2>

      {alert ? (
        <div
          ref={alertRef}
          tabIndex={-1}
          role="alert"
          className="mb-3 flex flex-col gap-2 border-t-3 border-now pt-3 focus:outline-none"
        >
          <p className="font-semibold">{alert.text}</p>
          {alert.reload ? (
            <button
              type="button"
              className={`${buttonPrimary} self-start`}
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
          ) : null}
        </div>
      ) : null}

      <ul className="flex flex-col">
        {items.map((item) => {
          const key = itemKey(item);
          if (item.status === "invalid") {
            const canResetDefault = isDefaultRoutineKey(item.key);
            const canDelete = !canResetDefault && items.length >= 2;
            const isConfirmingThis = confirming !== null && confirming.key === item.key;
            return (
              <li key={key} className="flex flex-col gap-3 border-t-3 border-now py-3">
                <div className="flex flex-col gap-1">
                  <p className="font-semibold wrap-anywhere">{item.title}</p>
                  <p role="alert" className={`text-meta ${errorText}`}>
                    This routine couldn&apos;t be read.
                  </p>
                </div>
                {isConfirmingThis && confirming.kind === "reset" ? (
                  <ConfirmPanel
                    confirmLabel="Reset to default"
                    busy={busy}
                    onCancel={() => setConfirming(null)}
                    onConfirm={() => void confirmReset(item.key, item.revision)}
                  >
                    <p>Reset {item.title} to default?</p>
                    <p>
                      Restores the built-in title, exercises, sets, targets and rest. Keeps its order and
                      rotation setting.
                    </p>
                  </ConfirmPanel>
                ) : isConfirmingThis && confirming.kind === "delete" ? (
                  <ConfirmPanel
                    confirmLabel="Delete routine"
                    busy={busy}
                    onCancel={() => setConfirming(null)}
                    onConfirm={() => void confirmDelete(item.key, item.revision)}
                  >
                    <p>Delete {item.title}?</p>
                    <p>Past workouts stay in History.</p>
                  </ConfirmPanel>
                ) : isConfirmingThis && confirming.kind === "restore" ? (
                  <ConfirmPanel
                    confirmLabel="Restore defaults"
                    busy={busy}
                    onCancel={() => setConfirming(null)}
                    onConfirm={() => void confirmRestoreDefaults(item.key, item.revision)}
                  >
                    <p>Restore Workout A &amp; B defaults?</p>
                    <p>
                      Removes this unreadable routine and restores built-in defaults. Past workouts stay in
                      History.
                    </p>
                  </ConfirmPanel>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {canResetDefault ? (
                      <button
                        type="button"
                        className={buttonSecondary}
                        disabled={busy}
                        onClick={() =>
                          setConfirming({
                            kind: "reset",
                            key: item.key,
                            revision: item.revision,
                            title: item.title,
                          })
                        }
                      >
                        Reset to default…
                      </button>
                    ) : canDelete ? (
                      <button
                        type="button"
                        className={buttonSecondary}
                        disabled={busy}
                        onClick={() =>
                          setConfirming({
                            kind: "delete",
                            key: item.key,
                            revision: item.revision,
                            title: item.title,
                          })
                        }
                      >
                        Delete routine…
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={buttonSecondary}
                        disabled={busy}
                        onClick={() =>
                          setConfirming({
                            kind: "restore",
                            key: item.key,
                            revision: item.revision,
                            title: item.title,
                          })
                        }
                      >
                        Restore defaults…
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          }

          const { routine } = item;
          const rotNumber = rotNumbers.get(routine.key);
          const slotCount = routine.slots.length;
          return (
            <li key={key}>
              <NavLink
                href={`/routines?key=${encodeURIComponent(routine.key)}`}
                pendingLabel={`Opening ${routine.title}…`}
                className={routineRow}
              >
                <span className="font-bold tabular-nums">{rotNumber ?? ""}</span>
                <span className="wrap-anywhere">{routine.title}</span>
                <span className="flex items-center gap-2.5 pl-3 text-meta whitespace-nowrap text-muted">
                  {slotCount} {slotCount === 1 ? "exercise" : "exercises"}
                  <Icon name="forward" className="-mr-1 size-5" />
                </span>
              </NavLink>
            </li>
          );
        })}
      </ul>

      {atLimit ? (
        <button
          type="button"
          disabled
          className={`${routineRow} text-muted opacity-60`}
        >
          <span className="font-bold" aria-hidden="true">
            +
          </span>
          <span>New routine</span>
          <span className="flex justify-end">
            <Icon name="forward" className="-mr-1 size-5" />
          </span>
        </button>
      ) : (
        <NavLink
          href="/routines?key=new"
          pendingLabel="Opening new routine…"
          className={routineRow}
        >
          <span className="font-bold" aria-hidden="true">
            +
          </span>
          <span>New routine</span>
          <span className="flex justify-end text-muted">
            <Icon name="forward" className="-mr-1 size-5" />
          </span>
        </NavLink>
      )}

      {missingDefaults.map((defaultKey) => (
        <button
          key={defaultKey}
          type="button"
          className={`${routineRow} disabled:text-muted disabled:opacity-60`}
          disabled={busy || atLimit}
          onClick={() => void performRestoreDefault(defaultKey)}
        >
          <span />
          <span>Restore {DEFAULT_ROUTINES[defaultKey].title}</span>
          <span />
        </button>
      ))}
    </section>
  );
}

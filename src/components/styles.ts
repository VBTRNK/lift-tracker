// Shared Tailwind classes, importable from server and client components
// (ADR-016). Touch targets are at least 44 px (min-h-[44px]) and text sizes
// are in rem, so they grow with the phone's text size. The focus ring is in
// globals.css.

const button = "inline-flex items-center justify-center disabled:opacity-60";
/** The one main action. */
export const buttonPrimary = `${button} min-h-[48px] bg-now px-5 text-control font-bold text-on-now`;
/** The main action as a red bar across the screen, its words in the second column; for Home. */
export const buttonBar =
  "on-dark flex min-h-16 items-center justify-between gap-3 bg-now pr-4 pl-24 text-left text-subtitle font-bold text-on-now disabled:opacity-60";
/** A second action. */
export const buttonSecondary = `${button} min-h-[44px] bg-fill px-4 font-semibold`;
/** Confirms a delete or a discard, with the way back beside it. */
export const buttonDanger = `${button} min-h-[44px] bg-ink px-4 font-bold text-paper`;
/** Reads as a link; without a surface it lines up with the text around it. */
export const buttonQuiet = `${button} min-h-[44px] font-medium underline underline-offset-4`;
/** An icon without a surface. */
export const iconButton =
  "inline-flex size-11 shrink-0 items-center justify-center disabled:text-open disabled:opacity-55 aria-disabled:text-open aria-disabled:opacity-55";
/** A small step, such as −15 s. */
export const stepButton =
  "inline-flex min-h-[44px] w-16 items-center justify-center bg-fill text-meta font-semibold whitespace-nowrap tabular-nums disabled:text-open disabled:opacity-55 aria-disabled:text-open aria-disabled:opacity-55";

/** One switch for every either/or: `switchButton`s with `aria-pressed` side by side. */
export const switchGroup = "flex border border-ink";
export const switchButton =
  "min-h-[44px] min-w-[52px] grow border-ink px-2.5 font-medium not-first:border-l disabled:opacity-60 aria-pressed:bg-ink aria-pressed:font-bold aria-pressed:text-paper";
/** An on/off button on its own. */
export const toggleButton =
  "min-h-[44px] bg-fill px-3 font-medium disabled:opacity-60 aria-pressed:bg-ink aria-pressed:font-bold aria-pressed:text-paper";

export const field =
  "min-h-[44px] bg-fill px-2.5 placeholder:text-muted disabled:opacity-70 aria-invalid:inset-ring-2 aria-invalid:inset-ring-now";
export const numberField = `${field} min-w-0 text-right text-subtitle font-bold tabular-nums`;

/** A part of a page: a black rule above it, no box around it. */
export const part = "border-t-3 border-ink pt-3";
/** Something that went wrong or needs an answer first. */
export const noticeRule = "border-t-3 border-now pt-3";
export const errorText = "font-semibold text-now-text";
export const mutedText = "text-meta text-muted";
export const heading = "text-heading font-extrabold";

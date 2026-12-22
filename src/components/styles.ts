// Shared Tailwind classes, importable from server and client components.
// Touch targets are at least 44 px (min-h-[44px]) and sizes are
// in rem, so they grow with the phone's text size.
export const buttonPrimary =
  "inline-flex min-h-[48px] items-center justify-center rounded-lg bg-emerald-700 px-5 text-lg font-semibold text-white hover:bg-emerald-800 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-60 dark:hover:bg-emerald-800 dark:focus-visible:outline-emerald-400";
export const buttonSecondary =
  "inline-flex min-h-[44px] items-center justify-center rounded-lg border border-neutral-400 px-4 font-medium hover:bg-neutral-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-60 dark:border-neutral-600 dark:hover:bg-neutral-800 dark:focus-visible:outline-emerald-400";
export const buttonDanger =
  "inline-flex min-h-[44px] items-center justify-center rounded-lg bg-red-700 px-4 font-semibold text-white hover:bg-red-800 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-red-500 disabled:opacity-60";
export const buttonQuiet =
  "inline-flex min-h-[44px] items-center justify-center rounded-lg px-3 font-medium underline underline-offset-4 hover:bg-neutral-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-60 dark:hover:bg-neutral-800 dark:focus-visible:outline-emerald-400";
/** One of a group of `aria-pressed` buttons. */
export const toggleButton =
  "min-h-[44px] rounded-lg border border-neutral-400 px-3 font-medium aria-pressed:border-2 aria-pressed:border-emerald-700 aria-pressed:bg-emerald-50 focus-visible:outline-3 focus-visible:outline-emerald-500 dark:border-neutral-600 dark:aria-pressed:border-emerald-400 dark:aria-pressed:bg-emerald-950";

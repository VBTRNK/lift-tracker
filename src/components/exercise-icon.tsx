import { ICONS, type IconName, type IconShape } from "@/domain/exercise-icons";

/** An exercise's pictogram on a tinted tile. Decorative: the name beside it says what it is. */
export function ExerciseIcon({ name }: { name: IconName }) {
  const shape: IconShape = ICONS[name];
  return (
    <span
      aria-hidden="true"
      className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
    >
      <svg
        viewBox="0 0 32 32"
        className="size-9"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        focusable="false"
      >
        {shape.lines.map((d) => (
          <path key={d} d={d} />
        ))}
        {shape.dots?.map(([cx, cy, r]) => (
          <circle key={`d${cx},${cy}`} cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />
        ))}
        {shape.rings?.map(([cx, cy, r]) => (
          <circle key={`r${cx},${cy}`} cx={cx} cy={cy} r={r} />
        ))}
      </svg>
    </span>
  );
}

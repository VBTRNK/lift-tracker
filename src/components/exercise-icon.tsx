import { ICONS, type IconName, type IconShape } from "@/domain/exercise-icons";

/** An exercise's pictogram. Decorative: the name beside it says what it is. */
export function ExerciseIcon({ name, small = false }: { name: IconName; small?: boolean }) {
  const shape: IconShape = ICONS[name];
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${small ? "size-[34px]" : "size-11"}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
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
  );
}

// An invented Strong export covering every §7 case, in the columns and
// value shapes of a real export (header order, `Timezone` as a zone name
// with its offset, empty `Group` and `RPE`). Kept as a string, not a .csv
// file, because .gitignore keeps every CSV out of this public repo.
//
// Workout 1 (+01:00): a warm-up (W), set numbers out of file order, two
// loads, a rest timer; Pull Up at BW, +5 kg and a missing load; a timed
// treadmill entry with a distance; an unmapped label with an exercise note;
// workout notes repeated on every row.
// Workout 2 (+01:00, no bracketed abbreviation): Chest Dip (Assisted) at -0
// and -17.5; unqualified Chest Dip; seated and unqualified DB overhead press;
// a hundredths load.
// Workout 3 (+02:00, summer time): a note with a comma and quotes; Pull Up in
// two separate instances around another exercise.

const HEADER =
  "Date,Timezone,Workout,Workout Duration (s),Group,Exercise,Set,Weight (kg),Reps,RPE,Distance (m),Duration (s),Rest Timer (s),Workout Notes,Exercise Notes";

const W1 = "2025-03-03 18:00:00,Europe/Amsterdam (+01:00) [CET],Workout A,3600";
const W2 = "2025-03-05 19:30:00,Europe/Amsterdam (+01:00),Workout B,4200";
const W3 = "2025-04-07 07:15:00,Europe/Amsterdam (+02:00) [CEST],Morning,1800";
const NOTE1 = "Felt fine";
const NOTE3 = '"Short, ""easy"" one"';

export const SYNTHETIC_ROWS = [
  `${W1},,Incline Bench Press (Dumbbell),W,10,10,,,,,${NOTE1},`,
  `${W1},,Incline Bench Press (Dumbbell),2,22.5,9,,,,90,${NOTE1},`,
  `${W1},,Incline Bench Press (Dumbbell),1,22.5,10,,,,,${NOTE1},`,
  `${W1},,Incline Bench Press (Dumbbell),3,20,10,,,,,${NOTE1},`,
  `${W1},,Pull Up,1,0,10,,,,,${NOTE1},`,
  `${W1},,Pull Up,2,5,6,,,,,${NOTE1},`,
  `${W1},,Pull Up,3,,5,,,,,${NOTE1},`,
  `${W1},,Running (Treadmill),1,,,,1500,600,,${NOTE1},`,
  `${W1},,Mystery Move,1,12.5,8,,,,,${NOTE1},grip`,
  `${W2},,Chest Dip (Assisted),1,-0,12,,,,,,`,
  `${W2},,Chest Dip (Assisted),2,-17.5,10,,,,,,`,
  `${W2},,Chest Dip,1,75,12,,,,,,`,
  `${W2},,Chest Dip,2,75,11,8,,,,,`,
  `${W2},,Seated Overhead Press (Dumbbell),1,18,9,,,,,,`,
  `${W2},,Seated Overhead Press (Dumbbell),2,18,8,,,,,,`,
  `${W2},,Overhead Press (Dumbbell),1,16,8,,,,,,`,
  `${W2},,Lateral Raise (Dumbbell),1,6.25,15,,,,,,`,
  `${W3},,Pull Up,1,0,11,,,,,${NOTE3},`,
  `${W3},,Incline Bench Press (Dumbbell),1,21,8,,,,,${NOTE3},`,
  `${W3},,Pull Up,1,0,9,,,,,${NOTE3},`,
];

export function syntheticCsv(rows: readonly string[] = SYNTHETIC_ROWS): string {
  return [HEADER, ...rows].join("\r\n") + "\r\n";
}

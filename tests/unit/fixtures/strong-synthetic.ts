// An invented Strong export covering every §7 case. Kept as a string, not a
// .csv file, because .gitignore keeps every CSV out of this public repo.
//
// Workout 1 (+01:00): a warm-up (W), set numbers out of file order, two
// loads; Pull Up at BW, +5 kg and a missing load; a timed treadmill entry; an unmapped
// label with a set note; workout notes repeated on every row.
// Workout 2 (+01:00): Chest Dip (Assisted) at -0 and -17.5; unqualified
// Chest Dip; seated and unqualified DB overhead press; a hundredths load.
// Workout 3 (+02:00, summer time): a note with a comma and quotes; Pull Up in
// two separate instances around another exercise.

const HEADER =
  "Date,Timezone,Workout Name,Workout Duration (s),Exercise Name,Set Order,Weight (kg),Reps,Seconds,Distance (m),Notes,Workout Notes,RPE";

const W1 = "2025-03-03 18:00:00,+01:00,Workout A,3600";
const W2 = "2025-03-05 19:30:00,+01:00,Workout B,4200";
const W3 = "2025-04-07 07:15:00,+02:00,Morning,1800";
const NOTE1 = "Felt fine";
const NOTE3 = '"Short, ""easy"" one"';

export const SYNTHETIC_ROWS = [
  `${W1},Incline Bench Press (Dumbbell),W,10,10,0,,,${NOTE1},`,
  `${W1},Incline Bench Press (Dumbbell),2,22.5,9,0,,,${NOTE1},`,
  `${W1},Incline Bench Press (Dumbbell),1,22.5,10,0,,,${NOTE1},`,
  `${W1},Incline Bench Press (Dumbbell),3,20,10,0,,,${NOTE1},`,
  `${W1},Pull Up,1,0,10,0,,,${NOTE1},`,
  `${W1},Pull Up,2,5,6,0,,,${NOTE1},`,
  `${W1},Pull Up,3,,5,0,,,${NOTE1},`,
  `${W1},Running (Treadmill),1,0,0,600,1500,,${NOTE1},`,
  `${W1},Mystery Move,1,12.5,8,0,,grip,${NOTE1},`,
  `${W2},Chest Dip (Assisted),1,-0,12,0,,,,`,
  `${W2},Chest Dip (Assisted),2,-17.5,10,0,,,,`,
  `${W2},Chest Dip,1,75,12,0,,,,`,
  `${W2},Chest Dip,2,75,11,0,,,,8`,
  `${W2},Seated Overhead Press (Dumbbell),1,18,9,0,,,,`,
  `${W2},Seated Overhead Press (Dumbbell),2,18,8,0,,,,`,
  `${W2},Overhead Press (Dumbbell),1,16,8,0,,,,`,
  `${W2},Lateral Raise (Dumbbell),1,6.25,15,0,,,,`,
  `${W3},Pull Up,1,0,11,0,,,${NOTE3},`,
  `${W3},Incline Bench Press (Dumbbell),1,21,8,0,,,${NOTE3},`,
  `${W3},Pull Up,1,0,9,0,,,${NOTE3},`,
];

export function syntheticCsv(rows: readonly string[] = SYNTHETIC_ROWS): string {
  return [HEADER, ...rows].join("\r\n") + "\r\n";
}

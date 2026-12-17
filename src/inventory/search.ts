import type { BodyType, Vehicle } from "@/generated/prisma/client";
import { carMake } from "@/leads/car-makes";

type Kinds = BodyType[] | null;

/** The kinds of car that a word means, or null for a word that every car answers to: "used cars for sale". */
const KINDS: [words: string, kinds: Kinds][] = [
  ["used preowned pre owned for sale car vehicle", null],
  ["truck pickup", ["TRUCK"]],
  ["suv crossover", ["SUV"]],
  ["van minivan", ["VAN"]],
  ["sedan coupe hatchback convertible", ["CAR"]],
  // Many wagons, like the Outback, are filed as SUVs.
  ["wagon", ["CAR", "SUV"]],
];
const PLAIN_WORDS = new Map(KINDS.flatMap(([words, kinds]) => words.split(" ").map((word): [string, Kinds] => [word, kinds])));

/** The gap in "mini van" and "pick up", which are one word above. "mini" alone can't be there: it is a make. */
const GAP = /\b(mini(?=\s+vans?\b)|pick(?=\s+ups?\b))\s+/gi;

/** Lower case, without accents, as words of either letters or digits: "F-150" and "F150" are both f and 150. */
const wordsOf = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .match(/\p{L}+|\p{N}+/gu) ?? [];

/**
 * Whether a car is what somebody typed: every word of the search starts where a word of the year, make,
 * model or trim starts, or is one of PLAIN_WORDS that fits the car. It may run on into the next word, so
 * "f150" and "mazda3" find an F-150 and a Mazda 3.
 */
export function matchesSearch(car: Pick<Vehicle, "year" | "make" | "model" | "trim" | "bodyType">, search: string): boolean {
  // Until 2010 a Ram was a Dodge, and many people still call it one.
  const make = car.make.toLowerCase() === "ram" ? `Dodge ${car.make}` : car.make;
  const words = wordsOf(`${car.year} ${make} ${car.model} ${car.trim ?? ""}`);
  const carFrom = words.map((_, i) => words.slice(i).join(""));

  const fits = (typed: string) => {
    if (carFrom.some((rest) => rest.startsWith(typed))) return true;
    const kinds = PLAIN_WORDS.get(typed);
    // "Other" is what DealerCenter's body style didn't say, and may be anything.
    if (kinds !== undefined) return kinds === null || car.bodyType === "OTHER" || kinds.includes(car.bodyType);
    const fullMake = carMake(typed); // "chevy" is "Chevrolet"
    return fullMake !== null && carFrom.some((rest) => rest.startsWith(wordsOf(fullMake).join("")));
  };

  const typed = search.replace(GAP, "$1").split(/\s+/).map((word) => wordsOf(word).join("")).filter(Boolean);
  // "hondas" are also a Honda. A short word with an s is a name of its own: "GLS" isn't a GL.
  return typed.length > 0 && typed.every((word) => fits(word) || (word.length > 3 && word.endsWith("s") && fits(word.slice(0, -1))));
}

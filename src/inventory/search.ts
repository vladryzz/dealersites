import type { Vehicle } from "@/generated/prisma/client";
import { carMake } from "@/leads/car-makes";

/** Lower case, without accents, as words of either letters or digits: "F-150" and "F150" are both f and 150. */
const wordsOf = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .match(/\p{L}+|\p{N}+/gu) ?? [];

/**
 * Whether a car is what somebody typed: every word of the search starts where a word of the year, make,
 * model or trim starts. It may run on into the next word, so "f150" and "mazda3" find an F-150 and a Mazda 3.
 */
export function matchesSearch(car: Pick<Vehicle, "year" | "make" | "model" | "trim">, search: string): boolean {
  const words = wordsOf(`${car.year} ${car.make} ${car.model} ${car.trim ?? ""}`);
  const carFrom = words.map((_, i) => words.slice(i).join(""));
  const has = (typed: string) => carFrom.some((rest) => rest.startsWith(typed));

  const typed = search.split(/\s+/).filter((word) => wordsOf(word).length > 0);
  return (
    typed.length > 0 &&
    typed.every((word) => {
      const make = carMake(word); // "chevy" is "Chevrolet"
      return has(wordsOf(word).join("")) || (make !== null && has(wordsOf(make).join("")));
    })
  );
}

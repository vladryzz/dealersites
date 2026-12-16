/** Car and light truck makes sold in the US, as we write them. */
const NAMES =
  "Acura,Alfa Romeo,AMC,Audi,Bentley,BMW,Buick,Cadillac,Chevrolet,Chrysler,Daewoo,Datsun,Dodge,Eagle,Ferrari,Fiat,Fisker,Ford," +
  "Freightliner,Genesis,Geo,GMC,Honda,Hummer,Hyundai,Ineos,Infiniti,Isuzu,Jaguar,Jeep,Karma,Kia,Lamborghini,Land Rover,Lexus," +
  "Lincoln,Lotus,Lucid,Maserati,Maybach,Mazda,McLaren,Mercedes-Benz,Mercury,MG,MINI,Mitsubishi,Nissan,Oldsmobile,Peugeot,Plymouth," +
  "Polestar,Pontiac,Porsche,Ram,Rivian,Rolls-Royce,Saab,Saturn,Scion,Smart,Studebaker,Subaru,Suzuki,Tesla,Toyota,Triumph,VinFast," +
  "Volkswagen,Volvo";

const letters = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");

const MAKES = new Map([
  ...NAMES.split(",").map((name): [string, string] => [letters(name), name]),
  ["alfa", "Alfa Romeo"],
  ["benz", "Mercedes-Benz"],
  ["chevy", "Chevrolet"],
  ["mercedes", "Mercedes-Benz"],
  ["minicooper", "MINI"],
  ["range", "Land Rover"],
  ["rangerover", "Land Rover"],
  ["rolls", "Rolls-Royce"],
  ["rover", "Land Rover"],
  ["vw", "Volkswagen"],
]);

/** Our own name for the make that was typed ("chevy" is "Chevrolet"), or null if it isn't one. */
export function carMake(text: string): string | null {
  return (/^[a-z][a-z .&-]*$/i.test(text) && MAKES.get(letters(text))) || null;
}

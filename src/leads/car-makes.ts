/** Car and light truck makes sold in the US, with common short names. Lowercase letters only. */
const MAKES = new Set(
  (
    "acura alfa alfaromeo amc audi bentley benz bmw buick cadillac chevrolet chevy chrysler daewoo datsun dodge eagle " +
    "ferrari fiat fisker ford freightliner genesis geo gmc honda hummer hyundai ineos infiniti isuzu jaguar jeep karma kia " +
    "lamborghini landrover lexus lincoln lotus lucid maserati maybach mazda mclaren mercedes mercedesbenz mercury mg mini " +
    "minicooper mitsubishi nissan oldsmobile peugeot plymouth polestar pontiac porsche ram range rangerover rivian rolls " +
    "rollsroyce rover saab saturn scion smart studebaker subaru suzuki tesla toyota triumph vinfast volkswagen volvo vw"
  ).split(" "),
);

export function isCarMake(text: string): boolean {
  return MAKES.has(text.toLowerCase().replace(/[^a-z]/g, "")) && /^[a-z][a-z .&-]*$/i.test(text);
}

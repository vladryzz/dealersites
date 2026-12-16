// The rules for ID scans. Used in the browser and on the server.

/** The host refuses a request over 4.5 MB, and the rest of the application has to fit in as well. */
export const MAX_SCAN_BYTES = 4 * 1024 * 1024;

export const SCAN_ERRORS = {
  tooLarge: "That file is over 4 MB. Choose a smaller one, or take a photo of your ID instead.",
  wrongType: "Use a photo (JPEG, PNG or HEIC) or a PDF.",
  heic: "We can't open this HEIC photo here. Please choose a JPEG or PNG instead.",
  unreadable: "We could not open that file. Try another photo or a PDF.",
};

export type ScanType = "image/jpeg" | "image/png" | "image/heic" | "application/pdf";

/** The main brands of HEIC photos, and the general one that other formats share. */
const HEIC_BRANDS = ["heic", "heix", "heim", "heis"];
const HEIF_BRANDS = ["mif1", "msf1"];

/** What a file is by its first bytes, whatever its name says. Null if it is nothing we accept. */
export function scanType(bytes: Uint8Array): ScanType | null {
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (text(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (text(0, 5) === "%PDF-") return "application/pdf";
  if (text(4, 8) === "ftyp") {
    const main = text(8, 12);
    const compatible = text(16, 64);
    if (HEIC_BRANDS.includes(main)) return "image/heic";
    if (HEIF_BRANDS.includes(main) && HEIC_BRANDS.some((brand) => compatible.includes(brand))) return "image/heic";
  }
  return null;
}

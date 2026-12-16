import { MAX_SCAN_BYTES, SCAN_ERRORS, scanType } from "@/credit/scan";

/** Enough to read the small print on a card that fills the photo. */
const LONGEST_SIDE = 2400;

/**
 * Gets a chosen file ready to send. Photos are drawn again as a JPEG, which makes them smaller and
 * leaves out what a camera stores with them, such as the place. A PDF, or a HEIC photo that this
 * browser can't open, stays as it is. The file's own name is never sent.
 */
export async function prepareScan(chosen: File): Promise<File | { error: string }> {
  try {
    const type = scanType(new Uint8Array(await chosen.slice(0, 64).arrayBuffer()));
    if (!type) return { error: SCAN_ERRORS.wrongType };

    let file: File;
    if (type === "application/pdf") {
      file = new File([chosen], "id.pdf", { type });
    } else {
      const photo = await redraw(chosen).catch(() => null);
      if (!photo && type !== "image/heic") return { error: SCAN_ERRORS.unreadable };
      file = photo ? new File([photo], "id.jpg", { type: "image/jpeg" }) : new File([chosen], "id.heic", { type });
    }
    return file.size <= MAX_SCAN_BYTES ? file : { error: SCAN_ERRORS.tooLarge };
  } catch {
    return { error: SCAN_ERRORS.unreadable };
  }
}

async function redraw(photo: File): Promise<Blob> {
  const bitmap = await createImageBitmap(photo);
  const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no canvas");
  context.fillStyle = "#fff"; // behind a transparent PNG
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no image"))), "image/jpeg", 0.85),
  );
}

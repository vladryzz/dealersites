import { MAX_SCAN_BYTES, SCAN_ERRORS, scanType } from "@/credit/scan";

/** Enough to read the small print on a card that fills the photo. */
const LONGEST_SIDE = 2400;

/**
 * Gets a chosen file ready to send. Photos are drawn again as a JPEG, which makes them smaller and
 * leaves out what a camera stores with them, such as the place. A photo that can't be drawn is never
 * sent. A PDF stays as it is, with whatever it says about itself. The file's own name is never sent.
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
      // Only some browsers can open HEIC.
      if (!photo) return { error: type === "image/heic" ? SCAN_ERRORS.heic : SCAN_ERRORS.unreadable };
      file = new File([photo], "id.jpg", { type: "image/jpeg" });
    }
    return file.size <= MAX_SCAN_BYTES ? file : { error: SCAN_ERRORS.tooLarge };
  } catch {
    return { error: SCAN_ERRORS.unreadable };
  }
}

/** Goes through an image element, which opens whatever the browser can show. */
async function redraw(photo: File): Promise<Blob> {
  const url = URL.createObjectURL(photo);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    const scale = Math.min(1, LONGEST_SIDE / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    context.fillStyle = "#fff"; // behind a transparent PNG
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no image"))), "image/jpeg", 0.85),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

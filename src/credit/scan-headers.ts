import type { ScanType } from "./scan";

/**
 * A scan is a stranger's file: shown as what it was checked to be, it may load and run nothing. Also
 * used by next.config.ts, whose headers win over those of a route.
 */
export const SCAN_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "private, no-store",
};

/**
 * Photos are shown in the page, so that no copies of IDs pile up on the dealership's computers.
 * Browsers can't safely show the others there. The names say nothing about the person.
 */
export const SCAN_FILES: Record<ScanType, string> = {
  "image/jpeg": 'inline; filename="id-scan.jpg"',
  "image/png": 'inline; filename="id-scan.png"',
  "application/pdf": 'attachment; filename="id-scan.pdf"',
  "image/heic": 'attachment; filename="id-scan.heic"',
};

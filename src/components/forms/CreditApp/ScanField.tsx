import { FileText, IdCard, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { buttonClass } from "../../button";
import { errorProps, FieldError } from "../Field";
import type { ScanDraft } from "./draft";

const ACCEPT = "image/jpeg,image/png,image/heic,image/heif,application/pdf,.heic,.heif";

const KB = 1024;
/** "1.2 MB", counted like the limit in scan.ts. */
const fileSize = (bytes: number) => (bytes < 100 * KB ? `${Math.ceil(bytes / KB)} KB` : `${(bytes / KB / KB).toFixed(1)} MB`);

/** A photo of the visitor's ID: choose it, check that it can be read, or take it away again. */
export function ScanField({ scan, error, onChoose, onRemove }: {
  scan: ScanDraft;
  error?: string;
  onChoose: (file: File) => void;
  onRemove: () => void;
}) {
  const isReady = scan instanceof File;
  return (
    <div>
      <label htmlFor="idScan" className="font-medium">
        Photo of your ID
      </label>
      <p id="idScan-help" className="text-ink-2">
        JPEG, PNG, HEIC or PDF. Large photos are made smaller. A PDF can be up to 4&nbsp;MB.
      </p>
      <div className="mt-1.5 rounded-[10px] border border-dashed border-line-strong p-3 has-aria-invalid:border-bad has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-ink sm:p-4">
        {isReady && <ScanPreview key={`${scan.size}-${scan.lastModified}`} file={scan} />}
        <p role="status" className={scan ? "mt-3 font-medium" : "sr-only"}>
          {scan === "preparing" && "Preparing your photo…"}
          {isReady && `${scan.type === "application/pdf" ? "PDF" : "Photo"} added, ${fileSize(scan.size)}`}
        </p>
        <div className={`flex flex-wrap gap-2 ${scan ? "mt-3" : ""}`}>
          <label htmlFor="idScan" className={`${buttonClass("quiet")} cursor-pointer gap-2.5 ${scan ? "" : "w-full"}`}>
            <Upload aria-hidden className="size-4.5" strokeWidth={1.5} />
            {scan ? "Replace" : "Choose a photo or PDF"}
          </label>
          <input
            id="idScan"
            type="file"
            accept={ACCEPT}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onChoose(file);
              event.target.value = ""; // so that the same file can be chosen again
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${errorProps("idScan", error)["aria-describedby"] ?? ""} idScan-help`.trim()}
            className="sr-only"
          />
          {scan && (
            <button type="button" onClick={onRemove} className={`${buttonClass("quiet")} cursor-pointer`}>
              Remove
            </button>
          )}
        </div>
      </div>
      <FieldError id="idScan" error={error} />
    </div>
  );
}

/** The photo as it will be sent, read from memory. */
function ScanPreview({ file }: { file: File }) {
  const [url, setUrl] = useState<string>();
  const isPhoto = file.type === "image/jpeg";
  useEffect(() => {
    if (!isPhoto) return;
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file, isPhoto]);

  const Icon = file.type === "application/pdf" ? FileText : IdCard;
  return (
    <div className="step-in flex h-48 items-center justify-center overflow-hidden rounded-md bg-well sm:h-56">
      {isPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element -- a file in memory, which must not reach an image service
        url && <img src={url} alt="Your ID as it will be sent" className="size-full object-contain" />
      ) : (
        <Icon aria-hidden className="size-10 text-ink-2" strokeWidth={1.5} />
      )}
    </div>
  );
}

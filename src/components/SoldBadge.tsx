export function SoldBadge({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex rounded-md bg-ink px-2.5 py-1 text-sm font-semibold text-white ${className}`}>
      Sold
    </span>
  );
}

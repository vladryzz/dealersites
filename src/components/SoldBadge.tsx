export function SoldBadge({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex rounded-md bg-deep px-2.5 py-1 text-sm font-semibold text-on-deep ${className}`}>
      Sold
    </span>
  );
}

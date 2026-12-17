const VARIANTS = {
  /** The dealer's accent, or black. One per screen. */
  primary: "bg-accent text-accent-ink hover:bg-accent-hover",
  /** For what cannot be undone or hurts while it lasts, and only where it is confirmed. */
  danger: "border border-bad bg-surface text-bad hover:bg-bad/10",
  quiet: "border border-line bg-surface text-ink hover:bg-well",
  /** On black. */
  light: "bg-white text-black hover:bg-[#dedede]",
};

export type ButtonVariant = keyof typeof VARIANTS;

/** The look of a link that acts as a button. */
export function buttonClass(variant: ButtonVariant): string {
  return `inline-flex h-12 items-center justify-center rounded-[10px] px-5 font-semibold transition motion-safe:active:scale-[.97] ${VARIANTS[variant]}`;
}

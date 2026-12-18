/** The header on a wide screen. */
export const HEADER_LINKS = [
  { label: "Cars", href: "/#cars" },
  { label: "Financing", href: "/finance" },
  { label: "Sell your car", href: "/sell" },
  { label: "Visit", href: "/visit" },
];

/** The menu of a phone. The footer adds the contact page and the policies. */
export const NAV_LINKS = [
  ...HEADER_LINKS,
  { label: "About", href: "/about" },
  { label: "FAQ", href: "/faq" },
];

export const FOOTER_LINKS = [
  ...NAV_LINKS,
  { label: "Contact", href: "/contact" },
  { label: "Privacy", href: "/privacy" },
  { label: "Texting terms", href: "/texting-terms" },
];

/** What `aria-current` says about a link: it leads to this page, or the page of a car or a type of car belongs to it. */
export function currentLink(pathname: string, href: string): "page" | "true" | undefined {
  if (pathname === href) return "page";
  return href === "/#cars" && /^\/(?:used-)?cars\//.test(pathname) ? "true" : undefined;
}

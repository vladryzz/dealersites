/** The main menu. The footer adds the contact page and the policies. */
export const NAV_LINKS = [
  { label: "Cars", href: "/#cars" },
  { label: "Financing", href: "/finance" },
  { label: "Sell your car", href: "/sell" },
  { label: "Visit", href: "/visit" },
  { label: "About", href: "/about" },
  { label: "FAQ", href: "/faq" },
];

export const FOOTER_LINKS = [
  ...NAV_LINKS,
  { label: "Contact", href: "/contact" },
  { label: "Privacy", href: "/privacy" },
  { label: "Texting terms", href: "/texting-terms" },
];

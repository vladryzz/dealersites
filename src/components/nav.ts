/** The main menu. The footer adds the contact page. */
export const NAV_LINKS = [
  { label: "Cars", href: "/#cars" },
  { label: "Financing", href: "/finance" },
  { label: "Sell your car", href: "/sell" },
  { label: "Visit", href: "/visit" },
  { label: "About", href: "/about" },
  { label: "FAQ", href: "/faq" },
];

export const FOOTER_LINKS = [...NAV_LINKS, { label: "Contact", href: "/contact" }];

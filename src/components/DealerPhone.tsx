"use client";

import { createContext, type ReactNode, useContext } from "react";

const DealerPhone = createContext("");

/** For the error page, which runs in the browser and can't look up whose site it is. */
export const useDealerPhone = () => useContext(DealerPhone);

export function DealerPhoneProvider({ phone, children }: { phone: string; children: ReactNode }) {
  return <DealerPhone value={phone}>{children}</DealerPhone>;
}

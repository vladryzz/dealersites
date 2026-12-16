"use client";

import { useEffect } from "react";

const CHANNEL = "signed-out";

/**
 * Loads the page again when it comes back from the browser's memory, or when somebody logged out in
 * another tab. Whoever isn't signed in any more then sees the login instead.
 */
export function PrivatePage() {
  useEffect(() => {
    const reload = () => window.location.reload();
    const onPageShow = (event: PageTransitionEvent) => event.persisted && reload();
    const channel = new BroadcastChannel(CHANNEL);
    channel.addEventListener("message", reload);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      channel.close();
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
  return null;
}

/** On the login page, which only shows to somebody who is not signed in. */
export function TellOtherTabs() {
  useEffect(() => {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage(null);
    channel.close();
  }, []);
  return null;
}

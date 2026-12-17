/** What `navigator.connection` says, in the browsers that have it. */
export type Connection = { saveData?: boolean; effectiveType?: string };

/** Whether the hero's video may load without being asked: not for people who want less motion or pay for data. */
export function mayStartByItself({ reducedMotion, connection }: { reducedMotion: boolean; connection?: Connection }): boolean {
  return !reducedMotion && !connection?.saveData && !/^(slow-2g|2g|3g)$/.test(connection?.effectiveType ?? "");
}

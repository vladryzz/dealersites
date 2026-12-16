import bcrypt from "bcryptjs";

const COST = 12;
export const MIN_PASSWORD_LENGTH = 12;

/** Made from random bytes that nobody kept. Compared when there is no such user, so that takes as long. */
const NOBODYS_HASH = "$2b$12$9ajoHpALAqkkn.xhYHQh.Or70e3U5w.fnIef/jQVIAVPtuQocZyyO";

/** Some devices send "é" as one character and some as two. */
const normalized = (password: string) => password.normalize("NFC");

/** Why this can't be a password, or null. */
export function passwordProblem(password: string): string | null {
  if ([...password].length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  // bcrypt reads only the first 72 bytes, so whatever came after them would not count.
  return bcrypt.truncates(normalized(password)) ? "That password is too long. Use at most 72 characters, fewer with accents or emoji." : null;
}

export const hashPassword = (password: string) => bcrypt.hash(normalized(password), COST);

/** Takes about the same time whether or not there is a user. */
export async function passwordMatches(password: string, hash: string | undefined): Promise<boolean> {
  const isTooLong = bcrypt.truncates(normalized(password));
  const isSame = await bcrypt.compare(isTooLong ? "" : normalized(password), hash ?? NOBODYS_HASH);
  return isSame && !isTooLong && hash !== undefined;
}

/** Samples are for the owner's test copy. Never in production, apart from the e2e run, which is a production build on our own computer. */
export function mayShowSamples(): boolean {
  const { NODE_ENV, E2E_BUILD, VERCEL } = process.env;
  return !VERCEL && (NODE_ENV !== "production" || E2E_BUILD === "1");
}

/** Anything else can't be the id of a lead. Checked first, because some texts make the database fail. */
export const isLeadId = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,64}$/.test(id);

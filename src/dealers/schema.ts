import { z } from "zod";

/** Marker for values only the dealership owner can supply. */
export const PLACEHOLDER = "TODO_FROM_OWNER";

/**
 * Placeholders allowed in replyTemplate subject/body. None may hold text a shopper typed: nobody checks
 * the filled template before it goes to the address they gave.
 */
export const REPLY_PLACEHOLDERS = ["vehicle", "dealerName", "phone", "address", "hours"] as const;

const nonEmpty = z.string().trim().min(1);

const templateText = nonEmpty.superRefine((text, ctx) => {
  for (const [, name] of text.matchAll(/\{(\w+)\}/g)) {
    if (!(REPLY_PLACEHOLDERS as readonly string[]).includes(name)) {
      ctx.addIssue({ code: "custom", message: `Unknown reply placeholder {${name}}` });
    }
  }
});

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

function containsPlaceholder(value: unknown): boolean {
  if (typeof value === "string") return value.includes(PLACEHOLDER);
  if (Array.isArray(value)) return value.some(containsPlaceholder);
  if (value && typeof value === "object") return Object.values(value).some(containsPlaceholder);
  return false;
}

export const DealerConfigSchema = z
  .object({
    slug: z.string().regex(/^[a-z0-9]+$/),
    name: nonEmpty,
    domains: z.array(nonEmpty).min(1),
    dealercenter: z.object({
      companyId: nonEmpty,
      leadEmail: nonEmpty,
      feedPath: nonEmpty,
      fieldMap: z.record(z.string(), z.string()),
    }),
    notifyEmails: z.array(nonEmpty).min(1),
    phone: nonEmpty,
    address: z.object({ street: nonEmpty, city: nonEmpty, state: nonEmpty, zip: nonEmpty }),
    geo: z.object({ lat: z.number(), lng: z.number() }).optional(),
    /** Decides what day it is at the dealership, like "America/Los_Angeles". */
    timeZone: nonEmpty.refine(isTimeZone, "timeZone must be a name like America/Los_Angeles"),
    hours: z
      .array(z.object({ day: nonEmpty, open: z.string().optional(), close: z.string().optional() }))
      .min(1),
    brand: z.object({
      logoUrl: nonEmpty,
      accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, "accent must be a #rrggbb hex color"),
    }),
    tagline: nonEmpty,
    about: nonEmpty,
    faq: z.array(z.object({ q: nonEmpty, a: nonEmpty })),
    sendingDomain: z.string().optional(),
    redirects: z.record(z.string(), z.string()),
    replyTemplate: z.object({ subject: templateText, body: templateText }),
    smsEnabled: z.literal(false),
  })
  .superRefine((config, ctx) => {
    // `next build` sets NODE_ENV=production, so local/CI builds of the
    // placeholder config need ALLOW_PLACEHOLDER_CONFIG=1. Never set it on the host.
    const strict = process.env.NODE_ENV === "production" && process.env.ALLOW_PLACEHOLDER_CONFIG !== "1";
    if (strict && containsPlaceholder(config)) {
      ctx.addIssue({
        code: "custom",
        message: `Dealer "${config.slug}" still has ${PLACEHOLDER} values; fill them in before deploying`,
      });
    }
  });

export type DealerConfig = z.infer<typeof DealerConfigSchema>;

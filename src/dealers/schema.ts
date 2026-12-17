import { z } from "zod";
import { circleIn } from "./redirect";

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

/** Today at the dealership, as YYYY-MM-DD. */
const today = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(new Date());

/** A path of this site: no full address, and not "//other.site". */
const sitePath = z.string().regex(/^\/(?!\/)/, 'must be a path that starts with one "/", like "/about"');
/** What follows "?" or "#" in an old address is never looked at, so an entry with it would never match. */
const oldPath = sitePath.regex(/^[^?#]*$/, 'must end before any "?" or "#"');

/** Where a picture or a video is: on the web with https, or a path of this site. */
const mediaAddress = z.string().regex(/^(https:\/\/[^/\s]+\/|\/(?!\/))\S+$/, 'must be an https address, or a path that starts with one "/"');

/** Where the placeholder still stands, like "dealercenter.leadEmail". */
function placeholderPaths(value: unknown, path = ""): string[] {
  if (typeof value === "string") return value.includes(PLACEHOLDER) ? [path] : [];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => placeholderPaths(inner, path ? `${path}.${key}` : key));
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
      /** The color of the main buttons. Without it they are black. */
      accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, "accent must be a #rrggbb hex color").optional(),
    }),
    /** Plays at the top of the home page, without sound and in black and white. Without it the newest car's photo is there. */
    heroVideo: z
      .object({
        /** H.264, which every phone plays. */
        mp4: mediaAddress,
        /** The same video, smaller, for browsers that can play it. */
        webm: mediaAddress.optional(),
        /** A picture from the video. Shown first, and instead of it where the video doesn't load. */
        still: mediaAddress,
        /** Shown at the end of the home page, like "Video: Jane Roe". */
        credit: nonEmpty.optional(),
      })
      .optional(),
    tagline: nonEmpty,
    about: nonEmpty,
    faq: z.array(z.object({ q: nonEmpty, a: nonEmpty })),
    sendingDomain: z.string().optional(),
    /** Old address to ours, both as paths: { "/inventory.aspx": "/" }. See `redirectTarget`. */
    redirects: z.record(oldPath, sitePath).superRefine((redirects, ctx) => {
      const path = circleIn(redirects);
      if (path !== null) ctx.addIssue({ code: "custom", message: `redirects go round in a circle from "${path}"` });
    }),
    /**
     * The day a lawyer and the dealer had approved /privacy, /texting-terms and the authorization on the credit
     * application, as YYYY-MM-DD. Until then it is the placeholder, and production refuses the dealer.
     */
    legalApprovedOn: z.union([z.literal(PLACEHOLDER), z.iso.date()], {
      error: `legalApprovedOn must be a date like 2027-01-31, or ${PLACEHOLDER} until the legal texts are approved`,
    }),
    replyTemplate: z.object({ subject: templateText, body: templateText }),
    smsEnabled: z.literal(false),
  })
  .superRefine((config, ctx) => {
    // `next build` sets NODE_ENV=production, so local/CI builds of the
    // placeholder config need ALLOW_PLACEHOLDER_CONFIG=1. The host ignores it.
    const isAllowed = process.env.ALLOW_PLACEHOLDER_CONFIG === "1" && !process.env.VERCEL;
    const strict = process.env.NODE_ENV === "production" && !isAllowed;
    const open = strict ? placeholderPaths(config) : [];
    if (open.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: `Dealer "${config.slug}" still has ${PLACEHOLDER} values (${open.join(", ")}); fill them in before deploying`,
      });
    }
    if (config.legalApprovedOn !== PLACEHOLDER && isTimeZone(config.timeZone) && config.legalApprovedOn > today(config.timeZone)) {
      ctx.addIssue({ code: "custom", path: ["legalApprovedOn"], message: `legalApprovedOn (${config.legalApprovedOn}) is in the future` });
    }
  });

export type DealerConfig = z.infer<typeof DealerConfigSchema>;

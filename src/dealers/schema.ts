import { z } from "zod";
import { isVisibleAccent } from "./format";
import { circleIn, listedTwice } from "./redirect";
import { TYPE_SLUGS } from "./type-slugs";

/** Marker for values only the dealership owner can supply. */
export const PLACEHOLDER = "TODO_FROM_OWNER";

/** Placeholders allowed in `about` and the answers in `faq`, so that a change of hours, phone or address is made in one place. */
export const PAGE_PLACEHOLDERS = ["dealerName", "phone", "address", "hours"] as const;

const nonEmpty = z.string().trim().min(1);

const textWith = (placeholders: readonly string[]) =>
  nonEmpty.superRefine((text, ctx) => {
    for (const [, name] of text.matchAll(/\{(\w+)\}/g)) {
      if (!placeholders.includes(name)) ctx.addIssue({ code: "custom", message: `Unknown placeholder {${name}}` });
    }
  });
const pageText = textWith(PAGE_PLACEHOLDERS);

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** Today at the dealership, as YYYY-MM-DD. From its parts: how a language writes a whole date can change with an update. */
function today(timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** A path of this site: no full address, and not "//other.site". */
const sitePath = z.string().regex(/^\/(?!\/)/, 'must be a path that starts with one "/", like "/about"');
/** What follows "?" or "#" in an old address is never looked at, so an entry with it would never match. */
const oldPath = sitePath.regex(/^[^?#]*$/, 'must end before any "?" or "#"');

/** Where a picture or a video is: on the web with https, or a path of this site. */
const mediaAddress = z.string().regex(/^(https:\/\/[^/\s]+\/|\/(?!\/))\S+$/, 'must be an https address, or a path that starts with one "/"');

/** A month, as YYYY-MM. */
const month = z.string().regex(/^(19|20)\d\d-(0[1-9]|1[0-2])$/, "must be a month like 2015-06");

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
      /** What stands between the photo links in their column, like "|" or ",". */
      photoSeparator: z.string().min(1),
    }),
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
      accent: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/, { error: "accent must be a #rrggbb hex color", abort: true })
        .refine(isVisibleAccent, "accent is too light: buttons would be hard to see on white and light grey. Choose a darker color (at least 3:1 on #f2f2f2)")
        .optional(),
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
    about: pageText,
    faq: z.array(z.object({ q: nonEmpty, a: pageText })),
    /** Cities whose shoppers the dealer also serves. Each gets a page, /used-cars/<slug>. Only where the way there differs: copies of a page harm the rank. */
    nearby: z
      .array(
        z.object({
          slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
          city: nonEmpty,
          state: nonEmpty,
          /** How to get to the dealer from there. */
          way: pageText,
        }),
      )
      .refine((cities) => new Set([...TYPE_SLUGS, ...cities.map(({ slug }) => slug)]).size === TYPE_SLUGS.length + cities.length, "nearby has a slug twice, or one that a type of car has")
      .optional(),
    /** The month the dealer opened. The home page counts the years. */
    openedIn: month.optional(),
    /** The dealer's own count of all cars it has sold. Shown as "1,200+". */
    carsSold: z.number().int().positive().optional(),
    /** Real reviews by customers, word for word, chosen by the dealer. The page always links to all of them. */
    reviews: z
      .object({
        /** The dealer's profile on Google, where all reviews are. */
        url: z.url({ protocol: /^https$/ }),
        /** As Google showed it that month. */
        rating: z.object({ value: z.number().min(1).max(5), count: z.number().int().positive(), asOf: month }).optional(),
        picks: z.array(z.object({ text: nonEmpty, author: nonEmpty, when: month })).min(1),
      })
      .optional(),
    sendingDomain: z.string().optional(),
    /** Old address to ours, both as paths: { "/inventory.aspx": "/" }. See `redirectTarget`. */
    redirects: z.record(oldPath, sitePath).superRefine((redirects, ctx) => {
      const twice = listedTwice(redirects);
      if (twice !== null) ctx.addIssue({ code: "custom", message: `redirects has "${twice}" twice (upper and lower case and a slash at the end make no difference)` });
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
    if (config.openedIn && isTimeZone(config.timeZone) && config.openedIn > today(config.timeZone).slice(0, 7)) {
      ctx.addIssue({ code: "custom", path: ["openedIn"], message: `openedIn (${config.openedIn}) is in the future` });
    }
    if (config.legalApprovedOn !== PLACEHOLDER && isTimeZone(config.timeZone) && config.legalApprovedOn > today(config.timeZone)) {
      ctx.addIssue({ code: "custom", path: ["legalApprovedOn"], message: `legalApprovedOn (${config.legalApprovedOn}) is in the future` });
    }
  });

export type DealerConfig = z.infer<typeof DealerConfigSchema>;

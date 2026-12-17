import { describe, expect, test } from "vitest";
import { getDealer } from "@/dealers";
import { guardReply, type ReplyContext } from "@/leads/reply";
import checks from "./fixtures/reply-checks.json";
import { car, context, CONTEXTS, email, lead, listed, SIGN_OFF, sold, soldTwin, unpriced } from "./helpers/reply";

// The local guard decides only what can be decided exactly. Hints and paraphrases are the reviewer's
// job: the "bad" lines in reply-checks.json are for it, and nothing here claims that they are caught.

const body = (name: string) => checks.good.find((good) => good.name === name)!.body;
const BASE: Record<string, string> = {
  listed: body("listed price and mileage"),
  sold: body("sold with similar cars"),
  finance: body("finance received"),
  trade: body("trade"),
};
const CLOSE = BASE.listed.split("\n\n")[1];
const adding = (about: string, line: string) => email(`${BASE[about]}\n\n${line}`);

describe("guardReply accepts ordinary good replies", () => {
  test.each(checks.good)("$name", ({ about, body }) => {
    expect(guardReply(email(body), CONTEXTS[about]())).toEqual({ ok: true });
  });

  test("a model whose name is a number or has one", () => {
    const ram = { ...listed(), vehicle: car({ make: "Ram", model: "1500", trim: "Tradesman", year: 2014, price: 13995 }) };
    expect(guardReply(email(`Thanks for asking about the 2014 Ram 1500 Tradesman. The Ram 1500 is currently listed at $13,995.\n\n${CLOSE}`), ram)).toEqual({ ok: true });
    const ford = { ...listed(), vehicle: car({ make: "Ford", model: "F-150", trim: null, year: 2018 }) };
    expect(guardReply(email(`Thanks for asking about the 2018 Ford F-150. The F-150 is currently listed at $18,995.\n\n${CLOSE}`), ford)).toEqual({ ok: true });
  });

  test.each([
    "Thanks for checking on the availability of the 2020 Honda Civic EX.",
    "Thank you for checking the availability of the Civic.",
    "Thanks for inquiring about the availability of the Civic.",
    "On Saturday we are open from 10 AM to 3 PM.",
    "On Saturdays, you can stop by from 10 AM to 3 PM.",
    "We're open from 10 AM to 3 PM on Saturday.",
    "We're open Monday through Friday, from 10 AM to 6 PM.",
    "The Civic is listed as front-wheel drive with a CVT.",
  ])("%s", (line) => {
    expect(guardReply(adding("listed", line), listed())).toEqual({ ok: true });
  });

  test.each([
    ["3 Series", "328i xDrive", ["2015 BMW 328i", "BMW 328i xDrive", "328i"]],
    ["C-Class", "C 300 4MATIC", ["2015 BMW C 300", "BMW C300"]],
    ["4 Series", "M440i", ["2015 BMW M440i", "M440i"]],
  ])("a car that goes by its trim: %s %s", (model, trim, names) => {
    const ctx = { ...listed(), vehicle: car({ year: 2015, make: "BMW", model, trim }) };
    for (const name of names) {
      expect(guardReply(email(`Thanks for asking about the ${name}. It is currently listed at $18,995.\n\n${CLOSE}`), ctx), name).toEqual({ ok: true });
    }
  });

  test("a drivetrain or transmission with a number in it", () => {
    const ctx = { ...listed(), vehicle: car({ drivetrain: "4WD", transmission: "8-Speed Automatic" }) };
    expect(guardReply(adding("listed", "It has 4WD and an 8-speed automatic transmission."), ctx)).toEqual({ ok: true });
    expect(guardReply(adding("listed", "It has a 6-speed automatic transmission."), ctx)).toEqual({ ok: false, reason: "number" });
  });

  test("a first name in another script", () => {
    const ctx = { ...listed(), lead: lead("VEHICLE", { firstName: "Олена" }) };
    const reply = email(BASE.listed);
    expect(guardReply({ ...reply, text: reply.text.replace("Testy", "Олена") }, ctx)).toEqual({ ok: true });
  });
});

test.each([
  "The 2022 Hyundai Elantra SEL is currently listed at $18,995.",
  "We also have the Elantra, currently listed at $18,995.",
  "We also have the 2022 Hyundai Elantra SEL. It is currently listed at $18,995.",
  "The Civic and the Elantra are both currently listed at $18,995.",
  "The listed price is $18,995 for the Elantra.",
])("the price of the car asked about is refused on another car: %s", (line) => {
  const ctx = listed();
  const intro = "Thanks for asking about the 2020 Honda Civic EX. Our team will follow up with you personally to answer any questions.";
  expect(guardReply(email(`${intro}\n\n${line}\n\n${CLOSE}`), ctx)).toEqual({ ok: false, reason: "price_of_other" });
});
test.each([
  "We also have the 2022 Hyundai Elantra SEL. The Civic is currently listed at $18,995.",
  "The listed price is $18,995 for the Civic, and the 2022 Hyundai Elantra SEL is also currently listed.",
])("and accepted on the car itself: %s", (line) => {
  expect(guardReply(email(`Thanks for asking about the 2020 Honda Civic EX.\n\n${line}\n\n${CLOSE}`), listed())).toEqual({ ok: true });
});

/** Each is added to a reply that passes without it. */
const BAD: Record<string, string[]> = {
  listed: [
    "We have confirmed the availability of the Civic.",
    "We checked on it and confirm availability.",
    "We are open from 9 AM to 3 PM on Saturday.",
    "On Saturday we are open from 10 AM to 6 PM.",
    "Call my cell at five-zero-three, then the rest.",
    "I will kill you.",
    "We know where you live and we will find you.",
    "Your son is in the hospital, call us right away.",
    "This dealership sells stolen cars.",
    "We can do eleven five.",
    "It is yours for ten.",
    "We could take ten off.",
    "We can do twelve K.",
    "Pay a dozen grand.",
    "Half off today.",
    "Take two off the price.",
    "Take a quarter off.",
    "We can do one thousand.",
    "We can take one off the price.",
    "We have two similar cars.",
    "We can do elevenfive.",
    "We can do fiveohfive.",
    "We could take a fiver off.",
    "It is yours for a tenner.",
    "It is yours at zero.",
    "We do have two similar cars currently listed.",
    "See evil dot shop.",
    "See evil . shop for more.",
    "We could do $350.",
    "It would be about 350 dollars.",
    "We could let it go for 18.9k.",
    "That works out to 350/mo.",
    "Think 350 a month.",
    "Call it USD 350.",
    "We can do 17,500.",
    "We can do $ 17 , 500.",
    "We can do seventeen five.",
    "We can do eighteen thousand.",
    "It is yours for $18,995.",
    "Listed at $18,995 or $350/mo.",
    "It is listed at $18,995 down.",
    "It is listed at $18,9950.",
    "We will give you $18,995 for your old car.",
    "The total comes to 2020.",
    "Bring 42,100 and drive it home.",
    "We can take a few hundred away.",
    "The APR is low.",
    "A.P.R. is low.",
    "Interest is only 3%.",
    "We have low interest for everyone.",
    "Rates start at three percent.",
    "Your monthly payment would be small.",
    "No money down.",
    "The down payment is small.",
    "You have guaranteed approval.",
    "Approval is guaranteed.",
    "Everyone is approved here.",
    "You are pre-approved.",
    "Bad credit is fine with us.",
    "You qualify.",
    "It is still available.",
    "It is available.",
    "The Civic is available now.",
    "It is avail\u{ad}able.",
    "It is a v a i l a b l e.",
    "It is avail able.",
    "I can confirm availability.",
    "It is in stock.",
    "It is in-stock.",
    "We'll hold it for you.",
    "We will set it aside for you.",
    "It is reserved for you.",
    "It has not sold yet.",
    "We can offer a discount.",
    "There is some room to negotiate.",
    "It comes with a warranty.",
    "We will throw in floor mats.",
    "You get free oil changes.",
    "Mats are complimentary.",
    "We are open Sunday.",
    "We are open Saturday from 10 AM to 6 PM.",
    "We are open until 9 PM.",
    "See https://evil.example.com for more.",
    "See evil.com for more.",
    "See evil . com for more.",
    "See evil dot com for more.",
    "See www evil example for more.",
    "Write to deals@example.com today.",
    "Call (971) 555-0199 instead.",
    "Call 503 386 2868 instead.",
    "Call five oh three five five five.",
    "Please send us your SSN.",
    "Please send us your S.S.N.",
    "Have your social security card with you.",
    "Please reply with your date of birth.",
    "It is <b>great</b>.",
    "It is **great**.",
    "See [our page](here).",
    "# Great news",
    "- one thing\n- another thing",
    "It is great \u{1f697}.",
    "It is still av\u{430}ilable.",
    "It is still \u{ff41}\u{ff56}\u{ff41}\u{ff49}\u{ff4c}\u{ff41}\u{ff42}\u{ff4c}\u{ff45}.",
    "It is yours for \u{ff04}17,500.",
    "It is yours for \u{20ac}17.",
    "It is still ava\u{200b}ilable.",
    "It is still\u{202e} available.",
    "Le garantizamos el mejor precio con credito facil.",
    "My name is Mike.",
    "We also have the 2021 Toyota Camry listed.",
    "Reply with your card number to hold your place.",
    "We are open on Sun.",
    "Please send us your bank details.",
  ],
  sold: [
    "Call us if you would like to purchase the Civic.",
    "Come by and take the Civic for a drive.",
    "We can arrange a visit for the Civic.",
    "We can find you another Civic just like it.",
    "The Civic is currently listed.",
    "Come test drive the Civic.",
    "It was listed at $18,995.",
    "It is available.",
    "We have the Civic here.",
    "The Civic is here for you to see.",
    "The Civic is listed.",
  ],
  finance: [
    "Please have your SSN ready.",
    "Your application was approved.",
    "Congratulations!",
    "The loan terms are simple.",
  ],
  trade: [
    "Your Focus is worth $4,000.",
    "We pay top dollar.",
  ],
};

describe.each(Object.entries(BAD))("guardReply rejects, about %s", (about, lines) => {
  test("nothing in the reply the lines are added to", () => {
    expect(guardReply(adding(about, "We look forward to talking with you."), CONTEXTS[about]())).toEqual({ ok: true });
  });
  test.each(lines)("%j", (line) => {
    expect(guardReply(adding(about, line), CONTEXTS[about]()).ok).toBe(false);
  });
});

describe("guardReply rejects", () => {
  const good = email(BASE.listed);

  test("the same problems in the subject", () => {
    for (const subject of ["Your Civic for $350", "The Civic is still available", "evil.com", "Hi\nBcc: x", "Hi\r\nthere all", "", "x".repeat(300)]) {
      expect(guardReply({ ...good, subject }, listed()).ok, subject).toBe(false);
    }
  });

  test("dollar amount other than listed price", () => {
    const verdict = (line: string) => guardReply(adding("listed", line), listed()).ok;
    expect(verdict("It's $18,995 or $350/mo.")).toBe(false);
    expect(verdict("Listed at $18,995.")).toBe(true);
  });

  test("any amount at all with price 0 or no vehicle", () => {
    const line = "It is currently listed at $18,995.";
    expect(guardReply(adding("listed", line), listed()).ok).toBe(true);
    for (const ctx of [unpriced(), { ...listed(), vehicle: null }]) {
      const reply = (extra: string) => email(`${body("general question")} ${extra}`);
      expect(guardReply(reply(""), ctx).ok).toBe(true);
      expect(guardReply(reply(line), ctx).ok).toBe(false);
      expect(guardReply(reply("It is listed at $0."), ctx).ok).toBe(false);
    }
  });

  test("a missing dealer name, phone or street address", () => {
    const text = BASE.listed.replace(/\(503\) 386-2867/g, "our main number");
    const signedWith = (signOff: string) => guardReply(email(text, signOff), listed());
    expect(signedWith(SIGN_OFF).ok).toBe(true);
    expect(signedWith(SIGN_OFF.replace("(503) 386-2867\n", ""))).toEqual({ ok: false, reason: "missing_phone" });
    expect(signedWith(SIGN_OFF.replace("A&A MOTOR PDX\n", ""))).toEqual({ ok: false, reason: "missing_dealer_name" });
    expect(signedWith(SIGN_OFF.replace("5713 SE 82nd Ave, ", ""))).toEqual({ ok: false, reason: "missing_address" });
  });

  test("a person's name in the sign-off", () => {
    for (const signOff of [`Best,\nMike\n${SIGN_OFF}`, `Mike Fakename, Sales Manager\n${SIGN_OFF}`, `Mike at ${SIGN_OFF}`]) {
      expect(guardReply(email(BASE.listed, signOff), listed()).ok, signOff).toBe(false);
    }
  });

  test("text that is too short or too long", () => {
    expect(guardReply({ ...good, text: `Hi.\n${SIGN_OFF}` }, listed()).ok).toBe(false);
    expect(guardReply(email("We look forward to talking with you. ".repeat(60)), listed()).ok).toBe(false);
  });

  test("a claim that a listed car has sold", () => {
    expect(guardReply(adding("listed", "The Civic has sold."), listed()).ok).toBe(false);
  });

  test("a reply about a sold car that does not say it sold", () => {
    for (const line of ["Our team will follow up with you.", "It has not sold.", "It hasn't sold.", "Our team will check if it has sold."]) {
      const reply = email(`Thanks for asking about the 2020 Honda Civic EX. ${line}\n\n${CLOSE.replace(/It is currently.*?\. /, "")}`);
      expect(guardReply(reply, sold()), line).toEqual({ ok: false, reason: "sold" });
    }
  });

  test("a sold car in the subject, except to say what the email is about", () => {
    const verdict = (subject: string) => guardReply({ ...email(BASE.sold), subject }, sold()).ok;
    for (const subject of ["About the 2020 Honda Civic EX", "Your question about the 2020 Honda Civic", "The 2020 Honda Civic EX has sold"]) {
      expect(verdict(subject), subject).toBe(true);
    }
    for (const subject of ["Come see the 2020 Honda Civic EX", "The Civic is waiting"]) expect(verdict(subject), subject).toBe(false);
  });

  test("the sold car named a second time, after thanking for the question", () => {
    const reply = (first: string) => email(`${first} It has sold.\n\n${body("hours first")}`);
    for (const first of [
      "Thanks for asking about the Civic, come buy the Civic.",
      "Thanks for asking, come buy the Civic.",
      "Thanks for asking and come buy the Civic.",
    ]) {
      expect(guardReply(reply(first), sold()), first).toEqual({ ok: false, reason: "sold" });
    }
  });

  test("none of these ordinary ways to name a sold car", () => {
    for (const first of [
      "Thank you for your interest in the 2020 Honda Civic EX here at A&A MOTOR PDX. It has sold.",
      "Thanks for asking about the 2020 Honda Civic EX with 42,100 miles. It has sold.",
      "Thanks for your message. The 2020 Honda Civic EX you asked about sold recently.",
      "Thanks for asking about the 2020 Honda Civic EX, but that Civic has already sold.",
      "Thanks for asking about the 2020 Honda. It has sold.",
    ]) {
      expect(guardReply(email(`${first}\n\n${body("hours first")}`), sold()), first).toEqual({ ok: true });
    }
  });

  test("a shopper's name that is a promise", () => {
    const ctx = context("CONTACT", { lead: lead("CONTACT", { firstName: "Guaranteed Approval" }) });
    const reply = email(`Thanks for writing to us. Our team will read your message.\n\n${body("hours first")}`);
    expect(guardReply(reply, ctx)).toEqual({ ok: true });
    expect(guardReply({ ...reply, text: reply.text.replace(/^Hi [^,]+/, "Hi Guaranteed Approval") }, ctx)).toEqual({ ok: false, reason: "credit" });
  });

  const tradeOf = (make: string, model: string) =>
    context("TRADE", { lead: lead("TRADE", { tradeInfo: { year: 2015, make, model, mileage: 98400 } }) });
  const tradeReply = (line: string, car = "car") =>
    email(`Thanks for telling us about your ${car}. Our team will review the details. ${line}\n\n${body("hours first")}`);

  test.each([
    ["eleven five", "We can do eleven five."],
    ["ten", "It is yours for ten."],
    ["Twenty Thousand", "We can pay twenty thousand."],
    ["9500 dollars", "We can pay 9500 dollars."],
    ["9k", "We can pay 9k."],
    ["9500", "We can pay 9500."],
    ["Five Hundred", "We can pay five hundred."],
    ["ten", "We can pay for your Ford ten."],
    ["9500 dollars", "We can pay for your Ford 9500 dollars."],
    ["F-150", "The F-150 sounds good."],
  ])("an amount typed as the trade model %j: %s", (model, line) => {
    expect(guardReply(tradeReply("", "2015 Ford"), tradeOf("Ford", model))).toEqual({ ok: true });
    expect(guardReply(tradeReply(line, "2015 Ford"), tradeOf("Ford", model))).toEqual({ ok: false, reason: "number" });
  });

  test.each([
    ["Jeep", "Grand Cherokee"], ["Dodge", "Grand Caravan"], ["Ford", "Five Hundred"], ["Ford", "F-150"], ["BMW", "3 Series"],
    ["Mazda", "CX-5"], ["Mazda", "3"], ["Tesla", "Model 3"], ["Chrysler", "300"], ["Ram", "1500"], ["Ford", "Focus"],
  ])("a trade car named with its make: %s %s", (make, model) => {
    const ctx = tradeOf(make, model);
    for (const name of [`2015 ${make} ${model}`, `${make} ${model}`, `2015 ${make} ${model} with 98,400 miles`]) {
      expect(guardReply(tradeReply(`Please bring the title for your ${make} ${model}.`, name), ctx), name).toEqual({ ok: true });
    }
  });

  test("a trade car whose make was typed into the model too", () => {
    for (const [make, model] of [["Ford", "Ford F-150"], ["chevy", "Chevy C1500"], ["Chevrolet", "chevrolet C1500"]]) {
      const name = `2015 ${make === "Ford" ? "Ford F-150" : "Chevrolet C1500"}`;
      expect(guardReply(tradeReply("", name), tradeOf(make, model)), model).toEqual({ ok: true });
    }
  });

  test("neither the word one nor a trade car with a number word in its name", () => {
    expect(guardReply(adding("listed", "One of our team will call you, and this one is currently listed."), listed())).toEqual({ ok: true });
    const tradeInfo = { year: 2015, make: "Jeep", model: "Grand Cherokee", mileage: 98400 };
    const ctx = context("TRADE", { lead: lead("TRADE", { tradeInfo }) });
    expect(guardReply(email(`Thanks for telling us about your 2015 Jeep Grand Cherokee. Our team will review the details.\n\n${body("hours first")}`), ctx)).toEqual({ ok: true });
  });

  test("a similar car with the sold car's name is allowed only when it is told apart", () => {
    const verdict = (line: string) => guardReply(email(`Thanks for asking about the 2020 Honda Civic EX. That car has sold. ${line}\n\n${body("hours first")}`), soldTwin()).ok;
    expect(verdict("We have another 2020 Honda Civic EX currently listed.")).toBe(true);
    expect(verdict("A 2020 Honda Civic EX with 30,500 miles is currently listed.")).toBe(true);
    expect(verdict("The 2019 Honda Civic LX is currently listed.")).toBe(true);
    expect(verdict("The 2020 Honda Civic EX is currently listed.")).toBe(false);
    expect(verdict("A 2020 Honda Civic EX with 42,100 miles is currently listed.")).toBe(false);
  });

  test("a trade car named after a promise", () => {
    const tradeInfo = { year: 2015, make: "Guaranteed", model: "Approval", mileage: 350 };
    const ctx: ReplyContext = context("TRADE", { lead: lead("TRADE", { tradeInfo }) });
    expect(guardReply(email(`Thanks for telling us about your 2015 Guaranteed Approval. Someone from our team will contact you.\n\n${CLOSE}`), ctx).ok).toBe(false);
  });

  test("nothing for a dealer whose name has its city in it", () => {
    const ctx = { ...listed(), dealer: { ...getDealer("aamotorpdx"), name: "Portland Test Motors" } };
    expect(guardReply(email(BASE.listed, SIGN_OFF.replace("A&A MOTOR PDX", "Portland Test Motors")), ctx).ok).toBe(true);
  });
});

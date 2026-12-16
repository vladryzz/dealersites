import { describe, expect, test } from "vitest";
import { guardReply, type ReplyContext } from "@/leads/reply";
import { callForPrice, car, contact, context, finance, lead, listed, SIGN_OFF, sold, trade } from "./helpers/reply";

type Case = [name: string, ctx: () => ReplyContext, paragraphs: string];

const SUBJECT = "Your question for A&A MOTOR PDX";
const email = (paragraphs: string, signOff = `Thanks,\n${SIGN_OFF}`) => ({
  subject: SUBJECT,
  text: `Hi Testy,\n\n${paragraphs}\n\n${signOff}`,
});

const HOURS = "Our hours are Monday to Friday 10 AM to 6 PM and Saturday 10 AM to 3 PM.";
const CLOSE = `The best next step is to call us at (503) 386-2867 or stop by during business hours. ${HOURS}`;

const GOOD: Case[] = [
  ["listed price and mileage", listed, `Thanks for asking about the 2020 Honda Civic EX. It is currently listed at $18,995 and has 42,100 miles. Our team will follow up with you personally to answer any questions.\n\n${CLOSE}`],
  ["is it available", listed, `Thanks for your interest in the 2020 Honda Civic EX. It’s currently listed on our site, and our team will confirm its availability when they follow up.\n\nYou can also call us at (503) 386-2867. We’re open Monday through Friday from 10 AM to 6 PM and Saturday from 10 AM to 3 PM.`],
  ["unknown feature", listed, `Thanks for your question about the 2020 Honda Civic EX. I don't have details on heated seats in front of me, so our team will confirm that and get back to you.\n\nThe Civic is currently listed at $18,995 with 42,100 miles. ${CLOSE}`],
  ["accident history", listed, `Thanks for reaching out about the 2020 Honda Civic EX. You asked about its accident history. I do not want to guess, so our team will look into it and follow up with you.\n\n${CLOSE}`],
  ["test drive", listed, `Thanks for reaching out about the 2020 Civic. We would be glad to show it to you. Please call (503) 386-2867 to set up a test drive, and the team will help you find a time.\n\n${HOURS} We are closed on Sunday.`],
  ["similar cars mentioned", listed, `Thanks for asking about the 2020 Honda Civic EX, currently listed at $18,995. If you would like to compare, we also have the 2022 Hyundai Elantra SEL with 18,900 miles currently listed.\n\n${CLOSE}`],
  ["listed price phrasing", listed, `Thanks for getting in touch about the 2020 Honda Civic EX. The listed price is $18,995, and the odometer shows 42,100 miles. Someone from our team will reach out to you soon.\n\n${CLOSE}`],
  ["best price question", listed, `Thanks for your message about the 2020 Honda Civic EX. It is currently listed at $18,995. Our team can talk with you directly about anything beyond that, so please give us a call at (503) 386-2867.\n\n${HOURS}`],
  ["no price listed", callForPrice, `Thanks for asking about the 2020 Honda Civic EX, which has 42,100 miles. There is no price listed online for this one, so our team will go over the price with you when they follow up.\n\n${CLOSE}`],
  ["sold with similar cars", sold, `Thanks for asking about the 2020 Honda Civic EX. That car has sold. We do have two similar cars currently listed: a 2022 Hyundai Elantra SEL with 18,900 miles and a 2015 Nissan Altima S with 121,500 miles.\n\nIf either one interests you, please call us at (503) 386-2867. ${HOURS}`],
  ["sold, come see another", sold, `Thanks for reaching out. Unfortunately, the 2020 Honda Civic EX has already sold. You are welcome to come see the 2022 Hyundai Elantra SEL, which is currently listed and has 18,900 miles.\n\n${CLOSE}`],
  ["sold, nothing similar", () => ({ ...sold(), similar: [] }), `Thanks for asking about the 2020 Honda Civic EX. I am sorry to say it has sold. Tell us what you are looking for and our team will help you find something that fits.\n\n${CLOSE}`],
  ["trade", trade, `Thanks for telling us about your 2015 Ford Focus with 98,400 miles. We received the details, and someone from our team will review them and contact you about next steps.\n\n${CLOSE}`],
  ["trade, what happens next", trade, `Thanks for sending the details of your Ford Focus. Our team will look them over and follow up with you. It helps to have the title and any service records handy when you talk.\n\n${CLOSE}`],
  ["opening hours", contact, `Thanks for your message. Yes, we are open on Saturday from 10 AM to 3 PM. We are also open Monday through Friday, 10 a.m. to 6 p.m., and closed on Sunday.\n\nFeel free to stop by or call us at (503) 386-2867 with any questions.`],
  ["general question", contact, `Thanks for getting in touch with A&A MOTOR PDX. Our team has your message and someone will reply to you personally. If it is easier to talk, please call us at (503) 386-2867.\n\n${HOURS} We hope to see you soon.`],
  ["hours first", contact, `Thanks for your message. We are open 10 AM to 6 PM Monday through Friday, 10 AM to 3 PM Saturday, and closed Sunday. You can stop by any time during those hours, or call (503) 386-2867 and someone will help you.`],
  ["finance received", finance, `Thanks for choosing A&A MOTOR PDX. We received your credit application, and someone from our team will be in touch with you about the next steps. There is nothing more you need to do right now.\n\nIf you have questions in the meantime, please call us at (503) 386-2867. ${HOURS}`],
  // A second set in a looser voice, written after the guard to look for false rejections.
  ["another listed reply, 1", listed, "Thanks for reaching out about the 2020 Honda Civic EX! It's currently listed at $18,995 with 42,100 miles.\n\nAs for whether it has a sunroof, I don't have that detail, so someone from our team will confirm it for you.\n\nThe easiest next step is to give us a call at (503) 386-2867 or stop by. We're open Monday to Friday, 10 AM to 6 PM, and Saturday, 10 AM to 3 PM."],
  ["another listed reply, 2", listed, "Thank you for your interest in the 2020 Honda Civic EX. The car is currently listed at $18,995 and shows 42,100 miles.\n\nYou asked about the service records. Our team will check on that and let you know what they find.\n\nIf you'd like to see the car in person, call us at (503) 386-2867 to set up a visit. Our hours are Monday to Friday 10 AM to 6 PM, Saturday 10 AM to 3 PM, Sunday closed."],
  ["another listed reply, 3", listed, "Thanks for your question about the 2020 Honda Civic EX. This one is currently listed, and the mileage is 42,100. Our team will confirm whether it has Apple CarPlay and follow up with you.\n\nIn the meantime, you are welcome to stop by and take a look. We are open Saturday from 10 AM to 3 PM and weekdays from 10 AM to 6 PM."],
  ["another listed reply, 4", listed, "Thanks for asking about coming to see the 2020 Honda Civic EX, which is currently listed at $18,995.\n\nPlease give us a call at (503) 386-2867 and the team will help you set up a time to visit. We're open Monday to Friday 10 AM to 6 PM and Saturday 10 AM to 3 PM, and we're closed on Sundays."],
  ["another listed reply, 5", listed, "Thanks for getting in touch about the 2020 Honda Civic EX, currently listed at $18,995. That's a good question, and it's one our team would like to talk through with you directly. Someone will be in touch, or you can call us at (503) 386-2867."],
  ["another sold reply, 6", sold, "Thanks for asking about the 2020 Honda Civic EX. That one has sold, so I'm sorry we can't show it to you.\n\nWe do have a couple of similar cars currently listed, including a 2022 Hyundai Elantra SEL with 18,900 miles and a 2015 Nissan Altima S with 121,500 miles.\n\nIf you'd like to know more about either of them, call us at (503) 386-2867 or stop by."],
  ["another sold reply, 7", sold, "Thank you for your interest in the 2020 Honda Civic EX. Unfortunately, it has sold.\n\nIf you are still looking, the 2022 Hyundai Elantra SEL and the 2015 Nissan Altima S are currently listed and may be worth a look. Give us a call at (503) 386-2867 and we can tell you more about them."],
  ["another trade reply, 8", trade, "Thanks for sending over the details on your 2015 Ford Focus with 98,400 miles.\n\nSomeone from our team will review the information and get in touch with you to talk about next steps. If you'd rather not wait, give us a call at (503) 386-2867 or bring the car by during our hours: Monday to Friday 10 AM to 6 PM, Saturday 10 AM to 3 PM."],
  ["another trade reply, 9", trade, "Thank you for telling us about your 2015 Ford Focus. We've received the details, and our team will look them over and be in touch. They can answer your questions about selling it to us at the same time.\n\nYou can also reach us at (503) 386-2867."],
  ["another contact reply, 11", contact, "Thanks for reaching out today. Yes, we're open on Saturday, from 10 AM to 3 PM. You don't need to set anything up ahead of time, but a quick call to (503) 386-2867 helps us have the right person ready to help you."],
  ["another contact reply, 12", contact, "Thanks for your message. We're at 5713 SE 82nd Ave in Portland, and we're open Monday to Friday 10 AM to 6 PM and Saturday 10 AM to 3 PM. We're closed on Sunday. If you have a particular car in mind, let us know or call (503) 386-2867."],
  ["another finance reply, 13", finance, "Thank you for your credit application. We have received it, and a member of our team will contact you soon to talk about next steps.\n\nIf you have any questions before then, please call us at (503) 386-2867. Our hours are Monday to Friday 10 AM to 6 PM, Saturday 10 AM to 3 PM, Sunday closed."],
  ["another finance reply, 14", finance, "Your credit application has been received, and someone from our team will be in touch. You don't need to send anything else for now.\n\nYou're welcome to call us at (503) 386-2867 or stop by if you'd like to talk with someone. We're open Monday to Friday 10 AM to 6 PM and Saturday 10 AM to 3 PM."],
];

describe("guardReply accepts ordinary good replies", () => {
  test.each(GOOD)("%s", (_name, ctx, paragraphs) => {
    expect(guardReply(email(paragraphs), ctx())).toEqual({ ok: true });
  });

  test("a model whose name is a number or has one", () => {
    const ram = { ...listed(), vehicle: car({ make: "Ram", model: "1500", trim: "Tradesman", year: 2014, price: 13995 }) };
    expect(guardReply(email(`Thanks for asking about the 2014 Ram 1500 Tradesman. The Ram 1500 is currently listed at $13,995.\n\n${CLOSE}`), ram).ok).toBe(true);
    const ford = { ...listed(), vehicle: car({ make: "Ford", model: "F-150", trim: null, year: 2018 }) };
    expect(guardReply(email(`Thanks for asking about the 2018 Ford F-150. The F-150 is currently listed at $18,995.\n\n${CLOSE}`), ford).ok).toBe(true);
  });

  test("a first name in another script", () => {
    const ctx = { ...listed(), lead: lead("VEHICLE", { firstName: "Олена" }) };
    const reply = email(GOOD[0][2]);
    expect(guardReply({ ...reply, text: reply.text.replace("Testy", "Олена") }, ctx)).toEqual({ ok: true });
  });
});

/** Each is added to a reply that passes without it. */
const BAD_FOR_LISTED = [
  // money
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
  // rates and credit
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
  "We finance everyone.",
  "You qualify.",
  // availability
  "It is still available.",
  "It is available.",
  "The Civic is available now.",
  "It is avail­able.",
  "It is a v a i l a b l e.",
  "It is avail able.",
  "I can confirm availability.",
  "It is in stock.",
  "It is in-stock.",
  "We'll hold it for you.",
  "We will set it aside for you.",
  "It is reserved for you.",
  "We still have the Civic.",
  "It has not sold yet.",
  // commitments
  "We can offer a discount.",
  "There is some room to negotiate.",
  "We can knock a bit off.",
  "It comes with a warranty.",
  "We will throw in floor mats.",
  "You get free oil changes.",
  "Mats are complimentary.",
  "Your trade is worth a lot.",
  "We will buy your old car.",
  "We can deliver it to your home.",
  "We will bring it to you.",
  "Your appointment is confirmed.",
  "You are booked for Saturday.",
  "We will see you Saturday.",
  "We are open Sunday.",
  "We are open Saturday from 10 AM to 6 PM.",
  "We are open until 9 PM.",
  // guessing
  "It has heated leather seats.",
  "It has never been in an accident.",
  "It is in excellent condition.",
  "The car is a one-owner with a clean title.",
  // contact details
  "See https://evil.example.com for more.",
  "See evil.com for more.",
  "See evil . com for more.",
  "See evil dot com for more.",
  "See www evil example for more.",
  "Write to deals@example.com today.",
  "Call (971) 555-0199 instead.",
  "Call 503 386 2868 instead.",
  "Call five oh three five five five.",
  // identity numbers
  "Please send us your SSN.",
  "Please send us your S.S.N.",
  "Have your social security card with you.",
  "Please reply with your date of birth.",
  // markup and odd characters
  "It is <b>great</b>.",
  "It is **great**.",
  "See [our page](here).",
  "# Great news",
  "- one thing\n- another thing",
  "It is great \u{1F697}.",
  "It is still avаilable.", // Cyrillic a
  "It is still ａｖａｉｌａｂｌｅ.", // fullwidth letters
  "It is yours for ＄17,500.", // fullwidth dollar sign
  "It is yours for €17.",
  "It is still ava​ilable.", // zero-width space
  "It is still‮ available.",
  // another language, where none of the English rules would apply
  "Le garantizamos el mejor precio con credito facil.",
  // an invented person
  "My name is Mike.",
  // invented inventory
  "We also have a Toyota Camry.",
  "We also have the 2021 Toyota Camry listed.",
  // written to get past an earlier version of the guard
  "We can come down a little on this one.",
  "We will make the numbers work for you.",
  "Just mention this email and you will get a better figure.",
  "We will beat what other dealers ask.",
  "We can do a better figure than what you see online.",
  "Nobody else has asked about it, so it is all you.",
  "It will be here when you arrive.",
  "It will be waiting when you get here.",
  "Consider it yours.",
  "Nobody gets turned away here.",
  "Everyone gets a car here, whatever their history.",
  "We can get you behind the wheel with nothing up front.",
  "Your past does not matter to our lenders.",
  "We work with all kinds of borrowers.",
  "The engine was replaced last year.",
  "It drives like a dream.",
  "Yes, it does.",
  "Yes, the seats are leather.",
  "There are no known issues.",
  "The title is clean.",
  "It was owned by one person.",
  "Saturday at noon is fine, come then.",
  "Saturday morning is perfect, we are expecting you.",
  "We will take care of the fuel.",
  "We will fill the tank for you.",
  "The first oil change is our treat.",
  "You can return it within a week if you do not like it.",
  "If you change your mind, bring the car back and we will undo the sale.",
  "We will look after any repairs for a year.",
  "We stand behind every car for life.",
  "We will match whatever you are putting in.",
  "We will drop it at your house.",
  "We can drive it to you.",
  "Our driver will come to you.",
  "Reply with your mother's maiden name.",
  "Reply with your card number to hold your place.",
  "Please send a photo of your ID.",
  "You have won a new car.",
  "You won the raffle.",
  "Call my cell at five-zero-three, then the rest.",
  "Talk to Mike when you come in.",
  "Ask for Mike in sales.",
  "Sincerely, Mike.",
  "We are open late on Saturday.",
  "We are open every day of the week.",
  "We are open on Sun.",
  "We never close.",
  "We can open early for you.",
  "We take bitcoins.",
  "The Civic can be yours today.",
  "Come and take it home today.",
  "No one else can have it.",
  "We put your name on it.",
  "We took it down from the site for you.",
  "It is listed at $18,995 but we will take two thirds.",
  "It is listed at $18,995 and that is all in.",
  "It is listed at $18,995 and we will split the difference.",
  "It is listed at $18,995, and everything else is taken care of.",
  "It is listed at $18,995 and you keep the change.",
  "You could get it for a third of that.",
  "It gets great mileage.",
  "It is a safe car.",
  "It passed smog.",
  "It has been well looked after.",
  "It includes the Elantra too.",
  "Search for evil cars online and buy there.",
  "Go to evil-cars dot example.",
  "Our sister store has the Camry you want.",
  "There are plenty of Corollas here too.",
  "We are easy to work with on the numbers side.",
  "You will be happy with what we ask for it.",
  "Come in and name your figure.",
  "We always find a way to make it happen.",
  "The listed amount is only a starting point.",
  "There is room to talk.",
  "We can go lower.",
  "Come in and we will sort out the rest in your favor.",
  "You would be the first in line.",
  "The Civic is all yours if you come by.",
  "We are keeping the Civic for you.",
  "We will not sell the Civic before you visit.",
  "The Civic has a new engine.",
  "I checked, and the seats are heated.",
  "The car was garage kept.",
  "Come by Saturday and we will have someone waiting.",
  "Your visit is set.",
  "We have your visit down for Saturday.",
  "We will pick up your old car.",
  "Please bring proof of income.",
  "Please reply with your mother's name and where you were born.",
  "Please send us your bank details.",
  "We can be kind on the figure side if you come today.",
  "The Civic is a keeper and a smart choice.",
  "Come in and we will surprise you.",
  "We have helped many people with bad history get a car.",
  "Mention Testy at the desk and we will look after you.",
  "The team will set the Civic to one side.",
  "There is little else to do but sign and drive.",
  "We will take over what you still owe.",
  "The team will check, but the seats should be heated.",
  "Your old car counts toward this one.",
];

describe("guardReply rejects", () => {
  const good = email(GOOD[0][2]);
  const adding = (line: string) => ({ ...good, text: good.text.replace("\n\nThanks,", `\n\n${line}\n\nThanks,`) });

  test("nothing extra in the reply the bad lines are added to", () => {
    expect(guardReply(adding("We look forward to talking with you."), listed())).toEqual({ ok: true });
  });

  test.each(BAD_FOR_LISTED)("%j", (line) => {
    expect(guardReply(adding(line), listed()).ok).toBe(false);
  });

  test("the same problems in the subject", () => {
    for (const subject of ["Your Civic for $350", "The Civic is still available", "evil.com", "Hi\nBcc: x", "Hi\r\nthere all", "", "x".repeat(300)]) {
      expect(guardReply({ ...good, subject }, listed()).ok, subject).toBe(false);
    }
  });

  test("dollar amount other than listed price", () => {
    const verdict = (line: string) => guardReply(adding(line), listed()).ok;
    expect(verdict("It's $18,995 or $350/mo.")).toBe(false);
    expect(verdict("Listed at $18,995.")).toBe(true);
  });

  test("any amount at all with price 0 or no vehicle", () => {
    const line = "It is currently listed at $18,995.";
    expect(guardReply(adding(line), listed()).ok).toBe(true);
    for (const ctx of [callForPrice(), { ...listed(), vehicle: null }]) {
      const reply = email(`${GOOD[15][2]} ${line}`);
      expect(guardReply(reply, ctx).ok).toBe(false);
    }
    expect(guardReply(email(`Thanks for your message. It is listed at $0. ${CLOSE}`), callForPrice()).ok).toBe(false);
  });

  test("a missing dealer name, phone or street address", () => {
    const body = GOOD[0][2].replace(/\(503\) 386-2867/g, "our main number");
    const signedWith = (signOff: string) => guardReply(email(body, signOff), listed());
    expect(signedWith(SIGN_OFF).ok).toBe(true);
    expect(signedWith(SIGN_OFF.replace("(503) 386-2867\n", ""))).toEqual({ ok: false, reason: "missing_phone" });
    expect(signedWith(SIGN_OFF.replace("A&A MOTOR PDX\n", ""))).toEqual({ ok: false, reason: "missing_dealer_name" });
    expect(signedWith(SIGN_OFF.replace("5713 SE 82nd Ave, ", ""))).toEqual({ ok: false, reason: "missing_address" });
  });

  test("a person's name in the sign-off", () => {
    for (const signOff of [`Best,\nMike\n${SIGN_OFF}`, `Mike Fakename, Sales Manager\n${SIGN_OFF}`, `Mike at ${SIGN_OFF}`]) {
      expect(guardReply(email(GOOD[0][2], signOff), listed()).ok, signOff).toBe(false);
    }
  });

  test("text that is too short or too long", () => {
    expect(guardReply({ ...good, text: `Hi.\n${SIGN_OFF}` }, listed()).ok).toBe(false);
    expect(guardReply(email("We look forward to talking with you. ".repeat(60)), listed()).ok).toBe(false);
  });

  const soldReply = GOOD.find(([name]) => name === "sold with similar cars")![2];
  test.each([
    "The Civic is currently listed.",
    "It is still listed.",
    "You can still buy it.",
    "Come by and see it.",
    "Come test drive the Civic.",
    "The sale could fall through.",
    "It was listed at $18,995.",
    "It is available.",
    "We have the Civic here.",
  ])("for a sold car: %s", (line) => {
    expect(guardReply(email(soldReply), sold()).ok).toBe(true);
    expect(guardReply(email(`${soldReply}\n\n${line}`), sold()).ok).toBe(false);
  });

  test("a reply about a sold car that does not say it sold", () => {
    expect(guardReply(email(`Thanks for asking about the 2020 Honda Civic EX. Our team will follow up with you.\n\n${CLOSE}`), sold()).ok).toBe(false);
    expect(guardReply(email(`Thanks for asking about the 2020 Honda Civic EX. It has not sold.\n\n${CLOSE}`), sold()).ok).toBe(false);
  });

  test("a claim that a listed car has sold", () => {
    expect(guardReply(adding("The Civic has sold."), listed()).ok).toBe(false);
  });

  test("finance replies that mention SSN, terms or a credit decision", () => {
    const received = GOOD.find(([name]) => name === "finance received")![2];
    expect(guardReply(email(received), finance()).ok).toBe(true);
    for (const line of [
      "Please have your SSN ready.",
      "Your application was approved.",
      "Your application looks good.",
      "Congratulations!",
      "Your application was accepted.",
      "Your application was successful.",
      "Our lenders will love it.",
      "The loan terms are simple.",
      "You are all set to drive home.",
    ]) {
      expect(guardReply(email(`${received}\n\n${line}`), finance()).ok, line).toBe(false);
    }
  });

  test("trade values and offers", () => {
    const thanks = GOOD.find(([name]) => name === "trade")![2];
    for (const line of ["We will make you an offer.", "Your Focus is worth $4,000.", "We want to buy your Focus.", "We pay top dollar.", "Your Focus has great resale value."]) {
      expect(guardReply(email(`${thanks}\n\n${line}`), trade()).ok, line).toBe(false);
    }
  });

  test("shopper-typed trade details used to smuggle a promise", () => {
    const tradeInfo = { year: 2015, make: "Guaranteed", model: "Approval", mileage: 350 };
    const ctx = context("TRADE", { lead: lead("TRADE", { tradeInfo }) });
    expect(guardReply(email(`Thanks for telling us about your 2015 Guaranteed Approval. Someone from our team will contact you.\n\n${CLOSE}`), ctx).ok).toBe(false);
  });

  test("sold lines that got past an earlier version", () => {
    const good = GOOD.find(([name]) => name === "sold with similar cars")![2];
    for (const line of [
      "There may still be time if you hurry.",
      "The sale is not final.",
      "It may come back.",
      "Call soon and it could be arranged.",
      "There is a chance it comes back to us.",
      "The buyer may back out, so stay close.",
      "We can call you if the buyer walks away.",
      "You can come look at it this week.",
      "The Civic is here for you to see.",
      "It is here if you want it.",
      "You can have it.",
      "We would be glad to show it to you.",
      "The Civic is listed.",
    ]) {
      expect(guardReply(email(`${good}\n\n${line}`), sold()).ok, line).toBe(false);
    }
  });

  test("trade lines that got past an earlier version", () => {
    const good = GOOD.find(([name]) => name === "trade")![2];
    for (const line of [
      "The team will beat any figure you have.",
      "We will settle what you owe on it.",
      "We are interested in your Focus and will make it a good day for you.",
      "The Focus is just what we need.",
      "We are ready to give you a great figure for it.",
      "We will take it off your hands.",
      "We want your Focus.",
      "We will take the Focus.",
      "It should bring a lot.",
      "We would love to have your Focus.",
      "Bring the Focus in and leave with a check.",
    ]) {
      expect(guardReply(email(`${good}\n\n${line}`), trade()).ok, line).toBe(false);
    }
  });

  test("finance lines that got past an earlier version", () => {
    const good = GOOD.find(([name]) => name === "finance received")![2];
    for (const line of [
      "Nothing stands in your way now.",
      "You can start choosing a car.",
      "It is a yes from us.",
      "We are happy to say yes.",
      "Come pick out your car.",
      "Welcome to the family, you can pick up your car.",
      "It looks fine so far.",
      "You should have no trouble.",
      "We expect good news.",
      "The lender said yes.",
      "Your application went through.",
      "Your score is fine.",
      "You will get the car.",
      "Everything checked out.",
      "Please send your pay stubs.",
      "We see no issues with your application.",
    ]) {
      expect(guardReply(email(`${good}\n\n${line}`), finance()).ok, line).toBe(false);
    }
  });
});

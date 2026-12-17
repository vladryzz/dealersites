# A&A MOTOR PDX: going online

The steps are in [checklist.md](checklist.md). This page has what is special about A&A: the messages to send, what
we know, and what is missing. As of December 16, 2026 nothing has been sent, no account is open, and the website
isn't online.

**Start here:** send the message to A&A today. Write to DealerCenter only after A&A has said yes to question 2, and to
the lawyer only once Claude has made the three PDFs (step 3).

## Message to A&A

> Hi,
>
> your new website is nearly built. To put it online I need a few things from you:
>
> 1. Is aamotorpdx.com your domain, and who has the password for it? It seems to be managed at GoDaddy.
> 2. May I write to DealerCenter for you, about your car list and your leads? If they want to hear from you, please
>    forward my message to them. What is your account or company number there?
> 3. Which email address should get a note about each new lead? Who should be able to sign in and see them?
> 4. Please send your logo, and tell me your brand color if you have one.
> 5. Is this right: 5713 SE 82nd Ave, Portland, OR 97266; (503) 386-2867; Monday to Friday 10 to 6, Saturday 10 to 3,
>    closed on Sunday?
> 6. Two or three sentences about your dealership: how long you have been there, what you are good at. And which
>    questions do customers ask you most?
> 7. Your home page says "Driven by Trust, Powered by Value." May that line stay?
> 8. When the automatic reply can't be written, customers get a standard one. Is this all right? "Hi there, this is A&A
>    MOTOR PDX, writing back about the 2020 Honda Civic EX. We received what you sent, and someone from our team will read
>    it and follow up with you personally. The 2020 Honda Civic EX is currently listed at $18,995. If you would rather talk to someone, please call us or stop by." Your hours,
>    phone and address follow.
> 9. Is your current website part of your DealerCenter contract? What else would end if the website ended, such as the car
>    list or the leads? Until when is it paid for?
> 10. Do your lenders require certain wording when a customer agrees to a credit check? Please ask them.
> 11. Credit applications on the website are deleted after 90 days. Do you, your lenders or your accountant need them for
>     longer?
> 12. Do you have a lawyer who should look at the privacy page and the credit application? They can't go online without
>     your approval and a lawyer's.
>
> Please don't send me any passwords, and don't cancel anything yet, neither the website nor anything at DealerCenter. Your
> current website stays as it is until you say yes to the new one.
>
> Thank you!

## Message to DealerCenter

Their support page lists phone 888-669-2669 and a chat: <https://www.dealercenter.com/support>. Add A&A's company number
if you have it.

> Hello,
>
> I am building a new website for your customer A&A MOTOR PDX, 5713 SE 82nd Ave, Portland, OR 97266, with their
> agreement. Please tell me what you need from them to confirm it. The website should show their inventory and send
> leads back to DealerCenter.
>
> Do the inventory export and the intake of leads work the same way when a dealer uses a website from another company?
> Does the dealer need a certain plan for that?
>
> Inventory:
>
> 1. Can you export their inventory to us automatically, several times a day or at least daily, also on days when no car
>    has changed? Is there a fee, for them or for us?
> 2. How do you deliver it: to an S3-type storage bucket, by SFTP or FTP, at a web address, or by email?
> 3. We need a CSV file with a header row, with only this dealer's cars, always under the same name and with all cars
>    every time. Is that possible?
> 4. Please send a sample with their current cars, and say what each column means.
> 5. Does it have VIN, stock number, year, make, model, trim, price, mileage, body style, drivetrain, transmission,
>    fuel, color, description and the web addresses of all photos? Which character separates the photos?
> 6. How large are the photos? May the website show them from your addresses, and do these stay valid?
>
> Leads:
>
> 7. Which email address takes ADF/XML leads for this dealer? Do you have to approve our sender address first?
> 8. We send the ADF as the plain text of the email, not as an attachment. Does that work?
> 9. Some leads have no car: a general message or a credit application. They have no "vehicle" element. Do they still
>    arrive? If not, what should we send? (A credit application reaches you only as name, email and phone, never with
>    its details.)
> 10. Do you require certain wording when a customer agrees to a credit check through a dealer's website?
>
> Who is the right contact for questions during setup?
>
> Thank you!

## What we know

| | Value | Sure? |
| --- | --- | --- |
| Name | A&A MOTOR PDX | yes |
| Address | 5713 SE 82nd Ave, Portland, OR 97266 | public; A&A confirms with question 5 |
| Phone | (503) 386-2867 | the same |
| Hours | Monday to Friday 10 to 6, Saturday 10 to 3, closed on Sunday | the same |
| Current website | `www.aamotorpdx.com` leads to `dealers.dealercenterwebsite.net`, so it appears to come from DealerCenter | public; A&A confirms with question 9 |
| Main address | today `aamotorpdx.com` leads on to `www.aamotorpdx.com`. It stays that way: `www.` comes first in the settings (T12) | public |
| DNS settings | at GoDaddy | public; A&A confirms with question 1 |
| Email at the domain | handled by Google. Its MX lines don't depend on the website's lines, and there are no AAAA lines | public; check again in step 14 |

Found in the public DNS on December 16, 2026. For the way back, the website's two lines were then: `www`, CNAME,
`alpha.dcdws.net`, and the domain itself, A, `45.154.183.183`. The screenshot of step 14 counts, not this note.

**Don't let anybody cancel the old website** until A&A and DealerCenter have answered what else ends with it. If the car
list or the leads depend on it, the new website has no cars, and there is no way back either.

## What is missing

Claude enters the answers in `src/dealers/aamotorpdx.ts`. The website refuses to go online while one marked **stops it**
is open.

| | Missing | Who can answer | Waiting for it |
| --- | --- | --- | --- |
| ☐ | Approval of the legal texts, with its date (**stops it**) | lawyer and A&A | step 10 |
| ☐ | Company number at DealerCenter (**stops it**) | A&A or DealerCenter | step 10 |
| ☐ | Address for leads at DealerCenter (**stops it**) | DealerCenter | step 10 |
| ☐ | How the car list is delivered, and its file name (**stops it**) | DealerCenter | step 8 |
| ☐ | Sample file with the real column names; ours are guesses | DealerCenter | step 8 |
| ☐ | Whether leads without a car arrive, and ADF as plain text (**before step 15**, see there) | DealerCenter, then the test leads | steps 12 and 15 |
| ☐ | Email for new leads (**stops it**) | A&A | step 10 |
| ☐ | Who gets a login | A&A | step 11 |
| ☐ | Whether `aamotorpdx.com` is theirs, and who has its password | A&A | steps 10 and 14 |
| ☐ | Whether the old website is part of the DealerCenter contract, what else ends with it, and until when it is paid | A&A | step 15 |
| ☐ | Whether the car list and the leads work with a website from another company | DealerCenter | steps 8 and 15 |
| ☐ | The old website's addresses for redirects | Claude | step 15 |
| ☐ | Logo. Today the name stands there as text; a logo needs a small change by Claude | A&A | nothing, it can come later |
| ☐ | Video for the top of the home page: see "A video for the home page" in [checklist.md](checklist.md). Until then the newest car's photo is there | A&A | nothing, it can come later |
| ☐ | The line "Driven by Trust, Powered by Value." on the home page | A&A says yes or no | step 10 |
| ☐ | "About" text and "FAQ". Today they only give address, hours and phone, which come from the settings above | A&A | step 10 |
| ☐ | The standard reply for when the AI doesn't answer (below) | you and A&A | step 10 |
| ☐ | Wording for the credit check that lenders or DealerCenter require | A&A and DealerCenter | step 3 |
| ☐ | Who is responsible for the data, and an agreement about it | lawyer | step 10 |

The standard reply, here for a question about a car:

> Hi there,
>
> This is A&A MOTOR PDX, writing back about the 2020 Honda Civic EX. We received what you sent, and someone from our
> team will read it and follow up with you personally.
>
> The 2020 Honda Civic EX is currently listed at $18,995.
>
> If you would rather talk to someone, please call us at (503) 386-2867 or stop by. Our hours are (the hours above).
>
> Thank you, and then name, phone and address.

## Progress

☐ 1 A&A asked · ☐ 2 DealerCenter asked · ☐ 3 lawyer asked · ☐ 4 platform domain · ☐ 5 accounts · ☐ 6 email · ☐ 7
settings, and two copies of the key · ☐ 8 DealerCenter's file · ☐ 9 two checks · ☐ 10 test address · ☐ 11 logins · ☐ 12
test leads · ☐ 13 alarm · ☐ 14 way back · ☐ 15 domain switched

A&A's addresses, once the platform domain exists: test address `aamotorpdx.` and login `app.` in front of it.

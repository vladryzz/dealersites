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
> 3. Every inquiry and credit application will go to DealerCenter, as a new lead. Who answers them there? The website
>    has a login of its own, for opening whole credit applications: who should have one?
> 4. Please send your logo, and tell me your brand color if you have one.
> 5. Is this right: 5713 SE 82nd Ave, Portland, OR 97266; (503) 386-2867; Monday to Friday 10 to 6, Saturday 10 to 3,
>    closed on Sunday?
> 6. Two or three sentences about your dealership: how long you have been there, what you are good at. And which
>    questions do customers ask you most? Do many come from Vancouver, WA?
> 7. Your home page says "Driven by Trust, Powered by Value." May that line stay?
> 8. The new website sends customers no emails: DealerCenter answers them. Does it answer new leads by itself today, and
>    which DealerCenter plan do you have? If it can send texts by itself, please leave that off for leads from the
>    website: its customers haven't agreed to texts.
> 9. Is your current website part of your DealerCenter contract? What else would end if the website ended, such as the car
>    list or the leads? Until when is it paid for?
> 10. Do your lenders require certain wording when a customer agrees to a credit check? Please ask them.
> 11. Credit applications on the website are deleted after 90 days. Do you, your lenders or your accountant need them for
>     longer?
> 12. Do you have a lawyer who should look at the privacy page and the credit application? They can't go online without
>     your approval and a lawyer's.
> 13. In which month and year did you open, and how many cars have you sold in all? Only a number you can back up, such
>     as from your sales records. It goes on the home page.
> 14. Please send the link to your Google reviews, and pick three to six that should be on the home page, word for word.
>     Please ask those customers whether that is all right. The page also links to all your reviews.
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
>    arrive? If not, what should we send?
> 10. Do you require certain wording when a customer agrees to a credit check through a dealer's website?
>
> Credit applications:
>
> 11. The website has a credit application of its own, stored encrypted. By email you get only the name, email and phone
>     from it, never a Social Security number or date of birth. Is there an official way to send you the **whole**
>     application from our server, so that it opens in the dealer's account: an interface (API), or a program for partners?
>     Which plan does the dealer need, what does it cost, and how do we apply?
>
> Answering leads:
>
> 12. We want DealerCenter to answer every website lead at once by email, tell the dealer's people, and assign the lead to
>     somebody. Where is each of these turned on, and which plan does it need?
> 13. Can the automatic answers be **email only**? The website's customers haven't agreed to texts, and our leads say so.
>     How do you keep texts from going to them?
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
| ☐ | That DealerCenter answers new leads by itself, by email, and the plan for it (**before step 15**: without it nobody answers until a person does) | A&A and DealerCenter | step 12 |
| ☐ | That DealerCenter sends **no texts** to website leads (**before step 12**) | A&A and DealerCenter | step 12 |
| ☐ | An official way to send whole credit applications to DealerCenter. Until then the dealer opens them at `app.` | DealerCenter | nothing, it can come later |
| ☐ | Who gets a login | A&A | step 11 |
| ☐ | Whether `aamotorpdx.com` is theirs, and who has its password | A&A | steps 10 and 14 |
| ☐ | Whether the old website is part of the DealerCenter contract, what else ends with it, and until when it is paid | A&A | step 15 |
| ☐ | Whether the car list and the leads work with a website from another company | DealerCenter | steps 8 and 15 |
| ☐ | The old website's addresses for redirects | Claude | step 15 |
| ☐ | Logo. Today the name stands there as text; a logo needs a small change by Claude | A&A | nothing, it can come later |
| ☐ | Video for the top of the home page: see "A video for the home page" in [checklist.md](checklist.md). Until then the newest car's photo is there | A&A | nothing, it can come later |
| ☐ | The line "Driven by Trust, Powered by Value." on the home page | A&A says yes or no | step 10 |
| ☐ | "About" text and "FAQ". Today they have neutral text only: address, hours, phone, and how the website works | A&A | step 10 |
| ☐ | Month they opened, number of cars sold. No public page has either | A&A | nothing: that part of the home page stays hidden |
| ☐ | Link to their Google reviews, the rating with its month, three to six reviews | A&A | nothing: that part stays hidden |
| ☐ | That they serve Vancouver, WA, and the way from there on `/used-cars/vancouver-wa` | A&A | step 10 |
| ☐ | Wording for the credit check that lenders or DealerCenter require | A&A and DealerCenter | step 3 |
| ☐ | Who is responsible for the data, and an agreement about it | lawyer | step 10 |

## Progress

☐ 1 A&A asked · ☐ 2 DealerCenter asked · ☐ 3 lawyer asked · ☐ 4 platform domain · ☐ 5 accounts · ☐ 6 email · ☐ 7
settings, and two copies of the key · ☐ 8 DealerCenter's file · ☐ 9 database check · ☐ 10 test address · ☐ 11 logins · ☐ 12
test leads · ☐ 13 alarm · ☐ 14 way back · ☐ 15 domain switched

A&A's addresses, once the platform domain exists: test address `aamotorpdx.` and login `app.` in front of it.

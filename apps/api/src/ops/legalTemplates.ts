/**
 * VERGO's working wording for the Key Information Document, the Casual Worker
 * Agreement, the assignment confirmation and the business-client Terms of
 * Business. These are the system versions: Ops saves each as a
 * DocumentTemplate version, and any change made in Ops is a new version.
 *
 * DRAFT FOR LEGAL REVIEW. Written to the structure VERGO set out; it has not
 * been reviewed by a solicitor. See docs/VERGO-OPS.md.
 *
 * The Casual Worker Agreement is VERGO's own text (contracts/worker-agreement-v1.html,
 * December 2026) in this format. Its signature and opt-out details are not
 * merged into the text: the text is fixed when issued, and the signing record
 * (name typed, time, address, IP, browser, 48-hour opt-out) is added beneath
 * it when signed (src/ops/signedAgreement.ts).
 *
 * Format: "# " heading, "## " subheading, "- " list item, blank line between
 * paragraphs, **bold**. {{key}} is filled in when the document is issued: company.*,
 * worker.*, client.*, doc.* and today from the record; example.* (KID pay
 * example) and terms.* (commercial terms) from the values frozen into the
 * template version, so one version number always means one wording.
 */

export const KID_BODY = `# KEY INFORMATION DOCUMENT

This document contains key information about your relationship with VERGO, the employment business that will engage you and find you work with its clients, and identifies the other documents that contain further information where appropriate. Please read it before you sign your Casual Worker Agreement. It does not replace that agreement.

Worker: {{worker.name}}
Issued: {{today}}
Document: Key Information Document, version {{doc.version}}, effective {{doc.effectiveDate}}

## 1. Your employment business
Name: {{company.legalName}} trading as {{company.tradingName}} ("VERGO")
Company number: {{company.number}}
Registered office: {{company.registeredOffice}}
Contact: {{company.email}}, {{company.phone}}

## 2. Type of contract
Engagement: contract for services as a casual worker, the VERGO Casual Worker Agreement.
You are engaged by {{company.legalName}} as a worker on a casual, zero-hours basis. You are not an employee of VERGO or of any client. There are no guaranteed hours. VERGO does not have to offer you work, and you may accept or decline any Shift offered to you. Once you accept a Shift you are committed to working it.
You will work temporary assignments for VERGO's clients, mainly hospitality, event and production work in and around London and Birmingham.

## 3. Who will pay you
{{company.legalName}} will pay you. The client does not pay you.
VERGO will never delay or withhold your pay because a client has not signed or approved a timesheet.

## 4. How often you will be paid
Monthly in arrears, on the last day of each month, for all hours worked from the 1st to the last day of that month.
You may ask VERGO for an advance on pay for hours you have already worked and which have been confirmed. Advances are normally paid weekly and are deducted in full from your pay on the next Pay Date.

## 5. Minimum expected rate of pay
The hourly rate for each assignment, which is made up of your basic hourly pay plus rolled-up holiday pay of 12.07%. Your basic hourly pay will never be below the National Minimum Wage or National Living Wage that applies to you.
Rates may vary, for example by role, client, location, time of day or the experience required. You will be told the rate for each assignment in writing before it starts, in the Assignment Details.

## 6. Deductions from your pay
The following will be deducted from your pay where they apply to you:
- Income Tax through PAYE
- employee National Insurance contributions
- workplace pension contributions, where you are enrolled or have opted in
- student loan or postgraduate loan repayments, where HMRC tells VERGO to make them
- attachment of earnings orders or other deductions VERGO is required to make by law
- any advance paid to you, recovered in full on the next Pay Date (or from your final payment if the agreement ends first)
- recovery of an overpayment of wages or expenses
- any other deduction only with your prior written consent
No deduction will take your pay below the National Minimum Wage for the pay period.

## 7. Fees
VERGO does not charge you a fee for finding you work.

## 8. Holiday entitlement and holiday pay
You are entitled to paid statutory holiday under the Working Time Regulations 1998, up to 5.6 weeks a year including bank holidays. The holiday year runs from 1 January to 31 December. Because the hours you work are irregular, your holiday entitlement builds up at 12.07% of the hours you work in each pay period.
VERGO pays your holiday pay as rolled-up holiday pay: 12.07% of your basic hourly pay, paid with your wages each pay period and shown as a separate line on your payslip. Because you have already been paid for it, it is not paid again when you take the time off, so please plan for this and do take time off to rest.

## 9. Other benefits
Workplace pension: VERGO will assess you each pay period for automatic enrolment into the NEST pension scheme as the law requires, and will tell you in writing about your rights.
You may also be entitled to statutory payments such as Statutory Sick Pay and statutory family leave pay where you meet the qualifying conditions. There are no other benefits.

## 10. Representative example of pay
This example is illustrative only. It is not a promise of work, hours or pay.
Hours worked in the pay period: {{example.hours}}
Hourly base pay: {{example.hourlyRate}}
Base pay: {{example.basePay}}
Holiday pay ({{example.holidayPercent}}, rolled up): {{example.holidayPay}}
Gross pay: {{example.grossPay}}
Income Tax: {{example.incomeTax}}
Employee National Insurance: {{example.employeeNi}}
Pension contribution: {{example.pension}}
Other deductions: {{example.otherDeductions}}
Net pay: {{example.netPay}}
{{example.note}}
Your actual deductions depend on your tax code, National Insurance category, earnings in the pay period, any pension enrolment and your individual circumstances, so your own payslip will differ from this example.

## 11. Where to find further information
- Your terms: the VERGO Casual Worker Agreement.
- Each assignment: the Assignment Details VERGO sends you in writing before it starts (client, location, hours, pay rate, duties and health and safety information).
- How VERGO uses your personal data: the VERGO privacy notice at {{company.privacyUrl}}.
- Questions about this document: {{company.email}}.
`;

export const AGREEMENT_BODY = `# Casual Worker Agreement

Temporary event and hospitality staff supplied by Vergo Ltd, trading as Vergo Staffing.
Agreement version {{doc.version}}, effective {{doc.effectiveDate}}. Issued to you on {{today}}.

## Parties
(1) **VERGO LTD**, a company registered in England and Wales (company number 16627585), whose registered office is at 96 Sulivan Court, Peterborough Road, London SW6 3DB, trading as Vergo Staffing ("**VERGO**", "**we**", "**us**").
(2) **{{worker.name}}**, of the home address you give when you sign, which is shown in the signing record at the end of this Agreement ("**you**").

**Start date of this Agreement:** the date you sign it, shown in the signing record.
**Worker ID:** {{worker.number}}

## Background
VERGO is an employment business. We supply temporary event, hospitality and production staff to our clients. This Agreement sets out the terms on which we may offer you work, and what we expect from each other when you work with us.

## 1. Definitions
1.1 **Advance**: a payment made to you before the Pay Date on account of pay you have already earned (see clause 6).
1.2 **Assignment**: a period of work, made up of one or more Shifts, that you carry out for a Client after being supplied by VERGO.
1.3 **Assignment Details**: the written details of an Assignment given to you under clause 3.2 (see the template in Schedule 1).
1.4 **Client**: any person, firm or company to whom VERGO supplies you, and any of its group companies.
1.5 **Confidential Information**: has the meaning given in clause 15.1.
1.6 **Hourly Rate**: the rate of pay for an Assignment, as described in clause 5.1.
1.7 **Major Booking**: a Shift that VERGO identifies as a Major Booking in the Assignment Details, because of its size, seasonal demand or the difficulty of arranging cover.
1.8 **Pay Date**: the date in each month on which you are paid, as set out in clause 5.4.
1.9 **Shift**: a single period of work within an Assignment.

## 2. Your status
2.1 You are engaged as a **worker** on a casual, zero-hours basis. You are not an employee of VERGO or of any Client.
2.2 VERGO is not obliged to offer you any Assignment, and you are not obliged to accept any Assignment we offer. Turning down work will never count against you.
2.3 **Once you accept a Shift, you are committed to working it.** Clause 3.4 sets out what happens if you cannot.
2.4 Each Assignment is a separate engagement. Between Assignments, neither of us has any obligation to the other beyond those set out in this Agreement. Being offered Shifts regularly does not create any entitlement to future Shifts.
2.5 You are free to work for anyone else, including other agencies, at any time.
2.6 During an Assignment you will work under the supervision, direction and control of the Client, and you will also follow VERGO's reasonable instructions.
2.7 Your job title for each Assignment (for example bartender, waiter, chef, kitchen porter, barista, scare actor, themed staff or event assistant) and your place of work will be set out in the Assignment Details. Most Assignments are at venues and event sites in and around London and Birmingham.

## 3. Assignments and accepting Shifts
3.1 We may offer you Assignments through the VERGO app, by email, WhatsApp or phone.
3.2 Before you start an Assignment, we will give you the Assignment Details in writing, including:
(a) the identity of the Client and the nature of its business;
(b) the date, start and finish times and expected duration of the Assignment;
(c) the location;
(d) the role and the work you will be doing;
(e) any experience, training, qualifications or authorisations the Client or the law requires;
(f) any known health and safety risks and the steps taken to control them;
(g) your Hourly Rate and any expenses payable;
(h) the dress code and the name of your on-site contact; and
(i) whether the Shift is a Major Booking.
3.3 If we give you any of these details verbally, we will confirm them in writing by the end of the third business day after. **Please confirm your acceptance of each Shift in writing** (through the VERGO app, by WhatsApp or by email), so that we both have a record of what you have agreed to work.
3.4 **If you cannot work a Shift you have accepted**, tell VERGO directly (not only the Client) as soon as possible, and in any event at least:
(a) 24 hours before the start time of an ordinary Shift; or
(b) 7 days before the start time of a Major Booking.
This does not apply where you are prevented from attending by illness, injury or a genuine emergency, in which case you must tell us as soon as you reasonably can.
3.5 If you fail to attend a Shift you have accepted without telling us, or you withdraw without the notice required by clause 3.4, VERGO may recover from you the reasonable losses it actually incurs as a result, such as the additional cost of arranging cover at short notice. We will tell you in writing what those losses are and how they were calculated, and we will not recover more than we have actually lost. We will not deduct any such amount from your pay without your prior written agreement, and no deduction will take your pay below the National Minimum Wage for the relevant pay period.
3.6 VERGO or the Client may end an Assignment at any time. You may also end an Assignment at any time, subject to clause 3.4.
3.7 **If VERGO or the Client cancels or shortens a Shift.** If a confirmed Shift is cancelled less than 24 hours before its start time, you will be paid 4 hours at your Hourly Rate. If a Shift is ended early by VERGO or the Client, you will be paid for the greater of the hours you worked and 4 hours. This clause does not apply where you cancel or leave early by choice, or where a Shift is cancelled or ended because of your conduct.
3.8 Further rights to notice of Shifts, and to payment when Shifts are cancelled, moved or cut short at short notice, are due to come into force under the Employment Rights Act 2025. Where those rights are more generous than clause 3.7, they will apply instead.

## 4. Hours and breaks
4.1 You have no normal or guaranteed hours. Your hours for each Shift will be set out in the Assignment Details and may change to meet the Client's needs. Any extra hours are paid at your Hourly Rate unless the Assignment Details say otherwise.
4.2 If a Shift lasts more than six hours, you are entitled to an uninterrupted rest break of at least 20 minutes. Rest breaks taken during a Shift are **paid**. You are also entitled to at least 11 consecutive hours' rest between working days, and to weekly rest, under the Working Time Regulations 1998.
4.3 You will not be required to work more than an average of 48 hours per week unless you choose to sign the opt-out in Schedule 2. Signing it is voluntary. You can withdraw the opt-out at any time by giving us 7 days' written notice.

## 5. Pay
5.1 For each hour you work you will be paid the Hourly Rate set out in the Assignment Details. The Hourly Rate is made up of:
(a) your basic hourly pay; plus
(b) rolled-up holiday pay of 12.07% of your basic hourly pay (see clause 8).
Your payslip will show these two amounts separately.
5.2 Your basic hourly pay, before the holiday pay element is added, will never be less than the National Minimum Wage or National Living Wage that applies to you.
5.3 Your hours will be recorded on a timesheet confirmed by the Client's on-site person in charge and checked against VERGO's own records. Please submit your hours through the VERGO app, by email or by text, by the next day. We will never delay or withhold your pay because a Client has failed to sign or approve a timesheet. If hours are disputed, we will resolve it promptly and pay any undisputed hours on the normal Pay Date.
5.4 **You are paid monthly in arrears.** Your Pay Date is the last day of each month, covering all hours worked in the period from the 1st to the last day of that month. You will receive an itemised payslip on or before each payment, including any Advance.
5.5 Because you are paid monthly, your pay reference period for National Minimum Wage purposes is the month.
5.6 We will deduct income tax and National Insurance through PAYE, pension contributions where they apply, and any other deductions required by law.
5.7 We will only make other deductions with your prior written consent, to recover an Advance under clause 6, or to recover an overpayment of wages or expenses. No deduction will take your pay below the National Minimum Wage for the relevant pay reference period.
5.8 Expenses are only paid if stated in the Assignment Details or agreed with us in writing in advance, and require receipts. Travel to and from an Assignment is not paid unless the Assignment Details say so.
5.9 **Tips.** Tips given directly to you by guests are yours to keep. Any tips, gratuities or service charges paid to VERGO for your work will be passed to you in full, in line with the Employment (Allocation of Tips) Act 2023. Clients that run a tipping or tronc system must by law allocate tips fairly, including to agency workers. If you have concerns about this, tell VERGO.

## 6. Advances
6.1 We know that waiting until the end of the month can be difficult. You may ask VERGO for an Advance at any time, and we will usually agree. Advances are normally paid weekly.
6.2 An Advance may only be made in respect of hours you have **already worked and which have been confirmed**. We will not advance pay for hours you have not yet worked.
6.3 Each Advance is a payment on account of the pay due to you on the next Pay Date. **You agree that VERGO may deduct the full amount of any Advance from your pay on that Pay Date.** Your payslip will show the gross pay for the month, the Advances already paid to you, and the balance.
6.4 If this Agreement ends, or you stop accepting Shifts, before an Advance has been fully recovered, you agree that VERGO may deduct the outstanding amount from any final payment due to you. If the final payment does not cover it, the balance remains repayable to VERGO on demand.
6.5 VERGO may decline or limit an Advance, including where the amount requested is more than the confirmed pay owed to you.

## 7. Sickness
7.1 If you cannot attend a Shift because of sickness or injury, tell VERGO by phone or WhatsApp as early as possible and before the Shift is due to start.
7.2 You may self-certify for up to seven days of sickness. After that, please provide a fit note.
7.3 You will receive Statutory Sick Pay if you are eligible, under the statutory rules in force at the time. The days you were due to work on Shifts you had accepted are your qualifying days. There is no additional contractual sick pay.

## 8. Holiday
8.1 The holiday year runs from 1 January to 31 December.
8.2 You are an irregular-hours worker. Your holiday entitlement builds up at 12.07% of the hours you work in each pay period, up to a maximum of 5.6 weeks per holiday year. This includes bank holidays.
8.3 Your holiday pay is paid as rolled-up holiday pay with every wage payment, as part of your Hourly Rate, and shown separately on your payslip. Because you have already been paid for it, you will not receive further pay at the time you take holiday.
8.4 We encourage you to take your holiday. Because your work is casual, you can do this by not accepting Shifts. If you want to take holiday during a period when you have already accepted Shifts, give us notice of at least twice the length of the holiday you want to take.
8.5 There is no extra pay for working on a bank holiday unless the Assignment Details say otherwise.

## 9. Family leave and other statutory rights
9.1 You may be entitled to statutory maternity, paternity, adoption, shared parental, parental bereavement and other statutory payments if you meet the eligibility conditions. Ask us for details.

## 10. Pension
10.1 VERGO complies with its automatic enrolment duties under the Pensions Act 2008. We will assess you each pay period. If you are eligible, we will enrol you into the NEST pension scheme and tell you in writing. You may opt out, and if you are not automatically eligible you may ask to join.

## 11. Agency workers' rights
11.1 From your first day on an Assignment, you are entitled to use the Client's shared facilities (such as a staff canteen or transport) on the same basis as its own staff, and to be told about relevant job vacancies at the Client.
11.2 If you work in the same role with the same Client for 12 continuous calendar weeks, you become entitled to the same basic working and employment conditions (including pay, working time and holiday) as if the Client had recruited you directly, under the Agency Workers Regulations 2010. Please tell us if you think you are approaching 12 weeks with any Client.

## 12. Right to work and checks
12.1 Before your first Assignment you must prove your right to work in the UK, using original documents or a Home Office share code. If your permission to work is time-limited, you must give us updated evidence before it expires. We cannot offer you work without a valid right to work check.
12.2 You confirm that the information you gave us when you applied is true and complete. Some Clients require further checks, such as references. We will tell you before you accept an Assignment that needs them.
12.3 If an Assignment needs a particular qualification or licence (for example a food hygiene certificate, SIA licence or driving licence), you must hold it and give us evidence of it before you start.

## 13. Standards and conduct
13.1 VERGO's reputation depends on the standard of every Shift. On every Assignment you must:
(a) arrive at the venue in time to be ready to start work at your Shift start time, dressed to the dress code in the Assignment Details. Where VERGO or the Client needs you on site before that, for a briefing, set-up or costume and make-up, the Assignment Details will say so and that time is included in your booked hours and paid;
(b) follow the Client's reasonable instructions and site rules, and all health and safety, food safety, allergen and licensing procedures, including Challenge 25;
(c) not drink alcohol, or be under the influence of alcohol or drugs, while working, and not consume the Client's food or drink unless the Client allows it;
(d) keep your phone away while working, except where you need it for your work;
(e) not take photos, video or recordings at any Assignment, or post about any Client, event, production, guest, performer, cast or crew on social media, without prior written permission from VERGO and the Client;
(f) not approach guests, talent, cast or crew for photos, autographs or personal contact;
(g) treat guests, colleagues and Client staff with courtesy and respect. VERGO does not tolerate harassment, bullying or discrimination of any kind;
(h) sign any reasonable confidentiality agreement a Client requires for a particular Assignment. We will tell you about this before you accept; and
(i) report any accident, injury, near miss or incident to the Client and to VERGO straight away.
13.2 VERGO does not issue a standard uniform. You will follow the dress code set out in the Assignment Details, which is normally the Client's own dress code.
13.3 For themed and character Assignments, VERGO provides the costume, props and make-up. These remain VERGO's property and must be returned clean and undamaged after the Assignment, subject to fair wear and tear. We will not charge you for costumes or make-up we provide.

## 14. Health and safety
14.1 The Client is responsible for health and safety at its site. You must take reasonable care of your own health and safety and that of others, and follow all safety instructions.
14.2 If you believe you are being asked to do something unsafe, stop and contact VERGO immediately.
14.3 VERGO holds employers' liability insurance.

## 15. Confidentiality
15.1 **Confidential Information** means any information about VERGO or any Client that you learn through working with us, including: Client names, contact details, bookings and event details; information about guests, cast and talent; VERGO's prices, charge rates, margins and terms; VERGO's lists and contact details of Clients and workers; and VERGO's systems and methods.
15.2 During this Agreement and after it ends, you must not use or disclose any Confidential Information except to carry out your work or where the law requires it.
15.3 In particular, you must not use VERGO's Confidential Information (including Client contact details, charge rates or lists of workers) to:
(a) win, or try to win, business from any Client for another agency or for any business you run or are involved in; or
(b) recruit other VERGO workers to another agency or business.
15.4 When this Agreement ends, or earlier if we ask, you must delete or return any Confidential Information you hold, except contact details for people you know independently of your work with VERGO.
15.5 Nothing in this Agreement stops you from: making a protected disclosure (whistleblowing); reporting a matter to the police or a regulator; disclosing or discussing harassment, discrimination or any other unlawful conduct; discussing your own pay and conditions; taking legal advice; or exercising any legal right.

## 16. Working for Clients directly
16.1 Nothing in this Agreement restricts you from working for a Client directly or through another agency, and you will never be penalised for doing so.
16.2 VERGO's terms with its Clients may require a Client to pay VERGO a fee if it engages you directly or through another agency. Any such fee is paid by the Client. You will never be charged a fee for finding you work.
16.3 If a Client offers you work directly, we would appreciate you letting us know, but you do not have to.

## 17. Data protection
17.1 VERGO processes your personal data in line with our privacy notice at vergoltd.com/privacy. We share relevant details (such as your name, role and qualifications) with Clients to arrange Assignments. Right to work documents are stored securely and kept only as long as the law requires.
17.2 Please keep your contact and bank details up to date with us.

## 18. Ending this Agreement
18.1 Either of us may end this Agreement by giving the other 7 days' written notice (email or WhatsApp is fine). Any Shift you have already accepted that falls within the notice period must still be worked, unless we agree otherwise.
18.2 VERGO may end this Agreement and any Assignment immediately for serious misconduct, including: dishonesty or theft; violence, harassment or abusive behaviour; being under the influence of alcohol or drugs at work; a serious breach of health and safety or of clause 15; repeatedly failing to attend accepted Shifts without notice; or conduct that leads a Client reasonably to ask that you do not return.
18.3 When this Agreement ends, you will be paid for all hours worked up to the end date, less any outstanding Advance under clause 6.4, and you must return any VERGO property, including costumes and props.
18.4 If you have not worked an Assignment for 6 months, we may treat this Agreement as ended after telling you in writing.

## 19. Concerns, discipline and grievances
19.1 If you have a concern or complaint about your work, raise it with William Robb, Director, at wrobb@vergoltd.com or on 07944 505783. We will deal with it fairly and promptly.
19.2 You have the right to be accompanied by a colleague or trade union representative at any formal disciplinary or grievance meeting. VERGO follows the Acas Code of Practice on disciplinary and grievance procedures where it applies.

## 20. General
20.1 There is no probationary period. No collective agreements affect your terms.
20.2 VERGO will not require you to complete training at your own expense. Any training VERGO or a Client requires you to complete will be paid at your basic hourly pay.
20.3 There are no other benefits under this Agreement.
20.4 We will tell you in writing about any change to these terms in advance where possible, and no later than the date the change takes effect. Increases to your pay required by law apply automatically.
20.5 This Agreement, together with the Assignment Details for each Assignment, is the entire agreement between us about your engagement.
20.6 This Agreement is governed by the law of England and Wales, and the courts and employment tribunals of England and Wales have jurisdiction.

## Signatures
**Signed for and on behalf of Vergo Ltd**
Name: William Robb
Position: Director
Date: {{today}}

**Signed by the Worker**
Name: {{worker.name}}
Signed electronically by typing your full name. The name typed, the date and time, and how it was signed are in the signing record at the end of this Agreement.

## Schedule 1: Assignment Details (template)
Sent to you for each Assignment, before it starts.
- Client name and nature of business
- Date(s) and Shift times
- Expected duration of Assignment
- Location / venue address
- Role and duties
- Major Booking? Yes / No (if Yes, 7 days' notice applies under clause 3.4)
- Required experience, training, qualifications or licences
- Known health and safety risks and controls
- Hourly Rate (basic pay + 12.07% holiday pay): £______ (basic £______ + holiday £______)
- Expenses payable (if any)
- Dress code / costume provided
- On-site contact (name and number)
- Client confidentiality agreement required? Yes / No

## Schedule 2: Opt-out from the 48-hour average working week
This opt-out is voluntary. You do not have to agree to it, and you will not be treated any differently if you do not. It is a separate tick when you sign, and you can sign this Agreement without it.
I, {{worker.name}}, agree that the limit of an average of 48 hours' work per week under regulation 4(1) of the Working Time Regulations 1998 will not apply to me. I understand I can withdraw this agreement at any time by giving Vergo Ltd 7 days' written notice.
**Opt-out agreed:** shown in the signing record (Yes or No).
`;

export const ASSIGNMENT_CONFIRMATION_BODY = `# Assignment confirmation

Worker: {{worker.name}}
VERGO reference: {{assignment.reference}}
Issued: {{today}} (template version {{doc.version}})

These are the Assignment Details for an assignment you have accepted under your VERGO Casual Worker Agreement. You are engaged and paid by {{company.legalName}}, not by the hirer.

## The hirer
{{assignment.client}}
Nature of the hirer's business: {{assignment.clientBusiness}}

## When and where
Date: {{assignment.date}}
Start: {{assignment.start}}
Planned finish: {{assignment.finish}}
Expected duration: {{assignment.duration}}
Breaks: {{assignment.breaks}}
Venue: {{assignment.venue}}
Address: {{assignment.address}}
On-site contact: {{assignment.onSiteContact}}

## The work
Position: {{assignment.role}}
Duties: {{assignment.duties}}
Experience or training required: {{assignment.experience}}
Qualifications required: {{assignment.qualifications}}
Dress code: {{assignment.dressCode}}
Equipment: {{assignment.equipment}}

## Pay
Hourly rate: {{assignment.payRate}}
Holiday pay: {{assignment.holidayMethod}}
Travel: {{assignment.travel}}
Expenses: {{assignment.expenses}}
Paid by {{company.legalName}} on the normal monthly payday for the hours you work and record.

## Health and safety
Known risks: {{assignment.risks}}
Steps taken to control them: {{assignment.riskControls}}
Report hazards and incidents to the on-site contact and to VERGO. If you have a serious safety concern, call VERGO straight away.

## VERGO contact
{{company.tradingName}}: {{company.phone}}, {{company.email}}. If you cannot attend, tell VERGO as soon as possible.
`;

export const CLIENT_TERMS_BODY = `# VERGO STAFFING
# TERMS OF BUSINESS FOR TEMPORARY STAFF SUPPLY

For business hirers only. These Terms are not used for private individuals booking staff for household or private events, who are offered separate consumer booking terms.

Terms version {{doc.version}}, effective {{doc.effectiveDate}}. Issued {{today}}.

## 1. The parties
1.1 {{company.legalName}} trading as {{company.tradingName}}, company number {{company.number}}, registered office {{company.registeredOffice}} ("VERGO").
1.2 The business named in the Booking Confirmation or acceptance record of these Terms (the "Client"): {{client.legalName}}.

## 2. Definitions
In these Terms: "Assignment" means a period during which a Worker is supplied to work temporarily for the Client; "Booking" means the Client's request for Workers for one or more Assignments; "Booking Confirmation" means VERGO's written or electronic acceptance of a Booking, including its Charges; "Charges" means the amounts payable by the Client for a Booking; "Worker" means a person employed by VERGO and supplied to the Client; "Engagement" means the Client employing or engaging a Worker directly or through anyone other than VERGO; "Relevant Period" has the meaning in clause 15.

## 3. VERGO's role
3.1 VERGO acts as an employment business under the Conduct of Employment Agencies and Employment Businesses Regulations 2003. It supplies Workers to work temporarily under the Client's supervision and direction.
3.2 Workers are employed and paid by VERGO, which is responsible for their pay, PAYE Income Tax and National Insurance, holiday pay and pension duties, unless expressly agreed otherwise in writing.
3.3 These Terms apply to every Booking to the exclusion of any other terms the Client puts forward. They are accepted by the Client's electronic acceptance, by its signature, or by it requesting or using a Worker after receiving them.

## 4. Booking information
4.1 To make a Booking, the Client must give VERGO enough information for VERGO to select suitable Workers and meet its legal duties, including:
- the Client's identity and business, and the nature of that business
- the location of the work
- the date the work starts and its anticipated duration
- the working hours
- the position and the duties
- the experience, training, qualifications and any authorisation required by law or by a professional body
- any risks to health and safety known to the Client, and the steps it has taken to prevent or control them
- any expenses payable by or to the Worker
- the dress code and any equipment the Worker must bring or will be given
- an on-site contact
4.2 The Client must tell VERGO promptly of any change to this information.

## 5. Booking confirmation
5.1 A Booking becomes confirmed only when VERGO accepts it in writing or electronically by issuing a Booking Confirmation. Quotes and estimates are not Bookings.
5.2 The Booking Confirmation sets out the Charges for that Booking.

## 6. Charges
6.1 The Charges are those in the Booking Confirmation. They may include: the hourly charge rate for each role; a minimum number of chargeable hours per Worker per shift; an overtime rate and when it applies; an uplift for hours worked after midnight; specialist rates; travel, expenses and any other agreed charges.
6.2 Charges are for the hours actually worked by each Worker, subject to any minimum hours in the Booking Confirmation. VAT is added where applicable.
6.3 VERGO's published prices are a guide. The Booking Confirmation prevails.

## 7. Timesheets
7.1 The Client must verify the hours each Worker works, by approving the timesheet or check-in and check-out record VERGO provides, promptly after each shift.
7.2 If the Client believes the hours are wrong it must tell VERGO within 48 hours of the shift, with reasons. VERGO will investigate genuine disputes in good faith.
7.3 Hours genuinely worked remain payable even if a timesheet has not been approved. The Client's failure to approve a timesheet does not relieve it of the obligation to pay for hours worked.

## 8. Payment
8.1 **One-off events.** A deposit of {{terms.depositPercent}} of the agreed total confirms the Booking and counts towards the total. The rest is due {{terms.balanceDays}} days before the event. If the event is {{terms.balanceDays}} days away or less when VERGO confirms the Booking, the full amount is due to confirm it. If the balance is not paid on time, VERGO will remind the Client and give it {{terms.overdueHours}} hours to pay. If it is still unpaid after that, VERGO may cancel the Booking and the charges in clause 9 apply.
8.2 **Regular staffing.** Invoices are payable within {{terms.paymentDays}} days of the invoice date, unless VERGO and the Client agree otherwise in writing. {{terms.advancePaymentLine}}
8.3 If the Client pays late, VERGO may charge interest and compensation under the Late Payment of Commercial Debts (Interest) Act 1998 where it applies, and may suspend further supply until overdue amounts are paid.
8.4 The Client may not withhold or set off any amount except a genuinely disputed amount notified under clause 7.2.

## 9. Cancellation
9.1 If the Client cancels a confirmed Booking, or reduces the number of Workers or hours, the following cancellation charges apply, as a percentage of the Charges for the cancelled shifts:
{{terms.cancellationList}}
9.2 The notice period is measured to the start time of the shift. Cancellation must be by email or phone to VERGO.
9.3 These charges reflect the Workers VERGO has committed to the Booking and the work it has turned down for it, including wages it may still owe to Workers. If VERGO can place the Workers on another booking, it will take what it saves off the charge.
9.4 Anything the Client has already paid counts towards the charge, and VERGO will refund the rest.
9.5 If VERGO cancels a Booking, other than for non-payment under clause 8.1, it will refund everything the Client has paid for it.

## 10. No-show and replacement
10.1 If a Worker does not arrive for a confirmed shift, VERGO will use reasonable endeavours to provide a replacement on site within {{terms.replacementWindow}} of being told.
10.2 The Client is not charged for time no Worker worked. If no replacement is provided, there is no charge for that Worker's shift.
10.3 This is the Client's sole remedy for a Worker not arriving, and VERGO's liability for it is limited as set out in clause 20.

## 11. The Client's responsibilities
11.1 Workers work under the Client's supervision, direction and control. The Client is responsible for:
- the workplace and any site under its control
- providing safe systems of work
- giving site-specific induction, instructions and information
- providing appropriate equipment and personal protective equipment where it is needed
- providing welfare facilities (toilets, drinking water and somewhere to take breaks)
- following lawful working practices, including the rules on working time
- allowing Workers the breaks and rest the law requires
11.2 The Client must not ask a Worker to do work outside the Booking, or work that needs a qualification or licence the Worker does not hold, without VERGO's agreement.

## 12. Health and safety
12.1 Before an Assignment starts, the Client must tell VERGO of any risks to health and safety known to it and the steps taken to prevent or control them, and must update VERGO if they change.
12.2 The Client must report any accident, injury or dangerous occurrence involving a Worker to VERGO promptly.

## 13. Agency Workers Regulations
13.1 Workers may be entitled to rights under the Agency Workers Regulations 2010, including access to collective facilities and information about vacancies from their first day, and equal basic working and employment conditions after a 12-week qualifying period.
13.2 The Client must cooperate with VERGO's reasonable requests for information, and provide it promptly, about: the basic working and employment conditions of comparable employees; collective facilities and amenities; relevant vacancies; and the periods Workers have worked for the Client in the same role, including through other agencies, so that the qualifying period can be assessed.
13.3 The Client must give Workers access to collective facilities and amenities, and to information about relevant vacancies, as the Regulations require.

## 14. Worker suitability and complaints
14.1 VERGO takes reasonable steps to match Workers to the requirements the Client supplies, and to confirm that each Worker has the experience, training and qualifications the Client has told VERGO are required.
14.2 The Client is responsible for identifying any mandatory qualification, licence or experience for the work.
14.3 If the Client is dissatisfied with a Worker, or has a concern about conduct, it must tell VERGO promptly. VERGO will investigate and, where appropriate, replace the Worker. The Client may ask that a Worker is not supplied again.
14.4 The Client must not treat a Worker as its own employee for disciplinary purposes. Disciplinary matters are for VERGO as employer.

## 15. Direct engagement and transfer fees
15.1 The Relevant Period is the later of: 14 weeks from the first day on which the Worker worked for the Client in the period of supply; and 8 weeks from the day after the last day on which the Worker worked for the Client.
15.2 If, during the Relevant Period, the Client (or anyone it introduces the Worker to) Engages a Worker supplied by VERGO, the Client must pay VERGO a transfer fee of {{terms.transferFeePercent}} of the Worker's anticipated gross remuneration for the first {{terms.transferFeeMonths}} months of the Engagement, plus VAT.
15.3 Instead of paying a transfer fee, the Client may choose an extended period of hire: VERGO continues to supply the Worker for {{terms.extendedHireWeeks}} weeks on the terms of the current Booking, after which the Client may Engage the Worker without a fee. The Client must tell VERGO in writing which option it chooses before the Engagement starts. If it does not, the transfer fee applies.
15.4 If VERGO cannot supply the Worker for the extended period of hire, no transfer fee is payable for that Worker.
15.5 No transfer fee is payable for an Engagement that begins after the Relevant Period has ended, or in any other circumstance in which the Conduct of Employment Agencies and Employment Businesses Regulations 2003 do not permit one.
15.6 The Client must tell VERGO promptly if it Engages, or intends to Engage, a Worker.

## 16. Confidentiality and data protection
16.1 Each party will keep the other's confidential information confidential, and use it only for the Booking.
16.2 VERGO gives the Client only the personal data about a Worker that is genuinely needed for the Assignment (such as name, role and contact arrangements). VERGO will not give the Client a Worker's payroll details, National Insurance number, passport or right-to-work documents, or bank details.
16.3 Each party will comply with data protection law in respect of personal data it receives, use it only for the Assignment, keep it secure, and not keep it longer than needed.

## 17. Insurance
17.1 VERGO maintains employers' liability insurance and public liability insurance appropriate to its declared activities.
17.2 The Client must maintain the insurance appropriate to its own business and premises, including public liability insurance.

## 18. Non-solicitation of VERGO's staff
The Client must not encourage a Worker to work for it other than through VERGO during an Assignment, except as allowed by clause 15.

## 19. Force majeure
Neither party is liable for a delay or failure to perform caused by events beyond its reasonable control, such as severe weather, transport failure, pandemic restrictions, or action by a public authority. The affected party must tell the other promptly and do what it reasonably can to reduce the effect. Charges for hours actually worked remain payable.

## 20. Limitation of liability
20.1 Nothing in these Terms limits or excludes liability for death or personal injury caused by negligence, for fraud or fraudulent misrepresentation, or any other liability that cannot be limited or excluded by law.
20.2 Subject to clause 20.1, neither party is liable for any loss of profit, loss of business or indirect or consequential loss.
20.3 Subject to clause 20.1, VERGO's total liability arising from or in connection with a Booking is limited to the Charges paid or payable for that Booking.
20.4 Workers work under the Client's supervision and direction. Subject to clause 20.1, VERGO is not liable for loss caused by a Worker's acts or omissions while working under the Client's control, except to the extent the loss is caused by VERGO's own negligence or breach of these Terms.

## 21. General
21.1 VERGO may update these Terms by issuing a new version. A new version applies to Bookings confirmed after the Client accepts it.
21.2 If any part of these Terms is found unenforceable, the rest continues in force.
21.3 These Terms, the Booking Confirmation and anything they refer to are the whole agreement for a Booking. A variation must be in writing.

## 22. Governing law
These Terms are governed by the law of England and Wales, and the courts of England and Wales have exclusive jurisdiction.

## Acceptance
Accepted electronically by a person authorised by the Client, who confirms: "I confirm that I am authorised to accept these Terms of Business on behalf of the hirer and agree to the VERGO Staffing Terms of Business for Temporary Staff Supply." This is an electronic acceptance, not a qualified electronic signature. The name, job title, date and time of acceptance are recorded with this version.
`;

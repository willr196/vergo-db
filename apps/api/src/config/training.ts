/**
 * Staff training: short courses in the staff area (/staff/training) and the
 * app, each a few lessons and a quiz. Passing records a TrainingResult; the
 * office sees who has passed what in People > Training.
 *
 * Content rules:
 *   - Anything about how VERGO works comes from what the staff area and Ops
 *     actually do (the briefing on a shift, Running late, Ask to swap, the
 *     timesheet, early pay) or from config (minimum hours, holiday pay, pay
 *     day). No typed figures for pay or terms: they come in through ctx.
 *   - General skills and the law are stated plainly and only where they are
 *     settled (Licensing Act 2003, the mandatory licensing conditions, the 14
 *     allergens, FSA hygiene guidance, HSE manual handling). Where venues or
 *     clients differ, the lesson says "follow the brief".
 *   - Bump a course's version when its quiz or a rule in it changes: earlier
 *     passes then show as "updated, take it again" (they are kept).
 *
 * The answer to each question is the index of the right option. Options are
 * shuffled on screen; answers are marked here, on the server, never sent
 * before a pass.
 */

export interface TrainingLesson {
  title: string;
  /** Short paragraphs, one or two sentences each. */
  body: string[];
  /** The points to remember, shown as a list under the lesson. */
  points?: string[];
}

export interface TrainingQuestion {
  id: string;
  q: string;
  options: string[];
  answer: number;
  /** Shown after a pass, against each question. */
  why: string;
}

export interface TrainingModule {
  key: string;
  version: number;
  title: string;
  /** A column heading in People > Training. */
  short: string;
  summary: string;
  minutes: number;
  /** Who it is for, in words: "Everyone", "Bar staff". */
  forWho: string;
  /** The first course everyone takes. */
  startHere?: boolean;
  lessons: TrainingLesson[];
  quiz: TrainingQuestion[];
}

/** The figures a course quotes, from config and the shift rules (routes/training.ts). */
export interface TrainingContext {
  minimumHours: number;
  holidayPercent: number;
  timesheetDays: number;
  /** "monthly", "weekly"... from Ops > Settings. */
  payFrequency: string;
}

export const PASS_MARK = 80;

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen'];
const word = (n: number) => WORDS[n] ?? String(n);

function firstShift(ctx: TrainingContext): TrainingModule {
  const shorter = Math.max(1, ctx.minimumHours - 1);
  return {
    key: 'first-shift',
    short: 'First shift',
    version: 1,
    title: 'Your first VERGO shift',
    summary: 'How shifts work with us, from saying yes to getting paid.',
    minutes: 6,
    forWho: 'Everyone',
    startHere: true,
    lessons: [
      {
        title: 'Saying yes to a shift',
        body: [
          'When we offer you a shift it shows on My shifts and in the app, waiting for your answer. Only accept it if you can work it: ticking the box means you accept the shift terms.',
          'Once you accept, add it to your calendar from the shift so it can’t slip.',
        ],
        points: ['Accept only what you can work', 'Add it to your calendar'],
      },
      {
        title: 'Read the briefing',
        body: [
          'A confirmed shift comes with a briefing. It has the address and a map, the dress code, what you will do, what to bring, your breaks and who to ask for on the day.',
          'The dress code is the client’s, not ours. Read the briefing before the day, and again before you leave.',
        ],
        points: ['Address, dress code, duties, what to bring', 'Who to ask for when you arrive'],
      },
      {
        title: 'If the day goes wrong',
        body: [
          'Running late? On the day of the shift a Running late button appears on it. Use it as soon as you know, so the office and the client can plan.',
          'Can’t make it at all? Text or call the office straight away so we can find cover. You can’t cancel a confirmed shift online.',
          'Late cancellations and no-shows affect the work we can offer you.',
        ],
        points: ['Late: the Running late button, straight away', 'Can’t make it: text or call the office'],
      },
      {
        title: 'Swaps',
        body: [
          'Need to swap? Use Ask to swap on the shift, and name someone who could take it if you know one.',
          'The office arranges every swap. You stay booked, and expected, until they agree one.',
        ],
      },
      {
        title: 'After the shift',
        body: [
          `Check your hours on My shifts and agree them, or tell us what is wrong, within ${word(ctx.timesheetDays)} days, so anything wrong is put right before pay day.`,
          `A shift pays at least its minimum hours, usually ${word(ctx.minimumHours)}, even if it finishes early. The rate on each shift already includes your holiday pay (${ctx.holidayPercent}%).`,
          `You are paid ${ctx.payFrequency}. If you need money sooner, you can ask to be paid early for shifts you have worked.`,
        ],
        points: ['Agree your hours, or query them', 'Holiday pay is in the rate'],
      },
    ],
    quiz: [
      {
        id: 'late',
        q: 'It’s the day of your shift and your train is delayed by 20 minutes. What do you do?',
        options: ['Use the Running late button on the shift straight away', 'Say nothing and get there as soon as you can', 'Message another member of staff', 'Decline the shift'],
        answer: 0,
        why: 'The Running late button tells the office and lets them plan with the client.',
      },
      {
        id: 'cant',
        q: 'You can’t make a confirmed shift tomorrow. What do you do?',
        options: ['Decline it on My shifts', 'Text or call the office straight away', 'Ask a friend to go in your place', 'Tell the client on the day'],
        answer: 1,
        why: 'A confirmed shift can’t be cancelled online. Calling or texting straight away gives the office time to find cover.',
      },
      {
        id: 'dress',
        q: 'Where do you find the dress code for a shift?',
        options: ['It’s always black and white', 'Ask other staff when you arrive', 'In the briefing on the shift', 'On the VERGO website'],
        answer: 2,
        why: 'Every client is different. The briefing has their dress code, what to bring and who to ask for.',
      },
      {
        id: 'swap',
        q: 'You’ve found someone happy to take your shift. Who is working it?',
        options: ['They are, once you have told them the address', 'You are, until the office agrees the swap', 'Whoever gets there first', 'Nobody, the shift is cancelled'],
        answer: 1,
        why: 'The office arranges every swap. You stay booked until they agree it.',
      },
      {
        id: 'minimum',
        q: `A shift with a ${word(ctx.minimumHours)}-hour minimum finishes after ${word(shorter)} hours. How many hours are you paid?`,
        options: [`${shorter}`, `${ctx.minimumHours}`, 'Half the shift', 'Whatever the client decides'],
        answer: 1,
        why: 'A shift pays at least its minimum hours, even if it finishes early.',
      },
      {
        id: 'hours',
        q: 'The hours on a shift you worked are wrong. What do you do?',
        options: ['Agree them anyway', 'Use “Something’s wrong” on the shift and say what they should be', 'Wait for your payslip', 'Ask the client to change them'],
        answer: 1,
        why: 'Query them on the shift and the office will check and put them right.',
      },
    ],
  };
}

const ALCOHOL: TrainingModule = {
  key: 'serving-alcohol',
    short: 'Alcohol',
  version: 1,
  title: 'Serving alcohol responsibly',
  summary: 'The law, checking ID, and saying no well.',
  minutes: 8,
  forWho: 'Bar staff, waiting staff and anyone serving drinks',
  lessons: [
    {
      title: 'The law in short',
      body: [
        'In England and Wales it is an offence to sell alcohol to anyone under 18, or to someone who is drunk. That applies to the person serving, not only the venue (Licensing Act 2003).',
        'It is also an offence for an adult to buy alcohol for someone under 18. If you think a drink is being bought for someone underage, don’t serve it.',
      ],
      points: ['Never serve under-18s', 'Never serve someone who is drunk', 'Watch for drinks bought for others'],
    },
    {
      title: 'Checking ID',
      body: [
        'Every licensed venue has an age policy, and most use Challenge 25: anyone who looks under 25 is asked for ID. Follow the venue’s policy, whatever event you are at.',
        'Good ID has a photo, a date of birth and a hologram or ultraviolet mark: a passport, a photocard driving licence or a PASS card. Check the photo matches the face and the date adds up.',
        'No acceptable ID means no alcohol, however polite or sure of themselves they are.',
      ],
      points: ['Look under 25? Ask', 'Photo, date of birth, hologram', 'No ID, no alcohol'],
    },
    {
      title: 'Spotting someone who has had enough',
      body: [
        'Signs include slurred speech, swaying or stumbling, glazed eyes, getting loud or aggressive, and repeating themselves.',
        'Pace matters too. Someone ordering doubles fast, or a group pushing drinks on one person, is worth watching.',
      ],
    },
    {
      title: 'Saying no well',
      body: [
        'Be calm, polite and discreet: “I can’t serve you another drink, but I can get you some water.” Don’t argue, lecture or blame.',
        'Tell your lead and the rest of the bar, so nobody else serves them. If it turns aggressive, step back and get the venue’s security or your lead; don’t handle it alone.',
      ],
      points: ['Calm and discreet', 'Offer water or a soft drink', 'Tell the team; step back if it escalates'],
    },
    {
      title: 'Measures',
      body: [
        'Gin, rum, vodka and whisky are sold in 25ml or 35ml measures, or multiples, so use the measure or optic. A cocktail of three or more drinks is the exception: follow the spec.',
        'Licensed venues must offer small measures and tell customers about them: half a pint of beer or cider, 25ml or 35ml of gin, rum, vodka or whisky, and a 125ml glass of wine.',
      ],
    },
  ],
  quiz: [
    {
      id: 'who-offence',
      q: 'You sell a drink to a 17-year-old. Who could have committed an offence?',
      options: ['Only the venue', 'Only the 17-year-old', 'You, the person who served it', 'Nobody, if they asked politely'],
      answer: 2,
      why: 'The offence applies to the person serving as well as the venue.',
    },
    {
      id: 'challenge25',
      q: 'A guest who looks about 22 asks for a glass of wine at a venue that runs Challenge 25. What do you do?',
      options: ['Serve them; they’re clearly over 18', 'Ask for ID before serving', 'Ask their friends how old they are', 'Serve a small glass instead'],
      answer: 1,
      why: 'Challenge 25 means anyone who looks under 25 is asked for ID.',
    },
    {
      id: 'id-ok',
      q: 'Which of these is acceptable ID?',
      options: ['A student card with no hologram', 'A photo of a passport on a phone', 'A photocard driving licence', 'A bank card with their name on'],
      answer: 2,
      why: 'Good ID has a photo, a date of birth and a hologram or UV mark: a passport, photocard licence or PASS card.',
    },
    {
      id: 'proxy',
      q: 'An adult orders two drinks and you see them hand one straight to someone who looks about 16. What do you do?',
      options: ['Nothing; the adult paid', 'Don’t serve, and tell your lead', 'Serve, then keep an eye on them', 'Ask the young person to drink it quickly'],
      answer: 1,
      why: 'Buying alcohol for someone under 18 is an offence. Don’t serve it, and tell your lead.',
    },
    {
      id: 'drunk',
      q: 'A guest is slurring and swaying and asks for another drink. What do you say?',
      options: ['“You’ve had enough, go home.”', '“I can’t serve you another drink, but I can get you some water.”', 'Serve a single instead of a double', 'Ignore them until they leave'],
      answer: 1,
      why: 'Refuse calmly and discreetly, offer water, and tell the rest of the bar.',
    },
    {
      id: 'escalate',
      q: 'The guest you refused becomes aggressive. What next?',
      options: ['Argue your case', 'Step back and get security or your lead', 'Serve them to calm things down', 'Hold them by the arm'],
      answer: 1,
      why: 'Your safety first: step back and get help. Don’t handle it alone.',
    },
    {
      id: 'measure',
      q: 'A guest asks for a vodka and tonic. How do you pour the vodka?',
      options: ['Free-pour, about a measure', 'With the measure or optic, 25ml or 35ml', 'However much they ask for', 'Half a glass'],
      answer: 1,
      why: 'Gin, rum, vodka and whisky on their own are sold in 25ml or 35ml measures.',
    },
  ],
};

const ALLERGENS: TrainingModule = {
  key: 'allergens',
    short: 'Allergens',
  version: 1,
  title: 'Allergens: getting it right',
  summary: 'The 14 allergens, never guessing, and what to do in an emergency.',
  minutes: 7,
  forWho: 'Anyone serving or handling food',
  lessons: [
    {
      title: 'The 14 allergens',
      body: [
        'UK law names 14 allergens that must be declared in food. Guests can ask about any of them, and you need to know where to find the answer.',
      ],
      points: ['Celery', 'Cereals containing gluten', 'Crustaceans', 'Eggs', 'Fish', 'Lupin', 'Milk', 'Molluscs', 'Mustard', 'Tree nuts', 'Peanuts', 'Sesame', 'Soya', 'Sulphites'],
    },
    {
      title: 'Never guess',
      body: [
        'If a guest asks what is in a dish, check with the chef or the allergen information. Never say “it should be fine”.',
        'If you can’t find out, say so: “I can’t be sure, so I wouldn’t recommend it.” A guest would far rather wait than be ill.',
      ],
      points: ['Ask the chef or check the information', 'Not sure? Say so'],
    },
    {
      title: 'Keeping it apart',
      body: [
        'A safe dish can be made unsafe on the way to the table: a shared spoon, crumbs on a tray, a garnish added at the pass.',
        'Carry allergy dishes on their own, make sure they reach the right guest, and wash your hands after handling allergens such as nuts or bread.',
      ],
    },
    {
      title: 'If someone reacts',
      body: [
        'Signs of a severe reaction (anaphylaxis) include swelling of the lips, tongue or throat, trouble breathing, wheezing, feeling faint and collapse. It can happen within minutes.',
        'Call 999 and say “anaphylaxis”. Help them use their adrenaline auto-injector if they have one, stay with them, and send someone to tell your lead.',
      ],
      points: ['999, say “anaphylaxis”', 'Help with their auto-injector', 'Stay with them; get your lead'],
    },
  ],
  quiz: [
    {
      id: 'count',
      q: 'How many allergens must be declared in food under UK law?',
      options: ['4', '9', '14', '20'],
      answer: 2,
      why: 'There are 14, from celery to sulphites.',
    },
    {
      id: 'is-allergen',
      q: 'Which of these is one of the 14 allergens?',
      options: ['Sesame', 'Garlic', 'Tomato', 'Chocolate'],
      answer: 0,
      why: 'Sesame is one of the 14. Others can still affect people, so always check.',
    },
    {
      id: 'unsure',
      q: 'A guest with a nut allergy asks if the dessert is safe. You don’t know. What do you say?',
      options: ['“It should be fine.”', '“Let me check with the chef for you.”', '“Most people with allergies eat it.”', '“Just pick the nuts out.”'],
      answer: 1,
      why: 'Never guess. Check with the chef or the allergen information.',
    },
    {
      id: 'cant-confirm',
      q: 'The chef can’t confirm a dish is safe for a guest’s allergy. What do you tell the guest?',
      options: ['That it is probably fine', 'That you can’t be sure, so you wouldn’t recommend it', 'Nothing; serve it anyway', 'To ask another waiter'],
      answer: 1,
      why: 'Be honest. A guest would rather wait or choose again than be ill.',
    },
    {
      id: 'contact',
      q: 'Which of these could make a safe dish unsafe?',
      options: ['Carrying it on its own', 'A shared serving spoon', 'Checking the order before it leaves', 'Washing your hands'],
      answer: 1,
      why: 'Shared utensils, crumbs and garnishes are how allergens get onto a safe dish.',
    },
    {
      id: 'anaphylaxis',
      q: 'A guest’s lips swell and they struggle to breathe after eating. What do you do first?',
      options: ['Give them water and wait', 'Call 999 and say “anaphylaxis”', 'Take them outside for air', 'Find out which dish it was'],
      answer: 1,
      why: 'Call 999 straight away, help with their auto-injector, and stay with them.',
    },
  ],
};

const BAR: TrainingModule = {
  key: 'bar-basics',
    short: 'Bar',
  version: 1,
  title: 'Bar basics',
  summary: 'Set up, serve fast and clean, and close down.',
  minutes: 7,
  forWho: 'Bar staff',
  lessons: [
    {
      title: 'Setting up',
      body: [
        'Before doors, check the stock against the drinks list, fill the ice, cut the garnish and polish the glasses. Find the spares before you need them.',
        'Learn the drinks list and any cocktail specs from the briefing, so you aren’t reading them during the rush.',
      ],
      points: ['Stock, ice, garnish, glasses', 'Know the list and the specs'],
    },
    {
      title: 'Glass and ice',
      body: [
        'Always use the scoop for ice, never a glass: a chip of glass in the ice is invisible. If a glass breaks near the ice, empty the well and clean it.',
        'Hold glasses by the stem or base, never by the rim.',
      ],
      points: ['Scoop, never a glass', 'Breakage near ice: empty the well'],
    },
    {
      title: 'Making drinks to spec',
      body: [
        'Follow the spec: the measures, the glass, the ice and the garnish. Every drink of the same name should look and taste the same.',
        'Build in the glass, stir over ice, or shake hard and strain, as the spec says. Taste with a straw, never from the drink.',
      ],
    },
    {
      title: 'Speed when it’s busy',
      body: [
        'Acknowledge the queue with a nod or “with you next”, so people know they’re seen. Take a whole round, then make it in a sensible order.',
        'Work clean as you go: wipe the bar, clear empties and restock between rushes.',
      ],
    },
    {
      title: 'Closing down',
      body: [
        'Clean and dry the bar, empty and clean the ice well, run the glass washer and restock for the next team. Report breakages and anything running low to your lead.',
      ],
    },
  ],
  quiz: [
    {
      id: 'ice',
      q: 'The ice scoop has gone missing. How do you fill a glass with ice?',
      options: ['Scoop it with the glass carefully', 'Find or ask for a scoop', 'Use your hands', 'Serve without ice'],
      answer: 1,
      why: 'Never scoop ice with a glass: a chip of glass in the ice can’t be seen.',
    },
    {
      id: 'broken',
      q: 'A glass breaks next to the ice well. What do you do?',
      options: ['Pick out the pieces you can see', 'Empty the well and clean it', 'Carry on; it missed', 'Cover the ice with a cloth'],
      answer: 1,
      why: 'You can’t be sure no glass went in, so empty and clean the well.',
    },
    {
      id: 'spec',
      q: 'Why follow the spec for every cocktail?',
      options: ['So it’s quicker', 'So every drink of the same name looks and tastes the same', 'So it uses less stock', 'It doesn’t matter if the guest is happy'],
      answer: 1,
      why: 'Consistency is what the client is paying for.',
    },
    {
      id: 'taste',
      q: 'How do you taste a drink you have made?',
      options: ['Sip from the glass', 'With a straw, never from the drink', 'Ask the guest', 'Don’t taste anything'],
      answer: 1,
      why: 'A clean straw each time, never from the drink itself.',
    },
    {
      id: 'queue',
      q: 'There are six people waiting at the bar. What helps most?',
      options: ['Serve whoever shouts loudest', 'Acknowledge the queue and take whole rounds', 'Make one drink at a time from start to finish', 'Tell everyone to wait'],
      answer: 1,
      why: 'People wait happily when they know they’ve been seen, and whole rounds are faster.',
    },
    {
      id: 'glass-hold',
      q: 'How do you hold a clean wine glass?',
      options: ['By the rim', 'By the stem or base', 'With a finger inside', 'Any way is fine'],
      answer: 1,
      why: 'Guests drink from the rim, so keep your fingers off it.',
    },
  ],
};

const WAITING: TrainingModule = {
  key: 'waiting-service',
    short: 'Waiting',
  version: 1,
  title: 'Waiting and table service',
  summary: 'Plates, trays, canapés and reading the room.',
  minutes: 7,
  forWho: 'Waiting staff',
  lessons: [
    {
      title: 'Before service',
      body: [
        'Learn the menu, the timings and the table plan from the briefing and the head waiter. Know which guests have dietary needs and where they sit.',
      ],
      points: ['Menu, timings, table plan', 'Who has dietary needs'],
    },
    {
      title: 'Carrying plates and trays',
      body: [
        'Only carry what you can carry safely. Two plates is better than three dropped ones.',
        'Load a tray with the heaviest items in the middle, and carry it at shoulder or waist height with your arm under the centre.',
      ],
      points: ['Heaviest in the middle', 'Never more than is safe'],
    },
    {
      title: 'At the table',
      body: [
        'Service styles differ between venues: which side you serve and clear from, and who is served first. The head waiter’s brief decides, so ask if you aren’t sure.',
        'Clear when the whole table has finished, unless the brief says otherwise. Never reach across a guest.',
      ],
    },
    {
      title: 'Canapés and drinks',
      body: [
        'With canapés, know what each one is and what is in it, and carry napkins. If a guest asks about an allergen, check before they eat.',
        'Keep glasses topped up without hovering, and offer water as well as wine.',
      ],
    },
    {
      title: 'Reading the room',
      body: [
        'Watch for raised hands, empty glasses and finished plates. Stay out of the way during speeches, and keep conversations among staff out of guests’ hearing.',
      ],
    },
  ],
  quiz: [
    {
      id: 'tray',
      q: 'How do you load a tray?',
      options: ['Heaviest items at the edge', 'Heaviest items in the middle', 'Tall glasses at the front', 'As much as fits'],
      answer: 1,
      why: 'Weight in the middle keeps the tray balanced over your arm.',
    },
    {
      id: 'side',
      q: 'You’re not sure which side to serve from at this event. What do you do?',
      options: ['Whichever is easiest', 'Ask the head waiter: the brief decides', 'Copy the guests', 'Serve from behind'],
      answer: 1,
      why: 'Styles differ between venues. The head waiter’s brief decides.',
    },
    {
      id: 'clear',
      q: 'When do you clear plates?',
      options: ['As soon as each guest finishes', 'When the whole table has finished, unless the brief says otherwise', 'Only at the end of the night', 'When the kitchen asks'],
      answer: 1,
      why: 'Clearing one plate while others are eating rushes the table.',
    },
    {
      id: 'canape',
      q: 'A guest asks if a canapé contains milk. You don’t know. What do you do?',
      options: ['Say probably not', 'Check before they eat it', 'Tell them to try a small bite', 'Offer a different one without checking'],
      answer: 1,
      why: 'Never guess about allergens: check first.',
    },
    {
      id: 'speech',
      q: 'Speeches start while you’re clearing. What do you do?',
      options: ['Keep clearing quietly', 'Stop, step back and wait', 'Speed up to finish', 'Carry on as normal'],
      answer: 1,
      why: 'Stay out of the way during speeches, then pick up where you left off.',
    },
  ],
};

const FOH: TrainingModule = {
  key: 'front-of-house',
    short: 'Front of house',
  version: 1,
  title: 'Front of house and hosting',
  summary: 'Welcomes, guest lists, cloakrooms and complaints.',
  minutes: 6,
  forWho: 'Hosts, front of house and reception',
  lessons: [
    {
      title: 'First impressions',
      body: [
        'You are often the first person a guest meets. Stand ready, look up, smile and greet them before they reach you.',
        'Know the basics: where the toilets, cloakroom, bar and exits are, and the step-free route.',
      ],
      points: ['Greet first', 'Toilets, cloakroom, exits, step-free route'],
    },
    {
      title: 'Guest lists',
      body: [
        'If someone isn’t on the list, don’t argue and don’t let them in on a guess. Ask them to wait to one side and call the organiser’s contact from the briefing.',
      ],
    },
    {
      title: 'Cloakroom',
      body: [
        'Every item gets a ticket, and nothing comes back without one. If a ticket is lost, take their name and a description and get your lead.',
      ],
    },
    {
      title: 'When something goes wrong',
      body: [
        'Listen to the whole complaint, apologise, and fix it if you can. If you can’t, tell them who will and when, then tell your lead.',
        'Never promise what you can’t deliver, such as refunds or free drinks.',
      ],
      points: ['Listen, apologise, act', 'Pass on what you can’t fix'],
    },
    {
      title: 'Guests’ privacy',
      body: [
        'Guest lists, names and what you see at private events stay private. Don’t post photos of the event, the guests or the venue unless the client says you can.',
      ],
    },
  ],
  quiz: [
    {
      id: 'not-listed',
      q: 'A guest isn’t on the list but insists they were invited. What do you do?',
      options: ['Let them in; they seem genuine', 'Ask them to wait to one side and call the organiser’s contact', 'Turn them away', 'Ask other guests if they know them'],
      answer: 1,
      why: 'Don’t guess either way. The organiser decides.',
    },
    {
      id: 'ticket',
      q: 'A guest has lost their cloakroom ticket. What do you do?',
      options: ['Let them pick their coat', 'Take their name and a description, and get your lead', 'Give them any matching coat', 'Tell them to come back tomorrow'],
      answer: 1,
      why: 'Nothing comes back without a ticket. Your lead sorts lost ones.',
    },
    {
      id: 'complaint',
      q: 'A guest complains their table is too close to the speakers. What first?',
      options: ['Explain the seating plan', 'Listen, apologise and see what you can do', 'Offer free drinks', 'Ignore it; it’s not your table'],
      answer: 1,
      why: 'Listen, apologise and act, and tell your lead what you can’t fix.',
    },
    {
      id: 'promise',
      q: 'What should you never promise a guest?',
      options: ['That you’ll find out', 'A refund or something free', 'That you’ll tell your lead', 'Directions to the toilets'],
      answer: 1,
      why: 'Only the client or your lead can agree refunds or freebies.',
    },
    {
      id: 'photos',
      q: 'Can you post a photo of a private event you worked?',
      options: ['Yes, if no faces show', 'Only if the client says you can', 'Yes, after the event', 'Yes, on a private account'],
      answer: 1,
      why: 'What you see at private events stays private unless the client agrees.',
    },
  ],
};

const KITCHEN: TrainingModule = {
  key: 'kitchen-hygiene',
    short: 'Kitchen',
  version: 1,
  title: 'Kitchen work and food hygiene',
  summary: 'Clean hands, safe temperatures, chemicals and knives.',
  minutes: 8,
  forWho: 'Chefs, cooks and kitchen porters',
  lessons: [
    {
      title: 'The four Cs',
      body: [
        'Food hygiene comes down to four things: cleaning, cooking, chilling and avoiding cross-contamination (Food Standards Agency).',
        'Keep raw and ready-to-eat food apart, with separate boards and utensils, and raw meat below everything else in the fridge.',
      ],
      points: ['Cleaning', 'Cooking', 'Chilling', 'Cross-contamination'],
    },
    {
      title: 'Hands',
      body: [
        'Wash your hands before handling food, and after raw food, bins, cleaning, the toilet, or touching your phone or face.',
        'Use warm water and soap for at least 20 seconds, then dry them on a disposable towel.',
      ],
    },
    {
      title: 'Temperatures',
      body: [
        'In England, chilled food must be kept at 8°C or below by law, and most kitchens run their fridges at 5°C or below. Hot food held for service must stay at 63°C or above.',
        'If a fridge or a hot cabinet reads wrong, tell the chef straight away.',
      ],
      points: ['Cold: 8°C or below (aim for 5°C)', 'Hot holding: 63°C or above'],
    },
    {
      title: 'Wash-up and chemicals',
      body: [
        'Scrape, wash, rinse, and let things air-dry or go through the machine. Keep the wash-up moving so the kitchen never runs short.',
        'Use cleaning chemicals as the label says, never mix them, and wear the gloves or goggles provided.',
      ],
    },
    {
      title: 'Knives, floors and illness',
      body: [
        'Never leave a knife in a sink of water: someone will reach in. Carry knives point down at your side, and say “knife” as you pass people.',
        'Mop spills straight away and put out a wet floor sign.',
        'If you have had diarrhoea or vomiting, tell the office before your shift. Food handlers stay away until 48 hours after symptoms stop.',
      ],
      points: ['No knives in the sink', 'Sign wet floors', 'Ill? Tell us; 48 hours clear'],
    },
  ],
  quiz: [
    {
      id: 'four-cs',
      q: 'Which of these is one of the four Cs of food hygiene?',
      options: ['Chilling', 'Cutting', 'Counting', 'Carrying'],
      answer: 0,
      why: 'Cleaning, cooking, chilling and cross-contamination.',
    },
    {
      id: 'raw-meat',
      q: 'Where does raw meat go in the fridge?',
      options: ['Top shelf', 'Bottom shelf, below everything else', 'Next to the salad', 'Anywhere it fits'],
      answer: 1,
      why: 'At the bottom it can’t drip onto ready-to-eat food.',
    },
    {
      id: 'hands',
      q: 'For how long should you wash your hands?',
      options: ['A quick rinse', 'At least 20 seconds with soap', '5 seconds with soap', 'Only when they look dirty'],
      answer: 1,
      why: 'Warm water and soap for at least 20 seconds, then a disposable towel.',
    },
    {
      id: 'hot-hold',
      q: 'Hot food held for service must stay at what temperature or above?',
      options: ['37°C', '50°C', '63°C', '100°C'],
      answer: 2,
      why: 'Hot holding is 63°C or above.',
    },
    {
      id: 'chemicals',
      q: 'The bleach is running low. Can you top it up with another cleaner?',
      options: ['Yes, if they smell similar', 'No: never mix chemicals', 'Yes, with water as well', 'Only a little'],
      answer: 1,
      why: 'Mixed chemicals can give off dangerous fumes. Never mix them.',
    },
    {
      id: 'knife-sink',
      q: 'You’ve finished with a knife and the sink is full. What do you do?',
      options: ['Drop it in the sink', 'Wash it and put it away, or leave it beside the sink', 'Hide it under a cloth', 'Leave it on the edge of the sink'],
      answer: 1,
      why: 'A knife under water can’t be seen, and someone will reach in.',
    },
    {
      id: 'illness',
      q: 'You were sick last night and feel better today. You have a kitchen shift. What do you do?',
      options: ['Go in; you feel fine', 'Tell the office before your shift', 'Go in and wash your hands more', 'Go in but don’t touch food'],
      answer: 1,
      why: 'Food handlers stay away until 48 hours after symptoms stop. Tell the office so they can find cover.',
    },
  ],
};

const SAFETY: TrainingModule = {
  key: 'event-safety',
    short: 'Safety',
  version: 1,
  title: 'Safety at events',
  summary: 'Fire, lifting, spills, glass and looking after yourself.',
  minutes: 6,
  forWho: 'Everyone',
  lessons: [
    {
      title: 'When you arrive',
      body: [
        'Find the fire exits and the assembly point, and read the safety notes in your briefing. Ask the venue if no one tells you.',
        'If the alarm sounds, help guests out the way the venue staff direct, don’t use lifts, and never go back in for belongings.',
      ],
      points: ['Exits and assembly point', 'No lifts in a fire'],
    },
    {
      title: 'Lifting and carrying',
      body: [
        'Think before you lift: the task, yourself, the load and the space around you. Use a trolley or ask for help with anything heavy or awkward.',
        'Bend your knees, keep the load close to your body, and don’t twist while carrying.',
      ],
      points: ['Trolley or help for heavy loads', 'Knees bent, load close, no twisting'],
    },
    {
      title: 'Spills, cables and glass',
      body: [
        'Clean spills straight away, or stand by them and call someone if you can’t leave. Tape down or report trailing cables.',
        'Sweep broken glass with a dustpan and brush, never your hands, and put it in the glass bin.',
      ],
    },
    {
      title: 'If something happens',
      body: [
        'Report any accident, injury or near miss to the venue contact and your VERGO lead or the office the same day, even if it seems small.',
        'Don’t give first aid you aren’t trained for. Call the venue’s first aider, or 999 in an emergency.',
      ],
    },
    {
      title: 'Looking after yourself',
      body: [
        'If a guest or anyone else makes you feel unsafe or harasses you, step away and tell your lead or the office straight away. You don’t have to put up with it.',
        'Take your breaks, drink water, and tell your lead if you feel unwell.',
      ],
    },
  ],
  quiz: [
    {
      id: 'fire',
      q: 'The fire alarm sounds during service. What do you do?',
      options: ['Finish the table first', 'Help guests out the way venue staff direct, and don’t use lifts', 'Take the lift to get out faster', 'Go back for your bag'],
      answer: 1,
      why: 'Follow the venue’s staff, no lifts, and never go back in.',
    },
    {
      id: 'lift',
      q: 'You need to move a heavy crate of glasses. What do you do?',
      options: ['Lift it quickly with your back', 'Use a trolley or ask for help', 'Drag it across the floor', 'Carry it on one shoulder'],
      answer: 1,
      why: 'Heavy or awkward loads need a trolley or a second person.',
    },
    {
      id: 'spill',
      q: 'There’s a spill on the dance floor and you can’t leave it to get a mop. What do you do?',
      options: ['Leave it; someone will see it', 'Stand by it and call someone to clean it', 'Cover it with a napkin', 'Tell guests to avoid it'],
      answer: 1,
      why: 'Stay by it so nobody slips, and get it cleaned.',
    },
    {
      id: 'glass',
      q: 'How do you pick up broken glass?',
      options: ['Carefully, by hand', 'Dustpan and brush, into the glass bin', 'With a napkin', 'Kick it under a table'],
      answer: 1,
      why: 'Never with your hands, and always into the glass bin.',
    },
    {
      id: 'report',
      q: 'You slip but aren’t hurt. Do you report it?',
      options: ['No, nothing happened', 'Yes, to the venue contact and your lead or the office, the same day', 'Only if it happens again', 'Only if a guest saw'],
      answer: 1,
      why: 'Near misses get reported too: the next person might not be so lucky.',
    },
    {
      id: 'unsafe',
      q: 'A guest keeps making comments that make you uncomfortable. What do you do?',
      options: ['Put up with it; it’s part of the job', 'Step away and tell your lead or the office', 'Argue with them', 'Leave the event without telling anyone'],
      answer: 1,
      why: 'You don’t have to put up with it. Step away and tell your lead or the office.',
    },
  ],
};

const THEMED: TrainingModule = {
  key: 'themed-events',
    short: 'Themed',
  version: 1,
  title: 'Themed events and characters',
  summary: 'Costume, staying in character, and keeping it safe.',
  minutes: 5,
  forWho: 'Themed staff, scare actors and characters',
  lessons: [
    {
      title: 'Costume and makeup',
      body: [
        'Arrive with time for costume and makeup as the briefing says. Check you can see, move and hear properly in your costume before guests arrive.',
      ],
    },
    {
      title: 'In character',
      body: [
        'Stay in character with guests, and stay out of it with the team: briefings, radios and problems are handled as yourself.',
        'Drop character straight away if someone is hurt, really distressed, or there is an emergency.',
      ],
      points: ['Drop character for any real problem'],
    },
    {
      title: 'Scare events',
      body: [
        'Don’t touch guests unless the brief says so, and keep a safe distance. Never block an exit or chase anyone towards stairs or hazards.',
        'Watch for guests who have had enough. If someone asks to stop or uses the event’s safe word, stop and help them out.',
      ],
      points: ['No touching unless briefed', 'Never block exits', 'Stop for anyone who asks'],
    },
    {
      title: 'Photos and guests',
      body: [
        'Guests love photos with characters. Follow the client’s brief on photos, and keep children’s photos to their parents’ phones.',
      ],
    },
  ],
  quiz: [
    {
      id: 'drop',
      q: 'A guest trips and hurts their ankle in your scare zone. What do you do?',
      options: ['Stay in character so the effect isn’t spoiled', 'Drop character and help, and call your lead', 'Carry on scaring others', 'Ask them if it’s part of the act'],
      answer: 1,
      why: 'Drop character straight away for any real problem.',
    },
    {
      id: 'touch',
      q: 'Can you touch guests at a scare event?',
      options: ['Yes, lightly', 'Only if the brief says so', 'Yes, if they are laughing', 'Only on the shoulder'],
      answer: 1,
      why: 'The brief decides. Without it, keep a safe distance.',
    },
    {
      id: 'exit',
      q: 'Where should you never stand?',
      options: ['In a dark corner', 'Across an exit', 'Behind a prop', 'Near the entrance'],
      answer: 1,
      why: 'Exits must stay clear at all times.',
    },
    {
      id: 'stop',
      q: 'A guest says “please stop, I want to get out”. What do you do?',
      options: ['Scare them once more', 'Stop and help them out', 'Ignore it; they’re part of a group', 'Point to the exit and carry on'],
      answer: 1,
      why: 'Stop for anyone who asks, and help them out.',
    },
    {
      id: 'costume',
      q: 'When do you check you can see and move in your costume?',
      options: ['When the first guests arrive', 'Before guests arrive', 'Only if it feels wrong', 'Never; it’s been checked'],
      answer: 1,
      why: 'Find out before guests arrive, while there is time to fix it.',
    },
  ],
};

/** Every course, in the order staff see them. */
export function trainingModules(ctx: TrainingContext): TrainingModule[] {
  return [firstShift(ctx), SAFETY, ALCOHOL, ALLERGENS, BAR, WAITING, FOH, KITCHEN, THEMED];
}

export function findModule(ctx: TrainingContext, key: string): TrainingModule | undefined {
  return trainingModules(ctx).find((m) => m.key === key);
}

/** A course as staff see it before passing: no answers, no explanations. */
export function publicModule(m: TrainingModule) {
  return {
    key: m.key,
    version: m.version,
    title: m.title,
    summary: m.summary,
    minutes: m.minutes,
    forWho: m.forWho,
    startHere: !!m.startHere,
    passMark: PASS_MARK,
    lessons: m.lessons,
    quiz: m.quiz.map((q) => ({ id: q.id, q: q.q, options: q.options })),
  };
}

export interface Marked {
  correct: number;
  total: number;
  score: number;
  passed: boolean;
  /** Each question: right or not. After a pass, the answer and why too. */
  results: Array<{ id: string; correct: boolean; answer?: number; why?: string }>;
}

/**
 * Marks a submitted quiz. Every question must be answered once; anything else
 * is an error (null). A pass gives the answers and explanations; a fail says
 * only which were wrong, so the next attempt means going back to the lessons.
 */
export function markQuiz(m: TrainingModule, answers: Record<string, number>): Marked | null {
  const ids = Object.keys(answers);
  if (ids.length !== m.quiz.length) return null;
  const byId = new Map(m.quiz.map((q) => [q.id, q]));
  if (!ids.every((id) => byId.has(id))) return null;
  let correct = 0;
  const marks = m.quiz.map((q) => {
    const given = answers[q.id];
    if (!Number.isInteger(given) || given < 0 || given >= q.options.length) return null;
    const ok = given === q.answer;
    if (ok) correct += 1;
    return { q, ok };
  });
  if (marks.some((x) => x === null)) return null;
  const total = m.quiz.length;
  const score = Math.round((correct / total) * 100);
  const passed = score >= PASS_MARK;
  return {
    correct,
    total,
    score,
    passed,
    results: marks.map((x) => passed
      ? { id: x!.q.id, correct: x!.ok, answer: x!.q.answer, why: x!.q.why }
      : { id: x!.q.id, correct: x!.ok }),
  };
}

/** Course names and paths, for the page routes and titles: none of these depend on the context. */
export const TRAINING_PATH = '/staff/training';
export const TRAINING_INDEX = trainingModules({ minimumHours: 4, holidayPercent: 0, timesheetDays: 14, payFrequency: 'monthly' })
  .map((m) => ({ key: m.key, title: m.title, summary: m.summary, path: `${TRAINING_PATH}/${m.key}` }));

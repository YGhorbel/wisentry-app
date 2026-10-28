import type { Category, CategoryId } from "./sample-data";

// SAMPLE content only. Every item is illustrative; swap this file for real report data later.
export const CATEGORIES: Record<CategoryId, Category> = {
  fitness: {
    id: "fitness",
    name: "AI fitness coach",
    example: "an AI fitness coach app for beginners training at home",
    segments: [
      {
        id: "f1",
        name: "Returning beginners",
        line: "People restarting exercise after a long break.",
        traits: ["Ask for plans that fit around work", "Describe earlier attempts that faded", "Prefer short sessions at home"],
        evidence: ["Many posts describe restarting and not knowing where to begin.", "Starting seems harder than the exercise itself, so reassurance may matter more than variety.", "A no-equipment first-week plan may work better than a full programme."],
        next: ["Talk to three people about their last restart.", "Test a message that leads with \"start small\"."],
      },
      {
        id: "f2",
        name: "Busy parents",
        line: "Parents who can only train in small windows.",
        traits: ["Value flexibility over intensity", "Often train after children are asleep", "Share tips with each other in groups"],
        evidence: ["Threads often mention fitting training around children and sleep.", "Time, not motivation, appears to be the main constraint.", "A \"ten-minute\" framing may fit this segment better than weekly goals."],
        next: ["Ask in a parent community which windows people actually have.", "Test a ten-minute session offer."],
      },
      {
        id: "f3",
        name: "Gym-anxious newcomers",
        line: "People who feel judged in a gym and want a private start.",
        traits: ["Worry about doing exercises wrongly", "Look for form guidance", "Respond to non-judgemental tone"],
        evidence: ["Several comments mention feeling out of place in gyms.", "Fear of looking inexperienced may be a stronger barrier than cost.", "Form feedback in private could be a differentiator worth testing."],
        next: ["Review how this segment words its fears.", "Draft a \"no gym required\" landing variant."],
      },
    ],
    gather: [
      {kind:"o",title:"Short-form video comments — [SAMPLE platform]",body:"Beginners ask for routines in comment sections under workout clips.",strength:"Stronger"},
      {kind:"o",title:"Topic forums — [SAMPLE community type]",body:"Longer threads compare plans and share setbacks.",strength:"Moderate"},
      {kind:"i",title:"Parent and neighbourhood groups",body:"Group chats may carry word-of-mouth, but they are harder to observe from public data.",strength:"Weaker"},
    ],
    problems: [
      {kind:"o",title:"\"Every plan feels generic\"",body:"People say plans ignore their schedule, space or ability.",strength:"Stronger"},
      {kind:"o",title:"Fear of injury",body:"Questions about correct form appear often alongside beginner posts.",strength:"Moderate"},
      {kind:"i",title:"Subscription fatigue",body:"Some commenters seem wary of one more monthly fee, so a clear trial may help.",strength:"Moderate"},
    ],
    markets: [
      {kind:"i",title:"[SAMPLE market A] · [SAMPLE language]",body:"Active conversation and a clear gap in beginner guidance. Worth a first test.",strength:"Stronger"},
      {kind:"i",title:"[SAMPLE market B] · [SAMPLE language]",body:"Conversation exists, but mostly in another language than the product supports.",strength:"Moderate"},
      {kind:"h",title:"[SAMPLE market C] · [SAMPLE language]",body:"Little public conversation found. It could be a quiet market or a data gap.",strength:"Weaker"},
    ],
    experiments: [
      {kind:"h",title:"Test a \"start small\" message",body:"Show two landing headlines to returning beginners and compare which draws more replies."},
      {kind:"h",title:"Try a ten-minute session offer",body:"Offer a short guided session to busy parents and note where they hesitate."},
      {kind:"h",title:"Interview private-start seekers",body:"Hold five short calls with gym-anxious newcomers to learn what feels safe."},
    ],
  },
  finance: {
    id: "finance",
    name: "Personal finance app",
    example: "a personal finance app that helps young adults budget without spreadsheets",
    segments: [
      {
        id: "p1",
        name: "First-job budgeters",
        line: "People managing a regular income for the first time.",
        traits: ["Want simple rules, not detailed tracking", "Compare notes with friends", "Distrust jargon"],
        evidence: ["Posts often ask how to split a first salary.", "Confidence, not data, seems to be the gap.", "A guided first budget may beat a blank dashboard."],
        next: ["Collect the exact questions they ask.", "Test a \"first salary\" starter flow."],
      },
      {
        id: "p2",
        name: "Debt payers",
        line: "People focused on paying down what they owe.",
        traits: ["Motivated by visible progress", "Share milestones publicly", "Wary of upsells"],
        evidence: ["Milestone posts are common in debt-focused communities.", "Progress feedback may matter more than forecasting.", "A payoff view could be a strong first screen."],
        next: ["Read how they describe setbacks.", "Test a payoff-first onboarding."],
      },
      {
        id: "p3",
        name: "Side-income freelancers",
        line: "People with irregular earnings who struggle to plan.",
        traits: ["Face uneven months", "Mix personal and work spending", "Ask about tax set-asides"],
        evidence: ["Irregular income comes up repeatedly in planning questions.", "Standard monthly budgets may not fit them at all.", "A variable-income mode may be a real differentiator."],
        next: ["Ask freelancers how they plan a lean month.", "Test a variable-income concept."],
      },
    ],
    gather: [
      {kind:"o",title:"Money-advice forums — [SAMPLE community type]",body:"Budget questions and \"am I doing this right?\" threads.",strength:"Stronger"},
      {kind:"o",title:"Short-form video — [SAMPLE platform]",body:"Quick money tips draw comments from younger audiences.",strength:"Moderate"},
      {kind:"i",title:"Newsletter and podcast audiences",body:"May be influential, but their conversations are mostly private.",strength:"Weaker"},
    ],
    problems: [
      {kind:"o",title:"\"I do not know where my money goes\"",body:"Recurring theme in budgeting threads.",strength:"Stronger"},
      {kind:"o",title:"Distrust of linking accounts",body:"Commenters worry about sharing bank access.",strength:"Stronger"},
      {kind:"i",title:"Tracker fatigue",body:"Many mention abandoning past apps after a few weeks.",strength:"Moderate"},
    ],
    markets: [
      {kind:"i",title:"[SAMPLE market A] · [SAMPLE language]",body:"Strong conversation about first-job budgeting. Worth a first test.",strength:"Stronger"},
      {kind:"i",title:"[SAMPLE market B] · [SAMPLE language]",body:"Debt-focused talk is active, but regulation may differ.",strength:"Moderate"},
      {kind:"h",title:"[SAMPLE market C] · [SAMPLE language]",body:"Evidence is thin. Treat as unknown rather than promising.",strength:"Weaker"},
    ],
    experiments: [
      {kind:"h",title:"Test a manual-entry-first onboarding",body:"Offer a way to start without linking accounts and see if hesitation drops."},
      {kind:"h",title:"Try a \"first salary\" guide",body:"Share a short guide in a relevant community and note the questions it raises."},
      {kind:"h",title:"Prototype a variable-income view",body:"Show freelancers a mock plan for a lean month and gather reactions."},
    ],
  },
  language: {
    id: "language",
    name: "AI language-learning app",
    example: "an AI language-learning app that lets adults practise speaking",
    segments: [
      {
        id: "l1",
        name: "Speaking-shy learners",
        line: "Learners who know words but freeze when speaking.",
        traits: ["Fear mistakes in front of people", "Want low-pressure practice", "Study alone"],
        evidence: ["Posts often say people can read but cannot speak.", "The barrier appears to be confidence, not vocabulary.", "A private AI partner may feel safer than a human tutor."],
        next: ["Read how they describe the moment they freeze.", "Test a \"first conversation\" demo."],
      },
      {
        id: "l2",
        name: "Relocation learners",
        line: "People preparing to live or work in another country.",
        traits: ["Have a deadline", "Need practical phrases", "Ask for realistic scenarios"],
        evidence: ["Threads discuss learning fast before a move.", "Urgency may make them more willing to pay.", "Scenario practice such as renting or appointments could resonate."],
        next: ["Ask which situations worry them most.", "Test scenario-based onboarding."],
      },
      {
        id: "l3",
        name: "Plateaued intermediates",
        line: "Learners who stopped improving after the basics.",
        traits: ["Report feeling stuck", "Look for fresh methods", "Value feedback on errors"],
        evidence: ["Many describe a plateau after the first months.", "Feedback on specific mistakes may matter more than new lessons.", "Error review could be a strong hook for this group."],
        next: ["Review the fixes they say worked.", "Test an error-review feature pitch."],
      },
    ],
    gather: [
      {kind:"o",title:"Language-exchange communities — [SAMPLE community type]",body:"Learners look for speaking partners and share methods.",strength:"Stronger"},
      {kind:"o",title:"Video-sharing comments — [SAMPLE platform]",body:"Learning tips draw questions about speaking practice.",strength:"Moderate"},
      {kind:"i",title:"Expat and relocation groups",body:"Likely relevant for relocation learners, though often in closed groups.",strength:"Weaker"},
    ],
    problems: [
      {kind:"o",title:"\"I freeze when I have to speak\"",body:"A recurring theme across learner threads.",strength:"Stronger"},
      {kind:"o",title:"Lessons feel disconnected from real life",body:"Learners ask for practice on real situations.",strength:"Moderate"},
      {kind:"i",title:"Doubt about AI accuracy",body:"Some seem unsure an AI will correct them properly, so trust signals may help.",strength:"Moderate"},
    ],
    markets: [
      {kind:"i",title:"[SAMPLE market A] · [SAMPLE language]",body:"Large learner conversation for the target language. Worth a first test.",strength:"Stronger"},
      {kind:"i",title:"[SAMPLE market B] · [SAMPLE language]",body:"Active, but crowded with established tools.",strength:"Moderate"},
      {kind:"h",title:"[SAMPLE market C] · [SAMPLE language]",body:"Few public signals found, so the picture is unclear.",strength:"Weaker"},
    ],
    experiments: [
      {kind:"h",title:"Offer a private first conversation",body:"Let speaking-shy learners try one short chat and note what makes them stop."},
      {kind:"h",title:"Test scenario packs",body:"Offer a relocation scenario and see whether movers engage more than general learners."},
      {kind:"h",title:"Pitch error review to intermediates",body:"Compare a feedback-led message with a lesson-led one."},
    ],
  },
  food: {
    id: "food",
    name: "Food discovery app",
    example: "a food discovery app that matches places to dietary needs",
    segments: [
      {
        id: "d1",
        name: "Dietary-restricted diners",
        line: "People who need to avoid certain ingredients.",
        traits: ["Check menus carefully", "Trust other diners over listings", "Plan ahead"],
        evidence: ["Posts often ask for safe places to eat.", "Trust in the source seems to matter more than a long list.", "Diner-confirmed details may be the core value."],
        next: ["Learn what they check before choosing.", "Test a confirmed-by-diners badge concept."],
      },
      {
        id: "d2",
        name: "Traveling foodies",
        line: "Visitors hunting for local places beyond the obvious.",
        traits: ["Avoid tourist traps", "Share finds with friends", "Search by neighbourhood"],
        evidence: ["Travel threads ask for \"where locals eat\".", "Local credibility may outweigh ratings.", "A local-pick view could set the product apart."],
        next: ["Read how they describe a good find.", "Test a neighbourhood-first browse."],
      },
      {
        id: "d3",
        name: "Group planners",
        line: "People who organise meals for several friends.",
        traits: ["Struggle to agree", "Care about budget and distance", "Use group chats"],
        evidence: ["Comments mention the effort of choosing together.", "The pain seems to be coordination, not discovery.", "A shared shortlist might beat another search box."],
        next: ["Ask planners how they decide today.", "Test a shared-shortlist prototype."],
      },
    ],
    gather: [
      {kind:"o",title:"Local food communities — [SAMPLE community type]",body:"People trade recommendations and warn about disappointments.",strength:"Stronger"},
      {kind:"o",title:"Photo and video feeds — [SAMPLE platform]",body:"Dish posts draw \"where is this?\" comments.",strength:"Moderate"},
      {kind:"i",title:"Private group chats",body:"Where group decisions happen, but they are not observable from public data.",strength:"Weaker"},
    ],
    problems: [
      {kind:"o",title:"Unreliable reviews",body:"Commenters doubt ratings and look for first-hand accounts.",strength:"Stronger"},
      {kind:"o",title:"Allergen uncertainty",body:"Diners ask other diners to confirm ingredients.",strength:"Stronger"},
      {kind:"i",title:"Too many options",body:"Some seem overwhelmed by choice, so curation may beat coverage.",strength:"Moderate"},
    ],
    markets: [
      {kind:"i",title:"[SAMPLE market A] · [SAMPLE language]",body:"Dense local food conversation. Worth a first test in one city.",strength:"Stronger"},
      {kind:"i",title:"[SAMPLE market B] · [SAMPLE language]",body:"Travel-driven demand that may be seasonal.",strength:"Moderate"},
      {kind:"h",title:"[SAMPLE market C] · [SAMPLE language]",body:"Little public discussion found. Treat as unknown.",strength:"Weaker"},
    ],
    experiments: [
      {kind:"h",title:"Test diner-confirmed details",body:"Show a mock listing with confirmed notes and gauge whether restricted diners trust it more."},
      {kind:"h",title:"Try a locals-pick list",body:"Publish a short list for one neighbourhood and watch what travellers ask next."},
      {kind:"h",title:"Prototype a shared shortlist",body:"Let a small group of friends vote on three places and note where they stall."},
    ],
  },
};

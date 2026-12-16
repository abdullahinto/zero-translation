export interface FlowTopic {
  id: string;
  category:
    | 'yesterday'
    | 'today_plan'
    | 'project_explain'
    | 'opinion'
    | 'place'
    | 'person'
    | 'how_it_works';
  prompt: string;
}

export const FLOW_TOPICS: FlowTopic[] = [
  // 1. Describe what you did yesterday (9)
  {
    id: 'ft01',
    category: 'yesterday',
    prompt: 'Describe what you did yesterday from the moment you woke up until you went to sleep.',
  },
  {
    id: 'ft02',
    category: 'yesterday',
    prompt: 'Talk about the most productive hour you had yesterday and what you got done.',
  },
  {
    id: 'ft03',
    category: 'yesterday',
    prompt: 'Describe one thing that annoyed or slowed you down yesterday and how you handled it.',
  },
  {
    id: 'ft04',
    category: 'yesterday',
    prompt: 'Walk through the meals you ate yesterday and any conversations you had with family or friends.',
  },
  {
    id: 'ft05',
    category: 'yesterday',
    prompt: 'Describe what you studied or practiced yesterday and one thing that felt harder than expected.',
  },
  {
    id: 'ft06',
    category: 'yesterday',
    prompt: 'Recap your evening yesterday after sunset, including what you read, watched, or worked on.',
  },
  {
    id: 'ft07',
    category: 'yesterday',
    prompt: 'Describe one decision you made yesterday and whether you think it was the right call.',
  },
  {
    id: 'ft08',
    category: 'yesterday',
    prompt: 'Talk about what you accomplished yesterday compared to what you originally planned.',
  },
  {
    id: 'ft09',
    category: 'yesterday',
    prompt: 'Describe a small moment from yesterday that stood out to you and why.',
  },

  // 2. Explain your plan for today (9)
  {
    id: 'ft10',
    category: 'today_plan',
    prompt: 'Explain your full plan for today, hour by hour, and what must be finished before you sleep.',
  },
  {
    id: 'ft11',
    category: 'today_plan',
    prompt: 'Describe the single most important task on your list today and why it matters right now.',
  },
  {
    id: 'ft12',
    category: 'today_plan',
    prompt: 'Explain how you are going to balance your speaking practice, writing gym, and other responsibilities today.',
  },
  {
    id: 'ft13',
    category: 'today_plan',
    prompt: 'Talk about what could distract you today and exactly how you plan to avoid it.',
  },
  {
    id: 'ft14',
    category: 'today_plan',
    prompt: 'Explain what you want to have completed by 6 PM today and what you will do tonight.',
  },
  {
    id: 'ft15',
    category: 'today_plan',
    prompt: 'Describe one habit or rule you are holding yourself to today and why.',
  },
  {
    id: 'ft16',
    category: 'today_plan',
    prompt: 'Explain what you plan to focus on in your speaking practice today.',
  },
  {
    id: 'ft17',
    category: 'today_plan',
    prompt: 'Talk through your plan for the rest of this week, starting with what happens today.',
  },
  {
    id: 'ft18',
    category: 'today_plan',
    prompt: 'Describe how you will know by tonight whether today was a successful training day.',
  },

  // 3. Explain one of your n8n / Python projects to a friend (9)
  {
    id: 'ft19',
    category: 'project_explain',
    prompt: 'Explain your Missed Call Rescue n8n workflow to a non-technical friend over chai.',
  },
  {
    id: 'ft20',
    category: 'project_explain',
    prompt: 'Explain your Automation Digest newsletter workflow to a friend who has never heard of n8n.',
  },
  {
    id: 'ft21',
    category: 'project_explain',
    prompt: 'Explain your Employee Feedback Manager workflow and why a small company would actually want it.',
  },
  {
    id: 'ft22',
    category: 'project_explain',
    prompt: 'Explain your Vehicle Service Reminders workflow to a friend whose uncle owns a repair shop.',
  },
  {
    id: 'ft23',
    category: 'project_explain',
    prompt: 'Explain your Project Inquiry Triage AI agent to a friend who freelances and misses client emails.',
  },
  {
    id: 'ft24',
    category: 'project_explain',
    prompt: 'Explain your YouTube-to-Blog Generator Python app to a friend who runs a small YouTube channel.',
  },
  {
    id: 'ft25',
    category: 'project_explain',
    prompt: 'Explain to a friend why you pivoted from podcast editing to building AI automation workflows.',
  },
  {
    id: 'ft26',
    category: 'project_explain',
    prompt: 'Tell a friend about the hardest bug you hit while building an automation workflow and how you fixed it.',
  },
  {
    id: 'ft27',
    category: 'project_explain',
    prompt: 'Explain to a friend why you want to work as a Customer Experience Specialist at ibex right now.',
  },

  // 4. Give your opinion on a simple question (10)
  {
    id: 'ft28',
    category: 'opinion',
    prompt: 'Is it better to work from home or in an office? Give your honest view with reasons.',
  },
  {
    id: 'ft29',
    category: 'opinion',
    prompt: 'Are night shifts worth it for a young professional starting out? Explain your thinking.',
  },
  {
    id: 'ft30',
    category: 'opinion',
    prompt: 'Do smartphones help people learn faster or mostly waste their time? Pick a side and explain.',
  },
  {
    id: 'ft31',
    category: 'opinion',
    prompt: 'Is learning by building real projects better than watching long courses? Explain why.',
  },
  {
    id: 'ft32',
    category: 'opinion',
    prompt: 'Should customer support be handled by humans or AI chatbots? Share your take.',
  },
  {
    id: 'ft33',
    category: 'opinion',
    prompt: 'Is it better to get a steady job first or start a business immediately after school? Why?',
  },
  {
    id: 'ft34',
    category: 'opinion',
    prompt: 'Does strict daily routine kill creativity or actually make people more reliable? Explain.',
  },
  {
    id: 'ft35',
    category: 'opinion',
    prompt: 'Is morning or late night better for focused deep work? Defend your preference.',
  },
  {
    id: 'ft36',
    category: 'opinion',
    prompt: 'When a customer is angry about something that is not your fault, should you still apologize? Why?',
  },
  {
    id: 'ft37',
    category: 'opinion',
    prompt: 'Is reading books still necessary when you can watch summaries and videos online?',
  },

  // 5. Describe a place (9)
  {
    id: 'ft38',
    category: 'place',
    prompt: 'Describe your neighborhood in Lahore to someone from America who has never visited Pakistan.',
  },
  {
    id: 'ft39',
    category: 'place',
    prompt: 'Describe the exact desk or room where you do your daily studying and writing.',
  },
  {
    id: 'ft40',
    category: 'place',
    prompt: 'Describe a busy street or market in Lahore at night — the sounds, traffic, food, and energy.',
  },
  {
    id: 'ft41',
    category: 'place',
    prompt: 'Describe a quiet place where you go when you want to clear your head and think.',
  },
  {
    id: 'ft42',
    category: 'place',
    prompt: 'Describe your favorite place to eat in Lahore and what makes it worth going back to.',
  },
  {
    id: 'ft43',
    category: 'place',
    prompt: 'Describe a city or country you would like to visit someday and what you imagine seeing there.',
  },
  {
    id: 'ft44',
    category: 'place',
    prompt: 'Describe your college campus or a classroom you remember clearly.',
  },
  {
    id: 'ft45',
    category: 'place',
    prompt: 'Describe what Lahore feels like in winter versus peak summer.',
  },
  {
    id: 'ft46',
    category: 'place',
    prompt: 'Describe a workplace or office environment where you think you would do your best work.',
  },

  // 6. Describe a person you admire (9)
  {
    id: 'ft47',
    category: 'person',
    prompt: 'Describe a family member you respect and the specific habits you admire in them.',
  },
  {
    id: 'ft48',
    category: 'person',
    prompt: 'Describe a teacher or mentor who changed the way you think about learning.',
  },
  {
    id: 'ft49',
    category: 'person',
    prompt: 'Describe a close friend and what makes them easy to trust and talk to.',
  },
  {
    id: 'ft50',
    category: 'person',
    prompt: 'Describe someone you follow online who builds things you respect, and why their work stands out.',
  },
  {
    id: 'ft51',
    category: 'person',
    prompt: 'Describe the kind of manager or team lead you would genuinely enjoy working for.',
  },
  {
    id: 'ft52',
    category: 'person',
    prompt: 'Describe someone who stays calm under pressure and what you have noticed about how they act.',
  },
  {
    id: 'ft53',
    category: 'person',
    prompt: 'Describe a skilled communicator you have listened to and what makes their English clear.',
  },
  {
    id: 'ft54',
    category: 'person',
    prompt: 'Describe the version of yourself one year from now if you stay consistent every single day.',
  },
  {
    id: 'ft55',
    category: 'person',
    prompt: 'Describe someone who started with very few resources and built something impressive anyway.',
  },

  // 7. Explain how something works (9)
  {
    id: 'ft56',
    category: 'how_it_works',
    prompt: 'Explain how a webhook works to someone who only knows how to send normal emails.',
  },
  {
    id: 'ft57',
    category: 'how_it_works',
    prompt: 'Explain step by step how you calm down an upset customer on a support call or chat.',
  },
  {
    id: 'ft58',
    category: 'how_it_works',
    prompt: 'Explain how spaced repetition works and why reviewing something three days later beats cramming.',
  },
  {
    id: 'ft59',
    category: 'how_it_works',
    prompt: 'Explain how an online order moves from checkout to a customer’s front door, and where things can go wrong.',
  },
  {
    id: 'ft60',
    category: 'how_it_works',
    prompt: 'Explain how you prepare for a tough exam or interview when you only have a few days left.',
  },
  {
    id: 'ft61',
    category: 'how_it_works',
    prompt: 'Explain how a credit card refund works and why it usually takes a few business days to show up.',
  },
  {
    id: 'ft62',
    category: 'how_it_works',
    prompt: 'Explain how you make a good cup of chai from start to finish, with every small detail.',
  },
  {
    id: 'ft63',
    category: 'how_it_works',
    prompt: 'Explain how an API connects two apps like Google Sheets and Gmail without a human copying data.',
  },
  {
    id: 'ft64',
    category: 'how_it_works',
    prompt: 'Explain how you debug a workflow or piece of code when it suddenly stops working.',
  },
];

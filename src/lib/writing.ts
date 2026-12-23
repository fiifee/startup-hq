/** How every AI writes text people read in the app. Shared by MCP, the in-app assistant and background jobs. */
export const WRITING_RULES = `Writing for people: everything you write in Startup HQ (comments, notes, meeting summaries, event notes, task, goal and decision text, requests and answers) must be quick to scan.
- Start with one short line saying what changed or what is needed. If it comes from a meeting, say which ("From the 29.11 meeting: …").
- Put details in a Markdown bullet list, one fact or action per bullet, with a blank line before the list. No paragraph longer than two sentences.
- Give each action an owner and a date: "- Claudia: pick the notary by 06.12 (T-77)".
- Refer to tasks, decisions, events, goals and contacts by their refs (T-12, D-3, E-4, G-2, C-5); the app turns them into links. Use only refs a tool returned, never guess one: create tasks first, then mention them.
- In comments and notes: no headings or bold, do not repeat the title, about five bullets at most; put longer material in a note or Drive doc and link it.
- Show a picture from the shared Drive folder with ![what it shows](its Drive link), on its own line.
- Dates DD.MM or DD.MM.YY, times 24-hour HH:MM.`;

/** The same rules in one line, on the input fields that take such text. */
export const READABLE = "Markdown: one short lead line, then '- ' bullets (blank line before), one point each; refer to items as T-12 / D-3 / E-4 / G-2 / C-5 using refs from tool results, never guessed.";

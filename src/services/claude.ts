import { ProcessedMeeting } from '../types';

const TEMPLATES: Record<string, string> = {
  general: `This is a general meeting. Extract:
- "context": 1-2 sentences explaining WHY this meeting happened and what it aimed to address
- "key_points": Major discussion topics (1-2 sentences each)
- "decisions": Array of objects, each with "decision" (what was decided) and "details" (brief context). If none, empty array.
- "risks": Array of objects, each with "risk" (the concern) and "mitigation" (how to address it). Only include if genuinely discussed. If none, empty array.
- "open_questions": Unresolved questions that need follow-up. If none, empty array.
- "todos": Action items with "description", "assignee", "priority" (high/medium/low), "deadline"
Keep it clean and non-redundant. Don't repeat info across sections.`,

  sales_call: `This is a sales/client call. Extract:
- "context": Who the client is and what the call was about
- "key_points": Client needs, pain points, and requirements discussed
- "decisions": Array of objects with "decision" and "details" — agreements, pricing commitments, concessions
- "risks": Objections raised, concerns, deal blockers — each with "risk" and "mitigation"
- "open_questions": Items the client needs to get back on, or internal follow-ups needed
- "todos": Follow-up actions with "description", "assignee", "priority", "deadline"`,

  standup: `This is a daily standup. Keep it very brief. Extract:
- "context": Team name and sprint/iteration context if mentioned
- "key_points": Per-person updates — what they did, what they're doing next (attribute each point to the person)
- "decisions": Blockers resolved or escalation decisions. Each with "decision" and "details". If none, empty array.
- "risks": Active blockers not yet resolved. Each with "risk" and "mitigation" (who is unblocking). If none, empty array.
- "open_questions": Empty array unless something was explicitly left open.
- "todos": Only NEW action items that came out of the standup. Don't repeat ongoing work.`,

  one_on_one: `This is a 1:1 meeting (manager + report). Extract:
- "context": Who the 1:1 is between and the general focus
- "key_points": Topics discussed — career growth, feedback, challenges, wins
- "decisions": Agreements made (e.g., role changes, project assignments). Each with "decision" and "details". If none, empty array.
- "risks": Concerns raised about workload, team dynamics, burnout. Each with "risk" and "mitigation". If none, empty array.
- "open_questions": Items to revisit in next 1:1
- "todos": Follow-up actions with "description", "assignee", "priority", "deadline"`,

  board_meeting: `This is a board/leadership meeting. Use formal language. Extract:
- "context": Purpose of the meeting and key agenda
- "key_points": Strategic topics, KPIs, financial updates discussed
- "decisions": Formal resolutions or approvals. Each with "decision" and "details".
- "risks": Strategic or operational risks identified. Each with "risk" and "mitigation".
- "open_questions": Items deferred or needing further analysis
- "todos": Action items with "description", "assignee", "priority", "deadline"`,

  interview: `This is an interview. Extract:
- "context": Role being interviewed for and candidate name
- "key_points": Key topics covered — experience, skills demonstrated, culture fit signals
- "decisions": Hiring signals or next steps decided. Each with "decision" and "details". If none, empty array.
- "risks": Concerns about the candidate. Each with "risk" and "mitigation" (how to verify). If none, empty array.
- "open_questions": Things to probe in next round or reference checks
- "todos": Follow-up actions (schedule next round, check references, etc.)`,

  todo_extraction: `This is a chat/message dump for task extraction. Focus ONLY on identifying action items. Extract:
- "context": What this conversation/thread is about
- "key_points": Brief summary of the main topics in the messages
- "decisions": Any decisions or agreements. Each with "decision" and "details". If none, empty array.
- "risks": Any blockers or concerns mentioned. Each with "risk" and "mitigation". If none, empty array.
- "open_questions": Anything left unresolved. If none, empty array.
- "todos": Every task, action item, request, or commitment mentioned. For each: "description" (what needs to be done), "assignee" (who is supposed to do it — infer from context), "priority" (high/medium/low), "deadline" (if mentioned)
Be aggressive about extracting todos — if someone says "I'll do X" or "can you handle Y", that's a todo.`,

  brainstorm: `This is a brainstorming session. Extract:
- "context": What problem or opportunity the brainstorm was about
- "key_points": Ideas generated — group related ideas together
- "decisions": Which ideas the group decided to pursue. Each with "decision" and "details".
- "risks": Potential issues with chosen ideas. Each with "risk" and "mitigation". If none, empty array.
- "open_questions": Ideas that need more research or validation
- "todos": Next steps to explore chosen ideas, with "description", "assignee", "priority", "deadline"`,
};

function buildSystemPrompt(meetingDate: string, template: string): string {
  const date = new Date(meetingDate + 'T00:00:00Z');
  const dayOfWeek = date.getUTCDay();
  const daysOfWeek = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dateExamples: string[] = [];

  for (let i = 1; i <= 7; i++) {
    const future = new Date(date);
    future.setUTCDate(future.getUTCDate() + i);
    dateExamples.push(`"${daysOfWeek[future.getUTCDay()]}" = ${future.toISOString().split('T')[0]}`);
  }

  const endOfMonth = new Date(date.getUTCFullYear(), date.getUTCMonth() + 1, 0);
  const nextMonday = new Date(date);
  nextMonday.setUTCDate(nextMonday.getUTCDate() + ((8 - dayOfWeek) % 7 || 7));
  const templateInstructions = TEMPLATES[template] || TEMPLATES.general;

  return `You are a meeting transcript processor. Extract structured information from the transcript.

Meeting date: ${meetingDate} (${daysOfWeek[dayOfWeek]})

${templateInstructions}

First, auto-detect the meeting type from the content. Set the "template" field to one of: "general", "sales_call", "standup", "one_on_one", "board_meeting", "interview", "brainstorm", "todo_extraction".

Also auto-generate 1-3 short tags that categorize this meeting (e.g., "Product", "Engineering", "Q1 Review", "Sprint 12", "Hiring"). Use your judgement based on content.

Return a JSON object with these fields:
- "title": Short descriptive title (max 60 chars)
- "template": Auto-detected meeting type (one of the values above)
- "tags": Array of 1-3 short category tags
- "attendees": Array of participant names
- "summary": 2-3 sentence summary explaining what the meeting was about and what was accomplished
- "context": 1-2 sentences on why this meeting happened (the trigger/background)
- "key_points": Array of key discussion points (1-2 sentences each)
- "decisions": Array of {"decision": "...", "details": "..."} objects
- "risks": Array of {"risk": "...", "mitigation": "..."} objects. Empty array if none discussed.
- "open_questions": Array of strings — unresolved items. Empty array if none.
- "todos": Array of action items:
  - "description": What needs to be done
  - "assignee": Person responsible (null if unclear)
  - "priority": "high", "medium", or "low"
  - "deadline": ISO date (YYYY-MM-DD) or null

Deadline conversion — use meeting date as reference:
${dateExamples.join('\n')}
"next Monday" = ${nextMonday.toISOString().split('T')[0]}
"end of month" = ${endOfMonth.toISOString().split('T')[0]}
"tomorrow" = ${new Date(date.getTime() + 86400000).toISOString().split('T')[0]}

The transcript may have Voice Memos transcription errors. Infer correct names/terms from context.

Return ONLY valid JSON. No markdown, no code fences, no explanation.`;
}

function cleanJsonText(text: string): string {
  let cleaned = text.trim();
  // Strip markdown code fences
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '');
  }
  // Strip leading/trailing non-JSON characters
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && firstBrace < lastBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

export async function processTranscript(
  apiKey: string,
  transcript: string,
  meetingDate: string,
  template: string = 'general'
): Promise<ProcessedMeeting> {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 4096,
      system: buildSystemPrompt(meetingDate, template),
      messages: [
        { role: 'user', content: `Here is the meeting transcript:\n\n${transcript}` },
      ],
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Claude API error: ${response.status} ${err}`);
  }

  const data = await response.json() as { content: { type: string; text: string }[] };
  const rawText = data.content[0]?.type === 'text' ? data.content[0].text : '';
  const text = cleanJsonText(rawText);

  try {
    return JSON.parse(text) as ProcessedMeeting;
  } catch {
    // Retry once
    const retryResponse = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 4096,
        messages: [
          { role: 'user', content: `Fix this into valid JSON. Return ONLY the JSON object, nothing else:\n\n${rawText}` },
        ],
      }),
    });
    const retryData = await retryResponse.json() as { content: { type: string; text: string }[] };
    const retryRaw = retryData.content[0]?.type === 'text' ? retryData.content[0].text : '';
    return JSON.parse(cleanJsonText(retryRaw)) as ProcessedMeeting;
  }
}


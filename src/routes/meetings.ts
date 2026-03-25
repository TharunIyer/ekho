import { Hono } from 'hono';
import { Env } from '../types';
import { processTranscript } from '../services/claude';
import * as db from '../db/queries';

const meetings = new Hono<{ Bindings: Env }>();

function parseMeeting(m: any) {
  return {
    ...m,
    attendees: m.attendees ? JSON.parse(m.attendees) : [],
    key_points: m.key_points ? JSON.parse(m.key_points) : [],
    decisions: m.decisions ? JSON.parse(m.decisions) : [],
    risks: m.risks ? JSON.parse(m.risks) : [],
    open_questions: m.open_questions ? JSON.parse(m.open_questions) : [],
    tags: m.tags ? JSON.parse(m.tags) : [],
  };
}

// List all meetings
meetings.get('/', async (c) => {
  const list = await db.listMeetings(c.env.DB);
  return c.json(list.map(m => ({
    ...m,
    attendees: m.attendees ? JSON.parse(m.attendees) : [],
    tags: m.tags ? JSON.parse(m.tags) : [],
  })));
});

// Create meeting — returns immediately, processes in background
meetings.post('/', async (c) => {
  const body = await c.req.json<{
    transcript: string;
    meeting_date: string;
    meeting_time?: string;
  }>();

  if (!body.transcript || !body.meeting_date) {
    return c.json({ error: 'transcript and meeting_date are required' }, 400);
  }

  // Create pending meeting immediately
  const meetingId = await db.createPendingMeeting(c.env.DB, {
    meeting_date: body.meeting_date,
    raw_transcript: body.transcript,
    tags: '[]',
    template: 'general',
  });

  // Save meeting time if provided
  if (body.meeting_time) {
    await c.env.DB.prepare('UPDATE meetings SET meeting_time = ? WHERE id = ?').bind(body.meeting_time, meetingId).run();
  }

  // Process in background — AI auto-detects template and tags
  const ctx = c.executionCtx;
  ctx.waitUntil(
    (async () => {
      try {
        const processed = await processTranscript(
          c.env.ANTHROPIC_API_KEY,
          body.transcript,
          body.meeting_date,
          'general'
        );

        await db.finalizeMeeting(c.env.DB, meetingId, {
          title: processed.title,
          attendees: JSON.stringify(processed.attendees),
          summary: processed.summary,
          context: processed.context || '',
          key_points: JSON.stringify(processed.key_points),
          decisions: JSON.stringify(processed.decisions),
          risks: JSON.stringify(processed.risks || []),
          open_questions: JSON.stringify(processed.open_questions || []),
        });

        // Save auto-detected template and tags
        const autoTemplate = processed.template || 'general';
        const autoTags = processed.tags || [];
        await db.updateMeeting(c.env.DB, meetingId, {
          tags: JSON.stringify(autoTags),
        });
        // Update template directly
        await c.env.DB.prepare("UPDATE meetings SET template = ? WHERE id = ?").bind(autoTemplate, meetingId).run();

        for (const todo of processed.todos) {
          await db.createTodo(c.env.DB, {
            meeting_id: meetingId,
            description: todo.description,
            assignee: todo.assignee,
            deadline: todo.deadline,
            priority: todo.priority || 'medium',
          });
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        await db.failMeeting(c.env.DB, meetingId, message);
      }
    })()
  );

  // Return immediately with the meeting ID
  return c.json({ id: meetingId, status: 'processing' });
});

// Get meeting detail
meetings.get('/:id', async (c) => {
  const id = parseInt(c.req.param('id'));
  const meeting = await db.getMeeting(c.env.DB, id);
  if (!meeting) return c.json({ error: 'Not found' }, 404);

  const todos = await db.getTodos(c.env.DB, id);
  const archived_todos = await db.getArchivedTodos(c.env.DB, id);
  return c.json({ ...parseMeeting(meeting), todos, archived_todos });
});

// Update meeting
meetings.put('/:id', async (c) => {
  const id = parseInt(c.req.param('id'));
  const body = await c.req.json();

  await db.updateMeeting(c.env.DB, id, {
    title: body.title,
    attendees: body.attendees ? JSON.stringify(body.attendees) : undefined,
    summary: body.summary,
    context: body.context,
    key_points: body.key_points ? JSON.stringify(body.key_points) : undefined,
    decisions: body.decisions ? JSON.stringify(body.decisions) : undefined,
    risks: body.risks ? JSON.stringify(body.risks) : undefined,
    open_questions: body.open_questions ? JSON.stringify(body.open_questions) : undefined,
    tags: body.tags ? JSON.stringify(body.tags) : undefined,
  });

  return c.json({ ok: true });
});

// Pin/unpin meeting
meetings.post('/:id/pin', async (c) => {
  const id = parseInt(c.req.param('id'));
  const meeting = await db.getMeeting(c.env.DB, id);
  if (!meeting) return c.json({ error: 'Not found' }, 404);
  const newPinned = (meeting as any).pinned ? 0 : 1;
  await c.env.DB.prepare('UPDATE meetings SET pinned = ? WHERE id = ?').bind(newPinned, id).run();
  return c.json({ pinned: newPinned });
});

// Delete meeting
meetings.delete('/:id', async (c) => {
  const id = parseInt(c.req.param('id'));
  await db.deleteMeeting(c.env.DB, id);
  return c.json({ ok: true });
});

// Generate share link
meetings.post('/:id/share', async (c) => {
  const id = parseInt(c.req.param('id'));
  const meeting = await db.getMeeting(c.env.DB, id);
  if (!meeting) return c.json({ error: 'Not found' }, 404);

  // 32 random bytes = 64 hex chars, cryptographically strong
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await db.updateMeeting(c.env.DB, id, { share_token: token, share_expires: expires });
  return c.json({ token, expires });
});

// Revoke share
meetings.delete('/:id/share', async (c) => {
  const id = parseInt(c.req.param('id'));
  await db.updateMeeting(c.env.DB, id, { share_token: null, share_expires: null });
  return c.json({ ok: true });
});

export { meetings };

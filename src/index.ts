import { Hono } from 'hono';
import { Env } from './types';
import { authMiddleware } from './middleware/auth';
import { auth } from './routes/auth';
import { meetings } from './routes/meetings';
import { todos } from './routes/todos';
import { runCronJob } from './services/cron';
import * as db from './db/queries';

const app = new Hono<{ Bindings: Env }>();

// Security headers on ALL responses
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('X-XSS-Protection', '1; mode=block');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  c.header('X-Robots-Tag', 'noindex, nofollow');
});

// CORS — only same-origin, no wildcard
app.use('/api/*', async (c, next) => {
  const origin = c.req.header('Origin') || '';
  await next();
  if (origin.includes('tharuniyer.me') || origin.includes('workers.dev')) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Credentials', 'true');
    c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Content-Type');
  }
});

// Handle CORS preflight
app.options('/api/*', (c) => {
  const origin = c.req.header('Origin') || '';
  const headers: Record<string, string> = { 'Content-Length': '0' };
  if (origin.includes('tharuniyer.me') || origin.includes('workers.dev')) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return new Response(null, { status: 204, headers });
});

// Auth routes (no middleware)
app.route('/api', auth);

// Public share route (no auth, but token is cryptographically random)
app.get('/api/shared/:token', async (c) => {
  const token = c.req.param('token');
  // Token must be 64 hex chars
  if (!/^[a-f0-9]{64}$/.test(token)) {
    return c.json({ error: 'Invalid token' }, 400);
  }

  const meeting = await db.getMeetingByShareToken(c.env.DB, token);
  if (!meeting) return c.json({ error: 'Link expired or not found' }, 404);

  const todos_list = await db.getTodos(c.env.DB, meeting.id);

  return c.json({
    title: meeting.title,
    meeting_date: meeting.meeting_date,
    attendees: meeting.attendees ? JSON.parse(meeting.attendees) : [],
    summary: meeting.summary,
    context: meeting.context,
    key_points: meeting.key_points ? JSON.parse(meeting.key_points) : [],
    decisions: meeting.decisions ? JSON.parse(meeting.decisions) : [],
    risks: meeting.risks ? JSON.parse(meeting.risks) : [],
    open_questions: meeting.open_questions ? JSON.parse(meeting.open_questions) : [],
    todos: todos_list,
  });
});

// Protected routes
app.use('/api/meetings/*', authMiddleware);
app.use('/api/meetings', authMiddleware);
app.use('/api/todos/*', authMiddleware);
app.use('/api/todos', authMiddleware);

// Completed todos
app.get('/api/todos/completed', authMiddleware, async (c) => {
  const todos_list = await db.getCompletedTodos(c.env.DB);
  return c.json(todos_list);
});

// Open todos
app.get('/api/todos/open', authMiddleware, async (c) => {
  const todos_list = await db.getAllOpenTodos(c.env.DB);
  return c.json(todos_list);
});

// Due today (reminders)
app.get('/api/todos/due-today', authMiddleware, async (c) => {
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffset);
  const today = istNow.toISOString().split('T')[0];
  const todos = await db.getTodayReminders(c.env.DB, today);
  return c.json(todos);
});

// Due soon todos
app.get('/api/todos/due-soon', authMiddleware, async (c) => {
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffset);
  const tomorrow = new Date(istNow.getTime() + 86400000).toISOString().split('T')[0];
  const todos_list = await db.getDueSoonTodos(c.env.DB, tomorrow);
  return c.json(todos_list);
});

app.route('/api/meetings', meetings);
app.route('/api/todos', todos);

// Quick-add a standalone todo (no meeting)
app.post('/api/quick-todo', authMiddleware, async (c) => {
  const body = await c.req.json<{ description: string; assignee?: string; deadline?: string; priority?: string }>();
  if (!body.description) return c.json({ error: 'description required' }, 400);

  // Create or get a "Quick Notes" meeting for today
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const today = new Date(now.getTime() + istOffset).toISOString().split('T')[0];

  let quickMeeting = await c.env.DB.prepare(
    "SELECT id FROM meetings WHERE title = 'Quick Notes' AND meeting_date = ?"
  ).bind(today).first<{ id: number }>();

  let meetingId: number;
  if (!quickMeeting) {
    const result = await c.env.DB.prepare(
      "INSERT INTO meetings (title, meeting_date, summary, status, template) VALUES ('Quick Notes', ?, 'Standalone tasks and notes', 'ready', 'todo_extraction')"
    ).bind(today).run();
    meetingId = result.meta.last_row_id as number;
  } else {
    meetingId = quickMeeting.id;
  }

  const id = await db.createTodo(c.env.DB, {
    meeting_id: meetingId,
    description: body.description,
    assignee: body.assignee || null,
    deadline: body.deadline || null,
    priority: body.priority || 'medium',
  });

  return c.json({ id, meeting_id: meetingId });
});

// Dashboard stats
app.get('/api/stats', authMiddleware, async (c) => {
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffset);
  const today = istNow.toISOString().split('T')[0];
  const tomorrow = new Date(istNow.getTime() + 86400000).toISOString().split('T')[0];
  const stats = await db.getDashboardStats(c.env.DB, today, tomorrow);
  return c.json(stats);
});

// Serve static assets
app.get('*', async (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runCronJob(env));
  },
};

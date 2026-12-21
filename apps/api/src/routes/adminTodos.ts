import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { adminAuth } from '../middleware/adminAuth';
import { parseTodoList, DEFAULT_SECTION } from '../services/todoList';

// Admin > Inbox > To do: the team's own checklist. Add one item, paste a whole
// list (markdown or plain), tick, edit, delete. The sidebar shows how many are
// open on every admin page (GET /admin/stats/sidebar).

const r = Router();
r.use(adminAuth);

const adminName = (req: any) => String(req.session?.username || 'admin').slice(0, 100);
const title = z.string().trim().min(1, 'Say what needs doing').max(500);
const section = z.string().trim().min(1).max(120);

const createSchema = z.object({ title, section: section.optional() });
const importSchema = z.object({ text: z.string().min(1, 'Paste a list').max(50_000) });
const updateSchema = z.object({ title: title.optional(), section: section.optional(), done: z.boolean().optional() });

function shape(t: any) {
  return {
    id: t.id, title: t.title, section: t.section, done: t.done,
    doneAt: t.doneAt, doneBy: t.doneBy, createdBy: t.createdBy, position: t.position, createdAt: t.createdAt
  };
}

async function nextPosition() {
  const last = await prisma.adminTodo.findFirst({ orderBy: { position: 'desc' }, select: { position: true } });
  return (last?.position ?? 0) + 1;
}

// GET /api/v1/admin/todos — everything, in page order
r.get('/', async (_req, res, next) => {
  try {
    const rows = await prisma.adminTodo.findMany({ orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
    const todos = rows.map(shape);
    const open = todos.filter((t) => !t.done).length;
    res.json({ ok: true, todos, open, data: { todos, open } });
  } catch (e) { next(e); }
});

// POST /api/v1/admin/todos — one item
r.post('/', async (req, res, next) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid item' });
    const todo = await prisma.adminTodo.create({
      data: {
        title: parsed.data.title,
        section: parsed.data.section || DEFAULT_SECTION,
        createdBy: adminName(req),
        position: await nextPosition()
      }
    });
    res.status(201).json({ ok: true, todo: shape(todo), data: { todo: shape(todo) } });
  } catch (e) { next(e); }
});

// POST /api/v1/admin/todos/import — a pasted list. An item already on the list
// (same section and wording) is skipped, so pasting twice does no harm.
r.post('/import', async (req, res, next) => {
  try {
    const parsed = importSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid list' });
    const items = parseTodoList(parsed.data.text);
    if (!items.length) return res.status(400).json({ error: 'No items found. Put each one on its own line, starting with "- ".' });

    const existing = await prisma.adminTodo.findMany({ select: { section: true, title: true } });
    const key = (s: string, t: string) => `${s.toLowerCase()}\u0000${t.toLowerCase()}`;
    const seen = new Set(existing.map((t) => key(t.section, t.title)));
    const fresh = items.filter((i) => {
      const k = key(i.section, i.title);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

    const admin = adminName(req);
    let position = await nextPosition();
    const now = new Date();
    if (fresh.length) {
      await prisma.adminTodo.createMany({
        data: fresh.map((i) => ({
          title: i.title, section: i.section, done: i.done,
          doneAt: i.done ? now : null, doneBy: i.done ? admin : null,
          createdBy: admin, position: position++
        }))
      });
    }
    const payload = { added: fresh.length, skipped: items.length - fresh.length };
    res.status(201).json({ ok: true, ...payload, data: payload });
  } catch (e) { next(e); }
});

// PATCH /api/v1/admin/todos/:id — tick, untick, reword, move
r.patch('/:id', async (req, res, next) => {
  try {
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid change' });
    const existing = await prisma.adminTodo.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: 'Item not found' });
    const { done, ...rest } = parsed.data;
    const data: any = { ...rest };
    if (done !== undefined && done !== existing.done) {
      data.done = done;
      data.doneAt = done ? new Date() : null;
      data.doneBy = done ? adminName(req) : null;
    }
    const todo = await prisma.adminTodo.update({ where: { id: existing.id }, data });
    res.json({ ok: true, todo: shape(todo), data: { todo: shape(todo) } });
  } catch (e) { next(e); }
});

// DELETE /api/v1/admin/todos/:id
r.delete('/:id', async (req, res, next) => {
  try {
    const res_ = await prisma.adminTodo.deleteMany({ where: { id: req.params.id } });
    if (!res_.count) return res.status(404).json({ error: 'Item not found' });
    res.json({ ok: true, data: {} });
  } catch (e) { next(e); }
});

export default r;

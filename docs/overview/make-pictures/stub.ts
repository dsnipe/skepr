// Made-up data served with the built web app, for the screenshots of docs/overview.md (see its last section).
// No real machine, space or task is read. Binds 127.0.0.1 only.
const DIST = new URL('../../../web/dist', import.meta.url).pathname
const now = Date.now(), min = 60000, hour = 60 * min
const id = (c) => 'sp' + c.repeat(32)
const WEB = id('a'), API = id('b'), DOCS = id('c'), HOME = id('d')
const F = { web: '/work/web', api: '/work/api', docs: '/work/docs' }
const place = (pid, name, extra = {}) => ({ id: pid, name, machine: 'dev', level: 2, status: 'idle', mode: 'regular', chat: 'p:' + pid, header: 'Assistant · Claude Code', where: '/work/' + name, cwd: '/work/' + name, assistantTab: { id: 'tab-' + name, name: 'Assistant', named: false, state: 'idle', live: true, cli: 'claude', agent: 'claude', who: { role: 'Assistant', on: null }, say: null }, ...extra })
// a session of the person's in a tab of its own
const session = { id: 'tab-texts', name: 'Texts', term: 't-texts', cli: 'claude', agent: 'claude', state: 'working', who: { role: null, on: 'Texts' }, say: { kind: 'working', word: 'working', tone: 'quiet' } }
const places = [place(HOME, 'home', { home: true }), place(WEB, 'web', { status: 'need', emoji: '⭐', tabs: [session] }), place(API, 'api', { status: 'work' }), place(DOCS, 'docs', { status: 'ready' })]
const t = (tid, name, status, folder, space, extra = {}) => ({ id: tid, name, status, taskFolder: F[folder], listName: folder, place: space, space, on: 'dev', slots: 3, age: '1h', state: status === 'need' || status === 'work' ? 'running' : status, created: 'today', started: now - hour, ...extra })
const agent = (tid, status, note) => ({ chat: tid + '/worker', role: 'worker', cli: 'claude', status, running: true, age: '20m', note })
const tasks = [
  t('WEB-12', 'Sign-in page', 'need', 'web', WEB, { goal: 'Accounts', needsKind: 'asks', needsSince: now - 35 * min, sub: 'Which sign-in options?', holds: true, agent: agent('WEB-12', 'need', ''), started: now - 50 * min }),
  t('WEB-9', 'Faster product search', 'ready', 'web', WEB, { goal: 'Checkout launch', readyAt: now - 2 * hour, at: now - 2 * hour, summary: 'Search results now appear while you type.', sub: 'Search results appear while you type', agent: agent('WEB-9', 'ready', ''), pr: undefined }),
  t('API-4', 'Rate limits', 'need', 'api', API, { goal: 'Accounts', needsKind: 'stopped', needsSince: now - 12 * min, sub: 'Its agent stopped', agent: agent('API-4', 'need', '') }),
  t('WEB-13', 'Cart page', 'work', 'web', WEB, { goal: 'Checkout launch', holds: true, report: { msg: 'Writing the cart tests', progress: 60, eta: 14 }, sub: 'Writing the cart tests', left: '14m', agent: agent('WEB-13', 'work', ''), startedAt: now - 22 * min }),
  t('API-5', 'Order export', 'work', 'api', API, { holds: true, report: { msg: 'Fixing two failing tests', progress: 35, eta: 25 }, sub: 'Fixing two failing tests', left: '25m', agent: agent('API-5', 'work', '') }),
  t('WEB-14', 'Saved carts', 'queued', 'web', WEB, { goal: 'Checkout launch', after: ['WEB-13'], sub: 'After WEB-13', queuedAt: now - 20 * min, position: 1, priority: 'high' }),
  t('API-6', 'Webhook retries', 'queued', 'api', API, { sub: 'Waits for a slot', queuedAt: now - 5 * min, position: 1 }),
  t('WEB-15', 'Gift cards', 'todo', 'web', WEB, { goal: 'Checkout launch', priority: 'high', planIssue: { key: 'WEB-31', url: 'https://plan.example.com/i/31' }, started: undefined }),
  t('WEB-16', 'Order history page', 'todo', 'web', WEB, { goal: 'Accounts', priority: 'medium', planIssue: { key: 'WEB-32', url: 'https://plan.example.com/i/32', colleague: true }, started: undefined }),
  t('API-7', 'Delete old sessions', 'todo', 'api', API, { priority: 'low', started: undefined }),
  t('DOC-3', 'Setup guide', 'todo', 'docs', DOCS, { started: undefined }),
  t('WEB-11', 'Empty cart message', 'done', 'web', WEB, { goal: 'Checkout launch', doneAt: now - 3 * hour }),
  t('API-3', 'Health check', 'done', 'api', API, { doneAt: now - 26 * hour }),
  t('DOC-2', 'Quick start page', 'done', 'docs', DOCS, { doneAt: now - 2 * hour }),
]
const q = { id: 'q1', title: 'Which sign-in options should the page offer?', kind: 'Question', to: 'Sign-in page', asks: 'Claude Code asks', choices: [
  { label: 'Email and a one-time code', description: 'No passwords to store or reset.', recommended: true },
  { label: 'Email and password', description: 'Familiar, but needs a reset flow.' },
  { label: 'Google sign-in only', description: 'Least work; leaves out people without an account.' }], other: true }
const needs = [{ id: 'q1', chat: 'WEB-12/worker', place: WEB, task: 'WEB-12', at: now - 35 * min, question: q }]
const projects = JSON.stringify({ version: 1, machine: 'dev', projects: { 'project-a': { title: 'Project A', lead: WEB, members: [API] }, 'project-b': { title: 'Project B', members: [DOCS] } } })
const snapshot = { planGoals: { via: null, view: null }, name: 'Skepr', host: 'dev', user: 'you', places, machines: [{ id: 'm:dev', machine: 'dev', name: 'This computer', status: 'idle', here: true }], tasks, projects, automations: {}, artifacts: [], asks: {}, needs, settings: [], last: {}, read: { '*': now }, demo: false }
const msg = (mid, who, text, ago, extra = {}) => ({ id: mid, who, text, at: now - ago * min, ...extra })
const webChat = { key: 'p:' + WEB, cli: 'claude', top: true, agent: { kind: 'claude', words: 'Opus 5.5 · High' }, messages: [
  msg('1', 'you', 'The product search feels slow. Make it show results while I type, and add a sign-in page.', 70),
  msg('2', 'agent', 'I made two tasks:\n\n- **WEB-9** Faster product search\n- **WEB-12** Sign-in page\n\nBoth run now, each in its own worktree. You accept each one when it is ready.', 69),
  msg('3', 'agent', 'WEB-9 is ready for you: search results now appear while you type.', 40),
  msg('4', 'agent', 'WEB-12 has a question: which sign-in options should the page offer? Answer on its card in Tasks.', 35),
  msg('5', 'you', 'Queue saved carts after the cart page.', 20),
  msg('6', 'agent', 'Done: **WEB-14** Saved carts is queued after WEB-13 and starts by itself once that is accepted.', 19),
] }
const chats = { ['p:' + WEB]: webChat }
const plan = { type: 'plan', via: null, error: null, done: [], waits: { [':' + F.web + '#15']: null, [':' + F.web + '#16']: null, [':' + F.api + '#7']: 'full · 1 ahead', [':' + F.docs + '#3']: null }, view: { configured: true, here: '', root: 'https://plan.example.com', outbox: 0, health: { ok: true, last_sync: now - 40000 }, issues: {}, projects: [
  { project: 'WEB', name: 'Project A', machine: '', folder: F.web, board: 'https://plan.example.com/p/WEB' }, { project: 'API', name: 'Project A', machine: '', folder: F.api }, { project: 'DOC', name: 'Project B', machine: '', folder: F.docs } ],
  goals: [{ project: 'WEB', title: 'Checkout launch', status: 'active', priority: 'high', url: 'https://plan.example.com/i/8', target: new Date(now + 18 * 24 * hour).toISOString().slice(0, 10), done: 5, total: 9, folder: F.web },
  { project: 'WEB', title: 'Accounts', status: 'active', url: 'https://plan.example.com/i/9', done: 1, total: 4, folder: F.web }] } }
const types = { js: 'text/javascript', css: 'text/css', html: 'text/html', svg: 'image/svg+xml', png: 'image/png', json: 'application/json', webmanifest: 'application/manifest+json', woff2: 'font/woff2' }
snapshot.planGoals = { via: null, view: { here: '', projects: plan.view.projects, goals: plan.view.goals } }
Bun.serve({ hostname: '127.0.0.1', port: Number(process.env.PORT || 47613),
  async fetch(req, srv) {
    const p = new URL(req.url).pathname
    if (p === '/api/ws') return srv.upgrade(req) ? undefined : new Response('no', { status: 400 })
    if (p === '/api/me') return Response.json({ off: ['voice'], login: 'you', via: 'local', machine: 'dev', version: '3.1.46' })
    if (p.startsWith('/api/')) return new Response('{}', { status: 404 })
    let f = Bun.file(DIST + (p === '/' ? '/index.html' : p))
    if (!(await f.exists())) f = Bun.file(DIST + '/index.html')
    return new Response(f)
  },
  websocket: {
    open(ws) { ws.send(JSON.stringify({ type: 'snapshot', snapshot })) },
    message(ws, raw) {
      const m = JSON.parse(String(raw))
      if (m.type === 'ping') return ws.send(JSON.stringify({ type: 'pong' }))
      if (m.type !== 'watch') return
      for (const k of m.chats || []) ws.send(JSON.stringify({ type: 'chat', chat: chats[k] || { key: k, cli: 'claude', top: true, messages: [] } }))
      if (m.plan) ws.send(JSON.stringify(plan))
    },
  },
})
console.log('stub ready')

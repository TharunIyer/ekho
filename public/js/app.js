// Ekho SPA — Zerodha-style minimal PWA

const app = document.getElementById('app');

const PROCESSING_STUCK_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

function isStuckProcessing(meeting) {
  const ts = meeting.created_at || meeting.meeting_date;
  if (!ts) return true; // no timestamp at all — treat as stuck
  // D1 datetime format: "YYYY-MM-DD HH:MM:SS" or date-only "YYYY-MM-DD"
  const parsed = ts.includes('T') ? new Date(ts) : new Date(ts.replace(' ', 'T') + 'Z');
  const elapsed = Date.now() - parsed.getTime();
  return elapsed > PROCESSING_STUCK_THRESHOLD_MS;
}

function timeSince(dateStr) {
  if (!dateStr) return '';
  const parsed = dateStr.includes('T') ? new Date(dateStr) : new Date(dateStr.replace(' ', 'T') + 'Z');
  const seconds = Math.floor((Date.now() - parsed.getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const TEMPLATE_NAMES = {
  general: 'General',
  sales_call: 'Sales Call',
  standup: 'Standup',
  one_on_one: '1:1',
  board_meeting: 'Board Meeting',
  interview: 'Interview',
  brainstorm: 'Brainstorm',
  todo_extraction: 'To-Do Extraction',
};

// --- API ---
async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...opts.headers },
    credentials: 'same-origin',
  });
  if (res.status === 401) { window.location.href = '/'; return null; }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(err.error || 'Request failed');
  }
  return res.json();
}

// --- Stuck meeting actions ---
async function retryStuckMeeting(meetingId) {
  if (!confirm('Retry processing this meeting? The current attempt will be replaced.')) return;
  try {
    const m = await api(`/meetings/${meetingId}`);
    if (!m || !m.raw_transcript) { alert('No transcript available to retry.'); return; }
    const transcript = m.raw_transcript;
    const meetingDate = m.meeting_date;
    await api(`/meetings/${meetingId}`, { method: 'DELETE' });
    await api('/meetings', {
      method: 'POST',
      body: JSON.stringify({ transcript, meeting_date: meetingDate }),
    });
    render();
  } catch (err) {
    alert('Retry failed: ' + err.message);
  }
}

async function cancelProcessingMeeting(meetingId) {
  if (!confirm('Cancel processing and delete this meeting?')) return;
  try {
    await api(`/meetings/${meetingId}`, { method: 'DELETE' });
    render();
  } catch (err) {
    alert('Cancel failed: ' + err.message);
  }
}

async function deleteStuckMeeting(meetingId) {
  if (!confirm('Delete this meeting? This cannot be undone.')) return;
  try {
    await api(`/meetings/${meetingId}`, { method: 'DELETE' });
    render();
  } catch (err) {
    alert('Delete failed: ' + err.message);
  }
}

// --- Router ---
function navigate(hash) { window.location.hash = hash; }
function getRoute() { return window.location.hash.slice(1) || '/home'; }
window.addEventListener('hashchange', render);
window.addEventListener('load', render);

async function render() {
  const route = getRoute();
  if (route === '/home' || route === '/') await renderHome();
  else if (route === '/meetings') await renderMeetings();
  else if (route === '/new') renderNew();
  else if (route === '/todos/open') await renderTodoList('open');
  else if (route === '/todos/due-soon') await renderTodoList('due-soon');
  else if (route === '/todos/due-today') await renderTodoList('due-today');
  else if (route === '/todos/completed') await renderTodoList('completed');
  else if (route.startsWith('/meeting/')) await renderMeeting(parseInt(route.split('/')[2]));
  else if (route.startsWith('/edit/')) await renderEdit(parseInt(route.split('/')[2]));
  else if (route.startsWith('/shared/')) await renderShared(route.split('/')[2]);
  else await renderHome();
}

// ==================== SKELETON LOADERS ====================
function skeletonCards(count = 3) {
  return Array.from({ length: count }, () =>
    '<div class="skeleton skeleton-card"></div>'
  ).join('');
}

function skeletonLines() {
  return `
    <div style="padding: 16px;">
      <div class="skeleton skeleton-line" style="height:16px;margin-bottom:12px;width:60%;"></div>
      <div class="skeleton skeleton-line" style="height:12px;margin-bottom:8px;width:100%;"></div>
      <div class="skeleton skeleton-line" style="height:12px;margin-bottom:8px;width:85%;"></div>
      <div class="skeleton skeleton-line" style="height:12px;margin-bottom:8px;width:70%;"></div>
    </div>`;
}

// ==================== HOME ====================
function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

async function renderHome() {
  app.innerHTML = `
    <div class="fade-in">
      <div class="header">
        <h1>Ekho</h1>
        <div class="header-actions">
          <button class="notify-bell hidden" id="notify-bell" onclick="navigate('/todos/due-today');sessionStorage.setItem('ekho-notif-seen','1');this.classList.add('hidden');">
            <span class="notify-bell-icon">&#9882;</span>
            <span class="notify-badge" id="notify-badge"></span>
          </button>
          <button class="ghost" id="logout-btn">Sign out</button>
        </div>
      </div>
      <div id="install-banner"></div>
      <div id="home-content">
        <div class="skeleton skeleton-line" style="width:200px;height:20px;margin-bottom:24px;"></div>
        <div class="home-tiles">
          <div class="skeleton skeleton-card" style="height:100px;"></div>
          <div class="skeleton skeleton-card" style="height:100px;"></div>
        </div>
        <div style="margin-top:24px;">${skeletonCards(3)}</div>
      </div>
      <button class="fab" onclick="navigate('/new')">+</button>
    </div>
  `;
  showInstallBanner();
  document.getElementById('logout-btn').onclick = async () => {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    window.location.href = '/';
  };

  try {
    const [stats, meetings, dueSoon] = await Promise.all([
      api('/stats').catch(() => null),
      api('/meetings').catch(() => []),
      api('/todos/due-soon').catch(() => []),
    ]);

    const allMeetings = meetings || [];
    const totalMeetings = allMeetings.length;
    const openTodos = stats?.open_todos || 0;
    const dueSoonCount = stats?.due_soon || 0;
    const weekCount = stats?.meetings_this_week || 0;

    // Recent meetings (last 3)
    const recent = allMeetings.filter(m => m.status !== 'processing' && m.status !== 'failed').slice(0, 3);
    // Processing meetings — split into active vs stuck
    const processing = allMeetings.filter(m => m.status === 'processing');
    const activeProcessing = processing.filter(m => !isStuckProcessing(m));
    const stuckProcessing = processing.filter(m => isStuckProcessing(m));

    const content = document.getElementById('home-content');
    content.innerHTML = `
      <div class="fade-in">
        <p class="home-greeting">${getGreeting()}</p>

        <div class="home-tiles">
          <div class="home-tile" onclick="navigate('/meetings')">
            <div class="home-tile-count">${totalMeetings}</div>
            <div class="home-tile-label">Meetings</div>
            ${weekCount > 0 ? `<div class="home-tile-sub">${weekCount} this week</div>` : ''}
          </div>
          <div class="home-tile" onclick="navigate('/todos/open')">
            <div class="home-tile-count">${openTodos}</div>
            <div class="home-tile-label">To-Dos</div>
            ${dueSoonCount > 0 ? `<div class="home-tile-sub" style="color:var(--danger);">${dueSoonCount} due soon</div>` : ''}
          </div>
        </div>

        ${activeProcessing.length > 0 ? `
          <div class="home-section">
            <div class="home-section-header">Processing</div>
            <div class="meeting-list">
              ${activeProcessing.map(m => `
                <div class="meeting-card processing-card-status">
                  <h3 class="processing-label">Processing transcript...</h3>
                  <div class="meta"><span>${formatDate(m.meeting_date)}</span> <span class="separator"></span> <span>Started ${timeSince(m.created_at)}</span></div>
                  <div style="margin-top:10px;">
                    <button class="btn-small btn-cancel" onclick="event.stopPropagation(); cancelProcessingMeeting(${m.id})">Cancel</button>
                  </div>
                </div>`).join('')}
            </div>
          </div>` : ''}

        ${stuckProcessing.length > 0 ? `
          <div class="home-section">
            <div class="home-section-header">Needs Attention</div>
            <div class="meeting-list">
              ${stuckProcessing.map(m => `
                <div class="meeting-card stuck-card">
                  <h3 style="color:var(--text-secondary);">Processing seems stuck</h3>
                  <div class="meta"><span>${formatDate(m.meeting_date)}</span> <span class="separator"></span> <span>Started ${timeSince(m.created_at)}</span></div>
                  <div style="margin-top:10px;display:flex;gap:8px;">
                    <button class="btn-small btn-retry" onclick="event.stopPropagation(); retryStuckMeeting(${m.id})">Retry</button>
                    <button class="btn-small btn-delete-stuck" onclick="event.stopPropagation(); deleteStuckMeeting(${m.id})">Delete</button>
                    <button class="btn-small btn-refresh-check" onclick="event.stopPropagation(); render()">Check Again</button>
                  </div>
                </div>`).join('')}
            </div>
          </div>` : ''}

        ${(dueSoon || []).length > 0 ? `
          <div class="home-section">
            <div class="home-section-header">
              <span>Upcoming deadlines</span>
              <a href="#/todos/due-soon" class="home-section-link">View all</a>
            </div>
            <div class="todo-list">
              ${(dueSoon || []).slice(0, 5).map(t => `
                <div class="todo-item" onclick="navigate('/meeting/${t.meeting_id}')">
                  <div class="todo-content">
                    <div class="todo-desc">${esc(t.description)}</div>
                    <div class="todo-meta">
                      ${t.assignee ? `<span class="todo-meta-item">${esc(t.assignee)}</span>` : ''}
                      ${t.deadline ? `<span class="todo-meta-item">${formatDate(t.deadline)}</span>` : ''}
                      <span class="todo-meta-item" style="color:var(--text-tertiary);">${esc(t.meeting_title)}</span>
                    </div>
                  </div>
                </div>`).join('')}
            </div>
          </div>` : ''}

        ${recent.length > 0 ? `
          <div class="home-section">
            <div class="home-section-header">
              <span>Recent meetings</span>
              <a href="#/meetings" class="home-section-link">View all</a>
            </div>
            <div class="meeting-list">
              ${recent.map(m => {
                const attendees = (m.attendees || []).slice(0, 3).join(', ');
                const tags = (m.tags || []).map(t => `<span class="tag-badge">${esc(t)}</span>`).join('');
                return `
                  <div class="meeting-card" onclick="navigate('/meeting/${m.id}')">
                    <h3>${esc(m.title)}</h3>
                    <div class="meta">
                      <span>${formatDate(m.meeting_date)}</span>
                      ${attendees ? `<span class="separator"></span><span>${esc(attendees)}</span>` : ''}
                    </div>
                    ${tags ? `<div style="margin-top:6px;">${tags}</div>` : ''}
                  </div>`;
              }).join('')}
            </div>
          </div>` : ''}

        <div style="text-align:center;padding:16px 0;">
          <a href="#/todos/completed" style="font-size:13px;color:var(--text-tertiary);text-decoration:none;">Completed tasks</a>
        </div>
      </div>`;

    // Poll only for actively processing meetings (not stuck ones)
    if (activeProcessing.length > 0 && !window._pollingHome) {
      window._pollingHome = true;
      // Exponential backoff: 3s, 6s, 12s, ... up to 30s
      window._homePollInterval = Math.min((window._homePollInterval || 1500) * 2, 30000);
      setTimeout(() => { window._pollingHome = false; if (getRoute() === '/home' || getRoute() === '/') render(); }, window._homePollInterval);
    } else if (activeProcessing.length === 0) {
      window._homePollInterval = 0;
    }

    checkReminders();
  } catch (err) {
    document.getElementById('home-content').innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

async function checkReminders() {
  try {
    // Reset seen flag at start of each new day
    const today = new Date().toISOString().split('T')[0];
    const seenDate = sessionStorage.getItem('ekho-notif-date');
    if (seenDate !== today) {
      sessionStorage.removeItem('ekho-notif-seen');
      sessionStorage.setItem('ekho-notif-date', today);
    }

    // Don't show if already tapped this session
    if (sessionStorage.getItem('ekho-notif-seen')) return;

    const dueTodos = await api('/todos/due-today');
    const bell = document.getElementById('notify-bell');
    const badge = document.getElementById('notify-badge');
    if (bell && badge && dueTodos && dueTodos.length > 0) {
      bell.classList.remove('hidden');
      badge.textContent = dueTodos.length;
    }
  } catch { /* ignore */ }
}

// ==================== MEETINGS LIST ====================
async function renderMeetings() {
  app.innerHTML = `
    <div class="fade-in">
      <a class="back" href="#/home">< Home</a>
      <div class="page-title-bar"><h1>Meetings</h1></div>
      <div id="search-bar"></div>
      <div id="tag-filter"></div>
      <div id="meeting-list">${skeletonCards(4)}</div>
      <button class="fab" onclick="navigate('/new')">+</button>
    </div>
  `;

  try {
    const meetings = await api('/meetings');
    const listEl = document.getElementById('meeting-list');
    const searchEl = document.getElementById('search-bar');
    const tagFilterEl = document.getElementById('tag-filter');

    if (!meetings || meetings.length === 0) {
      searchEl.innerHTML = '';
      tagFilterEl.innerHTML = '';
      listEl.innerHTML = `
        <div class="empty fade-in">
          <h3>No meetings yet</h3>
          <p>Paste a transcript to create your first meeting.</p>
          <button onclick="navigate('/new')">+ New Meeting</button>
        </div>`;
      return;
    }

    const allTags = [...new Set(meetings.flatMap(m => m.tags || []))].sort();
    window._allMeetings = meetings;
    window._activeTag = null;

    searchEl.innerHTML = `<input type="search" id="search-input" placeholder="Search meetings..." class="search-input" style="margin-bottom:12px;">`;

    if (allTags.length > 0) {
      tagFilterEl.innerHTML = `
        <div class="tag-filter-bar">
          <button class="tag-chip active" data-tag="">All</button>
          ${allTags.map(t => `<button class="tag-chip" data-tag="${escAttr(t)}">${esc(t)}</button>`).join('')}
        </div>`;
      tagFilterEl.querySelectorAll('.tag-chip').forEach(btn => {
        btn.onclick = () => {
          tagFilterEl.querySelectorAll('.tag-chip').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          window._activeTag = btn.dataset.tag || null;
          filterAndRenderMeetings();
        };
      });
    }

    renderMeetingList(meetings);
    document.getElementById('search-input').addEventListener('input', () => filterAndRenderMeetings());
  } catch (err) {
    document.getElementById('meeting-list').innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

function filterAndRenderMeetings() {
  const q = (document.getElementById('search-input')?.value || '').toLowerCase().trim();
  const tag = window._activeTag;
  let filtered = window._allMeetings || [];
  if (q) {
    filtered = filtered.filter(m =>
      (m.title || '').toLowerCase().includes(q) ||
      (m.attendees || []).some(a => a.toLowerCase().includes(q)) ||
      (m.meeting_date || '').includes(q)
    );
  }
  if (tag) {
    filtered = filtered.filter(m => (m.tags || []).includes(tag));
  }
  renderMeetingList(filtered);
}

function renderMeetingList(meetings) {
  const listEl = document.getElementById('meeting-list');
  if (meetings.length === 0) {
    listEl.innerHTML = `
      <div class="empty fade-in" style="padding:40px 24px;">
        <h3>No matches</h3>
        <p>No meetings match your current search or filter.</p>
      </div>`;
    return;
  }

  const hasActiveProcessing = meetings.some(m => m.status === 'processing' && !isStuckProcessing(m));
  if (hasActiveProcessing && !window._pollingMeetings) {
    window._pollingMeetings = true;
    window._meetingsPollInterval = Math.min((window._meetingsPollInterval || 1500) * 2, 30000);
    setTimeout(() => { window._pollingMeetings = false; if (getRoute() === '/meetings') render(); }, window._meetingsPollInterval);
  } else if (!hasActiveProcessing) {
    window._meetingsPollInterval = 0;
  }

  listEl.innerHTML = `<div class="meeting-list fade-in">${meetings.map(m => {
    const isProcessing = m.status === 'processing';
    const isStuck = isProcessing && isStuckProcessing(m);
    const isFailed = m.status === 'failed';
    const attendees = (m.attendees || []).slice(0, 3).join(', ');
    const extra = (m.attendees || []).length > 3 ? ` +${(m.attendees || []).length - 3}` : '';
    const tags = (m.tags || []).map(t => `<span class="tag-badge">${esc(t)}</span>`).join('');
    const templateLabel = m.template && m.template !== 'general' ? (TEMPLATE_NAMES[m.template] || m.template) : '';
    return `
      <div class="meeting-card ${isProcessing && !isStuck ? 'processing-card-status' : ''} ${isStuck ? 'stuck-card' : ''} ${isFailed ? 'failed-card-status' : ''}" onclick="${isProcessing ? '' : `navigate('/meeting/${m.id}')`}" ${isProcessing ? 'style="cursor:default;"' : ''}>
        <h3>${m.pinned ? '<span style="color:var(--accent);font-size:11px;font-weight:500;margin-right:6px;">PINNED</span>' : ''}${isStuck ? 'Processing seems stuck' : isProcessing ? 'Processing transcript...' : esc(m.title)}</h3>
        ${isFailed ? `<div class="meta"><span style="color:var(--danger);">Processing failed</span></div>` : `
        <div class="meta">
          <span>${formatDate(m.meeting_date)}${m.meeting_time ? ' ' + esc(m.meeting_time) : ''}</span>
          ${isProcessing && m.created_at ? `<span class="separator"></span><span>Started ${timeSince(m.created_at)}</span>` : ''}
          ${attendees ? `<span class="separator"></span><span>${esc(attendees)}${extra}</span>` : ''}
          ${templateLabel ? `<span class="separator"></span><span>${esc(templateLabel)}</span>` : ''}
        </div>`}
        ${isStuck ? `<div style="margin-top:10px;display:flex;gap:8px;">
          <button class="btn-small btn-retry" onclick="event.stopPropagation(); retryStuckMeeting(${m.id})">Retry</button>
          <button class="btn-small btn-delete-stuck" onclick="event.stopPropagation(); deleteStuckMeeting(${m.id})">Delete</button>
        </div>` : isProcessing ? `<div style="margin-top:10px;">
          <button class="btn-small btn-cancel" onclick="event.stopPropagation(); cancelProcessingMeeting(${m.id})">Cancel</button>
        </div>` : ''}
        ${tags ? `<div style="margin-top:8px;">${tags}</div>` : ''}
      </div>`;
  }).join('')}</div>`;
}

// ==================== TODO LIST VIEW (TABBED) ====================
async function renderTodoList(type) {
  const tabs = [
    { key: 'open', label: 'Open' },
    { key: 'due-soon', label: 'Due Soon' },
    { key: 'due-today', label: 'Due Today' },
    { key: 'completed', label: 'Completed' },
  ];

  app.innerHTML = `
    <div class="fade-in">
      <a class="back" href="#/home">< Home</a>
      <div class="page-title-bar"><h1>To-Dos</h1></div>
      <div class="tab-bar">
        ${tabs.map(t => `<button class="tab-btn ${t.key === type ? 'active' : ''}" onclick="navigate('/todos/${t.key}')">${t.label}</button>`).join('')}
      </div>
      <div id="bulk-bar-container"></div>
      <div id="todo-list-content"><div class="loading"><div class="spinner"></div><p>Loading...</p></div></div>
    </div>`;

  try {
    const endpoints = { open: '/todos/open', 'due-soon': '/todos/due-soon', 'due-today': '/todos/due-today', completed: '/todos/completed' };
    const todos = await api(endpoints[type]);
    const container = document.getElementById('todo-list-content');

    const emptyMessages = {
      open: { title: 'All caught up', desc: 'No pending action items.' },
      'due-soon': { title: 'Nothing due soon', desc: 'No deadlines in the next 24 hours.' },
      'due-today': { title: 'Nothing due today', desc: 'No reminders set for today.' },
      completed: { title: 'No completed items yet', desc: 'Completed to-dos appear here.' },
    };

    if (!todos || todos.length === 0) {
      const msg = emptyMessages[type];
      container.innerHTML = `<div class="empty fade-in"><h3>${msg.title}</h3><p>${msg.desc}</p></div>`;
      return;
    }

    // Group by meeting
    const grouped = {};
    todos.forEach(t => {
      if (!grouped[t.meeting_id]) grouped[t.meeting_id] = { title: t.meeting_title, todos: [] };
      grouped[t.meeting_id].todos.push(t);
    });

    container.innerHTML = `<div class="fade-in">${Object.entries(grouped).map(([meetingId, group]) => `
      <div class="section">
        <div class="section-header purple" style="cursor:pointer;" onclick="navigate('/meeting/${meetingId}')">
          <h2>${esc(group.title)}</h2>
        </div>
        <div class="todo-list">
          ${group.todos.map(t => todoItemHtml(t)).join('')}
        </div>
      </div>
    `).join('')}</div>`;

    // Bulk bar for open todos
    if (type === 'open' && todos.length > 1) {
      document.getElementById('bulk-bar-container').innerHTML = `
        <div class="bulk-bar">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
            <input type="checkbox" id="select-all-todos"> Select all
          </label>
          <span style="flex:1;"></span>
          <button class="small" id="bulk-done-btn" disabled>Mark done</button>
          <button class="small secondary" id="bulk-remind-btn" disabled>Set reminder</button>
        </div>`;

      document.getElementById('select-all-todos').onchange = (e) => {
        // Toggle all reminder bells as selection indicators
        document.querySelectorAll('.todo-item input[type="checkbox"]').forEach(cb => {
          if (!cb.classList.contains('select-all-cb')) cb.dataset.bulkSelected = e.target.checked ? '1' : '0';
        });
        // Visual selection via a class
        document.querySelectorAll('.todo-item').forEach(el => {
          el.classList.toggle('bulk-selected', e.target.checked);
        });
        updateBulkButtons();
      };
      document.getElementById('bulk-done-btn').onclick = bulkMarkDone;
      document.getElementById('bulk-remind-btn').onclick = bulkSetReminder;
    }
  } catch (err) {
    document.getElementById('todo-list-content').innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

window.updateBulkButtons = function() {
  const selected = document.querySelectorAll('.todo-item.bulk-selected');
  const doneBtn = document.getElementById('bulk-done-btn');
  const remindBtn = document.getElementById('bulk-remind-btn');
  if (doneBtn) doneBtn.disabled = selected.length === 0;
  if (remindBtn) remindBtn.disabled = selected.length === 0;
};

async function bulkMarkDone() {
  const selected = [...document.querySelectorAll('.todo-item.bulk-selected')].map(el => {
    const cb = el.querySelector('input[type="checkbox"]');
    return cb ? cb.getAttribute('onchange')?.match(/toggleTodo\((\d+)/)?.[1] : null;
  }).filter(Boolean);

  if (selected.length === 0) return;
  for (const id of selected) {
    await api(`/todos/${id}`, { method: 'PUT', body: JSON.stringify({ is_done: 1 }) });
  }
  render();
}

async function bulkSetReminder() {
  const selected = [...document.querySelectorAll('.todo-item.bulk-selected')].map(el => {
    const cb = el.querySelector('input[type="checkbox"]');
    return cb ? cb.getAttribute('onchange')?.match(/toggleTodo\((\d+)/)?.[1] : null;
  }).filter(Boolean);

  if (selected.length === 0) return;

  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.innerHTML = `
    <div class="modal-card">
      <h3>Set reminder for ${selected.length} task${selected.length > 1 ? 's' : ''}</h3>
      <div class="edit-group" style="margin-bottom:16px;">
        <label>Remind on</label>
        <input type="date" id="bulk-remind-date" value="${new Date().toISOString().split('T')[0]}">
      </div>
      <div class="btn-group" style="flex-direction:column;">
        <button id="bulk-remind-confirm">Set reminder</button>
        <button class="secondary" onclick="document.querySelector('.modal-overlay')?.remove()">Cancel</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };

  document.getElementById('bulk-remind-confirm').onclick = async () => {
    const date = document.getElementById('bulk-remind-date').value;
    if (!date) return;
    for (const id of selected) {
      await api(`/todos/${id}`, { method: 'PUT', body: JSON.stringify({ remind_on: date }) });
    }
    modal.remove();
    render();
  };
}

// ==================== NEW MEETING ====================
function renderNew() {
  const today = new Date().toISOString().split('T')[0];
  app.innerHTML = `
    <div class="fade-in">
      <a class="back" href="#/home">< Home</a>
      <div class="page-title-bar"><h1>New Meeting</h1></div>
      <form id="new-form">
        <div style="display:flex;gap:12px;">
          <div class="edit-group" style="flex:1;">
            <label>Date</label>
            <input type="date" id="meeting-date" value="${today}" required>
          </div>
          <div class="edit-group" style="flex:1;">
            <label>Time</label>
            <input type="time" id="meeting-time">
          </div>
        </div>
        <div class="edit-group">
          <label>Transcript</label>
          <textarea id="transcript" placeholder="Paste your transcript here..." required></textarea>
        </div>
        <button type="submit" id="process-btn" style="width:100%;">Process</button>
        <p id="new-error" class="error hidden" style="margin-top:12px;"></p>
      </form>

      <div style="margin-top:32px;padding-top:24px;border-top:1px solid var(--border);">
        <h2 style="font-size:16px;font-weight:600;margin-bottom:4px;">Quick tasks from chat</h2>
        <p style="font-size:13px;color:var(--text-tertiary);margin-bottom:12px;">Paste a chat or message thread. AI will extract tasks and assignees.</p>
        <form id="quick-todo-form" style="display:flex;flex-direction:column;gap:10px;">
          <textarea id="quick-chat" placeholder="Paste chat messages here..." style="min-height:120px;" required></textarea>
          <button type="submit" class="secondary" style="width:100%;">Extract tasks</button>
          <p id="quick-error" class="error hidden"></p>
        </form>
      </div>
    </div>`;

  document.getElementById('new-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = document.getElementById('process-btn');
    const errEl = document.getElementById('new-error');
    const transcript = document.getElementById('transcript').value.trim();
    const meetingDate = document.getElementById('meeting-date').value;
    const meetingTime = document.getElementById('meeting-time').value || undefined;
    if (!transcript) return;

    btn.disabled = true;
    btn.textContent = 'Submitting...';
    errEl.classList.add('hidden');

    try {
      await api('/meetings', {
        method: 'POST',
        body: JSON.stringify({ transcript, meeting_date: meetingDate, meeting_time: meetingTime }),
      });
      navigate('/home');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
      btn.disabled = false;
      btn.textContent = 'Process';
    }
  };

  document.getElementById('quick-todo-form').onsubmit = async (e) => {
    e.preventDefault();
    const chat = document.getElementById('quick-chat').value.trim();
    if (!chat) return;
    const btn = e.target.querySelector('button');
    const errEl = document.getElementById('quick-error');
    btn.disabled = true;
    btn.textContent = 'Extracting...';
    errEl.classList.add('hidden');

    try {
      // Use the meeting transcript processor with todo_extraction template
      await api('/meetings', {
        method: 'POST',
        body: JSON.stringify({ transcript: chat, meeting_date: today }),
      });
      document.getElementById('quick-chat').value = '';
      btn.textContent = 'Done! Tasks extracted.';
      setTimeout(() => { btn.textContent = 'Extract tasks'; btn.disabled = false; }, 1500);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
      btn.disabled = false;
      btn.textContent = 'Extract tasks';
    }
  };
}

// ==================== MEETING DETAIL ====================
async function renderMeeting(id) {
  app.innerHTML = `
    <div class="fade-in">
      <div style="margin-bottom:16px;">
        <div class="skeleton skeleton-line" style="width:80px;height:14px;margin-bottom:12px;"></div>
        <div class="skeleton skeleton-line" style="width:70%;height:20px;margin-bottom:8px;"></div>
        <div class="skeleton skeleton-line" style="width:50%;height:12px;margin-bottom:20px;"></div>
      </div>
      ${skeletonCards(2)}
      <div style="margin-top:12px;">${skeletonLines()}</div>
    </div>`;

  try {
    const m = await api(`/meetings/${id}`);
    if (!m) return;

    const active = (m.todos || []).filter(t => !t.is_done);
    const completed = (m.todos || []).filter(t => t.is_done);
    const tags = (m.tags || []).map(t => `<span class="tag-badge">${esc(t)}</span>`).join('');
    const templateLabel = m.template ? (TEMPLATE_NAMES[m.template] || m.template) : '';

    app.innerHTML = `
      <div class="fade-in">
        <a class="back" href="#/meetings">< Meetings</a>
        <div class="page-title-bar">
          <h1>${esc(m.title)}</h1>
          <div class="page-date">
            ${formatDate(m.meeting_date)}${m.meeting_time ? ' at ' + esc(m.meeting_time) : ''}
            ${templateLabel && templateLabel !== 'General' ? ' / ' + esc(templateLabel) : ''}
            ${m.pinned ? ' / Pinned' : ''}
          </div>
          ${tags ? `<div style="margin-top:8px;">${tags}</div>` : ''}
          <div class="page-actions">
            <button class="ghost" onclick="navigate('/edit/${id}')">Edit</button>
            <button class="ghost" id="copy-btn">Copy</button>
            <button class="ghost" id="reprocess-btn">Reprocess</button>
            <button class="ghost" id="export-btn">Export</button>
            <button class="ghost" id="share-btn">Share</button>
            <button class="ghost" id="pin-btn">${m.pinned ? 'Unpin' : 'Pin'}</button>
            <button class="danger-ghost" id="delete-btn">Delete</button>
          </div>

          <!-- Search within meeting -->
          <div style="margin-top:12px;">
            <input type="search" id="meeting-search" class="search-input" placeholder="Search in this meeting...">
          </div>
        </div>

        ${(m.attendees || []).length > 0 ? `
          <div class="section">
            <div class="section-header blue"><h2>Attendees</h2></div>
            <div class="attendee-list">
              ${(m.attendees || []).map(a => `<div class="attendee-chip"><div class="attendee-avatar">${esc(a.charAt(0).toUpperCase())}</div>${esc(a)}</div>`).join('')}
            </div>
          </div>` : ''}

        ${m.context ? `
          <div class="section">
            <div class="section-header purple"><h2>Context</h2></div>
            <div class="section-content"><p>${esc(m.context)}</p></div>
          </div>` : ''}

        ${m.summary ? `
          <div class="section">
            <div class="section-header purple"><h2>Summary</h2></div>
            <div class="section-content"><p>${esc(m.summary)}</p></div>
          </div>` : ''}

        ${(m.key_points || []).length > 0 ? `
          <div class="section">
            <div class="section-header orange"><h2>Key Points</h2></div>
            <div class="section-content"><ul>${(m.key_points || []).map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>
          </div>` : ''}

        ${(m.decisions || []).length > 0 ? `
          <div class="section">
            <div class="section-header green"><h2>Decisions</h2></div>
            <div class="section-content"><ul>${(m.decisions || []).map(d => {
              if (typeof d === 'object' && d.decision) {
                return `<li><strong>${esc(d.decision)}</strong>${d.details ? ' -- ' + esc(d.details) : ''}</li>`;
              }
              return `<li>${esc(typeof d === 'string' ? d : JSON.stringify(d))}</li>`;
            }).join('')}</ul></div>
          </div>` : ''}

        ${(m.risks || []).length > 0 ? `
          <div class="section">
            <div class="section-header red"><h2>Risks and Concerns</h2></div>
            <div class="section-content"><ul>${(m.risks || []).map(r => {
              if (typeof r === 'object' && r.risk) {
                return `<li><strong>${esc(r.risk)}</strong>${r.mitigation ? ' -- ' + esc(r.mitigation) : ''}</li>`;
              }
              return `<li>${esc(typeof r === 'string' ? r : JSON.stringify(r))}</li>`;
            }).join('')}</ul></div>
          </div>` : ''}

        ${(m.open_questions || []).length > 0 ? `
          <div class="section">
            <div class="section-header teal"><h2>Open Questions</h2></div>
            <div class="section-content"><ul>${(m.open_questions || []).map(q => `<li>${esc(q)}</li>`).join('')}</ul></div>
          </div>` : ''}

        <div class="section">
          <div class="section-header red"><h2>Action Items (${active.length} remaining)</h2></div>
          ${active.length > 0 ? `<div class="todo-list">${active.map(t => todoItemHtml(t)).join('')}</div>`
            : `<div style="text-align:center;padding:24px 16px;">
                <p style="color:var(--text-tertiary);font-size:13px;">All done. No remaining action items.</p>
              </div>`}
        </div>

        ${completed.length > 0 ? `
          <div class="section">
            <div class="section-header green"><h2>Done (${completed.length})</h2></div>
            <p style="font-size:12px;color:var(--text-tertiary);margin-bottom:8px;">Archived at end of day</p>
            <button class="toggle-btn" id="toggle-completed">Show</button>
            <div class="todo-list hidden" id="completed-list">${completed.map(t => todoItemHtml(t)).join('')}</div>
          </div>` : ''}

        ${(m.archived_todos || []).length > 0 ? `
          <div class="section">
            <div class="section-header blue"><h2>Archived (${m.archived_todos.length})</h2></div>
            <button class="toggle-btn" id="toggle-archived">Show</button>
            <div class="todo-list hidden" id="archived-list">${(m.archived_todos || []).map(t => `
              <div class="todo-item done">
                <div class="todo-content">
                  <div class="todo-desc">${esc(t.description)}</div>
                  <div class="todo-meta">
                    ${t.assignee ? `<span class="todo-meta-item">${esc(t.assignee)}</span>` : ''}
                    ${t.deadline ? `<span class="todo-meta-item">${formatDate(t.deadline)}</span>` : ''}
                  </div>
                </div>
              </div>`).join('')}</div>
          </div>` : ''}

        ${m.raw_transcript ? `
          <div class="section">
            <div class="section-header teal"><h2>Transcript</h2></div>
            <button class="toggle-btn" id="toggle-transcript">Show</button>
            <div class="section-content hidden" id="transcript-content" style="white-space:pre-wrap;font-size:13px;line-height:1.7;color:var(--text-secondary);max-height:400px;overflow-y:auto;">${esc(m.raw_transcript)}</div>
          </div>` : ''}

      </div>`;

    // Event handlers
    document.getElementById('delete-btn').onclick = async () => {
      if (!confirm('Delete this meeting and all its action items?')) return;
      await api(`/meetings/${id}`, { method: 'DELETE' });
      navigate('/meetings');
    };

    document.getElementById('toggle-completed')?.addEventListener('click', function() {
      const list = document.getElementById('completed-list');
      list.classList.toggle('hidden');
      this.textContent = list.classList.contains('hidden') ? 'Show' : 'Hide';
    });

    document.getElementById('toggle-archived')?.addEventListener('click', function() {
      const list = document.getElementById('archived-list');
      list.classList.toggle('hidden');
      this.textContent = list.classList.contains('hidden') ? 'Show' : 'Hide';
    });

    document.getElementById('pin-btn').onclick = async () => {
      await api(`/meetings/${id}/pin`, { method: 'POST' });
      render();
    };

    document.getElementById('toggle-transcript')?.addEventListener('click', function() {
      const el = document.getElementById('transcript-content');
      el.classList.toggle('hidden');
      this.textContent = el.classList.contains('hidden') ? 'Show' : 'Hide';
    });

    document.getElementById('export-btn').onclick = () => showExportModal(m);
    document.getElementById('share-btn').onclick = () => showShareModal(id, m);

    // Copy all content to clipboard
    document.getElementById('copy-btn').onclick = () => {
      const text = buildExportText(m);
      navigator.clipboard.writeText(text).then(() => {
        const btn = document.getElementById('copy-btn');
        btn.textContent = 'Copied';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
      });
    };

    // Reprocess transcript with AI
    document.getElementById('reprocess-btn').onclick = async () => {
      if (!confirm('Re-run AI on this transcript? This will overwrite the current summary, key points, decisions, etc.')) return;
      const btn = document.getElementById('reprocess-btn');
      btn.disabled = true;
      btn.textContent = 'Reprocessing...';
      try {
        // Delete current meeting and re-create from transcript
        const transcript = m.raw_transcript;
        const meetingDate = m.meeting_date;
        if (!transcript) { alert('No transcript available to reprocess.'); return; }
        await api(`/meetings/${id}`, { method: 'DELETE' });
        await api('/meetings', {
          method: 'POST',
          body: JSON.stringify({ transcript, meeting_date: meetingDate }),
        });
        navigate('/home');
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Reprocess';
        alert(err.message);
      }
    };

    // Search within meeting
    document.getElementById('meeting-search').addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase().trim();
      const sections = document.querySelectorAll('.section');
      if (!q) {
        sections.forEach(s => {
          s.style.display = '';
          s.querySelectorAll('.search-highlight').forEach(h => {
            h.outerHTML = h.textContent;
          });
        });
        return;
      }
      sections.forEach(s => {
        const text = s.textContent.toLowerCase();
        s.style.display = text.includes(q) ? '' : 'none';
      });
    });

  } catch (err) {
    app.innerHTML = `<a class="back" href="#/meetings">< Back</a><p class="error" style="margin-top:20px;">${esc(err.message)}</p>`;
  }
}

// ==================== EDIT ====================
async function renderEdit(id) {
  app.innerHTML = `
    <div class="fade-in">
      <div class="skeleton skeleton-line" style="width:80px;height:14px;margin-bottom:12px;"></div>
      <div class="skeleton skeleton-line" style="width:50%;height:20px;margin-bottom:20px;"></div>
      ${skeletonLines()}
    </div>`;

  try {
    const m = await api(`/meetings/${id}`);
    if (!m) return;

    app.innerHTML = `
      <div class="fade-in">
        <a class="back" href="#/meeting/${id}">< Back to meeting</a>
        <div class="page-title-bar"><h1>Edit Meeting</h1></div>
        <form id="edit-form">
          <div class="edit-group"><label>Title</label><input type="text" id="edit-title" value="${escAttr(m.title)}"></div>
          <div class="edit-group"><label>Attendees (comma-separated)</label><input type="text" id="edit-attendees" value="${escAttr((m.attendees || []).join(', '))}"></div>
          <div class="edit-group"><label>Tags (comma-separated)</label><input type="text" id="edit-tags" value="${escAttr((m.tags || []).join(', '))}"></div>
          <div class="edit-group"><label>Summary</label><textarea id="edit-summary" style="min-height:80px;">${esc(m.summary || '')}</textarea></div>
          <div class="edit-group"><label>Key Points (one per line)</label><textarea id="edit-keypoints" style="min-height:80px;">${esc((m.key_points || []).join('\n'))}</textarea></div>
          <div class="edit-group"><label>Decisions (one per line)</label><textarea id="edit-decisions" style="min-height:60px;">${esc((m.decisions || []).map(d => typeof d === 'object' && d.decision ? d.decision + (d.details ? ' — ' + d.details : '') : d).join('\n'))}</textarea></div>
          <div class="edit-group">
            <label>Action Items</label>
            <div id="todos-container">${(m.todos || []).map(t => todoEditRow(t)).join('')}</div>
            <button type="button" class="ghost" style="margin-top:8px;" onclick="addTodoRow()">+ Add Action Item</button>
          </div>
          <div class="btn-group">
            <button type="submit">Save Changes</button>
            <button type="button" class="secondary" onclick="navigate('/meeting/${id}')">Cancel</button>
          </div>
          <p id="edit-error" class="error hidden" style="margin-top:12px;"></p>
        </form>
      </div>`;

    document.getElementById('edit-form').onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('edit-error');
      const btn = e.target.querySelector('button[type="submit"]');
      errEl.classList.add('hidden');
      btn.disabled = true; btn.textContent = 'Saving...';

      try {
        const attendees = document.getElementById('edit-attendees').value.split(',').map(a => a.trim()).filter(Boolean);
        const tags = document.getElementById('edit-tags').value.split(',').map(t => t.trim()).filter(Boolean);
        const keyPoints = document.getElementById('edit-keypoints').value.split('\n').filter(Boolean);
        const decisions = document.getElementById('edit-decisions').value.split('\n').filter(Boolean);

        await api(`/meetings/${id}`, {
          method: 'PUT',
          body: JSON.stringify({
            title: document.getElementById('edit-title').value,
            attendees, tags,
            summary: document.getElementById('edit-summary').value,
            key_points: keyPoints, decisions,
          }),
        });

        for (const el of document.querySelectorAll('.edit-todo')) {
          const todoId = el.dataset.todoId;
          const isNew = el.dataset.isNew === 'true';
          const desc = el.querySelector('.todo-desc-input').value.trim();
          if (!desc) { if (todoId && !isNew) await api(`/todos/${todoId}`, { method: 'DELETE' }); continue; }
          const data = { description: desc, assignee: el.querySelector('.todo-assignee').value.trim() || null, deadline: el.querySelector('.todo-deadline').value || null };
          if (isNew) await api('/todos', { method: 'POST', body: JSON.stringify({ meeting_id: id, ...data }) });
          else if (todoId) await api(`/todos/${todoId}`, { method: 'PUT', body: JSON.stringify(data) });
        }
        navigate(`/meeting/${id}`);
      } catch (err) {
        errEl.textContent = err.message; errEl.classList.remove('hidden');
        btn.disabled = false; btn.textContent = 'Save Changes';
      }
    };
  } catch (err) {
    app.innerHTML = `<a class="back" href="#/meetings">< Back</a><p class="error" style="margin-top:20px;">${esc(err.message)}</p>`;
  }
}

// ==================== SHARED VIEW ====================
async function renderShared(token) {
  app.innerHTML = `
    <div class="fade-in" style="text-align:center;padding-top:40px;">
      <div class="spinner" style="margin:0 auto 16px;"></div>
      <p style="color:var(--text-secondary);font-size:13px;">Loading shared meeting...</p>
    </div>`;

  try {
    const res = await fetch(`/api/shared/${token}`);
    if (!res.ok) {
      app.innerHTML = `
        <div class="empty fade-in">
          <h3>Link expired or not found</h3>
          <p>This shared link is no longer valid. Ask the meeting owner for a new link.</p>
        </div>`;
      return;
    }
    const m = await res.json();

    app.innerHTML = `
      <div class="fade-in">
        <div class="page-title-bar" style="text-align:center;">
          <div style="margin-bottom:12px;">
            <span class="shared-branding"><span class="shared-logo">Ekho</span> -- Shared Meeting</span>
          </div>
          <h1>${esc(m.title)}</h1>
          <div class="page-date">${formatDate(m.meeting_date)}</div>
        </div>
        ${(m.attendees || []).length > 0 ? `
          <div class="section">
            <div class="section-header blue"><h2>Attendees</h2></div>
            <div class="attendee-list">${(m.attendees || []).map(a => `<div class="attendee-chip"><div class="attendee-avatar">${esc(a.charAt(0).toUpperCase())}</div>${esc(a)}</div>`).join('')}</div>
          </div>` : ''}
        ${m.summary ? `
          <div class="section">
            <div class="section-header purple"><h2>Summary</h2></div>
            <div class="section-content"><p>${esc(m.summary)}</p></div>
          </div>` : ''}
        ${(m.key_points || []).length > 0 ? `
          <div class="section">
            <div class="section-header orange"><h2>Key Points</h2></div>
            <div class="section-content"><ul>${(m.key_points || []).map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>
          </div>` : ''}
        ${(m.decisions || []).length > 0 ? `
          <div class="section">
            <div class="section-header green"><h2>Decisions</h2></div>
            <div class="section-content"><ul>${(m.decisions || []).map(d => `<li>${esc(d)}</li>`).join('')}</ul></div>
          </div>` : ''}
        ${(m.todos || []).length > 0 ? `
          <div class="section">
            <div class="section-header red"><h2>Action Items</h2></div>
            <div class="todo-list">${(m.todos || []).map(t => `
              <div class="todo-item ${t.is_done ? 'done' : ''}">
                <div class="todo-content">
                  <div class="todo-desc">${esc(t.description)}</div>
                  <div class="todo-meta">
                    ${t.assignee ? `<span class="todo-meta-item">${esc(t.assignee)}</span>` : ''}
                    ${t.deadline ? `<span class="todo-meta-item">${formatDate(t.deadline)}</span>` : ''}
                  </div>
                </div>
              </div>`).join('')}</div>
          </div>` : ''}
      </div>`;
  } catch {
    app.innerHTML = `
      <div class="empty fade-in">
        <h3>Something went wrong</h3>
        <p>Could not load this shared meeting. Please try again later.</p>
      </div>`;
  }
}

// ==================== EXPORT MODAL ====================
function showExportModal(m) {
  const text = buildExportText(m);
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.innerHTML = `
    <div class="modal-card">
      <h3>Export Meeting</h3>
      <div class="btn-group" style="flex-direction:column;gap:8px;">
        <button onclick="downloadFile('${escAttr(m.title)}.txt', \`${btoa(unescape(encodeURIComponent(text)))}\`, 'text/plain')">Download as Text</button>
        <button class="secondary" onclick="downloadFile('${escAttr(m.title)}.md', \`${btoa(unescape(encodeURIComponent(text)))}\`, 'text/markdown')">Download as Markdown</button>
        <button class="secondary" onclick="copyToClipboard(atob(\`${btoa(unescape(encodeURIComponent(text)))}\`))">Copy to Clipboard</button>
        <button class="ghost" onclick="this.closest('.modal-overlay').remove()">Cancel</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
}

function buildExportText(m) {
  let text = `# ${m.title}\nDate: ${formatDate(m.meeting_date)}${m.meeting_time ? ' at ' + m.meeting_time : ''}\n`;
  if ((m.attendees || []).length) text += `Attendees: ${m.attendees.join(', ')}\n`;
  if ((m.tags || []).length) text += `Tags: ${m.tags.join(', ')}\n`;
  if (m.context) text += `\n## Context\n${m.context}\n`;
  text += `\n## Summary\n${m.summary || 'N/A'}\n`;
  if ((m.key_points || []).length) text += `\n## Key Points\n${m.key_points.map(p => `- ${p}`).join('\n')}\n`;
  if ((m.decisions || []).length) {
    text += `\n## Decisions\n`;
    m.decisions.forEach(d => {
      if (typeof d === 'object' && d.decision) {
        text += `- ${d.decision}${d.details ? ' — ' + d.details : ''}\n`;
      } else {
        text += `- ${d}\n`;
      }
    });
  }
  if ((m.risks || []).length) {
    text += `\n## Risks & Concerns\n`;
    m.risks.forEach(r => {
      if (typeof r === 'object' && r.risk) {
        text += `- ${r.risk}${r.mitigation ? ' — Mitigation: ' + r.mitigation : ''}\n`;
      } else {
        text += `- ${r}\n`;
      }
    });
  }
  if ((m.open_questions || []).length) text += `\n## Open Questions\n${m.open_questions.map(q => `- ${q}`).join('\n')}\n`;
  if ((m.todos || []).length) {
    text += `\n## Action Items\n`;
    m.todos.forEach(t => {
      text += `- [${t.is_done ? 'x' : ' '}] ${t.description}`;
      if (t.assignee) text += ` (@${t.assignee})`;
      if (t.priority && t.priority !== 'medium') text += ` [${t.priority}]`;
      if (t.deadline) text += ` -- due ${formatDate(t.deadline)}`;
      text += '\n';
    });
  }
  return text;
}

// ==================== SHARE MODAL ====================
async function showShareModal(id, m) {
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';

  if (m.share_token && m.share_expires && new Date(m.share_expires) > new Date()) {
    const url = `${window.location.origin}/app.html#/shared/${m.share_token}`;
    modal.innerHTML = `
      <div class="modal-card">
        <h3>Share Meeting</h3>
        <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;text-align:center;">Link expires ${formatDate(m.share_expires.split('T')[0])}</p>
        <input type="text" value="${url}" readonly id="share-url" style="font-size:12px;margin-bottom:12px;">
        <div class="btn-group" style="flex-direction:column;gap:8px;">
          <button onclick="navigator.clipboard.writeText('${url}');this.textContent='Copied'">Copy Link</button>
          <button class="danger-ghost" id="revoke-share">Revoke Link</button>
          <button class="ghost" onclick="this.closest('.modal-overlay').remove()">Close</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    document.getElementById('revoke-share').onclick = async () => {
      await api(`/meetings/${id}/share`, { method: 'DELETE' });
      modal.remove();
      render();
    };
  } else {
    modal.innerHTML = `
      <div class="modal-card">
        <h3>Share Meeting</h3>
        <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;text-align:center;line-height:1.5;">Generate a link anyone can view for 7 days. No login required.</p>
        <div class="btn-group" style="flex-direction:column;gap:8px;">
          <button id="gen-share">Generate Share Link</button>
          <button class="ghost" onclick="this.closest('.modal-overlay').remove()">Cancel</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    document.getElementById('gen-share').onclick = async () => {
      const res = await api(`/meetings/${id}/share`, { method: 'POST' });
      modal.remove();
      render();
    };
  }
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
}

// ==================== HELPERS ====================
function todoItemHtml(t) {
  const priorityLabels = { high: 'High', medium: 'Medium', low: 'Low' };
  const priorityClasses = { high: 'priority-high', medium: 'priority-medium', low: 'priority-low' };
  const priorityLabel = priorityLabels[t.priority] || '';
  const priorityClass = priorityClasses[t.priority] || '';
  const hasReminder = !!t.remind_on;
  const bellClass = hasReminder ? 'remind-bell active' : 'remind-bell';
  const bellTitle = hasReminder ? 'Reminder: ' + formatDate(t.remind_on) : 'Set reminder';
  return `
    <div class="todo-item ${t.is_done ? 'done' : ''}">
      <input type="checkbox" ${t.is_done ? 'checked' : ''} onchange="toggleTodo(${t.id}, this.checked)">
      <div class="todo-content" ${t.meeting_id ? `onclick="navigate('/meeting/${t.meeting_id}')" style="cursor:pointer;"` : ''}>
        <div class="todo-desc">${esc(t.description)}</div>
        <div class="todo-meta">
          ${t.priority && t.priority !== 'medium' ? `<span class="todo-meta-item ${priorityClass}">${priorityLabel}</span>` : ''}
          ${t.assignee ? `<span class="todo-meta-item">${esc(t.assignee)}</span>` : ''}
          ${t.deadline ? `<span class="todo-meta-item">${formatDate(t.deadline)}</span>` : ''}
          ${hasReminder ? `<span class="todo-meta-item" style="color:var(--accent);font-weight:500;">Reminder: ${formatDate(t.remind_on)}</span>` : ''}
          ${t.meeting_title ? `<span class="todo-meta-item" style="color:var(--text-tertiary);">${esc(t.meeting_title)}</span>` : ''}
        </div>
      </div>
      ${!t.is_done ? `<button class="${bellClass}" title="${bellTitle}" onclick="openReminderPicker(event, ${t.id}, '${t.remind_on || ''}', '${t.deadline || ''}')">R</button>` : ''}
    </div>`;
}

function todoEditRow(todo) {
  return `
    <div class="edit-todo" data-todo-id="${todo.id || ''}" data-is-new="${todo.id ? 'false' : 'true'}">
      <div class="edit-row"><input class="todo-desc-input" type="text" placeholder="What needs to be done?" value="${escAttr(todo.description || '')}"></div>
      <div class="edit-row">
        <input class="todo-assignee" type="text" placeholder="Assignee" value="${escAttr(todo.assignee || '')}" style="flex:1;">
        <input class="todo-deadline" type="date" value="${todo.deadline || ''}" style="flex:1;">
        <button type="button" class="icon-btn danger-ghost" onclick="this.closest('.edit-todo').remove()">x</button>
      </div>
    </div>`;
}

// --- Globals ---
window.navigate = navigate;
window.toggleTodo = async (id, done) => {
  await api(`/todos/${id}`, { method: 'PUT', body: JSON.stringify({ is_done: done ? 1 : 0 }) });
  render();
};
window.addTodoRow = () => {
  document.getElementById('todos-container').insertAdjacentHTML('beforeend', todoEditRow({ description: '', assignee: '', deadline: '' }));
};

window.openReminderPicker = (event, todoId, currentRemindOn, deadline) => {
  event.stopPropagation();
  document.querySelector('.reminder-picker')?.remove();

  const btn = event.currentTarget;
  const rect = btn.getBoundingClientRect();
  const defaultDate = currentRemindOn || deadline || new Date().toISOString().split('T')[0];

  const picker = document.createElement('div');
  picker.className = 'reminder-picker';
  picker.innerHTML = `
    <div class="reminder-picker-card">
      <p style="font-size:13px;font-weight:600;margin-bottom:8px;">Remind me on</p>
      <input type="date" id="remind-date" value="${defaultDate}" style="margin-bottom:8px;">
      <div style="display:flex;gap:6px;">
        <button class="small" onclick="setReminder(${todoId})">Set</button>
        ${currentRemindOn ? `<button class="small danger-ghost" onclick="clearReminder(${todoId})">Remove</button>` : ''}
        <button class="small secondary" onclick="document.querySelector('.reminder-picker')?.remove()">Cancel</button>
      </div>
    </div>`;
  document.body.appendChild(picker);

  const card = picker.querySelector('.reminder-picker-card');
  card.style.position = 'fixed';
  card.style.top = Math.min(rect.bottom + 8, window.innerHeight - 200) + 'px';
  card.style.right = Math.max(8, window.innerWidth - rect.right) + 'px';

  picker.onclick = (e) => { if (e.target === picker) picker.remove(); };
};

window.setReminder = async (todoId) => {
  const date = document.getElementById('remind-date')?.value;
  if (!date) return;
  await api(`/todos/${todoId}`, { method: 'PUT', body: JSON.stringify({ remind_on: date }) });
  document.querySelector('.reminder-picker')?.remove();
  render();
};

window.clearReminder = async (todoId) => {
  await api(`/todos/${todoId}`, { method: 'PUT', body: JSON.stringify({ remind_on: null }) });
  document.querySelector('.reminder-picker')?.remove();
  render();
};

window.downloadFile = (name, b64content, type) => {
  const text = decodeURIComponent(escape(atob(b64content)));
  const blob = new Blob([text], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
  document.querySelector('.modal-overlay')?.remove();
};
window.copyToClipboard = (text) => {
  navigator.clipboard.writeText(text).then(() => { document.querySelector('.modal-overlay')?.remove(); });
};

// --- Utils ---
function esc(s) { if (!s) return ''; s = typeof s === 'string' ? s : String(s); return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function escAttr(s) { if (!s) return ''; s = typeof s === 'string' ? s : String(s); return s.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function formatDate(d) { if (!d) return ''; return new Date(d+'T00:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}); }

function showInstallBanner() {
  if (window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches) return;
  if (localStorage.getItem('ekho-install-dismissed')) return;
  const b = document.getElementById('install-banner');
  if (!b) return;
  b.innerHTML = `<div class="install-banner"><span>Add to Home Screen for the full experience</span><button class="small secondary" onclick="localStorage.setItem('ekho-install-dismissed','1');this.closest('.install-banner').remove();">Got it</button></div>`;
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

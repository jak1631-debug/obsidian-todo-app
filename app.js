'use strict';
/* ToDo Sync — Markdown <-> GitHub (Obsidian). ไม่มี backend, เก็บ Token ใน localStorage เท่านั้น */

const FILES = [
  { key: 'inbox',  name: 'Inbox.md',          label: 'Inbox',            icon: '📥', heading: 'กำลังดำเนินการ', desc: 'จดด่วน ยังไม่จัดหมวด' },
  { key: 'urgent', name: 'งานเร่ง.md',        label: 'งานเร่ง',          icon: '🔥', heading: 'กำลังดำเนินการ', desc: 'งานเร่งด่วน' },
  { key: 'main',   name: 'งานดำเนินการ.md',   label: 'งานดำเนินการ',     icon: '📌', heading: 'กำลังดำเนินการ', desc: 'งานหลักและงานติดตาม' },
  { key: 'meet',   name: 'ประชุม.md',         label: 'ประชุม',           icon: '👥', heading: 'กำลังดำเนินการ', desc: 'งานจากการประชุมและเตรียมประชุม' },
  { key: 'life',   name: 'ส่วนตัวและสวน.md',  label: 'ส่วนตัว',          icon: '🌿', heading: 'กำลังดำเนินการ', desc: 'ส่วนตัว การเงิน ครอบครัว สวนเพชรบุรี' },
  { key: 'routine',name: 'งานประจำ.md',       label: 'งานประจำ',         icon: '🔁', heading: 'รายการงานประจำ', desc: 'รูทีนประจำวัน/สัปดาห์/เดือน' },
  { key: 'done',   name: 'เสร็จแล้ว.md',      label: 'เสร็จแล้ว',        icon: '✅', heading: null,             desc: 'คลังงานที่ทำเสร็จแล้ว' },
];
const ACTIVE = FILES.filter(f => f.key !== 'done');
const PRI = ['สูง', 'กลาง', 'ต่ำ'];
const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const MONTHS_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const DAYS_TH = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const CAT_COLOR = { inbox: 'gray', urgent: 'red', main: 'blue', meet: 'purple', life: 'green', routine: 'amber' };

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const dayNum = s => { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
const diffDays = s => dayNum(s) - dayNum(today());
const fileOf = k => FILES.find(f => f.key === k);
const addDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };

/* ---------- state ---------- */
const load = (k, def) => { try { return Object.assign(def, JSON.parse(localStorage.getItem(k) || '{}')); } catch { return def; } };
let settings = load('todo.settings', { repo: 'jak1631-debug/Obsidian', branch: 'main', folder: 'ToDo', token: '', theme: 'auto', aiProvider: 'gemini', aiModel: 'gemini-3.5-flash-lite', aiUrl: 'https://openrouter.ai/api/v1/chat/completions', aiKey: '', jaUrl: 'https://jobassign-obsidian.vercel.app', jaKey: '' });
if (!settings.jaUrl) { settings.jaUrl = 'https://jobassign-obsidian.vercel.app'; localStorage.setItem('todo.settings', JSON.stringify(settings)); }
if (settings.aiProvider !== 'openai' && (!settings.aiModel || settings.aiModel === 'gemini-2.5-flash')) {
  settings.aiModel = 'gemini-3.5-flash-lite';
  localStorage.setItem('todo.settings', JSON.stringify(settings));
}
let store = load('todo.files', {});
const defaultText = f => f.heading ? `## ${f.heading}\n` : `# ${f.label}\n`;
FILES.forEach(f => { if (!store[f.key]) store[f.key] = { text: defaultText(f), sha: null, base: '', dirty: false }; });
const saveSettings = () => localStorage.setItem('todo.settings', JSON.stringify(settings));
const saveStore = () => localStorage.setItem('todo.files', JSON.stringify(store));

let view = 'today', catKey = 'inbox';
let todayScope = 'week', todayGroup = 'work';
let calYm = { y: new Date().getFullYear(), m: new Date().getMonth() }, calSel = today(), calGroup = 'all';
let flt = { q: '', person: '', pri: '' };
let syncing = false, pending = false, syncErr = '', lastSync = localStorage.getItem('todo.lastSync') || '', syncTimer;

/* ---------- Markdown parse / format ---------- */
function parseTask(line, file, idx) {
  const m = line.match(/^\s*- \[([ xX])\]\s*(.*)$/);
  if (!m) return null;
  const parts = m[2].split(' | ');
  const t = { file, idx, raw: line, checked: m[1] !== ' ', title: parts[0].trim(), date: '', pri: '', person: '', note: '', done: '', remind: '' };
  for (let i = 1; i < parts.length; i++) {
    const k = parts[i].trim().match(/^(📅|⚡\uFE0F?|👤|⏰\uFE0F?|📝|✅)\s*([\s\S]*)$/u);
    if (!k) continue;
    const v = k[2].trim();
    if (k[1] === '📝') { t.note = [v, ...parts.slice(i + 1)].join(' | ').trim(); break; }
    if (k[1] === '📅') t.date = v;
    else if (k[1] === '👤') t.person = v;
    else if (k[1] === '✅') t.done = v;
    else if (k[1][0] === '⏰') t.remind = v.replace('T', ' ');
    else t.pri = v;
  }
  t.due = /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : '';
  if (!PRI.includes(t.pri)) t.pri = 'กลาง';
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t.remind)) t.remind = '';
  return t;
}
function fmtTask(t) {
  const c = s => String(s || '').replace(/\s*[\r\n]+\s*/g, ' ').replace(/\s\|\s/g, ' / ').trim();
  let s = `- [ ] ${c(t.title)}`;
  if (t.due) s += ` | 📅 ${t.due}`;
  s += ` | ⚡ ${PRI.includes(t.pri) ? t.pri : 'กลาง'}`;
  if (c(t.person)) s += ` | 👤 ${c(t.person)}`;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/.test(t.remind || '')) s += ` | ⏰ ${t.remind.replace('T', ' ')}`;
  if (c(t.note)) s += ` | 📝 ${c(t.note)}`;
  return s;
}
const fmtDone = (title, date) => `- [x] ${String(title).replace(/\s\|\s/g, ' / ')} | ✅ ${date}`;
function tasksOf(key) {
  return store[key].text.split('\n').map((l, i) => parseTask(l, key, i)).filter(Boolean);
}
const allActive = () => ACTIVE.flatMap(f => tasksOf(f.key));

function insertLine(lines, heading, line) {
  if (heading) {
    const h = lines.findIndex(l => /^##\s/.test(l) && l.includes(heading));
    if (h < 0) {
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      lines.push('', '## ' + heading, line, '');
      return;
    }
    let last = h;
    for (let j = h + 1; j < lines.length && !/^#{1,2}\s/.test(lines[j]); j++) if (lines[j].trim()) last = j;
    lines.splice(last + 1, 0, line);
  } else {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push(line, '');
  }
}
function mutate(key, fn) {
  const lines = store[key].text.split('\n');
  fn(lines);
  store[key].text = lines.join('\n');
  store[key].dirty = true;
}
const removeAt = (t) => mutate(t.file, L => { if (L[t.idx] === t.raw) L.splice(t.idx, 1); else { const i = L.indexOf(t.raw); if (i >= 0) L.splice(i, 1); } });
function changed() {
  saveStore(); render(); updateStatus();
  if (canSync()) { clearTimeout(syncTimer); syncTimer = setTimeout(() => syncAll(false), 1500); }
}
function addTask(key, data) { mutate(key, L => insertLine(L, fileOf(key).heading, fmtTask(data))); changed(); }
function editTask(t, key, data) {
  if (key === t.file) {
    mutate(key, L => { const i = L[t.idx] === t.raw ? t.idx : L.indexOf(t.raw); if (i >= 0) L[i] = fmtTask(data); });
  } else {
    removeAt(t); mutate(key, L => insertLine(L, fileOf(key).heading, fmtTask(data)));
  }
  changed();
}
let doneHist = (() => { try { return JSON.parse(localStorage.getItem('todo.doneHist') || '[]'); } catch { return []; } })();
const saveDoneHist = () => localStorage.setItem('todo.doneHist', JSON.stringify(doneHist.slice(-100)));
let lastDone = null;

function completeTask(t) {
  const doneLine = fmtDone(t.title, today());
  lastDone = { doneLine, file: t.file, raw: t.raw };
  doneHist.push(lastDone);
  saveDoneHist();
  removeAt(t);
  mutate('done', L => insertLine(L, null, doneLine));
  changed();
  toast('✅ ย้ายไป เสร็จแล้ว.md', { label: 'เลิกทำ', act: 'undoDone', ms: 6000 });
}
function undoLastDone() {
  if (!lastDone) return;
  const item = lastDone;
  lastDone = null;
  mutate('done', L => { const i = L.lastIndexOf(item.doneLine); if (i >= 0) L.splice(i, 1); });
  mutate(item.file, L => insertLine(L, fileOf(item.file).heading, item.raw));
  const hi = doneHist.findLastIndex ? doneHist.findLastIndex(x => x.doneLine === item.doneLine && x.raw === item.raw) : doneHist.map(x => x.doneLine).lastIndexOf(item.doneLine);
  if (hi >= 0) { doneHist.splice(hi, 1); saveDoneHist(); }
  changed();
  toast(`↩ กู้คืนกลับ ${fileOf(item.file).label} แล้ว`);
}
function restoreTask(t) {
  const hi = doneHist.map(x => x.doneLine).lastIndexOf(t.raw);
  const rec = hi >= 0 ? doneHist.splice(hi, 1)[0] : null;
  if (rec) saveDoneHist();
  if (lastDone && lastDone.doneLine === t.raw) lastDone = null;
  const targetFile = rec && fileOf(rec.file) ? rec.file : 'inbox';
  const line = rec ? rec.raw : fmtTask({ title: t.title, due: '', pri: 'กลาง', person: '', remind: '', note: '' });
  removeAt(t);
  mutate(targetFile, L => insertLine(L, fileOf(targetFile).heading, line));
  changed();
  toast(`↩ กู้คืนกลับ ${fileOf(targetFile).label} แล้ว`);
}
function deleteTask(t) { removeAt(t); changed(); }

/* ---------- Rendering ---------- */
function dateTag(t) {
  if (!t.due) return t.date ? `<span class="tag">📅 ${esc(t.date)}</span>` : '';
  const d = diffDays(t.due), [, m, dd] = t.due.split('-').map(Number);
  const lbl = d < 0 ? `เกินกำหนด ${-d} วัน` : d === 0 ? 'วันนี้' : d === 1 ? 'พรุ่งนี้' : `${dd} ${MONTHS[m - 1]}`;
  return `<span class="tag ${d < 0 ? 'red' : d === 0 ? 'blue' : ''}">📅 ${lbl}</span>`;
}
function remindLabel(r) {
  const [d, tm] = r.split(' '), [, m, dd] = d.split('-').map(Number);
  return `${d === today() ? 'วันนี้' : dd + ' ' + MONTHS[m - 1]} ${tm}`;
}
function taskCard(t, showCat) {
  const isDone = t.file === 'done';
  const late = !isDone && t.due && diffDays(t.due) < 0;
  const pc = { 'สูง': 'red', 'กลาง': 'amber', 'ต่ำ': 'green' }[t.pri];
  const jaLinked = !isDone && /\[JobAssig(?::[0-9a-f-]+)?\]/i.test(t.note || '');
  const cleanNote = jaLinked ? (t.note || '').replace(/\s*\[JobAssig(?::[0-9a-f-]+)?\]/gi, '').trim() : t.note;
  const meta = isDone
    ? `<span class="tag green">✅ ${esc(t.done || '')}</span>`
    : `${dateTag(t)}<span class="tag ${pc}">⚡ ${t.pri}</span>${t.person ? `<span class="tag">👤 ${esc(t.person)}</span>` : ''}${t.remind ? `<span class="tag amber">⏰ ${esc(remindLabel(t.remind))}</span>` : ''}${showCat ? `<span class="tag blue">${fileOf(t.file).icon} ${fileOf(t.file).label}</span>` : ''}${jaLinked ? `<span class="tag blue">📤 JobAssig</span>` : ''}`;
  return `<div class="task p-${isDone ? '' : t.pri} ${late ? 'late' : ''}">
    <button class="chk ${isDone ? 'on' : ''}" data-act="${isDone ? 'restore' : 'done'}" data-id="${t.file}:${t.idx}" aria-label="${isDone ? 'กู้คืนงาน' : 'เสร็จ'}" title="${isDone ? 'กดเพื่อกู้คืนงาน' : 'ทำงานนี้เสร็จแล้ว'}">✓</button>
    <div class="tbody" ${isDone ? '' : `data-act="edit" data-id="${t.file}:${t.idx}"`}>
      <div class="ttl">${esc(t.title)}</div><div class="meta">${meta}</div>
      ${cleanNote ? `<div class="note">📝 ${esc(cleanNote)}</div>` : ''}
    </div>
    ${isDone ? `<button class="del" data-act="restore" data-id="${t.file}:${t.idx}" aria-label="กู้คืน" title="กู้คืนงาน">↩</button><button class="del" data-act="del" data-id="${t.file}:${t.idx}" aria-label="ลบ">🗑</button>` : ''}
  </div>`;
}
const section = (cls, title, arr, showCat = true) => arr.length
  ? `<div class="sec ${cls}">${title} <i>${arr.length}</i></div><div class="list">${arr.map(t => taskCard(t, showCat)).join('')}</div>` : '';
const byDue = (a, b) => (a.due || '').localeCompare(b.due || '') || PRI.indexOf(a.pri) - PRI.indexOf(b.pri);
const empty = (icon, msg) => `<div class="empty"><b>${icon}</b>${msg}</div>`;

const inGroup = (t, g) => g === 'all' ? true : g === 'life' ? t.file === 'life' : g === 'meet' ? t.file === 'meet' : t.file !== 'life' && t.file !== 'meet';

function viewToday() {
  const workCnt = allActive().filter(t => inGroup(t, 'work')).length;
  const meetCnt = allActive().filter(t => inGroup(t, 'meet')).length;
  const lifeCnt = allActive().filter(t => inGroup(t, 'life')).length;
  const scoped = allActive().filter(t => inGroup(t, todayGroup));
  const dated = scoped.filter(t => t.due);
  const late = dated.filter(t => diffDays(t.due) < 0).sort(byDue);
  const now = dated.filter(t => diffDays(t.due) === 0).sort(byDue);
  const soon = dated.filter(t => { const d = diffDays(t.due); return d > 0 && d <= 7; }).sort(byDue);
  const future = dated.filter(t => diffDays(t.due) > 0).sort(byDue);
  const noDate = scoped.filter(t => !t.due).sort(byDue);

  let h = `<div class="grpbar">
    <button class="grp ${todayGroup === 'work' ? 'on' : ''}" data-act="tgrp" data-id="work">💼 งาน <small>${workCnt}</small></button>
    <button class="grp meet ${todayGroup === 'meet' ? 'on' : ''}" data-act="tgrp" data-id="meet">👥 ประชุม <small>${meetCnt}</small></button>
    <button class="grp life ${todayGroup === 'life' ? 'on' : ''}" data-act="tgrp" data-id="life">🌿 ส่วนตัว <small>${lifeCnt}</small></button>
  </div>
  <div class="seg scopebar">
    <button class="${todayScope === 'today' ? 'on' : ''}" data-act="tscope" data-id="today">วันนี้</button>
    <button class="${todayScope === 'week' ? 'on' : ''}" data-act="tscope" data-id="week">Week</button>
    <button class="${todayScope === 'all' ? 'on' : ''}" data-act="tscope" data-id="all">All</button>
  </div>`;

  let body = '';
  if (todayScope === 'today') {
    body = section('red', '⚠️ เลยกำหนด', late) + section('blue', '📅 วันนี้', now);
    if (!body) body = empty('🎉', todayGroup === 'life' ? 'ไม่มีงานส่วนตัววันนี้' : todayGroup === 'meet' ? 'ไม่มีงานประชุมวันนี้' : 'ไม่มีงานเลยกำหนดหรือวันนี้');
    const rest = future.length + noDate.length;
    if (rest) body += `<p class="hint">ยังมีงานถัดไป/ไม่มีกำหนดอีก ${rest} รายการ (เลือก Week หรือ All เพื่อดูเพิ่ม)</p>`;
  } else if (todayScope === 'week') {
    body = section('red', '⚠️ เลยกำหนด', late) + section('blue', '📅 วันนี้', now) + section('', '🗓 7 วันข้างหน้า', soon);
    if (!body) body = empty('🎉', 'ไม่มีงานเลยกำหนด วันนี้ หรือใน 7 วันข้างหน้า');
    const later = future.length - soon.length + noDate.length;
    if (later > 0) body += `<p class="hint">ยังมีงานหลัง 7 วัน/ไม่มีกำหนดอีก ${later} รายการ (เลือก All เพื่อดูทั้งหมด)</p>`;
  } else {
    body = section('red', '⚠️ เลยกำหนด', late) + section('blue', '📅 วันนี้', now) + section('', '🗓 กำหนดการถัดไป', future) + section('', '📌 ไม่มีกำหนด', noDate);
    if (!body) body = empty('📭', 'ยังไม่มีงานในหมวดนี้');
  }
  return h + body;
}
function fmtThaiDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return `${d} ${MONTHS_FULL[m - 1]} ${y + 543}`;
}
function viewCalendar() {
  const { y, m } = calYm;
  const firstDow = new Date(y, m, 1).getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;
  const td = today();

  const tasks = allActive().filter(t => t.due && inGroup(t, calGroup));
  const byDay = {};
  tasks.forEach(t => { (byDay[t.due] = byDay[t.due] || []).push(t); });
  Object.values(byDay).forEach(arr => arr.sort(byDue));

  let cells = '';
  for (let i = 0; i < totalCells; i++) {
    const dt = new Date(y, m, 1 - firstDow + i);
    const ds = ymd(dt);
    const inM = dt.getMonth() === m;
    const isTd = ds === td, isSel = ds === calSel;
    const list = byDay[ds] || [];
    const evs = list.slice(0, 3).map(t => `<div class="cal-ev c-${CAT_COLOR[t.file] || 'gray'}">${esc(t.title)}</div>`).join('') +
      (list.length > 3 ? `<div class="cal-more">+${list.length - 3}</div>` : '');
    cells += `<button type="button" class="cal-cell ${inM ? '' : 'out'} ${isTd ? 'td' : ''} ${isSel ? 'sel' : ''}" data-act="calday" data-id="${ds}"><span class="cal-num">${dt.getDate()}</span><div class="cal-evs">${evs}</div></button>`;
  }

  const selTasks = byDay[calSel] || [];
  return `<div class="cal-top">
    <div class="cal-nav">
      <button class="icon-btn sm" data-act="calnav" data-id="-1" aria-label="เดือนก่อน">‹</button>
      <div class="cal-title">${MONTHS_FULL[m]} <span>${y + 543}</span></div>
      <button class="icon-btn sm" data-act="calnav" data-id="1" aria-label="เดือนถัดไป">›</button>
    </div>
    <button class="btn sm sec2" data-act="caltoday">วันนี้</button>
  </div>
  <div class="grpbar cal-grp">
    <button class="grp ${calGroup === 'all' ? 'on' : ''}" data-act="calgrp" data-id="all">ทั้งหมด</button>
    <button class="grp ${calGroup === 'work' ? 'on' : ''}" data-act="calgrp" data-id="work">💼 งาน</button>
    <button class="grp meet ${calGroup === 'meet' ? 'on' : ''}" data-act="calgrp" data-id="meet">👥 ประชุม</button>
    <button class="grp life ${calGroup === 'life' ? 'on' : ''}" data-act="calgrp" data-id="life">🌿 ส่วนตัว</button>
  </div>
  <div class="cal-card">
    <div class="cal-wd">${DAYS_TH.map(d => `<span>${d}</span>`).join('')}</div>
    <div class="cal-grid">${cells}</div>
  </div>
  <div class="cal-day-head">
    <div class="sec" style="margin:0">${calSel === td ? '📅 วันนี้' : '📅 ' + fmtThaiDate(calSel)} <i>${selTasks.length}</i></div>
    <button class="btn sm" data-act="caladd">+ เพิ่มวันนี้</button>
  </div>` + (selTasks.length ? `<div class="list">${selTasks.map(t => taskCard(t, true)).join('')}</div>` : empty('📭', 'ไม่มีงานในวันนี้'));
}
function viewCats() {
  const f = fileOf(catKey);
  let arr = tasksOf(catKey);
  arr = f.key === 'done' ? arr.reverse() : arr.sort(byDue);
  const chips = FILES.map(x => `<button class="cat ${x.key === catKey ? 'on' : ''}" data-act="cat" data-id="${x.key}">${x.icon} ${x.label}<small>${tasksOf(x.key).length}</small></button>`).join('');
  return `<div class="cats">${chips}</div><p class="desc">${f.desc} • <code>${esc(f.name)}</code></p>` +
    (arr.length ? `<div class="list">${arr.map(t => taskCard(t, false)).join('')}</div>` : empty('📭', 'ยังไม่มีรายการ'));
}
function viewSearch() {
  const people = [...new Set(allActive().map(t => t.person).filter(Boolean))].sort();
  return `<div class="card">
    <input type="text" id="q" placeholder="🔍 ค้นหาชื่องานหรือหมายเหตุ" value="${esc(flt.q)}">
    <div class="row" style="margin-top:8px">
      <select id="fp"><option value="">👤 ทุกคน</option>${people.map(p => `<option ${p === flt.person ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
      <select id="fr"><option value="">⚡ ทุกระดับ</option>${PRI.map(p => `<option ${p === flt.pri ? 'selected' : ''}>${p}</option>`).join('')}</select>
    </div></div><div id="results">${searchResults()}</div>`;
}
function searchResults() {
  const q = flt.q.trim().toLowerCase();
  const arr = allActive().filter(t =>
    (!q || (t.title + ' ' + t.note + ' ' + t.person).toLowerCase().includes(q)) &&
    (!flt.person || t.person === flt.person) && (!flt.pri || t.pri === flt.pri)).sort(byDue);
  return arr.length ? `<div class="list">${arr.map(t => taskCard(t, true)).join('')}</div>` : empty('🔎', 'ไม่พบรายการ');
}
function viewSettings() {
  const s = settings;
  return `<div class="card"><h3>🔗 GitHub</h3>
    <label class="f">Repository (username/repo)</label><input type="text" id="s_repo" value="${esc(s.repo)}" placeholder="username/obsidian-vault" autocapitalize="off" autocorrect="off">
    <div class="row"><div><label class="f">Branch</label><input type="text" id="s_branch" value="${esc(s.branch)}" autocapitalize="off"></div>
    <div><label class="f">โฟลเดอร์</label><input type="text" id="s_folder" value="${esc(s.folder)}" autocapitalize="off"></div></div>
    <label class="f">Personal Access Token</label><input type="password" id="s_token" value="${esc(s.token)}" placeholder="github_pat_..." autocomplete="off" autocapitalize="off">
    <p class="hint">Token เก็บใน localStorage ของอุปกรณ์นี้เท่านั้น • ต้องมีสิทธิ์ Contents: Read and write</p>
    <div class="acts"><button class="btn" data-act="saveSet">บันทึก</button><button class="btn sec2" data-act="test">ทดสอบ</button><button class="btn sec2" data-act="sync">Sync</button></div>
    <p class="hint" id="testMsg"></p></div>
  <div class="card"><h3>🤖 ตั้งค่า AI (Quick Capture)</h3>
    <label class="f">ผู้ให้บริการ AI</label>
    <select id="s_aiProvider">
      <option value="gemini" ${s.aiProvider !== 'openai' ? 'selected' : ''}>Google Gemini (ฟรี Tier — แนะนำ)</option>
      <option value="openai" ${s.aiProvider === 'openai' ? 'selected' : ''}>OpenAI-compatible (OpenRouter / Groq / อื่นๆ)</option>
    </select>
    <div id="aiUrlWrap" style="display:${s.aiProvider === 'openai' ? '' : 'none'}">
      <label class="f">Endpoint URL</label>
      <input type="text" id="s_aiUrl" value="${esc(s.aiUrl || '')}" placeholder="https://openrouter.ai/api/v1/chat/completions" autocapitalize="off" autocorrect="off">
      <div class="quick wrap"><button type="button" class="btn sm sec2" data-act="aiPreset" data-id="openrouter">OpenRouter</button><button type="button" class="btn sm sec2" data-act="aiPreset" data-id="groq">Groq</button><button type="button" class="btn sm sec2" data-act="aiPreset" data-id="github">GitHub Models</button></div>
    </div>
    <label class="f">ชื่อ Model</label>
    <input type="text" id="s_aiModel" value="${esc(s.aiModel || 'gemini-3.5-flash-lite')}" placeholder="gemini-3.5-flash-lite" autocapitalize="off" autocorrect="off">
    <label class="f">AI API Key</label>
    <input type="password" id="s_aiKey" value="${esc(s.aiKey || '')}" placeholder="AIza... หรือ sk-..." autocomplete="off" autocapitalize="off">
    <p class="hint">API Key เก็บใน localStorage ของอุปกรณ์นี้เท่านั้น • รองรับเปลี่ยนรุ่น/ผู้ให้บริการได้ตลอดเวลา</p>
    <div class="acts"><button class="btn" data-act="saveAi">บันทึกตั้งค่า AI</button></div></div>
  <div class="card"><h3>📤 เชื่อมต่อ JobAssig_Obsidian</h3>
    <label class="f">URL เว็บ JobAssig</label>
    <input type="text" id="s_jaUrl" value="${esc(s.jaUrl || '')}" placeholder="https://jobassign-obsidian.vercel.app" autocapitalize="off" autocorrect="off">
    <label class="f">External API Key (ค่าเดียวกับ EXTERNAL_API_KEY ใน Vercel)</label>
    <input type="password" id="s_jaKey" value="${esc(s.jaKey || '')}" placeholder="คีย์ลับสำหรับส่งงานเข้า JobAssig" autocomplete="off" autocapitalize="off">
    <p class="hint">เก็บใน localStorage ของอุปกรณ์นี้เท่านั้น • ส่งงานจากหน้าแก้ไขงานไปมอบหมายใน JobAssig ได้ทันที</p>
    <div class="acts"><button class="btn" data-act="saveJa">บันทึก</button><button class="btn sec2" data-act="testJa">ทดสอบเชื่อมต่อ</button></div>
    <p class="hint" id="jaTestMsg"></p></div>
  <div class="card"><h3>🔔 การแจ้งเตือน</h3>
    <p class="hint" style="margin-top:0" id="pushState">${pushStateText()}</p>
    <div class="acts"><button class="btn" data-act="pushOn">เปิดการแจ้งเตือน</button><button class="btn sec2" data-act="pushTest">ส่งทดสอบ</button></div>
    <p class="hint">Android: ใช้ Chrome แล้วติดตั้งแอป (Add to Home screen) เพื่อให้เตือนได้เสถียร</p></div>
  <div class="card"><h3>🎨 ธีม</h3><select id="s_theme"><option value="auto">ตามระบบ</option><option value="light">สว่าง (Light)</option><option value="dark">มืด (Dark)</option></select></div>
  <div class="card"><h3>📤 Export Markdown</h3>
    ${FILES.map(f => `<div class="fileRow"><span>${f.icon} ${esc(f.name)}</span><button class="btn sm sec2" data-act="copy" data-id="${f.key}">คัดลอก</button><button class="btn sm sec2" data-act="dl" data-id="${f.key}">ดาวน์โหลด</button></div>`).join('')}
    <div class="acts"><button class="btn sec2" data-act="dlAll">ดาวน์โหลดทั้งหมด</button></div></div>
  <div class="card"><h3>⚠️ ข้อมูลในเครื่อง</h3>
    <p class="hint" style="margin-top:0">ล้างข้อมูลและ Token ในอุปกรณ์นี้ (ไฟล์บน GitHub ไม่ถูกลบ) • ซิงก์ล่าสุด: ${esc(lastSync || '-')}</p>
    <button class="btn danger" data-act="reset">ล้างข้อมูลในเครื่อง</button></div>`;
}
const CFG = self.TODO_CFG || {};
function pushStateText() {
  if (!CFG.workerUrl) return '⚠️ ยังไม่ได้ตั้งค่า Push Server (config.js)';
  if (!('Notification' in window) || !('PushManager' in window)) return '❌ อุปกรณ์/เบราว์เซอร์นี้ไม่รองรับ Push (iOS ต้อง Add to Home Screen)';
  if (Notification.permission === 'denied') return '🚫 ถูกบล็อกการแจ้งเตือน — เปิดสิทธิ์ในการตั้งค่าเบราว์เซอร์';
  return localStorage.getItem('todo.push') ? '✅ เปิดการแจ้งเตือนในอุปกรณ์นี้แล้ว' : 'ยังไม่ได้เปิดในอุปกรณ์นี้';
}
const u8 = b => { const s = atob((b + '='.repeat((4 - b.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, c => c.charCodeAt(0)); };
async function pushSub(create) {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub && create) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(CFG.vapidPublic) });
  return sub;
}
async function pushCall(path, body) {
  const r = await fetch(CFG.workerUrl + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('Push server ตอบ ' + r.status);
}
async function pushOn() {
  if (!CFG.workerUrl) return toast('ยังไม่ได้ตั้งค่า Push Server');
  if (!('Notification' in window) || !('PushManager' in window)) return toast('อุปกรณ์นี้ไม่รองรับ Push');
  try {
    if (await Notification.requestPermission() !== 'granted') return toast('ไม่ได้รับอนุญาตแจ้งเตือน');
    const sub = await pushSub(true);
    await pushCall('/subscribe', sub.toJSON());
    localStorage.setItem('todo.push', '1'); toast('เปิดการแจ้งเตือนแล้ว');
  } catch (e) { toast('เปิดไม่สำเร็จ: ' + e.message); }
  if (view === 'settings') $('#pushState').textContent = pushStateText();
}
async function pushTest() {
  try { const sub = await pushSub(false); if (!sub) return toast('กด “เปิดการแจ้งเตือน” ก่อน'); await pushCall('/test', { endpoint: sub.endpoint }); toast('ส่งทดสอบแล้ว รอสักครู่'); }
  catch (e) { toast('ทดสอบไม่สำเร็จ: ' + e.message); }
}
const TITLES = { today: 'วันนี้', cal: 'ปฏิทิน', cats: 'หมวดหมู่', search: 'ค้นหา / กรอง', settings: 'ตั้งค่า' };
const NAV = [['today', '📅', 'วันนี้'], ['cal', '🗓', 'ปฏิทิน'], ['cats', '🗂', 'หมวดหมู่'], ['search', '🔍', 'ค้นหา'], ['settings', '⚙️', 'ตั้งค่า']];
function render() {
  $('#title').textContent = TITLES[view];
  const html = NAV.map(([k, i, l]) => `<button class="${k === view ? 'on' : ''}" data-act="nav" data-id="${k}"><span>${i}</span>${l}</button>`).join('');
  $('#sideNav').innerHTML = html; $('#tabBar').innerHTML = html;
  $('#view').innerHTML = { today: viewToday, cal: viewCalendar, cats: viewCats, search: viewSearch, settings: viewSettings }[view]();
  if (view === 'settings') $('#s_theme').value = settings.theme;
  $('#fab').style.display = view === 'settings' ? 'none' : '';
}
function updateStatus() {
  const n = FILES.filter(f => store[f.key].dirty).length;
  let txt, cls = '';
  if (!settings.token || !settings.repo) { txt = n ? `Local • ${n} ไฟล์` : 'โหมด Local'; }
  else if (syncing) { txt = 'กำลังซิงก์…'; cls = 'warn'; }
  else if (syncErr) { txt = '⚠ ' + syncErr; cls = 'err'; }
  else if (!navigator.onLine) { txt = 'ออฟไลน์' + (n ? ` • รอซิงก์ ${n}` : ''); cls = 'warn'; }
  else if (n) { txt = `รอซิงก์ ${n}`; cls = 'warn'; }
  else { txt = '✓ ซิงก์แล้ว'; cls = 'ok'; }
  const st = $('#status'); st.textContent = txt; st.className = 'chip ' + cls;
  $('#sideStatus').innerHTML = `<span class="chip ${cls}">${esc(txt)}</span>`;
  $('#syncBtn').classList.toggle('spin', syncing);
}
function toast(msg, opt) {
  const t = $('#toast');
  if (opt && opt.label) {
    t.innerHTML = `<span>${esc(msg)}</span><button type="button" class="toast-btn" data-act="${esc(opt.act)}">${esc(opt.label)}</button>`;
    t.className = 'show act';
  } else {
    t.textContent = msg;
    t.className = 'show';
  }
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show', 'act'), (opt && opt.ms) || 2600);
}
function applyTheme() {
  const dark = settings.theme === 'dark' || (settings.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]').content = dark ? '#12141c' : '#4f6ef7';
}

/* ---------- Task form ---------- */
function openForm(t, defCat, defDue) {
  const d = t || { title: '', due: defDue || '', pri: 'กลาง', person: '', note: '', remind: '' };
  const dtl = x => `${ymd(x)}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
  const inMin = n => dtl(new Date(Date.now() + n * 60000));
  const tmr9 = (() => { const x = new Date(); x.setDate(x.getDate() + 1); x.setHours(9, 0, 0, 0); return dtl(x); })();
  const cat = t ? t.file : defCat;
  $('#modal').innerHTML = `<form class="sheet" id="form">
    <h2>${t ? 'แก้ไขงาน' : '➕ จดงานด่วน'}</h2>
    <label class="f">ชื่องาน</label><input type="text" id="f_title" value="${esc(d.title)}" required placeholder="ต้องทำอะไร?">
    <label class="f">หมวดหมู่</label><select id="f_cat">${ACTIVE.map(f => `<option value="${f.key}" ${f.key === cat ? 'selected' : ''}>${f.icon} ${f.label}</option>`).join('')}</select>
    <label class="f">วันที่ครบกำหนด</label><input type="date" id="f_due" value="${esc(d.due)}">
    <div class="quick"><button type="button" class="btn sm sec2" data-set="${today()}">วันนี้</button><button type="button" class="btn sm sec2" data-set="${addDays(1)}">พรุ่งนี้</button><button type="button" class="btn sm sec2" data-set="${addDays(7)}">+7 วัน</button><button type="button" class="btn sm sec2" data-set="">ไม่มี</button></div>
    <label class="f">ความเร่งด่วน</label><div class="seg">${PRI.map(p => `<label><input type="radio" name="pri" value="${p}" ${p === d.pri ? 'checked' : ''}><span>${p}</span></label>`).join('')}</div>
    <input type="hidden" id="f_rem" value="${esc((d.remind || '').replace(' ', 'T'))}">
    <div class="rem-row"><span class="f">การแจ้งเตือนบนมือถือ</span><button type="button" class="rem-btn" id="remBtn" data-act="openRem"></button></div>
    <label class="f">ผู้เกี่ยวข้อง</label><input type="text" id="f_person" value="${esc(d.person)}" placeholder="ชื่อคน/หน่วยงาน (ถ้ามี)">
    <label class="f">หมายเหตุ</label><textarea id="f_note">${esc(d.note)}</textarea>
    ${t ? `<div class="acts" style="margin-top:12px"><button type="button" class="btn sec2" id="jaSendBtn" data-act="sendJa">${/\[JobAssig(?::[0-9a-f-]+)?\]/i.test(d.note || '') ? '🔄 อัปเดตไป JobAssig' : '📤 ส่งไป JobAssig'}</button></div>` : ''}
    <div class="acts">${t ? '<button type="button" class="btn danger" data-act="formDel">ลบ</button>' : ''}<button type="button" class="btn sec2" data-act="close">ยกเลิก</button><button class="btn">บันทึก</button></div>
  </form>`;
  $('#modal').classList.add('open');
  updateRemBtn();
  const form = $('#form');
  form.onsubmit = e => {
    e.preventDefault();
    const data = { title: $('#f_title').value.trim(), due: $('#f_due').value, pri: form.pri.value || 'กลาง', person: $('#f_person').value.trim(), remind: $('#f_rem').value, note: $('#f_note').value.trim() };
    if (!data.title) return;
    const key = $('#f_cat').value;
    t ? editTask(t, key, data) : addTask(key, data);
    closeModal(); toast('บันทึกแล้ว');
    if (t && typeof syncEditedTaskToJobAssign === 'function') syncEditedTaskToJobAssign(t, key, data);
  };
  form.onclick = e => { const b = e.target.closest('[data-set]'); if (b) $('#f_due').value = b.dataset.set; };
  form.dataset.id = t ? `${t.file}:${t.idx}` : '';
  if (!t) setTimeout(() => $('#f_title').focus(), 50);
}
function updateRemBtn() {
  const b = $('#remBtn'), v = $('#f_rem')?.value || '';
  if (!b) return;
  b.classList.toggle('on', !!v);
  b.textContent = v ? `⏰ ${remindLabel(v.replace('T', ' '))}` : '⏰ ตั้งเตือน';
}
function openRemPopup() {
  const dtl = x => `${ymd(x)}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
  const inMin = n => dtl(new Date(Date.now() + n * 60000));
  const tmr9 = (() => { const x = new Date(); x.setDate(x.getDate() + 1); x.setHours(9, 0, 0, 0); return dtl(x); })();
  const cur = $('#f_rem')?.value || '';
  $('#rmodal').innerHTML = `<div class="popup" id="rpop">
    <h3>⏰ ตั้งเวลาเตือน</h3>
    <div class="rem-grid">
      <button type="button" class="btn" data-rdue="1">📅 ตามกำหนด (09:00)</button>
      <button type="button" class="btn sec2" data-rset="${inMin(60)}">+1 ชม.</button>
      <button type="button" class="btn sec2" data-rset="${tmr9}">พรุ่งนี้ (09:00)</button>
      <button type="button" class="btn sec2" data-rset="">ไม่เตือน</button>
    </div>
    <label class="f">หรือเลือกวัน-เวลาเอง</label>
    <input type="datetime-local" id="r_custom" value="${esc(cur)}">
    <div class="acts"><button type="button" class="btn sec2" data-act="closeRem">ยกเลิก</button><button type="button" class="btn" data-act="saveRem">ตกลง</button></div>
  </div>`;
  $('#rmodal').classList.add('open');
  $('#rpop').onclick = e => {
    const r = e.target.closest('[data-rset]');
    if (r) { $('#f_rem').value = r.dataset.rset; updateRemBtn(); closeRem(); return; }
    if (e.target.closest('[data-rdue]')) {
      const due = $('#f_due')?.value;
      if (!due) return toast('กรุณาเลือกวันที่ครบกำหนดก่อน');
      $('#f_rem').value = due + 'T09:00'; updateRemBtn(); closeRem();
    }
  };
}
const closeRem = () => { $('#rmodal').classList.remove('open'); $('#rmodal').innerHTML = ''; };
const closeModal = () => { closeRem(); $('#modal').classList.remove('open'); $('#modal').innerHTML = ''; };
const findTask = id => { const [k, i] = id.split(':'); return tasksOf(k).find(t => t.idx === +i); };

/* ---------- Export ---------- */
async function copyText(s) {
  try { await navigator.clipboard.writeText(s); } catch {
    const a = document.createElement('textarea'); a.value = s; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove();
  }
}
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------- GitHub sync ---------- */
const canSync = () => settings.token && settings.repo && navigator.onLine;
const apiBase = () => `https://api.github.com/repos/${settings.repo.trim()}`;
const filePath = f => [settings.folder.trim().replace(/^\/+|\/+$/g, ''), f.name].filter(Boolean).join('/');
const encPath = p => p.split('/').map(encodeURIComponent).join('/');
const headers = () => ({ Authorization: `Bearer ${settings.token.trim()}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });
function b64dec(s) { const bin = atob(s.replace(/\s/g, '')); return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))); }
function b64enc(s) { const b = new TextEncoder().encode(s); let bin = ''; for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(bin); }
function httpErr(r, what) {
  const m = r.status === 401 ? 'Token ไม่ถูกต้อง/หมดอายุ' : r.status === 403 ? 'ไม่มีสิทธิ์/ถูกจำกัดการเรียก' : r.status === 404 ? 'ไม่พบ Repo/Branch หรือ Token ไม่มีสิทธิ์' : `${what} ล้มเหลว (${r.status})`;
  const e = new Error(m); e.status = r.status; return e;
}
async function getRemote(f) {
  const r = await fetch(`${apiBase()}/contents/${encPath(filePath(f))}?ref=${encodeURIComponent(settings.branch || 'main')}&t=${Date.now()}`, { headers: headers(), cache: 'no-store' });
  if (r.status === 404) {
    const rr = await fetch(apiBase(), { headers: headers() });
    if (!rr.ok) throw httpErr(rr, 'เชื่อมต่อ');
    return null;
  }
  if (!r.ok) throw httpErr(r, 'ดึงไฟล์');
  const j = await r.json();
  return { sha: j.sha, text: b64dec(j.content) };
}
function merge(base, local, remote) {
  const bl = base.split('\n'), ll = local.split('\n'), rl = remote.split('\n');
  const lset = new Set(ll), bset = new Set(bl), rset = new Set(rl);
  const removed = new Set(bl.filter(l => l.trim() && !lset.has(l)));
  const res = rl.filter(l => !removed.has(l));
  ll.forEach((l, i) => {
    if (!l.trim() || bset.has(l) || rset.has(l)) return;
    let at = -1;
    for (let j = i - 1; j >= 0 && at < 0; j--) if (ll[j].trim()) at = res.lastIndexOf(ll[j]);
    if (at < 0) { while (res.length && !res[res.length - 1].trim()) res.pop(); res.push(l, ''); } else res.splice(at + 1, 0, l);
  });
  return res.join('\n');
}
async function syncFile(f, tries = 0) {
  const st = store[f.key], r = await getRemote(f);
  let merged = false;
  if (!r) {
    if (!st.dirty) return;
  } else if (!st.dirty) {
    st.text = r.text; st.sha = r.sha; st.base = r.text; saveStore(); return;
  } else if (r.sha !== st.sha) {
    st.text = merge(st.base || '', st.text, r.text); st.base = r.text; st.sha = r.sha; merged = true;
  }
  if (!st.text.endsWith('\n')) st.text += '\n';
  const body = { message: `todo: update ${f.name}`, content: b64enc(st.text), branch: settings.branch || 'main' };
  if (r) body.sha = r.sha;
  const res = await fetch(`${apiBase()}/contents/${encPath(filePath(f))}`, { method: 'PUT', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (res.status === 409 || res.status === 422) { if (tries < 2) { saveStore(); return syncFile(f, tries + 1); } }
  if (!res.ok) throw httpErr(res, 'บันทึกขึ้น GitHub');
  const j = await res.json();
  st.sha = j.content.sha; st.base = st.text; st.dirty = false; saveStore();
  if (merged) toast(`รวมการแก้ไขจากอุปกรณ์อื่นใน ${f.name} แล้ว`);
}
async function syncAll(manual) {
  if (!settings.token || !settings.repo) { if (manual) { toast('ยังไม่ได้ตั้งค่า GitHub — ใช้โหมด Local'); } return; }
  if (!navigator.onLine) { if (manual) toast('ออฟไลน์อยู่'); updateStatus(); return; }
  if (syncing) { pending = true; return; }
  syncing = true; syncErr = ''; updateStatus();
  try {
    for (const f of FILES) await syncFile(f);
    lastSync = new Date().toLocaleString('th-TH'); localStorage.setItem('todo.lastSync', lastSync);
    if (manual) toast('ซิงก์สำเร็จ');
  } catch (e) { syncErr = e.message || 'ซิงก์ล้มเหลว'; if (manual) toast(syncErr); }
  syncing = false; updateStatus();
  if (view !== 'settings') render();
  if (pending) { pending = false; syncAll(false); }
}

/* ---------- Events ---------- */
document.addEventListener('click', async e => {
  if (e.target.id === 'rmodal') return closeRem();
  if (e.target.id === 'modal') return closeModal();
  const el = e.target.closest('[data-act]'); if (!el) return;
  const id = el.dataset.id;
  switch (el.dataset.act) {
    case 'nav': view = id; render(); scrollTo(0, 0); break;
    case 'tgrp': todayGroup = id; render(); break;
    case 'tscope': todayScope = id; render(); break;
    case 'calnav': { const d = new Date(calYm.y, calYm.m + Number(id), 1); calYm = { y: d.getFullYear(), m: d.getMonth() }; render(); break; }
    case 'caltoday': { const d = new Date(); calYm = { y: d.getFullYear(), m: d.getMonth() }; calSel = today(); render(); break; }
    case 'calday': { calSel = id; const [yy, mm] = id.split('-').map(Number); calYm = { y: yy, m: mm - 1 }; render(); break; }
    case 'calgrp': calGroup = id; render(); break;
    case 'caladd': openForm(null, calGroup === 'life' ? 'life' : calGroup === 'meet' ? 'meet' : 'inbox', calSel); break;
    case 'cat': catKey = id; render(); break;
    case 'quick': {
      const g = view === 'today' ? todayGroup : view === 'cal' ? calGroup : '';
      const defCat = view === 'cats' && catKey !== 'done' ? catKey : g === 'life' ? 'life' : g === 'meet' ? 'meet' : 'inbox';
      openForm(null, defCat, view === 'cal' ? calSel : '');
      break;
    }
    case 'edit': openForm(findTask(id)); break;
    case 'done': { const t = findTask(id); if (t) completeTask(t); break; }
    case 'undoDone': undoLastDone(); break;
    case 'restore': { const t = findTask(id); if (t) restoreTask(t); break; }
    case 'del': { const t = findTask(id); if (t && confirm('ลบรายการนี้?')) deleteTask(t); break; }
    case 'formDel': { const t = findTask($('#form').dataset.id); if (t && confirm('ลบงานนี้?')) { deleteTask(t); closeModal(); } break; }
    case 'openRem': openRemPopup(); break;
    case 'closeRem': closeRem(); break;
    case 'saveRem': $('#f_rem').value = $('#r_custom')?.value || ''; updateRemBtn(); closeRem(); break;
    case 'close': closeModal(); break;
    case 'sync': syncAll(true); break;
    case 'openAi': openAiCapture(true); break;
    case 'goAiSet': closeModal(); view = 'settings'; render(); setTimeout(() => $('#s_aiKey')?.focus(), 80); break;
    case 'aiPreset': {
      const p = AI_PRESETS[id];
      if (p) { $('#s_aiUrl').value = p.url; $('#s_aiModel').value = p.model; toast(`ตั้งค่า ${id} แล้ว อย่าลืมกดบันทึก`); }
      break;
    }
    case 'sendJa': sendFormTaskToJobAssign(); break;
    case 'saveJa':
      Object.assign(settings, { jaUrl: ($('#s_jaUrl')?.value || '').trim().replace(/\/+$/, ''), jaKey: ($('#s_jaKey')?.value || '').trim() });
      saveSettings(); toast('บันทึกตั้งค่า JobAssig แล้ว'); break;
    case 'testJa': {
      const msg = $('#jaTestMsg'); msg.textContent = 'กำลังทดสอบ…';
      const tmp = { jaUrl: settings.jaUrl, jaKey: settings.jaKey };
      settings.jaUrl = ($('#s_jaUrl')?.value || '').trim().replace(/\/+$/, '');
      settings.jaKey = ($('#s_jaKey')?.value || '').trim();
      try {
        const j = await jaFetch('/api/external/tasks', { method: 'GET' });
        msg.textContent = `✅ เชื่อมต่อได้: พบพนักงาน ${(j.members || []).length} คน, หมวดหมู่ ${(j.categories || []).length} หมวด`;
      } catch (err) { msg.textContent = '❌ ' + err.message; }
      Object.assign(settings, tmp); break;
    }
    case 'saveAi':
      Object.assign(settings, {
        aiProvider: $('#s_aiProvider').value,
        aiModel: $('#s_aiModel').value.trim() || 'gemini-3.5-flash-lite',
        aiUrl: ($('#s_aiUrl')?.value || '').trim(),
        aiKey: $('#s_aiKey').value.trim(),
      });
      saveSettings(); toast('บันทึกตั้งค่า AI แล้ว'); break;
    case 'saveSet':
      Object.assign(settings, { repo: $('#s_repo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, ''), branch: $('#s_branch').value.trim() || 'main', folder: $('#s_folder').value.trim(), token: $('#s_token').value.trim() });
      saveSettings(); toast('บันทึกการตั้งค่าแล้ว'); updateStatus(); if (canSync()) syncAll(true); break;
    case 'test': {
      const msg = $('#testMsg'); msg.textContent = 'กำลังทดสอบ…';
      const tmp = settings; settings = { ...settings, repo: $('#s_repo').value.trim(), token: $('#s_token').value.trim(), branch: $('#s_branch').value.trim() || 'main' };
      try {
        const r = await fetch(apiBase(), { headers: headers() });
        if (!r.ok) throw httpErr(r, 'เชื่อมต่อ');
        const j = await r.json();
        msg.textContent = `✅ เชื่อมต่อได้: ${j.full_name}${j.permissions && !j.permissions.push ? ' (แต่ไม่มีสิทธิ์เขียน!)' : ''}`;
      } catch (err) { msg.textContent = '❌ ' + err.message; }
      settings = tmp; break;
    }
    case 'pushOn': pushOn(); break;
    case 'pushTest': pushTest(); break;
    case 'copy': await copyText(store[id].text); toast('คัดลอกแล้ว'); break;
    case 'dl': download(fileOf(id).name, store[id].text); break;
    case 'dlAll': FILES.forEach((f, i) => setTimeout(() => download(f.name, store[f.key].text), i * 400)); break;
    case 'reset':
      if (confirm('ล้างข้อมูลและ Token ในเครื่องนี้ทั้งหมด? (งานที่ยังไม่ซิงก์จะหาย)')) { localStorage.clear(); location.reload(); }
      break;
  }
});
document.addEventListener('input', e => {
  if (e.target.id === 'q') { flt.q = e.target.value; $('#results').innerHTML = searchResults(); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'fp') { flt.person = e.target.value; $('#results').innerHTML = searchResults(); }
  if (e.target.id === 'fr') { flt.pri = e.target.value; $('#results').innerHTML = searchResults(); }
  if (e.target.id === 's_theme') { settings.theme = e.target.value; saveSettings(); applyTheme(); }
  if (e.target.id === 's_aiProvider') {
    const isOai = e.target.value === 'openai';
    $('#aiUrlWrap').style.display = isOai ? '' : 'none';
    if (!isOai && !$('#s_aiModel').value.includes('gemini')) $('#s_aiModel').value = 'gemini-3.5-flash-lite';
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { $('#rmodal').classList.contains('open') ? closeRem() : closeModal(); } });
addEventListener('online', () => { updateStatus(); syncAll(false); });
addEventListener('offline', updateStatus);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); syncAll(false); } });
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);

/* ---------- Boot ---------- */
applyTheme(); render(); updateStatus(); syncAll(false);
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('service-worker.js').catch(() => { }));

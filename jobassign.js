'use strict';
/* ส่งและอัปเดตงานจาก ToDo Sync <-> JobAssig_Obsidian (Next.js + Supabase) */

const JA_PRI_MAP = { 'สูง': 'high', 'กลาง': 'medium', 'ต่ำ': 'low' };
const JA_TAG_RE = /\[JobAssig(?::([0-9a-f-]+))?\]/i;

function parseJaTag(note) {
  const m = String(note || '').match(JA_TAG_RE);
  return { linked: !!m, id: (m && m[1]) || null };
}
function stripJaTag(note) {
  return String(note || '').replace(/\s*\[JobAssig(?::[0-9a-f-]+)?\]/gi, '').trim();
}
function withJaTag(note, id) {
  const clean = stripJaTag(note);
  const tag = id ? `[JobAssig:${id}]` : '[JobAssig]';
  return clean ? `${clean} ${tag}` : tag;
}

async function jaFetch(path, opt = {}) {
  const base = (settings.jaUrl || '').trim().replace(/\/+$/, '');
  const key = (settings.jaKey || '').trim();
  if (!base || !key) throw new Error('ยังไม่ได้ตั้งค่า URL หรือ API Key ของ JobAssig ในหน้า ตั้งค่า');
  const r = await fetch(`${base}${path}`, {
    ...opt,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(opt.headers || {}),
    },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `JobAssig ตอบ ${r.status}`);
  return j;
}

function matchMembers(personStr, members) {
  const tokens = String(personStr || '')
    .split(/[,/、]+/)
    .map(s => s.trim())
    .filter(Boolean);
  if (!tokens.length) return { matchedIds: [], unmatched: [], ambiguous: [] };

  const matchedIds = [];
  const unmatched = [];
  const ambiguous = [];

  for (const tok of tokens) {
    const low = tok.toLowerCase();
    let hits = members.filter(m => (m.full_name || '').trim().toLowerCase() === low);
    if (!hits.length) {
      hits = members.filter(m => (m.full_name || '').toLowerCase().includes(low));
    }
    if (hits.length === 1) {
      if (!matchedIds.includes(hits[0].id)) matchedIds.push(hits[0].id);
    } else if (hits.length > 1) {
      ambiguous.push(tok);
    } else {
      unmatched.push(tok);
    }
  }
  return { matchedIds, unmatched, ambiguous };
}

function markTaskSentToJobAssign(t, formData, taskId, assigneeNames) {
  const updated = {
    title: formData.title,
    due: formData.due,
    pri: formData.pri,
    person: formData.person || (assigneeNames || []).join(', '),
    remind: formData.remind,
    note: withJaTag(formData.note, taskId),
  };
  editTask(t, formData.cat, updated);
}

async function submitToJobAssign(t, formData, payload, mode = 'create', existingId = null, oldTitle = '') {
  if (mode === 'update') {
    const res = await jaFetch('/api/external/tasks', {
      method: 'PATCH',
      body: JSON.stringify({
        id: existingId,
        old_title: oldTitle || t.title,
        title: payload.title,
        description: stripJaTag(payload.description),
        difficulty: payload.difficulty,
        due_date: payload.due_date,
        ...(payload.category_id !== undefined ? { category_id: payload.category_id } : {}),
        assignee_ids: payload.assignee_ids,
      }),
    });
    // อัปเดต tag ให้มี UUID เก็บไว้ด้วย (กรณีงานเก่าที่มีแค่ [JobAssig])
    if (res.id && parseJaTag(formData.note).id !== res.id) {
      const curTask = tasksOf(formData.cat).find(x => x.title === formData.title) || t;
      if (curTask) markTaskSentToJobAssign(curTask, formData, res.id, res.assignees || []);
    }
    closeModal();
    toast(`🔄 อัปเดตงานใน JobAssig แล้ว${res.notified ? ' (แจ้งเตือนพนักงานแล้ว)' : ''}`);
    return;
  }

  const res = await jaFetch('/api/external/tasks', {
    method: 'POST',
    body: JSON.stringify({
      title: payload.title,
      description: stripJaTag(payload.description),
      difficulty: payload.difficulty,
      due_date: payload.due_date,
      category_id: payload.category_id || null,
      assignee_ids: payload.assignee_ids,
      notify: true,
    }),
  });
  markTaskSentToJobAssign(t, formData, res.id, res.assignees || []);
  closeModal();
  toast(res.duplicate
    ? `ℹ️ งานนี้มีอยู่ใน JobAssig แล้ว — อัปเดตงานเดิมแทน (ไม่สร้างซ้ำ)`
    : `✅ ส่งไป JobAssig ให้ ${(res.assignees || []).join(', ')} แล้ว`);
}

function openJaPicker(t, formData, meta, reason, preSelectedIds, mode = 'create', existingId = null, oldTitle = '') {
  const members = meta.members || [];
  const categories = meta.categories || [];
  const selected = new Set(preSelectedIds || []);
  const diff = JA_PRI_MAP[formData.pri] || 'medium';
  const due = formData.due || today();
  const isUpd = mode === 'update';

  $('#rmodal').innerHTML = `<div class="popup ja-pop" id="jaPop">
    <h3>${isUpd ? '🔄 เลือกผู้รับมอบหมายใหม่ (JobAssig)' : '📤 เลือกผู้รับมอบหมาย (JobAssig)'}</h3>
    <p class="hint" style="margin:0 0 10px;color:var(--amber)">${esc(reason)}</p>
    <div class="ja-members">
      ${members.length
        ? members.map(m => `<label class="ja-mem"><input type="checkbox" value="${esc(m.id)}" ${selected.has(m.id) ? 'checked' : ''}><span>${esc(m.full_name)}</span>${m.role !== 'member' ? `<small>${m.role === 'admin' ? 'หัวหน้า' : 'รองฯ'}</small>` : ''}</label>`).join('')
        : '<p class="hint">ไม่พบรายชื่อพนักงานใน JobAssig</p>'}
    </div>
    <div class="row" style="margin-top:10px">
      <div><label class="f" style="margin-top:0">หมวดหมู่ JobAssig</label>
        <select id="ja_cat"><option value="">${isUpd ? 'คงหมวดหมู่เดิม' : 'ไม่ระบุ'}</option>${categories.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>
      </div>
      <div><label class="f" style="margin-top:0">ระดับความยาก</label>
        <select id="ja_diff"><option value="low" ${diff === 'low' ? 'selected' : ''}>ต่ำ</option><option value="medium" ${diff === 'medium' ? 'selected' : ''}>กลาง</option><option value="high" ${diff === 'high' ? 'selected' : ''}>สูง</option></select>
      </div>
    </div>
    <label class="f">กำหนดส่ง</label>
    <input type="date" id="ja_due" value="${esc(due)}">
    <p class="hint" id="jaErr" style="color:var(--red)"></p>
    <div class="acts">
      <button type="button" class="btn sec2" data-act="closeRem">ยกเลิก</button>
      <button type="button" class="btn" id="jaConfirmBtn">${isUpd ? '🔄 ยืนยันอัปเดต JobAssig' : '📤 ยืนยันส่งงาน'}</button>
    </div>
  </div>`;
  $('#rmodal').classList.add('open');

  $('#jaConfirmBtn').onclick = async () => {
    const ids = [...$('#jaPop').querySelectorAll('input[type=checkbox]:checked')].map(el => el.value);
    const errEl = $('#jaErr');
    errEl.textContent = '';
    if (!ids.length) { errEl.textContent = 'กรุณาเลือกผู้รับมอบหมายอย่างน้อย 1 คน'; return; }
    const btn = $('#jaConfirmBtn');
    btn.disabled = true; btn.textContent = '⏳ กำลังส่ง…';
    try {
      const catVal = $('#ja_cat').value;
      await submitToJobAssign(
        t,
        formData,
        {
          title: formData.title,
          description: formData.note,
          difficulty: $('#ja_diff').value,
          due_date: $('#ja_due').value || today(),
          ...(isUpd ? (catVal ? { category_id: catVal } : {}) : { category_id: catVal || null }),
          assignee_ids: ids,
        },
        mode,
        existingId,
        oldTitle
      );
    } catch (e) {
      errEl.textContent = '❌ ' + (e.message || 'ส่งงานไม่สำเร็จ');
      btn.disabled = false; btn.textContent = isUpd ? '🔄 ยืนยันอัปเดต JobAssig' : '📤 ยืนยันส่งงาน';
    }
  };
}

async function syncEditedTaskToJobAssign(oldTask, newCat, newData) {
  const tag = parseJaTag(newData.note);
  if (!tag.linked || !settings.jaUrl || !settings.jaKey) return;
  const formData = { ...newData, cat: newCat };
  try {
    const meta = await jaFetch('/api/external/tasks', { method: 'GET' });
    const members = meta.members || [];
    const { matchedIds, unmatched, ambiguous } = matchMembers(formData.person, members);

    if (matchedIds.length > 0 && unmatched.length === 0 && ambiguous.length === 0) {
      await submitToJobAssign(
        oldTask,
        formData,
        {
          title: formData.title,
          description: formData.note,
          difficulty: JA_PRI_MAP[formData.pri] || 'medium',
          due_date: formData.due || today(),
          assignee_ids: matchedIds,
        },
        'update',
        tag.id,
        oldTask.title
      );
    } else {
      const reasons = [];
      if (!formData.person) reasons.push('ยังไม่ได้ระบุชื่อผู้รับมอบหมาย');
      if (unmatched.length) reasons.push(`ไม่พบชื่อ "${unmatched.join(', ')}" ใน JobAssig`);
      if (ambiguous.length) reasons.push(`ชื่อ "${ambiguous.join(', ')}" ตรงกับพนักงานหลายคน`);
      openJaPicker(oldTask, formData, meta, reasons.join(' • ') + ' — เลือกผู้รับมอบหมายเพื่ออัปเดตใน JobAssig', matchedIds, 'update', tag.id, oldTask.title);
    }
  } catch (e) {
    toast('⚠️ บันทึกใน ToDo แล้ว แต่อัปเดต JobAssig ไม่สำเร็จ: ' + (e.message || ''));
  }
}

async function sendFormTaskToJobAssign() {
  const form = $('#form');
  if (!form || !form.dataset.id) return;
  const t = findTask(form.dataset.id);
  if (!t) return;

  const formData = {
    title: $('#f_title').value.trim(),
    cat: $('#f_cat').value,
    due: $('#f_due').value,
    pri: form.pri.value || 'กลาง',
    person: $('#f_person').value.trim(),
    remind: $('#f_rem').value,
    note: $('#f_note').value.trim(),
  };
  if (!formData.title) return toast('กรุณากรอกชื่องานก่อน');

  if (!settings.jaUrl || !settings.jaKey) {
    toast('กรุณาตั้งค่า URL และ API Key ของ JobAssig ในหน้า ตั้งค่า ก่อน');
    return;
  }

  const tag = parseJaTag(formData.note);
  const mode = tag.linked ? 'update' : 'create';
  const btn = $('#jaSendBtn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ กำลังตรวจสอบรายชื่อ…'; }
  try {
    const meta = await jaFetch('/api/external/tasks', { method: 'GET' });
    const members = meta.members || [];
    const { matchedIds, unmatched, ambiguous } = matchMembers(formData.person, members);

    if (matchedIds.length > 0 && unmatched.length === 0 && ambiguous.length === 0) {
      if (btn) btn.textContent = mode === 'update' ? '⏳ กำลังอัปเดต JobAssig…' : '⏳ กำลังส่งไป JobAssig…';
      await submitToJobAssign(
        t,
        formData,
        {
          title: formData.title,
          description: formData.note,
          difficulty: JA_PRI_MAP[formData.pri] || 'medium',
          due_date: formData.due || today(),
          ...(mode === 'create' ? { category_id: null } : {}),
          assignee_ids: matchedIds,
        },
        mode,
        tag.id,
        t.title
      );
    } else {
      const reasons = [];
      if (!formData.person) reasons.push('ยังไม่ได้ระบุชื่อผู้รับมอบหมายในงานนี้');
      if (unmatched.length) reasons.push(`ไม่พบชื่อ "${unmatched.join(', ')}" ใน JobAssig`);
      if (ambiguous.length) reasons.push(`ชื่อ "${ambiguous.join(', ')}" ตรงกับพนักงานหลายคน`);
      openJaPicker(t, formData, meta, reasons.join(' • ') + ' — กรุณาเลือกผู้รับมอบหมายด้านล่าง', matchedIds, mode, tag.id, t.title);
    }
  } catch (e) {
    toast('❌ ' + (e.message || 'เชื่อมต่อ JobAssig ไม่สำเร็จ'));
  } finally {
    if ($('#jaSendBtn')) {
      $('#jaSendBtn').disabled = false;
      $('#jaSendBtn').textContent = mode === 'update' ? '🔄 อัปเดตไป JobAssig' : '📤 ส่งไป JobAssig';
    }
  }
}

'use strict';
/* ส่งงานจาก ToDo Sync ไปสร้างงานมอบหมายใน JobAssig_Obsidian (Next.js + Supabase) */

const JA_PRI_MAP = { 'สูง': 'high', 'กลาง': 'medium', 'ต่ำ': 'low' };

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
    // 1. ตรงชื่อเต็มเป๊ะ (ไม่สนตัวพิมพ์เล็ก/ใหญ่)
    let hits = members.filter(m => (m.full_name || '').trim().toLowerCase() === low);
    // 2. ถ้าไม่ตรงเป๊ะ ลองหาแบบมีคำนี้อยู่ในชื่อ (เฉพาะกรณีเจอคนเดียวเท่านั้น)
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

function markTaskSentToJobAssign(t, formData, assigneeNames) {
  const tag = '[JobAssig]';
  let note = (formData.note || '').trim();
  if (!note.includes(tag)) note = note ? `${note} ${tag}` : tag;
  const updated = {
    title: formData.title,
    due: formData.due,
    pri: formData.pri,
    person: formData.person || assigneeNames.join(', '),
    remind: formData.remind,
    note,
  };
  editTask(t, formData.cat, updated);
}

async function submitToJobAssign(t, formData, payload) {
  const res = await jaFetch('/api/external/tasks', {
    method: 'POST',
    body: JSON.stringify({
      title: payload.title,
      description: payload.description,
      difficulty: payload.difficulty,
      due_date: payload.due_date,
      category_id: payload.category_id || null,
      assignee_ids: payload.assignee_ids,
      notify: true,
    }),
  });
  markTaskSentToJobAssign(t, formData, res.assignees || []);
  closeModal();
  toast(`✅ ส่งไป JobAssig ให้ ${(res.assignees || []).join(', ')} แล้ว`);
}

function openJaPicker(t, formData, meta, reason, preSelectedIds) {
  const members = meta.members || [];
  const categories = meta.categories || [];
  const selected = new Set(preSelectedIds || []);
  const diff = JA_PRI_MAP[formData.pri] || 'medium';
  const due = formData.due || today();

  $('#rmodal').innerHTML = `<div class="popup ja-pop" id="jaPop">
    <h3>📤 เลือกผู้รับมอบหมาย (JobAssig)</h3>
    <p class="hint" style="margin:0 0 10px;color:var(--amber)">${esc(reason)}</p>
    <div class="ja-members">
      ${members.length
        ? members.map(m => `<label class="ja-mem"><input type="checkbox" value="${esc(m.id)}" ${selected.has(m.id) ? 'checked' : ''}><span>${esc(m.full_name)}</span>${m.role !== 'member' ? `<small>${m.role === 'admin' ? 'หัวหน้า' : 'รองฯ'}</small>` : ''}</label>`).join('')
        : '<p class="hint">ไม่พบรายชื่อพนักงานใน JobAssig</p>'}
    </div>
    <div class="row" style="margin-top:10px">
      <div><label class="f" style="margin-top:0">หมวดหมู่ JobAssig</label>
        <select id="ja_cat"><option value="">ไม่ระบุ</option>${categories.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>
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
      <button type="button" class="btn" id="jaConfirmBtn">📤 ยืนยันส่งงาน</button>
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
      await submitToJobAssign(t, formData, {
        title: formData.title,
        description: formData.note,
        difficulty: $('#ja_diff').value,
        due_date: $('#ja_due').value || today(),
        category_id: $('#ja_cat').value || null,
        assignee_ids: ids,
      });
    } catch (e) {
      errEl.textContent = '❌ ' + (e.message || 'ส่งงานไม่สำเร็จ');
      btn.disabled = false; btn.textContent = '📤 ยืนยันส่งงาน';
    }
  };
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

  const btn = $('#jaSendBtn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ กำลังตรวจสอบรายชื่อ…'; }
  try {
    const meta = await jaFetch('/api/external/tasks', { method: 'GET' });
    const members = meta.members || [];
    const { matchedIds, unmatched, ambiguous } = matchMembers(formData.person, members);

    if (matchedIds.length > 0 && unmatched.length === 0 && ambiguous.length === 0) {
      if (btn) btn.textContent = '⏳ กำลังส่งไป JobAssig…';
      await submitToJobAssign(t, formData, {
        title: formData.title,
        description: formData.note,
        difficulty: JA_PRI_MAP[formData.pri] || 'medium',
        due_date: formData.due || today(),
        category_id: null,
        assignee_ids: matchedIds,
      });
    } else {
      const reasons = [];
      if (!formData.person) reasons.push('ยังไม่ได้ระบุชื่อผู้รับมอบหมายในงานนี้');
      if (unmatched.length) reasons.push(`ไม่พบชื่อ "${unmatched.join(', ')}" ใน JobAssig`);
      if (ambiguous.length) reasons.push(`ชื่อ "${ambiguous.join(', ')}" ตรงกับพนักงานหลายคน`);
      openJaPicker(t, formData, meta, reasons.join(' • ') + ' — กรุณาเลือกผู้รับมอบหมายด้านล่าง', matchedIds);
    }
  } catch (e) {
    toast('❌ ' + (e.message || 'เชื่อมต่อ JobAssig ไม่สำเร็จ'));
  } finally {
    if ($('#jaSendBtn')) { $('#jaSendBtn').disabled = false; $('#jaSendBtn').textContent = '📤 ส่งไป JobAssig'; }
  }
}

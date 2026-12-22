'use strict';
/* AI Quick Capture: อ่านข้อความ + รูปภาพ (หลายรูป, Ctrl+V) ด้วย Gemini หรือ OpenAI-compatible แล้วสรุปเป็นรายการงาน ToDo */

const AI_PRESETS = {
  openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', model: 'google/gemma-3-27b-it:free' },
  groq:       { url: 'https://api.groq.com/openai/v1/chat/completions', model: 'meta-llama/llama-4-scout-17b-16e-instruct' },
  github:     { url: 'https://models.inference.ai.azure.com/chat/completions', model: 'gpt-4o-mini' },
};

let aiImgs = [];      // [{ dataUrl, mime, b64 }]
let aiRawText = '';   // preserve text when switching back from review
let aiDrafts = [];    // extracted task drafts
let aiBusy = false;

/* ---------- Image Resize / Compress (max 1280px, JPEG 80%) ---------- */
function compressImg(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('อ่านไฟล์รูปไม่สำเร็จ'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ไฟล์รูปไม่ถูกต้อง'));
      img.onload = () => {
        const maxW = 1280;
        let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        const dataUrl = cv.toDataURL('image/jpeg', 0.8);
        resolve({ dataUrl, mime: 'image/jpeg', b64: dataUrl.split(',')[1] });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function addAiFiles(fileList) {
  const files = [...(fileList || [])].filter(f => f && f.type && f.type.startsWith('image/'));
  if (!files.length) return;
  for (const f of files) {
    if (aiImgs.length >= 8) { toast('แนบได้สูงสุด 8 รูปต่อครั้ง'); break; }
    try { aiImgs.push(await compressImg(f)); } catch (e) { toast(e.message); }
  }
  renderAiThumbs();
}

function renderAiThumbs() {
  const box = $('#ai_imgs');
  if (!box) return;
  box.innerHTML = aiImgs.map((im, i) => `<div class="ai-thumb"><img src="${im.dataUrl}" alt=""><button type="button" data-ai-rm="${i}" aria-label="ลบรูป">✕</button></div>`).join('');
}

/* ---------- Modal: Input Step ---------- */
function openAiCapture(reset = true) {
  if (reset) { aiImgs = []; aiRawText = ''; aiDrafts = []; }
  const hasKey = !!(settings.aiKey || '').trim();
  const modelLabel = `${settings.aiProvider === 'openai' ? 'OpenAI-compatible' : 'Gemini'} • ${settings.aiModel || 'gemini-3.5-flash-lite'}`;
  $('#modal').innerHTML = `<div class="sheet ai-sheet" id="aiBox">
    <div class="ai-head"><h2>✨ AI จดงานด่วน</h2><span class="chip">${esc(modelLabel)}</span></div>
    ${!hasKey ? `<p class="hint" style="color:var(--red);margin-top:0">⚠️ ยังไม่ได้ใส่ AI API Key — <button type="button" class="link-btn" data-act="goAiSet">ไปตั้งค่าตอนนี้</button></p>` : ''}
    <label class="f">ข้อความดิบ / แชท / รายละเอียดงาน</label>
    <textarea id="ai_txt" rows="4" placeholder="พิมพ์ข้อความ หรือวางแชทที่นี่ (กด Ctrl+V เพื่อวางรูปได้ทันที)...">${esc(aiRawText)}</textarea>
    <div class="ai-tools">
      <button type="button" class="btn sm sec2" id="aiPickBtn">🖼️ เลือกรูป</button>
      <button type="button" class="btn sm sec2" id="aiCamBtn">📷 ถ่ายภาพ</button>
      <input type="file" id="ai_file" accept="image/*" multiple hidden>
      <input type="file" id="ai_cam" accept="image/*" capture="environment" hidden>
    </div>
    <p class="hint">รองรับหลายรูป • วางรูปด้วย Ctrl+V ได้ • รูปใช้ให้ AI อ่านเท่านั้น (ไม่บันทึกลง GitHub)</p>
    <div class="ai-thumbs" id="ai_imgs"></div>
    <p class="hint" id="aiErr" style="color:var(--red)"></p>
    <div class="acts">
      <button type="button" class="btn sec2" data-act="close">ยกเลิก</button>
      <button type="button" class="btn" id="aiRunBtn">✨ ให้ AI สรุปเป็นงาน ToDo</button>
    </div>
  </div>`;
  $('#modal').classList.add('open');
  renderAiThumbs();

  const box = $('#aiBox');
  $('#aiPickBtn').onclick = () => $('#ai_file').click();
  $('#aiCamBtn').onclick = () => $('#ai_cam').click();
  $('#ai_file').onchange = e => { addAiFiles(e.target.files); e.target.value = ''; };
  $('#ai_cam').onchange = e => { addAiFiles(e.target.files); e.target.value = ''; };
  $('#aiRunBtn').onclick = runAiExtract;
  box.onclick = e => {
    const rm = e.target.closest('[data-ai-rm]');
    if (rm) { aiImgs.splice(+rm.dataset.aiRm, 1); renderAiThumbs(); }
  };
  box.addEventListener('paste', e => {
    const items = [...(e.clipboardData?.items || [])].filter(it => it.type.startsWith('image/')).map(it => it.getAsFile()).filter(Boolean);
    if (items.length) { e.preventDefault(); addAiFiles(items); toast(`วางรูปแล้ว ${items.length} รูป`); }
  });
  setTimeout(() => $('#ai_txt')?.focus(), 50);
}

/* ---------- Prompt & API Calls ---------- */
function buildAiSystemPrompt() {
  const d = new Date(), td = today();
  const dow = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'][d.getDay()];
  const cats = ACTIVE.map(f => `- "${f.key}": ${f.label} (${f.desc})`).join('\n');
  return `คุณคือผู้ช่วยสกัดรายการงาน (ToDo) ภาษาไทยสำหรับ Obsidian
วันนี้คือวัน${dow}ที่ ${td} (พ.ศ. ${d.getFullYear() + 543})

หน้าที่:
อ่านข้อความและ/หรือรูปภาพที่ผู้ใช้ส่งมา (เช่น แชทไลน์, Telegram, ใบงาน, บิล, ตาราง, สไลด์ประชุม) แล้วสรุปออกมาเป็นรายการงาน ToDo ที่ชัดเจน กระชับ อ่านง่าย (อาจมี 1 งาน หรือหลายงานตามเนื้อหาจริง)

หมวดหมู่ที่ใช้ได้ (เลือกคีย์ภาษาอังกฤษที่ตรงที่สุด):
${cats}

กติกา:
- "title": ชื่องานภาษาไทยกระชับ ชัดเจน (ห้ามมีเครื่องหมาย |)
- "category": หนึ่งใน inbox, urgent, main, meet, life, routine (ถ้าไม่แน่ใจใช้ "inbox")
- "due": วันที่ครบกำหนด ค.ศ. รูปแบบ "YYYY-MM-DD" (แปลงคำว่า พรุ่งนี้/วันพฤหัส/สิ้นเดือน จากวันนี้ ${td} เสมอ ถ้าไม่มีกำหนดใส่ "")
- "pri": ความเร่งด่วน "สูง", "กลาง", หรือ "ต่ำ" (ค่าเริ่มต้น "กลาง")
- "person": ชื่อผู้เกี่ยวข้องหรือหน่วยงาน (ถ้าไม่มีใส่ "")
- "remind": เวลาเตือน ค.ศ. รูปแบบ "YYYY-MM-DD HH:mm" เฉพาะเมื่อระบุเวลาชัดเจนในข้อมูล (ถ้าไม่มีใส่ "")
- "note": รายละเอียดสำคัญเพิ่มเติม เช่น เลขที่เอกสาร ยอดเงิน จุดสังเกต (ห้ามขึ้นบรรทัดใหม่ ห้ามมี | ถ้าไม่มีใส่ "")

ตอบกลับเป็น JSON เท่านั้นตามรูปแบบ:
{"tasks":[{"title":"...","category":"main","due":"YYYY-MM-DD","pri":"กลาง","person":"","remind":"","note":""}]}`;
}

function parseAiJson(raw) {
  let s = String(raw || '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const first = s.indexOf('{'), last = s.lastIndexOf('}');
  if (first >= 0 && last > first) s = s.slice(first, last + 1);
  const obj = JSON.parse(s);
  const list = Array.isArray(obj) ? obj : Array.isArray(obj.tasks) ? obj.tasks : [];
  const validCats = new Set(ACTIVE.map(f => f.key));
  return list.map(t => ({
    checked: true,
    title: String(t.title || '').trim(),
    category: validCats.has(t.category) ? t.category : 'inbox',
    due: /^\d{4}-\d{2}-\d{2}$/.test(String(t.due || '')) ? t.due : '',
    pri: PRI.includes(t.pri) ? t.pri : 'กลาง',
    person: String(t.person || '').trim(),
    remind: /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/.test(String(t.remind || '')) ? String(t.remind).replace('T', ' ') : '',
    note: String(t.note || '').replace(/\s*[\r\n]+\s*/g, ' ').trim(),
  })).filter(t => t.title);
}

async function callGemini(text, imgs) {
  const model = (settings.aiModel || 'gemini-3.5-flash-lite').trim();
  const key = settings.aiKey.trim();
  const parts = [];
  if (text) parts.push({ text });
  else parts.push({ text: 'ช่วยอ่านรูปภาพนี้และสรุปเป็นรายการงาน ToDo ตามกติกา' });
  imgs.forEach(im => parts.push({ inlineData: { mimeType: im.mime, data: im.b64 } }));

  const schema = {
    type: 'OBJECT',
    properties: {
      tasks: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            title: { type: 'STRING' },
            category: { type: 'STRING', enum: ACTIVE.map(f => f.key) },
            due: { type: 'STRING' },
            pri: { type: 'STRING', enum: PRI },
            person: { type: 'STRING' },
            remind: { type: 'STRING' },
            note: { type: 'STRING' },
          },
          required: ['title', 'category', 'pri'],
        },
      },
    },
    required: ['tasks'],
  };

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: buildAiSystemPrompt() }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.2 },
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `Gemini API ล้มเหลว (${r.status})`);
  const out = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  if (!out) throw new Error('AI ไม่ได้ส่งข้อความกลับมา');
  return parseAiJson(out);
}

async function callOpenAICompat(text, imgs) {
  const url = (settings.aiUrl || '').trim();
  const model = (settings.aiModel || '').trim();
  const key = settings.aiKey.trim();
  if (!url || !model) throw new Error('กรุณากรอก Endpoint URL และชื่อ Model ในหน้าตั้งค่า');

  const content = [];
  content.push({ type: 'text', text: text || 'ช่วยอ่านรูปภาพนี้และสรุปเป็นรายการงาน ToDo ตามกติกา' });
  imgs.forEach(im => content.push({ type: 'image_url', image_url: { url: im.dataUrl } }));

  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: buildAiSystemPrompt() },
        { role: 'user', content },
      ],
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || j.message || `AI API ล้มเหลว (${r.status})`);
  const out = j.choices?.[0]?.message?.content || '';
  if (!out) throw new Error('AI ไม่ได้ส่งข้อความกลับมา');
  return parseAiJson(out);
}

async function runAiExtract() {
  if (aiBusy) return;
  const errEl = $('#aiErr');
  errEl.textContent = '';
  aiRawText = ($('#ai_txt')?.value || '').trim();
  if (!settings.aiKey || !settings.aiKey.trim()) {
    errEl.textContent = '❌ กรุณาใส่ AI API Key ในหน้า ตั้งค่า ก่อนใช้งาน';
    return;
  }
  if (!aiRawText && !aiImgs.length) {
    errEl.textContent = 'กรุณาพิมพ์ข้อความหรือแนบรูปภาพอย่างน้อย 1 อย่าง';
    return;
  }

  aiBusy = true;
  const btn = $('#aiRunBtn');
  btn.disabled = true; btn.textContent = '⏳ กำลังให้ AI วิเคราะห์...';
  try {
    const tasks = settings.aiProvider === 'openai'
      ? await callOpenAICompat(aiRawText, aiImgs)
      : await callGemini(aiRawText, aiImgs);
    if (!tasks.length) {
      errEl.textContent = 'AI ไม่พบรายการงานจากข้อมูลที่ส่งมา ลองเพิ่มรายละเอียดอีกนิดครับ';
    } else {
      aiDrafts = tasks;
      renderAiReview();
    }
  } catch (e) {
    errEl.textContent = '❌ ' + (e.message || 'เกิดข้อผิดพลาดในการเรียก AI');
  } finally {
    aiBusy = false;
    if ($('#aiRunBtn')) { $('#aiRunBtn').disabled = false; $('#aiRunBtn').textContent = '✨ ให้ AI สรุปเป็นงาน ToDo'; }
  }
}

/* ---------- Modal: Review & Save Step ---------- */
function renderAiReview() {
  const cards = aiDrafts.map((t, i) => `<div class="ai-rev-card" data-ri="${i}">
    <div class="ai-rev-top">
      <input type="checkbox" class="ai-chk" data-rf="checked" ${t.checked ? 'checked' : ''}>
      <input type="text" data-rf="title" value="${esc(t.title)}" placeholder="ชื่องาน">
    </div>
    <div class="ai-rev-grid">
      <select data-rf="category">${ACTIVE.map(f => `<option value="${f.key}" ${f.key === t.category ? 'selected' : ''}>${f.icon} ${f.label}</option>`).join('')}</select>
      <select data-rf="pri">${PRI.map(p => `<option ${p === t.pri ? 'selected' : ''}>⚡ ${p}</option>`).join('')}</select>
      <input type="date" data-rf="due" value="${esc(t.due)}" title="วันครบกำหนด">
      <input type="text" data-rf="person" value="${esc(t.person)}" placeholder="👤 ผู้เกี่ยวข้อง">
    </div>
    <div class="ai-rev-grid" style="margin-top:6px">
      <input type="datetime-local" data-rf="remind" value="${esc((t.remind || '').replace(' ', 'T'))}" title="⏰ เวลาเตือน">
      <input type="text" data-rf="note" value="${esc(t.note)}" placeholder="📝 หมายเหตุ">
    </div>
  </div>`).join('');

  $('#modal').innerHTML = `<div class="sheet ai-sheet" id="aiRev">
    <div class="ai-head"><h2>✨ ตรวจสอบงานที่ AI สรุป (${aiDrafts.length})</h2></div>
    <p class="hint" style="margin-top:0">แก้ไขหรือติ๊กเลือกเฉพาะงานที่ต้องการ แล้วกดบันทึก</p>
    <div class="ai-rev-list">${cards}</div>
    <div class="acts">
      <button type="button" class="btn sec2" id="aiBackBtn">← แก้ไขข้อมูล</button>
      <button type="button" class="btn" id="aiSaveBtn">💾 บันทึกลง ToDo</button>
    </div>
  </div>`;

  const rev = $('#aiRev');
  const syncSaveLabel = () => {
    const n = aiDrafts.filter(x => x.checked && x.title.trim()).length;
    $('#aiSaveBtn').textContent = `💾 บันทึก ${n} งานลง ToDo`;
    $('#aiSaveBtn').disabled = n === 0;
  };
  syncSaveLabel();

  rev.addEventListener('input', e => {
    const card = e.target.closest('[data-ri]'); if (!card) return;
    const t = aiDrafts[+card.dataset.ri], f = e.target.dataset.rf;
    if (f === 'checked') t.checked = e.target.checked;
    else if (f === 'pri') t.pri = e.target.value.replace(/^⚡\s*/, '');
    else t[f] = e.target.value;
    syncSaveLabel();
  });
  rev.addEventListener('change', e => {
    const card = e.target.closest('[data-ri]'); if (!card) return;
    const t = aiDrafts[+card.dataset.ri], f = e.target.dataset.rf;
    if (f === 'checked') t.checked = e.target.checked;
    else if (f === 'pri') t.pri = e.target.value.replace(/^⚡\s*/, '');
    else t[f] = e.target.value;
    syncSaveLabel();
  });

  $('#aiBackBtn').onclick = () => openAiCapture(false);
  $('#aiSaveBtn').onclick = () => {
    const chosen = aiDrafts.filter(t => t.checked && t.title.trim());
    if (!chosen.length) return;
    chosen.forEach(t => {
      mutate(t.category, L => insertLine(L, fileOf(t.category).heading, fmtTask({
        title: t.title.trim(),
        due: t.due,
        pri: t.pri,
        person: t.person.trim(),
        remind: t.remind,
        note: t.note.trim(),
      })));
    });
    changed();
    closeModal();
    toast(`✅ บันทึก ${chosen.length} งานลง ToDo แล้ว`);
  };
}

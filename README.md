# ToDo Sync — แอปจดงานสไตล์ TickTick ซิงก์ Markdown กับ GitHub (Obsidian)

Web App แบบ PWA ไฟล์เดียวไม่มี Backend (HTML + CSS + JS ล้วน ไม่ต้อง build) อ่าน/เขียนไฟล์ `.md` ในโฟลเดอร์ `ToDo/` ของ GitHub Repo โดยตรง ใช้ร่วมกับ Obsidian และสกิล `obsidian-todo` ได้

## ไฟล์ที่แอปจัดการ (ในโฟลเดอร์ `ToDo/`)
`Inbox.md` · `งานเร่ง.md` · `งานดำเนินการ.md` · `ประชุม.md` · `ส่วนตัวและสวน.md` · `งานประจำ.md` · `เสร็จแล้ว.md`

รูปแบบบรรทัดงาน:
```
- [ ] ชื่องาน | 📅 2026-12-25 | ⚡ สูง | 👤 สมชาย | 📝 หมายเหตุ
```
ติ๊กเสร็จ → ลบออกจากไฟล์เดิม แล้วต่อท้าย `เสร็จแล้ว.md` เป็น `- [x] ชื่องาน | ✅ YYYY-MM-DD`

## 1) สร้าง GitHub Personal Access Token
1. GitHub → รูปโปรไฟล์ → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**
2. **Repository access** → *Only select repositories* → เลือก Repo Obsidian ของคุณ
3. **Permissions → Repository permissions → Contents: Read and write**
4. Generate แล้วคัดลอก Token (`github_pat_...`) — แสดงครั้งเดียว
(ใช้ Classic Token ที่ติ๊ก `repo` ก็ได้)

## 2) Deploy ขึ้น GitHub Pages
1. สร้าง Repo ใหม่ (เช่น `todo-app`) แล้วอัปโหลดไฟล์ทั้งหมดในโฟลเดอร์นี้ (`index.html`, `app.js`, `styles.css`, `manifest.json`, `service-worker.js`, `icons/`) ไว้ที่ root
   > แนะนำให้แยก Repo จาก Vault เพื่อไม่ให้ไฟล์ปะปนกัน (Repo ข้อมูลเป็น Private ได้ ส่วน Repo แอปบน Pages Free ต้องเป็น Public — แอปไม่มี Token/ข้อมูลของคุณฝังอยู่)
2. **Settings → Pages → Build and deployment → Deploy from a branch** → Branch `main` / `/ (root)` → Save
3. รอ 1–2 นาที ได้ลิงก์ `https://<username>.github.io/todo-app/`
(Vercel: Import Repo → Framework "Other" → Deploy ได้เลย)

## 3) ติดตั้งเป็นแอป
- **iPhone/iPad (Safari):** เปิดลิงก์ → ปุ่ม Share → **Add to Home Screen**
- **Android (Chrome):** เมนู ⋮ → **Install app / Add to Home screen**
- **Windows (Edge/Chrome):** ไอคอน Install ในแถบ URL → **Install**

## 4) ตั้งค่าครั้งแรก
เปิดแท็บ **ตั้งค่า** → ใส่ `username/obsidian-vault`, Branch `main`, โฟลเดอร์ `ToDo`, Token → **บันทึก** (กด **ทดสอบ** เพื่อเช็กการเชื่อมต่อ)
Token และค่าตั้งค่าเก็บใน `localStorage` ของแต่ละอุปกรณ์เท่านั้น ต้องกรอกบนทุกอุปกรณ์

## การซิงก์
- ซิงก์อัตโนมัติหลังแก้ไข, เมื่อเปิดแอป และเมื่อกลับมาออนไลน์ (ปุ่ม ⟳ = ซิงก์ทันที)
- ใช้ SHA ของไฟล์ตอน Commit; หากไฟล์บน GitHub เปลี่ยนไปจากอุปกรณ์อื่น/Obsidian จะรวมการแก้ไขแบบรายบรรทัดให้อัตโนมัติแล้วแจ้งเตือน
- ออฟไลน์ใช้งานได้ ข้อมูลรอซิงก์ในเครื่อง
- ยังไม่ใส่ Token = โหมด Local พร้อมปุ่มคัดลอก/ดาวน์โหลด `.md` ในหน้าตั้งค่า

## ข้อควรรู้
- ในแท็บ "วันนี้" แสดงเฉพาะงานที่มี `📅` (ค้างส่ง / วันนี้ / 7 วัน) งานไม่มีกำหนดดูที่แท็บ "หมวดหมู่"
- ติ๊กเสร็จงานใน `งานประจำ.md` จะลบออกจากไฟล์ตามที่ตั้งค่าไว้ (ถ้าต้องการให้งานประจำคงอยู่ ต้องเพิ่มใหม่หรือแก้ภายหลัง)
- หากแก้โค้ดแล้วผู้ใช้ไม่เห็นการเปลี่ยนแปลง ให้เพิ่มเลขเวอร์ชัน `CACHE` ใน `service-worker.js`

# بناء مثبّت الويندوز

المثبّت اللي بيتشحن بيتعمل من مسارين، والاتنين بينتجوا نفس الحاجة:
سيرفر المكتب `office/server.ts` (بيتبني لـ`office/dist/server.cjs`) والواجهة من
`office/`، والغلاف `tauri/src-tauri` بيلمّهم في مثبّت NSIS واحد.

المصدر الرسمي للخطوات هو الوركفلو `.github/workflows/tauri-windows.yml`، واللي
تحت هو نفس خطواته بالترتيب. أي تعديل في البناء يتعمل في الوركفلو والملف ده مع بعض.

## على جهاز ويندوز

المطلوب: ويندوز 10 أو 11 (64-bit)، Node.js 22، Rust (toolchain مستقر)، وإنترنت
وقت البناء.

1. في مجلد `office`:
   ```
   npm ci --no-audit --no-fund
   npm run build
   ```
   لازم يطلع `office/dist/server.cjs`. من غيره الهب ما اتبناش والبناء بيفشل.

2. جهّز الـsidecar والموارد من جذر المستودع (PowerShell):
   - نزّل `node-v22.14.0-win-x64.zip` من nodejs.org وفكّه، وخد `node.exe` وحطه
     `tauri/src-tauri/binaries/node-x86_64-pc-windows-msvc.exe`.
   - انسخ `office/dist/*` كلها إلى `tauri/src-tauri/resources/dist`.
   - انسخ `office/electron/*.cjs` إلى `tauri/src-tauri/resources/electron`
     (سكربتات النسخة الاحتياطية والاستعادة، بيشغّلها الـsidecar).
   - انسخ `office/dist/data/assistant-corpus.json.gz` إلى
     `tauri/src-tauri/resources/data`.

3. في مجلد `tauri/src-tauri`:
   ```
   npx --yes @tauri-apps/cli@^2 build
   ```
   الناتج في `target/release/bundle/nsis`، والاسم اللي بيشوفه صاحب المكتب:
   `Legal AI Pro M-<الإصدار> x64-setup.exe`.

## على GitHub Actions

شغّل وركفلو `tauri-windows.yml` على الفرع المطلوب، وهو بيعمل الخطوات دي كلها
وينشر المثبّت في الإصدار. مش محتاج جهاز ويندوز محلي.

## أندرويد

`android-test-apk.yml` بيبني APK تجريبي موقّع بمفتاح debug. الـAPK للتوزيع
(release) محتاج مفاتيح التوقيع الأربعة في أسرار المستودع، ودي مش موجودة هنا.

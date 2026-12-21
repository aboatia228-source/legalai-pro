# تقرير الحزمة النهائية — بوابات مسار الـAPK الموقّع

> **مين عمل إيه:** **المهندس** (الوكيل) نفّذ اختبارات الشجرة اللي في القسم (١)، فكل رقم فيها **مُبلَّغ عنه** من المهندس. و**المستخدم** تحقق بنفسه من سلامة بصمات الحزمة (`sha256sum -c` على 666 ملف). الحاجتين منفصلين: تحقق الحزمة ≠ اختبار الكود.
>
> **مفيش بناء APK ومفيش تشغيل GitHub Actions في أي مرحلة.** اللي ما اتنفّذش مكتوب «لم يُختبر»، مش «متوقع ينجح».

- الريبو: `aboatia228-source/legalai-pro`
- الأساس: `174ed3942ddcd1e99cff19536f141de559ebe021`
- الشجرة المطبّقة: `4d09203877377e060618a49754087c47e8c3734c` (فرع `review/applied-4d09203`)
- عدد الكوميتات فوق الأساس: **10**
- ملفات `source/`: **664** (الأساس 655 + 9 ملفات جديدة)

## الكوميتات (من الأقدم للأحدث)
```
8839000  ci(android): البوابات تفشل مغلق — فحص الأرقام، مصدر نسخة واحد، وتوقيع إجباري
ef76dee  fix(android): بوابة التوقيع على task graph وstoreFile null-safe، والهارنس يحاكي file(null)
c7de09f  ci(android): حماية الفرع — main مستحيل يبني إصدار، وتحفّظ shred موثّق
a5aa4bc  ci(android): بوابة أرضية الإصدارات (versionCode من جوه الـAPK) + تحويل 14 رقم عربي-هندي
919d95b  fix(ci): تحقق من highestVersionCode والسجلات، بصمة المصدر إلزامية، وحماية الفرع بتفحص ref_type
466d67e  test(ci): كل حالة فشل بتطبع الأمر اللي اتنفّذ فعليًا، والأوامر قابلة لإعادة التنفيذ
91c4035  test(ci): تكامل Gradle حقيقي للتوقيع + حماية فرع التدقيق + شد الأرضية (أعداد آمنة، تكرار، كتابة ذرّية)
52d176e  fix(ci): assetSize إلزامي ومقارَن بالحجم الحي + اختبار انحدار لبلوك التوقيع القديم على Gradle حقيقي
ee5b05e  fix(ci): خطوة SDK تفشل صريح لو sdkmanager فشل، والمدقّق يرفض releaseId مكرر
4d09203  fix(ci): فشل قبول تراخيص SDK يوقف الخطوة كمان، مع اختبار سلوكي
```

### شهادة مطابقة `source/` للشجرة
`source/` جوه الحزمة دي اتحاد من `git archive 4d09203877377e060618a49754087c47e8c3734c` مباشرة، واتفحص بعد التجميع:
```
git_files = 664   disk_files = 664
missing_in_source = 0
extra_in_source   = 0
content_mismatch  = 0     (مقارنة SHA-1 بصيغة blob لكل ملف مع git ls-tree)
EXACT_MATCH = True
```

`source/` = `git archive 4d09203877377e060618a49754087c47e8c3734c`، وعدد ملفاته **664**، وتم التحقق بمقارنة SHA-1 بصيغة blob لكل ملف مع `git ls-tree -r 4d09203877377e060618a49754087c47e8c3734c`.
يعني مفيش ملف زايد جوه `source/`، ومفيش ملف ناقص، ومفيش ملف اتغيّر محتواه.


---

# ١) اختبار محلي نفّذته أنا

الأمر الواحد اللي بيشغّل كل حاجة (تفاصيله في `REPRODUCE.md`):

```bash
node scripts/tests/verify-android-workflow-gates.test.mjs
```

النتيجة على الشجرة بعد التصحيحات الأخيرة: **ALL PASS، exit=0**، وفيه **76 سطر PASS** و**49 أمر تنفيذ** مطبوع بـ`RUN` و**صفر FAIL**. والتشغيل الجزئي (من غير متغيرات البيئة) بيدي **56 PASS و30 RUN و3 SKIP**، وده موصوف في `REPRODUCE.md`.

| المجموعة | نوع الاختبار (موسوم) | عدد الحالات |
|---|---|---|
| بوابة فحص الأرقام | **تنفيذ فعلي** (سكربت الخطوة + `node` مزيّف) | 2 |
| تجهيز Android SDK | **تنفيذ فعلي** (سكربت الخطوة + `sdkmanager` مزيّف) | 3 |
| حماية الفرع | **تنفيذ فعلي** (سكربت الخطوة + `REF_NAME`/`REF_TYPE`) | 7 |
| مصدر النسخة | **تنفيذ فعلي** (سكربت الخطوة + حقن مدخلات) | 1 |
| توقيع (closure) | **تنفيذ فعلي للclosure على Groovy** (مش Gradle) | 7 |
| توقيع (Gradle حقيقي) | **تنفيذ تكامل** | 5 + حالة انحدار |
| أرضية الإصدارات | تنفيذ فعلي (البوابة/المدقّق على مدخلات معدّلة) | 17 |
| بصمة الشهادة | **فحص نصي** (مش تنفيذ) | 3 |
| `\|\| true` / `continue-on-error` / وجود خطوات | **فحص نصي** | 6 |

### الفرق بين نوعَي اختبار التوقيع
| الملف | النوع | إيه اللي بيتنفّذ فعلًا |
|---|---|---|
| `scripts/tests/signing-gate.harness.groovy` | **اختبار وحدة على الـclosure** | بلوك `signingConfigs` الحقيقي جوه Groovy، بـ`MockTaskGraph`/`MockSigningConfig`. بينفّذ الكود، **مش** بينفّذ Gradle |
| القسم ٣.٥ في `verify-android-workflow-gates.test.mjs` | **اختبار تكامل حقيقي** | مشروع Gradle 8.2.1 حقيقي، configuration وtask graph و`whenReady` فعليين. الـmock الوحيد هو DSL الأندرويد لأن AGP محتاج SDK وبناء |

### أهم النتائج
```
PASS  فحص الأرقام الفاشل بيفشّل الخطوة (exit=1)
PASS  حقن مدخلات نسخة في البيئة مش بيغيّر الناتج
PASS  release من غير أي متغير توقيع بيفشل (THROW_SIGNING)
PASS  debug من غير أي متغير بيعدّي من غير file(null) (NO_THROW)
PASS  assembleDebug من غير أي متغير توقيع → Gradle بينجح (exit=0)
PASS  assembleRelease من غير متغيرات → Gradle بيفشل (exit=1)
PASS  build من غير متغيرات → Gradle بيفشل (exit=1)
PASS  انحدار: بلوك التوقيع القديم بيفشل على Gradle حقيقي بـpath may not be null
PASS  أرضية متلاعب فيها (highestVersionCode مخفّض لوحده) → فشل مغلق
PASS  أرضية متلاعب فيها (حجم الأصل مختلف عن الحي) → فشل مغلق
PASS  بصمة GitHub غايبة / بصيغة غلط → المدقّق بيفشل ومبيكتبش أرضية
PASS  tag/android-1.1.4 → حماية الفرع تفشل «مش فرع»
PASS  sdkmanager --install فاشل → الخطوة بتفشل (exit=1) واللوج مطبوع
PASS  sdkmanager --licenses فاشل → الخطوة بتفشل (exit=1) واللوج مطبوع
PASS  release id مكرر بين إصدارين → المدقّق بيفشل ومبيكتبش أرضية
```

### اختبارات أُجريت على الواقع (مش على fixtures)
```
GITHUB_TOKEN=… node scripts/verify-version-floor.mjs
PASS  الأرضية مطابقة للواقع: 16 إصدار، أعلى versionCode = 159
PASS  androidVersionCode = 160 أعلى من أعلى رقم منشور 159

GITHUB_TOKEN=… node scripts/audit-version-floor.mjs
PASS  android-1.1.0: vc159 (1.1.0) — sha256 bfcad405ef39…
PASS  الأرضية اتكتبت: 16 إصدار، أعلى versionCode = 159   (4.7 ثانية، 284 ميجا تنزيل)
```

### اختبارات أُجريت يدويًا وليست في الحزمة الآلية
| الاختبار | الأمر | النتيجة |
|---|---|---|
| قارئ `versionCode` على أصلين حقيقيين | `node -e "readApkVersion('/tmp/r110.apk')"` | `{versionCode:159, versionName:'1.1.0'}` |
| نفس القارئ على إصدار تاني | `/tmp/r1255.apk` | `{versionCode:158, versionName:'1.2.55'}` |
| `verify-digits.mjs` على الشجرة | `node scripts/verify-digits.mjs` | `PASS 208 ملف و34 شاشة مرسومة` (قبل التعديل كان 14 موضع فاشلة) |
| `verify-packaging.mjs` | `node scripts/verify-packaging.mjs` | PASS (29 ملف) |
| `tauri-backup-password.mjs` | `node scripts/tests/tauri-backup-password.mjs` | 7/7 PASS |
| `verify-versions.test.mjs` | `node scripts/tests/verify-versions.test.mjs` | 17/17 |

> ملاحظة: `verify-digits.mjs` بياخد ~78-88 ثانية وبيحتاج Chrome و`dist`، فمش داخل الحزمة الآلية. نتيجته أعلاه من تشغيل حقيقي على نفس الشجرة.

---

# ٢) متحقق من GitHub

| البند | القيمة |
|---|---|
| فرع الشغل | `review/applied-4d09203` = `4d09203877377e060618a49754087c47e8c3734c` |
| runs على الفرع | **0** (`/actions/runs?branch=review/applied-4d09203`) |
| آخر run في الريبو | `50875073869` من `2026-12-21T18:58:20Z` (قديم، مش من شغلنا) |
| `main` | `733cea4158d90a76140d250506a13504339ff742` (ما اتغيّرش) |
| `android-1.1.4` | `174ed3942ddcd1e99cff19536f141de559ebe021` (ما اتغيّرش) |
| releases / tags | 54 / 54 (مفيش جديد) |
| الأسرار | 4 أسرار توقيع موجودة، آخر تحديث `2026-12-14T20:53:0xZ` (أسماء بس، مفيش قيم) |
| بصمة الشهادة المعتمدة | `592a8a3830c30d46c4fd27fcc52d8796cff89b68c98bfc7f214710dcb6fd6c87` (متحققة من APK 1.1.0 المنشور نفسه) |

فحص `on:` قبل كل push: `acceptance.yml` و`tauri-windows.yml` هما الوحيدين اللي عندهم `push`، ومحددين بـ`cleanup/desloppify-1.1.1` و`main` (+ tags `v*`). باقي الخمسة `workflow_dispatch` بس.

---

# ٣) ما لم يُختبر بعد

1. **بناء APK وتوقيعه فعليًا** — ممنوع في المرحلة دي.
2. **تشغيل البوابات جوه Actions** بـ`GITHUB_TOKEN` و`permissions` الحقيقية.
3. **مسار `git push` في `version-floor-audit.yml`**.
4. **سلوك AGP نفسه** (`lint`, `packageRelease`) — اختبار Gradle بيستخدم DSL أندرويد مزيّف؛ اللي متحقق هو configuration وtask graph و`whenReady`.
5. **`./gradlew lint` من غير متغيرات توقيع** — متوقع يفشل لأن الـgraph فيه `lintRelease`؛ مش متحقق تنفيذيًا.
6. **فحص الشاشات في `verify-digits`** على `dist` الموجود، مش على بناء جديد (مفيش `node_modules`).
7. **`shred`**: مش ضمانة محو مادي على كل أنواع التخزين (SSD/wear leveling/تخزين مُدار). التحفّظ مكتوب في الـworkflow وفي التقرير.

---

# ملحق: اللي اتغيّر في الشجرة

| الملف | إيه فيه |
|---|---|
| `.github/workflows/android-apk-main.yml` | حماية فرع (`ref_type`+اسم)، بوابة أرضية، `permissions: contents: read`، إزالة `inputs` و`contents: write` وخطوة النشر، شيل `\|\| true`، مهلة 90، مسح المفتاح بـ`always()`، وخطوة SDK بقت تفشل صريح على فشل التثبيت **أو فشل قبول التراخيص** (`set -euo pipefail` + فحص كود خروج `sdkmanager` + طباعة اللوج قبل الخروج) |
| `.github/workflows/version-floor-audit.yml` | جديد: مدقّق بـdispatch + حماية فرع + كتابة الأرضية |
| `office/android/version-floor.json` | جديد: هوية كل Release منشور + `versionCode` من جوه الـAPK + بصمة الأصل + الحجم |
| `office/android/app/build.gradle` | توقيع إجباري على `taskGraph.whenReady`، `storeFile` null-safe، debug مستقل |
| `office/scripts/lib/apk-version.mjs` | جديد: فك zip + AXML + قراءة `versionCode` |
| `office/scripts/lib/github-releases.mjs` | جديد: قراءة الإصدارات بشكل صارم (توكن، محاولات، صفحات) |
| `office/scripts/audit-version-floor.mjs` | جديد: المدقّق |
| `office/scripts/verify-version-floor.mjs` | جديد: البوابة |
| `office/scripts/tests/*` + `fixtures/*` | جديد: الحزمة الآلية + fixture الانحدار |
| 8 ملفات مصدر | تحويل 14 رقم عربي-هندي لصيغة غربية (13 تعليق + رسالة واحدة) |

---

# ملحق: ملف `SHA256SUMS.txt`

- صيغة كل سطر: `<sha256>` + **مسافتين بالظبط** + المسار من جذر الحزمة (بدون أي مسافة في أول المسار)، زي مخرج `sha256sum` القياسي.
- **مفيش سطور تعليقات** جوه الملف، عشان `sha256sum -c` يطلع نضيف من غير تحذيرات.
- عدد السطور: **666** = `source/` (664) + `REPORT.md` + `REPRODUCE.md`. الملف نفسه مش جواه (مستحيل يحتوي بصمته)، وبصمة الحزمة المضغوطة في رسالة التسليم.

للتحقق بعد فك الضغط:
```bash
cd <مجلد الحزمة المفكوك>
sha256sum -c SHA256SUMS.txt
# المتوقع: 666 سطر ": OK" و0 فشل و0 تحذير، وexit=0
```

نتيجة التشغيل الفعلي على الحزمة دي (بعد فك الضغط):
```
$ sha256sum -c SHA256SUMS.txt
REPORT.md: OK
REPRODUCE.md: OK
source/.env.example: OK
…
source/tsconfig.json: OK
exit=0    |    666 OK    |    0 فشل    |    0 تحذير
```

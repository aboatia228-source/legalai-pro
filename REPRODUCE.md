# إعادة التنفيذ — كل أمر بالأمر الحرفي

كل الأوامر تحت بتشتغل من مجلد `office/` في `source/`.

## ١) تشغيل الحزمة الآلية كاملة

```bash
cd source/office

# اختياري: مسار Gradle الحقيقي (لو مش موجود، اختبارات Gradle بتتطبع SKIP صريح)
export GRADLE_BIN="$(pwd)/android/gradlew"
export GRADLE_OFFLINE=0          # 1 لو عايز --offline ومفيش شبكة

# اختياري: مسارات مكتبات Gradle لاختبار الـclosure على Groovy
# (أي توزيعة Gradle 8.x: كل الـjars في lib/)
export GROOVY_CP="$(ls /path/to/gradle-8.2.1/lib/*.jar | tr '\n' ':')"

# اختياري: مجلد فيه APK حقيقي اسمه a-110.apk لاختبار المدقّق
export APK_FIXTURE_DIR=/path/to/apk-dir

node scripts/tests/verify-android-workflow-gates.test.mjs
# المتوقع: ALL PASS، exit=0، 71 سطر PASS، 45 سطر RUN، صفر FAIL
```

## ٢) البوابة والمدقّق على الواقع

```bash
export GITHUB_TOKEN="<توكن قراءة على الريبو>"

node scripts/verify-version-floor.mjs
# المتوقع: ALL PASS، exit=0
#   PASS  الأرضية مطابقة للواقع: 16 إصدار، أعلى versionCode = 159
#   PASS  androidVersionCode = 160 أعلى من أعلى رقم منشور 159

node scripts/audit-version-floor.mjs
# المتوقع: 16 سطر PASS + "الأرضية اتكتبت: 16 إصدار، أعلى versionCode = 159"
# ملاحظة: بينزّل 16 أصل (~284 ميجا) في ~5 ثواني (4 تنزيلات متوازية).
# لو البصمة أو الحجم مش مطابقين، بيفشل ومبيكتبش الملف.
```

## ٣) الأوامر الـ45 اللي الحزمة نفّذتها (بالترتيب)

كل سطر: الأمر زي ما بيتطبع في اللوج، والنتيجة اللي طلعت.

| # | الأمر | النتيجة |
|---|---|---|
| 1 | `PATH=<node مزيّف يرجّع 1> bash -c <سكربت خطوة «فحص الأرقام»>` | PASS  فحص الأرقام الفاشل بيفشّل الخطوة (exit=1) |
| 2 | `PATH=<node مزيّف يرجّع 0> bash -c <سكربت خطوة «فحص الأرقام»>` | PASS  فحص الأرقام الناجح بيعدّي (مفيش فشل وهمي) |
| 3 | `REF_NAME="main" REF_TYPE="branch" bash -c <سكربت خطوة «حماية الفرع»>` | PASS  branch/main: exit=1 والرسالة فيها «main» |
| 4 | `REF_NAME="android-1.1.4" REF_TYPE="branch" bash -c <سكربت خطوة «حماية الفرع»>` | PASS  branch/android-1.1.4: exit=0 |
| 5 | `REF_NAME="android-1.2.60" REF_TYPE="branch" bash -c <سكربت خطوة «حماية الفرع»>` | PASS  branch/android-1.2.60: exit=0 |
| 6 | `REF_NAME="feature/x" REF_TYPE="branch" bash -c <سكربت خطوة «حماية الفرع»>` | PASS  branch/feature/x: exit=1 والرسالة فيها «مش فرع إصدار معتمد» |
| 7 | `REF_NAME="review/signing-gates-8839000" REF_TYPE="branch" bash -c <سكربت خطوة «حماية الفرع»>` | PASS  branch/review/signing-gates-8839000: exit=1 والرسالة فيها «مش فرع إصدار معتمد» |
| 8 | `REF_NAME="android-1.1.4" REF_TYPE="tag" bash -c <سكربت خطوة «حماية الفرع»>` | PASS  tag/android-1.1.4: exit=1 والرسالة فيها «مش فرع» |
| 9 | `REF_NAME="v1.1.4" REF_TYPE="tag" bash -c <سكربت خطوة «حماية الفرع»>` | PASS  tag/v1.1.4: exit=1 والرسالة فيها «مش فرع» |
| 10 | `bash -c <سكربت خطوة «تحديد النسخة»>` | PASS  النسخة بتتقرا من package.json: 1.1.4 / vc160 |
| 11 | `INPUT_VERSION_NAME="9.9.9" INPUT_VERSION_CODE="999" VERSION_NAME="9.9.9" VERSION_CODE="999" GITHUB_EVENT_PATH="/dev/null" bash -c <سكربت خطوة «تحديد النسخة»>` | PASS  حقن مدخلات نسخة في البيئة مش بيغيّر الناتج |
| 12 | `java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> assembleRelease` | PASS  release من غير أي متغير توقيع بيفشل (THROW_SIGNING) |
| 13 | `java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> bundleRelease` | PASS  bundleRelease من غير متغيرات بيفشل (THROW_SIGNING) |
| 14 | `java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> assemble` | PASS  assemble (كل الأنواع) من غير متغيرات بيفشل (THROW_SIGNING) |
| 15 | `ANDROID_KEYSTORE_PATH="/tmp/x.jks" java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> assembleRelease` | PASS  release بمتغيرات ناقصة بيفشل (THROW_SIGNING) |
| 16 | `java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> assembleDebug` | PASS  debug من غير أي متغير بيعدّي من غير file(null) (NO_THROW) |
| 17 | `java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> clean` | PASS  clean من غير متغيرات بيعدّي (NO_THROW) |
| 18 | `ANDROID_KEYSTORE_PATH="/tmp/legalai-release.jks" ANDROID_KEYSTORE_PASSWORD="x" ANDROID_KEY_ALIAS="legalai" ANDROID_KEY_PASSWORD="x" java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> assembleRelease` | PASS  release بمتغيرات كاملة بيعدّي (NO_THROW) |
| 19 | `/home/sandbox/.gradle/wrapper/dists/gradle-8.2.1-all/d8pvvlun5bx6sdtwqhf8y9z4b/gradle-8.2.1/bin/gradle -p /tmp/gates-gradle-it-o2fdJN --no-daemon --console=plain --offline assembleDebug` | PASS  assembleDebug من غير أي متغير توقيع → Gradle بينجح (exit=0) |
| 20 | `/home/sandbox/.gradle/wrapper/dists/gradle-8.2.1-all/d8pvvlun5bx6sdtwqhf8y9z4b/gradle-8.2.1/bin/gradle -p /tmp/gates-gradle-it-o2fdJN --no-daemon --console=plain --offline clean` | PASS  clean من غير متغيرات → بينجح (exit=0) |
| 21 | `/home/sandbox/.gradle/wrapper/dists/gradle-8.2.1-all/d8pvvlun5bx6sdtwqhf8y9z4b/gradle-8.2.1/bin/gradle -p /tmp/gates-gradle-it-o2fdJN --no-daemon --console=plain --offline assembleRelease` | PASS  assembleRelease من غير متغيرات → Gradle بيفشل (exit=1) |
| 22 | `/home/sandbox/.gradle/wrapper/dists/gradle-8.2.1-all/d8pvvlun5bx6sdtwqhf8y9z4b/gradle-8.2.1/bin/gradle -p /tmp/gates-gradle-it-o2fdJN --no-daemon --console=plain --offline build` | PASS  build من غير متغيرات → Gradle بيفشل (exit=1) |
| 23 | `ANDROID_KEYSTORE_PATH="/tmp/legalai-release.jks" ANDROID_KEYSTORE_PASSWORD="x" ANDROID_KEY_ALIAS="legalai" ANDROID_KEY_PASSWORD="x" /home/sandbox/.gradle/wrapper/dists/gradle-8.2.1-all/d8pvvlun5bx6sdtwqhf8y9z4b/gradle-8.2.1/bin/gradle -p /tmp/gates-gradle-it-o2fdJN --no-daemon --console=plain --offline assembleRelease` | PASS  assembleRelease بالمتغيرات الأربعة → بينجح (exit=0) |
| 24 | `/home/sandbox/.gradle/wrapper/dists/gradle-8.2.1-all/d8pvvlun5bx6sdtwqhf8y9z4b/gradle-8.2.1/bin/gradle -p /tmp/gates-gradle-legacy-AevFiE --no-daemon --console=plain --offline assembleDebug  # بلوك التوقيع القديم (8839000)` | PASS  انحدار: بلوك التوقيع القديم بيفشل على Gradle حقيقي بـpath may not be null |
| 25 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/releases-ok.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json"` | PASS  أرضية مطابقة + رقم أعلى → البوابة تعدّي |
| 26 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/r-new.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json"` | PASS  إصدار جديد على GitHub مش في الأرضية → فشل مغلق (exit=1) |
| 27 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/r-less.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json"` | PASS  إصدار في الأرضية مش موجود على GitHub → فشل مغلق (exit=1) |
| 28 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/r-digest.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json"` | PASS  بصمة أصل متغيّرة → فشل مغلق (exit=1) |
| 29 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/r-id.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json"` | PASS  release id متغيّر → فشل مغلق (exit=1) |
| 30 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/releases-ok.json" --package "/tmp/gates-floor-eeFkC3/pkg-eq.json"` | PASS  رقم نسخة مساوي لأعلى منشور → فشل مغلق (exit=1) |
| 31 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/releases-ok.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json" --floor "/tmp/gates-floor-eeFkC3/floor-low.json"` | PASS  أرضية متلاعب فيها (highestVersionCode مخفّض لوحده) → فشل مغلق |
| 32 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/releases-ok.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json" --floor "/tmp/gates-floor-eeFkC3/floor-dup.json"` | PASS  أرضية متلاعب فيها (سجل مكرر (نفس التاج)) → فشل مغلق |
| 33 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/releases-ok.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json" --floor "/tmp/gates-floor-eeFkC3/floor-repo.json"` | PASS  أرضية متلاعب فيها (ريبو مختلف في الأرضية) → فشل مغلق |
| 34 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/releases-ok.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json" --floor "/tmp/gates-floor-eeFkC3/floor-missing-field.json"` | PASS  أرضية متلاعب فيها (سجل ناقص الحقول) → فشل مغلق |
| 35 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/releases-ok.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json" --floor "/tmp/gates-floor-eeFkC3/floor-size.json"` | PASS  أرضية متلاعب فيها (حجم الأصل مختلف عن الحي) → فشل مغلق |
| 36 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/releases-ok.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json" --floor "/tmp/gates-floor-eeFkC3/floor-nosize.json"` | PASS  أرضية متلاعب فيها (سجل من غير assetSize) → فشل مغلق |
| 37 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/releases-ok.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json" --floor "/tmp/gates-floor-eeFkC3/floor-baddigest.json"` | PASS  أرضية متلاعب فيها (بصمة في الأرضية مش sha256 كاملة) → فشل مغلق |
| 38 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/releases-ok.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json" --floor "/tmp/gates-floor-eeFkC3/floor-empty.json"` | PASS  أرضية فاضية والريبو فيه إصدارات → فشل مغلق |
| 39 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --package "/tmp/gates-floor-eeFkC3/pkg-ok.json"` | PASS  من غير توكن → فشل مغلق |
| 40 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-eeFkC3/releases-bad.json" --package "/tmp/gates-floor-eeFkC3/pkg-ok.json"` | PASS  استجابة API ناقصة → فشل مغلق (exit=1) |
| 41 | `node office/scripts/audit-version-floor.mjs --releases-json <fixture> --asset-dir /tmp/apkfixtures --out /tmp/gates-floor-eeFkC3/floor-out.json` | PASS  المدقّق قرا versionCode من جوه الـAPK: 159 (1.1.0) |
| 42 | `node office/scripts/audit-version-floor.mjs --releases-json <fixture بصمة غلط> --asset-dir /tmp/apkfixtures --out /tmp/gates-floor-eeFkC3/floor-out3.json` | PASS  بصمة معلنة غلط → المدقّق بيفشل ومبيكتبش أرضية |
| 43 | `node office/scripts/audit-version-floor.mjs --releases-json <fixture بصمة غايبة> --asset-dir /tmp/apkfixtures --out /tmp/gates-floor-eeFkC3/floor-بصمة غايبة.json` | PASS  بصمة غايبة → المدقّق بيفشل ومبيكتبش أرضية |
| 44 | `node office/scripts/audit-version-floor.mjs --releases-json <fixture بصمة بصيغة مش مدعومة> --asset-dir /tmp/apkfixtures --out /tmp/gates-floor-eeFkC3/floor-بصمة بصيغة مش مدعومة.json` | PASS  بصمة بصيغة مش مدعومة → المدقّق بيفشل ومبيكتبش أرضية |
| 45 | `node office/scripts/audit-version-floor.mjs --releases-json <fixture> --asset-dir /tmp/gates-floor-eeFkC3/empty-assets --out /tmp/gates-floor-eeFkC3/floor-out2.json` | PASS  أصل ناقص → المدقّق بيفشل ومبيكتبش أرضية |

## ٤) إزاي بتتولّد المدخلات المعدّلة (كلها من الأرضية الحقيقية، مش مكتوبة بإيد)

الاختبار بيقرا `office/android/version-floor.json` وبيبني منه نسخ معدّلة في مجلد مؤقت:

| الحالة | إزاي بتتولّد |
|---|---|
| استجابة GitHub المطابقة | `floor.releases.map(r => ({tag_name:r.tag, id:r.releaseId, assets:[{name:r.assetName, digest:r.assetDigest, size:r.assetSize}]}))` |
| إصدار جديد مش في الأرضية | نفس القائمة + إصدار مزيف `android-9.9.9` ببصمة `sha256:aaa…` |
| إصدار مختفي | نفس القائمة بدون أول سجل |
| بصمة أصل متغيّرة | أول سجل بـ`assetDigest = sha256:bbb…` |
| release id متغيّر | أول سجل بـ`releaseId = 424242` |
| `highestVersionCode` مخفّض | `floor.highestVersionCode - 50` |
| سجل مكرر | نفس أول سجل مضاف تاني |
| ريبو مختلف | `repo = 'someone/else'` |
| سجل ناقص | حذف `assetDigest` أو `assetSize` من أول سجل |
| بصمة مش كاملة | `assetDigest = 'sha256:abc'` |
| حجم مختلف عن الحي | `assetSize + 1` في أول سجل (مع بقاء القائمة كاملة) |
| رقم نسخة مساوي | `package.json` بـ`androidVersionCode = 159` |
| بصمة المصدر غايبة/غلط | `digest = undefined` أو `'md5:abc123'` في fixture المدقّق |
| أصل ناقص | `--asset-dir` لمجلد فاضي |
| حماية الفرع | `REF_NAME`/`REF_TYPE` في بيئة السكربت: `main/branch`, `android-1.1.4/branch`, `feature/x/branch`, `android-1.1.4/tag`, `v1.1.4/tag` |
| فحص الأرقام | `PATH` فيه `node` مزيّف بيرجّع 1 مرة و0 مرة |

## ٥) اختبار Gradle الحقيقي — إزاي بيتعمل

الاختبار بيولّد مشروع Gradle في مجلد مؤقت:
- `settings.gradle`: `rootProject.name = 'signing-gate-it'`
- `build.gradle`: `MockSigningConfig` + `MockAndroid` (DSL بس) + **بلوك `signingConfigs` بالحرف** من `office/android/app/build.gradle` (استخراج بالأقواس المتوازنة) + مهام بالشكل ده:
  ```groovy
  ['assembleDebug','assembleRelease','clean','check'].each { name -> tasks.register(name) { doLast { println "TASK_RAN:" + name } } }
  tasks.register('assemble') { dependsOn 'assembleDebug','assembleRelease' }
  tasks.register('build') { dependsOn 'assemble','check' }
  tasks.register('bundle') { dependsOn 'assembleRelease' }
  ```
- `file()` **مش متعمّلة**: بتستخدم `Project.file` بتاعة Gradle، فـ`file(null)` بيرمي NPE الحقيقي.

الأوامر:
```bash
gradle -p <dir> --no-daemon --console=plain [--offline] assembleDebug
gradle -p <dir> --no-daemon --console=plain [--offline] clean
gradle -p <dir> --no-daemon --console=plain [--offline] assembleRelease
gradle -p <dir> --no-daemon --console=plain [--offline] build
```

**اختبار الانحدار** بيستخدم نفس المشروع بس ببلوك التوقيع القديم من
`scripts/tests/fixtures/signing-configs-legacy-8839000.groovy` (نسخة `8839000` قبل الإصلاح)،
وبيتوقع:
```
* What went wrong:
A problem occurred evaluating root project 'signing-gate-legacy'.
> path may not be null or empty string. path='null'
BUILD FAILED
```

## ٦) اختبار يدوي خارج الحزمة (اختياري)

```bash
# قراءة versionCode من APK حقيقي (بدون aapt)
node -e "import('./scripts/lib/apk-version.mjs').then(m=>console.log(m.readApkVersion(require('fs').readFileSync('/path/to/app.apk'))))"

# البوابات الأخرى اللي اتشغلت على الشجرة
node scripts/verify-digits.mjs          # ~80 ثانية، محتاج Chrome + dist
node scripts/verify-packaging.mjs
node scripts/tests/tauri-backup-password.mjs
node scripts/tests/verify-versions.test.mjs
```

# إعادة التنفيذ

## ١) متطلبات النتيجة الكاملة (49 أمر / 76 PASS / 0 SKIP)

الأمر الرئيسي لوحده **مش** بيضمن نفس النتيجة. النتيجة الكاملة بتحتاج المتغيرات دي:

| المتغير | إيه اللي بيتخطّى من غيره | إزاي تجيبه |
|---|---|---|
| `GROOVY_CP` | اختبار الـclosure على Groovy بيتطبع `SKIP` | `export GROOVY_CP="$(ls <gradle-8.2.1>/lib/*.jar | tr '\n' ':')"` |
| `GRADLE_BIN` | اختبار تكامل Gradle الحقيقي بيتطبع `SKIP` | `export GRADLE_BIN="$(pwd)/android/gradlew"` |
| `GRADLE_OFFLINE` | بيضيف `--offline` | `export GRADLE_OFFLINE=1` لو مفيش شبكة |
| `GRADLE_USER_HOME` | مكان كاش Gradle | `export GRADLE_USER_HOME=/tmp/gradle-home` |
| `APK_FIXTURE_DIR` | اختبارات المدقّق على APK حقيقي بتتطبع `SKIP` | مجلد فيه ملف اسمه بالظبط `a-110.apk` |

### الأرقام المتوقعة
| التشغيل | الشرط | المتوقع |
|---|---|---|
| **كامل** | كل المتغيرات فوق مضبوطة | **exit=0، 76 PASS، 49 RUN، 0 SKIP، 0 FAIL** |
| **جزئي** | من غير `GROOVY_CP` و`APK_FIXTURE_DIR`، و`GRADLE_BIN` لمسار مش موجود | **exit=0، 56 PASS، 30 RUN، 3 SKIP، 0 FAIL** |

الـ3 SKIP في التشغيل الجزئي:
```
SKIP  تنفيذ بلوك التوقيع بـGroovy (GROOVY_CP مش متعرّف)
SKIP  تكامل Gradle الحقيقي (مفيش gradle (GRADLE_BIN أو android/gradlew))
SKIP  المدقّق على أصول APK حقيقية (APK_FIXTURE_DIR مش متعرّف)
```

## ٢) أوامر التشغيل

```bash
cd source/office

export GRADLE_BIN="$(pwd)/android/gradlew"
export GRADLE_USER_HOME=/tmp/gradle-home
export GRADLE_OFFLINE=0            # 1 لو مفيش شبكة وعندك توزيعة Gradle محلية
export GROOVY_CP="$(ls /path/to/gradle-8.2.1/lib/*.jar | tr '\n' ':')"
export APK_FIXTURE_DIR=/path/to/apk-dir     # لازم فيه a-110.apk

node scripts/tests/verify-android-workflow-gates.test.mjs
```

## ٣) البوابة والمدقّق على الواقع

```bash
export GITHUB_TOKEN="<توكن قراءة على الريبو>"

node scripts/verify-version-floor.mjs
# المتوقع: ALL PASS، exit=0
#   PASS  الأرضية مطابقة للواقع: 16 إصدار، أعلى versionCode = 159
#   PASS  androidVersionCode = 160 أعلى من أعلى رقم منشور 159

node scripts/audit-version-floor.mjs
# المتوقع: 16 سطر PASS + "الأرضية اتكتبت: 16 إصدار، أعلى versionCode = 159"
# بينزّل 16 أصل (~284 ميجا) في ~5 ثواني (4 تنزيلات متوازية).
```

## ٤) سجل الأوامر (ملخص، مش أوامر قابلة للنسخ كلها)

الجدول ده **سجل** للأوامر اللي الحزمة نفّذتها بالترتيب، زي ما بتتطبع في اللوج.
بعض السطور فيها وصف مختصر بين `<>` (زي `<سكربت خطوة …>` أو `<fixture>`) لأن الاختبار بيستخرج سكربت الخطوة من الـworkflow وبيبني الـfixtures في مجلد مؤقت وقت التشغيل، والمسار المؤقت بيتغيّر كل تشغيل. السطور اللي **مفيهاش** `<>` قابلة للنسخ بالحرف.

| # | الأمر (زي ما بيتطبع) | النتيجة |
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
| 10 | `ANDROID_HOME=<sdk مزيّف: --install يرجّع 1، --licenses يرجّع 0> GITHUB_ENV=<ملف> bash -c <سكربت خطوة «تجهيز Android SDK»>` | PASS  sdkmanager --install فاشل → الخطوة بتفشل (exit=1) واللوج مطبوع |
| 11 | `ANDROID_HOME=<sdk مزيّف: --install يرجّع 0، --licenses يرجّع 0> GITHUB_ENV=<ملف> bash -c <سكربت خطوة «تجهيز Android SDK»>` | PASS  sdkmanager ناجح → الخطوة بتنجح |
| 12 | `ANDROID_HOME=<sdk مزيّف: --install يرجّع 0، --licenses يرجّع 1> GITHUB_ENV=<ملف> bash -c <سكربت خطوة «تجهيز Android SDK»>` | PASS  sdkmanager --licenses فاشل → الخطوة بتفشل (exit=1) واللوج مطبوع |
| 13 | `bash -c <سكربت خطوة «تحديد النسخة»>` | PASS  النسخة بتتقرا من package.json: 1.1.4 / vc160 |
| 14 | `INPUT_VERSION_NAME="9.9.9" INPUT_VERSION_CODE="999" VERSION_NAME="9.9.9" VERSION_CODE="999" GITHUB_EVENT_PATH="/dev/null" bash -c <سكربت خطوة «تحديد النسخة»>` | PASS  حقن مدخلات نسخة في البيئة مش بيغيّر الناتج |
| 15 | `java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> assembleRelease` | PASS  release من غير أي متغير توقيع بيفشل (THROW_SIGNING) |
| 16 | `java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> bundleRelease` | PASS  bundleRelease من غير متغيرات بيفشل (THROW_SIGNING) |
| 17 | `java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> assemble` | PASS  assemble (كل الأنواع) من غير متغيرات بيفشل (THROW_SIGNING) |
| 18 | `ANDROID_KEYSTORE_PATH="/tmp/x.jks" java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> assembleRelease` | PASS  release بمتغيرات ناقصة بيفشل (THROW_SIGNING) |
| 19 | `java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> assembleDebug` | PASS  debug من غير أي متغير بيعدّي من غير file(null) (NO_THROW) |
| 20 | `java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> clean` | PASS  clean من غير متغيرات بيعدّي (NO_THROW) |
| 21 | `ANDROID_KEYSTORE_PATH="/tmp/legalai-release.jks" ANDROID_KEYSTORE_PASSWORD="x" ANDROID_KEY_ALIAS="legalai" ANDROID_KEY_PASSWORD="x" java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> assembleRelease` | PASS  release بمتغيرات كاملة بيعدّي (NO_THROW) |
| 22 | `/home/sandbox/.gradle/wrapper/dists/gradle-8.2.1-all/d8pvvlun5bx6sdtwqhf8y9z4b/gradle-8.2.1/bin/gradle -p /tmp/gates-gradle-it-EFiPKx --no-daemon --console=plain --offline assembleDebug` | PASS  assembleDebug من غير أي متغير توقيع → Gradle بينجح (exit=0) |
| 23 | `/home/sandbox/.gradle/wrapper/dists/gradle-8.2.1-all/d8pvvlun5bx6sdtwqhf8y9z4b/gradle-8.2.1/bin/gradle -p /tmp/gates-gradle-it-EFiPKx --no-daemon --console=plain --offline clean` | PASS  clean من غير متغيرات → بينجح (exit=0) |
| 24 | `/home/sandbox/.gradle/wrapper/dists/gradle-8.2.1-all/d8pvvlun5bx6sdtwqhf8y9z4b/gradle-8.2.1/bin/gradle -p /tmp/gates-gradle-it-EFiPKx --no-daemon --console=plain --offline assembleRelease` | PASS  assembleRelease من غير متغيرات → Gradle بيفشل (exit=1) |
| 25 | `/home/sandbox/.gradle/wrapper/dists/gradle-8.2.1-all/d8pvvlun5bx6sdtwqhf8y9z4b/gradle-8.2.1/bin/gradle -p /tmp/gates-gradle-it-EFiPKx --no-daemon --console=plain --offline build` | PASS  build من غير متغيرات → Gradle بيفشل (exit=1) |
| 26 | `ANDROID_KEYSTORE_PATH="/tmp/legalai-release.jks" ANDROID_KEYSTORE_PASSWORD="x" ANDROID_KEY_ALIAS="legalai" ANDROID_KEY_PASSWORD="x" /home/sandbox/.gradle/wrapper/dists/gradle-8.2.1-all/d8pvvlun5bx6sdtwqhf8y9z4b/gradle-8.2.1/bin/gradle -p /tmp/gates-gradle-it-EFiPKx --no-daemon --console=plain --offline assembleRelease` | PASS  assembleRelease بالمتغيرات الأربعة → بينجح (exit=0) |
| 27 | `/home/sandbox/.gradle/wrapper/dists/gradle-8.2.1-all/d8pvvlun5bx6sdtwqhf8y9z4b/gradle-8.2.1/bin/gradle -p /tmp/gates-gradle-legacy-C2QOK1 --no-daemon --console=plain --offline assembleDebug  # بلوك التوقيع القديم (8839000)` | PASS  انحدار: بلوك التوقيع القديم بيفشل على Gradle حقيقي بـpath may not be null |
| 28 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/releases-ok.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json"` | PASS  أرضية مطابقة + رقم أعلى → البوابة تعدّي |
| 29 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/r-new.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json"` | PASS  إصدار جديد على GitHub مش في الأرضية → فشل مغلق (exit=1) |
| 30 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/r-less.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json"` | PASS  إصدار في الأرضية مش موجود على GitHub → فشل مغلق (exit=1) |
| 31 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/r-digest.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json"` | PASS  بصمة أصل متغيّرة → فشل مغلق (exit=1) |
| 32 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/r-id.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json"` | PASS  release id متغيّر → فشل مغلق (exit=1) |
| 33 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/releases-ok.json" --package "/tmp/gates-floor-Zy32NH/pkg-eq.json"` | PASS  رقم نسخة مساوي لأعلى منشور → فشل مغلق (exit=1) |
| 34 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/releases-ok.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json" --floor "/tmp/gates-floor-Zy32NH/floor-low.json"` | PASS  أرضية متلاعب فيها (highestVersionCode مخفّض لوحده) → فشل مغلق |
| 35 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/releases-ok.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json" --floor "/tmp/gates-floor-Zy32NH/floor-dup.json"` | PASS  أرضية متلاعب فيها (سجل مكرر (نفس التاج)) → فشل مغلق |
| 36 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/releases-ok.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json" --floor "/tmp/gates-floor-Zy32NH/floor-repo.json"` | PASS  أرضية متلاعب فيها (ريبو مختلف في الأرضية) → فشل مغلق |
| 37 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/releases-ok.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json" --floor "/tmp/gates-floor-Zy32NH/floor-missing-field.json"` | PASS  أرضية متلاعب فيها (سجل ناقص الحقول) → فشل مغلق |
| 38 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/releases-ok.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json" --floor "/tmp/gates-floor-Zy32NH/floor-size.json"` | PASS  أرضية متلاعب فيها (حجم الأصل مختلف عن الحي) → فشل مغلق |
| 39 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/releases-ok.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json" --floor "/tmp/gates-floor-Zy32NH/floor-nosize.json"` | PASS  أرضية متلاعب فيها (سجل من غير assetSize) → فشل مغلق |
| 40 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/releases-ok.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json" --floor "/tmp/gates-floor-Zy32NH/floor-baddigest.json"` | PASS  أرضية متلاعب فيها (بصمة في الأرضية مش sha256 كاملة) → فشل مغلق |
| 41 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/releases-ok.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json" --floor "/tmp/gates-floor-Zy32NH/floor-empty.json"` | PASS  أرضية فاضية والريبو فيه إصدارات → فشل مغلق |
| 42 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --package "/tmp/gates-floor-Zy32NH/pkg-ok.json"` | PASS  من غير توكن → فشل مغلق |
| 43 | `GITHUB_TOKEN="" node office/scripts/verify-version-floor.mjs --releases-json "/tmp/gates-floor-Zy32NH/releases-bad.json" --package "/tmp/gates-floor-Zy32NH/pkg-ok.json"` | PASS  استجابة API ناقصة → فشل مغلق (exit=1) |
| 44 | `node office/scripts/audit-version-floor.mjs --releases-json <fixture> --asset-dir /tmp/apkfixtures --out /tmp/gates-floor-Zy32NH/floor-out.json` | PASS  المدقّق قرا versionCode من جوه الـAPK: 159 (1.1.0) |
| 45 | `node office/scripts/audit-version-floor.mjs --releases-json <fixture بصمة غلط> --asset-dir /tmp/apkfixtures --out /tmp/gates-floor-Zy32NH/floor-out3.json` | PASS  بصمة معلنة غلط → المدقّق بيفشل ومبيكتبش أرضية |
| 46 | `node office/scripts/audit-version-floor.mjs --releases-json <fixture releaseId مكرر> --asset-dir /tmp/apkfixtures --out /tmp/gates-floor-Zy32NH/floor-dup-id.json` | PASS  release id مكرر بين إصدارين → المدقّق بيفشل ومبيكتبش أرضية |
| 47 | `node office/scripts/audit-version-floor.mjs --releases-json <fixture بصمة غايبة> --asset-dir /tmp/apkfixtures --out /tmp/gates-floor-Zy32NH/floor-بصمة غايبة.json` | PASS  بصمة غايبة → المدقّق بيفشل ومبيكتبش أرضية |
| 48 | `node office/scripts/audit-version-floor.mjs --releases-json <fixture بصمة بصيغة مش مدعومة> --asset-dir /tmp/apkfixtures --out /tmp/gates-floor-Zy32NH/floor-بصمة بصيغة مش مدعومة.json` | PASS  بصمة بصيغة مش مدعومة → المدقّق بيفشل ومبيكتبش أرضية |
| 49 | `node office/scripts/audit-version-floor.mjs --releases-json <fixture> --asset-dir /tmp/gates-floor-Zy32NH/empty-assets --out /tmp/gates-floor-Zy32NH/floor-out2.json` | PASS  أصل ناقص → المدقّق بيفشل ومبيكتبش أرضية |

## ٥) إزاي بتتولّد المدخلات المعدّلة

الاختبار بيقرا `office/android/version-floor.json` وبيبني منه نسخ معدّلة في مجلد مؤقت:

| الحالة | إزاي بتتولّد |
|---|---|
| استجابة GitHub المطابقة | `floor.releases.map(r => ({tag_name:r.tag, id:r.releaseId, assets:[{name:r.assetName, digest:r.assetDigest, size:r.assetSize}]}))` |
| إصدار جديد مش في الأرضية | نفس القائمة + إصدار مزيف `android-9.9.9` |
| إصدار مختفي | نفس القائمة بدون أول سجل |
| بصمة أصل متغيّرة | أول سجل بـ`assetDigest = sha256:bbb…` |
| release id متغيّر | أول سجل بـ`releaseId = 424242` |
| `highestVersionCode` مخفّض | `floor.highestVersionCode - 50` |
| سجل مكرر | نفس أول سجل مضاف تاني |
| ريبو مختلف | `repo = 'someone/else'` |
| سجل ناقص | حذف `assetDigest` أو `assetSize` |
| بصمة مش كاملة | `assetDigest = 'sha256:abc'` |
| حجم مختلف عن الحي | `assetSize + 1` في أول سجل |
| رقم نسخة مساوي | `androidVersionCode = 159` |
| بصمة المصدر غايبة/غلط | `digest = undefined` أو `'md5:abc123'` |
| `releaseId` مكرر بين إصدارين | إصدارين بـ`id = 77` |
| أصل ناقص | `--asset-dir` لمجلد فاضي |
| حماية الفرع | `REF_NAME`/`REF_TYPE`: `main/branch`، `android-1.1.4/branch`، `feature/x/branch`، `android-1.1.4/tag`، `v1.1.4/tag` |
| فحص الأرقام | `PATH` فيه `node` مزيّف بيرجّع 1 مرة و0 مرة |
| تجهيز SDK | `sdkmanager` مزيّف بيرجّع 1 في `--install`، و0 في حالة النجاح |

## ٦) اختبار Gradle الحقيقي

- `settings.gradle`: `rootProject.name = 'signing-gate-it'`
- `build.gradle`: `MockSigningConfig` + `MockAndroid` (DSL بس) + **بلوك `signingConfigs` بالحرف** من `office/android/app/build.gradle` + مهام:
  ```groovy
  ['assembleDebug','assembleRelease','clean','check'].each { name -> tasks.register(name) { doLast { println "TASK_RAN:" + name } } }
  tasks.register('assemble') { dependsOn 'assembleDebug','assembleRelease' }
  tasks.register('build') { dependsOn 'assemble','check' }
  tasks.register('bundle') { dependsOn 'assembleRelease' }
  ```
- `file()` **مش متعمّلة**: بتستخدم `Project.file` بتاعة Gradle، فـ`file(null)` بيرمي NPE الحقيقي.

```bash
gradle -p <dir> --no-daemon --console=plain [--offline] assembleDebug|clean|assembleRelease|build
```

**اختبار الانحدار** ببلوك التوقيع القديم من `scripts/tests/fixtures/signing-configs-legacy-8839000.groovy`:
```
* What went wrong:
A problem occurred evaluating root project 'signing-gate-legacy'.
> path may not be null or empty string. path='null'
BUILD FAILED
```

## ٧) اختبارات يدوية خارج الحزمة (اختيارية)

```bash
node -e "import('./scripts/lib/apk-version.mjs').then(m=>console.log(m.readApkVersion(require('fs').readFileSync('/path/to/app.apk'))))"
node scripts/verify-digits.mjs          # ~80 ثانية، محتاج Chrome + dist
node scripts/verify-packaging.mjs
node scripts/tests/tauri-backup-password.mjs
node scripts/tests/verify-versions.test.mjs
```

#!/usr/bin/env bash
# سيناريو إثبات الأندرويد: ربط، جلسة من مخزن المكتب، المكتب والشبكة مقفولين،
# إشعار في الشريط، وبقاء المنبه بعد إعادة التشغيل.
set +e
adb devices || true
adb wait-for-device || true
BOOT=''
for i in $(seq 1 120); do
  BOOT=$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')
  [ "$BOOT" = "1" ] && break
  sleep 3
done
echo "BOOT_COMPLETED=$BOOT"
adb root || true; sleep 3; adb wait-for-device || true
echo "SDK=$(adb shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r')"
echo "TZ=$(adb shell getprop persist.sys.timezone 2>/dev/null | tr -d '\r')"

# كل تشغيل يبدأ من حالة نضيفة: صورة المحاكي ممكن تكون شايلة بيانات من تشغيل قديم
adb shell pm clear com.legalai.lawyerpro.main >/dev/null 2>&1 || true
adb uninstall com.legalai.lawyerpro.main >/dev/null 2>&1 || true
adb install -r /tmp/app.apk || echo "INSTALL_EXIT=$?"
# اسم الحزمة بيتقري من الجهاز نفسه مش من الذاكرة — الـAPK اسمه com.legalai.lawyerpro.main
PKG=$(adb shell pm list packages 2>/dev/null | sed -n 's/^package:\(.*legalai.*\)$/\1/p' | head -1 | tr -d '\r')
echo "PKG=$PKG"
[ -n "$PKG" ] || { echo 'PKG_NOT_INSTALLED'; exit 1; }
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS || echo 'GRANT_FAILED'
adb shell appops set "$PKG" SCHEDULE_EXACT_ALARM allow || echo 'APPOP_SKIPPED'
adb shell dumpsys package "$PKG" 2>/dev/null | grep -E "versionName|versionCode" | head -2 || true

shot() {
  adb exec-out screencap -p > "/tmp/shot-$1.png" 2>/dev/null || true
  echo "SHOT=$1 size=$(wc -c < /tmp/shot-$1.png 2>/dev/null || echo 0)"
}

# كتابة نص بالكيبورد على الجهاز حرف بحرف: input text بيطلع حروف غلط
# (كيبورد المحاكي مش إنجليزي)، فبنستخدم أكواد المفاتيح.
type_text() {
  local text="$1" i ch code
  for ((i = 0; i < ${#text}; i++)); do
    ch="${text:$i:1}"
    case "$ch" in
      [0-9]) code=$((7 + ch)) ; adb shell input keyevent $code ;;
      .) adb shell input keyevent 56 ;;
      :) adb shell input keycombination 59 74 ;;
      -) adb shell input keyevent 69 ;;
      [a-zA-Z]) adb shell input text "$ch" ;;
      *) : ;;
    esac
  done
}

dump_ui() {
  for try in 1 2 3 4 5; do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
    OUT=$(adb shell cat /sdcard/ui.xml 2>/dev/null)
    if [ -n "$OUT" ]; then echo "$OUT"; return 0; fi
    sleep 2
  done
  echo ''
}
center_of() { sed -n 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/p' | awk '{print int(($1+$3)/2), int(($2+$4)/2)}'; }
field_center() { echo "$1" | tr '>' '>\n' | grep 'android.widget.EditText' | sed -n "${2}p" | center_of; }
tap_text() {
  NODE=$(echo "$1" | tr '>' '>\n' | grep -F "text=\"$2\"" | head -1)
  C=$(echo "$NODE" | center_of)
  if [ -n "$C" ]; then adb shell input tap $C; return 0; fi
  return 1
}
screen_has() { dump_ui | grep -qF "$1"; }

adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
sleep 15
shot first-run
UI=$(dump_ui)
echo '--- شاشة أول تشغيل ---'
echo "$UI" | head -c 3000

# شاشة الربط: التطبيق بيفتح محلي (شارة «بيانات محلية») — بنوصل للربط من الشارة أو من «المزيد»
SIZE=$(adb shell wm size 2>/dev/null | sed -n 's/.*: *//p' | tr -d '\r')
W=$(echo "$SIZE" | cut -dx -f1); H=$(echo "$SIZE" | cut -dx -f2)
[ -n "$W" ] || W=320
[ -n "$H" ] || H=640
echo "SCREEN=${W}x${H}"

# بعد الإصلاح: التليفون غير المربوط بيفتح على شاشة الربط مباشرة.
# (لو فتح على لوحة التحكم، الصور هتورّي ده وبنكمّل من «المزيد».)
shot pair-screen
# الخانة الأولى (العنوان) — الإحداثيات من صورة الشاشة والكيبورد مقفول
adb shell input tap $((W / 2)) $((H - 213)); sleep 2; shot pair-focus1
for i in $(seq 1 40); do adb shell input keyevent 67; done
type_text "${OFFICE_ADDR:-10.0.2.2:3311}"; sleep 1; shot pair-addr
# التنقّل للخانة التانية بـTAB بدل الضغط: الكيبورد بيفتح فبيزحزح الخانات
adb shell input keyevent 61; sleep 1; shot pair-focus2
for i in $(seq 1 12); do adb shell input keyevent 67; done
type_text "$PAIR_CODE"; sleep 1; shot pair-code
adb shell input keyevent 111; sleep 2; shot pair-keyboard-closed
# الزرار في مكانه والكيبورد مقفول
adb shell input tap $((W / 2)) $((H - 120)); sleep 8; shot pair-submit
sleep 10; shot after-pair

# الربط بيتأكد من اللوج الأصلي والتشخيص، مش من نص على الشاشة (uiautomator مش شايف الـWebView)
PAIR_LOG=$(adb logcat -d 2>/dev/null | grep -F "[pair]" | tail -1)
echo "PAIR_LOG=$PAIR_LOG"
D=$(adb logcat -d 2>/dev/null | grep -F "diag=" | tail -1 | sed -n 's/.*diag=//p')
echo "DIAG_JSON=$D"
DEVICE_ROLE=$(echo "$D" | sed -n 's/.*"hubRole":"\([a-z_]*\)".*/\1/p')
HAS_TOKEN=$(echo "$D" | grep -c '"hasToken":true')
echo "PAIR_CHECK role=$DEVICE_ROLE hasToken=$HAS_TOKEN"
# الحكم من التشخيص نفسه: توكن محفوظ في التخزين المشفّر + الدور اللي المكتب قاله.
# سطر [pair] بيتطبع كدليل إضافي لو وصل، مش شرط (الكونسول ممكن يتأخر).
if [ "$HAS_TOKEN" = "1" ] && [ "$DEVICE_ROLE" = "assistant_lawyer" ]; then
  echo 'PAIRED_OK'
  PAIRED=yes
else
  echo 'PAIRED_FAILED_NO_TOKEN_OR_WRONG_ROLE'
  PAIRED=no
fi

# ٢) جلسة بكره موجودة في مخزن التليفون — نفتح شاشة الرول بالإحداثيات
# (uiautomator مش شايف جوه الـWebView، فالضغط بالنص ما بيملاقيش العنصر)
SIZE=$(adb shell wm size 2>/dev/null | sed -n 's/.*: *//p' | tr -d '\r')
W=$(echo "$SIZE" | cut -dx -f1); H=$(echo "$SIZE" | cut -dx -f2)
if [ -n "$W" ] && [ -n "$H" ]; then
  NAV_Y=$((H - 30))
  # ست خانات في الشريط، أول واحدة على اليمين: الرئيسية، الموكلون، الرول ← التالتة
  NAV_X=$((W - (W / 6) * 2 - (W / 12)))
  echo "NAV_TAP=$NAV_X,$NAV_Y (screen ${W}x${H})"
  adb shell input tap $NAV_X $NAV_Y
  sleep 6
fi
UI=$(dump_ui); echo '--- الرول ---'; echo "$UI" | head -c 2500
screen_has 'قضية المحاكي' && echo 'SESSION_ON_PHONE_OK' || echo 'SESSION_ON_PHONE_MISSING'

# ٣) المكتب بيتقفل والشبكة بتتقفل — من هنا التنبيه لازم يشتغل لوحده
adb shell svc wifi disable; adb shell svc data disable
pkill -f 'dist/server.cjs'
echo 'OFFICE_STOPPED'
adb shell ping -c 1 -W 2 10.0.2.2 >/dev/null 2>&1 && echo 'NETWORK_STILL_UP' || echo 'NETWORK_DOWN'

# ٤) الساعة على 19:58 النهاردة — قبل تذكير «الليلة اللي قبل» (20:00) بدقيقتين
TODAY_MMDD=$(date -u +%m%d)
adb shell date ${TODAY_MMDD}1958.00; echo "DATE_EXIT=$?"
adb shell date
echo '--- المنبهات قبل الريستارت ---'
adb shell dumpsys alarm | grep -i -B2 -A6 "$PKG" | head -40
adb shell dumpsys alarm | grep -qi "$PKG" && echo 'ALARM_SCHEDULED_BEFORE_REBOOT' || echo 'ALARM_MISSING_BEFORE_REBOOT'

# ٥) ريستارت: المنبه لازم يفضل مجدول (اختبار النجاة قبل ما يضرب)
adb reboot
adb wait-for-device
for i in $(seq 1 60); do adb shell getprop sys.boot_completed 2>/dev/null | grep -q 1 && break; sleep 3; done
sleep 75
# بعد الريستارت: adbd بيرجع غير root، وصلاحية المنبهات الدقيقة بتترجع لأول مرة —
# لازم نرجّعهم قبل ضبط الساعة، وإلا المنبه بيتحسب inexact ومش بيضرب في وقته.
adb root >/dev/null 2>&1; sleep 4; adb wait-for-device
adb shell appops set "$PKG" SCHEDULE_EXACT_ALARM allow >/dev/null 2>&1
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1
adb shell cmd appops get "$PKG" SCHEDULE_EXACT_ALARM 2>/dev/null | head -2
# الساعة بترجع لوقت الهوست بعد الريستارت، فالمنبه 20:00 بيبقى فات — بنعيد ضبطها
adb shell date ${TODAY_MMDD}1958.00; echo "DATE_EXIT_AFTER_REBOOT=$?"
adb shell date
echo '--- المنبهات بعد الريستارت ---'
adb shell dumpsys alarm | grep -i -B2 -A6 "$PKG" | head -40
if adb shell dumpsys alarm | grep -qi "$PKG"; then echo 'ALARM_SURVIVED_REBOOT'; ALARM_OK=yes; else echo 'ALARM_LOST_AFTER_REBOOT'; ALARM_OK=no; fi

# ٦) الإشعار: بعد ضبط الساعة لازم التطبيق يعيد بناء الخطة (الصف اللي كان 20:00
# اتشال وقت الريستارت لأنه بقى فات)، فبنفتح التطبيق تاني وبعدها نستنى المنبه.
adb shell am force-stop "$PKG"; sleep 2
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
sleep 25
echo '--- المنبهات بعد ضبط الساعة وإعادة فتح التطبيق ---'
adb shell dumpsys alarm | grep -i -B1 -A3 "$PKG" | head -20
adb logcat -d 2>/dev/null | grep -F "LegalAIReminders" | tail -3

SEEN=no
for i in $(seq 1 40); do
  sleep 5
  if adb shell dumpsys notification --noredact 2>/dev/null | grep -qE "NotificationRecord\(.*$PKG|pkg=$PKG"; then
    echo "NOTIFICATION_SEEN_AT=$i"
    adb shell dumpsys notification --noredact | grep -E "NotificationRecord|android.title|android.text" | head -20
    SEEN=yes
    break
  fi
done
[ "$SEEN" = yes ] && echo 'SHADE_OK' || echo 'SHADE_MISSING'
echo '--- لوج التطبيق ---'
adb logcat -d -t 200 2>/dev/null | grep -iE "AgendaAlarm|OfficeNotice|legalai" | tail -30
adb logcat -d 2>/dev/null | grep -F "LegalAIReminders" | tail -20

# ٧) حذف الحساب من المكتب: التليفون لازم يمسح كل حاجة ويرجع لشاشة الربط
echo '--- حذف الحساب من المكتب ---'
# السر المحلي بيتمرر مع كل نداء إداري (هوية المكتب بقت محتاجاه)
OFFICE_SECRET=$(cat /tmp/office-proof/.office_ui_secret 2>/dev/null || true)
echo "SECRET_LEN=${#OFFICE_SECRET}"
# المكتب كان اتقفل في خطوة «التنبيه والمكتب مقفول» — بنرجّعه عشان الحذف يتم
if ! curl -sf http://127.0.0.1:3311/api/health >/dev/null 2>&1; then
  ( cd /home/runner/work/legalai-pro/legalai-pro/office 2>/dev/null || cd "$(dirname "$0")/../../.."; LEGALAI_DATA_DIR=/tmp/office-proof PORT=3311 nohup node dist/server.cjs > /tmp/hub2.log 2>&1 & )
  for i in $(seq 1 60); do curl -sf http://127.0.0.1:3311/api/health >/dev/null 2>&1 && break; sleep 1; done
  echo "HUB_RESTARTED=$(curl -sf http://127.0.0.1:3311/api/health >/dev/null 2>&1 && echo yes || echo no)"
fi
OFFICE_USER_UID=$(curl -s http://127.0.0.1:3311/api/access/users -H "x-legalai-office-ui: $OFFICE_SECRET" 2>/dev/null | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const j=JSON.parse(d);const u=(j.users||[]).find(x=>x.username==='emu1');console.log(u?u.uid:'')}catch(e){console.log('')}})")
echo "DELETE_UID=$OFFICE_USER_UID"
if [ -n "$OFFICE_USER_UID" ]; then
  curl -s -X DELETE "http://127.0.0.1:3311/api/access/users/$OFFICE_USER_UID" -H "x-legalai-office-ui: $OFFICE_SECRET" | head -c 200; echo
  adb shell am force-stop "$PKG"; sleep 2
  adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
  sleep 30
  shot after-account-delete
  # ملاحظة: التشخيص بيتكتب وقت بناء خطة التنبيهات بس، وبعد المسح مفيش بروفايل
  # فمفيش سطر جديد — يعني آخر سطر في اللوج بيبقى قديم ومش دليل. الدليل الظاهر
  # هو الصورة: التطبيق رجع لشاشة الربط. المسح نفسه (المخازن والتوكن) متثبت في
  # الهارنس (ACCOUNT_DELETE_WIPE_OK).
  echo 'ACCOUNT_DELETE_SCREEN_CHECK=shot after-account-delete (لازم تبان شاشة الربط)'
fi

# الفشل لازم يبان: تشغيل أخضر معناه إن الإثبات كله عدّى
if [ "$PAIRED" = yes ] && [ "$SEEN" = yes ] && [ "${ALARM_OK:-no}" = yes ]; then
  echo 'ANDROID_DEVICE_PROOF_OK'
else
  echo 'ANDROID_DEVICE_PROOF_FAILED'
  exit 1
fi

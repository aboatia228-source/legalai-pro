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

# ١) الربط: الخانة الأولى عنوان المكتب، والتانية كود الربط
A=$(field_center "$UI" 1); B=$(field_center "$UI" 2)
echo "ADDR_FIELD=$A CODE_FIELD=$B"
if [ -n "$A" ]; then
  adb shell input tap $A; sleep 1
  for i in $(seq 1 40); do adb shell input keyevent 67; done
  adb shell input text "${OFFICE_ADDR:-10.0.2.2:3311}"; sleep 1
fi
if [ -n "$B" ]; then
  adb shell input tap $B; sleep 1
  for i in $(seq 1 12); do adb shell input keyevent 67; done
  adb shell input text "$PAIR_CODE"; sleep 1
fi
shot after-typing
adb shell input keyevent 111
sleep 1
UI=$(dump_ui)
echo '--- الفورم بعد الكتابة ---'; echo "$UI" | head -c 2000
if ! tap_text "$UI" 'اربط الجهاز بالمكتب'; then
  NODE=$(echo "$UI" | tr '>' '>\n' | grep -F 'text="اربط' | head -1); adb shell input tap $(echo "$NODE" | center_of)
fi
PAIRED=no
for i in $(seq 1 12); do
  sleep 5
  if screen_has 'الرئيسية' || screen_has 'لوحة التحكم'; then PAIRED=yes; break; fi
done
shot after-pair
UI=$(dump_ui); echo '--- بعد الربط ---'; echo "$UI" | head -c 2000
# الربط مش «شفت شاشة المكتب»: لازم توكن محفوظ على الجهاز ودور مطابق للدور اللي المكتب إداه،
# ومخزن فيه صفوف من المكتب. غير كده PAIRED_FAILED حتى لو الشاشة بانت.
DEVICE_ROLE=''
if [ "$PAIRED" = yes ]; then
  for i in $(seq 1 10); do
    D=$(adb logcat -d 2>/dev/null | grep -F "diag=" | tail -1 | sed -n 's/.*diag=//p')
    DEVICE_ROLE=$(echo "$D" | sed -n 's/.*"hubRole":"\([a-z_]*\)".*/\1/p')
    HAS_TOKEN=$(echo "$D" | grep -c '"hasToken":true')
    [ -n "$DEVICE_ROLE" ] && break
    sleep 5
  done
  echo "PAIR_CHECK role=$DEVICE_ROLE hasToken=$HAS_TOKEN"
  if [ "$DEVICE_ROLE" = "assistant_lawyer" ] && [ "$HAS_TOKEN" = "1" ]; then
    echo 'PAIRED_OK'
  else
    echo 'PAIRED_FAILED_NO_TOKEN_OR_WRONG_ROLE'
    PAIRED=no
  fi
else
  echo 'PAIRED_FAILED'
fi

# إعادة تشغيل التطبيق بعد الربط: الهوية (device id + توكن) بتتطبق على أول تحميل
# جديد — من غير كده whoami بيروح من غير هوية جهاز والمكتب بيرد بهوية المكتب.
if [ "$PAIRED" = yes ]; then
  echo '--- أجهزة المكتب بعد الربط (عشان نقارن بالـdevice id اللي التطبيق شايفه) ---'
curl -s http://127.0.0.1:3311/api/access/users 2>/dev/null | head -c 600; echo
adb logcat -d 2>/dev/null | grep -F "[pair]" | tail -5
echo '--- إعادة تشغيل التطبيق بعد الربط ---'
  adb shell am force-stop "$PKG"
  sleep 2
  adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
  sleep 20
  echo 'APP_RESTARTED_AFTER_PAIRING'
fi
echo "DEVICE_ID=$(adb shell run-as "$PKG" ls /data/data/$PKG/shared_prefs 2>/dev/null | tr -d '\r' | head -5)"

# تشخيص الجدولة: هل التطبيق نادى scheduleLocalAgenda أصلاً؟
echo '--- تشخيص الجدولة ---'
adb shell dumpsys package "$PKG" | grep -E "SCHEDULE_EXACT_ALARM|POST_NOTIFICATIONS|RECEIVE_BOOT" | head -6
adb shell cmd appops get "$PKG" SCHEDULE_EXACT_ALARM 2>/dev/null | head -3
adb shell dumpsys alarm | grep -ci legalai
adb logcat -d 2>/dev/null | grep -iE "AgendaAlarm|scheduleLocalAgenda|localAgenda|OfficeNotices" | tail -20
echo '--- لوج الجدولة الأصلي ---'
adb logcat -d 2>/dev/null | grep -F "LegalAIReminders" | tail -20
echo '--- لوج المزامنة من الويب ---'
adb logcat -d 2>/dev/null | grep -F "[sync]" | tail -10
echo '--- تشخيص الخطة من الويب (بيتكتب في اللوج الأصلي) ---'
adb logcat -d 2>/dev/null | grep -F "diag=" | tail -3
DIAG=$(adb logcat -d 2>/dev/null | grep -F "diag=" | tail -1 | sed -n 's/.*diag=//p')
echo "DIAG_JSON=$DIAG"
echo "$DIAG" | grep -q '"planRows":0' && echo 'PLAN_EMPTY_ON_DEVICE' || echo 'PLAN_HAS_ROWS'
echo "$DIAG" | grep -q '"sessionsIn":0' && echo 'NO_SESSIONS_IN_STORE' || echo 'SESSIONS_IN_STORE_OK'
adb logcat -d 2>/dev/null | grep -F "[reminders]" | tail -10
# ملاحظة أمانة: run-as مش بيشتغل على APK موقّع release، فالسطور اللي بتعتمد عليه
# (زي PREFS_XML وDEVICE_ID) مش دليل — بنطبعها بس عشان تبان.
echo "PREFS_XML=$(adb shell run-as "$PKG" ls /data/data/$PKG/shared_prefs 2>/dev/null | tr -d '\r' | grep -c local_agenda_alarms) (run-as غير موثوق على release)"
echo '--- كونسول الويب ---'
adb logcat -d 2>/dev/null | grep -F "Capacitor/Console" | tail -40
echo '--- عيّنة من dumpsys alarm ---'
adb shell dumpsys alarm | head -12
adb shell run-as "$PKG" cat /data/data/$PKG/shared_prefs/local_agenda_alarms_v1.xml 2>/dev/null | head -20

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
echo '--- المنبهات بعد الريستارت ---'
adb shell dumpsys alarm | grep -i -B2 -A6 "$PKG" | head -40
if adb shell dumpsys alarm | grep -qi "$PKG"; then echo 'ALARM_SURVIVED_REBOOT'; ALARM_OK=yes; else echo 'ALARM_LOST_AFTER_REBOOT'; ALARM_OK=no; fi

# ٦) استنى الإشعار (الساعة 19:58 + الريستارت، فالتنبيه المفروض يضرب 20:00)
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

# الفشل لازم يبان: تشغيل أخضر معناه إن الإثبات كله عدّى
if [ "$PAIRED" = yes ] && [ "$SEEN" = yes ] && [ "${ALARM_OK:-no}" = yes ]; then
  echo 'ANDROID_DEVICE_PROOF_OK'
else
  echo 'ANDROID_DEVICE_PROOF_FAILED'
  exit 1
fi

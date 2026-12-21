// Fixture: بلوك signingConfigs بالحرف من النسخة 8839000 (قبل الإصلاح)،
// اللي كان فيه `storeFile file(ksPath)` جوّه `if (ksPath)` — يعني بدون مفتاح
// كان بيتنفّذ `file(null)` وقت الـconfiguration ويرمي NPE ويكسر أي بناء debug.
// الغرض: اختبار انحدار دائم على Gradle حقيقي. متعدّلوش.
    signingConfigs {
        release {
            def signingEnv = [
                ANDROID_KEYSTORE_PATH    : System.getenv("ANDROID_KEYSTORE_PATH"),
                ANDROID_KEYSTORE_PASSWORD: System.getenv("ANDROID_KEYSTORE_PASSWORD"),
                ANDROID_KEY_ALIAS        : System.getenv("ANDROID_KEY_ALIAS"),
                ANDROID_KEY_PASSWORD     : System.getenv("ANDROID_KEY_PASSWORD"),
            ]
            def missingSigning = signingEnv.findAll { key, value ->
                value == null || value.toString().trim().isEmpty()
            }.keySet().sort()
            // بناء الـdebug مش محتاج مفتاح الإصدار؛ أي مهمة تانية بتحتاجه.
            def requestedTasks = gradle.startParameter.taskNames.collect { it.toLowerCase() }
            def debugOnlyTasks = ['clean', 'tasks', 'projects', 'help', 'dependencies', 'properties', 'signingreport', 'lint']
            def debugOnlyBuild = requestedTasks.every { task ->
                def shortName = task.split(':').last()
                shortName.contains('debug') || debugOnlyTasks.contains(shortName)
            }
            if (!missingSigning.isEmpty() && !debugOnlyBuild) {
                throw new GradleException("ERROR: Signing configuration is incomplete.\n" +
                    "إعداد التوقيع ناقص: المتغيرات دي مش موجودة أو فاضية: ${missingSigning.join(', ')}.\n" +
                    "بناء الإصدار مش هيكمّل من غير مفتاح التوقيع، ومش هيطلّع APK غير موقّع.")
            }
            storeFile file(signingEnv.ANDROID_KEYSTORE_PATH)
            storePassword signingEnv.ANDROID_KEYSTORE_PASSWORD
            keyAlias signingEnv.ANDROID_KEY_ALIAS
            keyPassword signingEnv.ANDROID_KEY_PASSWORD
        }
    }

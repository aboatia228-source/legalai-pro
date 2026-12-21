// Harness: بينفّذ بلوك signingConfigs الحقيقي من build.gradle جوه Gradle/Groovy،
// عشان نثبت سلوك بوابة التوقيع من غير ما نبني APK.
// الاستخدام: java -cp <gradle lib jars> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> <task1,task2>
import org.gradle.api.GradleException

def text = new File(args[0]).getText('UTF-8')
def start = text.indexOf('    signingConfigs {')
if (start < 0) { System.err.println('NO_BLOCK'); System.exit(2) }
def depth = 0
def end = -1
for (int i = start; i < text.length(); i++) {
    def ch = text.charAt(i)
    if (ch == '{' as char) depth++
    else if (ch == '}' as char) { depth--; if (depth == 0) { end = i + 1; break } }
}
def block = text.substring(start, end)
def tasks = args[1].split(',').findAll { it }

// graph مزيّف: بيقدّم المهام المطلوبة كأنها الـtask graph النهائي، وبيستدعي
// whenReady فورًا زي ما Gradle بيعمل قبل التنفيذ.
class MockTaskGraph {
    def names
    def whenReady(Closure c) { c([allTasks: names.collect { [name: it] }]) }
}

def prelude = '''
import org.gradle.api.GradleException
class MockSigningConfig {
    def storeFile(v) { this }
    def storePassword(v) { this }
    def keyAlias(v) { this }
    def keyPassword(v) { this }
    def release(Closure c) { c.delegate = this; c.resolveStrategy = Closure.DELEGATE_FIRST; c(); this }
}
// Project.file(null) في Gradle بترمي NPE؛ الهارنس لازم يحاكي ده وإلا
// الاختبار هيفوت عيب زي storeFile file(null).
def file(p) { if (p == null) throw new NullPointerException('path cannot be null'); p }
def signingConfigs(Closure c) { def m = new MockSigningConfig(); c.delegate = m; c.resolveStrategy = Closure.DELEGATE_FIRST; c(); m }
'''

try {
    def shell = new GroovyShell(new Binding([gradle: [
        startParameter: [taskNames: tasks],
        taskGraph: new MockTaskGraph(names: tasks),
    ]]))
    shell.evaluate(prelude + block)
    println 'NO_THROW'
} catch (Throwable t) {
    // الفشل لازم يكون GradleException من بوابة التوقيع نفسها، مش خطأ تجميع.
    def isGate = (t instanceof GradleException) && String.valueOf(t.message).startsWith('ERROR: Signing configuration is incomplete.')
    println(isGate ? 'THROW_SIGNING' : 'THROW_OTHER: ' + t.class.name + ': ' + String.valueOf(t.message).take(160))
}

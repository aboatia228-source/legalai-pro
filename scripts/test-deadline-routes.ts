import assert from 'node:assert/strict';
import express from 'express';
import { registerJudicialAiRoutes } from '../server/judicialAiRoutes';

const app = express();
app.use(express.json());
registerJudicialAiRoutes(app);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => server.once('listening', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('No address');
const base = `http://127.0.0.1:${address.port}`;
const call = async (path: string, body: object) => {
  const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(response.status, 200);
  return response.json();
};
const search = (question: string) => call('/api/assistant/search', { question });
const chat = (message: string, messages: object[] = []) => call('/api/ai/assistant-chat', { message, messages });
const supported = 'ما الميعاد العام لاستئناف الأحكام المدنية؟';
const holds = [
  'ميعاد استئناف الحكم الجنائي في الجنح',
  'أقدر أستأنف حكم الجنحة الغيابي لحد امتى؟',
  'اعمل معارضة في حكم جنحة بعد كام يوم؟',
  'إمتى آخر يوم للاعتراض على حكم غيابي في الجنح؟',
  'هل ينفع أعارض حكم جنحة غيابي؟',
  'مهلة الطعن على أمر النيابة العامة بالإفراج قد إيه؟',
  'بعد كام يوم يسقط النقض على حكم الطلاق؟',
  'حكم التطليق ينفع أنقضه لحد امتى؟',
  'ميعاد المعارضة في الحكم الغيابي المدني',
  'فاضل لي كام يوم أستأنف حكم مدني صدر امبارح؟',
  'امتى ينتهي ميعاد استئناف حكم عمالي؟',
  'إمتى أقدم طعن؟',
  'مواعيد إخلاء العين المؤجرة من غير إنذار',
  'أخر يوم لتقديم التظلم في قضايا الضرائب',
  'ميعاد تقادم المطالبة المدنية بعد الاستئناف',
];
try {
  const hit = await search(supported);
  assert.equal(hit.deadlinePolicy, 1);
  assert.equal(hit.deadlineQuestion, true);
  assert.deepEqual(hit.deadlines.map((d: { id: string }) => d.id), ['appeal_civil']);
  assert.match(hit.deadlines[0].text, /أربعون يوماً ما لم ينص القانون على غير ذلك/);
  assert.match(hit.deadlines[0].citation, /٢٢٧/);
  assert.deepEqual(hit.documents, []);
  assert.equal(hit.deadlines[0].start, undefined);
  assert.equal(hit.deadlines[0].interruption, undefined);
  const cited = await chat(supported);
  assert.match(cited.result.reply, /تنبيه التحقق/);
  assert.match(cited.result.reply, /٢٢٧/);
  for (const question of holds) {
    const empty = await search(question);
    assert.equal(empty.deadlineQuestion, true, question);
    assert.equal(empty.found, false, question);
    assert.deepEqual(empty.deadlines, [], question);
    assert.deepEqual(empty.documents, [], question);
  }
  for (const message of [holds[0], holds[3], holds[6], holds[8], holds[11]]) {
    const empty = await chat(message);
    assert.match(empty.result.reply, /لم أجد/);
    assert.match(empty.result.reply, /تنبيه التحقق/);
    assert.doesNotMatch(empty.result.reply, /عشرة أيام|ستون يوماً|أربعون يوماً/);
    assert.deepEqual(empty.citations, []);
  }
  const followUp = await chat('طيب ينفع كده؟', [{ from: 'user', text: holds[3] }]);
  assert.match(followUp.result.reply, /لم أجد/);
  assert.deepEqual(followUp.citations, []);
  const keyword = await search('هات نص المادة عن إعلان الحكم الغيابي من قانون الإجراءات الجنائية الجديد');
  assert.equal(keyword.documents.some((d: { law: string }) => d.law === '174/2025'), false);
  console.log(`PASS: cited civil appeal, ${holds.length} held or ambiguous searches, hold through chat, follow-up, and deferred code exclusion`);
} finally {
  server.close();
}

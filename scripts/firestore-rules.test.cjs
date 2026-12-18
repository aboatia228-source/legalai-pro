/* Rules unit tests for the LegalAI Pro role & permission model.
 * Run inside the Firestore emulator:
 *   npx firebase emulators:exec --only firestore --project demo-legalai "node test-rules.cjs"
 */
const fs = require('fs');
const path = require('path');
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, writeBatch } = require('firebase/firestore');

const RULES = fs.readFileSync(path.join(__dirname, 'firestore.rules'), 'utf8');

const GM = { uid: 'gm1', email: 'gm@office.test' };
const BM = { uid: 'bm1', email: 'bm@office.test' };
const ASSIST = { uid: 'as1', email: 'assistant@office.test' };
const DISABLED = { uid: 'off1', email: 'off@office.test' };

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log('PASS', name);
  } catch (err) {
    failed++;
    console.log('FAIL', name, '-', String(err && err.message ? err.message : err).split('\n')[0]);
  }
}

(async () => {
  const testEnv = await initializeTestEnvironment({
    projectId: 'demo-legalai',
    firestore: { rules: RULES },
  });

  const auth = (u) => testEnv.authenticatedContext(u.uid, { email: u.email, email_verified: true });

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', GM.uid), { uid: GM.uid, email: GM.email, role: 'general_manager', branchId: 'main', disabled: false });
    await setDoc(doc(db, 'users', BM.uid), { uid: BM.uid, email: BM.email, role: 'branch_manager', branchId: 'br1', disabled: false });
    await setDoc(doc(db, 'users', ASSIST.uid), { uid: ASSIST.uid, email: ASSIST.email, role: 'assistant_lawyer', branchId: 'br1', disabled: false });
    await setDoc(doc(db, 'users', DISABLED.uid), { uid: DISABLED.uid, email: DISABLED.email, role: 'branch_manager', branchId: 'br1', disabled: true });

    await setDoc(doc(db, 'clients', 'c-main'), { name: 'A', branchId: 'main' });
    await setDoc(doc(db, 'clients', 'c-br1'), { name: 'B', branchId: 'br1' });

    await setDoc(doc(db, 'finance_transactions', 'tx-office-br1'), { amount: 500, type: 'income', scope: 'office', branchId: 'br1', created_by_uid: BM.uid });
    await setDoc(doc(db, 'finance_transactions', 'tx-field-own'), { amount: 20, type: 'expense', scope: 'field', branchId: 'br1', created_by_uid: ASSIST.uid });
    await setDoc(doc(db, 'finance_transactions', 'tx-field-other'), { amount: 30, type: 'expense', scope: 'field', branchId: 'br1', created_by_uid: 'someone-else' });

    await setDoc(doc(db, 'executions', 'ex-br1'), { action: 'x', branchId: 'br1' });
    await setDoc(doc(db, 'office_workspaces', 'ws1'), { data: {} });
  });

  // ---- branch scoping -----------------------------------------------------
  await check('GM reads any branch client', async () => {
    const db = auth(GM).firestore();
    await assertSucceeds(getDoc(doc(db, 'clients', 'c-br1')));
  });

  await check('branch manager reads own branch client', async () => {
    const db = auth(BM).firestore();
    await assertSucceeds(getDoc(doc(db, 'clients', 'c-br1')));
  });

  await check('branch manager denied another branch client', async () => {
    const db = auth(BM).firestore();
    await assertFails(getDoc(doc(db, 'clients', 'c-main')));
  });

  await check('assistant reads own branch client', async () => {
    const db = auth(ASSIST).firestore();
    await assertSucceeds(getDoc(doc(db, 'clients', 'c-br1')));
  });

  await check('assistant denied execution notices', async () => {
    const db = auth(ASSIST).firestore();
    await assertFails(getDoc(doc(db, 'executions', 'ex-br1')));
  });

  await check('branch manager reads execution notices', async () => {
    const db = auth(BM).firestore();
    await assertSucceeds(getDoc(doc(db, 'executions', 'ex-br1')));
  });

  // ---- finance ------------------------------------------------------------
  await check('assistant denied office finance', async () => {
    const db = auth(ASSIST).firestore();
    await assertFails(getDoc(doc(db, 'finance_transactions', 'tx-office-br1')));
  });

  await check('assistant reads own field expense', async () => {
    const db = auth(ASSIST).firestore();
    await assertSucceeds(getDoc(doc(db, 'finance_transactions', 'tx-field-own')));
  });

  await check("assistant denied another user's field expense", async () => {
    const db = auth(ASSIST).firestore();
    await assertFails(getDoc(doc(db, 'finance_transactions', 'tx-field-other')));
  });

  await check('assistant can create own field expense', async () => {
    const db = auth(ASSIST).firestore();
    await assertSucceeds(
      setDoc(doc(db, 'finance_transactions', 'tx-new-field'), {
        amount: 15, type: 'expense', scope: 'field', branchId: 'br1', created_by_uid: ASSIST.uid,
      })
    );
  });

  await check('assistant cannot create an income receipt', async () => {
    const db = auth(ASSIST).firestore();
    await assertFails(
      setDoc(doc(db, 'finance_transactions', 'tx-bad'), {
        amount: 900, type: 'income', scope: 'office', branchId: 'br1', created_by_uid: ASSIST.uid,
      })
    );
  });

  await check('branch manager creates office finance in own branch', async () => {
    const db = auth(BM).firestore();
    await assertSucceeds(
      setDoc(doc(db, 'finance_transactions', 'tx-bm'), {
        amount: 100, type: 'expense', scope: 'office', branchId: 'br1', created_by_uid: BM.uid,
      })
    );
  });

  // ---- users & roles ------------------------------------------------------
  await check('user cannot change their own role', async () => {
    const db = auth(BM).firestore();
    await assertFails(updateDoc(doc(db, 'users', BM.uid), { role: 'general_manager' }));
  });

  await check('assistant cannot change their own role', async () => {
    const db = auth(ASSIST).firestore();
    await assertFails(updateDoc(doc(db, 'users', ASSIST.uid), { role: 'general_manager' }));
  });

  await check('branch manager cannot change another user role', async () => {
    const db = auth(BM).firestore();
    await assertFails(updateDoc(doc(db, 'users', ASSIST.uid), { role: 'general_manager' }));
  });

  await check('GM changes another user role', async () => {
    const db = auth(GM).firestore();
    await assertSucceeds(updateDoc(doc(db, 'users', ASSIST.uid), { role: 'branch_manager', branchId: 'br1', disabled: false }));
  });

  await check('GM cannot change their own role', async () => {
    const db = auth(GM).firestore();
    await assertFails(updateDoc(doc(db, 'users', GM.uid), { role: 'assistant_lawyer' }));
  });

  await check('GM can edit their own display name', async () => {
    const db = auth(GM).firestore();
    await assertSucceeds(updateDoc(doc(db, 'users', GM.uid), { displayName: 'المستشار', role: 'general_manager', branchId: 'main', disabled: false }));
  });

  await check('disabled account can still read its own profile', async () => {
    const db = auth(DISABLED).firestore();
    await assertSucceeds(getDoc(doc(db, 'users', DISABLED.uid)));
  });

  await check('disabled account is refused everything', async () => {
    const db = auth(DISABLED).firestore();
    await assertFails(getDoc(doc(db, 'clients', 'c-br1')));
  });

  await check('branch manager cannot read the users list', async () => {
    const db = auth(BM).firestore();
    await assertFails(getDoc(doc(db, 'users', ASSIST.uid)));
  });

  await check('user reads their own profile', async () => {
    const db = auth(BM).firestore();
    await assertSucceeds(getDoc(doc(db, 'users', BM.uid)));
  });

  // ---- bulk workspace -----------------------------------------------------
  await check('assistant denied the bulk workspace document', async () => {
    const db = auth(ASSIST).firestore();
    await assertFails(getDoc(doc(db, 'office_workspaces', 'ws1')));
  });

  await check('GM reads the bulk workspace document', async () => {
    const db = auth(GM).firestore();
    await assertSucceeds(getDoc(doc(db, 'office_workspaces', 'ws1')));
  });

  // ---- invite claim & bootstrap ------------------------------------------
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'invites', 'new@office.test'), {
      email: 'new@office.test', role: 'assistant_lawyer', branchId: 'br1',
    });
  });

  await check('invited account claims its own profile', async () => {
    const db = testEnv.authenticatedContext('new1', { email: 'new@office.test', email_verified: true }).firestore();
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', 'new1'), {
      uid: 'new1', email: 'new@office.test', role: 'assistant_lawyer', branchId: 'br1', disabled: false,
    });
    batch.delete(doc(db, 'invites', 'new@office.test'));
    await assertSucceeds(batch.commit());
  });

  await check('invite claim works with mixed-case email', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'invites', 'mixed@office.test'), {
        email: 'mixed@office.test', role: 'branch_manager', branchId: 'br2',
      });
    });
    const db = testEnv.authenticatedContext('mix1', { email: 'Mixed@Office.Test', email_verified: true }).firestore();
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', 'mix1'), {
      uid: 'mix1', email: 'mixed@office.test', role: 'branch_manager', branchId: 'br2', disabled: false,
    });
    batch.delete(doc(db, 'invites', 'mixed@office.test'));
    await assertSucceeds(batch.commit());
  });

  await check('uninvited account cannot invent a general manager profile', async () => {
    const db = testEnv.authenticatedContext('x1', { email: 'x@office.test', email_verified: true }).firestore();
    await assertFails(
      setDoc(doc(db, 'users', 'x1'), { uid: 'x1', email: 'x@office.test', role: 'general_manager', branchId: 'main', disabled: false })
    );
  });

  await check('bootstrap claim works once', async () => {
    const db = testEnv.authenticatedContext('first1', { email: 'first@office.test', email_verified: true }).firestore();
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', 'first1'), { uid: 'first1', email: 'first@office.test', role: 'general_manager', branchId: 'main', disabled: false });
    batch.set(doc(db, 'meta', 'bootstrap'), { claimedBy: 'first1' });
    await assertSucceeds(batch.commit());
  });

  await check('a second bootstrap claim is refused', async () => {
    const db = testEnv.authenticatedContext('second1', { email: 'second@office.test', email_verified: true }).firestore();
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', 'second1'), { uid: 'second1', email: 'second@office.test', role: 'general_manager', branchId: 'main', disabled: false });
    batch.set(doc(db, 'meta', 'bootstrap'), { claimedBy: 'second1' });
    await assertFails(batch.commit());
  });

  await testEnv.clearFirestore();
  await testEnv.cleanup();

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})().catch((err) => {
  console.error('test harness error', err);
  process.exit(2);
});

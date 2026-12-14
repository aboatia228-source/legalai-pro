import io

p = 'server.ts'
s = open(p, encoding='utf-8').read()

imports = """} from './src/utils/syncNormalizer';
import {
  createAccessController,
  createStoreRoleDirectory,
  type AccessMode,
} from './src/server/accessControl';
import {
  applyVersionGuard,
  appendAuditLog,
  appendConflicts,
  recordTime,
  recordVersion,
  resolveConflict,
} from './src/server/syncMerge';
import {
  aiConfigSummary,
  checkAiHealth,
  generateText as generateAiText,
  resolveAiConfig,
  type AiConfig,
} from './src/server/aiService';"""
s = s.replace("} from './src/utils/syncNormalizer';", imports, 1)

s = s.replace("  const PORT = 3000;", "  const PORT = Number(process.env.PORT) || 3000;", 1)

block = open('/tmp/access_block.txt', encoding='utf-8').read()
anchor = "  registerJudicialAiRoutes(app);"
s = s.replace(anchor, block + "\n\n" + anchor, 1)

push_old = "      let data = unpackAndroidQueuePayload(rawBody.payload || rawBody.data || rawBody.delta || rawBody);"
push_new = """      let data = unpackAndroidQueuePayload(rawBody.payload || rawBody.data || rawBody.delta || rawBody);

      // سلطة جهاز المكتب: لا يُخزَّن أي سجل لا يملكه صاحبه (الفرع/الدور).
      const pushed = accessControl.sanitizePush(req, data);
      if (pushed.dropped > 0) {
        console.warn('[access] dropped', pushed.dropped, 'records from an unauthorized push');
      }
      data = pushed.data;

      // دمج النسخ: النسخة الأحدث تفوز، والتعارض ينتظر قرار المدير العام.
      const versioned = applyVersionGuard(
        officeDbStore && typeof officeDbStore === 'object' ? officeDbStore : {},
        data,
        reqDeviceId(req),
        hubActorOf(req).profile?.uid || ''
      );
      data = versioned.data;"""
s = s.replace(push_old, push_new, 1)

store_old = """        deletedIds: mergedDeletedIds,
        tombstones: mergedTombstones,
        updated_at: new Date().toISOString(),
      };"""
store_new = """        deletedIds: mergedDeletedIds,
        tombstones: mergedTombstones,
        auditLog: appendAuditLog((store as any).auditLog, versioned.superseded),
        pendingConflicts: appendConflicts((store as any).pendingConflicts, versioned.conflicts),
        updated_at: new Date().toISOString(),
      };"""
s = s.replace(store_old, store_new, 1)

open(p, 'w', encoding='utf-8').write(s)
print('patched server.ts')

import type { Express, Request, Response } from 'express';
import { generateText as generateLocalAiText, resolveAiConfig, DEFAULT_MODEL } from '../src/server/aiService';
import { runJudicialPipeline } from '../src/lib/judicial/pipeline';
import {
  evidenceLines,
  recordCitationUsage,
  searchLegalCorpus,
  corpusCandidates,
  corpusFileIfPresent,
  listLibraryDocuments,
  getLibraryDocument,
  libraryInventory,
  topCitedArticles,
} from '../src/lib/judicial/assistantCorpus';
import { deadlineTopic, formatDeadlineReply } from '../src/lib/judicial/deadlineReply';
import { isProgramQuestion, findProgramFacts } from '../src/lib/program/programKnowledge';
import { checkCitationCoverage, coverageWarning } from '../src/lib/judicial/citationCheck';

/**
 * Local-model adapter.
 *
 * The drafting routes keep the same request/response shape they always had,
 * (`ai.models.generateContent({ model, contents, config })`). This adapter keeps
 * that shape but sends the prompt to the office hub's local model (Ollama by
 * default). Structured-output hints are ignored: the prompt already asks for
 * JSON, and the routes parse the text.
 */
const Type: any = { OBJECT: 'object', STRING: 'string', ARRAY: 'array', NUMBER: 'number', INTEGER: 'integer', BOOLEAN: 'boolean' };
const ThinkingLevel: any = { HIGH: 'high', LOW: 'low', MEDIUM: 'medium' };

type LocalModelClient = {
  models: { generateContent: (args: any) => Promise<{ text: string }> };
};

type RateBucket = { startedAt: number; count: number };

const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

const VALID_TABS = new Set([
  'dashboard',
  'clients',
  'calendar-sessions',
  'cases',
  'case-document-scanner',
  'review-cases',
  'finance',
  'notes',
  'execution-notices',
  'borrowing',
  'ai-assistant',
  'gov-browser',
  'encyclopedia',
  'mesh-sync',
  'settings',
]);

function createLocalModelClient(): LocalModelClient | null {
  // Always available: the model lives on the office hub, not behind an API key.
  return {
    models: {
      async generateContent(args: any) {
        const contents = Array.isArray(args?.contents) ? args.contents : [args?.contents];
        const prompt = contents
          .map((part: any) => (typeof part === 'string' ? part : String(part?.text || '')))
          .filter(Boolean)
          .join('\n\n');
        const system =
          typeof args?.config?.systemInstruction === 'string' ? args.config.systemInstruction : undefined;
        const result = await generateLocalAiText({ system, prompt }, resolveAiConfig());
        return { text: result.text };
      },
    },
  };
}

function resolveModel(): string {
  // اسم الموديل بييجي من إعدادات المكتب (المحرك المحلي المدمج)، ومفيش اسم
  // مزوّد سحابي هنا ولا متغير بيئة لمزوّد خارجي.
  return String(resolveAiConfig().model || DEFAULT_MODEL);
}

function clampText(value: unknown, maxLength = 12000): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function parseJsonOutput<T>(rawText: string | undefined, fallback: T): T {
  const raw = (rawText || '').trim();
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    const cleaned = raw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    try {
      return JSON.parse(cleaned) as T;
    } catch {
      return fallback;
    }
  }
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: any;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error: any) {
      lastError = error;
      const msg = String(error?.message || '');
      const status = Number(error?.status || error?.code || 0);
      const isTransient =
        status === 429 ||
        status === 503 ||
        /429|503|RESOURCE_EXHAUSTED|UNAVAILABLE|ECONNRESET|ETIMEDOUT/i.test(msg);
      if (!isTransient || attempt === maxRetries) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 750 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

function mapLocalModelError(error: any): { status: number; message: string } {
  const rawMessage = String(error?.message || '');
  const status = Number(error?.status || error?.code || 0);

  if (
    status === 403 ||
    /PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(rawMessage)
  ) {
    return {
      status: 403,
      message:
        'تعذر الوصول إلى النموذج المحلي على جهاز المكتب.',
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage)) {
    return {
      status: 429,
      message:
        'خدمة الذكاء المحلي مشغولة دلوقتي. استنى لحظات وكرر الطلب.',
    };
  }
  if (status === 404 || /NOT_FOUND|is not found for API version/i.test(rawMessage)) {
    return {
      status: 404,
      message:
        'نموذج الذكاء المحلي مش جاهز على جهاز المكتب. البرنامج بيجهّزه لوحده؛ استنى لحد ما يخلص أو راجع حالة الذكاء الصناعي في الإعدادات.',
    };
  }
  return {
    status: 500,
    message: `تعذرت معالجة الطلب القضائي الذكي: ${rawMessage || 'خطأ غير متوقع'}`,
  };
}

function serializeCaseContext(ctx: any): string {
  if (!ctx || typeof ctx !== 'object') return 'لا توجد قضية محددة مرتبطة حالياً.';
  const lines: string[] = [];
  if (ctx.caseNo) lines.push(`رقم القضية: ${clampText(ctx.caseNo, 160)}`);
  if (ctx.appealNo) lines.push(`رقم الاستئناف: ${clampText(ctx.appealNo, 160)}`);
  if (ctx.court) lines.push(`المحكمة المختصة: ${clampText(ctx.court, 200)}`);
  if (ctx.chamber) lines.push(`الدائرة: ${clampText(ctx.chamber, 120)}`);
  if (ctx.subject) lines.push(`موضوع الدعوى: ${clampText(ctx.subject, 500)}`);
  if (ctx.status) lines.push(`الحالة الحالية: ${clampText(ctx.status, 160)}`);
  if (ctx.client) {
    lines.push(
      `الموكل: ${clampText(ctx.client, 200)}${ctx.clientRole ? ` (${clampText(ctx.clientRole, 80)})` : ''}`
    );
  }
  if (ctx.clientAddress) lines.push(`عنوان الموكل: ${clampText(ctx.clientAddress, 250)}`);
  if (ctx.opponent) {
    lines.push(
      `الخصم: ${clampText(ctx.opponent, 200)}${ctx.opponentRole ? ` (${clampText(ctx.opponentRole, 80)})` : ''}`
    );
  }
  if (ctx.finalRuling) lines.push(`الحكم / المنطوق: ${clampText(ctx.finalRuling, 1000)}`);
  if (ctx.caseNotes) lines.push(`ملاحظات ملف القضية: ${clampText(ctx.caseNotes, 1500)}`);

  if (Array.isArray(ctx.sessions) && ctx.sessions.length > 0) {
    lines.push('\nسجل الجلسات والقرارات المرتبطة:');
    ctx.sessions.slice(0, 12).forEach((s: any, i: number) => {
      lines.push(
        `${i + 1}. تاريخ ${clampText(s?.date, 30)} — المحكمة: ${clampText(s?.court, 120)} — المطلوب: ${clampText(s?.action, 250)} — القرار: ${clampText(s?.decision, 250) || 'غير مسجل'}`
      );
    });
  }

  if (Array.isArray(ctx.executions) && ctx.executions.length > 0) {
    lines.push('\nجدول الإعلانات والتنفيذ المرتبط:');
    ctx.executions.slice(0, 10).forEach((ex: any, i: number) => {
      lines.push(
        `${i + 1}. [${clampText(ex?.type, 80)}] بتاريخ ${clampText(ex?.date, 30)} — ${clampText(ex?.caseType, 180)} — الإجراء: ${clampText(ex?.action, 250)}`
      );
    });
  }

  if (Array.isArray(ctx.notes) && ctx.notes.length > 0) {
    lines.push('\nالمذكرات والملاحظات القانونية المسجلة:');
    ctx.notes.slice(0, 8).forEach((n: any, i: number) => {
      lines.push(
        `${i + 1}. (${clampText(n?.category, 60) || 'ملاحظة'}) ${clampText(n?.title, 180)}: ${clampText(n?.content, 800)}`
      );
    });
  }

  if (Array.isArray(ctx.documents) && ctx.documents.length > 0) {
    lines.push('\nالمستندات والملفات الممسوحة المحفوظة للقضية:');
    ctx.documents.slice(0, 10).forEach((d: any, i: number) => {
      const extracted = clampText(d?.extractedText, 3500);
      lines.push(
        `${i + 1}. [${clampText(d?.category, 60) || 'مستند'}] ${clampText(d?.title, 180)}${
          extracted ? `\n   النص المستخرج:\n   ${extracted}` : ' (ملف ممسوح بدون نص مستخرج مسبقاً)'
        }`
      );
    });
  }

  return lines.join('\n');
}

export function registerJudicialAiRoutes(app: Express): void {
  const rateBuckets = new Map<string, RateBucket>();

  const checkRateLimit = (req: Request, res: Response): boolean => {
    const key = req.ip || req.socket.remoteAddress || 'office';
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (bucket && now - bucket.startedAt < 60_000) {
      if (bucket.count >= 20) {
        res.status(429).json({
          error: 'تم بلوغ الحد المؤقت للطلبات القضائية الذكية في الدقيقة. يرجى المحاولة بعد لحظات.',
        });
        return false;
      }
      rateBuckets.set(key, { ...bucket, count: bucket.count + 1 });
    } else {
      rateBuckets.set(key, { startedAt: now, count: 1 });
    }
    return true;
  };

  // 1) صياغة العرائض والمذكرات والدفوع وتنقيحها لاستوديو A4
  app.post('/api/ai/judicial-draft', async (req: Request, res: Response) => {
    if (!checkRateLimit(req, res)) return;
    const ai = createLocalModelClient();
    if (!ai) {
      return res.status(503).json({
        error: 'خدمة الذكاء القضائي غير مفعّلة بعد. شغّل نموذج الذكاء الصناعي المحلي على جهاز المكتب واضبط LEGALAI_AI_MODEL.',
      });
    }

    try {
      const mode = clampText(req.body?.mode, 40) || 'full_draft';
      const category = clampText(req.body?.category, 40) || 'civil';
      const lawsuitType = clampText(req.body?.lawsuitType, 300);
      const court = clampText(req.body?.court, 240);
      const caseTypeLabel = clampText(req.body?.caseTypeLabel, 120);
      const plaintiff = clampText(req.body?.plaintiff, 240);
      const plaintiffRole = clampText(req.body?.plaintiffRole, 100);
      const plaintiffGender = req.body?.plaintiffGender === 'female' ? 'female' : 'male';
      const defendant = clampText(req.body?.defendant, 240);
      const defendantRole = clampText(req.body?.defendantRole, 100);
      const facts = clampText(req.body?.facts, 9000);
      const legalArticles = clampText(req.body?.legalArticles, 3000);
      const customRequests = clampText(req.body?.customRequests, 3000);
      const opponentArguments = clampText(req.body?.opponentArguments, 5000);
      const promptInstruction = clampText(req.body?.promptInstruction, 3000);
      const includeDocuments = Boolean(req.body?.includeDocuments ?? true);

      const ctxObj = req.body?.caseContext
        ? {
            ...req.body.caseContext,
            documents: includeDocuments ? req.body.caseContext?.documents : [],
          }
        : null;
      const contextText = serializeCaseContext(ctxObj);

      // الصياغة تمر الآن على مسار استدلالي: استرجاع المواد من مكتبته ثم خطة ثم صياغة ثم تحقق.
      const model = async (call: { system?: string; prompt: string }) => {
        const response = await withRetry(() =>
          generateLocalAiText({ system: call.system, prompt: call.prompt }, resolveAiConfig())
        );
        return response.text;
      };

      const documentsText = includeDocuments
        ? (ctxObj?.documents || [])
            .map((doc: any) => String(doc?.extractedText || '').trim())
            .filter(Boolean)
            .join('\n')
        : '';

      const { result, trace } = await runJudicialPipeline(
        {
          mode: mode as 'full_draft' | 'defenses_enrich' | 'refine_text' | 'rebuttal',
          category,
          lawsuitType,
          court,
          caseTypeLabel,
          plaintiff,
          plaintiffRole,
          plaintiffGender,
          defendant,
          defendantRole,
          facts,
          legalArticles,
          customRequests,
          opponentArguments,
          promptInstruction,
          caseContextText: contextText,
          typedContext: contextText,
          extractedDocuments: documentsText,
        },
        { model, maxRepairs: 1 }
      );

      return res.json({ success: true, result, trace });
    } catch (error: any) {
      console.error('Judicial AI draft error:', error);
      const mapped = mapLocalModelError(error);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 2) تحليل ملف القضية والمستندات المحلية الممسوحة واستخراج الدفوع والثغرات
  app.post('/api/ai/analyze-case-dossier', async (req: Request, res: Response) => {
    if (!checkRateLimit(req, res)) return;
    const ai = createLocalModelClient();
    if (!ai) {
      return res.status(503).json({
        error: 'خدمة التحليل الذكي غير مفعّلة بعد. شغّل نموذج الذكاء الصناعي المحلي على جهاز المكتب واضبط LEGALAI_AI_MODEL.',
      });
    }

    try {
      const focusQuestion = clampText(req.body?.focusQuestion, 2000);
      const contextText = serializeCaseContext(req.body?.caseContext);
      const rawAttachments = Array.isArray(req.body?.attachments) ? req.body.attachments.slice(0, 4) : [];

      const parts: Array<any> = [];
      let totalBase64Bytes = 0;

      for (const att of rawAttachments) {
        const mimeType = typeof att?.mimeType === 'string' ? att.mimeType.trim().toLowerCase() : '';
        if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(mimeType)) continue;
        const rawBase64 = typeof att?.base64Data === 'string' ? att.base64Data : '';
        const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '').trim();
        if (!cleanBase64) continue;
        if (cleanBase64.length > 14_000_000) {
          return res.status(413).json({
            error: `الملف "${clampText(att?.title, 100) || 'المرفق'}" يتجاوز الحد المسموح للفحص المباشر.`,
          });
        }
        totalBase64Bytes += cleanBase64.length;
        if (totalBase64Bytes > 24_000_000) {
          return res.status(413).json({
            error: 'إجمالي حجم المستندات المرفقة في جلسة الفحص الواحدة كبير جداً. يرجى اختيار ملفات أقل.',
          });
        }
        parts.push({
          text: `مستند مرفق للفحص بعنوان: ${clampText(att?.title, 200) || 'مستند قضائي'}`,
        });
        parts.push({
          inlineData: {
            mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
            data: cleanBase64,
          },
        });
      }

      const systemInstruction = [
        'أنت خبير فحص ملفات القضايا والمنازعات في مكتب محاماة مصري.',
        'مهمتك قراءة ملف القضية وسجل الجلسات والإعلانات والمستندات المرفقة (PDF أو صور أو نصوص مستخرجة) بدقة متناهية، لاستخلاص التكييف القانوني السليم، كشف الثغرات الشكلية والموضوعية، اقتراح الدفوع القانونية المدعومة بمواد القانون المصري، تحديد المستندات الناقصة، واقتراح الإجراءات العاجلة ومواعيدها.',
        'أعد الإجابة بصيغة JSON مطابقة للمخطط المحدد فقط.',
      ].join('\n');

      parts.push({
        text: [
          `تاريخ اليوم المرجعي: ${new Date().toISOString().split('T')[0]}`,
          focusQuestion ? `سؤال أو محور تركيز المحامي:\n${focusQuestion}` : '',
          `\nبيانات ملف القضية وسجلاتها المحلية:\n${contextText}`,
        ]
          .filter(Boolean)
          .join('\n\n'),
      });

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: resolveModel(),
          contents: parts,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                executiveSummary: { type: Type.STRING },
                legalQualification: { type: Type.STRING },
                strengthPoints: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                gapsAndRisks: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      severity: { type: Type.STRING },
                      title: { type: Type.STRING },
                      detail: { type: Type.STRING },
                      remedy: { type: Type.STRING },
                    },
                  },
                },
                recommendedDefenses: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      type: { type: Type.STRING },
                      legalBasis: { type: Type.STRING },
                      argumentText: { type: Type.STRING },
                    },
                  },
                },
                missingDocuments: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                urgentActions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      suggestedType: { type: Type.STRING },
                      suggestedDate: { type: Type.STRING },
                      detail: { type: Type.STRING },
                    },
                  },
                },
              },
            },
          },
        })
      );

      const parsed = parseJsonOutput(response.text, {
        executiveSummary: '',
        legalQualification: '',
        strengthPoints: [],
        gapsAndRisks: [],
        recommendedDefenses: [],
        missingDocuments: [],
        urgentActions: [],
      });

      res.json({
        success: true,
        report: {
          executiveSummary: String(parsed.executiveSummary || ''),
          legalQualification: String(parsed.legalQualification || ''),
          strengthPoints: Array.isArray(parsed.strengthPoints) ? parsed.strengthPoints : [],
          gapsAndRisks: Array.isArray(parsed.gapsAndRisks) ? parsed.gapsAndRisks : [],
          recommendedDefenses: Array.isArray(parsed.recommendedDefenses) ? parsed.recommendedDefenses : [],
          missingDocuments: Array.isArray(parsed.missingDocuments) ? parsed.missingDocuments : [],
          urgentActions: Array.isArray(parsed.urgentActions) ? parsed.urgentActions : [],
        },
      });
    } catch (error: any) {
      console.error('Case dossier analysis error:', error);
      const mapped = mapLocalModelError(error);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 3) مستشار مواعيد الطعن والسوابق القضائية والإجراءات المصرية
  app.post('/api/ai/deadlines-research', async (req: Request, res: Response) => {
    if (!checkRateLimit(req, res)) return;
    const ai = createLocalModelClient();
    if (!ai) {
      return res.status(503).json({
        error: 'خدمة الاستعلام القانوني غير مفعّلة بعد. شغّل نموذج الذكاء الصناعي المحلي على جهاز المكتب واضبط LEGALAI_AI_MODEL.',
      });
    }

    try {
      const queryType = clampText(req.body?.queryType, 40) || 'mixed';
      const actionOrJudgmentType = clampText(req.body?.actionOrJudgmentType, 250);
      const eventDate = clampText(req.body?.eventDate, 40);
      const courtDegree = clampText(req.body?.courtDegree, 150);
      const queryText = clampText(req.body?.queryText, 4000);
      const contextText = req.body?.caseContext ? serializeCaseContext(req.body.caseContext) : '';
      const todayIso = new Date().toISOString().split('T')[0];

      if (!actionOrJudgmentType && !queryText) {
        return res.status(400).json({ error: 'يرجى تحديد نوع الإجراء أو كتابة السؤال القانوني أولاً.' });
      }

      const systemInstruction = [
        'أنت باحث قانوني مصري متخصص في قانون المرافعات المدنية والتجارية، قانون الإجراءات الجنائية، قانون مجلس الدولة، وأحكام محكمة النقض والمحكمة الإدارية العليا المصرية.',
        `تاريخ اليوم المرجعي هو: ${todayIso}. عند وجود تاريخ واقعة أو حكم أو إعلان (${eventDate || 'غير محدد'})، احسب الميعاد الإجرائي بدقة طبقاً للقانون المصري مع توضيح قاعدة احتساب اليوم الأول وامتداد الميعاد إذا صادف عطلة رسمية أو أضيفت إليه مواعيد مسافة، وحدد حالة الميعاد مقارنة بتاريخ اليوم.`,
        'لا تختلق أرقام طعون نقض غير مؤكدة؛ اذكر المبدأ المستقر وصيغة الاستشهاد الدقيقة بأمانة علمية.',
      ].join('\n');

      const prompt = [
        `نوع الاستعلام: ${queryType}`,
        actionOrJudgmentType ? `الحكم / الإجراء المختار: ${actionOrJudgmentType}` : '',
        eventDate ? `تاريخ الصدور / الإعلان / الشطب: ${eventDate}` : '',
        courtDegree ? `جهة التقاضي / الدرجة: ${courtDegree}` : '',
        queryText ? `تفاصيل الاستفسار:\n${queryText}` : '',
        contextText ? `\nسياق القضية المرتبطة:\n${contextText}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: resolveModel(),
          contents: prompt,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                deadlineCalculation: {
                  type: Type.OBJECT,
                  properties: {
                    hasDeadline: { type: Type.BOOLEAN },
                    legalDays: { type: Type.INTEGER },
                    calculatedLastDate: { type: Type.STRING },
                    statusLabel: { type: Type.STRING },
                    governingRule: { type: Type.STRING },
                    distanceAndHolidayNote: { type: Type.STRING },
                  },
                },
                principles: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      courtName: { type: Type.STRING },
                      principleTitle: { type: Type.STRING },
                      summary: { type: Type.STRING },
                      citationNote: { type: Type.STRING },
                    },
                  },
                },
                practicalSteps: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                recommendedReminder: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    suggestedDate: { type: Type.STRING },
                    actionText: { type: Type.STRING },
                  },
                },
              },
            },
          },
        })
      );

      const parsed = parseJsonOutput(response.text, {
        title: actionOrJudgmentType || 'نتيجة الاستعلام القضائي',
        deadlineCalculation: {
          hasDeadline: false,
          legalDays: 0,
          calculatedLastDate: '',
          statusLabel: 'استرشادي',
          governingRule: '',
          distanceAndHolidayNote: '',
        },
        principles: [],
        practicalSteps: [],
        recommendedReminder: {
          title: '',
          suggestedDate: eventDate || todayIso,
          actionText: '',
        },
      });

      res.json({ success: true, result: parsed });
    } catch (error: any) {
      console.error('Deadlines & research AI error:', error);
      const mapped = mapLocalModelError(error);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 4) المساعد القانوني والإداري العائم الذكي
  // طابور التحقق: أكثر المواد التي يستشهد بها المساعد أولاً.
  app.get('/api/assistant/citation-queue', (req: Request, res: Response) => {
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 200));
    const queue = topCitedArticles(limit);
    return res.json({
      success: true,
      count: queue.length,
      verified: queue.filter((item) => item.verified).length,
      pending: queue.filter((item) => !item.verified).length,
      queue,
    });
  });

  // الموسوعة مش بتتسخّن عند الإقلاع. بناء الفهرس بيمشي متزامن ويقفل حلقة الأحداث،
  // وعلى جهاز بطيء بياخد دقايق — والمكتب وقتها بيبان فاضي وهو مستني. الفهرس بيتبني
  // أول ما حد يستخدم المساعد (أو أول نداء بحث)، مش قبل ما المكتب يفتح.
  // هنا بنقول بس: الملف موجود ولا لأ، وبأي مسار — فحص واحد سريع واسمه واضح في اللوج.
  setTimeout(() => {
    try {
      const found = corpusFileIfPresent();
      console.log(
        '[assistant] corpus',
        JSON.stringify({ present: Boolean(found), path: found || '', candidates: found ? undefined : corpusCandidates() })
      );
    } catch (err) {
      console.warn('[assistant] corpus check failed:', String((err as any)?.message || err));
    }
  }, 100);

  // بحث مباشر في المكتبة: يستخدمه الهاتف عبر جهاز المكتب، ويُعيد النصوص باستشهاداتها.
  app.post('/api/assistant/search', (req: Request, res: Response) => {
    const question = clampText(req.body?.question || req.body?.message, 4000);
    if (!question) return res.status(400).json({ error: 'يرجى إرسال السؤال في الحقل question.' });
    const limit = Math.max(1, Math.min(20, Number(req.body?.limit) || 12));
    const result = searchLegalCorpus(question, { limit });
    return res.json({
      success: true,
      found: result.found,
      terms: result.terms,
      tookMs: result.tookMs,
      deadlinePolicy: 1,
      deadlineQuestion: result.deadlineQuestion,
      notes: result.notes,
      // The governing article for a period question travels with the answer, so a caller that reads
      // only this endpoint still gets «م 227 مرافعات: أربعون يوماً» instead of a keyword guess.
      deadlines: result.deadlines.map((deadline) => ({
        id: deadline.id,
        ar: deadline.ar,
        branch: deadline.branch,
        citation: deadline.citation,
        verified: deadline.verified,
        text: deadline.articleText,
      })),
      documents: result.all.map((hit) => ({
        id: hit.id,
        kind: hit.kind,
        citation: hit.citation,
        law: hit.law,
        lawTitle: hit.lawTitle,
        number: hit.number,
        branch: hit.branch,
        verified: hit.verified,
        source: hit.source,
        score: hit.score,
        snippet: hit.snippet,
      })),
    });
  });

  /** فهرس مكتبة: مستندات حقيقية من نفس الكوربس اللي المساعد بيقرأ منه. */
  app.post('/api/assistant/library', (req: Request, res: Response) => {
    const kinds = Array.isArray(req.body?.kinds) ? req.body.kinds.filter((k: unknown) => typeof k === 'string') : undefined;
    const branches = Array.isArray(req.body?.branches) ? req.body.branches.filter((b: unknown) => typeof b === 'string') : undefined;
    const offset = Math.max(0, Number(req.body?.offset) || 0);
    const limit = Math.max(1, Math.min(100, Number(req.body?.limit) || 30));
    const page = listLibraryDocuments({ kinds, branches, offset, limit });
    return res.json({
      success: true,
      total: page.total,
      offset: page.offset,
      limit: page.limit,
      documents: page.documents.map((doc) => ({
        id: doc.id,
        kind: doc.kind,
        branch: doc.branch,
        title: doc.title,
        citation: doc.citation,
        lawTitle: doc.lawTitle,
        number: doc.number,
        source: doc.source,
        verified: doc.verified,
        snippet: doc.text.slice(0, 220),
      })),
      inventory: offset === 0 ? libraryInventory() : undefined,
    });
  });

  /** مستند كامل بالمعرّف، لفتحه في المكتبة. */
  app.post('/api/assistant/document', (req: Request, res: Response) => {
    const id = clampText(req.body?.id, 120);
    if (!id) return res.status(400).json({ error: 'يرجى إرسال المعرّف في الحقل id.' });
    const doc = getLibraryDocument(id);
    if (!doc) return res.status(404).json({ error: 'المستند غير موجود في المكتبة.' });
    return res.json({ success: true, document: doc });
  });

  app.post('/api/ai/assistant-chat', async (req: Request, res: Response) => {
    if (!checkRateLimit(req, res)) return;
    try {
      const history = Array.isArray(req.body?.messages) ? req.body.messages.slice(-12) : [];
      const userMessage = clampText(req.body?.message, 4000);
      if (!userMessage) {
        return res.status(400).json({ error: 'يرجى كتابة رسالتك أولاً.' });
      }

      // 0) سؤال عن البرنامج نفسه (شاشاته وصلاحياته) بيتجاوب من حقائق البرنامج،
      // مش من الموسوعة القانونية — وإلا كان الرد «مفيش نص» على سؤال مش قانوني.
      const looksLegal = /\bمادة\b|قانون|نص|محكمة|حكم|دعوى|عقد/.test(userMessage);
      if (!looksLegal && isProgramQuestion(userMessage)) {
        const programFacts = findProgramFacts(userMessage, 2);
        if (programFacts.length > 0) {
          return res.json({
            success: true,
            result: {
              reply: programFacts.map((fact) => `${fact.answer}\n\nالشاشة: ${fact.screen}`).join('\n\n'),
              suggestedTab: 'dashboard',
              draftIntent: { hasDraft: false, category: 'civil', title: '', facts: '', requests: '' },
              noteDraft: { hasNote: false, title: '', content: '' },
              followUpPrompts: ['إزاي أضيف مستخدم وأربط له تليفونه؟', 'مدير الفرع مايشوفش إيه؟'],
            },
            citations: [],
            retrieval: { terms: [], tookMs: 0, found: true, source: 'program' },
          });
        }
      }

      // 1) الاسترجاع أولاً: السؤال يُقابل بمكتبته (6,444 تشريعاً + مكتبة الدفوع والمذكرات).
      const evidence = searchLegalCorpus(userMessage);
      const latestUserMessage = [...history].reverse().find((m: any) => m?.from === 'user' && m?.text !== userMessage)?.text;
      const followupToDeadline = latestUserMessage && deadlineTopic(clampText(latestUserMessage, 4000)).intent &&
        userMessage.length <= 70;
      if (evidence.deadlineQuestion || followupToDeadline) {
        const deadlines = evidence.deadlines;
        recordCitationUsage(userMessage, evidence);
        return res.json({
          success: true,
          result: { reply: formatDeadlineReply(deadlines.map((d) => ({ ...d, text: d.articleText })), evidence.notes), suggestedTab: 'encyclopedia' },
          citations: deadlines.map((d) => ({ citation: d.citation, verified: d.verified, snippet: d.articleText })),
          retrieval: { terms: evidence.terms, tookMs: evidence.tookMs, found: deadlines.length > 0 },
        });
      }
      const searchedNotFound = evidence.notes;
      recordCitationUsage(userMessage, evidence);
      const citations = evidence.all.map((hit) => ({
        id: hit.id,
        kind: hit.kind,
        citation: hit.citation,
        law: hit.law,
        number: hit.number,
        branch: hit.branch,
        verified: hit.verified,
        source: hit.source,
        score: hit.score,
      }));

      // 2) لا نص، لا دعوى: إذا لم يجد الاسترجاع شيئاً يقول ذلك ولا يجيب من الذاكرة.
      if (!evidence.found) {
        return res.json({
          success: true,
          result: {
            reply:
              'لم أجد في مكتبتكم نصاً يسند الإجابة على هذا السؤال. جرّب صياغة السؤال باسم المسألة القانونية أو رقم المادة، ' +
              'أو أضف النص إلى المكتبة ثم أعد السؤال.' +
              (searchedNotFound.length ? `\n\nما تم البحث فيه ولم يوجد:\n- ${searchedNotFound.join('\n- ')}` : ''),
            suggestedTab: 'encyclopedia',
            draftIntent: { hasDraft: false, category: 'civil', title: '', facts: '', requests: '' },
            noteDraft: { hasNote: false, title: '', content: '' },
            followUpPrompts: ['ابحث لي عن المادة التي تحكم هذه المسألة', 'ما النصوص المتاحة في مكتبتي عن هذا الموضوع'],
          },
          citations: [],
          retrieval: { terms: evidence.terms, tookMs: evidence.tookMs, found: false },
        });
      }

    const ai = createLocalModelClient();
    if (!ai) {
      return res.status(503).json({
        error: 'المساعد الذكي يحتاج تشغيل النموذج المحلي على جهاز المكتب.',
      });
    }

      const officeSummary = req.body?.officeSummary || {};
      const activeCaseContext = req.body?.activeCaseContext
        ? serializeCaseContext(req.body.activeCaseContext)
        : '';

      const todayIso = new Date().toISOString().split('T')[0];
      const summaryLines = [
        `تاريخ اليوم: ${todayIso}`,
        `اسم المكتب: ${clampText(officeSummary.officeName, 140) || 'المكتب القانوني'}`,
        `القسم المفتوح حالياً: ${clampText(officeSummary.activeTab, 60) || 'dashboard'}`,
        `إجمالي الموكلين: ${Number(officeSummary.clientsCount || 0)} | إجمالي القضايا: ${Number(officeSummary.casesCount || 0)} | المستندات المحلية: ${Number(officeSummary.documentsCount || 0)}`,
        `الرصيد المالي الصافي: ${Number(officeSummary.netBalance || 0)} ج.م`,
      ];

      if (Array.isArray(officeSummary.todaySessions) && officeSummary.todaySessions.length > 0) {
        summaryLines.push(
          `جلسات اليوم (${officeSummary.todaySessions.length}):\n` +
            officeSummary.todaySessions
              .slice(0, 8)
              .map((s: any) => `- ${clampText(s.no, 80)} | ${clampText(s.client, 100)} | ${clampText(s.court, 100)} (${clampText(s.action, 140)})`)
              .join('\n')
        );
      }

      if (Array.isArray(officeSummary.upcomingSessions) && officeSummary.upcomingSessions.length > 0) {
        summaryLines.push(
          `أقرب الجلسات القادمة:\n` +
            officeSummary.upcomingSessions
              .slice(0, 8)
              .map((s: any) => `- ${clampText(s.date, 25)}: ${clampText(s.no, 80)} — ${clampText(s.client, 100)} (${clampText(s.action, 140)})`)
              .join('\n')
        );
      }

      if (Array.isArray(officeSummary.recentCases) && officeSummary.recentCases.length > 0) {
        summaryLines.push(
          `نماذج من القضايا النشطة:\n` +
            officeSummary.recentCases
              .slice(0, 12)
              .map((c: any) => `- ${clampText(c.no, 80)} | ${clampText(c.client, 100)} ضد ${clampText(c.opp, 100)} | ${clampText(c.sub, 140)} (${clampText(c.court, 100)})`)
              .join('\n')
        );
      }

      const conversationHistoryText = history
        .map((m: any) => `${m?.from === 'user' ? 'المحامي' : 'المساعد'}: ${clampText(m?.text, 1500)}`)
        .join('\n');

      const systemInstruction = [
        'أنت «المستشار القضائي الذكي» داخل نظام إدارة مكتب محاماة مصري.',
        'أجب بإيجاز عملي دقيق، واجمع بين معرفة بيانات المكتب المقدمة لك وبين الخبرة بالقانون المصري وإجراءات المحاكم والمواعيد والصياغة.',
        'لا تذكر أو تحسب أي ميعاد قانوني أو إجراء مؤقت بمدة؛ مسار المواعيد منفصل ويعرض فقط النص المراجع. ولا تعرض قواعد نفاذ قانون الإجراءات الجنائية أو مدد الأحوال الشخصية من المذكرات أو الأمثلة.',
        'إذا طلب المحامي صياغة عريضة أو مذكرة أو رد، قدّم الخلاصة في reply واملأ draftIntent لتسهيل فتحها مباشرة في استوديو الصياغة A4.',
        'إذا قدّمت ملخصاً أو نقطة مهمة يمكن حفظها، املأ noteDraft بعنوان ومحتوى مناسبين. وإذا كان السؤال متعلقاً بقسم محدد في التطبيق ضع معرفه الصحيح في suggestedTab.',
        'اعتمد في كل حكم قانوني على النصوص المرفقة فقط، واستشهد بكل نص تستخدمه برقم المادة واسم القانون كما هو مكتوب في الترويسة. لا تكتب حكماً لا يسنده نص مرفق، وإن كان النص المرفق لا يكفي فقل ذلك صراحة.',
      ].join('\n');

      const prompt = [
        `ملخص بيانات المكتب اللحظية:\n${summaryLines.join('\n')}`,
        activeCaseContext ? `\nالقضية المختارة حالياً:\n${activeCaseContext}` : '',
        conversationHistoryText ? `\nسجل المحادثة السابق:\n${conversationHistoryText}` : '',
        `\nالنصوص المسترجعة من مكتبتكم (استشهد بها ولا تخرج عنها):\n${evidenceLines(evidence).join('\n\n')}`,
        ...(searchedNotFound.length
          ? [
              `\nمسائل بحثت عنها في المكتبة ولم أجد لها نصاً (قل ذلك صريحاً ولا تخترع ميعاداً):\n- ${searchedNotFound.join('\n- ')}`,
            ]
          : []),
        `\nطلب المحامي الحالي:\n${userMessage}`,
      ]
        .filter(Boolean)
        .join('\n');

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: resolveModel(),
          contents: prompt,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                reply: { type: Type.STRING },
                suggestedTab: {
                  type: Type.STRING,
                  description: 'معرف التبويب المقترح في التطبيق أو نص فارغ',
                },
                draftIntent: {
                  type: Type.OBJECT,
                  properties: {
                    hasDraft: { type: Type.BOOLEAN },
                    category: { type: Type.STRING },
                    title: { type: Type.STRING },
                    facts: { type: Type.STRING },
                    requests: { type: Type.STRING },
                  },
                },
                noteDraft: {
                  type: Type.OBJECT,
                  properties: {
                    hasNote: { type: Type.BOOLEAN },
                    title: { type: Type.STRING },
                    content: { type: Type.STRING },
                  },
                },
                followUpPrompts: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
            },
          },
        })
      );

      const parsed = parseJsonOutput(response.text, {
        reply: 'لم أتمكن من صياغة الرد بشكل واضح، يرجى إعادة المحاولة.',
        suggestedTab: '',
        draftIntent: { hasDraft: false, category: 'civil', title: '', facts: '', requests: '' },
        noteDraft: { hasNote: false, title: '', content: '' },
        followUpPrompts: [],
      });

      const suggestedTab = VALID_TABS.has(String(parsed.suggestedTab || ''))
        ? String(parsed.suggestedTab)
        : '';

      // 3) لا استشهاد، لا دعوى: رد بلا أي مادة يُلحق به قائمة ما استُخدم فعلاً.
      let replyText = String(parsed.reply || '');
      const hasCitation = /الماد(ة|ه)|قانون\s|مكتبة|مذكرة|دفع/i.test(replyText);
      if (!hasCitation && citations.length) {
        replyText += `\n\nالمستندات التي استُخدمت:\n${citations
          .slice(0, 5)
          .map((citation) => `- ${citation.citation}`)
          .join('\n')}`;
      }

      const coverage = checkCitationCoverage({
        reply: replyText,
        allowedNumbers: [
          ...citations.map((citation) => citation.number),
          ...evidence.deadlines.map((deadline) => deadline.article.number),
        ].filter(Boolean),
        allowedCitations: [...citations.map((citation) => citation.citation), ...evidence.deadlines.map((deadline) => deadline.citation)],
      });
      if (!coverage.ok) replyText += coverageWarning(coverage);

      res.json({
        success: true,
        coverage,
        citations,
        retrieval: { terms: evidence.terms, tookMs: evidence.tookMs, found: evidence.found },
        result: {
          reply: replyText,
          suggestedTab,
          draftIntent: parsed.draftIntent?.hasDraft
            ? {
                hasDraft: true,
                category: clampText(parsed.draftIntent.category, 30) || 'civil',
                title: clampText(parsed.draftIntent.title, 200),
                facts: clampText(parsed.draftIntent.facts, 6000),
                requests: clampText(parsed.draftIntent.requests, 3000),
              }
            : { hasDraft: false, category: 'civil', title: '', facts: '', requests: '' },
          noteDraft: parsed.noteDraft?.hasNote
            ? {
                hasNote: true,
                title: clampText(parsed.noteDraft.title, 180),
                content: clampText(parsed.noteDraft.content, 5000),
              }
            : { hasNote: false, title: '', content: '' },
          followUpPrompts: Array.isArray(parsed.followUpPrompts)
            ? parsed.followUpPrompts.slice(0, 3).map((s: any) => clampText(s, 80)).filter(Boolean)
            : [],
        },
      });
    } catch (error: any) {
      console.error('Assistant AI chat error:', error);
      const mapped = mapLocalModelError(error);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });
}

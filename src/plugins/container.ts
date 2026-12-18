import fp from "fastify-plugin";
import type { FastifyInstance } from "fastify";
import { env } from "../config/env.js";
import type { ISecretsProvider } from "../interfaces/index.js";
import type { ITextToSpeechService } from "../interfaces/ITextToSpeechService.js";
import { ElevenLabsTtsService } from "../services/tts/ElevenLabsTtsService.js";
import type { IFileStorageService } from "../interfaces/IFileStorageService.js";
import { BoxFileStorageService } from "../services/storage/BoxFileStorageService.js";
import type { IVoiceSettingsProvider } from "../interfaces/IvoiceSettingsProvider.js";
import { DbVoiceSettingsProvider } from "../services/voiceSettings/DbVoiceSettingsProvider.js";
import type { ITranslationService } from "../interfaces/ITranslationService.js";
import { DeepLTranslationService } from "../services/translation/DeepLTranslationService.js";
import type { INlpService } from "../interfaces/INlpService.js";
import { SpacyNlpService } from "../services/nlp/SpacyNlpService.js";
import type { IAudioQcService } from "../interfaces/IAudioQcService.js";
import { BasicAudioQcService } from "../services/qc/BasicAudioQcService.js";
import type { ITranslationReviewer } from "../interfaces/ITranslationReviewer.js";
import type { ITermSenseResolver } from "../interfaces/ITermSenseResolver.js";
import { ClaudeTermSenseResolver } from "../services/terms/ClaudeTermSenseResolver.js";
import { ClaudeTranslationReviewer } from "../services/review/ClaudeTranslationReviewer.js";
import type { IScriptProofreader } from "../interfaces/IScriptProofreader.js";
import { ClaudeScriptProofreader } from "../services/proofreading/ClaudeScriptProofreader.js";
import { createDbClient, type Database } from "../db/client.js";
import { buildSecretsProvider } from "./secrets-provider.js";
import type { IJobResumer } from "../interfaces/IJobResumer.js";
import type { IRequestAuthenticator } from "../interfaces/IRequestAuthenticator.js";
import { ApiKeyAuthenticator } from "../services/auth/ApiKeyAuthenticator.js";
import { CourseTranslationJobResumer } from "../services/jobs/CourseTranslationJobResumer.js";
import { CourseAudioJobResumer } from "../services/jobs/CourseAudioJobResumer.js";
import { CourseSplitJobResumer } from "../services/jobs/CourseSplitJobResumer.js";
import type { ILessonReadinessService } from "../interfaces/ILessonReadinessService.js";
import { DbLessonReadinessService } from "../services/readiness/DbLessonReadinessService.js";
import type { IDashboardService } from "../interfaces/IDashboardService.js";
import type { ICourseLock } from "../interfaces/ICourseLock.js";
import { DbCourseLock } from "../services/catalog/DbCourseLock.js";
import { DbDashboardService } from "../services/dashboard/DbDashboardService.js";
import type { ILessonOutputStore } from "../interfaces/ILessonOutputStore.js";
import { LocalFolderLessonOutputStore } from "../services/output/LocalFolderLessonOutputStore.js";
import type { IClipStore } from "../interfaces/IClipStore.js";
import { BoxClipStore } from "../services/output/BoxClipStore.js";
import type { IMondayBoardReader } from "../interfaces/IMondayBoardReader.js";
import { MondayBoardReader } from "../services/monday/MondayBoardReader.js";

export interface Secrets {
  apiKey: string;
  databaseUrl: string;
}

import type { ICourseAuditCheck } from "../interfaces/ICourseAuditCheck.js";
import { OutlineAuditCheck } from "../services/audit/OutlineAuditCheck.js";

declare module "fastify" {
  interface FastifyInstance {
    secretsProvider: ISecretsProvider;
    secrets: Secrets;
    db: Database;
    ttsService: ITextToSpeechService;
    fileStorageService: IFileStorageService;
    /** Where the lesson generate endpoint saves clips (Box). */
    clipStore: IClipStore;
    voiceSettingsProvider: IVoiceSettingsProvider;
    translationService: ITranslationService;
    nlpService: INlpService;
    qcService: IAudioQcService;
    translationReviewer: ITranslationReviewer;
    /** Picks the sense of ambiguous terms per segment, before translation. */
    termSenseResolver: ITermSenseResolver;
    scriptProofreader: IScriptProofreader;
    /** Whether lessons are split (no-script / not-split / split / stale) — the split job and translation ask it. */
    lessonReadiness: ILessonReadinessService;
    /** The console's home page: jobs across courses, attention items, per-language course state. */
    dashboardService: IDashboardService;
    /** Released courses are read-only; the course-lock hook asks this. */
    courseLock: ICourseLock;
    /** Null when LOCAL_OUTPUT_ROOT isn't set. */
    lessonOutputStore: ILessonOutputStore | null;
    /** monday.com, read-only (course boards). */
    mondayBoardReader: IMondayBoardReader;
    /** Course-level audit checks besides audio (outline, quiz…); modules add theirs. */
    courseAuditChecks: ICourseAuditCheck[];
    /** Resume jobs a restart interrupted, one per job kind; modules add theirs (see plugins/job-resume.ts). */
    jobResumers: IJobResumer[];
    /** Tried in order by plugins/auth.ts; the API key here, modules add theirs (local-auth: session cookie). */
    authenticators: IRequestAuthenticator[];
    // decorate with concrete service implementations as they're built, ...
  }
}

export const container = fp(async (app: FastifyInstance) => {
  const secretsProvider = buildSecretsProvider();
  app.decorate("secretsProvider", secretsProvider);

  const [apiKey, databaseUrl] = await Promise.all([
    secretsProvider.getSecret("api-key"),
    secretsProvider.getSecret("database-url"),
  ]);
  app.decorate("secrets", { apiKey, databaseUrl } satisfies Secrets);
  app.decorate("authenticators", [new ApiKeyAuthenticator(apiKey)] as IRequestAuthenticator[]);

  const db = createDbClient(databaseUrl);
  app.decorate("db", db);

  const ttsService = new ElevenLabsTtsService(secretsProvider);
  app.decorate("ttsService", ttsService);

  const fileStorageService = new BoxFileStorageService(secretsProvider);
  app.decorate("fileStorageService", fileStorageService);
  app.decorate("clipStore", new BoxClipStore(fileStorageService));

  const voiceSettingsProvider = new DbVoiceSettingsProvider(db);
  app.decorate("voiceSettingsProvider", voiceSettingsProvider);

  const translationService = new DeepLTranslationService(secretsProvider);
  app.decorate("translationService", translationService);

  const nlpService = new SpacyNlpService(env.SPACY_SERVICE_URL);
  app.decorate("nlpService", nlpService);

  const qcService = new BasicAudioQcService();
  app.decorate("qcService", qcService);

  const translationReviewer = new ClaudeTranslationReviewer(secretsProvider, env.ANTHROPIC_REVIEW_MODEL);
  app.decorate("translationReviewer", translationReviewer);
  app.decorate("termSenseResolver", new ClaudeTermSenseResolver(secretsProvider, env.ANTHROPIC_REVIEW_MODEL));
  app.decorate("scriptProofreader", new ClaudeScriptProofreader(secretsProvider, env.ANTHROPIC_REVIEW_MODEL));
  const lessonReadiness = new DbLessonReadinessService(db);
  app.decorate("lessonReadiness", lessonReadiness);
  app.decorate("dashboardService", new DbDashboardService(db, lessonReadiness));
  app.decorate("courseLock", new DbCourseLock(db) as ICourseLock);

  const lessonOutputStore = env.LOCAL_OUTPUT_ROOT ? new LocalFolderLessonOutputStore(env.LOCAL_OUTPUT_ROOT) : null;
  app.decorate("lessonOutputStore", lessonOutputStore);

  app.decorate("mondayBoardReader", new MondayBoardReader(secretsProvider));
  const courseAuditChecks: ICourseAuditCheck[] = [new OutlineAuditCheck()];
  app.decorate("courseAuditChecks", courseAuditChecks);

  app.decorate("jobResumers", [
    new CourseTranslationJobResumer({
      db,
      translationService,
      translationReviewer,
      termSenseResolver: app.termSenseResolver,
      lessonReadiness,
    }),
    new CourseSplitJobResumer({ db, nlpService, fileStorageService, lessonReadiness, scriptProofreader: app.scriptProofreader }),
    new CourseAudioJobResumer({
      db,
      translationService,
      ttsService,
      qcService,
      fileStorageService,
      voiceSettingsProvider,
      courseAuditChecks,
    }),
  ] as IJobResumer[]);
});

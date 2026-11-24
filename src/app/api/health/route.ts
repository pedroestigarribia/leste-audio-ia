import { NextResponse } from "next/server";

import { getAppConfig } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const config = getAppConfig();

  return NextResponse.json({
    ok: true,
    app: config.appName,
    geminiModel: config.geminiModel,
    geminiTranscribeModel: config.geminiTranscribeModel,
    geminiAudioUnderstandingModel: config.geminiAudioUnderstandingModel,
    geminiTextModel: config.textModel,
    geminiTtsModel: config.geminiTtsModel,
    geminiAudiobookTtsModel: config.geminiTtsAudiobookModel,
    geminiLiveModel: config.geminiLiveModel,
    geminiLiveTranscribeModel: config.geminiLiveTranscribeModel,
    textAiProvider: config.textAiProvider,
    audioAiProvider: config.audioAiProvider,
    speechAiProvider: config.speechAiProvider,
    openAiTextModel: config.openAiTextModel,
    openAiTranscribeModel: config.openAiTranscribeModel,
    openAiTimestampTranscribeModel: config.openAiTimestampTranscribeModel,
    openAiLiveTranscribeModel: config.openAiLiveTranscribeModel,
    openAiRealtimeTtsModel: config.openAiRealtimeTtsModel,
    openAiTtsVoice: config.openAiTtsVoice,
    deepseekModel: config.deepSeekModel,
    maxVideoUploadMb: config.maxVideoUploadMb,
    maxVideoDurationSec: config.maxVideoDurationSec,
    clipSourceModes: ["upload", "youtube", "licensed-commons", "configured-library"],
  });
}

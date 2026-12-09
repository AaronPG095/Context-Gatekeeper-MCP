import type { ArtifactStore } from '../store/artifacts.js';
import type { RecordToolEventInput, TelemetryStore } from '../store/telemetry.js';
import { fetchChunk, formatFetchHeader, type FetchChunkInput } from './fetch-chunk.js';
import { formatRunHeader, runCompact, type RunCompactInput } from './run-compact.js';

interface Measurement {
  artifactStore: ArtifactStore;
  telemetryStore: TelemetryStore;
  sessionId: string;
}

export function recordToolEvent(
  telemetry: TelemetryStore,
  sessionId: string,
  input: RecordToolEventInput,
): void {
  try {
    telemetry.recordEvent({ ...input, sessionId });
  } catch {
    // Telemetry must never break tool execution.
  }
}

export async function measuredRunCompact(measurement: Measurement, input: RunCompactInput, surface: 'cli' | 'mcp') {
  const { artifactStore, telemetryStore, sessionId } = measurement;
  const started = Date.now();
  const result = await runCompact(artifactStore, input);
  const text = surface === 'cli'
    ? `artifact_id=${result.artifact_id} exit=${result.exit_code} rule=${result.rule}\n${result.summary}\n`
    : formatRunHeader(result) + result.summary;
  try {
    telemetryStore.recordEvent({
      tool: 'run_compact',
      sessionId,
      target: result.rule,
      artifactId: result.artifact_id,
      baselineChars: artifactStore.getArtifact(result.artifact_id)?.raw_chars ?? 0,
      returnedChars: text.length,
      durationMs: Date.now() - started,
    });
  } catch {
    // Both the baseline lookup and the event write are best-effort.
  }
  return { result, text };
}

export function measuredFetchChunk(measurement: Measurement, input: FetchChunkInput, surface: 'cli' | 'mcp'): string {
  const { artifactStore, telemetryStore, sessionId } = measurement;
  const started = Date.now();
  const result = fetchChunk(artifactStore, input);
  const text = surface === 'cli' ? `${result.content}\n` : formatFetchHeader(result) + result.content;
  recordToolEvent(telemetryStore, sessionId, {
    tool: 'fetch_chunk',
    target: result.mode,
    artifactId: input.artifact_id,
    baselineChars: 0,
    returnedChars: text.length,
    durationMs: Date.now() - started,
  });
  return text;
}

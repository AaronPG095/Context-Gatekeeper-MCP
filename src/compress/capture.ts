import { closeSync, mkdtempSync, openSync, readSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { OutputLine, OutputStream } from '../store/artifacts.js';

const SPILL_BYTES = 1024 * 1024;
const SPILL_LINES = 8192;
const IO_BYTES = 64 * 1024;
const SAMPLE_EDGE_LINES = 8;
const SAMPLE_DIAGNOSTICS = 16;
const SAMPLE_CHARS = 240;
const DIAGNOSTIC_RE = /\b(?:error|fatal|exception|fail(?:ed|ure)?|panic|traceback|unhandled|warning)\b/i;
export const MAX_CAPTURE_BYTES = 128 * 1024 * 1024;
export const MAX_LINE_BYTES = 1024 * 1024;
export const MAX_CAPTURE_LINES = 1_000_000;

// Matches ANSI CSI, OSC, and 2-byte ESC sequences.
const ANSI_REGEX =
  /[\u001b\u009b](?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;

function stripOverwrite(line: string): string {
  return line.slice(line.lastIndexOf('\r') + 1);
}

/** Removes ANSI sequences, normalizes CRLF, and keeps the last progress update on each line. */
export function stripAnsi(input: string): string {
  return input.replace(ANSI_REGEX, '').replace(/\r\n/g, '\n')
    .split('\n').map(stripOverwrite).join('\n');
}

interface PartialLine {
  chunks: Buffer[];
  bytes: number;
}

interface SampleLine extends OutputLine {
  number: number;
}

/** Owns the staging file until the caller finishes ingesting it. */
export class CommandCapture {
  readonly lines: OutputLine[] = [];
  rawBytes = 0;
  rawChars = 0;
  lineCount = 0;

  private readonly partial: Record<OutputStream, PartialLine> = {
    stdout: { chunks: [], bytes: 0 },
    stderr: { chunks: [], bytes: 0 },
  };
  private inputBytes = 0;
  private directory?: string;
  private writer?: number;
  private pendingWrites: string[] = [];
  private pendingChars = 0;
  private readonly head: SampleLine[] = [];
  private readonly tail: SampleLine[] = [];
  private readonly diagnostics: SampleLine[] = [];

  constructor(private readonly bounded: boolean) {}

  get spilled(): boolean {
    return this.directory !== undefined;
  }

  push(stream: OutputStream, chunk: Buffer): void {
    this.inputBytes += chunk.length;
    if (this.bounded && this.inputBytes > MAX_CAPTURE_BYTES) {
      throw new Error('Command output exceeded the 128 MiB capture limit (stdout and stderr combined)');
    }

    const partial = this.partial[stream];
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline;
      const piece = chunk.subarray(start, end);
      partial.bytes += piece.length;
      if (this.bounded && partial.bytes > MAX_LINE_BYTES) {
        throw new Error(`Command output exceeded the 1 MiB single-line capture limit on ${stream}`);
      }
      if (newline === -1) {
        partial.chunks.push(piece);
        return;
      }
      this.completeLine(stream, piece, true);
      start = end + 1;
    }
  }

  private append(line: OutputLine): void {
    this.lineCount += 1;
    this.rawBytes += Buffer.byteLength(line.text) + 1;
    this.rawChars += line.text.length + 1;
    if (this.bounded && this.lineCount > MAX_CAPTURE_LINES) {
      throw new Error('Command output exceeded the 1,000,000-line capture limit');
    }
    if (this.bounded && !this.spilled && (this.rawBytes > SPILL_BYTES || this.lineCount > SPILL_LINES)) {
      this.directory = mkdtempSync(join(tmpdir(), 'cgk-capture-'));
      this.writer = openSync(join(this.directory, 'lines'), 'wx', 0o600);
      for (let i = 0; i < this.lines.length; i += 1) {
        this.stage(this.lines[i], i + 1);
      }
      this.lines.length = 0;
    }
    if (this.spilled) {
      this.stage(line, this.lineCount);
    } else {
      this.lines.push(line);
    }
  }

  finish(timeoutMs?: number): void {
    for (const stream of ['stdout', 'stderr'] as const) {
      if (this.partial[stream].bytes > 0) this.completeLine(stream, Buffer.alloc(0), false);
    }
    if (timeoutMs !== undefined) {
      this.append({ stream: 'stderr', text: `[context-gatekeeper] Command timed out after ${timeoutMs}ms` });
    }
    if (this.writer !== undefined) {
      this.flush();
      this.closeWriter();
    }
  }

  summarize(exitCode: number): string {
    const sample = new Map<number, SampleLine>();
    for (const line of [...this.head, ...this.diagnostics, ...this.tail]) sample.set(line.number, line);
    const output = [`[generic] exit=${exitCode} raw_lines=${this.lineCount}`,
      `Sampled ${sample.size} of ${this.lineCount} captured lines. Use fetch_chunk for full evidence.`];
    for (const line of [...sample.values()].sort((a, b) => a.number - b.number)) {
      output.push(`L${line.number} [${line.stream}]: ${line.text}`);
    }
    return output.join('\n');
  }

  *readLines(): IterableIterator<OutputLine> {
    if (!this.directory) {
      yield* this.lines;
      return;
    }
    const reader = openSync(join(this.directory, 'lines'), 'r');
    try {
      const buffer = Buffer.allocUnsafe(IO_BYTES);
      const decoder = new StringDecoder('utf8');
      let remainder = '';
      let bytes: number;
      while ((bytes = readSync(reader, buffer, 0, buffer.length, null)) > 0) {
        const chunk = remainder + decoder.write(buffer.subarray(0, bytes));
        let start = 0;
        let end: number;
        while ((end = chunk.indexOf('\n', start)) !== -1) {
          yield { stream: chunk[start] === 'o' ? 'stdout' : 'stderr', text: chunk.slice(start + 1, end) };
          start = end + 1;
        }
        remainder = chunk.slice(start);
      }
      if (remainder || decoder.end()) throw new Error('Incomplete staged command output');
    } finally {
      closeSync(reader);
    }
  }

  dispose(): void {
    try {
      this.closeWriter();
    } finally {
      if (this.directory) {
        rmSync(join(this.directory, 'lines'), { force: true });
        rmdirSync(this.directory);
        this.directory = undefined;
      }
    }
  }

  private completeLine(stream: OutputStream, last: Buffer, terminated: boolean): void {
    const partial = this.partial[stream];
    const raw = partial.chunks.length ? Buffer.concat([...partial.chunks, last], partial.bytes) : last;
    partial.chunks = [];
    partial.bytes = 0;
    const decoded = raw.toString('utf8');
    const text = decoded.replace(ANSI_REGEX, '');
    const normalized = stripOverwrite(terminated && text.endsWith('\r') ? text.slice(0, -1) : text);
    // A short slice can otherwise keep the entire overwritten line alive in V8.
    const retained = decoded.length - normalized.length > 1
      ? Buffer.from(normalized).toString('utf8')
      : normalized;
    this.append({ stream, text: retained });
  }

  private stage(line: OutputLine, number: number): void {
    const prefix = line.stream === 'stdout' ? 'o' : 'e';
    this.pendingWrites.push(`${prefix}${line.text}\n`);
    this.pendingChars += line.text.length + 2;
    if (this.pendingChars >= IO_BYTES) this.flush();

    const diagnostic = this.diagnostics.length < SAMPLE_DIAGNOSTICS && DIAGNOSTIC_RE.test(line.text);
    const preview = line.text.length > SAMPLE_CHARS
      ? Buffer.from(line.text.slice(0, SAMPLE_CHARS).replace(/[\uD800-\uDBFF]$/, '') + '…').toString('utf8')
      : line.text;
    const sample = { number, stream: line.stream, text: preview };
    if (this.head.length < SAMPLE_EDGE_LINES) this.head.push(sample);
    if (diagnostic) this.diagnostics.push(sample);
    if (this.tail.length === SAMPLE_EDGE_LINES) this.tail.shift();
    this.tail.push(sample);
  }

  private flush(): void {
    if (!this.pendingWrites.length) return;
    writeFileSync(this.writer!, this.pendingWrites.join(''), 'utf8');
    this.pendingWrites = [];
    this.pendingChars = 0;
  }

  private closeWriter(): void {
    if (this.writer === undefined) return;
    const fd = this.writer;
    this.writer = undefined;
    closeSync(fd);
  }
}

export interface NdjsonLineParserOptions {
  maxLineBytes?: number;
  onLine: (line: string) => void;
  onError: (reason: string, preview: string) => void;
}

const DEFAULT_MAX_LINE_BYTES = 1024 * 1024;
const PREVIEW_BYTES = 120;

export class NdjsonLineParser {
  private readonly maxLineBytes: number;
  private readonly onLine: (line: string) => void;
  private readonly onError: (reason: string, preview: string) => void;
  private chunks: Buffer[] = [];
  private bufferedBytes = 0;
  private discardingUntilNewline = false;

  constructor(options: NdjsonLineParserOptions) {
    this.maxLineBytes = options.maxLineBytes ?? DEFAULT_MAX_LINE_BYTES;
    this.onLine = options.onLine;
    this.onError = options.onError;
  }

  push(chunk: Buffer): void {
    let offset = 0;

    while (offset < chunk.length) {
      if (this.discardingUntilNewline) {
        const nlIdx = chunk.indexOf(0x0a, offset);
        if (nlIdx === -1) {
          return;
        }
        this.discardingUntilNewline = false;
        offset = nlIdx + 1;
        continue;
      }

      const nlIdx = chunk.indexOf(0x0a, offset);
      const end = nlIdx === -1 ? chunk.length : nlIdx;
      const segLen = end - offset;

      if (this.bufferedBytes + segLen > this.maxLineBytes) {
        const preview = this.buildPreview(chunk.subarray(offset, end));
        this.chunks = [];
        this.bufferedBytes = 0;
        this.onError(`line exceeds max length (${this.maxLineBytes} bytes)`, preview);
        if (nlIdx === -1) {
          this.discardingUntilNewline = true;
          return;
        }
        offset = nlIdx + 1;
        continue;
      }

      if (nlIdx === -1) {
        if (segLen > 0) {
          // Copy slice because caller may reuse the underlying socket buffer.
          this.chunks.push(Buffer.from(chunk.subarray(offset)));
          this.bufferedBytes += segLen;
        }
        return;
      }

      const tail = chunk.subarray(offset, nlIdx);
      let lineBuf =
        this.chunks.length === 0 ? tail : Buffer.concat([...this.chunks, tail], this.bufferedBytes + tail.length);

      this.chunks = [];
      this.bufferedBytes = 0;

      if (lineBuf.length > 0 && lineBuf[lineBuf.length - 1] === 0x0d) {
        lineBuf = lineBuf.subarray(0, lineBuf.length - 1);
      }

      if (lineBuf.length > 0) {
        this.onLine(lineBuf.toString('utf8'));
      }

      offset = nlIdx + 1;
    }
  }

  reset(): void {
    this.chunks = [];
    this.bufferedBytes = 0;
    this.discardingUntilNewline = false;
  }

  private buildPreview(tail: Buffer): string {
    const first = this.chunks[0];
    if (first) {
      return first.subarray(0, PREVIEW_BYTES).toString('utf8');
    }
    return tail.subarray(0, PREVIEW_BYTES).toString('utf8');
  }
}

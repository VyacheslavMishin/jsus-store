// src/network/event-source/parser.ts
const CHAR_LF = '\n'.charCodeAt(0);
const CHAR_CR = '\r'.charCodeAt(0);
const CHAR_SPACE = ' '.charCodeAt(0);
const CHAR_COLON = ':'.charCodeAt(0);
const CHAR_ZERO = '0'.charCodeAt(0);
const CHAR_NINE = '9'.charCodeAt(0);
const CHAR_BOM = '\uFEFF'.charCodeAt(0);


/**
 * Sink callbacks invoked by {@link SseParser} as lines and frames are decoded.
 */
export interface SseParserSink {
  onEvent(type: string, data: string, lastEventId: string): Promise<void> | void;
  onActivity(): void;
  onRetryChange(retryMs: number): void;
}

/**
 * Streaming WHATWG-compliant Server-Sent Events (SSE) frame parser.
 *
 * Uses Smi character code scanning and array buffering without regular expressions
 * to minimize V8 heap allocations across chunked network streams.
 */
export class SseParser {
  private readonly sink: SseParserSink;
  private lineBuffer = '';
  private dataLines: string[] = [];
  private hasData = false;
  private eventType = '';
  private lastEventId: string;
  private isFirstChunk = true;
  private lastCharWasCr = false;

  constructor(sink: SseParserSink, initialLastEventId = '') {
    this.sink = sink;
    this.lastEventId = initialLastEventId;
  }

  /**
   * Current `Last-Event-ID` tracked by the parser.
   */
  public get currentLastEventId(): string {
    return this.lastEventId;
  }

  /**
   * Synchronizes the parser's `Last-Event-ID` before starting a new stream attempt.
   */
  public setLastEventId(id: string): void {
    this.lastEventId = id;
  }

  /**
   * Resets transient line/frame buffers between reconnection attempts while preserving `lastEventId`.
   */
  public resetFrameState(): void {
    this.lineBuffer = '';
    this.dataLines.length = 0;
    this.hasData = false;
    this.eventType = '';
    this.isFirstChunk = true;
    this.lastCharWasCr = false;
  }

  /**
   * Feeds a decoded UTF-8 text chunk into the parser state machine.
   * Returns a promise only if downstream backpressure suspends event delivery.
   */
  public feed(chunk: string): Promise<void> | void {
    const len = chunk.length;
    if (len === 0) {
      return;
    }

    this.sink.onActivity();

    let start = 0;

    if (this.isFirstChunk) {
      this.isFirstChunk = false;
      if (chunk.charCodeAt(0) === CHAR_BOM) {
        start = 1;
        if (start >= len) {
          return;
        }
      }
    }

    if (this.lastCharWasCr) {
      this.lastCharWasCr = false;
      if (chunk.charCodeAt(start) === CHAR_LF) {
        start++;
        if (start >= len) {
          return;
        }
      }
    }

    let i = start;
    while (i < len) {
      const code = chunk.charCodeAt(i);

      if (code === CHAR_LF || code === CHAR_CR) {
        const segment = chunk.slice(start, i);
        const line = this.lineBuffer.length > 0 ? this.lineBuffer + segment : segment;
        this.lineBuffer = '';

        if (code === CHAR_CR) {
          if (i + 1 < len) {
            if (chunk.charCodeAt(i + 1) === CHAR_LF) {
              i++;
            }
          } else {
            this.lastCharWasCr = true;
          }
        }

        start = i + 1;
        const pending = this.processLine(line);
        if (pending !== undefined) {
          return this.continueFeed(chunk, start, pending);
        }
      }

      i++;
    }

    if (start < len) {
      const tail = chunk.slice(start);
      this.lineBuffer = this.lineBuffer.length > 0 ? this.lineBuffer + tail : tail;
    }
  }

  private async continueFeed(
    chunk: string,
    offset: number,
    pending: Promise<void>
  ): Promise<void> {
    await pending;

    const len = chunk.length;
    let start = offset;
    let i = start;

    while (i < len) {
      const code = chunk.charCodeAt(i);

      if (code === CHAR_LF || code === CHAR_CR) {
        const segment = chunk.slice(start, i);
        const line = this.lineBuffer.length > 0 ? this.lineBuffer + segment : segment;
        this.lineBuffer = '';

        if (code === CHAR_CR) {
          if (i + 1 < len) {
            if (chunk.charCodeAt(i + 1) === CHAR_LF) {
              i++;
            }
          } else {
            this.lastCharWasCr = true;
          }
        }

        start = i + 1;
        const nextPending = this.processLine(line);
        if (nextPending !== undefined) {
          await nextPending;
        }
      }

      i++;
    }

    if (start < len) {
      const tail = chunk.slice(start);
      this.lineBuffer = this.lineBuffer.length > 0 ? this.lineBuffer + tail : tail;
    }
  }

  private processLine(line: string): Promise<void> | void {
    // Empty line marks the end of an SSE event frame.
    if (line.length === 0) {
      return this.dispatchEvent();
    }

    // Lines starting with ':' are comments (often server heartbeats) and must be ignored.
    if (line.charCodeAt(0) === CHAR_COLON) {
      return;
    }

    const colonIndex = line.indexOf(':');
    let field: string;
    let value: string;

    if (colonIndex === -1) {
      field = line;
      value = '';
    } else {
      field = line.slice(0, colonIndex);
      const valueStart =
        colonIndex + 1 < line.length && line.charCodeAt(colonIndex + 1) === CHAR_SPACE
          ? colonIndex + 2
          : colonIndex + 1;
      value = line.slice(valueStart);
    }

    if (field === 'data') {
      this.dataLines.push(value);
      this.hasData = true;
    } else if (field === 'event') {
      this.eventType = value;
    } else if (field === 'id') {
      // WHATWG SSE spec: ignore 'id' field if it contains a U+0000 NULL character.
      if (value.indexOf('\0') === -1) {
        this.lastEventId = value;
      }
    } else if (field === 'retry') {
      const retryMs = parseAsciiDigits(value);
      if (retryMs !== -1) {
        this.sink.onRetryChange(retryMs);
      }
    }
  }

  private dispatchEvent(): Promise<void> | void {
    if (!this.hasData) {
      this.eventType = '';
      return;
    }

    const type = this.eventType.length > 0 ? this.eventType : 'message';
    const data = this.dataLines.length === 1 ? this.dataLines[0]! : this.dataLines.join('\n');

    this.dataLines.length = 0;
    this.hasData = false;
    this.eventType = '';

    return this.sink.onEvent(type, data, this.lastEventId);
  }
}

/**
 * Parses a non-empty string consisting strictly of ASCII digits ('0'..'9') into a safe integer.
 * Returns `-1` if the string is empty or contains any non-digit character.
 */
function parseAsciiDigits(value: string): number {
  const len = value.length;
  if (len === 0) {
    return -1;
  }

  let result = 0;
  for (let i = 0; i < len; i++) {
    const code = value.charCodeAt(i);
    if (code < CHAR_ZERO || code > CHAR_NINE) {
      return -1;
    }
    result = result * 10 + (code - CHAR_ZERO);
    if (result > Number.MAX_SAFE_INTEGER) {
      return Number.MAX_SAFE_INTEGER;
    }
  }

  return result;
}

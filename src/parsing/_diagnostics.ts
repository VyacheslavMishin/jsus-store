// src/parsing/_diagnostics.ts

const SNIPPET_RADIUS = 32;
const TAB_WIDTH = 2;

/**
 * Formats a UTF-16 code unit (`-1` for EOF) into a readable token label for `ParseError.actual`.
 */
export function formatActualChar(code: number): string {
  if (code < 0) {
    return 'EOF';
  }
  switch (code) {
    case 9:
      return "'\\t'";
    case 10:
      return "'\\n'";
    case 13:
      return "'\\r'";
    case 39:
      return '"\'"';
    case 92:
      return "'\\\\'";
    default:
      if (code >= 32 && code <= 126) {
        return `'${String.fromCharCode(code)}'`;
      }
      return `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
  }
}

/**
 * Formats a byte (`-1` for EOF) into a readable token label for `ParseError.actual`.
 */
export function formatActualByte(byte: number): string {
  if (byte < 0) {
    return 'EOF';
  }
  switch (byte) {
    case 9:
      return "'\\t'";
    case 10:
      return "'\\n'";
    case 13:
      return "'\\r'";
    case 39:
      return '"\'"';
    case 92:
      return "'\\\\'";
    default:
      if (byte >= 32 && byte <= 126) {
        return `'${String.fromCharCode(byte)}'`;
      }
      return `0x${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
}

/**
 * Builds a single-line source excerpt around `offset` in a UTF-16 string
 * with a caret pointer (`^`) highlighting the failure column.
 */
export function buildStringSnippet(source: string, offset: number): string {
  const len = source.length;
  if (len === 0) {
    return '<empty input>\n^';
  }

  const clampedOffset = offset < 0 ? 0 : offset > len ? len : offset;

  let lineStart = clampedOffset;
  while (lineStart > 0) {
    const ch = source.charCodeAt(lineStart - 1);
    if (ch === 10 || ch === 13) {
      break;
    }
    lineStart--;
  }

  let lineEnd = clampedOffset;
  while (lineEnd < len) {
    const ch = source.charCodeAt(lineEnd);
    if (ch === 10 || ch === 13) {
      break;
    }
    lineEnd++;
  }

  const windowStart = clampedOffset - SNIPPET_RADIUS > lineStart
    ? clampedOffset - SNIPPET_RADIUS
    : lineStart;
  const windowEnd = clampedOffset + SNIPPET_RADIUS < lineEnd
    ? clampedOffset + SNIPPET_RADIUS
    : lineEnd;

  const hasLeftEllipsis = windowStart > lineStart;
  const hasRightEllipsis = windowEnd < lineEnd;

  let displayLine = hasLeftEllipsis ? '...' : '';
  let caretCol = hasLeftEllipsis ? 3 : 0;

  for (let i = windowStart; i < windowEnd; i++) {
    const code = source.charCodeAt(i);
    if (code === 9) {
      displayLine += '  ';
      if (i < clampedOffset) {
        caretCol += TAB_WIDTH;
      }
    } else if (code < 32 || code === 127) {
      displayLine += ' ';
      if (i < clampedOffset) {
        caretCol += 1;
      }
    } else {
      displayLine += source[i];
      if (i < clampedOffset) {
        caretCol += 1;
      }
    }
  }

  if (hasRightEllipsis) {
    displayLine += '...';
  }

  return `${displayLine}\n${' '.repeat(caretCol)}^`;
}

/**
 * Builds a single-line source excerpt around `offset` in a `Uint8Array`
 * with a caret pointer (`^`) highlighting the failure column.
 */
export function buildByteSnippet(source: Uint8Array, offset: number): string {
  const len = source.length;
  if (len === 0) {
    return '<empty input>\n^';
  }

  const clampedOffset = offset < 0 ? 0 : offset > len ? len : offset;

  let lineStart = clampedOffset;
  while (lineStart > 0) {
    const b = source[lineStart - 1];
    if (b === 10 || b === 13) {
      break;
    }
    lineStart--;
  }

  let lineEnd = clampedOffset;
  while (lineEnd < len) {
    const b = source[lineEnd];
    if (b === 10 || b === 13) {
      break;
    }
    lineEnd++;
  }

  const windowStart = clampedOffset - SNIPPET_RADIUS > lineStart
    ? clampedOffset - SNIPPET_RADIUS
    : lineStart;
  const windowEnd = clampedOffset + SNIPPET_RADIUS < lineEnd
    ? clampedOffset + SNIPPET_RADIUS
    : lineEnd;

  const hasLeftEllipsis = windowStart > lineStart;
  const hasRightEllipsis = windowEnd < lineEnd;

  let displayLine = hasLeftEllipsis ? '...' : '';
  let caretCol = hasLeftEllipsis ? 3 : 0;

  for (let i = windowStart; i < windowEnd; i++) {
    const b = source[i];
    if (b === 9) {
      displayLine += '  ';
      if (i < clampedOffset) {
        caretCol += TAB_WIDTH;
      }
    } else if (b >= 32 && b <= 126) {
      displayLine += String.fromCharCode(b);
      if (i < clampedOffset) {
        caretCol += 1;
      }
    } else {
      const hex = `\\x${b.toString(16).padStart(2, '0')}`;
      displayLine += hex;
      if (i < clampedOffset) {
        caretCol += hex.length;
      }
    }
  }

  if (hasRightEllipsis) {
    displayLine += '...';
  }

  return `${displayLine}\n${' '.repeat(caretCol)}^`;
}

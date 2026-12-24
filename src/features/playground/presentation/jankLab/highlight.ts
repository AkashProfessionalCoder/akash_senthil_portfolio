import type { Language } from './codeSamples'

// A small syntax highlighter for the code pad: enough to tell comments,
// strings, numbers and keywords apart, with no library.

export type TokenKind = 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'type' | 'annotation'

export interface Token {
  kind: TokenKind
  text: string
}

const KEYWORDS: Record<Language, string[]> = {
  js: ['const', 'let', 'function', 'new', 'if', 'return', 'while', 'true', 'false', 'self', 'import'],
  tsx: ['const', 'let', 'function', 'new', 'if', 'return', 'while', 'true', 'false', 'import', 'from'],
  dart: ['class', 'extends', 'with', 'late', 'final', 'void', 'int', 'bool', 'if', 'return', 'while', 'true', 'false'],
  kotlin: ['fun', 'val', 'var', 'while', 'if', 'else', 'true', 'false', 'try', 'finally'],
  java: ['public', 'private', 'static', 'final', 'class', 'extends', 'implements', 'void', 'long', 'boolean', 'new', 'if', 'while', 'true', 'false'],
  swift: ['final', 'class', 'private', 'let', 'var', 'func', 'override', 'super', 'self', 'guard', 'else', 'return', 'if', 'while', 'await', 'true', 'false'],
}

const PATTERN = /(\/\/.*$)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)|(@\w+|#selector)|(\b\d[\d_]*(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)/g

export function highlightLine(line: string, language: Language): Token[] {
  const keywords = new Set(KEYWORDS[language])
  const tokens: Token[] = []
  let last = 0
  for (const match of line.matchAll(PATTERN)) {
    const index = match.index ?? 0
    if (index > last) tokens.push({ kind: 'plain', text: line.slice(last, index) })
    const [text, comment, str, annotation, num, word] = match
    let kind: TokenKind = 'plain'
    if (comment) kind = 'comment'
    else if (str) kind = 'string'
    else if (annotation) kind = 'annotation'
    else if (num) kind = 'number'
    else if (word) kind = keywords.has(word) ? 'keyword' : /^[A-Z]/.test(word) ? 'type' : 'plain'
    tokens.push({ kind, text })
    last = index + text.length
  }
  if (last < line.length) tokens.push({ kind: 'plain', text: line.slice(last) })
  return tokens
}

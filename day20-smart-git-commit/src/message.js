'use strict';

const TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'];
const HEADER = new RegExp(`^(${TYPES.join('|')})(\\([\\w./-]+\\))?!?: \\S.*$`);
const MAX_SUBJECT = 100;

/** Strips code fences / wrapping quotes the model likes to add. */
function clean(raw) {
  let s = String(raw ?? '').trim();
  s = s.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/, '').trim();
  if (/^(["'`]).*\1$/s.test(s)) s = s.slice(1, -1).trim();
  return s.replace(/\r\n/g, '\n');
}

/** @returns {string|null} error description, or null when valid */
function validate(msg) {
  if (!msg) return 'empty message';
  const [subject, blank] = msg.split('\n');
  if (!HEADER.test(subject)) return `first line must look like "type(scope): description" with type one of ${TYPES.join(', ')}`;
  if (subject.length > MAX_SUBJECT) return `first line is ${subject.length} chars, max is ${MAX_SUBJECT}`;
  if (subject.endsWith('.')) return 'first line must not end with a period';
  if (blank !== undefined && blank.trim() !== '') return 'a blank line must separate subject and body';
  return null;
}

module.exports = { TYPES, clean, validate };

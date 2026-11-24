// Recognize whole literal shell words, never expand, execute, or probe them.
// Offsets refer to the original UTF-16 string, excluding surrounding quotes.
function commandPathRanges(command) {
  if (typeof command !== 'string' || command.length > 128 * 1024) return [];
  const matches = [];
  const delimiter = c => /[\s;&|<>]/u.test(c);
  let i = 0;
  while (i < command.length) {
    const c = command[i];
    // Here-documents/strings have their own grammar; do not link their bodies.
    if (command.startsWith('<<', i)) break;
    if (delimiter(c)) { i++; continue; }
    if (c === '#') { const next = command.indexOf('\n', i); if (next < 0) break; i = next + 1; continue; }
    const begin = i;
    let quote = '';
    while (i < command.length) {
      const ch = command[i];
      if (!quote && delimiter(ch)) break;
      if (ch === '\\' && quote !== "'") { i = Math.min(i + 2, command.length); continue; }
      if (ch === quote) quote = '';
      else if (!quote && (ch === '"' || ch === "'")) quote = ch;
      i++;
    }
    if (quote) break;
    const quoted = command[begin] === '"' || command[begin] === "'";
    const start = begin + Number(quoted), end = i - Number(quoted);
    if (end <= start || end - start > 4096 || (quoted && command[i-1] !== command[begin])) continue;
    const path = command.slice(start, end);
    // Deliberately conservative: exclude expansions, URL/SCP syntax, globs,
    // escaped or concatenated words and control characters. Accept Unicode.
    if (!/^\/(?!\/)[\p{L}\p{M}\p{N}_./+@%-][\p{L}\p{M}\p{N}_./+@% -]*$/u.test(path) || path.includes('//')) continue;
    matches.push({start,end,path});
    if (matches.length === 128) break; // Bound link count in generated command lines.
  }
  return matches;
}

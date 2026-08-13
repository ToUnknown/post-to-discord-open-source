/** Masks Markdown code while retaining newline and character positions. */
export function maskMarkdownCode(markdown) {
  const source = String(markdown);
  const characters = source.split("");
  const masked = new Array(characters.length).fill(false);
  const mark = (start, end) => {
    for (let index = start; index < end; index += 1) {
      if (characters[index] !== "\n" && characters[index] !== "\r") masked[index] = true;
    }
  };
  let fence = null;
  let lineStart = 0;

  while (lineStart < source.length) {
    const newline = source.indexOf("\n", lineStart);
    const lineEnd = newline < 0 ? source.length : newline;
    const line = source.slice(lineStart, lineEnd).replace(/\r$/u, "");
    if (fence) {
      mark(lineStart, lineEnd);
      const closing = new RegExp(`^ {0,3}${fence.marker}{${fence.length},}[ \\t]*$`, "u");
      if (closing.test(line)) fence = null;
    } else {
      const opening = line.match(/^ {0,3}(`{3,}|~{3,})[^\r\n]*$/u);
      if (opening) {
        fence = { marker: opening[1][0], length: opening[1].length };
        mark(lineStart, lineEnd);
      } else if (/^(?: {4}|\t)/u.test(line)) {
        mark(lineStart, lineEnd);
      }
    }
    lineStart = newline < 0 ? source.length : newline + 1;
  }

  for (let index = 0; index < source.length; index += 1) {
    if (source[index] !== "`" || masked[index]) continue;
    let length = 1;
    while (source[index + length] === "`") length += 1;
    let closing = -1;
    for (let cursor = index + length; cursor < source.length; cursor += 1) {
      if (source[cursor] !== "`" || masked[cursor]) continue;
      let run = 1;
      while (source[cursor + run] === "`") run += 1;
      if (run === length) { closing = cursor + run; break; }
      cursor += run - 1;
    }
    mark(index, closing < 0 ? source.length : closing);
    index = closing < 0 ? source.length : closing - 1;
  }
  return characters.map((character, index) => masked[index] ? " " : character).join("");
}

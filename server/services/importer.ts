// Turn a pasted handbook or a PDF into reviewable draft entries, keeping source and page.
export interface ImportSection {
  title: string;
  body: string;
  sourceRef: string;
}

export interface ImportResult {
  sections: ImportSection[];
  pageCount: number;
  unreadablePages: number[];
}

const isHeading = (line: string, next: string | undefined) =>
  line.length > 0 &&
  line.length <= (line.endsWith('?') ? 120 : 70) &&
  !/[.,;:]$/.test(line) &&
  !/^(\d+[.)]|[-*•])\s/.test(line) &&
  (/^#{1,6}\s/.test(line) || /^[A-Z0-9][^a-z]*$/.test(line) || (next !== undefined && next.trim() !== '' && line.split(' ').length <= 8));

export function splitSections(text: string, sourceName: string, page?: number): ImportSection[] {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim());
  const sections: { title: string; lines: string[] }[] = [];
  let cur: { title: string; lines: string[] } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const prevBlank = i === 0 || lines[i - 1] === '';
    if (prevBlank && isHeading(line, lines[i + 1])) {
      cur = { title: line.replace(/^#+\s*/, ''), lines: [] };
      sections.push(cur);
    } else if (line || cur?.lines.length) {
      if (!cur) {
        cur = { title: '', lines: [] };
        sections.push(cur);
      }
      cur.lines.push(line);
    }
  }
  const ref = page ? `${sourceName}, p.${page}` : sourceName;
  return sections
    .map((s) => {
      const body = s.lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
      const title = s.title || body.split(/[.\n]/)[0].slice(0, 70) || sourceName;
      return { title: titleCase(title), body, sourceRef: ref };
    })
    .filter((s) => s.body.length >= 15);
}

const titleCase = (t: string) => (t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t);

export function importText(text: string, sourceName: string): ImportResult {
  return { sections: splitSections(text, sourceName), pageCount: 1, unreadablePages: [] };
}

export async function importPdf(data: Uint8Array, sourceName: string): Promise<ImportResult> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(data);
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  const pages = text as unknown as string[];
  const unreadablePages: number[] = [];
  const sections: ImportSection[] = [];
  pages.forEach((t, i) => {
    // Scanned pages have no text layer; report them so the host can paste the text instead.
    if ((t ?? '').replace(/\s/g, '').length < 20) unreadablePages.push(i + 1);
    else sections.push(...splitSections(t, sourceName, i + 1));
  });
  return { sections, pageCount: totalPages, unreadablePages };
}

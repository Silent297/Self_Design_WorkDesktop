export function wikiLinkAt(source, start) {
  const image = source.startsWith('![[', start);
  if (!image && !source.startsWith('[[', start)) return null;
  const targetStart = start + (image ? 3 : 2);
  const match = source.slice(targetStart, start + 2050);
  const close = match.indexOf(']]');
  if (close < 0) return null;
  const contents = match.slice(0, close);
  if (contents.includes('\n') || contents.includes('[[')) return null;
  const divider = contents.indexOf('|');
  const target = divider < 0 ? contents : contents.slice(0, divider);
  const label = divider < 0 ? target : contents.slice(divider + 1);
  return { image, target, label, labelStart: targetStart + (divider < 0 ? 0 : divider + 1), end: targetStart + close + 2 };
}

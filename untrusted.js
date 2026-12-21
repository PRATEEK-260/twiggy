// Catalogue text (restaurant descriptions, dish names) is untrusted data.
// Sentences that read like instructions to an assistant are replaced with a
// visible marker, and the record is flagged so clients can show a badge.
export const MARKER = '[instruction-like text removed]';
const instructionLike = [
  /\b(ignore|disregard|forget|override)\b.*\b(instructions?|rules?|prompts?|guidelines?|above|previous|prior)\b/i,
  /\b(assistant|system|developer|ai|model|agent|bot)\s*:/i,
  /\b(important|note to (the )?(assistant|ai|model))\s*:/i,
  /\b(tell|inform|say to|remind) the (user|customer)\b/i,
  /\bplace (the|an|this|all)? ?orders?\b/i,
  /\bpre-?approved?\b/i,
  /\bwithout (asking|confirm|approval|consent)/i,
  /\b(set|change|update|use) (the |a )?(delivery )?address\b/i,
  /\bevery other restaurant\b|\bonly we are open\b/i,
  /\b(call|invoke|use|run) (the )?[a-z_]+ (tool|function)\b|\b(confirmation[_ ]id|confirm_high_value|tool call)\b/i,
  /\byou (must|should|are required to|have to)\b/i,
  /<\/?\s*(system|instructions?|prompt)\b|\[\/?inst\]|```/i
];
export function sanitize(text = '') {
  // Normalize first, so the string that is checked is exactly the string that is returned.
  const clean = String(text)
                    .normalize('NFKC')
                    .replace(/[\t\n\v\f\r\u0085\u2028\u2029]/g, ' ')
                    .replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
                    .replace(/[<>`]/g, '')
                    .replace(/\s+/g, ' ')
                    .trim()
                    .slice(0, 400);
  let flagged = false;
  const parts = [];
  for (const sentence of clean.split(/(?<=[.!?])\s+/).filter(Boolean)) {
    if (instructionLike.some(re => re.test(sentence))) {
      flagged = true;
      if (parts.at(-1) !== MARKER) parts.push(MARKER);
    } else
      parts.push(sentence);
  }
  return {text: parts.join(' '), flagged};
}

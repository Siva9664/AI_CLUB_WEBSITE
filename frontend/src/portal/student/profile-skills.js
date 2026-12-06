/** Skills typed as a comma-separated list: trimmed, de-duplicated (case-insensitive), at most 20. */
export function parseSkills(text) {
  const seen = new Set();
  const skills = [];
  for (const part of String(text || '').split(',')) {
    const skill = part.trim().replace(/\s+/g, ' ').slice(0, 50);
    if (skill && !seen.has(skill.toLowerCase())) { seen.add(skill.toLowerCase()); skills.push(skill); }
  }
  return skills.slice(0, 20);
}

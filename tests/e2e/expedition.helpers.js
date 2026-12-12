// Both browser playtest drivers parse game state as text. Status moved from the
// terminal log into the mission dashboard and supplies panes, so this reads
// all three and normalizes the panes back to the old "Label: value" lines
// the extractors expect.
export async function readGameText(page) {
  const terminalText = await page.locator('#terminal').innerText();
  const panesText = await page.evaluate(() => {
    const lines = [];

    const mission = document.getElementById('mission-panel');
    if (mission) {
      const objective = mission.querySelector('.mission-objective');
      if (objective) lines.push(`Objective: ${objective.textContent.trim()}`);
      for (const fact of mission.querySelectorAll('.mission-fact')) {
        const label = fact.querySelector('.mission-fact-label')?.textContent.trim();
        const value = fact.querySelector('.mission-fact-value')?.textContent.trim();
        if (label && value) lines.push(`${label}: ${value}`);
      }
      for (const check of mission.querySelectorAll('.mission-check')) {
        lines.push(check.textContent.replace(/\s+/g, ' ').trim());
      }
      const guidance = mission.querySelector('.mission-guidance');
      if (guidance) lines.push(`Next Best Move: ${guidance.textContent.replace(/^[>❯]\s*/, '').trim()}`);
      for (const alert of mission.querySelectorAll('.mission-alert')) {
        lines.push(alert.textContent.trim());
      }
    }

    for (const row of document.querySelectorAll('#resources-panel .resource-row')) {
      const label = row.querySelector('.resource-label')?.textContent.trim();
      const value = row.querySelector('.resource-value')?.textContent.trim();
      if (label && value) lines.push(`${label}: ${value}`);
    }

    const injured = document.querySelectorAll('#crew-panel .crew-member.injured, #crew-panel .crew-member.critical').length;
    if (injured > 0) lines.push(`| ${injured} injured`);

    return lines.join('\n');
  });
  return `${terminalText}\n${panesText}`;
}

export function normalizeChoiceLabel(label) {
  // Accepts both the legacy "[1] Label" text and the TUI card markup, where
  // the key badge renders as a bare leading digit ("1 Label").
  return String(label || '').replace(/^\[?\d+\]?\s+/, '').trim();
}

export function expeditionOutcome(text) {
  if (text.includes('EXPEDITION SUCCESSFUL')) return 'SUCCESS';
  if (text.includes('EXPEDITION COMPLETE')) return 'COMPLETE';
  if (text.includes('EXPEDITION FAILED')) return 'LOSS';
  return null;
}

export function extractElapsedDays(text) {
  const match = text.match(/(?:Days Elapsed|Days Used|Shifts Elapsed|Term Served):\s*(\d+)/);
  return match ? Number(match[1]) : 0;
}

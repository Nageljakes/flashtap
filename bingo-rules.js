const oneLine = { id: 'one-line', label: 'One line', prizeKey: 'stage1', description: 'Complete any one line on your slip.' };
const twoLines = { id: 'two-lines', label: 'Two lines', prizeKey: 'stage2', description: 'Complete any two lines on your slip.' };
const fourCorners = { id: 'four-corners', label: 'Four corners', prizeKey: 'fourCorners', description: 'Mark the four highlighted corner numbers. On 90-ball slips, these are the first and last numbers in the top and bottom rows.' };
const fullHouse = { id: 'full-house', label: 'Full house', prizeKey: 'stage3', description: 'Mark every square on your slip.' };

export const LEGACY_STAGES = [oneLine, twoLines, fullHouse];
export const FOUR_STAGES = [fourCorners, oneLine, twoLines, fullHouse];
export function stagesFor(state) { return state.rulesVersion === 2 ? FOUR_STAGES : LEGACY_STAGES; }
export function meetsPattern(evaluation, pattern) {
  switch (pattern?.id) {
    case 'one-line': return evaluation.lineCount >= 1;
    case 'two-lines': return evaluation.lineCount >= 2;
    case 'four-corners': return evaluation.corners;
    case 'full-house': return evaluation.full;
    default: return false;
  }
}

// Daily goals: three small tasks a day that pay gold. The day decides which three, so nothing has to be
// fetched and a reload can't change them. No DOM and no clock in here; the UI passes in the day.
import type { Faction, Tally } from './types';

/** What a finished match says about the player, for the goals to count. */
export interface MatchReport {
  result: 'win' | 'draw' | 'loss';
  /** The colors of the player's hero. */
  colors: Faction[];
  tally: Tally;
}

interface GoalDef {
  id: string;
  text: string;
  /** How much of it finishes the goal. */
  need: number;
  gold: number;
  count: (report: MatchReport) => number;
}

const winWith =
  (color: Faction) =>
  (r: MatchReport): number =>
    r.result === 'win' && r.colors.includes(color) ? 1 : 0;

export const GOALS: GoalDef[] = [
  { id: 'play-3', text: 'Finish 3 matches', need: 3, gold: 40, count: () => 1 },
  { id: 'win-2', text: 'Win 2 matches', need: 2, gold: 60, count: (r) => (r.result === 'win' ? 1 : 0) },
  { id: 'units-20', text: 'Play 20 units', need: 20, gold: 40, count: (r) => r.tally.unit },
  { id: 'spells-10', text: 'Play 10 spells', need: 10, gold: 40, count: (r) => r.tally.spell },
  { id: 'traps-3', text: 'Have 3 of your traps spring', need: 3, gold: 50, count: (r) => r.tally.sprung },
  { id: 'artifacts-5', text: 'Use artifacts 5 times', need: 5, gold: 50, count: (r) => r.tally.uses },
  { id: 'win-red', text: 'Win with a red hero', need: 1, gold: 50, count: winWith('red') },
  { id: 'win-green', text: 'Win with a green hero', need: 1, gold: 50, count: winWith('green') },
  { id: 'win-blue', text: 'Win with a blue hero', need: 1, gold: 50, count: winWith('blue') },
  { id: 'win-white', text: 'Win with a white hero', need: 1, gold: 50, count: winWith('white') },
  { id: 'win-black', text: 'Win with a black hero', need: 1, gold: 50, count: winWith('black') },
];

export const GOALS_A_DAY = 3;

export interface DailyGoals {
  /** The player's own calendar day, as 2026-12-29. */
  day: string;
  list: { id: string; progress: number }[];
}

export const goalDef = (id: string): GoalDef | undefined => GOALS.find((goal) => goal.id === id);

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The day's goals, none of them started. */
export function goalsFor(day: string): DailyGoals {
  const order = [...GOALS].sort((a, b) => hash(day + a.id) - hash(day + b.id));
  const picked: GoalDef[] = [];
  for (const goal of order) {
    // One goal a day at most asks for a color, so the day never forces two different decks.
    const isColor = (g: GoalDef): boolean => /^win-[a-z]/.test(g.id);
    if (picked.length < GOALS_A_DAY && !(isColor(goal) && picked.some(isColor))) picked.push(goal);
  }
  return { day, list: picked.map((goal) => ({ id: goal.id, progress: 0 })) };
}

/** Counts a finished match toward the goals and returns the ones it completed. A goal pays only once. */
export function countMatch(goals: DailyGoals, report: MatchReport): GoalDef[] {
  const finished: GoalDef[] = [];
  for (const entry of goals.list) {
    const goal = goalDef(entry.id);
    if (!goal || entry.progress >= goal.need) continue;
    entry.progress = Math.min(goal.need, entry.progress + goal.count(report));
    if (entry.progress >= goal.need) finished.push(goal);
  }
  return finished;
}

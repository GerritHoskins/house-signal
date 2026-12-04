import type { EditorDraftState } from './editorState';

export type MainTab = 'home' | 'explore' | 'household';
export interface NavigationState {
  tab: MainTab;
  home: 'board' | 'history' | 'editor';
  selectedCardId: string | null;
  create: EditorDraftState | null;
  edit: EditorDraftState | null;
  focusCardId: string | null;
}
export const initialNavigation = (): NavigationState => ({ tab: 'home', home: 'board', selectedCardId: null, create: null, edit: null, focusCardId: null });
export type NavigationAction =
  | { type: 'tab'; tab: MainTab }
  | { type: 'history'; cardId: string }
  | { type: 'board' }
  | { type: 'create' | 'edit'; draft: EditorDraftState }
  | { type: 'update-create' | 'update-edit'; draft: EditorDraftState }
  | { type: 'resume-edit' }
  | { type: 'discard-create' | 'discard-edit' }
  | { type: 'saved-create' | 'saved-edit'; cardId: string };

/** Tab journeys are independent. Only deliberate discard or successful saving clears a draft. */
export function navigationReducer(state: NavigationState, action: NavigationAction): NavigationState {
  switch (action.type) {
    case 'tab': return { ...state, tab: action.tab, focusCardId: null };
    case 'history': return { ...state, tab: 'home', home: 'history', selectedCardId: action.cardId, focusCardId: null };
    // Leaving a card's history returns screen-reader focus to that card on the board.
    case 'board': return { ...state, home: 'board', focusCardId: state.home === 'history' ? state.selectedCardId : null };
    case 'create': return { ...state, tab: 'explore', create: action.draft };
    case 'update-create': return state.create?.id === action.draft.id ? { ...state, create: action.draft } : state;
    case 'update-edit': return state.edit?.id === action.draft.id ? { ...state, edit: action.draft } : state;
    case 'edit':
      if (state.edit && state.edit.id !== action.draft.id) return state;
      return { ...state, tab: 'home', home: 'editor', selectedCardId: action.draft.id ?? null, edit: action.draft };
    case 'resume-edit': return state.edit ? { ...state, tab: 'home', home: 'editor', selectedCardId: state.edit.id ?? null } : state;
    case 'discard-create': return { ...state, create: null, tab: 'explore' };
    case 'discard-edit': return { ...state, edit: null, home: 'history', selectedCardId: state.edit?.id ?? state.selectedCardId };
    case 'saved-create': return { ...state, create: null, tab: 'home', home: 'board', focusCardId: action.cardId };
    case 'saved-edit': return { ...state, edit: null, tab: 'home', home: 'history', selectedCardId: action.cardId, focusCardId: null };
  }
}

/** Estimated width in points of the longest tab label, "Household" in semibold 14 pt, at 1.0x text size. */
const longestTabLabel = 76;
/**
 * Where the three tabs go. A side rail on wide screens, otherwise a bottom row while the longest
 * label still fits one tab, otherwise one tab per line. The figures match the tab styles: 8 pt
 * around the bar, 8 pt between tabs, 4 pt beside a label in the row and 8 pt in the rail.
 */
export function tabLayout(width: number, fontScale: number): { kind: 'rail' | 'row' | 'stacked'; railWidth: number } {
  const label = longestTabLabel * fontScale, railWidth = Math.max(124, Math.ceil(label) + 32);
  if (width >= 700 && width / fontScale >= 480) return { kind: 'rail', railWidth };
  return { kind: label <= (width - 32) / 3 - 8 ? 'row' : 'stacked', railWidth };
}

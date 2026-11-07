import type { Activity, Card, CardConfig, Invitation, LocalState, ReportAction } from '../domain/types';

export type CardDraft = Omit<CardConfig, 'id'> & { id?: string };
export interface UiSession { userId: string; email: string }

/** Actions reject on failure; the controller also exposes a user-readable error. */
export interface HouseSignalActions {
  onSendCode(email: string): Promise<void>;
  onVerifyCode(email: string, code: string): Promise<void>;
  onCreateHousehold(name: string, displayName: string): Promise<void>;
  onJoinHousehold(token: string, displayName: string): Promise<void>;
  onSaveCard(card: CardDraft): Promise<void>;
  onReport(card: Card, action: ReportAction): Promise<void>;
  onCorrect(card: Card, activity: Activity): Promise<void>;
  onResolve(card: Card, activity: Activity): Promise<void>;
  onSync(): Promise<void>;
  onInvite(): Promise<void>;
  onRevokeInvites(): Promise<void>;
  onRemoveMember(memberId: string): Promise<void>;
  onLeave(): Promise<void>;
  onExport(): Promise<void>;
  onDeleteHousehold(): Promise<void>;
  onDeleteAccount(): Promise<void>;
  onSignOut(): Promise<void>;
  onResetLocalSession(): Promise<void>;
  onClearMessage(): void;
}

export interface HouseSignalViewProps extends HouseSignalActions {
  configured: boolean;
  loading: boolean;
  busy: boolean;
  session: UiSession | null;
  sessionExpired?: boolean;
  credentialFailure?: boolean;
  local: LocalState;
  syncing: boolean;
  online: boolean;
  error: string | null;
  notice: string | null;
  invitation: Invitation | null;
}

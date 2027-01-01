import { TimestampLike } from './common';

export type ConversationType = 'direct' | 'group' | 'channel' | 'announcement';

export interface Conversation {
  id: string;
  type: ConversationType;
  name?: string;
  description?: string;
  avatarUrl?: string;
  ownerUid?: string;
  adminUids: string[];
  participantUids: string[];
  departmentId?: string;
  teamId?: string;
  visibility?: 'organization' | 'private' | 'restricted';
  historyPolicy: 'full' | 'from_join';
  isArchived: boolean;
  workOrderId?: string;
  workOrderNumber?: string;
  closedAt?: string;
  purgeAfterAt?: string;
  lastMessageText?: string;
  lastMessageAt?: TimestampLike | string;
  lastMessageBy?: string;
  pinnedMessageIds?: string[];
  typingUsers?: Record<string, { name: string; at: number }>;
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderUid: string;
  senderName: string;
  text: string;
  replyToMessageId?: string;
  replyToPreview?: string;
  threadId?: string;
  threadReplyCount?: number;
  attachments?: {
    fileId: string;
    fileName: string;
    contentType: string;
    size: number;
    storagePath: string;
  }[];
  mentions?: string[];
  messageTag?: 'important' | 'notice';
  isAutomated?: boolean;
  linkPath?: string;
  linkLabel?: string;
  gifUrl?: string;
  reactions?: Record<string, string[]>; // emoji -> uid[]
  isEdited?: boolean;
  isDeleted?: boolean;
  createdAt: TimestampLike | string;
  updatedAt?: TimestampLike | string;
}

export type RetentionDataCategory =
  | 'direct_messages'
  | 'group_messages'
  | 'channel_messages'
  | 'announcement_messages'
  | 'message_attachments'
  | 'thread_replies'
  | 'read_receipts'
  | 'reactions'
  | 'typing_indicators'
  | 'user_presence'
  | 'archived_conversations'
  | 'deleted_messages';

export type RetentionDurationUnit = 'hours' | 'days' | 'months' | 'years';
export type ExpirationAction = 'permanent_deletion' | 'archive' | 'anonymization';
export type PolicyScopeLevel = 'organization' | 'department' | 'channel';

export interface CommunicationRetentionPolicy {
  id: string;
  policyName: string;
  dataCategory: RetentionDataCategory;
  scopeLevel: PolicyScopeLevel;
  scopeTargetId?: string; // departmentId or channelId
  retentionDuration: number;
  durationUnit: RetentionDurationUnit;
  retentionBasis: 'createdAt' | 'lastActivityAt' | 'deletedAt' | 'archivedAt';
  expirationAction: ExpirationAction;
  enabled: boolean;
  effectiveDate: string;
  lastExecutionAt?: TimestampLike | string;
  nextScheduledExecution?: string;
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
  createdBy: string;
}

export interface CommunicationLegalHold {
  id: string;
  title: string;
  reason: string;
  category: 'Investigation' | 'Workplace Dispute' | 'Incident' | 'Audit' | 'Contractual' | 'Legal';
  targetConversationIds: string[];
  targetUserUids: string[];
  status: 'Active' | 'Released';
  createdBy: string;
  createdAt: TimestampLike | string;
  releasedBy?: string;
  releasedAt?: TimestampLike | string;
}

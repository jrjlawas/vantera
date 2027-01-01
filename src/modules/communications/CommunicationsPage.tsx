import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Avatar,
  Badge,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Paper,
  Popover,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import {
  Add,
  ArrowBack,
  Campaign,
  EmojiEmotions,
  ExitToApp,
  Forum,
  GifBox,
  Group,
  People,
  Person,
  PersonAdd,
  PersonRemove,
  Reply,
  Send,
} from '@mui/icons-material';
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { useNavigate } from 'react-router-dom';
import { purgeExpiredWorkOrderChannels } from '@/services/operations/workOrderChannelService';
import { recordAuditLog } from '@/services/operations/auditService';
import { UserProfile } from '@/types/auth';
import { ChatMessage, Conversation, ConversationType } from '@/types/communications';
import { useAuthStore } from '@/stores/authStore';
import { playChatPing } from '@/utils/sound';

const EMOJI_LIST = [
  '👍', '👏', '🎉', '🔥', '✅', '⚡', '🚀', '💯',
  '😊', '😄', '🙏', '🤝', '👀', '💡', '📌', '⚠️',
  '🚨', '🛠️', '📋', '📦', '🏆', '☕', '❤️', '😅',
];

const makeAnimatedStickerSvg = (bg: string, accent: string, emoji: string, label: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="120" viewBox="0 0 220 120">` +
      `<rect width="220" height="120" rx="14" fill="${bg}"/>` +
      `<rect x="6" y="6" width="208" height="108" rx="10" fill="none" stroke="${accent}" stroke-width="2" stroke-dasharray="8 4">` +
      `<animate attributeName="stroke-dashoffset" from="0" to="24" dur="1.2s" repeatCount="indefinite"/></rect>` +
      `<text x="110" y="58" text-anchor="middle" font-size="36">${emoji}` +
      `<animateTransform attributeName="transform" type="scale" values="1;1.14;1" dur="1.1s" repeatCount="indefinite" additive="sum"/></text>` +
      `<text x="110" y="94" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-weight="700" font-size="14" fill="#ffffff">${label}</text>` +
      `</svg>`,
  )}`;

const CURATED_GIFS: { id: string; title: string; url: string }[] = [
  { id: 'approved', title: 'Approved', url: makeAnimatedStickerSvg('#065F46', '#34D399', '✅', 'APPROVED!') },
  { id: 'thumbsup', title: 'Thumbs Up', url: makeAnimatedStickerSvg('#1E3A5F', '#60A5FA', '👍', 'SOUNDS GOOD!') },
  { id: 'onit', title: 'On It', url: makeAnimatedStickerSvg('#312E81', '#A5B4FC', '⚡', 'ON IT!') },
  { id: 'celebrate', title: 'Celebrate', url: makeAnimatedStickerSvg('#7C2D12', '#FDBA74', '🎉', 'GREAT JOB!') },
  { id: 'highfive', title: 'High Five', url: makeAnimatedStickerSvg('#0F1E36', '#C5A059', '🤝', 'TEAMWORK!') },
  { id: 'urgent', title: 'Urgent Alert', url: makeAnimatedStickerSvg('#7F1D1D', '#FCA5A5', '🚨', 'URGENT!') },
  { id: 'working', title: 'Working', url: makeAnimatedStickerSvg('#374151', '#93C5FD', '🛠️', 'IN PROGRESS') },
  { id: 'coffee', title: 'Coffee Break', url: makeAnimatedStickerSvg('#451A03', '#FCD34D', '☕', 'BREAK TIME') },
];

export const CommunicationsPage: React.FC = () => {
  const theme = useTheme();
  const navigate = useNavigate();
  const isCompactScreen = useMediaQuery(theme.breakpoints.down('md'));
  const { profile } = useAuthStore();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [presenceMap, setPresenceMap] = useState<Record<string, { state: string; lastSeenMs: number | null }>>({});
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draftText, setDraftText] = useState('');
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [threadParent, setThreadParent] = useState<ChatMessage | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [addParticipantUser, setAddParticipantUser] = useState<UserProfile | null>(null);
  const [emojiAnchor, setEmojiAnchor] = useState<HTMLElement | null>(null);
  const [gifAnchor, setGifAnchor] = useState<HTMLElement | null>(null);
  const [gifSearch, setGifSearch] = useState('');
  const [customGifUrl, setCustomGifUrl] = useState('');
  const [newConvName, setNewConvName] = useState('');
  const [newConvType, setNewConvType] = useState<ConversationType>('direct');
  const [selectedDmUser, setSelectedDmUser] = useState<UserProfile | null>(null);
  const [selectedGroupUsers, setSelectedGroupUsers] = useState<UserProfile[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastTypingWriteRef = useRef<number>(0);
  const typingTimeoutRef = useRef<number | null>(null);

  // Subscribe to active internal users for People list, Direct Messages & Presence
  useEffect(() => {
    if (!profile?.uid) return;
    const q = query(collection(db, 'users'), where('status', '==', 'Active'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ uid: d.id, ...d.data() }) as UserProfile)
          .filter((u) => u.uid !== profile.uid);
        setUsers(list);
      },
      () => {},
    );
    return () => unsub();
  }, [profile?.uid]);

  // Subscribe to real-time user presence
  useEffect(() => {
    if (!profile?.uid) return;
    const unsub = onSnapshot(
      query(collection(db, 'userPresence'), limit(200)),
      (snap) => {
        const next: Record<string, { state: string; lastSeenMs: number | null }> = {};
        snap.forEach((d) => {
          const data = d.data();
          const lastSeenMs = data.lastSeen?.toMillis
            ? data.lastSeen.toMillis()
            : typeof data.clientUpdatedAt === 'number'
              ? data.clientUpdatedAt
              : null;
          next[d.id] = { state: data.state ?? 'offline', lastSeenMs };
        });
        setPresenceMap(next);
      },
      () => {},
    );
    return () => unsub();
  }, [profile?.uid]);

  const isUserOnline = (uid: string): boolean => {
    const p = presenceMap[uid];
    if (!p || p.state !== 'online' || p.lastSeenMs === null) return false;
    return Math.abs(nowTick - p.lastSeenMs) < 300_000;
  };

  const formatPresenceLabel = (uid: string): string => {
    if (isUserOnline(uid)) return 'Online';
    const p = presenceMap[uid];
    if (!p || p.lastSeenMs === null) return 'Offline';
    const diffSec = Math.max(1, Math.floor((nowTick - p.lastSeenMs) / 1000));
    if (diffSec < 60) return `Offline • ${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `Offline • ${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `Offline • ${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    return `Offline • ${diffDays}d ago`;
  };

  // Subscribe to conversations where user is a participant, sorted by latest activity
  useEffect(() => {
    if (!profile?.uid) return;
    void purgeExpiredWorkOrderChannels();
    const q = query(
      collection(db, 'conversations'),
      where('participantUids', 'array-contains', profile.uid),
      limit(50),
    );
    const getMs = (ts: unknown): number => {
      if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
        return (ts as { toMillis: () => number }).toMillis();
      }
      if (typeof ts === 'string') return new Date(ts).getTime() || 0;
      return 0;
    };
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as Conversation)
        .sort((a, b) => {
          const bTime = getMs(b.lastMessageAt) || getMs(b.updatedAt) || getMs(b.createdAt);
          const aTime = getMs(a.lastMessageAt) || getMs(a.updatedAt) || getMs(a.createdAt);
          return bTime - aTime;
        });
      setConversations(list);
      setActiveConv((prev) => {
        const firstWithMessages = list.find((c) => Boolean(c.lastMessageAt || c.lastMessageText)) ?? null;
        if (!prev) return firstWithMessages;
        return list.find((c) => c.id === prev.id) ?? prev;
      });
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);

  // Paginated real-time listener on the latest 100 messages of the active conversation
  useEffect(() => {
    if (!activeConv) {
      setMessages([]);
      return;
    }
    let initialized = false;
    const q = query(
      collection(db, 'conversations', activeConv.id, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    const unsub = onSnapshot(q, (snap) => {
      if (initialized) {
        const incoming = snap.docChanges().some(
          (c) => c.type === 'added' && c.doc.data().senderUid !== profile?.uid,
        );
        if (incoming) {
          playChatPing();
        }
      }
      initialized = true;
      const latest = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ChatMessage).reverse();
      setMessages(latest);
    });
    return () => unsub();
  }, [activeConv, profile?.uid]);

  // Always scroll to the latest message and mark active conversation notifications as read
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    if (!activeConv?.id || !profile?.uid) return;
    getDocs(
      query(
        collection(db, 'inAppNotifications'),
        where('recipientUid', '==', profile.uid),
        limit(50),
      ),
    )
      .then((snap) => {
        const toMark = snap.docs.filter((d) => {
          const data = d.data();
          return data.relatedId === activeConv.id && data.isRead === false;
        });
        if (toMark.length === 0) return;
        const batch = writeBatch(db);
        toMark.forEach((d) => batch.update(d.ref, { isRead: true }));
        return batch.commit();
      })
      .catch(() => {});
  }, [activeConv?.id, messages.length, profile?.uid]);

  // Periodically refresh typing indicator expiration
  useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 2000);
    return () => window.clearInterval(t);
  }, []);

  const clearTypingIndicator = (convId?: string) => {
    const targetId = convId ?? activeConv?.id;
    if (!targetId || !profile?.uid) return;
    updateDoc(doc(db, 'conversations', targetId), {
      [`typingUsers.${profile.uid}`]: deleteField(),
    }).catch(() => {});
  };

  const handleDraftChange = (val: string) => {
    setDraftText(val);
    if (!activeConv || !profile) return;

    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
    }

    if (!val.trim()) {
      clearTypingIndicator(activeConv.id);
      return;
    }

    const now = Date.now();
    if (now - lastTypingWriteRef.current > 2000) {
      lastTypingWriteRef.current = now;
      updateDoc(doc(db, 'conversations', activeConv.id), {
        [`typingUsers.${profile.uid}`]: { name: profile.firstName, at: now },
      }).catch(() => {});
    }

    typingTimeoutRef.current = window.setTimeout(() => {
      clearTypingIndicator(activeConv.id);
    }, 4000);
  };

  const typingParticipants = activeConv?.typingUsers
    ? Object.entries(activeConv.typingUsers)
        .filter(([uid, info]) => uid !== profile?.uid && nowTick - info.at < 6000)
        .map(([, info]) => info.name)
    : [];

  const getConversationTitle = (conv: Conversation): string => {
    if (conv.type === 'direct' && profile) {
      const otherUid = conv.participantUids.find((id) => id !== profile.uid);
      const otherUser = users.find((u) => u.uid === otherUid);
      if (otherUser) return `${otherUser.firstName} ${otherUser.lastName}`;
    }
    return conv.name || 'Direct Message';
  };

  const handleExitConversation = async () => {
    if (!activeConv || !profile) return;
    const convId = activeConv.id;
    const convTitle = getConversationTitle(activeConv);
    await updateDoc(doc(db, 'conversations', convId), {
      participantUids: arrayRemove(profile.uid),
      adminUids: arrayRemove(profile.uid),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: profile.uid,
      actorName: `${profile.firstName} ${profile.lastName}`,
      action: 'EXIT_CONVERSATION',
      module: 'Communications',
      feature: 'Membership',
      targetRecordId: convId,
      targetDisplayName: convTitle,
      description: `Exited conversation "${convTitle}"`,
    });
    setExitOpen(false);
    setActiveConv(null);
  };

  const handleSendMessage = async (e?: React.FormEvent, gifOverrideUrl?: string) => {
    e?.preventDefault();
    if (!activeConv || !profile) return;
    const rawText = draftText.trim();
    if (!rawText && !gifOverrideUrl) return;

    let messageTag: 'important' | 'notice' | undefined;
    let cleanText = rawText;
    if (/^\/important(?:\s+|$)/i.test(rawText)) {
      messageTag = 'important';
      cleanText = rawText.replace(/^\/important\s*/i, '').trim() || 'Important Update';
    } else if (/^\/notice(?:\s+|$)/i.test(rawText)) {
      messageTag = 'notice';
      cleanText = rawText.replace(/^\/notice\s*/i, '').trim() || 'Official Notice';
    }

    // Resolve @everyone and @User mentions
    const mentions: string[] = [];
    if (/@everyone\b/i.test(cleanText)) {
      mentions.push('everyone');
    }
    for (const uid of activeConv.participantUids) {
      const u = users.find((usr) => usr.uid === uid);
      if (!u) continue;
      const fullName = `${u.firstName} ${u.lastName}`;
      if (
        cleanText.toLowerCase().includes(`@${fullName.toLowerCase()}`) ||
        cleanText.toLowerCase().includes(`@${u.username.toLowerCase()}`)
      ) {
        mentions.push(uid);
      }
    }

    setDraftText('');
    setReplyTarget(null);
    clearTypingIndicator(activeConv.id);

    await addDoc(collection(db, 'conversations', activeConv.id, 'messages'), {
      conversationId: activeConv.id,
      senderUid: profile.uid,
      senderName: `${profile.firstName} ${profile.lastName}`,
      text: cleanText,
      ...(messageTag ? { messageTag } : {}),
      ...(gifOverrideUrl ? { gifUrl: gifOverrideUrl } : {}),
      ...(mentions.length > 0 ? { mentions } : {}),
      replyToMessageId: replyTarget?.id ?? null,
      replyToPreview: replyTarget?.text?.slice(0, 80) ?? null,
      createdAt: serverTimestamp(),
    });

    const previewText = gifOverrideUrl
      ? cleanText
        ? `${cleanText} [GIF]`
        : '[GIF]'
      : messageTag
        ? `[${messageTag.toUpperCase()}] ${cleanText}`
        : cleanText;

    await updateDoc(doc(db, 'conversations', activeConv.id), {
      lastMessageText: previewText.slice(0, 100),
      lastMessageAt: serverTimestamp(),
      lastMessageBy: profile.uid,
      updatedAt: serverTimestamp(),
    });

    // Notify other participants in-app
    const recipients = activeConv.participantUids.filter((id) => id !== profile.uid);
    const mentionEveryone = mentions.includes('everyone');
    for (const recipientUid of recipients) {
      const isMentioned = mentionEveryone || mentions.includes(recipientUid);
      const titlePrefix = messageTag
        ? `[${messageTag.toUpperCase()}] `
        : isMentioned
          ? 'Mention: '
          : 'New message from ';
      await addDoc(collection(db, 'inAppNotifications'), {
        recipientUid,
        type: 'communication',
        title: `${titlePrefix}${profile.firstName} ${profile.lastName}`,
        body: previewText.slice(0, 100),
        targetPath: '/communications',
        relatedId: activeConv.id,
        isRead: false,
        createdAt: serverTimestamp(),
      });
    }
  };

  const isOrganizer = Boolean(
    profile &&
      activeConv &&
      activeConv.type !== 'direct' &&
      (activeConv.ownerUid === profile.uid || activeConv.adminUids?.includes(profile.uid)),
  );

  const handleAddParticipant = async () => {
    if (!activeConv || !profile || !addParticipantUser || !isOrganizer) return;
    if (activeConv.participantUids.includes(addParticipantUser.uid)) {
      setAddParticipantUser(null);
      return;
    }
    const target = addParticipantUser;
    await updateDoc(doc(db, 'conversations', activeConv.id), {
      participantUids: arrayUnion(target.uid),
      updatedAt: serverTimestamp(),
    });
    setActiveConv({
      ...activeConv,
      participantUids: [...activeConv.participantUids, target.uid],
    });
    await recordAuditLog({
      actorUid: profile.uid,
      actorName: `${profile.firstName} ${profile.lastName}`,
      action: 'ADD_PARTICIPANT',
      module: 'Communications',
      feature: 'Membership',
      targetRecordId: activeConv.id,
      targetDisplayName: getConversationTitle(activeConv),
      description: `Added ${target.firstName} ${target.lastName} to conversation`,
    });
    setAddParticipantUser(null);
  };

  const handleRemoveParticipant = async (targetUid: string) => {
    if (!activeConv || !profile || !isOrganizer) return;
    if (targetUid === activeConv.ownerUid) return;
    const targetUser = users.find((u) => u.uid === targetUid);
    await updateDoc(doc(db, 'conversations', activeConv.id), {
      participantUids: arrayRemove(targetUid),
      adminUids: arrayRemove(targetUid),
      updatedAt: serverTimestamp(),
    });
    setActiveConv({
      ...activeConv,
      participantUids: activeConv.participantUids.filter((id) => id !== targetUid),
      adminUids: (activeConv.adminUids ?? []).filter((id) => id !== targetUid),
    });
    await recordAuditLog({
      actorUid: profile.uid,
      actorName: `${profile.firstName} ${profile.lastName}`,
      action: 'REMOVE_PARTICIPANT',
      module: 'Communications',
      feature: 'Membership',
      targetRecordId: activeConv.id,
      targetDisplayName: getConversationTitle(activeConv),
      description: `Removed ${targetUser ? `${targetUser.firstName} ${targetUser.lastName}` : targetUid} from conversation`,
    });
  };

  const mentionMatch = draftText.match(/(?:^|\s)@([a-zA-Z0-9_ ]{0,25})$/);
  const mentionQuery = mentionMatch ? mentionMatch[1].trim().toLowerCase() : null;
  const showSlashCommands = draftText.startsWith('/') && !draftText.includes(' ');

  const mentionSuggestions =
    mentionQuery !== null && activeConv
      ? [
          ...('everyone'.includes(mentionQuery)
            ? [{ uid: 'everyone', label: '@everyone', sub: 'Notify all participants' }]
            : []),
          ...activeConv.participantUids
            .map((uid) => users.find((u) => u.uid === uid))
            .filter((u): u is UserProfile => Boolean(u && u.uid !== profile?.uid))
            .filter((u) => {
              const name = `${u.firstName} ${u.lastName}`.toLowerCase();
              return !mentionQuery || name.includes(mentionQuery) || u.username.toLowerCase().includes(mentionQuery);
            })
            .slice(0, 6)
            .map((u) => ({
              uid: u.uid,
              label: `@${u.firstName} ${u.lastName}`,
              sub: `@${u.username}`,
            })),
        ]
      : [];

  const insertMention = (mentionText: string) => {
    const replaced = draftText.replace(/@([a-zA-Z0-9_ ]{0,25})$/, `${mentionText} `);
    handleDraftChange(replaced);
  };

  const renderMessageText = (text: string) => {
    if (!text) return null;
    const parts = text.split(/(\/work-orders\/[A-Za-z0-9_-]+|https?:\/\/\S+|@everyone|@[A-Za-z0-9_]+(?:\s+[A-Za-z0-9_]+)?)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('/work-orders/')) {
        return (
          <Box
            key={idx}
            component="span"
            onClick={() => navigate(part)}
            sx={{
              fontWeight: 700,
              color: 'primary.main',
              textDecoration: 'underline',
              cursor: 'pointer',
            }}
          >
            {part}
          </Box>
        );
      }
      if (/^https?:\/\//i.test(part)) {
        return (
          <a key={idx} href={part} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>
            {part}
          </a>
        );
      }
      if (part.startsWith('@')) {
        return (
          <Box
            key={idx}
            component="span"
            sx={{
              fontWeight: 700,
              color: part.toLowerCase() === '@everyone' ? 'error.main' : 'primary.main',
              bgcolor: 'action.selected',
              px: 0.5,
              borderRadius: 0.75,
            }}
          >
            {part}
          </Box>
        );
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  const startDirectChatWithUser = async (targetUser: UserProfile) => {
    if (!profile) return;
    const existing = conversations.find(
      (c) =>
        c.type === 'direct' &&
        c.participantUids.length === 2 &&
        c.participantUids.includes(targetUser.uid),
    );
    if (existing) {
      setActiveConv(existing);
      return;
    }

    const dmName = `${targetUser.firstName} ${targetUser.lastName}`;
    const participants = [profile.uid, targetUser.uid];
    const ref = await addDoc(collection(db, 'conversations'), {
      type: 'direct',
      name: dmName,
      ownerUid: profile.uid,
      adminUids: [profile.uid],
      participantUids: participants,
      visibility: 'private',
      historyPolicy: 'full',
      isArchived: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setActiveConv({
      id: ref.id,
      type: 'direct',
      name: dmName,
      ownerUid: profile.uid,
      adminUids: [profile.uid],
      participantUids: participants,
      historyPolicy: 'full',
      isArchived: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleCreateConversation = async () => {
    if (!profile) return;

    if (newConvType === 'direct') {
      if (!selectedDmUser) return;
      await startDirectChatWithUser(selectedDmUser);
      setCreateOpen(false);
      setSelectedDmUser(null);
      return;
    }

    if (!newConvName.trim()) return;
    const participantUids = Array.from(
      new Set([profile.uid, ...selectedGroupUsers.map((u) => u.uid)]),
    );
    const ref = await addDoc(collection(db, 'conversations'), {
      type: newConvType,
      name: newConvName.trim(),
      ownerUid: profile.uid,
      adminUids: [profile.uid],
      participantUids,
      visibility: newConvType === 'announcement' ? 'organization' : 'private',
      historyPolicy: 'from_join',
      isArchived: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setCreateOpen(false);
    setNewConvName('');
    setSelectedGroupUsers([]);
    setActiveConv({
      id: ref.id,
      type: newConvType,
      name: newConvName.trim(),
      ownerUid: profile.uid,
      adminUids: [profile.uid],
      participantUids,
      historyPolicy: 'from_join',
      isArchived: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  };

  const iconForType = (t: ConversationType) =>
    t === 'direct' ? (
      <Person fontSize="small" />
    ) : t === 'group' ? (
      <Group fontSize="small" />
    ) : t === 'announcement' ? (
      <Campaign fontSize="small" />
    ) : (
      <Forum fontSize="small" />
    );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            VANTERA Communications
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Direct Messages, Group Conversations, Channels, Announcements, Replies, and Threads.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            variant="outlined"
            startIcon={<Person />}
            onClick={() => {
              setNewConvType('direct');
              setCreateOpen(true);
            }}
          >
            Message User
          </Button>
          <Button
            variant="contained"
            startIcon={<Add />}
            onClick={() => {
              setNewConvType('channel');
              setCreateOpen(true);
            }}
          >
            New Channel / Group
          </Button>
        </Box>
      </Box>

      <Card sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '300px 1fr' }, minHeight: { xs: 'calc(100vh - 220px)', md: 540 } }}>
        <Box
          sx={{
            borderRight: { xs: 'none', md: '1px solid' },
            borderColor: 'divider',
            overflowY: 'auto',
            display: isCompactScreen && activeConv ? 'none' : 'flex',
            flexDirection: 'column',
            maxHeight: { xs: 'calc(100vh - 220px)', md: 540 },
          }}
        >
          <Typography variant="caption" sx={{ px: 2, pt: 1.5, pb: 0.5, fontWeight: 700, color: 'text.secondary', letterSpacing: '0.06em' }}>
            CONVERSATIONS
          </Typography>
          <List dense>
            {conversations
              .filter((c) => Boolean(c.lastMessageAt || c.lastMessageText))
              .map((c) => {
              const otherUid = c.type === 'direct' && profile ? c.participantUids.find((id) => id !== profile.uid) : undefined;
              const otherUser = otherUid ? users.find((u) => u.uid === otherUid) : undefined;
              const online = otherUid ? isUserOnline(otherUid) : false;
              return (
                <ListItemButton
                  key={c.id}
                  selected={activeConv?.id === c.id}
                  onClick={() => setActiveConv(c)}
                >
                  <Box sx={{ mr: 1.5, color: 'primary.main', display: 'flex' }}>
                    {otherUid ? (
                      <Badge
                        overlap="circular"
                        variant="dot"
                        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                        sx={{
                          '& .MuiBadge-badge': {
                            bgcolor: online ? '#22C55E' : '#94A3B8',
                            width: 11,
                            height: 11,
                            borderRadius: '50%',
                            border: '1.5px solid #fff',
                          },
                        }}
                      >
                        <Avatar
                          src={otherUser?.profilePicture || undefined}
                          sx={{ width: 38, height: 38, fontSize: '0.82rem' }}
                        >
                          {otherUser ? `${otherUser.firstName[0]}${otherUser.lastName[0]}` : <Person fontSize="small" />}
                        </Avatar>
                      </Badge>
                    ) : (
                      iconForType(c.type)
                    )}
                  </Box>
                  <ListItemText
                    primary={getConversationTitle(c)}
                    secondary={c.lastMessageText || (otherUid ? formatPresenceLabel(otherUid) : c.type)}
                    primaryTypographyProps={{ fontWeight: 600, noWrap: true }}
                    secondaryTypographyProps={{ noWrap: true }}
                  />
                </ListItemButton>
              );
            })}
            {conversations.filter((c) => Boolean(c.lastMessageAt || c.lastMessageText)).length === 0 && (
              <Box sx={{ px: 2, py: 1.5 }}>
                <Typography variant="caption" color="text.secondary">
                  No active conversations yet.
                </Typography>
              </Box>
            )}
          </List>

          <Divider sx={{ my: 1 }} />
          <Typography variant="caption" sx={{ px: 2, pb: 0.5, fontWeight: 700, color: 'text.secondary', letterSpacing: '0.06em' }}>
            PEOPLE ({users.filter((u) => isUserOnline(u.uid)).length} ONLINE)
          </Typography>
          <List dense>
            {users
              .slice()
              .sort((a, b) => Number(isUserOnline(b.uid)) - Number(isUserOnline(a.uid)))
              .map((u) => {
                const online = isUserOnline(u.uid);
                return (
                  <ListItemButton key={u.uid} onClick={() => startDirectChatWithUser(u)}>
                    <Badge
                      overlap="circular"
                      variant="dot"
                      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                      sx={{
                        mr: 1.5,
                        '& .MuiBadge-badge': {
                          bgcolor: online ? '#22C55E' : '#94A3B8',
                          width: 11,
                          height: 11,
                          borderRadius: '50%',
                          border: '1.5px solid #fff',
                        },
                      }}
                    >
                      <Avatar src={u.profilePicture || undefined} sx={{ width: 38, height: 38, fontSize: '0.82rem' }}>
                        {u.firstName[0]}
                        {u.lastName[0]}
                      </Avatar>
                    </Badge>
                    <ListItemText
                      primary={`${u.firstName} ${u.lastName}`}
                      secondary={formatPresenceLabel(u.uid)}
                      primaryTypographyProps={{ fontSize: '0.82rem', fontWeight: 600, noWrap: true }}
                      secondaryTypographyProps={{
                        fontSize: '0.72rem',
                        color: online ? 'success.main' : 'text.secondary',
                      }}
                    />
                  </ListItemButton>
                );
              })}
          </List>
        </Box>

        <Box
          sx={{
            display: isCompactScreen && !activeConv ? 'none' : 'flex',
            flexDirection: 'column',
            height: { xs: 'calc(100vh - 220px)', md: 540 },
            minHeight: 420,
          }}
        >
          {activeConv ? (
            <>
              <Box
                sx={{
                  p: 2,
                  borderBottom: '1px solid',
                  borderColor: 'divider',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, minWidth: 0 }}>
                  {isCompactScreen && (
                    <IconButton size="small" onClick={() => setActiveConv(null)} aria-label="Back to conversations">
                      <ArrowBack fontSize="small" />
                    </IconButton>
                  )}
                  {activeConv.type === 'direct' && profile && (() => {
                    const otherUid = activeConv.participantUids.find((id) => id !== profile.uid);
                    const otherUser = otherUid ? users.find((u) => u.uid === otherUid) : undefined;
                    return (
                      <Avatar
                        src={otherUser?.profilePicture || undefined}
                        sx={{ width: 42, height: 42, fontSize: '0.9rem' }}
                      >
                        {otherUser ? `${otherUser.firstName[0]}${otherUser.lastName[0]}` : <Person />}
                      </Avatar>
                    );
                  })()}
                  <Box>
                    <Typography variant="subtitle1" fontWeight={700}>
                      {getConversationTitle(activeConv)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {activeConv.type === 'direct' && profile
                        ? (() => {
                            const otherUid = activeConv.participantUids.find((id) => id !== profile.uid) ?? '';
                            return isUserOnline(otherUid)
                              ? '● Online'
                              : `○ ${formatPresenceLabel(otherUid)}`;
                          })()
                        : `Type: ${activeConv.type} • ${activeConv.participantUids.length} participant(s)`}
                    </Typography>
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                  <Chip size="small" label={activeConv.visibility ?? 'private'} variant="outlined" />
                  {activeConv.type !== 'direct' && (
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<People />}
                      onClick={() => setParticipantsOpen(true)}
                    >
                      Participants ({activeConv.participantUids.length})
                    </Button>
                  )}
                  <Button
                    size="small"
                    color="error"
                    variant="outlined"
                    startIcon={<ExitToApp />}
                    onClick={() => setExitOpen(true)}
                  >
                    Exit
                  </Button>
                </Box>
              </Box>

              <Box sx={{ flex: 1, overflowY: 'auto', p: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                {messages.map((m) => (
                  <Box
                    key={m.id}
                    sx={{
                      p: 1.5,
                      borderRadius: 2,
                      bgcolor: m.senderUid === profile?.uid ? 'action.selected' : 'action.hover',
                      maxWidth: { xs: '92%', sm: '80%' },
                      alignSelf: m.senderUid === profile?.uid ? 'flex-end' : 'flex-start',
                      ...(m.messageTag === 'important'
                        ? { border: '1.5px solid', borderColor: 'error.main' }
                        : m.messageTag === 'notice'
                          ? { border: '1.5px solid', borderColor: 'warning.main' }
                          : {}),
                    }}
                  >
                    {(m.messageTag || m.isAutomated) && (
                      <Box sx={{ mb: 0.5, display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                        {m.messageTag && (
                          <Chip
                            size="small"
                            label={m.messageTag === 'important' ? 'IMPORTANT' : 'NOTICE'}
                            color={m.messageTag === 'important' ? 'error' : 'warning'}
                            sx={{ height: 20, fontSize: '0.68rem', fontWeight: 700 }}
                          />
                        )}
                        {(m.isAutomated || (Boolean(activeConv.workOrderId) && m.messageTag === 'notice')) && (
                          <Chip
                            size="small"
                            label="AUTOMATED MESSAGE"
                            color="info"
                            variant="outlined"
                            sx={{ height: 20, fontSize: '0.68rem', fontWeight: 700 }}
                          />
                        )}
                      </Box>
                    )}
                    {m.replyToPreview && (
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ display: 'block', borderLeft: '2px solid', pl: 1, mb: 0.5 }}
                      >
                        Replying to: {m.replyToPreview}
                      </Typography>
                    )}
                    <Typography variant="caption" fontWeight={700} color="primary" display="block">
                      {m.senderName}
                    </Typography>
                    {m.text && (
                      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                        {renderMessageText(m.text)}
                      </Typography>
                    )}
                    {m.linkPath && (
                      <Button
                        size="small"
                        variant="outlined"
                        sx={{ mt: 0.75, textTransform: 'none' }}
                        onClick={() => navigate(m.linkPath!)}
                      >
                        {m.linkLabel || 'Open Work Order'}
                      </Button>
                    )}
                    {m.gifUrl && (
                      <Box
                        component="img"
                        src={m.gifUrl}
                        alt="GIF attachment"
                        sx={{ mt: 0.75, maxWidth: 220, width: '100%', borderRadius: 1.5, display: 'block' }}
                      />
                    )}
                    <Box sx={{ display: 'flex', gap: 0.5, mt: 0.5 }}>
                      <IconButton size="small" onClick={() => setReplyTarget(m)} title="Reply">
                        <Reply fontSize="inherit" />
                      </IconButton>
                      <Button size="small" sx={{ fontSize: '0.7rem', minWidth: 0 }} onClick={() => setThreadParent(m)}>
                        Thread
                      </Button>
                    </Box>
                  </Box>
                ))}
                <div ref={messagesEndRef} />
              </Box>

              {typingParticipants.length > 0 && (
                <Box
                  sx={{
                    px: 2,
                    py: 0.75,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                    color: 'text.secondary',
                    bgcolor: 'action.hover',
                  }}
                >
                  <Box
                    sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 0.4,
                      '& span': {
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        bgcolor: 'primary.main',
                        animation: 'vanteraTypingBounce 1.2s infinite ease-in-out',
                      },
                      '& span:nth-of-type(2)': { animationDelay: '0.2s' },
                      '& span:nth-of-type(3)': { animationDelay: '0.4s' },
                      '@keyframes vanteraTypingBounce': {
                        '0%, 80%, 100%': { transform: 'scale(0.6)', opacity: 0.4 },
                        '40%': { transform: 'scale(1)', opacity: 1 },
                      },
                    }}
                  >
                    <span />
                    <span />
                    <span />
                  </Box>
                  <Typography variant="caption" fontWeight={600}>
                    {typingParticipants.join(', ')} {typingParticipants.length === 1 ? 'is' : 'are'} typing...
                  </Typography>
                </Box>
              )}

              {replyTarget && (
                <Box
                  sx={{
                    px: 2,
                    py: 0.5,
                    bgcolor: 'action.hover',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <Typography variant="caption">
                    Replying to {replyTarget.senderName}: {replyTarget.text.slice(0, 50)}
                  </Typography>
                  <Button size="small" onClick={() => setReplyTarget(null)}>
                    Cancel
                  </Button>
                </Box>
              )}

              {/* Slash Command Suggestions (/important, /notice) */}
              {showSlashCommands && (
                <Paper elevation={3} sx={{ mx: 1.5, mb: 0.5, border: '1px solid', borderColor: 'divider' }}>
                  <List dense disablePadding>
                    <ListItemButton
                      onClick={() => handleDraftChange('/important ')}
                      sx={{ py: 0.75 }}
                    >
                      <ListItemText
                        primary="/important <message>"
                        secondary="Highlight message as IMPORTANT alert"
                        primaryTypographyProps={{ fontWeight: 700, fontSize: '0.82rem', color: 'error.main' }}
                        secondaryTypographyProps={{ fontSize: '0.72rem' }}
                      />
                    </ListItemButton>
                    <ListItemButton
                      onClick={() => handleDraftChange('/notice ')}
                      sx={{ py: 0.75 }}
                    >
                      <ListItemText
                        primary="/notice <message>"
                        secondary="Tag message as an official NOTICE"
                        primaryTypographyProps={{ fontWeight: 700, fontSize: '0.82rem', color: 'warning.main' }}
                        secondaryTypographyProps={{ fontSize: '0.72rem' }}
                      />
                    </ListItemButton>
                  </List>
                </Paper>
              )}

              {/* @Mention Suggestions (@everyone or @user) */}
              {mentionSuggestions.length > 0 && (
                <Paper elevation={3} sx={{ mx: 1.5, mb: 0.5, maxHeight: 180, overflowY: 'auto', border: '1px solid', borderColor: 'divider' }}>
                  <List dense disablePadding>
                    {mentionSuggestions.map((s) => (
                      <ListItemButton key={s.uid} onClick={() => insertMention(s.label)} sx={{ py: 0.5 }}>
                        <ListItemText
                          primary={s.label}
                          secondary={s.sub}
                          primaryTypographyProps={{
                            fontWeight: 700,
                            fontSize: '0.82rem',
                            color: s.uid === 'everyone' ? 'error.main' : 'primary.main',
                          }}
                          secondaryTypographyProps={{ fontSize: '0.72rem' }}
                        />
                      </ListItemButton>
                    ))}
                  </List>
                </Paper>
              )}

              {activeConv.isArchived ? (
                <Box sx={{ p: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
                  <Alert severity="info">
                    This Work Order channel is closed and all messages will be automatically deleted after 24 hours.
                  </Alert>
                </Box>
              ) : (
                <Box
                  component="form"
                  onSubmit={(e) => handleSendMessage(e)}
                  sx={{ p: 1.5, borderTop: '1px solid', borderColor: 'divider', display: 'flex', gap: 0.75, alignItems: 'center' }}
                >
                  <Tooltip title="Insert Emoji">
                    <IconButton size="small" onClick={(e) => setEmojiAnchor(e.currentTarget)}>
                      <EmojiEmotions fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title="Send GIF">
                    <IconButton size="small" onClick={(e) => setGifAnchor(e.currentTarget)}>
                      <GifBox fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <TextField
                    size="small"
                    fullWidth
                    placeholder="Message... (use @ to mention, /important or /notice)"
                    value={draftText}
                    onChange={(e) => handleDraftChange(e.target.value)}
                    onBlur={() => clearTypingIndicator()}
                  />
                  <Button type="submit" variant="contained" endIcon={<Send />} sx={{ flexShrink: 0 }}>
                    Send
                  </Button>
                </Box>
              )}
            </>
          ) : (
            <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Typography color="text.secondary">Select a conversation or message a user</Typography>
            </Box>
          )}
        </Box>
      </Card>

      <Drawer anchor="right" open={Boolean(threadParent)} onClose={() => setThreadParent(null)}>
        {threadParent && (
          <Box sx={{ width: 380, p: 3 }}>
            <Typography variant="h6" fontWeight={700}>
              Message Thread
            </Typography>
            <Divider sx={{ my: 1.5 }} />
            <Box sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: 2 }}>
              <Typography variant="caption" fontWeight={700}>
                {threadParent.senderName}
              </Typography>
              <Typography variant="body2">{threadParent.text}</Typography>
            </Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
              Thread replies inherit parent conversation authorization.
            </Typography>
          </Box>
        )}
      </Drawer>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>
          {newConvType === 'direct' ? 'Direct Message User' : 'New Internal Conversation'}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField
            select
            label="Conversation Type"
            value={newConvType}
            onChange={(e) => setNewConvType(e.target.value as ConversationType)}
          >
            <MenuItem value="direct">Direct Message (1-on-1)</MenuItem>
            <MenuItem value="group">Group Conversation</MenuItem>
            <MenuItem value="channel">Department / Team Channel</MenuItem>
            <MenuItem value="announcement">Announcement Channel</MenuItem>
          </TextField>

          {newConvType === 'direct' ? (
            <Autocomplete
              options={users}
              value={selectedDmUser}
              onChange={(_, val) => setSelectedDmUser(val)}
              getOptionLabel={(u) => `${u.firstName} ${u.lastName} (@${u.username})`}
              renderOption={(props, u) => (
                <Box component="li" {...props} sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                  <Avatar src={u.profilePicture || undefined} sx={{ width: 36, height: 36, fontSize: '0.82rem' }}>
                    {u.firstName[0]}
                    {u.lastName[0]}
                  </Avatar>
                  <Box>
                    <Typography variant="body2" fontWeight={600}>
                      {u.firstName} {u.lastName}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      @{u.username} • {u.email}
                    </Typography>
                  </Box>
                </Box>
              )}
              renderInput={(params) => <TextField {...params} label="Select User to Message" required />}
            />
          ) : (
            <>
              <TextField
                label="Channel / Group Name"
                value={newConvName}
                onChange={(e) => setNewConvName(e.target.value)}
                required
              />
              <Autocomplete
                multiple
                options={users}
                value={selectedGroupUsers}
                onChange={(_, val) => setSelectedGroupUsers(val)}
                getOptionLabel={(u) => `${u.firstName} ${u.lastName} (@${u.username})`}
                renderInput={(params) => <TextField {...params} label="Add Participants (Optional)" />}
              />
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={handleCreateConversation}
            disabled={newConvType === 'direct' ? !selectedDmUser : !newConvName.trim()}
          >
            {newConvType === 'direct' ? 'Start Chat' : 'Create'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={exitOpen} onClose={() => setExitOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Exit Conversation</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Are you sure you want to exit <strong>{activeConv ? getConversationTitle(activeConv) : ''}</strong>? You will no longer receive messages from this conversation.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setExitOpen(false)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={handleExitConversation}>
            Exit Conversation
          </Button>
        </DialogActions>
      </Dialog>

      {/* Participants Management Dialog */}
      <Dialog open={participantsOpen} onClose={() => setParticipantsOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>
          Participants — {activeConv ? getConversationTitle(activeConv) : ''}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          {isOrganizer && activeConv && (
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
              <Autocomplete
                fullWidth
                size="small"
                options={users.filter((u) => !activeConv.participantUids.includes(u.uid))}
                value={addParticipantUser}
                onChange={(_, val) => setAddParticipantUser(val)}
                getOptionLabel={(u) => `${u.firstName} ${u.lastName} (@${u.username})`}
                renderInput={(params) => <TextField {...params} label="Add Participant" />}
              />
              <Button
                variant="contained"
                startIcon={<PersonAdd />}
                disabled={!addParticipantUser}
                onClick={handleAddParticipant}
                sx={{ flexShrink: 0 }}
              >
                Add
              </Button>
            </Box>
          )}
          <List dense disablePadding>
            {(activeConv?.participantUids ?? []).map((uid) => {
              const u = users.find((usr) => usr.uid === uid);
              const isOwner = activeConv?.ownerUid === uid;
              const isAdmin = activeConv?.adminUids?.includes(uid);
              return (
                <ListItemButton key={uid} disableRipple sx={{ borderRadius: 1 }}>
                  <Avatar src={u?.profilePicture || undefined} sx={{ width: 34, height: 34, mr: 1.5, fontSize: '0.8rem' }}>
                    {u ? `${u.firstName[0]}${u.lastName[0]}` : <Person />}
                  </Avatar>
                  <ListItemText
                    primary={u ? `${u.firstName} ${u.lastName}` : uid}
                    secondary={u ? `@${u.username} • ${formatPresenceLabel(uid)}` : formatPresenceLabel(uid)}
                  />
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Chip
                      size="small"
                      label={isOwner ? 'Organizer' : isAdmin ? 'Admin' : 'Member'}
                      color={isOwner ? 'primary' : 'default'}
                      variant="outlined"
                    />
                    {isOrganizer && !isOwner && (
                      <Tooltip title="Remove participant">
                        <IconButton size="small" color="error" onClick={() => handleRemoveParticipant(uid)}>
                          <PersonRemove fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                  </Box>
                </ListItemButton>
              );
            })}
          </List>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setParticipantsOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* Emoji Picker Popover */}
      <Popover
        open={Boolean(emojiAnchor)}
        anchorEl={emojiAnchor}
        onClose={() => setEmojiAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <Box sx={{ p: 1.5, width: 264, display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 0.5 }}>
          {EMOJI_LIST.map((em) => (
            <IconButton
              key={em}
              size="small"
              onClick={() => {
                handleDraftChange(`${draftText}${em}`);
                setEmojiAnchor(null);
              }}
              sx={{ fontSize: '1.25rem' }}
            >
              {em}
            </IconButton>
          ))}
        </Box>
      </Popover>

      {/* GIF Picker Popover */}
      <Popover
        open={Boolean(gifAnchor)}
        anchorEl={gifAnchor}
        onClose={() => setGifAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <Box sx={{ p: 1.5, width: { xs: 280, sm: 320 }, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <TextField
            size="small"
            placeholder="Search GIFs..."
            value={gifSearch}
            onChange={(e) => setGifSearch(e.target.value)}
          />
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 1, maxHeight: 240, overflowY: 'auto' }}>
            {CURATED_GIFS.filter((g) => !gifSearch.trim() || g.title.toLowerCase().includes(gifSearch.toLowerCase())).map((g) => (
              <Box
                key={g.id}
                component="img"
                src={g.url}
                alt={g.title}
                onClick={() => {
                  setGifAnchor(null);
                  void handleSendMessage(undefined, g.url);
                }}
                sx={{
                  width: '100%',
                  borderRadius: 1.5,
                  cursor: 'pointer',
                  border: '1px solid',
                  borderColor: 'divider',
                  '&:hover': { borderColor: 'primary.main' },
                }}
              />
            ))}
          </Box>
          <Divider />
          <Box sx={{ display: 'flex', gap: 0.75 }}>
            <TextField
              size="small"
              fullWidth
              placeholder="Or paste GIF URL (https://...)"
              value={customGifUrl}
              onChange={(e) => setCustomGifUrl(e.target.value)}
            />
            <Button
              size="small"
              variant="contained"
              disabled={!customGifUrl.trim().startsWith('http')}
              onClick={() => {
                const url = customGifUrl.trim();
                setCustomGifUrl('');
                setGifAnchor(null);
                void handleSendMessage(undefined, url);
              }}
            >
              Send
            </Button>
          </Box>
        </Box>
      </Popover>
    </Box>
  );
};

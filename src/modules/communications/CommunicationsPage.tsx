import React, { useEffect, useRef, useState } from 'react';
import {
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
  TextField,
  Typography,
} from '@mui/material';
import { Add, Campaign, ExitToApp, Forum, Group, Person, Reply, Send } from '@mui/icons-material';
import {
  addDoc,
  arrayRemove,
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
import { recordAuditLog } from '@/services/operations/auditService';
import { UserProfile } from '@/types/auth';
import { ChatMessage, Conversation, ConversationType } from '@/types/communications';
import { useAuthStore } from '@/stores/authStore';

export const CommunicationsPage: React.FC = () => {
  const { profile } = useAuthStore();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [presenceMap, setPresenceMap] = useState<Record<string, { state: string; lastSeenMs: number }>>({});
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draftText, setDraftText] = useState('');
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [threadParent, setThreadParent] = useState<ChatMessage | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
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
        const next: Record<string, { state: string; lastSeenMs: number }> = {};
        snap.forEach((d) => {
          const data = d.data();
          const lastSeenMs = data.lastSeen?.toMillis
            ? data.lastSeen.toMillis()
            : typeof data.clientUpdatedAt === 'number'
              ? data.clientUpdatedAt
              : Date.now();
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
    if (!p || p.state !== 'online') return false;
    return Math.abs(Date.now() - p.lastSeenMs) < 300_000;
  };

  // Subscribe to conversations where user is a participant, sorted by latest activity
  useEffect(() => {
    if (!profile?.uid) return;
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
        if (!prev) return list[0] ?? null;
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
    const q = query(
      collection(db, 'conversations', activeConv.id, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    const unsub = onSnapshot(q, (snap) => {
      const latest = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ChatMessage).reverse();
      setMessages(latest);
    });
    return () => unsub();
  }, [activeConv]);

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

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !profile || !draftText.trim()) return;

    const text = draftText.trim();
    setDraftText('');
    setReplyTarget(null);
    clearTypingIndicator(activeConv.id);

    await addDoc(collection(db, 'conversations', activeConv.id, 'messages'), {
      conversationId: activeConv.id,
      senderUid: profile.uid,
      senderName: `${profile.firstName} ${profile.lastName}`,
      text,
      replyToMessageId: replyTarget?.id ?? null,
      replyToPreview: replyTarget?.text?.slice(0, 80) ?? null,
      createdAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'conversations', activeConv.id), {
      lastMessageText: text.slice(0, 100),
      lastMessageAt: serverTimestamp(),
      lastMessageBy: profile.uid,
      updatedAt: serverTimestamp(),
    });

    // Notify other participants in-app
    const recipients = activeConv.participantUids.filter((id) => id !== profile.uid);
    for (const recipientUid of recipients) {
      await addDoc(collection(db, 'inAppNotifications'), {
        recipientUid,
        type: 'communication',
        title: `New message from ${profile.firstName} ${profile.lastName}`,
        body: text.slice(0, 100),
        targetPath: '/communications',
        relatedId: activeConv.id,
        isRead: false,
        createdAt: serverTimestamp(),
      });
    }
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

      <Card sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '300px 1fr' }, minHeight: 540 }}>
        <Box sx={{ borderRight: '1px solid', borderColor: 'divider', overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
          <Typography variant="caption" sx={{ px: 2, pt: 1.5, pb: 0.5, fontWeight: 700, color: 'text.secondary', letterSpacing: '0.06em' }}>
            CONVERSATIONS
          </Typography>
          <List dense>
            {conversations.map((c) => {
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
                    secondary={c.lastMessageText || (otherUid ? (online ? 'Online' : 'Offline') : c.type)}
                    primaryTypographyProps={{ fontWeight: 600, noWrap: true }}
                    secondaryTypographyProps={{ noWrap: true }}
                  />
                </ListItemButton>
              );
            })}
            {conversations.length === 0 && (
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
                      secondary={online ? 'Online' : 'Offline'}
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

        <Box sx={{ display: 'flex', flexDirection: 'column', height: 540 }}>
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
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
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
                        ? isUserOnline(activeConv.participantUids.find((id) => id !== profile.uid) ?? '')
                          ? '● Online'
                          : '○ Offline'
                        : `Type: ${activeConv.type} • ${activeConv.participantUids.length} participant(s)`}
                    </Typography>
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Chip size="small" label={activeConv.visibility ?? 'private'} variant="outlined" />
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
                      maxWidth: '80%',
                      alignSelf: m.senderUid === profile?.uid ? 'flex-end' : 'flex-start',
                    }}
                  >
                    {m.replyToPreview && (
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ display: 'block', borderLeft: '2px solid', pl: 1, mb: 0.5 }}
                      >
                        Replying to: {m.replyToPreview}
                      </Typography>
                    )}
                    <Typography variant="caption" fontWeight={700} color="primary">
                      {m.senderName}
                    </Typography>
                    <Typography variant="body2">{m.text}</Typography>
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

              <Box
                component="form"
                onSubmit={handleSendMessage}
                sx={{ p: 1.5, borderTop: '1px solid', borderColor: 'divider', display: 'flex', gap: 1 }}
              >
                <TextField
                  size="small"
                  fullWidth
                  placeholder="Write an internal message..."
                  value={draftText}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  onBlur={() => clearTypingIndicator()}
                />
                <Button type="submit" variant="contained" endIcon={<Send />}>
                  Send
                </Button>
              </Box>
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
    </Box>
  );
};

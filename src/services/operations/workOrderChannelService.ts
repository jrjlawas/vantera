import {
  addDoc,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { UserProfile } from '@/types/auth';

export function getWorkOrderChannelId(workOrderId: string): string {
  return `wo_channel_${workOrderId}`;
}

export async function ensureWorkOrderChannel(input: {
  workOrderId: string;
  workOrderNumber: string;
  participantUids: string[];
  ownerUid: string;
  ownerName: string;
}): Promise<void> {
  try {
    const channelId = getWorkOrderChannelId(input.workOrderId);
    const convRef = doc(db, 'conversations', channelId);
    const uniqueParticipants = Array.from(new Set([input.ownerUid, ...input.participantUids].filter(Boolean)));
    const snap = await getDoc(convRef);
    if (!snap.exists()) {
      await setDoc(convRef, {
        id: channelId,
        type: 'channel',
        name: input.workOrderNumber,
        description: `Work Order communication channel for ${input.workOrderNumber}`,
        workOrderId: input.workOrderId,
        workOrderNumber: input.workOrderNumber,
        ownerUid: input.ownerUid,
        adminUids: [input.ownerUid],
        participantUids: uniqueParticipants,
        visibility: 'private',
        historyPolicy: 'full',
        isArchived: false,
        lastMessageText: `Channel created for ${input.workOrderNumber}`,
        lastMessageAt: serverTimestamp(),
        lastMessageBy: input.ownerName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await addDoc(collection(db, 'conversations', channelId, 'messages'), {
        conversationId: channelId,
        senderUid: input.ownerUid,
        senderName: input.ownerName,
        text: `Work Order ${input.workOrderNumber} channel created. All Work Order participants and assigned personnel have been added.`,
        linkPath: `/work-orders/${input.workOrderId}`,
        linkLabel: `Open ${input.workOrderNumber}`,
        messageTag: 'notice',
        isAutomated: true,
        createdAt: serverTimestamp(),
      });
    } else if (uniqueParticipants.length > 0) {
      await updateDoc(convRef, {
        participantUids: arrayUnion(...uniqueParticipants),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.error('ensureWorkOrderChannel failed:', err);
  }
}

export async function addParticipantsToWorkOrderChannel(
  workOrderId: string | undefined,
  participantUids: string[],
): Promise<void> {
  if (!workOrderId) return;
  const cleanUids = Array.from(new Set(participantUids.filter(Boolean)));
  if (cleanUids.length === 0) return;
  try {
    const convRef = doc(db, 'conversations', getWorkOrderChannelId(workOrderId));
    const snap = await getDoc(convRef);
    if (!snap.exists()) return;
    await updateDoc(convRef, {
      participantUids: arrayUnion(...cleanUids),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore if channel does not exist or permissions prevent update
  }
}

export async function closeWorkOrderChannel(
  workOrderId: string | undefined,
  actor: Pick<UserProfile, 'uid' | 'firstName' | 'lastName'>,
): Promise<void> {
  if (!workOrderId) return;
  try {
    const channelId = getWorkOrderChannelId(workOrderId);
    const convRef = doc(db, 'conversations', channelId);
    const snap = await getDoc(convRef);
    if (!snap.exists()) return;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const purgeAfterAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
    const actorName = `${actor.firstName} ${actor.lastName}`;
    await updateDoc(convRef, {
      isArchived: true,
      closedAt: nowIso,
      purgeAfterAt,
      lastMessageText: 'Work Order closed — channel closed (auto-deletes in 24 hours)',
      lastMessageAt: serverTimestamp(),
      lastMessageBy: actorName,
      updatedAt: serverTimestamp(),
    });
    await addDoc(collection(db, 'conversations', channelId, 'messages'), {
      conversationId: channelId,
      senderUid: actor.uid,
      senderName: actorName,
      text: 'Work Order has been closed. This channel is now closed and all messages will be automatically deleted after 24 hours.',
      linkPath: `/work-orders/${workOrderId}`,
      linkLabel: 'Open Work Order',
      messageTag: 'notice',
      isAutomated: true,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Ignore if channel does not exist
  }
}

export async function postWorkOrderActivityToChannel(input: {
  workOrderId: string | undefined;
  action: string;
  actorUid: string;
  actorName: string;
  details: string;
  taggedUsers?: { uid: string; name: string }[];
}): Promise<void> {
  if (!input.workOrderId) return;
  try {
    const channelId = getWorkOrderChannelId(input.workOrderId);
    const convRef = doc(db, 'conversations', channelId);
    const snap = await getDoc(convRef);
    if (!snap.exists()) return;
    const tagged = (input.taggedUsers ?? []).filter((u) => u.uid && u.name);
    const mentionSuffix =
      tagged.length > 0 ? ` • Assigned: ${tagged.map((u) => `@${u.name}`).join(', ')}` : '';
    const summaryText = `[${input.action}] ${input.details}${mentionSuffix}`;
    await addDoc(collection(db, 'conversations', channelId, 'messages'), {
      conversationId: channelId,
      senderUid: input.actorUid,
      senderName: input.actorName,
      text: summaryText,
      ...(tagged.length > 0 ? { mentions: tagged.map((u) => u.uid) } : {}),
      linkPath: `/work-orders/${input.workOrderId}`,
      linkLabel: `Open ${String(snap.data()?.workOrderNumber || 'Work Order')}`,
      messageTag: 'notice',
      isAutomated: true,
      createdAt: serverTimestamp(),
    });
    await updateDoc(convRef, {
      lastMessageText: summaryText,
      lastMessageAt: serverTimestamp(),
      lastMessageBy: input.actorName,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Channel posting should not block workflow execution
  }
}

export async function purgeExpiredWorkOrderChannels(): Promise<number> {
  try {
    const snap = await getDocs(
      query(collection(db, 'conversations'), where('isArchived', '==', true), limit(50)),
    );
    const nowMs = Date.now();
    let purgedCount = 0;
    for (const convDoc of snap.docs) {
      const data = convDoc.data();
      if (!data?.workOrderId || !data?.purgeAfterAt) continue;
      const purgeTime = new Date(String(data.purgeAfterAt)).getTime();
      if (Number.isNaN(purgeTime) || purgeTime > nowMs) continue;

      while (true) {
        const msgSnap = await getDocs(
          query(collection(db, 'conversations', convDoc.id, 'messages'), limit(400)),
        );
        if (msgSnap.empty) break;
        const batch = writeBatch(db);
        msgSnap.docs.forEach((m) => batch.delete(m.ref));
        await batch.commit();
        if (msgSnap.size < 400) break;
      }
      await deleteDoc(convDoc.ref);
      purgedCount += 1;
    }
    return purgedCount;
  } catch {
    return 0;
  }
}

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { createServerApp } from '../server.ts';
import { createZipBufferFromDirectory } from '../src/server/cloudflarePackage.ts';
import { initDatabase } from '../src/server/db.ts';
import {
  decryptMessagePayload,
  deriveSharedAesKey,
  encryptMessagePayload,
} from '../src/lib/e2ee.ts';

let baseUrl = '';
let tempDir = '';
let closeFn: () => Promise<void>;
let dbHandle: Awaited<ReturnType<typeof createServerApp>>['db'];

async function api(
  urlPath: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = {
    'X-Requested-With': 'INCONCHAT',
  };
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

describe('INCONCHAT Full-Stack Integration & Security Suite', () => {
  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inconchat-test-'));
    const dbPath = path.join(tempDir, 'test.db');
    const uploadDir = path.join(tempDir, 'uploads');
    const appInstance = await createServerApp({ dbPath, uploadDir, skipVite: true });
    dbHandle = appInstance.db;

    await new Promise<void>((resolve) => {
      appInstance.server.listen(0, '127.0.0.1', () => {
        const addr = appInstance.server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    closeFn = async () => {
      appInstance.hub.close();
      await new Promise<void>((resolve) => appInstance.server.close(() => resolve()));
      appInstance.db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    };
  });

  after(async () => {
    await closeFn();
  });

  it('registers users with unique INCONID, authenticates, and rejects bad passwords', async () => {
    const regA = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'alice@inconchat.test', displayName: 'Alice Silva', password: 'StrongPassword123' },
    });
    assert.equal(regA.status, 201);
    assert.ok(typeof regA.data.token === 'string');
    const alice = regA.data.user as { id: string; inconId: string };
    assert.match(alice.inconId, /^INC-/);

    const badLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'alice@inconchat.test', password: 'WrongPassword' },
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: alice.inconId, password: 'StrongPassword123' },
    });
    assert.equal(goodLogin.status, 200);
  });

  it('confirms guest mode is disabled (410)', async () => {
    const guestRes = await api('/api/auth/guest', { method: 'POST' });
    assert.equal(guestRes.status, 410);
  });

  it('handles contacts, messaging, reactions, pinning, editing, groups, permissions, and stories', async () => {
    const regB = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'bruno@inconchat.test', displayName: 'Bruno Lima', password: 'Password1234' },
    });
    const regC = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'carla@inconchat.test', displayName: 'Carla Dias', password: 'Password1234' },
    });

    const tokenB = String(regB.data.token);
    const tokenC = String(regC.data.token);
    const userB = regB.data.user as { id: string; inconId: string };
    const userC = regC.data.user as { id: string; inconId: string };

    // Contact request & acceptance
    const reqRes = await api('/api/contacts/request', {
      method: 'POST',
      token: tokenB,
      body: { inconId: userC.inconId, message: 'Oi Carla!' },
    });
    assert.equal(reqRes.status, 201);

    const acceptRes = await api(`/api/contacts/requests/${reqRes.data.id}/respond`, {
      method: 'POST',
      token: tokenC,
      body: { action: 'accept' },
    });
    assert.equal(acceptRes.status, 200);

    // Direct conversation & message lifecycle
    const convRes = await api('/api/conversations/direct', {
      method: 'POST',
      token: tokenB,
      body: { targetUserId: userC.id },
    });
    assert.equal(convRes.status, 201);
    const convId = (convRes.data.conversation as { id: string }).id;

    const msgRes = await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: tokenB,
      body: { type: 'text', content: 'Olá Carla, tudo pronto!' },
    });
    assert.equal(msgRes.status, 201);
    const msgId = (msgRes.data.message as { id: string }).id;

    // Carla cannot edit Bruno's message
    const badEdit = await api(`/api/messages/${msgId}`, {
      method: 'PATCH',
      token: tokenC,
      body: { content: 'Tentativa indevida' },
    });
    assert.equal(badEdit.status, 403);

    // Bruno edits his message, Carla reacts, Bruno pins
    const goodEdit = await api(`/api/messages/${msgId}`, {
      method: 'PATCH',
      token: tokenB,
      body: { content: 'Olá Carla, tudo verificado!' },
    });
    assert.equal(goodEdit.status, 200);

    const reactRes = await api(`/api/messages/${msgId}/reactions`, {
      method: 'POST',
      token: tokenC,
      body: { emoji: '🔥' },
    });
    assert.equal(reactRes.status, 200);
    assert.equal((reactRes.data.reactions as Array<{ count: number }>)[0].count, 1);

    const pinRes = await api(`/api/messages/${msgId}/pin`, { method: 'POST', token: tokenB });
    assert.equal(pinRes.status, 200);
    assert.equal(pinRes.data.isPinned, true);

    // Location, sticker, audio, and file message persistence + reply preview formatting
    const locRes = await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: tokenB,
      body: {
        type: 'location',
        content: JSON.stringify({ lat: -23.5614, lng: -46.6559, label: 'Av. Paulista, 1000', accuracy: 12 }),
      },
    });
    assert.equal(locRes.status, 201);
    const locMsg = locRes.data.message as { id: string; type: string };
    assert.equal(locMsg.type, 'location');

    const stickerRes = await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: tokenC,
      body: { type: 'sticker', content: '🫶', replyToId: locMsg.id },
    });
    assert.equal(stickerRes.status, 201);
    const stickerMsg = stickerRes.data.message as {
      type: string;
      replyToPreview?: { content: string };
    };
    assert.equal(stickerMsg.type, 'sticker');
    assert.equal(stickerMsg.replyToPreview?.content, 'Localização: Av. Paulista, 1000');

    const audioRes = await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: tokenB,
      body: {
        type: 'audio',
        content: 'Mensagem de voz',
        mediaUrl: '/api/uploads/sample-voice.webm',
        mediaMime: 'audio/webm',
        mediaSize: 4096,
        mediaName: 'voz-123.webm',
      },
    });
    assert.equal(audioRes.status, 201);
    assert.equal((audioRes.data.message as { type: string }).type, 'audio');

    const fileRes = await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: tokenC,
      body: {
        type: 'file',
        content: 'contrato.pdf',
        mediaUrl: '/api/uploads/sample-doc.pdf',
        mediaMime: 'application/pdf',
        mediaSize: 128000,
        mediaName: 'contrato.pdf',
      },
    });
    assert.equal(fileRes.status, 201);
    assert.equal((fileRes.data.message as { mediaName: string }).mediaName, 'contrato.pdf');

    // Contact card message + reply preview + starring
    const contactMsgRes = await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: tokenB,
      body: {
        type: 'contact',
        content: JSON.stringify({
          userId: userC.id,
          displayName: 'Carla Dias',
          inconId: userC.inconId,
          avatarUrl: null,
        }),
      },
    });
    assert.equal(contactMsgRes.status, 201);
    const contactMsgId = (contactMsgRes.data.message as { id: string; type: string }).id;
    assert.equal((contactMsgRes.data.message as { type: string }).type, 'contact');

    const replyContactRes = await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: tokenC,
      body: { type: 'text', content: 'Recebi o contato!', replyToId: contactMsgId },
    });
    assert.equal(replyContactRes.status, 201);
    assert.equal(
      (replyContactRes.data.message as { replyToPreview?: { content: string } }).replyToPreview?.content,
      'Contato: Carla Dias'
    );

    const starOnRes = await api(`/api/messages/${msgId}/star`, { method: 'POST', token: tokenB });
    assert.equal(starOnRes.status, 200);
    assert.equal(starOnRes.data.isStarred, true);

    const starredListRes = await api('/api/messages/starred', { token: tokenB });
    assert.equal(starredListRes.status, 200);
    const starredItems = starredListRes.data.items as Array<{ message: { id: string; isStarred?: boolean } }>;
    assert.ok(starredItems.some((item) => item.message.id === msgId && item.message.isStarred === true));

    const starOffRes = await api(`/api/messages/${msgId}/star`, { method: 'POST', token: tokenB });
    assert.equal(starOffRes.status, 200);
    assert.equal(starOffRes.data.isStarred, false);

    // Profile status emoji + avatar clear
    const statusUpdateRes = await api('/api/profile', {
      method: 'PATCH',
      token: tokenB,
      body: { statusEmoji: '🎧', statusText: 'Ouvindo música', avatarUrl: null },
    });
    assert.equal(statusUpdateRes.status, 200);
    const updatedUserB = statusUpdateRes.data.user as {
      statusEmoji?: string | null;
      statusText?: string | null;
      avatarUrl?: string | null;
    };
    assert.equal(updatedUserB.statusEmoji, '🎧');
    assert.equal(updatedUserB.statusText, 'Ouvindo música');
    assert.equal(updatedUserB.avatarUrl, null);

    // Group creation & RBAC check
    const grpRes = await api('/api/conversations/group', {
      method: 'POST',
      token: tokenB,
      body: { title: 'Arquitetura INCON', description: 'Grupo de testes', memberIds: [userC.id] },
    });
    assert.equal(grpRes.status, 201);
    const grpId = (grpRes.data.conversation as { id: string }).id;

    // Member C cannot rename group
    const badRename = await api(`/api/conversations/${grpId}`, {
      method: 'PATCH',
      token: tokenC,
      body: { title: 'Outro Nome' },
    });
    assert.equal(badRename.status, 403);

    // Story creation, view, and private reply
    const storyRes = await api('/api/stories', {
      method: 'POST',
      token: tokenB,
      body: { type: 'text', textContent: 'Status de arquitetura', privacy: 'contacts' },
    });
    assert.equal(storyRes.status, 201);
    const storyId = String(storyRes.data.id);

    const viewRes = await api(`/api/stories/${storyId}/view`, { method: 'POST', token: tokenC });
    assert.equal(viewRes.status, 200);

    const replyStory = await api(`/api/stories/${storyId}/reply`, {
      method: 'POST',
      token: tokenC,
      body: { content: 'Excelente atualização!' },
    });
    assert.equal(replyStory.status, 201);

    // Block prevents messaging
    const blockRes = await api('/api/blocks', {
      method: 'POST',
      token: tokenB,
      body: { targetUserId: userC.id },
    });
    assert.equal(blockRes.status, 200);

    const blockedMsg = await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: tokenC,
      body: { type: 'text', content: 'Alô?' },
    });
    assert.equal(blockedMsg.status, 403);
  });

  it('performs real ECDH P-256 + AES-256-GCM encryption, decryption, and rejects tampered ciphertext', async () => {
    const subtle = crypto.webcrypto.subtle;
    const alicePair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
    const bobPair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);

    const alicePubJwk = JSON.stringify(await subtle.exportKey('jwk', alicePair.publicKey));
    const bobPubJwk = JSON.stringify(await subtle.exportKey('jwk', bobPair.publicKey));

    const aliceShared = await deriveSharedAesKey(alicePair.privateKey as unknown as CryptoKey, bobPubJwk);
    const bobShared = await deriveSharedAesKey(bobPair.privateKey as unknown as CryptoKey, alicePubJwk);

    const secretText = 'Mensagem confidencial ponta a ponta no INCONCHAT 🔒';
    const encrypted = await encryptMessagePayload(aliceShared, secretText);
    assert.ok(!encrypted.includes('confidencial'));

    const decrypted = await decryptMessagePayload(bobShared, encrypted);
    assert.equal(decrypted, secretText);

    // Tamper detection
    const parsed = JSON.parse(encrypted) as { v: number; iv: string; ct: string };
    const tamperedBytes = Buffer.from(parsed.ct, 'base64');
    tamperedBytes[0] ^= 0xff;
    parsed.ct = tamperedBytes.toString('base64');

    await assert.rejects(() => decryptMessagePayload(bobShared, JSON.stringify(parsed)));
  });

  it('supports password/email changes, global & per-chat themes, batch archive, storage stats, and story privacy/mute/overlays', async () => {
    const regD = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'daniel@inconchat.test', displayName: 'Daniel Costa', password: 'InitialPass123' },
    });
    const regE = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'elena@inconchat.test', displayName: 'Elena Rocha', password: 'InitialPass123' },
    });
    assert.equal(regD.status, 201);
    assert.equal(regE.status, 201);

    const tokenD = String(regD.data.token);
    const tokenE = String(regE.data.token);
    const userD = regD.data.user as { id: string; inconId: string };
    const userE = regE.data.user as { id: string; inconId: string };

    // 1. Password & Email update
    const pwdChange = await api('/api/auth/password', {
      method: 'POST',
      token: tokenD,
      body: { currentPassword: 'InitialPass123', newPassword: 'UpdatedPass456' },
    });
    assert.equal(pwdChange.status, 200);

    const emailChange = await api('/api/auth/email', {
      method: 'PATCH',
      token: tokenD,
      body: { email: 'daniel.novo@inconchat.test', password: 'UpdatedPass456' },
    });
    assert.equal(emailChange.status, 200);
    assert.equal((emailChange.data.user as { email: string }).email, 'daniel.novo@inconchat.test');

    const newLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'daniel.novo@inconchat.test', password: 'UpdatedPass456' },
    });
    assert.equal(newLogin.status, 200);

    // Connect D & E + create two conversations
    const reqDE = await api('/api/contacts/request', {
      method: 'POST',
      token: tokenD,
      body: { inconId: userE.inconId },
    });
    await api(`/api/contacts/requests/${reqDE.data.id}/respond`, {
      method: 'POST',
      token: tokenE,
      body: { action: 'accept' },
    });

    const conv1Res = await api('/api/conversations/direct', {
      method: 'POST',
      token: tokenD,
      body: { targetUserId: userE.id },
    });
    const conv2Res = await api('/api/conversations/group', {
      method: 'POST',
      token: tokenD,
      body: { title: 'Projeto Monocromático', memberIds: [userE.id] },
    });
    const conv1Id = (conv1Res.data.conversation as { id: string }).id;
    const conv2Id = (conv2Res.data.conversation as { id: string }).id;

    // 2. Global Theme, Per-Chat Individual Override, Apply to All, and Reset
    const globalRes = await api('/api/themes', {
      method: 'PUT',
      token: tokenD,
      body: {
        wallpaperType: 'solid',
        wallpaperValue: '#0B0B0D',
        sentBubbleColor: '#FFFFFF',
        sentTextColor: '#000000',
        receivedBubbleColor: '#1C1C1E',
        receivedTextColor: '#FFFFFF',
        textSize: 'large',
        bubbleStyle: 'ios',
      },
    });
    assert.equal(globalRes.status, 200);
    assert.equal((globalRes.data.globalTheme as { wallpaperValue: string }).wallpaperValue, '#0B0B0D');

    const overrideRes = await api(`/api/themes/${conv1Id}`, {
      method: 'PUT',
      token: tokenD,
      body: {
        wallpaperType: 'minimal',
        wallpaperValue: 'dots-light',
        sentBubbleColor: '#20C878',
        sentTextColor: '#000000',
      },
    });
    assert.equal(overrideRes.status, 200);
    const prefsAfterOverride = overrideRes.data.chatPreferences as Record<string, { wallpaperValue: string }>;
    assert.equal(prefsAfterOverride[conv1Id].wallpaperValue, 'dots-light');
    assert.equal(prefsAfterOverride[conv2Id], undefined);

    const applyAllRes = await api('/api/themes', {
      method: 'PUT',
      token: tokenD,
      body: { wallpaperType: 'solid', wallpaperValue: '#141416', applyToAll: true },
    });
    assert.equal(applyAllRes.status, 200);
    assert.deepEqual(applyAllRes.data.chatPreferences, {});

    const resetRes = await api('/api/themes/reset', {
      method: 'POST',
      token: tokenD,
      body: {},
    });
    assert.equal(resetRes.status, 200);
    assert.equal((resetRes.data.globalTheme as { wallpaperType: string }).wallpaperType, 'none');

    // 3. Batch conversation pin / unpin / unread / read / archive / unarchive
    const pinRes = await api('/api/conversations/batch', {
      method: 'POST',
      token: tokenD,
      body: { conversationIds: [conv1Id], action: 'pin' },
    });
    assert.equal(pinRes.status, 200);
    const pinnedConv = (pinRes.data.conversations as Array<{ id: string; isPinned: boolean }>).find((c) => c.id === conv1Id);
    assert.equal(pinnedConv?.isPinned, true);

    const unreadRes = await api('/api/conversations/batch', {
      method: 'POST',
      token: tokenD,
      body: { conversationIds: [conv1Id], action: 'unread' },
    });
    assert.equal(unreadRes.status, 200);
    const unreadConv = (unreadRes.data.conversations as Array<{ id: string; unreadCount: number }>).find((c) => c.id === conv1Id);
    assert.ok((unreadConv?.unreadCount || 0) >= 1);

    const readRes = await api('/api/conversations/batch', {
      method: 'POST',
      token: tokenD,
      body: { conversationIds: [conv1Id], action: 'read' },
    });
    assert.equal(readRes.status, 200);
    const readConv = (readRes.data.conversations as Array<{ id: string; unreadCount: number }>).find((c) => c.id === conv1Id);
    assert.equal(readConv?.unreadCount, 0);

    const batchArchive = await api('/api/conversations/batch', {
      method: 'POST',
      token: tokenD,
      body: { conversationIds: [conv1Id, conv2Id], action: 'archive' },
    });
    assert.equal(batchArchive.status, 200);
    const archivedList = batchArchive.data.conversations as Array<{ id: string; isArchived: boolean }>;
    assert.equal(archivedList.find((c) => c.id === conv1Id)?.isArchived, true);
    assert.equal(archivedList.find((c) => c.id === conv2Id)?.isArchived, true);

    // 4. Storage stats & clear-archived
    const storageRes = await api('/api/storage', { token: tokenD });
    assert.equal(storageRes.status, 200);
    assert.equal(storageRes.data.archivedCount, 2);

    const batchUnarchive = await api('/api/conversations/batch', {
      method: 'POST',
      token: tokenD,
      body: { conversationIds: [conv1Id], action: 'unarchive' },
    });
    assert.equal(batchUnarchive.status, 200);

    const clearArchived = await api('/api/storage/clear-archived', { method: 'POST', token: tokenD });
    assert.equal(clearArchived.status, 200);
    const afterClearConvs = await api('/api/conversations', { token: tokenD });
    const remainingIds = (afterClearConvs.data.conversations as Array<{ id: string }>).map((c) => c.id);
    assert.ok(remainingIds.includes(conv1Id));
    assert.ok(!remainingIds.includes(conv2Id));

    // 5. Story overlays/filter + granular privacy (except / only) + muting
    const storyRes = await api('/api/stories', {
      method: 'POST',
      token: tokenD,
      body: {
        type: 'text',
        textContent: 'Minimalismo iOS 26',
        bgColor: '#000000',
        filterCss: 'grayscale(100%)',
        overlays: [{ id: 'ov-1', kind: 'emoji', content: '🫧', x: 50, y: 40, scale: 1.5 }],
        privacy: 'contacts',
      },
    });
    assert.equal(storyRes.status, 201);

    // Elena sees Daniel's story initially
    const elenaStories1 = await api('/api/stories', { token: tokenE });
    const dGroup1 = (elenaStories1.data.groups as Array<{ user: { id: string }; stories: Array<{ filterCss?: string; overlays?: unknown[] }> }>)
      .find((g) => g.user.id === userD.id);
    assert.ok(dGroup1);
    assert.equal(dGroup1.stories[0].filterCss, 'grayscale(100%)');
    assert.equal(dGroup1.stories[0].overlays?.length, 1);

    // Daniel sets privacyMode = 'except' excluding Elena
    const privRes = await api('/api/stories/privacy', {
      method: 'PUT',
      token: tokenD,
      body: { privacyMode: 'except', exceptUserIds: [userE.id], onlyUserIds: [] },
    });
    assert.equal(privRes.status, 200);

    const elenaStoriesHidden = await api('/api/stories', { token: tokenE });
    assert.ok(
      !(elenaStoriesHidden.data.groups as Array<{ user: { id: string } }>).some((g) => g.user.id === userD.id)
    );

    // Daniel sets privacyMode = 'only' including Elena
    await api('/api/stories/privacy', {
      method: 'PUT',
      token: tokenD,
      body: { privacyMode: 'only', exceptUserIds: [], onlyUserIds: [userE.id] },
    });
    const elenaStoriesOnly = await api('/api/stories', { token: tokenE });
    assert.ok(
      (elenaStoriesOnly.data.groups as Array<{ user: { id: string } }>).some((g) => g.user.id === userD.id)
    );

    // Elena mutes and unmutes Daniel's stories
    const muteRes = await api(`/api/stories/mute/${userD.id}`, { method: 'POST', token: tokenE });
    assert.equal(muteRes.status, 200);
    const elenaMutedView = await api('/api/stories', { token: tokenE });
    const mutedGroup = (elenaMutedView.data.groups as Array<{ user: { id: string }; isMuted?: boolean }>)
      .find((g) => g.user.id === userD.id);
    assert.equal(mutedGroup?.isMuted, true);

    const unmuteRes = await api(`/api/stories/mute/${userD.id}`, { method: 'DELETE', token: tokenE });
    assert.equal(unmuteRes.status, 200);
  });

  it('supports @username handles, offline recovery code password reset, session revocation, and profile privacy', async () => {
    const regF = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'fernanda@inconchat.test', displayName: 'Fernanda Costa', password: 'Password1234' },
    });
    const regG = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'gabriel@inconchat.test', displayName: 'Gabriel Rocha', password: 'Password1234' },
    });
    assert.equal(regF.status, 201);
    assert.equal(regG.status, 201);
    assert.ok(typeof regF.data.recoveryCode === 'string' && String(regF.data.recoveryCode).startsWith('INC-'));

    const tokenF = String(regF.data.token);
    const tokenG = String(regG.data.token);
    const userF = regF.data.user as { id: string; inconId: string };
    const userG = regG.data.user as { id: string; inconId: string };

    // 1. Update @username and enforce uniqueness
    const setHandleF = await api('/api/profile', {
      method: 'PATCH',
      token: tokenF,
      body: { username: '@fernanda_dev', bio: 'Bio privada de Fernanda' },
    });
    assert.equal(setHandleF.status, 200);
    assert.equal((setHandleF.data.user as { username?: string }).username, 'fernanda_dev');

    const dupHandleG = await api('/api/profile', {
      method: 'PATCH',
      token: tokenG,
      body: { username: 'fernanda_dev' },
    });
    assert.equal(dupHandleG.status, 409);

    const searchHandle = await api('/api/users/search?q=@fernanda_dev', { token: tokenG });
    assert.equal(searchHandle.status, 200);
    assert.ok((searchHandle.data.users as Array<{ id: string }>).some((u) => u.id === userF.id));

    // 2. Rotate recovery code, reset password, and confirm old Bearer tokens are invalidated
    const rotateRes = await api('/api/auth/recovery-code', { method: 'POST', token: tokenF, body: {} });
    assert.equal(rotateRes.status, 200);
    const freshCode = String(rotateRes.data.recoveryCode);

    const badReset = await api('/api/auth/reset-password', {
      method: 'POST',
      body: { identifier: 'fernanda@inconchat.test', recoveryCode: 'INC-0000-0000-0000', newPassword: 'NewStrongPassword1' },
    });
    assert.equal(badReset.status, 401);

    const goodReset = await api('/api/auth/reset-password', {
      method: 'POST',
      body: { identifier: '@fernanda_dev', recoveryCode: freshCode, newPassword: 'NewStrongPassword1' },
    });
    assert.equal(goodReset.status, 200);

    // Old session token must be rejected
    const oldSessionCheck = await api('/api/auth/me', { token: tokenF });
    assert.equal(oldSessionCheck.status, 401);

    // Same single-use recovery code cannot be reused
    const reuseReset = await api('/api/auth/reset-password', {
      method: 'POST',
      body: { identifier: 'fernanda@inconchat.test', recoveryCode: freshCode, newPassword: 'AnotherPassword123' },
    });
    assert.equal(reuseReset.status, 401);

    const newLoginF = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'fernanda@inconchat.test', password: 'NewStrongPassword1' },
    });
    assert.equal(newLoginF.status, 200);
    const freshTokenF = String(newLoginF.data.token);

    // 3. Enforce profile privacy (privacyAbout: contacts, privacyLastSeen: nobody) & contact request cancellation
    await api('/api/settings', {
      method: 'PATCH',
      token: freshTokenF,
      body: { privacyAbout: 'contacts', privacyLastSeen: 'nobody' },
    });

    const sendReq = await api('/api/contacts/request', {
      method: 'POST',
      token: tokenG,
      body: { targetUserId: userF.id, message: 'Oi Fernanda' },
    });
    assert.equal(sendReq.status, 201);
    const reqId = String(sendReq.data.id);

    const profileSeenByG = await api(`/api/users/${userF.id}/profile`, { token: tokenG });
    assert.equal(profileSeenByG.status, 200);
    assert.equal(profileSeenByG.data.requestStatus, 'sent');
    assert.equal(profileSeenByG.data.requestId, reqId);
    assert.equal((profileSeenByG.data.user as { bio: string }).bio, '');
    assert.equal((profileSeenByG.data.user as { lastSeenAt: string | null }).lastSeenAt, null);

    const cancelReq = await api(`/api/contacts/requests/${reqId}`, { method: 'DELETE', token: tokenG });
    assert.equal(cancelReq.status, 200);

    const profileAfterCancel = await api(`/api/users/${userF.id}/profile`, { token: tokenG });
    assert.equal(profileAfterCancel.data.requestStatus, 'none');
  });

  it('enforces upload magic bytes & authorization, group permissions/join-approval/deletion, pagination, and batch-delete', async () => {
    const regH = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'helena@inconchat.test', displayName: 'Helena Dias', password: 'Password1234' },
    });
    const regI = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'igor@inconchat.test', displayName: 'Igor Nunes', password: 'Password1234' },
    });
    const regJ = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'julia@inconchat.test', displayName: 'Julia Prado', password: 'Password1234' },
    });
    const tokenH = String(regH.data.token);
    const tokenI = String(regI.data.token);
    const tokenJ = String(regJ.data.token);
    const userH = regH.data.user as { id: string };
    const userI = regI.data.user as { id: string };
    const userJ = regJ.data.user as { id: string };

    // 1. Upload magic-byte verification & avatar mime restriction
    const fakePngForm = new FormData();
    fakePngForm.append('file', new Blob(['NOT_A_REAL_PNG_FILE'], { type: 'image/png' }), 'fake.png');
    const fakeUpload = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenH}`, 'X-Requested-With': 'INCONCHAT' },
      body: fakePngForm,
    });
    assert.equal(fakeUpload.status, 400);

    const pdfAsAvatarForm = new FormData();
    pdfAsAvatarForm.append('file', new Blob(['%PDF-1.4 sample'], { type: 'application/pdf' }), 'doc.pdf');
    const badAvatarUpload = await fetch(`${baseUrl}/api/uploads?purpose=avatar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenH}`, 'X-Requested-With': 'INCONCHAT' },
      body: pdfAsAvatarForm,
    });
    assert.equal(badAvatarUpload.status, 400);

    // Valid 1x1 PNG header + bytes
    const validPngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    const validForm = new FormData();
    validForm.append('file', new Blob([validPngBytes], { type: 'image/png' }), 'ok.png');
    const okUploadRes = await fetch(`${baseUrl}/api/uploads?purpose=avatar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenH}`, 'X-Requested-With': 'INCONCHAT' },
      body: validForm,
    });
    assert.equal(okUploadRes.status, 201);
    const okUploadJson = (await okUploadRes.json()) as { url: string };

    // Update & remove personal profile avatar
    const setAvatarRes = await api('/api/profile', {
      method: 'PATCH',
      token: tokenH,
      body: { avatarUrl: okUploadJson.url },
    });
    assert.equal(setAvatarRes.status, 200);
    assert.equal((setAvatarRes.data.user as { avatarUrl: string | null }).avatarUrl, okUploadJson.url);

    const clearAvatarRes = await api('/api/profile', {
      method: 'PATCH',
      token: tokenH,
      body: { avatarUrl: null },
    });
    assert.equal(clearAvatarRes.status, 200);
    assert.equal((clearAvatarRes.data.user as { avatarUrl: string | null }).avatarUrl, null);

    // 2. Group privacy_groups = 'nobody', permissions, join approval & delete ownership
    await api('/api/settings', {
      method: 'PATCH',
      token: tokenJ,
      body: { privacyGroups: 'nobody' },
    });

    const grpRes = await api('/api/conversations/group', {
      method: 'POST',
      token: tokenH,
      body: { title: 'Equipe Fechada', avatarUrl: okUploadJson.url, memberIds: [userI.id, userJ.id] },
    });
    assert.equal(grpRes.status, 201);
    const grp = grpRes.data.conversation as { id: string; inviteCode: string; avatarUrl: string | null; participants: Array<{ user: { id: string } }> };
    assert.equal(grp.avatarUrl, okUploadJson.url);
    // Igor added, Julia blocked by privacyGroups = 'nobody'
    assert.ok(grp.participants.some((p) => p.user.id === userI.id));
    assert.ok(!grp.participants.some((p) => p.user.id === userJ.id));

    // Attach uploaded media to a message in the group -> Igor allowed, Julia (outsider) receives 403
    const mediaMsgRes = await api(`/api/conversations/${grp.id}/messages`, {
      method: 'POST',
      token: tokenH,
      body: { type: 'image', content: 'Foto do grupo', mediaUrl: okUploadJson.url, mediaMime: 'image/png' },
    });
    assert.equal(mediaMsgRes.status, 201);

    const igorFileFetch = await fetch(`${baseUrl}${okUploadJson.url}`, {
      headers: { Authorization: `Bearer ${tokenI}` },
    });
    assert.equal(igorFileFetch.status, 200);

    const juliaFileFetch = await fetch(`${baseUrl}${okUploadJson.url}`, {
      headers: { Authorization: `Bearer ${tokenJ}` },
    });
    assert.equal(juliaFileFetch.status, 403);

    // Restrict sendMessages to admins, allow editInfo for all, enable requireJoinApproval
    const permRes = await api(`/api/conversations/${grp.id}`, {
      method: 'PATCH',
      token: tokenH,
      body: {
        permissions: {
          sendMessages: 'admins',
          sendMedia: 'admins',
          editInfo: 'all',
          addMembers: 'admins',
          requireJoinApproval: true,
        },
      },
    });
    assert.equal(permRes.status, 200);

    const igorBlockedSend = await api(`/api/conversations/${grp.id}/messages`, {
      method: 'POST',
      token: tokenI,
      body: { type: 'text', content: 'Member should be blocked' },
    });
    assert.equal(igorBlockedSend.status, 403);

    const igorRenameGroup = await api(`/api/conversations/${grp.id}`, {
      method: 'PATCH',
      token: tokenI,
      body: { title: 'Equipe Editada por Membro' },
    });
    assert.equal(igorRenameGroup.status, 200);

    // Join via invite code triggers 202 pendingApproval -> admin approves
    const juliaJoinReq = await api(`/api/conversations/join/${grp.inviteCode}`, {
      method: 'POST',
      token: tokenJ,
      body: {},
    });
    assert.equal(juliaJoinReq.status, 202);
    assert.equal(juliaJoinReq.data.pendingApproval, true);

    const pendingList = await api(`/api/conversations/${grp.id}/join-requests`, { token: tokenH });
    assert.equal(pendingList.status, 200);
    const jReq = (pendingList.data.requests as Array<{ id: string; user: { id: string } }>).find(
      (r) => r.user.id === userJ.id
    );
    assert.ok(jReq);

    const approveRes = await api(`/api/conversations/${grp.id}/join-requests/${jReq.id}/respond`, {
      method: 'POST',
      token: tokenH,
      body: { action: 'approve' },
    });
    assert.equal(approveRes.status, 200);

    // 3. Message pagination (limit=10 + before cursor) & batch deletion
    await api(`/api/conversations/${grp.id}`, {
      method: 'PATCH',
      token: tokenH,
      body: { permissions: { sendMessages: 'all' } },
    });

    const createdIds: string[] = [];
    for (let i = 1; i <= 12; i++) {
      const mRes = await api(`/api/conversations/${grp.id}/messages`, {
        method: 'POST',
        token: tokenH,
        body: { type: 'text', content: `Mensagem paginada #${i}` },
      });
      assert.equal(mRes.status, 201);
      createdIds.push((mRes.data.message as { id: string }).id);
      await new Promise((r) => setTimeout(r, 4));
    }

    const page1 = await api(`/api/conversations/${grp.id}/messages?limit=10`, { token: tokenH });
    assert.equal(page1.status, 200);
    assert.equal(page1.data.hasMore, true);
    const p1Msgs = page1.data.messages as Array<{ id: string; createdAt: string }>;
    assert.equal(p1Msgs.length, 10);

    const page2 = await api(
      `/api/conversations/${grp.id}/messages?limit=10&before=${encodeURIComponent(p1Msgs[0].createdAt)}`,
      { token: tokenH }
    );
    assert.equal(page2.status, 200);
    assert.ok((page2.data.messages as unknown[]).length >= 4);

    // Batch delete 3 messages
    const toDelete = createdIds.slice(0, 3);
    const batchDel = await api(`/api/conversations/${grp.id}/messages/batch-delete`, {
      method: 'POST',
      token: tokenH,
      body: { messageIds: toDelete },
    });
    assert.equal(batchDel.status, 200);
    assert.equal((batchDel.data.deletedIds as string[]).length, 3);

    // 4. Only owner can delete group
    const nonOwnerDelete = await api(`/api/conversations/${grp.id}`, {
      method: 'DELETE',
      token: tokenI,
    });
    assert.equal(nonOwnerDelete.status, 403);

    const ownerDelete = await api(`/api/conversations/${grp.id}`, {
      method: 'DELETE',
      token: tokenH,
    });
    assert.equal(ownerDelete.status, 200);

    // 5. Inline upload fallback validates magic bytes & serves authorized avatars
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const spoofInline = await api('/api/uploads/inline', {
      method: 'POST',
      token: tokenH,
      body: { name: 'spoof.jpg', mime: 'image/jpeg', dataBase64: pngBase64, purpose: 'avatar' },
    });
    assert.equal(spoofInline.status, 400);

    const validInline = await api('/api/uploads/inline', {
      method: 'POST',
      token: tokenH,
      body: { name: 'avatar.png', mime: 'image/png', dataBase64: `data:image/png;base64,${pngBase64}`, purpose: 'avatar' },
    });
    assert.equal(validInline.status, 201);
    const inlineUrl = validInline.data.url as string;
    assert.ok(inlineUrl.startsWith('/api/uploads/'));

    const fetchInline = await fetch(`${baseUrl}${inlineUrl}`, {
      headers: { Authorization: `Bearer ${tokenH}` },
    });
    assert.equal(fetchInline.status, 200);
  });

  it('supports email verification, delete for me vs everyone, media gallery, custom stickers, communities, privacy visibility, sync, restore, and web push', async () => {
    const reg1 = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'marta@inconchat.test', displayName: 'Marta Rocha', password: 'Password1234' },
    });
    const reg2 = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'lucas@inconchat.test', displayName: 'Lucas Moura', password: 'Password1234' },
    });
    assert.equal(reg1.status, 201);
    assert.equal(reg2.status, 201);
    const token1 = String(reg1.data.token);
    const token2 = String(reg2.data.token);
    const user1 = reg1.data.user as { id: string; inconId: string; emailVerified?: boolean };
    const user2 = reg2.data.user as { id: string; inconId: string };

    // 1. Google OAuth / Firebase status endpoint + ID token validation + email verification flow
    const gStatus = await api('/api/auth/google/status');
    assert.equal(gStatus.status, 200);
    assert.equal(gStatus.data.configured, true);
    assert.equal(gStatus.data.firebase, true);
    assert.equal(typeof gStatus.data.oauth, 'boolean');

    const missingFirebaseToken = await api('/api/auth/google/firebase', {
      method: 'POST',
      body: {},
    });
    assert.equal(missingFirebaseToken.status, 400);

    const invalidFirebaseToken = await api('/api/auth/google/firebase', {
      method: 'POST',
      body: { idToken: 'invalid.jwt.token' },
    });
    assert.equal(invalidFirebaseToken.status, 401);

    const reqVerify = await api('/api/auth/verify/request', { method: 'POST', token: token1 });
    assert.equal(reqVerify.status, 200);
    assert.match(String(reqVerify.data.verificationCode), /^\d{6}$/);

    const badConfirm = await api('/api/auth/verify/confirm', {
      method: 'POST',
      token: token1,
      body: { code: '000000' },
    });
    assert.equal(badConfirm.status, 400);

    const goodConfirm = await api('/api/auth/verify/confirm', {
      method: 'POST',
      token: token1,
      body: { code: reqVerify.data.verificationCode },
    });
    assert.equal(goodConfirm.status, 200);
    assert.equal((goodConfirm.data.user as { emailVerified: boolean }).emailVerified, true);

    // 2. profileVisibility = 'private' hides user from general search but still matches exact INCONID
    await api('/api/settings', {
      method: 'PATCH',
      token: token2,
      body: { profileVisibility: 'private' },
    });
    const hiddenByName = await api('/api/users/search?q=Lucas', { token: token1 });
    assert.equal(hiddenByName.status, 200);
    assert.equal((hiddenByName.data.users as unknown[]).length, 0);

    const foundByExactId = await api(`/api/users/search?q=${encodeURIComponent(user2.inconId)}`, { token: token1 });
    assert.equal(foundByExactId.status, 200);
    assert.equal((foundByExactId.data.users as unknown[]).length, 1);

    // 3. Direct chat, delete for me vs everyone, and media/files/links gallery
    const chatRes = await api('/api/conversations/direct', {
      method: 'POST',
      token: token1,
      body: { targetUserId: user2.id },
    });
    assert.ok(chatRes.status === 200 || chatRes.status === 201);
    const convId = (chatRes.data.conversation as { id: string }).id;

    const msgRes1 = await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'text', content: 'Confira este link https://example.com/docs agora' },
    });
    const msg1Id = (msgRes1.data.message as { id: string }).id;

    const msgRes2 = await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'text', content: 'Mensagem para apagar somente para Lucas' },
    });
    const msg2Id = (msgRes2.data.message as { id: string }).id;

    // Lucas deletes msg2 for himself only
    const delForMe = await api(`/api/messages/${msg2Id}?scope=me`, {
      method: 'DELETE',
      token: token2,
    });
    assert.equal(delForMe.status, 200);

    const lucasMsgs = await api(`/api/conversations/${convId}/messages`, { token: token2 });
    const lucasIds = (lucasMsgs.data.messages as Array<{ id: string }>).map((m) => m.id);
    assert.ok(!lucasIds.includes(msg2Id));

    const martaMsgs = await api(`/api/conversations/${convId}/messages`, { token: token1 });
    const martaMsg2 = (martaMsgs.data.messages as Array<{ id: string; isDeleted: boolean }>).find((m) => m.id === msg2Id);
    assert.ok(martaMsg2 && !martaMsg2.isDeleted);

    // Media gallery separates links
    const galleryRes = await api(`/api/conversations/${convId}/media`, { token: token1 });
    assert.equal(galleryRes.status, 200);
    assert.ok((galleryRes.data.links as Array<{ url: string }>).some((l) => l.url.includes('https://example.com/docs')));

    // Marta deletes msg1 for everyone
    const delEveryone = await api(`/api/messages/${msg1Id}?scope=everyone`, {
      method: 'DELETE',
      token: token1,
    });
    assert.equal(delEveryone.status, 200);
    const lucasMsgsAfter = await api(`/api/conversations/${convId}/messages`, { token: token2 });
    const deletedMsg1 = (lucasMsgsAfter.data.messages as Array<{ id: string; isDeleted: boolean }>).find((m) => m.id === msg1Id);
    assert.ok(deletedMsg1 && deletedMsg1.isDeleted);

    // 4. Custom sticker packs & ownership protection
    const packRes = await api('/api/stickers/packs', {
      method: 'POST',
      token: token1,
      body: { name: 'Pacote Teste', kind: 'sticker' },
    });
    assert.equal(packRes.status, 201);
    const packId = (packRes.data.pack as { id: string }).id;

    const stickerRes = await api('/api/stickers', {
      method: 'POST',
      token: token1,
      body: { packId, kind: 'gif', label: 'Pulso', content: 'Pulso', mediaUrl: '/gifs/pulse.gif' },
    });
    assert.equal(stickerRes.status, 201);
    const stickerId = (stickerRes.data.sticker as { id: string }).id;

    const forbiddenDelete = await api(`/api/stickers/${stickerId}`, { method: 'DELETE', token: token2 });
    assert.equal(forbiddenDelete.status, 403);

    const packsList = await api('/api/stickers/packs', { token: token1 });
    assert.equal(packsList.status, 200);
    assert.ok((packsList.data.packs as Array<{ id: string }>).some((p) => p.id === packId));

    // 5. Communities CRUD + invite join + announcement admin restriction
    const commRes = await api('/api/communities', {
      method: 'POST',
      token: token1,
      body: { name: 'Equipe Produto', description: 'Hub de times' },
    });
    assert.equal(commRes.status, 201);
    const comm = commRes.data.community as { id: string; inviteCode: string };

    const joinComm = await api(`/api/communities/join/${encodeURIComponent(comm.inviteCode)}`, {
      method: 'POST',
      token: token2,
    });
    assert.equal(joinComm.status, 200);

    const nonAdminAnnounce = await api(`/api/communities/${comm.id}/announcements`, {
      method: 'POST',
      token: token2,
      body: { content: 'Aviso não autorizado' },
    });
    assert.equal(nonAdminAnnounce.status, 403);

    const adminAnnounce = await api(`/api/communities/${comm.id}/announcements`, {
      method: 'POST',
      token: token1,
      body: { content: 'Aviso oficial da comunidade' },
    });
    assert.equal(adminAnnounce.status, 201);

    // 6. Contact sync, backup restore & Web Push VAPID
    const syncRes = await api('/api/contacts/sync', {
      method: 'POST',
      token: token1,
      body: { entries: [{ email: 'lucas@inconchat.test' }] },
    });
    assert.equal(syncRes.status, 200);
    assert.equal((syncRes.data.matched as unknown[]).length, 1);

    const exportRes = await api('/api/account/export', { token: token1 });
    assert.equal(exportRes.status, 200);
    const restoreRes = await api('/api/account/restore', {
      method: 'POST',
      token: token1,
      body: { ...exportRes.data, settings: { ...(exportRes.data.settings as object), accentColor: '#0A84FF' } },
    });
    assert.equal(restoreRes.status, 200);
    assert.equal((restoreRes.data.settings as { accentColor: string }).accentColor, '#0A84FF');

    const vapidRes = await api('/api/push/vapid-key', { token: token1 });
    assert.equal(vapidRes.status, 200);
    assert.ok(typeof vapidRes.data.publicKey === 'string' && vapidRes.data.publicKey.length > 20);

    const subRes = await api('/api/push/subscribe', {
      method: 'POST',
      token: token1,
      body: {
        subscription: {
          endpoint: 'https://push.example.test/sub/12345',
          keys: { p256dh: 'BElongExampleKey1234567890', auth: 'AuthSecret123456' },
        },
      },
    });
    assert.equal(subRes.status, 201);

    // 7. PIN security endpoints, overlay-only text story, and group admin promotion
    const setPinRes = await api('/api/auth/pin', {
      method: 'POST',
      token: token1,
      body: { pin: '2580' },
    });
    assert.equal(setPinRes.status, 200);
    assert.equal((setPinRes.data.settings as { pinEnabled: boolean }).pinEnabled, true);

    const badPinRes = await api('/api/auth/pin/verify', {
      method: 'POST',
      token: token1,
      body: { pin: '0000' },
    });
    assert.equal(badPinRes.status, 401);

    const goodPinRes = await api('/api/auth/pin/verify', {
      method: 'POST',
      token: token1,
      body: { pin: '2580' },
    });
    assert.equal(goodPinRes.status, 200);
    assert.equal(goodPinRes.data.ok, true);

    const mePinRes = await api('/api/auth/me', { token: token1 });
    assert.equal(mePinRes.status, 200);
    assert.equal((mePinRes.data.settings as { pinEnabled: boolean }).pinEnabled, true);
    assert.equal((mePinRes.data.user as { pinHash?: unknown }).pinHash, undefined);

    const autoLockRes = await api('/api/settings', {
      method: 'PATCH',
      token: token1,
      body: { pinAutoLockMinutes: 5 },
    });
    assert.equal(autoLockRes.status, 200);
    assert.equal((autoLockRes.data.settings as { pinAutoLockMinutes: number }).pinAutoLockMinutes, 5);

    const delPinRes = await api('/api/auth/pin', {
      method: 'DELETE',
      token: token1,
      body: { currentPin: '2580' },
    });
    assert.equal(delPinRes.status, 200);
    assert.equal((delPinRes.data.settings as { pinEnabled: boolean }).pinEnabled, false);

    // Overlay-only text story (no textContent, only sticker/text overlays)
    const overlayStoryRes = await api('/api/stories', {
      method: 'POST',
      token: token1,
      body: {
        type: 'text',
        textContent: '',
        bgColor: '#000000',
        privacyMode: 'all',
        overlays: [{ id: 'ov1', kind: 'emoji', content: '🔥', x: 50, y: 50, scale: 1.2 }],
      },
    });
    assert.equal(overlayStoryRes.status, 201);

    // Group admin role promotion/demotion
    const groupRes = await api('/api/conversations/group', {
      method: 'POST',
      token: token1,
      body: { title: 'Grupo Admin Teste', memberIds: [user2.id] },
    });
    assert.equal(groupRes.status, 201);
    const groupId = (groupRes.data.conversation as { id: string }).id;

    const promoteRes = await api(`/api/conversations/${groupId}/participants/${user2.id}`, {
      method: 'PATCH',
      token: token1,
      body: { role: 'admin' },
    });
    assert.equal(promoteRes.status, 200);

    const demoteRes = await api(`/api/conversations/${groupId}/participants/${user2.id}`, {
      method: 'PATCH',
      token: token1,
      body: { role: 'member' },
    });
    assert.equal(demoteRes.status, 200);

    // 8. Connected device detection & custom naming
    const detectRes = await api('/api/sessions/current', {
      method: 'PATCH',
      token: token1,
      body: {
        deviceLabel: 'iPhone 16 Pro',
        deviceType: 'mobile',
        osName: 'iOS 18',
        browserName: 'Safari',
      },
    });
    assert.equal(detectRes.status, 200);
    const currentSess = detectRes.data.session as {
      id: string;
      deviceLabel: string;
      deviceType: string;
      osName: string;
      browserName: string;
    };
    assert.equal(currentSess.deviceLabel, 'iPhone 16 Pro');
    assert.equal(currentSess.deviceType, 'mobile');
    assert.equal(currentSess.osName, 'iOS 18');
    assert.equal(currentSess.browserName, 'Safari');

    const renameSessRes = await api(`/api/sessions/${currentSess.id}`, {
      method: 'PATCH',
      token: token1,
      body: { customName: 'Celular Principal' },
    });
    assert.equal(renameSessRes.status, 200);
    assert.equal((renameSessRes.data.session as { customName: string }).customName, 'Celular Principal');

    const sessionsList = await api('/api/sessions', { token: token1 });
    assert.equal(sessionsList.status, 200);
    const listedCurrent = (sessionsList.data.sessions as Array<{ id: string; customName: string | null }>).find(
      (s) => s.id === currentSess.id
    );
    assert.equal(listedCurrent?.customName, 'Celular Principal');

    // 9. Slash commands (/fechar and /abrir) with automatic system notices & RBAC enforcement
    const memberCloseAttempt = await api(`/api/conversations/${groupId}/command`, {
      method: 'POST',
      token: token2,
      body: { command: '/fechar' },
    });
    assert.equal(memberCloseAttempt.status, 403);

    const adminCloseRes = await api(`/api/conversations/${groupId}/command`, {
      method: 'POST',
      token: token1,
      body: { command: '/fechar' },
    });
    assert.equal(adminCloseRes.status, 200);
    assert.equal((adminCloseRes.data.conversation as { permissions: { sendMessages: string } }).permissions.sendMessages, 'admins');
    assert.equal((adminCloseRes.data.message as { type: string }).type, 'system');
    assert.ok((adminCloseRes.data.message as { content: string }).content.toLowerCase().includes('fechado'));

    const blockedMemberMsg = await api(`/api/conversations/${groupId}/messages`, {
      method: 'POST',
      token: token2,
      body: { type: 'text', content: 'Tentando enviar com grupo fechado' },
    });
    assert.equal(blockedMemberMsg.status, 403);

    const adminOpenRes = await api(`/api/conversations/${groupId}/command`, {
      method: 'POST',
      token: token1,
      body: { command: '/abrir' },
    });
    assert.equal(adminOpenRes.status, 200);
    assert.equal((adminOpenRes.data.conversation as { permissions: { sendMessages: string } }).permissions.sendMessages, 'all');
    assert.equal((adminOpenRes.data.message as { type: string }).type, 'system');
    assert.ok((adminOpenRes.data.message as { content: string }).content.toLowerCase().includes('aberto'));

    const allowedMemberMsg = await api(`/api/conversations/${groupId}/messages`, {
      method: 'POST',
      token: token2,
      body: { type: 'text', content: 'Agora posso enviar!' },
    });
    assert.equal(allowedMemberMsg.status, 201);

    // 10. Animated GIF and MP4 video profile avatars
    const gifHeaderB64 = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'binary').toString('base64');
    const gifAvatarUpload = await api('/api/uploads/inline', {
      method: 'POST',
      token: token1,
      body: {
        purpose: 'avatar',
        mime: 'image/gif',
        name: 'avatar-animado.gif',
        dataBase64: gifHeaderB64,
      },
    });
    assert.equal(gifAvatarUpload.status, 201);
    assert.ok(String(gifAvatarUpload.data.url).endsWith('.gif'));

    const mp4Header = Buffer.alloc(24);
    mp4Header.writeUInt32BE(24, 0);
    mp4Header.write('ftypisom', 4, 'ascii');
    const mp4AvatarUpload = await api('/api/uploads/inline', {
      method: 'POST',
      token: token1,
      body: {
        purpose: 'avatar',
        mime: 'video/mp4',
        name: 'perfil-5s.mp4',
        dataBase64: mp4Header.toString('base64'),
      },
    });
    assert.equal(mp4AvatarUpload.status, 201);
    assert.ok(String(mp4AvatarUpload.data.url).endsWith('.mp4'));

    const saveVideoAvatarRes = await api('/api/profile', {
      method: 'PATCH',
      token: token1,
      body: { avatarUrl: mp4AvatarUpload.data.url },
    });
    assert.equal(saveVideoAvatarRes.status, 200);
    assert.equal((saveVideoAvatarRes.data.user as { avatarUrl: string }).avatarUrl, mp4AvatarUpload.data.url);

    // 11. In-chat & global message search (content + mediaName, excludes E2EE & expired), settings round-trip, and autoArchiveMuted
    const searchGroupRes = await api('/api/conversations/group', {
      method: 'POST',
      token: token1,
      body: {
        title: 'Projeto Orion',
        memberIds: [user2.id],
      },
    });
    assert.equal(searchGroupRes.status, 201);
    const searchConvId = (searchGroupRes.data.conversation as { id: string }).id;

    const textMsgRes = await api(`/api/conversations/${searchConvId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'text', content: 'Relatório Orçamento Q4 aprovado' },
    });
    assert.equal(textMsgRes.status, 201);

    const pdfUploadRes = await api('/api/uploads/inline', {
      method: 'POST',
      token: token1,
      body: {
        purpose: 'chat',
        mime: 'application/pdf',
        name: 'contrato-nebula-v2.pdf',
        dataBase64: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF').toString('base64'),
      },
    });
    assert.equal(pdfUploadRes.status, 201);

    const fileMsgRes = await api(`/api/conversations/${searchConvId}/messages`, {
      method: 'POST',
      token: token1,
      body: {
        type: 'file',
        content: 'Segue anexo',
        mediaUrl: pdfUploadRes.data.url,
        mediaMime: 'application/pdf',
        mediaName: 'contrato-nebula-v2.pdf',
        mediaSize: 64,
      },
    });
    assert.equal(fileMsgRes.status, 201);

    const e2eeMsgRes = await api(`/api/conversations/${searchConvId}/messages`, {
      method: 'POST',
      token: token1,
      body: {
        type: 'e2ee',
        content: JSON.stringify({ alg: 'AES-GCM', iv: 'abc', ct: 'nebula-secret-ciphertext' }),
      },
    });
    assert.equal(e2eeMsgRes.status, 201);

    const setDisappearing = await api(`/api/conversations/${searchConvId}`, {
      method: 'PATCH',
      token: token1,
      body: { disappearingSeconds: 10 },
    });
    assert.equal(setDisappearing.status, 200);

    const expMsgRes = await api(`/api/conversations/${searchConvId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'text', content: 'Mensagem temporaria nebula expirada' },
    });
    assert.equal(expMsgRes.status, 201);
    const expMsgId = (expMsgRes.data.message as { id: string }).id;
    dbHandle.prepare('UPDATE messages SET expires_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', expMsgId);

    const inChatTextSearch = await api(`/api/conversations/${searchConvId}/messages?q=${encodeURIComponent('Orçamento')}`, {
      token: token2,
    });
    assert.equal(inChatTextSearch.status, 200);
    const inChatTextMsgs = inChatTextSearch.data.messages as Array<{ id: string; content: string }>;
    assert.equal(inChatTextMsgs.length, 1);
    assert.ok(inChatTextMsgs[0].content.includes('Orçamento'));

    const inChatNebulaSearch = await api(`/api/conversations/${searchConvId}/messages?q=nebula`, {
      token: token2,
    });
    assert.equal(inChatNebulaSearch.status, 200);
    const inChatNebulaMsgs = inChatNebulaSearch.data.messages as Array<{ id: string; type: string; mediaName?: string }>;
    assert.equal(inChatNebulaMsgs.length, 1);
    assert.equal(inChatNebulaMsgs[0].mediaName, 'contrato-nebula-v2.pdf');

    const globalSearchText = await api(`/api/search?q=${encodeURIComponent('Orçamento')}`, { token: token2 });
    assert.equal(globalSearchText.status, 200);
    const globalTextMsgs = globalSearchText.data.messages as Array<{
      id: string;
      content: string;
      conversationTitle?: string;
    }>;
    assert.equal(globalTextMsgs.length, 1);
    assert.equal(globalTextMsgs[0].conversationTitle, 'Projeto Orion');

    const globalSearchNebula = await api('/api/search?q=nebula', { token: token2 });
    assert.equal(globalSearchNebula.status, 200);
    const globalNebulaMsgs = globalSearchNebula.data.messages as Array<{
      id: string;
      type: string;
      mediaName?: string;
      conversationTitle?: string;
    }>;
    assert.equal(globalNebulaMsgs.length, 1);
    assert.equal(globalNebulaMsgs[0].mediaName, 'contrato-nebula-v2.pdf');
    assert.equal(globalNebulaMsgs[0].conversationTitle, 'Projeto Orion');

    const settingsPayload = {
      appTheme: 'light',
      accentColor: '#34C759',
      highContrast: true,
      fontScale: 'large',
      reduceMotion: true,
      enterToSend: false,
      saveToGallery: true,
      autoArchiveMuted: true,
      autoDownloadWifi: false,
      autoDownloadMobile: true,
      compressMedia: false,
      lowDataCalls: true,
      pinAutoLockMinutes: 5,
    };
    const patchSettingsRes = await api('/api/settings', {
      method: 'PATCH',
      token: token2,
      body: settingsPayload,
    });
    assert.equal(patchSettingsRes.status, 200);
    const patchedSettings = patchSettingsRes.data.settings as Record<string, unknown>;
    for (const [k, v] of Object.entries(settingsPayload)) {
      assert.equal(patchedSettings[k], v, `Expected patchedSettings.${k} to equal ${String(v)}`);
    }

    const meRes = await api('/api/auth/me', { token: token2 });
    assert.equal(meRes.status, 200);
    const persistedSettings = meRes.data.settings as Record<string, unknown>;
    for (const [k, v] of Object.entries(settingsPayload)) {
      assert.equal(persistedSettings[k], v, `Expected persistedSettings.${k} to equal ${String(v)}`);
    }

    const archiveMuteRes = await api(`/api/conversations/${searchConvId}`, {
      method: 'PATCH',
      token: token2,
      body: { isArchived: true, isMuted: true },
    });
    assert.equal(archiveMuteRes.status, 200);
    assert.equal((archiveMuteRes.data.conversation as { isArchived: boolean }).isArchived, true);
    assert.equal((archiveMuteRes.data.conversation as { isMuted: boolean }).isMuted, true);

    const incomingWhileMutedRes = await api(`/api/conversations/${searchConvId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'text', content: 'Nova mensagem com conversa arquivada e silenciada' },
    });
    assert.equal(incomingWhileMutedRes.status, 201);

    const convAfterMutedMsg = await api(`/api/conversations/${searchConvId}`, { token: token2 });
    assert.equal(convAfterMutedMsg.status, 200);
    assert.equal((convAfterMutedMsg.data.conversation as { isArchived: boolean }).isArchived, true);

    const disableAutoArchiveRes = await api('/api/settings', {
      method: 'PATCH',
      token: token2,
      body: { autoArchiveMuted: false },
    });
    assert.equal(disableAutoArchiveRes.status, 200);

    const incomingAfterDisableRes = await api(`/api/conversations/${searchConvId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'text', content: 'Agora deve desarquivar automaticamente' },
    });
    assert.equal(incomingAfterDisableRes.status, 201);

    const convAfterDisableMsg = await api(`/api/conversations/${searchConvId}`, { token: token2 });
    assert.equal(convAfterDisableMsg.status, 200);
    assert.equal((convAfterDisableMsg.data.conversation as { isArchived: boolean }).isArchived, false);
  });

  it('automatically detects and recovers a corrupt SQLite database file on startup', () => {
    const corruptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inconchat-corrupt-'));
    try {
      const corruptDbPath = path.join(corruptDir, 'corrupt.db');
      const uploadDir = path.join(corruptDir, 'uploads');
      fs.writeFileSync(corruptDbPath, Buffer.from('NOT_A_VALID_SQLITE_DATABASE_HEADER_0000000000000000'));

      const ctx = initDatabase(corruptDbPath, uploadDir);
      try {
        const integrity = ctx.db.pragma('integrity_check') as Array<{ integrity_check: string }>;
        assert.equal(integrity[0]?.integrity_check, 'ok');
        const backupsRoot = path.join(corruptDir, 'backups');
        assert.ok(fs.existsSync(backupsRoot));
      } finally {
        ctx.db.close();
      }
    } finally {
      fs.rmSync(corruptDir, { recursive: true, force: true });
    }
  });

  it('enforces single reaction per message, forwards story reactions to direct chat, supports locked community groups, gallery wallpaper token auth, and new accessibility settings', async () => {
    const reg1 = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'rafael.v2@inconchat.test', displayName: 'Rafael V2', password: 'Password1234' },
    });
    const reg2 = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'sofia.v2@inconchat.test', displayName: 'Sofia V2', password: 'Password1234' },
    });
    assert.equal(reg1.status, 201);
    assert.equal(reg2.status, 201);
    const token1 = String(reg1.data.token);
    const token2 = String(reg2.data.token);
    const user1 = reg1.data.user as { id: string; inconId: string };
    const user2 = reg2.data.user as { id: string; inconId: string };

    // Connect users
    const reqRes = await api('/api/contacts/request', {
      method: 'POST',
      token: token1,
      body: { inconId: user2.inconId },
    });
    assert.equal(reqRes.status, 201);
    await api(`/api/contacts/requests/${reqRes.data.id}/respond`, {
      method: 'POST',
      token: token2,
      body: { action: 'accept' },
    });

    // 1. Strict single reaction per user per message (no swap/removal)
    const chatRes = await api('/api/conversations/direct', {
      method: 'POST',
      token: token1,
      body: { targetUserId: user2.id },
    });
    const convId = (chatRes.data.conversation as { id: string }).id;
    const msgRes = await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'text', content: 'Reaja apenas uma vez!' },
    });
    const msgId = (msgRes.data.message as { id: string }).id;

    const firstReact = await api(`/api/messages/${msgId}/reactions`, {
      method: 'POST',
      token: token2,
      body: { emoji: '❤️' },
    });
    assert.equal(firstReact.status, 200);
    assert.equal((firstReact.data.reactions as Array<{ emoji: string; count: number }>)[0]?.emoji, '❤️');

    const secondReact = await api(`/api/messages/${msgId}/reactions`, {
      method: 'POST',
      token: token2,
      body: { emoji: '🔥' },
    });
    assert.equal(secondReact.status, 400);

    // 2. Story reaction forwards directly to 1:1 chat
    const storyRes = await api('/api/stories', {
      method: 'POST',
      token: token1,
      body: { type: 'text', textContent: 'Novo story para reagir', privacy: 'contacts' },
    });
    assert.equal(storyRes.status, 201);
    const storyId = String(storyRes.data.id);

    const storyReactRes = await api(`/api/stories/${storyId}/react`, {
      method: 'POST',
      token: token2,
      body: { emoji: '😍' },
    });
    assert.equal(storyReactRes.status, 200);
    assert.equal(storyReactRes.data.ok, true);
    assert.equal(storyReactRes.data.conversationId, convId);

    const msgsAfterStoryReact = await api(`/api/conversations/${convId}/messages`, { token: token1 });
    assert.equal(msgsAfterStoryReact.status, 200);
    const msgsList = msgsAfterStoryReact.data.messages as Array<{ content: string; senderId: string }>;
    assert.ok(msgsList.some((m) => m.senderId === user2.id && m.content.includes('Reagiu ao seu story: 😍')));

    // 3. Locked group inside community
    const commRes = await api('/api/communities', {
      method: 'POST',
      token: token1,
      body: { name: 'Comunidade VIP', description: 'Avisos fechados' },
    });
    assert.equal(commRes.status, 201);
    const comm = commRes.data.community as { id: string; inviteCode: string };

    await api(`/api/communities/join/${encodeURIComponent(comm.inviteCode)}`, {
      method: 'POST',
      token: token2,
    });

    const lockedGrpRes = await api('/api/conversations/group', {
      method: 'POST',
      token: token1,
      body: {
        title: 'Anúncios Gerais',
        description: 'Grupo fechado',
        memberIds: [user2.id],
        lockedForAnnouncements: true,
        communityId: comm.id,
      },
    });
    assert.equal(lockedGrpRes.status, 201);
    const lockedGrp = lockedGrpRes.data.conversation as {
      id: string;
      permissions: { sendMessages: string; sendMedia: string };
    };
    assert.equal(lockedGrp.permissions.sendMessages, 'admins');
    assert.equal(lockedGrp.permissions.sendMedia, 'admins');

    // Non-admin Sofia cannot send messages in locked community group
    const sofiaBlocked = await api(`/api/conversations/${lockedGrp.id}/messages`, {
      method: 'POST',
      token: token2,
      body: { type: 'text', content: 'Posso falar?' },
    });
    assert.equal(sofiaBlocked.status, 403);

    const commFetch = await api(`/api/communities/${comm.id}`, { token: token1 });
    assert.equal(commFetch.status, 200);
    const commGroups = (commFetch.data.community as { groups: Array<{ conversationId: string; isLockedForAnnouncements?: boolean }> }).groups;
    const linked = commGroups.find((g) => g.conversationId === lockedGrp.id);
    assert.equal(linked?.isLockedForAnnouncements, true);

    // 4. Gallery wallpaper upload & ?token= CSS URL authentication
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const wallUpload = await api('/api/uploads/inline', {
      method: 'POST',
      token: token1,
      body: { name: 'wallpaper.png', mime: 'image/png', dataBase64: pngBase64, purpose: 'chat' },
    });
    assert.equal(wallUpload.status, 201);
    const wallUrl = String(wallUpload.data.url);

    const saveThemeRes = await api('/api/themes', {
      method: 'PUT',
      token: token1,
      body: { wallpaperType: 'image', wallpaperValue: wallUrl },
    });
    assert.equal(saveThemeRes.status, 200);

    const wallFetchWithQueryToken = await fetch(`${baseUrl}${wallUrl}?token=${encodeURIComponent(token1)}`);
    assert.equal(wallFetchWithQueryToken.status, 200);

    // 5. Accessibility settings persistence (boldText, largeTouchTargets, toggleLabels)
    const accRes = await api('/api/settings', {
      method: 'PATCH',
      token: token1,
      body: { boldText: true, largeTouchTargets: true, toggleLabels: true },
    });
    assert.equal(accRes.status, 200);
    const accSettings = accRes.data.settings as {
      boldText?: boolean;
      largeTouchTargets?: boolean;
      toggleLabels?: boolean;
    };
    assert.equal(accSettings.boldText, true);
    assert.equal(accSettings.largeTouchTargets, true);
    assert.equal(accSettings.toggleLabels, true);
  });

  it('supports polls, community admin promotion, locked channel comments, and realtime WS delivery/call cleanup', async () => {
    const regOwner = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'owner.qa@inconchat.test', displayName: 'Owner QA', password: 'StrongPassword123' },
    });
    const regAdmin = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'admin.qa@inconchat.test', displayName: 'Admin QA', password: 'StrongPassword123' },
    });
    const regMember = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'member.qa@inconchat.test', displayName: 'Member QA', password: 'StrongPassword123' },
    });

    assert.equal(regOwner.status, 201);
    assert.equal(regAdmin.status, 201);
    assert.equal(regMember.status, 201);

    const ownerToken = String(regOwner.data.token);
    const adminToken = String(regAdmin.data.token);
    const memberToken = String(regMember.data.token);
    const ownerUser = regOwner.data.user as { id: string };
    const adminUser = regAdmin.data.user as { id: string };
    const memberUser = regMember.data.user as { id: string };

    // 1. Polls: validation + single & multi-choice voting
    const chatRes = await api('/api/conversations/direct', {
      method: 'POST',
      token: ownerToken,
      body: { targetUserId: memberUser.id },
    });
    assert.ok(chatRes.status === 200 || chatRes.status === 201);
    const directId = (chatRes.data.conversation as { id: string }).id;

    const badPoll = await api(`/api/conversations/${directId}/messages`, {
      method: 'POST',
      token: ownerToken,
      body: {
        type: 'poll',
        poll: { question: 'Enquete invalida', options: ['Unica'] },
      },
    });
    assert.equal(badPoll.status, 400);

    const singlePollRes = await api(`/api/conversations/${directId}/messages`, {
      method: 'POST',
      token: ownerToken,
      body: {
        type: 'poll',
        poll: { question: 'Melhor horario?', options: ['Manha', 'Noite'], allowMultiple: false },
      },
    });
    assert.equal(singlePollRes.status, 201);
    const singlePollId = (singlePollRes.data.message as { id: string }).id;

    const vote0 = await api(`/api/messages/${singlePollId}/poll-vote`, {
      method: 'POST',
      token: memberToken,
      body: { optionId: 'opt_0' },
    });
    assert.equal(vote0.status, 200);
    let parsedSingle = JSON.parse(String((vote0.data.message as { content: string }).content)) as {
      options: Array<{ id: string; voterIds: string[] }>;
    };
    assert.deepEqual(parsedSingle.options[0].voterIds, [memberUser.id]);
    assert.deepEqual(parsedSingle.options[1].voterIds, []);

    const voteSwitch = await api(`/api/messages/${singlePollId}/poll-vote`, {
      method: 'POST',
      token: memberToken,
      body: { optionId: 'opt_1' },
    });
    assert.equal(voteSwitch.status, 200);
    parsedSingle = JSON.parse(String((voteSwitch.data.message as { content: string }).content));
    assert.deepEqual(parsedSingle.options[0].voterIds, []);
    assert.deepEqual(parsedSingle.options[1].voterIds, [memberUser.id]);

    const multiPollRes = await api(`/api/conversations/${directId}/messages`, {
      method: 'POST',
      token: ownerToken,
      body: {
        type: 'poll',
        poll: { question: 'Recursos favoritos', options: ['E2EE', 'Stories', 'Comunidades'], allowMultiple: true },
      },
    });
    assert.equal(multiPollRes.status, 201);
    const multiPollId = (multiPollRes.data.message as { id: string }).id;

    await api(`/api/messages/${multiPollId}/poll-vote`, {
      method: 'POST',
      token: memberToken,
      body: { optionId: 'opt_0' },
    });
    const multiSecond = await api(`/api/messages/${multiPollId}/poll-vote`, {
      method: 'POST',
      token: memberToken,
      body: { optionId: 'opt_2' },
    });
    assert.equal(multiSecond.status, 200);
    const parsedMulti = JSON.parse(String((multiSecond.data.message as { content: string }).content)) as {
      options: Array<{ id: string; voterIds: string[] }>;
    };
    assert.deepEqual(parsedMulti.options[0].voterIds, [memberUser.id]);
    assert.deepEqual(parsedMulti.options[2].voterIds, [memberUser.id]);

    // 2. Community admin promotion, announcements & locked channel member comments
    const commRes = await api('/api/communities', {
      method: 'POST',
      token: ownerToken,
      body: { name: 'Comunidade Rinzler QA', description: 'Canal oficial de testes' },
    });
    assert.equal(commRes.status, 201);
    const comm = commRes.data.community as { id: string; inviteCode: string; announcementConversationId: string };

    await api(`/api/communities/join/${encodeURIComponent(comm.inviteCode)}`, {
      method: 'POST',
      token: adminToken,
    });
    await api(`/api/communities/join/${encodeURIComponent(comm.inviteCode)}`, {
      method: 'POST',
      token: memberToken,
    });

    // Member cannot promote anyone
    const unauthorizedPromote = await api(`/api/communities/${comm.id}/members/${adminUser.id}`, {
      method: 'PATCH',
      token: memberToken,
      body: { role: 'admin' },
    });
    assert.equal(unauthorizedPromote.status, 403);

    // Owner promotes adminUser to admin
    const promoteRes = await api(`/api/communities/${comm.id}/members/${adminUser.id}`, {
      method: 'PATCH',
      token: ownerToken,
      body: { role: 'admin' },
    });
    assert.equal(promoteRes.status, 200);

    // Promoted admin can publish community announcement
    const adminAnnounce = await api(`/api/communities/${comm.id}/announcements`, {
      method: 'POST',
      token: adminToken,
      body: { content: 'Comunicado oficial publicado pelo Admin!' },
    });
    assert.equal(adminAnnounce.status, 201);
    const announceMsgId = (adminAnnounce.data.message as { id: string }).id;

    // Member cannot send top-level message in announcement channel
    const memberTopBlocked = await api(`/api/conversations/${comm.announcementConversationId}/messages`, {
      method: 'POST',
      token: memberToken,
      body: { type: 'text', content: 'Mensagem solta bloqueada' },
    });
    assert.equal(memberTopBlocked.status, 403);

    // Member CAN comment by replying to the root announcement message
    const memberReplyComment = await api(`/api/conversations/${comm.announcementConversationId}/messages`, {
      method: 'POST',
      token: memberToken,
      body: { type: 'text', content: 'Excelente novidade!', replyToId: announceMsgId },
    });
    assert.equal(memberReplyComment.status, 201);

    // Member CAN also comment via /api/messages/:id/comments mural endpoint and react once
    const muralComment = await api(`/api/messages/${announceMsgId}/comments`, {
      method: 'POST',
      token: memberToken,
      body: { content: 'Comentário no mural do anúncio' },
    });
    assert.equal(muralComment.status, 201);

    const reactOnce = await api(`/api/messages/${announceMsgId}/reactions`, {
      method: 'POST',
      token: memberToken,
      body: { emoji: '🔥' },
    });
    assert.equal(reactOnce.status, 200);

    // 3. Realtime WebSocket: ws:ready, offline->online message:delivered, and call:hangup on disconnect
    const wsUrl = baseUrl.replace('http://', 'ws://');
    const ownerWs = new WebSocket(`${wsUrl}/ws?token=${encodeURIComponent(ownerToken)}`);

    const waitForEvent = (
      ws: WebSocket,
      targetType: string,
      predicate?: (payload: Record<string, unknown>) => boolean,
      timeoutMs = 4000
    ) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => {
          ws.off('message', onMessage);
          reject(new Error(`Timeout aguardando evento WS ${targetType}`));
        }, timeoutMs);
        const onMessage = (raw: WebSocket.RawData) => {
          const parsed = JSON.parse(raw.toString()) as { type: string; payload?: Record<string, unknown> };
          if (parsed.type === targetType) {
            const payload = parsed.payload || {};
            if (predicate && !predicate(payload)) return;
            clearTimeout(timer);
            ws.off('message', onMessage);
            resolve(payload);
          }
        };
        ws.on('message', onMessage);
      });

    await waitForEvent(ownerWs, 'ws:ready');

    // Send direct message while memberUser is offline
    const offlineMsgRes = await api(`/api/conversations/${directId}/messages`, {
      method: 'POST',
      token: ownerToken,
      body: { type: 'text', content: 'Mensagem entregue ao conectar WS' },
    });
    assert.equal(offlineMsgRes.status, 201);
    const offlineMsgId = (offlineMsgRes.data.message as { id: string }).id;

    // Start listening on ownerWs before member connects (expect both earlier offline polls and offlineMsgId)
    const pollDeliveredPromise = waitForEvent(
      ownerWs,
      'message:delivered',
      (p) => p.messageId === singlePollId
    );
    const deliveredPromise = waitForEvent(
      ownerWs,
      'message:delivered',
      (p) => p.messageId === offlineMsgId
    );
    const memberWs = new WebSocket(`${wsUrl}/ws?token=${encodeURIComponent(memberToken)}`);
    await waitForEvent(memberWs, 'ws:ready');

    const pollDeliveredPayload = await pollDeliveredPromise;
    assert.equal(pollDeliveredPayload.messageId, singlePollId);

    const deliveredPayload = await deliveredPromise;
    assert.equal(deliveredPayload.messageId, offlineMsgId);
    assert.ok(typeof deliveredPayload.deliveredAt === 'string');

    // Initiate call from ownerWs -> memberWs and force-close ownerWs
    const incomingPromise = waitForEvent(memberWs, 'call:incoming');
    const callId = crypto.randomUUID();
    ownerWs.send(
      JSON.stringify({
        type: 'call:initiate',
        payload: {
          callId,
          targetUserId: memberUser.id,
          callType: 'video',
          conversationId: directId,
        },
      })
    );
    const incomingPayload = await incomingPromise;
    assert.equal(incomingPayload.callId, callId);

    const hangupPromise = waitForEvent(memberWs, 'call:hangup');
    ownerWs.close();
    const hangupPayload = await hangupPromise;
    assert.equal(hangupPayload.callId, callId);
    assert.equal(hangupPayload.reason, 'peer_disconnected');
    assert.equal(hangupPayload.fromUserId, ownerUser.id);

    await new Promise<void>((resolve) => {
      if (memberWs.readyState === WebSocket.CLOSED) {
        resolve();
        return;
      }
      memberWs.once('close', () => resolve());
      memberWs.close();
    });
  });

  it('supports reaction details/edit/delete over WS, timed mute, unread, clear, per-user 1:1 delete, reports, banners, and media center', async () => {
    const reg1 = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'ux1@inconchat.test', displayName: 'Rafael Costa', password: 'StrongPassword123' },
    });
    const reg2 = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'ux2@inconchat.test', displayName: 'Marina Souza', password: 'StrongPassword123' },
    });
    assert.equal(reg1.status, 201);
    assert.equal(reg2.status, 201);

    const token1 = String(reg1.data.token);
    const token2 = String(reg2.data.token);
    const user1 = reg1.data.user as { id: string; inconId: string };
    const user2 = reg2.data.user as { id: string; inconId: string };

    // Upload animated GIF banner for user1 (purpose=banner)
    const gifBytes = Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;', 'binary');
    const bannerForm = new FormData();
    bannerForm.append('file', new Blob([gifBytes], { type: 'image/gif' }), 'banner.gif');
    const bannerUploadRes = await fetch(`${baseUrl}/api/uploads?purpose=banner`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token1}`, 'X-Requested-With': 'INCONCHAT' },
      body: bannerForm,
    });
    assert.equal(bannerUploadRes.status, 201);
    const bannerUploadData = (await bannerUploadRes.json()) as { url: string };
    assert.ok(bannerUploadData.url.startsWith('/api/uploads/'));

    const saveBannerRes = await api('/api/profile', {
      method: 'PATCH',
      token: token1,
      body: { bannerUrl: bannerUploadData.url },
    });
    assert.equal(saveBannerRes.status, 200);
    assert.equal((saveBannerRes.data.user as { bannerUrl: string }).bannerUrl, bannerUploadData.url);

    // Peer can view banner URL when profile is public and authorized
    const peerProfilePublic = await api(`/api/users/${user1.id}/profile`, { token: token2 });
    assert.equal(peerProfilePublic.status, 200);
    assert.equal((peerProfilePublic.data.user as { bannerUrl: string }).bannerUrl, bannerUploadData.url);
    const bannerFetchRes = await fetch(`${baseUrl}${bannerUploadData.url}`, {
      headers: { Authorization: `Bearer ${token2}` },
    });
    assert.equal(bannerFetchRes.status, 200);

    // Private profile visibility hides banner from non-contacts
    const privSettingsRes = await api('/api/settings', {
      method: 'PATCH',
      token: token1,
      body: { profileVisibility: 'private' },
    });
    assert.equal(privSettingsRes.status, 200);
    const peerProfilePrivate = await api(`/api/users/${user1.id}/profile`, { token: token2 });
    assert.equal(peerProfilePrivate.status, 200);
    assert.equal((peerProfilePrivate.data.user as { bannerUrl: string | null }).bannerUrl, null);

    // Direct conversation
    const directRes = await api('/api/conversations/direct', {
      method: 'POST',
      token: token1,
      body: { targetUserId: user2.id },
    });
    assert.equal(directRes.status, 201);
    const convId = (directRes.data.conversation as { id: string }).id;

    // Connect both WS clients to verify realtime reaction sync
    const wsUrl = baseUrl.replace('http://', 'ws://');
    const ws1 = new WebSocket(`${wsUrl}/ws?token=${encodeURIComponent(token1)}`);
    const ws2 = new WebSocket(`${wsUrl}/ws?token=${encodeURIComponent(token2)}`);
    const waitWs = (ws: WebSocket, type: string, pred?: (p: Record<string, unknown>) => boolean) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const t = setTimeout(() => {
          ws.off('message', handler);
          reject(new Error(`Timeout waiting for ${type}`));
        }, 4000);
        const handler = (raw: WebSocket.RawData) => {
          const parsed = JSON.parse(raw.toString()) as { type: string; payload?: Record<string, unknown> };
          if (parsed.type === type) {
            const payload = parsed.payload || {};
            if (pred && !pred(payload)) return;
            clearTimeout(t);
            ws.off('message', handler);
            resolve(payload);
          }
        };
        ws.on('message', handler);
      });

    await Promise.all([waitWs(ws1, 'ws:ready'), waitWs(ws2, 'ws:ready')]);

    const msgRes = await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'text', content: 'Confira nosso link https://inconchat.app e reaja!' },
    });
    assert.equal(msgRes.status, 201);
    const msgId = (msgRes.data.message as { id: string }).id;

    // React (POST), verify reactors list, alter (PUT) & WS sync, then remove (DELETE)
    const reactAdd = await api(`/api/messages/${msgId}/reactions`, {
      method: 'POST',
      token: token2,
      body: { emoji: '👍' },
    });
    assert.equal(reactAdd.status, 200);
    const addReactions = reactAdd.data.reactions as Array<{
      emoji: string;
      count: number;
      reactedByMe: boolean;
      reactors?: Array<{ userId: string; displayName: string }>;
    }>;
    assert.equal(addReactions[0].emoji, '👍');
    assert.equal(addReactions[0].reactors?.[0].userId, user2.id);
    assert.equal(addReactions[0].reactors?.[0].displayName, 'Marina Souza');

    const wsReactionUpdatePromise = waitWs(
      ws1,
      'message:reaction',
      (p) => p.messageId === msgId && Array.isArray(p.reactions) && (p.reactions as Array<{ emoji: string }>)[0]?.emoji === '🔥'
    );
    const reactPut = await api(`/api/messages/${msgId}/reactions`, {
      method: 'PUT',
      token: token2,
      body: { emoji: '🔥' },
    });
    assert.equal(reactPut.status, 200);
    const wsReactionPayload = await wsReactionUpdatePromise;
    const wsReactions = wsReactionPayload.reactions as Array<{ emoji: string; reactedByMe: boolean; reactors?: Array<{ userId: string }> }>;
    assert.equal(wsReactions[0].emoji, '🔥');
    assert.equal(wsReactions[0].reactedByMe, false); // user1 did not react
    assert.equal(wsReactions[0].reactors?.[0].userId, user2.id);

    const reactDel = await api(`/api/messages/${msgId}/reactions`, {
      method: 'DELETE',
      token: token2,
    });
    assert.equal(reactDel.status, 200);
    assert.equal((reactDel.data.reactions as unknown[]).length, 0);

    // Media Center separation (audio, file, link)
    const wavBytes = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x40\x1f\x00\x00\x80\x3e\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00', 'binary');
    const audioForm = new FormData();
    audioForm.append('file', new Blob([wavBytes], { type: 'audio/wav' }), 'nota.wav');
    const audioUp = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token1}`, 'X-Requested-With': 'INCONCHAT' },
      body: audioForm,
    });
    assert.equal(audioUp.status, 201);
    const audioUpData = (await audioUp.json()) as { url: string; mime: string; size: number; name: string };
    await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'audio', content: '', mediaUrl: audioUpData.url, mediaMime: audioUpData.mime, mediaSize: audioUpData.size, mediaName: audioUpData.name },
    });

    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8');
    const pdfForm = new FormData();
    pdfForm.append('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'contrato.pdf');
    const pdfUp = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token1}`, 'X-Requested-With': 'INCONCHAT' },
      body: pdfForm,
    });
    assert.equal(pdfUp.status, 201);
    const pdfUpData = (await pdfUp.json()) as { url: string; mime: string; size: number; name: string };
    await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'file', content: '', mediaUrl: pdfUpData.url, mediaMime: pdfUpData.mime, mediaSize: pdfUpData.size, mediaName: pdfUpData.name },
    });

    const galleryRes = await api(`/api/conversations/${convId}/media`, { token: token2 });
    assert.equal(galleryRes.status, 200);
    assert.equal((galleryRes.data.audios as unknown[]).length, 1);
    assert.equal((galleryRes.data.files as unknown[]).length, 1);
    assert.equal((galleryRes.data.links as unknown[]).length, 1);

    // Timed mute persistence & unread marking
    const futureIso = new Date(Date.now() + 8 * 3600_000).toISOString();
    const muteRes = await api(`/api/conversations/${convId}`, {
      method: 'PATCH',
      token: token2,
      body: { isMuted: true, mutedUntil: futureIso },
    });
    assert.equal(muteRes.status, 200);
    assert.equal((muteRes.data.conversation as { isMuted: boolean }).isMuted, true);
    assert.ok(typeof (muteRes.data.conversation as { mutedUntil: string }).mutedUntil === 'string');

    await api(`/api/conversations/${convId}/read`, { method: 'POST', token: token2 });
    const afterRead = await api('/api/conversations', { token: token2 });
    const convRead = (afterRead.data.conversations as Array<{ id: string; unreadCount: number }>).find((c) => c.id === convId);
    assert.equal(convRead?.unreadCount, 0);

    const unreadBatch = await api('/api/conversations/batch', {
      method: 'POST',
      token: token2,
      body: { conversationIds: [convId], action: 'unread' },
    });
    assert.equal(unreadBatch.status, 200);
    const convForUser2 = (unreadBatch.data.conversations as Array<{ id: string; unreadCount: number }>).find((c) => c.id === convId);
    assert.equal(convForUser2?.unreadCount, 1);

    // User report
    const reportRes = await api('/api/reports', {
      method: 'POST',
      token: token2,
      body: { targetUserId: user1.id, conversationId: convId, reason: 'Spam ou comportamento abusivo', details: 'Teste automatizado' },
    });
    assert.equal(reportRes.status, 201);

    // Per-user 1:1 delete hides ONLY for user2, keeps all messages for user1, and unhides on new message
    const delSelfRes = await api(`/api/conversations/${convId}`, {
      method: 'DELETE',
      token: token2,
    });
    assert.equal(delSelfRes.status, 200);
    assert.equal(delSelfRes.data.scope, 'self');

    const listUser2AfterDel = await api('/api/conversations', { token: token2 });
    assert.equal((listUser2AfterDel.data.conversations as Array<{ id: string }>).some((c) => c.id === convId), false);

    const listUser1AfterDel = await api('/api/conversations', { token: token1 });
    assert.equal((listUser1AfterDel.data.conversations as Array<{ id: string }>).some((c) => c.id === convId), true);
    const msgsUser1 = await api(`/api/conversations/${convId}/messages`, { token: token1 });
    assert.ok((msgsUser1.data.messages as unknown[]).length >= 3);

    // New message from user1 restores conversation for user2 (without old hidden messages)
    await api(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'text', content: 'Nova mensagem após exclusão local' },
    });
    const listUser2Restored = await api('/api/conversations', { token: token2 });
    assert.equal((listUser2Restored.data.conversations as Array<{ id: string }>).some((c) => c.id === convId), true);
    const msgsUser2Restored = await api(`/api/conversations/${convId}/messages`, { token: token2 });
    assert.equal((msgsUser2Restored.data.messages as Array<{ content: string }>).length, 1);
    assert.equal((msgsUser2Restored.data.messages as Array<{ content: string }>)[0].content, 'Nova mensagem após exclusão local');

    // Local clear empties view for caller only
    const clearRes = await api(`/api/conversations/${convId}/clear`, { method: 'POST', token: token2 });
    assert.equal(clearRes.status, 200);
    const msgsUser2Cleared = await api(`/api/conversations/${convId}/messages`, { token: token2 });
    assert.equal((msgsUser2Cleared.data.messages as unknown[]).length, 0);

    ws1.close();
    ws2.close();
  });

  it('enforces group privacy modes, invite expiry/revocation, bans/unbans, non-admin 403, and ownership transfer', async () => {
    const regOwner = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'gowner@inconchat.test', displayName: 'Dono Grupo', password: 'StrongPassword123' },
    });
    const regMember = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'gmember@inconchat.test', displayName: 'Membro Grupo', password: 'StrongPassword123' },
    });
    const regOutsider = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'goutsider@inconchat.test', displayName: 'Visitante Externo', password: 'StrongPassword123' },
    });
    const ownerToken = String(regOwner.data.token);
    const memberToken = String(regMember.data.token);
    const outsiderToken = String(regOutsider.data.token);
    const memberUser = regMember.data.user as { id: string };
    const outsiderUser = regOutsider.data.user as { id: string };

    // 1. Create private group
    const grpRes = await api('/api/conversations/group', {
      method: 'POST',
      token: ownerToken,
      body: {
        title: 'Grupo Privado Beta',
        description: 'Grupo oficial de validação',
        privacy: 'private',
        memberIds: [memberUser.id],
      },
    });
    assert.equal(grpRes.status, 201);
    const grp = grpRes.data.conversation as { id: string; inviteCode: string; privacy: string };
    assert.equal(grp.privacy, 'private');

    // 2. Non-admin member cannot update group privacy or ban users (403)
    const badPatch = await api(`/api/conversations/${grp.id}`, {
      method: 'PATCH',
      token: memberToken,
      body: { privacy: 'public' },
    });
    assert.equal(badPatch.status, 403);

    const badBan = await api(`/api/conversations/${grp.id}/bans`, {
      method: 'POST',
      token: memberToken,
      body: { userId: outsiderUser.id, reason: 'Sem permissao' },
    });
    assert.equal(badBan.status, 403);

    // 3. Private group requires approval when outsider uses invite link (202)
    const pendingJoin = await api(`/api/conversations/join/${grp.inviteCode}`, {
      method: 'POST',
      token: outsiderToken,
    });
    assert.equal(pendingJoin.status, 202);
    assert.equal(pendingJoin.data.pendingApproval, true);

    const reqList = await api(`/api/conversations/${grp.id}/join-requests`, { token: ownerToken });
    assert.equal(reqList.status, 200);
    const reqId = (reqList.data.requests as Array<{ id: string }>)[0].id;
    const approveRes = await api(`/api/conversations/${grp.id}/join-requests/${reqId}/respond`, {
      method: 'POST',
      token: ownerToken,
      body: { action: 'approve' },
    });
    assert.equal(approveRes.status, 200);

    // 4. Owner bans outsider -> outsider is removed and blocked from rejoining (403)
    const banRes = await api(`/api/conversations/${grp.id}/bans`, {
      method: 'POST',
      token: ownerToken,
      body: { userId: outsiderUser.id, reason: 'Violação de regra' },
    });
    assert.equal(banRes.status, 200);

    const bansList = await api(`/api/conversations/${grp.id}/bans`, { token: ownerToken });
    assert.equal(bansList.status, 200);
    assert.equal((bansList.data.bans as Array<{ user: { id: string } }>)[0].user.id, outsiderUser.id);

    const bannedRejoin = await api(`/api/conversations/join/${grp.inviteCode}`, {
      method: 'POST',
      token: outsiderToken,
    });
    assert.equal(bannedRejoin.status, 403);

    // Unban outsider
    const unbanRes = await api(`/api/conversations/${grp.id}/bans/${outsiderUser.id}`, {
      method: 'DELETE',
      token: ownerToken,
    });
    assert.equal(unbanRes.status, 200);

    // 5. Switch to closed -> invite blocked (403), then test expired invite (410) & revoked invite (404)
    await api(`/api/conversations/${grp.id}`, {
      method: 'PATCH',
      token: ownerToken,
      body: { privacy: 'closed' },
    });
    const closedJoin = await api(`/api/conversations/join/${grp.inviteCode}`, {
      method: 'POST',
      token: outsiderToken,
    });
    assert.equal(closedJoin.status, 403);

    await api(`/api/conversations/${grp.id}`, {
      method: 'PATCH',
      token: ownerToken,
      body: { privacy: 'public', inviteExpiresInHours: 1 },
    });
    dbHandle
      .prepare('UPDATE conversations SET invite_expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 60_000).toISOString(), grp.id);
    const expiredJoin = await api(`/api/conversations/join/${grp.inviteCode}`, {
      method: 'POST',
      token: outsiderToken,
    });
    assert.equal(expiredJoin.status, 410);

    await api(`/api/conversations/${grp.id}`, {
      method: 'PATCH',
      token: ownerToken,
      body: { revokeInvite: true },
    });
    const revokedJoin = await api(`/api/conversations/join/${grp.inviteCode}`, {
      method: 'POST',
      token: outsiderToken,
    });
    assert.equal(revokedJoin.status, 404);

    // 6. Transfer ownership from owner -> member
    const transferRes = await api(`/api/conversations/${grp.id}/transfer-owner`, {
      method: 'POST',
      token: ownerToken,
      body: { targetUserId: memberUser.id },
    });
    assert.equal(transferRes.status, 200);
    const updatedConv = transferRes.data.conversation as {
      participants: Array<{ user: { id: string }; role: string }>;
    };
    const newOwnerRole = updatedConv.participants.find((p) => p.user.id === memberUser.id)?.role;
    const oldOwnerRole = updatedConv.participants.find((p) => p.user.id === (regOwner.data.user as { id: string }).id)?.role;
    assert.equal(newOwnerRole, 'owner');
    assert.equal(oldOwnerRole, 'admin');

    // 7. Save group data (title, description update by owner/admin)
    const updateGroupDataRes = await api(`/api/conversations/${grp.id}`, {
      method: 'PATCH',
      token: ownerToken,
      body: {
        title: 'Grupo Privado Atualizado',
        description: 'Nova descrição oficial',
      },
    });
    assert.equal(updateGroupDataRes.status, 200);
    const updatedGroupObj = updateGroupDataRes.data.conversation as { title: string; description: string };
    assert.equal(updatedGroupObj.title, 'Grupo Privado Atualizado');
    assert.equal(updatedGroupObj.description, 'Nova descrição oficial');
  });

  it('Group add participant by INCONID/@username/batch & Cloudflare Pages CORS preflight', async () => {
    const ownerReg = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'grpadd_owner@inconchat.local',
        password: 'Password123!',
        displayName: 'Dono Adição',
        username: 'dono_adicao',
      },
    });
    const peer1Reg = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'grpadd_p1@inconchat.local',
        password: 'Password123!',
        displayName: 'Membro Um',
        username: 'membro_um_grp',
      },
    });
    const peer2Reg = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'grpadd_p2@inconchat.local',
        password: 'Password123!',
        displayName: 'Membro Dois',
        username: 'membro_dois_grp',
      },
    });
    assert.equal(ownerReg.status, 201);
    assert.equal(peer1Reg.status, 201);
    assert.equal(peer2Reg.status, 201);

    const ownerToken = String(ownerReg.data.token);
    const peer1 = peer1Reg.data.user as { id: string; inconId: string; username: string };
    const peer2 = peer2Reg.data.user as { id: string; inconId: string; username: string };

    const grpCreate = await api('/api/conversations/group', {
      method: 'POST',
      token: ownerToken,
      body: { title: 'Grupo Adição Direta', memberIds: [] },
    });
    assert.equal(grpCreate.status, 201);
    const grpId = (grpCreate.data.conversation as { id: string }).id;

    // Add peer1 by INCONID
    const addByIdRes = await api(`/api/conversations/${grpId}/participants`, {
      method: 'POST',
      token: ownerToken,
      body: { identifier: peer1.inconId },
    });
    assert.equal(addByIdRes.status, 200);
    assert.equal(addByIdRes.data.addedCount, 1);

    // Add peer2 via batch userIds
    const addBatchRes = await api(`/api/conversations/${grpId}/participants`, {
      method: 'POST',
      token: ownerToken,
      body: { userIds: [peer2.id] },
    });
    assert.equal(addBatchRes.status, 200);
    assert.equal(addBatchRes.data.addedCount, 1);

    const detailRes = await api(`/api/conversations/${grpId}`, { token: ownerToken });
    assert.equal(detailRes.status, 200);
    const conv = detailRes.data.conversation as { participants: Array<{ user: { id: string } }> };
    assert.ok(conv.participants.some((p) => p.user.id === peer1.id));
    assert.ok(conv.participants.some((p) => p.user.id === peer2.id));

    const msgsRes = await api(`/api/conversations/${grpId}/messages`, { token: ownerToken });
    assert.equal(msgsRes.status, 200);
    const msgs = msgsRes.data.messages as Array<{ type: string; content: string }>;
    assert.ok(msgs.some((m) => m.type === 'system' && m.content.includes('adicionou')));

    // Cloudflare Pages CORS preflight check with X-Device-* headers
    for (const cfOrigin of [
      'https://inconchat.pages.dev',
      'https://inconchat-demo.workers.dev',
      'https://tunnel-test.trycloudflare.com',
    ]) {
      const preflight = await fetch(`${baseUrl}/api/auth/me`, {
        method: 'OPTIONS',
        headers: {
          Origin: cfOrigin,
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers':
            'authorization, content-type, x-device-name, x-device-type, x-device-os, x-device-browser, x-requested-with',
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), cfOrigin);
      const allowedHeaders = (preflight.headers.get('access-control-allow-headers') || '').toLowerCase();
      assert.ok(allowedHeaders.includes('x-device-name'));
      assert.ok(allowedHeaders.includes('x-device-browser'));
    }

    // Cloudflare bundle status and ZIP download endpoint
    const cfStatus = await api('/api/cloudflare/status');
    assert.equal(cfStatus.status, 200);
    assert.equal(cfStatus.data.downloadUrl, '/inconchat-cloudflare-pages.zip');
    assert.equal(cfStatus.data.typescriptFilesFound, 0);
    assert.equal(cfStatus.data.wranglerFilesFound, 0);
    assert.equal(typeof cfStatus.data.directUploadReady, 'boolean');
    assert.match(String(cfStatus.data.backendOrigin), /^https:\/\//);

    // Verify strict zero-TypeScript & zero-Wrangler filtering inside ZIP packager
    const mockDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inconchat-zip-filter-'));
    try {
      fs.writeFileSync(path.join(mockDistDir, 'index.html'), '<!doctype html><html></html>', 'utf8');
      fs.writeFileSync(path.join(mockDistDir, 'bundle.js'), 'console.log("ok");', 'utf8');
      fs.writeFileSync(path.join(mockDistDir, 'bad.ts'), 'export const x: number = 1;', 'utf8');
      fs.writeFileSync(path.join(mockDistDir, 'App.tsx'), 'export function App() { return null; }', 'utf8');
      fs.writeFileSync(path.join(mockDistDir, 'tsconfig.json'), '{}', 'utf8');
      fs.writeFileSync(path.join(mockDistDir, 'wrangler.jsonc'), '{"name":"test"}', 'utf8');
      fs.writeFileSync(path.join(mockDistDir, 'capacitor.config.ts'), 'export default {};', 'utf8');
      fs.writeFileSync(path.join(mockDistDir, '.gitignore'), 'node_modules', 'utf8');

      const zipResult = createZipBufferFromDirectory(mockDistDir);
      assert.equal(zipResult.fileCount, 2);
      assert.equal(zipResult.typescriptFilesFound, 0);
      assert.equal(zipResult.wranglerFilesFound, 0);
      const zipAscii = zipResult.buffer.toString('latin1');
      assert.ok(zipAscii.includes('index.html'));
      assert.ok(zipAscii.includes('bundle.js'));
      assert.ok(!zipAscii.includes('bad.ts'));
      assert.ok(!zipAscii.includes('App.tsx'));
      assert.ok(!zipAscii.includes('tsconfig.json'));
      assert.ok(!zipAscii.includes('wrangler.jsonc'));
      assert.ok(!zipAscii.includes('capacitor.config.ts'));
      assert.ok(!zipAscii.includes('.gitignore'));
    } finally {
      fs.rmSync(mockDistDir, { recursive: true, force: true });
    }

    const cfZipRes = await fetch(`${baseUrl}/inconchat-cloudflare-pages.zip`);
    assert.equal(cfZipRes.status, 200);
    assert.match(cfZipRes.headers.get('content-type') || '', /zip/i);
    assert.match(cfZipRes.headers.get('cache-control') || '', /no-store/i);
    const zipBytes = new Uint8Array(await cfZipRes.arrayBuffer());
    assert.ok(zipBytes.length > 100);
    assert.equal(zipBytes[0], 0x50); // 'P'
    assert.equal(zipBytes[1], 0x4b); // 'K'

    // Owner-only protection on Cloudflare rebuild & profile isOwner flag
    const ownerMeRes = await api('/api/auth/me', { token: ownerToken });
    assert.equal(ownerMeRes.status, 200);
    assert.equal((ownerMeRes.data.user as { isOwner?: boolean }).isOwner, false);

    const unauthRebuild = await api('/api/cloudflare/rebuild', { method: 'POST' });
    assert.equal(unauthRebuild.status, 401);

    const nonOwnerRebuild = await api('/api/cloudflare/rebuild', { method: 'POST', token: ownerToken });
    assert.equal(nonOwnerRebuild.status, 403);

    const regAppOwner = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'dhcarlinfull@gmail.com',
        displayName: 'Rinzler',
        password: 'OwnerPass!1234',
      },
    });
    assert.equal(regAppOwner.status, 201);
    assert.equal((regAppOwner.data.user as { isOwner?: boolean }).isOwner, true);
  });
});

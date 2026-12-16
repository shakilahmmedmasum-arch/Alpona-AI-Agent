import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ChatMessage, Conversation, MessageAttachment } from '../shared/types.js';
import { addWebhookLog, getStore, saveStore, UPLOAD_DIR } from './store.js';
import { runAIConversationTurn, type AIMediaInput } from './aiEngine.js';

const GRAPH_BASE = 'https://graph.facebook.com/v21.0';

export function verifyMetaWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  const db = getStore();
  const appSecret = db.integrations.metaAppSecret || process.env.META_APP_SECRET || '';
  if (!appSecret) {
    return false;
  }
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const receivedHex = signatureHeader.slice('sha256='.length).trim();
  const expectedHex = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');

  const receivedBuf = Buffer.from(receivedHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (receivedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(receivedBuf, expectedBuf);
}

export async function dispatchOutboundPlatformMessage(
  conversation: Conversation,
  message: ChatMessage,
  publicBaseUrl: string
): Promise<{ sent: boolean; error?: string }> {
  const db = getStore();
  const integ = db.integrations;

  const resolveAbsoluteUrl = (url: string): string => {
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    const base = (process.env.APP_URL || publicBaseUrl || '').replace(/\/+$/, '');
    return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
  };

  if (conversation.platform === 'messenger') {
    const token = integ.messengerAccessToken || process.env.META_PAGE_ACCESS_TOKEN;
    if (!token || !integ.messengerConnected) {
      return { sent: false, error: 'মেসেঞ্জার পেজ অ্যাক্সেস টোকেন সংযুক্ত নয়।' };
    }

    try {
      const textRes = await fetch(`${GRAPH_BASE}/me/messages?access_token=${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: { id: conversation.externalUserId },
          messaging_type: 'RESPONSE',
          message: { text: message.text },
        }),
      });
      if (!textRes.ok) {
        const errBody = await textRes.text();
        addWebhookLog({
          platform: 'messenger',
          eventType: 'send_text_failed',
          message: `Messenger API error (${textRes.status})`,
          details: errBody,
        });
        return { sent: false, error: errBody };
      }

      if (message.attachments && message.attachments.length > 0) {
        for (const att of message.attachments) {
          if (att.type === 'image') {
            await fetch(`${GRAPH_BASE}/me/messages?access_token=${encodeURIComponent(token)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                recipient: { id: conversation.externalUserId },
                messaging_type: 'RESPONSE',
                message: {
                  attachment: {
                    type: 'image',
                    payload: {
                      url: resolveAbsoluteUrl(att.url),
                      is_reusable: true,
                    },
                  },
                },
              }),
            });
          }
        }
      }
      return { sent: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addWebhookLog({
        platform: 'messenger',
        eventType: 'send_exception',
        message: msg,
      });
      return { sent: false, error: msg };
    }
  }

  if (conversation.platform === 'whatsapp') {
    const token = integ.whatsappAccessToken || process.env.WHATSAPP_ACCESS_TOKEN;
    const phoneNumberId = integ.whatsappPhoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID;
    if (!token || !phoneNumberId || !integ.whatsappConnected) {
      return { sent: false, error: 'হোয়াটসঅ্যাপ ক্লাউড এপিআই ক্রেডেনশিয়াল সংযুক্ত নয়।' };
    }

    try {
      const textRes = await fetch(`${GRAPH_BASE}/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: conversation.externalUserId,
          type: 'text',
          text: { body: message.text },
        }),
      });
      if (!textRes.ok) {
        const errBody = await textRes.text();
        addWebhookLog({
          platform: 'whatsapp',
          eventType: 'send_text_failed',
          message: `WhatsApp Cloud API error (${textRes.status})`,
          details: errBody,
        });
        return { sent: false, error: errBody };
      }

      if (message.attachments && message.attachments.length > 0) {
        for (const att of message.attachments) {
          if (att.type === 'image') {
            await fetch(`${GRAPH_BASE}/${encodeURIComponent(phoneNumberId)}/messages`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                messaging_product: 'whatsapp',
                to: conversation.externalUserId,
                type: 'image',
                image: {
                  link: resolveAbsoluteUrl(att.url),
                  caption: att.caption || '',
                },
              }),
            });
          }
        }
      }
      return { sent: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addWebhookLog({
        platform: 'whatsapp',
        eventType: 'send_exception',
        message: msg,
      });
      return { sent: false, error: msg };
    }
  }

  return { sent: true };
}

async function downloadInboundMedia(
  url: string,
  authToken?: string
): Promise<{ mimeType: string; dataBase64: string; localUrl?: string } | null> {
  try {
    const res = await fetch(url, {
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
    });
    if (!res.ok) return null;
    const mimeType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > 10 * 1024 * 1024) return null;

    let localUrl: string | undefined;
    if (mimeType.startsWith('image/')) {
      const extMap: Record<string, string> = {
        'image/jpeg': '.jpg',
        'image/jpg': '.jpg',
        'image/png': '.png',
        'image/webp': '.webp',
        'image/gif': '.gif',
      };
      const ext = extMap[mimeType] || '.jpg';
      const fname = `in_${Date.now()}_${crypto.randomUUID().slice(0, 8)}${ext}`;
      getStore();
      fs.writeFileSync(path.resolve(UPLOAD_DIR, fname), buf);
      localUrl = `/api/media/${fname}`;
    }
    return { mimeType, dataBase64: buf.toString('base64'), localUrl };
  } catch {
    return null;
  }
}

export async function processMetaWebhookPayload(
  payload: Record<string, unknown>,
  publicBaseUrl: string
): Promise<void> {
  const db = getStore();
  const objectType = payload.object;

  if (objectType === 'page' && Array.isArray(payload.entry)) {
    for (const entry of payload.entry as Array<Record<string, unknown>>) {
      const messagingEvents = Array.isArray(entry.messaging)
        ? (entry.messaging as Array<Record<string, unknown>>)
        : [];
      for (const ev of messagingEvents) {
        const sender = ev.sender as Record<string, unknown> | undefined;
        const message = ev.message as Record<string, unknown> | undefined;
        if (message?.is_echo === true) continue;
        const mid = typeof message?.mid === 'string' ? message.mid : undefined;
        const rawText = typeof message?.text === 'string' ? message.text.trim() : '';
        const rawAttachments = Array.isArray(message?.attachments)
          ? (message?.attachments as Array<Record<string, unknown>>)
          : [];
        const senderId = typeof sender?.id === 'string' ? sender.id : '';

        if (!senderId || (!rawText && rawAttachments.length === 0)) continue;
        if (mid && db.processedWebhookEventIds.includes(mid)) {
          continue; // Deduplicate repeated webhook deliveries
        }
        if (mid) {
          db.processedWebhookEventIds.push(mid);
          if (db.processedWebhookEventIds.length > 2000) {
            db.processedWebhookEventIds = db.processedWebhookEventIds.slice(-1000);
          }
        }

        const msgAttachments: MessageAttachment[] = [];
        const aiMedia: AIMediaInput = { images: [] };

        for (const att of rawAttachments.slice(0, 10)) {
          const attType = typeof att.type === 'string' ? att.type : '';
          const attPayload = att.payload as Record<string, unknown> | undefined;
          const attUrl = typeof attPayload?.url === 'string' ? attPayload.url : '';
          if (!attUrl) continue;
          if (attType === 'image') {
            const downloaded = await downloadInboundMedia(attUrl);
            if (downloaded) {
              aiMedia.images?.push({
                mimeType: downloaded.mimeType,
                dataBase64: downloaded.dataBase64,
              });
              msgAttachments.push({
                type: 'image',
                url: downloaded.localUrl || attUrl,
                caption: 'ক্রেতার পাঠানো ছবি',
              });
            }
          } else if (attType === 'audio' && !aiMedia.audio) {
            const downloaded = await downloadInboundMedia(attUrl);
            if (downloaded) {
              aiMedia.audio = {
                mimeType: downloaded.mimeType,
                dataBase64: downloaded.dataBase64,
              };
              msgAttachments.push({
                type: 'audio',
                url: attUrl,
                caption: 'ভয়েস মেসেজ',
              });
            }
          }
        }

        const text =
          rawText ||
          (msgAttachments.some((a) => a.type === 'image')
            ? `📷 ক্রেতা ${msgAttachments.filter((a) => a.type === 'image').length}টি ছবি পাঠিয়েছেন`
            : '🎤 ভয়েস মেসেজ পাঠিয়েছেন');

        let conv = db.conversations.find(
          (c) => c.platform === 'messenger' && c.externalUserId === senderId
        );
        const now = new Date().toISOString();
        if (!conv) {
          conv = {
            id: `conv_msg_${crypto.randomUUID().slice(0, 8)}`,
            platform: 'messenger',
            externalUserId: senderId,
            customerName: `মেসেঞ্জার ক্রেতা (${senderId.slice(-4)})`,
            customerHandle: senderId,
            aiEnabled: db.settings.aiGlobalEnabled,
            unreadCount: 1,
            lastMessageText: text,
            lastMessageAt: now,
            aiState: { selectedDesignIds: [], selectedDesignLabels: [] },
            messages: [],
          };
          db.conversations.unshift(conv);
        } else {
          conv.unreadCount += 1;
          conv.lastMessageText = text;
          conv.lastMessageAt = now;
        }

        conv.messages.push({
          id: mid || `msg_${crypto.randomUUID().slice(0, 8)}`,
          conversationId: conv.id,
          sender: 'customer',
          text,
          attachments: msgAttachments.length > 0 ? msgAttachments : undefined,
          timestamp: now,
        });
        saveStore(db);

        if (db.settings.aiGlobalEnabled && conv.aiEnabled) {
          try {
            const turn = await runAIConversationTurn(conv.id, text, aiMedia);
            const outbound = turn.sentMessages.length > 0 ? turn.sentMessages : [turn.replyMessage];
            for (const outMsg of outbound) {
              await dispatchOutboundPlatformMessage(conv, outMsg, publicBaseUrl);
            }
          } catch (aiErr) {
            addWebhookLog({
              platform: 'messenger',
              eventType: 'ai_turn_error',
              message: aiErr instanceof Error ? aiErr.message : String(aiErr),
            });
          }
        }
      }
    }
  }

  if (objectType === 'whatsapp_business_account' && Array.isArray(payload.entry)) {
    for (const entry of payload.entry as Array<Record<string, unknown>>) {
      const changes = Array.isArray(entry.changes)
        ? (entry.changes as Array<Record<string, unknown>>)
        : [];
      for (const ch of changes) {
        const value = ch.value as Record<string, unknown> | undefined;
        const contacts = Array.isArray(value?.contacts)
          ? (value?.contacts as Array<Record<string, unknown>>)
          : [];
        const messages = Array.isArray(value?.messages)
          ? (value?.messages as Array<Record<string, unknown>>)
          : [];

        for (const msg of messages) {
          const msgId = typeof msg.id === 'string' ? msg.id : undefined;
          const from = typeof msg.from === 'string' ? msg.from : '';
          const msgType = typeof msg.type === 'string' ? msg.type : '';
          const textObj = msg.text as Record<string, unknown> | undefined;
          const imageObj = msg.image as Record<string, unknown> | undefined;
          const audioObj = msg.audio as Record<string, unknown> | undefined;

          const waToken = db.integrations.whatsappAccessToken || process.env.WHATSAPP_ACCESS_TOKEN || '';
          let rawText = msgType === 'text' && typeof textObj?.body === 'string' ? textObj.body.trim() : '';
          const msgAttachments: MessageAttachment[] = [];
          const aiMedia: AIMediaInput = { images: [] };

          if (msgType === 'image' && typeof imageObj?.id === 'string') {
            rawText = typeof imageObj.caption === 'string' ? imageObj.caption.trim() : '';
            if (waToken) {
              try {
                const metaRes = await fetch(`${GRAPH_BASE}/${encodeURIComponent(imageObj.id)}`, {
                  headers: { Authorization: `Bearer ${waToken}` },
                });
                const metaData = (await metaRes.json()) as { url?: string };
                if (metaData.url) {
                  const downloaded = await downloadInboundMedia(metaData.url, waToken);
                  if (downloaded) {
                    aiMedia.images?.push({
                      mimeType: downloaded.mimeType,
                      dataBase64: downloaded.dataBase64,
                    });
                    if (downloaded.localUrl) {
                      msgAttachments.push({
                        type: 'image',
                        url: downloaded.localUrl,
                        caption: rawText || 'ক্রেতার পাঠানো ছবি',
                      });
                    }
                  }
                }
              } catch {
                // Continue gracefully
              }
            }
          } else if (msgType === 'audio' && typeof audioObj?.id === 'string' && waToken) {
            try {
              const metaRes = await fetch(`${GRAPH_BASE}/${encodeURIComponent(audioObj.id)}`, {
                headers: { Authorization: `Bearer ${waToken}` },
              });
              const metaData = (await metaRes.json()) as { url?: string };
              if (metaData.url) {
                const downloaded = await downloadInboundMedia(metaData.url, waToken);
                if (downloaded) {
                  aiMedia.audio = {
                    mimeType: downloaded.mimeType,
                    dataBase64: downloaded.dataBase64,
                  };
                  msgAttachments.push({
                    type: 'audio',
                    url: '',
                    caption: 'ভয়েস মেসেজ',
                  });
                }
              }
            } catch {
              // Continue gracefully
            }
          }

          const hasMedia = msgAttachments.length > 0 || (aiMedia.images?.length || 0) > 0 || Boolean(aiMedia.audio);
          if (!from || (!rawText && !hasMedia)) continue;
          if (msgId && db.processedWebhookEventIds.includes(msgId)) {
            continue;
          }
          if (msgId) {
            db.processedWebhookEventIds.push(msgId);
            if (db.processedWebhookEventIds.length > 2000) {
              db.processedWebhookEventIds = db.processedWebhookEventIds.slice(-1000);
            }
          }

          const text =
            rawText ||
            (msgType === 'image' ? '📷 ক্রেতা পছন্দের ছবি পাঠিয়েছেন' : '🎤 ভয়েস মেসেজ পাঠিয়েছেন');

          const contactProfile = contacts.find((c) => c.wa_id === from)?.profile as
            | Record<string, unknown>
            | undefined;
          const profileName =
            typeof contactProfile?.name === 'string' ? contactProfile.name : undefined;

          let conv = db.conversations.find(
            (c) => c.platform === 'whatsapp' && c.externalUserId === from
          );
          const now = new Date().toISOString();
          if (!conv) {
            conv = {
              id: `conv_wa_${crypto.randomUUID().slice(0, 8)}`,
              platform: 'whatsapp',
              externalUserId: from,
              customerName: profileName || `+${from}`,
              customerPhone: from,
              customerHandle: `+${from}`,
              aiEnabled: db.settings.aiGlobalEnabled,
              unreadCount: 1,
              lastMessageText: text,
              lastMessageAt: now,
              aiState: {
                selectedDesignIds: [],
                selectedDesignLabels: [],
                customerName: profileName,
                customerPhone: from,
              },
              messages: [],
            };
            db.conversations.unshift(conv);
          } else {
            conv.unreadCount += 1;
            conv.lastMessageText = text;
            conv.lastMessageAt = now;
            if (profileName && conv.customerName.startsWith('+')) {
              conv.customerName = profileName;
            }
          }

          conv.messages.push({
            id: msgId || `msg_${crypto.randomUUID().slice(0, 8)}`,
            conversationId: conv.id,
            sender: 'customer',
            text,
            attachments: msgAttachments.length > 0 ? msgAttachments : undefined,
            timestamp: now,
          });
          saveStore(db);

          if (db.settings.aiGlobalEnabled && conv.aiEnabled) {
            try {
              const turn = await runAIConversationTurn(conv.id, text, aiMedia);
              const outbound = turn.sentMessages.length > 0 ? turn.sentMessages : [turn.replyMessage];
              for (const outMsg of outbound) {
                await dispatchOutboundPlatformMessage(conv, outMsg, publicBaseUrl);
              }
            } catch (aiErr) {
              addWebhookLog({
                platform: 'whatsapp',
                eventType: 'ai_turn_error',
                message: aiErr instanceof Error ? aiErr.message : String(aiErr),
              });
            }
          }
        }
      }
    }
  }
}

export async function testMetaConnections(): Promise<{
  messenger: { connected: boolean; message: string; pageName?: string };
  whatsapp: { connected: boolean; message: string; displayPhone?: string };
}> {
  const db = getStore();
  const integ = db.integrations;
  const msgToken = integ.messengerAccessToken || process.env.META_PAGE_ACCESS_TOKEN || '';
  const waToken = integ.whatsappAccessToken || process.env.WHATSAPP_ACCESS_TOKEN || '';
  const waPhoneId = integ.whatsappPhoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID || '';

  let messengerResult: { connected: boolean; message: string; pageName?: string } = {
    connected: false,
    message: 'Page Access Token কনফিগার করা হয়নি।',
  };

  if (msgToken) {
    try {
      const res = await fetch(`${GRAPH_BASE}/me?fields=id,name&access_token=${encodeURIComponent(msgToken)}`);
      const data = (await res.json()) as { id?: string; name?: string; error?: { message?: string } };
      if (res.ok && data.id) {
        integ.messengerConnected = true;
        integ.messengerPageId = data.id;
        integ.messengerPageName = data.name || '';
        messengerResult = {
          connected: true,
          message: `সংযুক্ত: ${data.name || data.id}`,
          pageName: data.name,
        };
      } else {
        integ.messengerConnected = false;
        const errMsg = data.error?.message || `HTTP ${res.status}`;
        messengerResult = { connected: false, message: `যাচাই ব্যর্থ: ${errMsg}` };
        addWebhookLog({
          platform: 'messenger',
          eventType: 'connection_test_failed',
          message: errMsg,
        });
      }
    } catch (err) {
      integ.messengerConnected = false;
      const errMsg = err instanceof Error ? err.message : String(err);
      messengerResult = { connected: false, message: `নেটওয়ার্ক ত্রুটি: ${errMsg}` };
      addWebhookLog({
        platform: 'messenger',
        eventType: 'connection_test_exception',
        message: errMsg,
      });
    }
  } else {
    integ.messengerConnected = false;
  }

  let whatsappResult: { connected: boolean; message: string; displayPhone?: string } = {
    connected: false,
    message: 'Phone Number ID অথবা Access Token কনফিগার করা হয়নি।',
  };

  if (waToken && waPhoneId) {
    try {
      const res = await fetch(
        `${GRAPH_BASE}/${encodeURIComponent(waPhoneId)}?fields=display_phone_number,verified_name`,
        {
          headers: { Authorization: `Bearer ${waToken}` },
        }
      );
      const data = (await res.json()) as {
        display_phone_number?: string;
        verified_name?: string;
        error?: { message?: string };
      };
      if (res.ok && data.display_phone_number) {
        integ.whatsappConnected = true;
        integ.whatsappDisplayPhone = data.display_phone_number;
        whatsappResult = {
          connected: true,
          message: `সংযুক্ত: ${data.verified_name || ''} (${data.display_phone_number})`,
          displayPhone: data.display_phone_number,
        };
      } else {
        integ.whatsappConnected = false;
        const errMsg = data.error?.message || `HTTP ${res.status}`;
        whatsappResult = { connected: false, message: `যাচাই ব্যর্থ: ${errMsg}` };
        addWebhookLog({
          platform: 'whatsapp',
          eventType: 'connection_test_failed',
          message: errMsg,
        });
      }
    } catch (err) {
      integ.whatsappConnected = false;
      const errMsg = err instanceof Error ? err.message : String(err);
      whatsappResult = { connected: false, message: `নেটওয়ার্ক ত্রুটি: ${errMsg}` };
      addWebhookLog({
        platform: 'whatsapp',
        eventType: 'connection_test_exception',
        message: errMsg,
      });
    }
  } else {
    integ.whatsappConnected = false;
  }

  integ.lastTestedAt = new Date().toISOString();
  integ.lastTestMessage = `Messenger: ${messengerResult.message} | WhatsApp: ${whatsappResult.message}`;
  saveStore(db);

  return { messenger: messengerResult, whatsapp: whatsappResult };
}

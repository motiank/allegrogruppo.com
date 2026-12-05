// Legal documents in Drive (the legal writer, owner 2026-12-05: "prepare legal documents — Word / PDF"): the writer's Markdown becomes a
// GOOGLE DOC in the owner's Drive folder (the same folder and the same Google login as the sheets, services/sheets.js), replaced in
// place on every turn of the work on it (same id, same link). Word and PDF are exported from that Doc on demand (the chat's buttons go
// through joya-hq: GET /joya/ai/requests/:id/document.docx|pdf). The current text of the Doc (the owner may also edit it by hand in Google
// Docs) is read back as plain text for the next turn of the dialogue with the writer.
import { Readable } from 'stream';
import { google } from 'googleapis';
import { sheetSettings, sheetsUnavailable, driveAuth } from './sheets.js';
import { documentHtml, documentName } from '../../lib/docHtml.js';

const GDOC = 'application/vnd.google-apps.document';
const KEY_PROP = 'joyaDoc'; // appProperties key: the request (and so the chat) the document belongs to
export const DOC_FORMATS = {
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' },
  pdf: { mime: 'application/pdf', ext: 'pdf' },
  txt: { mime: 'text/plain', ext: 'txt' },
};

const unavailable = () => {
  const why = sheetsUnavailable();
  if (why) throw Object.assign(new Error(why), { code: 'FILE_UNAVAILABLE' });
};
const drive = () => google.drive({ version: 'v3', auth: driveAuth() });

/**
 * Create or replace the Google Doc of a key with this Markdown → { id, url, name, title, created }. The key is the first request's id
 * (the whole dialogue on one document keeps the same Doc). An existing `id` is updated directly (no search).
 */
export async function upsertDriveDoc({ key, id = null, title, markdown }) {
  unavailable();
  const d = drive();
  const html = documentHtml({ title, markdown });
  const media = { mimeType: 'text/html', body: Readable.from([Buffer.from(html, 'utf8')]) };
  let existing = id ? { id } : null;
  if (!existing && key) {
    const found = await d.files.list({ q: `appProperties has { key='${KEY_PROP}' and value='${String(key).replace(/'/g, '')}' } and trashed = false`, fields: 'files(id,name,webViewLink)', pageSize: 5 });
    existing = found.data.files?.[0] || null;
  }
  const name = documentName(title);
  if (existing) {
    try {
      const r = await d.files.update({ fileId: existing.id, requestBody: { name }, media, fields: 'id,name,webViewLink' });
      return { id: r.data.id, url: r.data.webViewLink, name: r.data.name, title, created: false };
    } catch (e) {
      if (!id || e?.code !== 404) throw e; // the Doc the request remembers was deleted: make a new one
    }
  }
  const r = await d.files.create({ requestBody: { name, mimeType: GDOC, parents: [sheetSettings().folder], appProperties: { [KEY_PROP]: String(key) } }, media, fields: 'id,name,webViewLink' });
  return { id: r.data.id, url: r.data.webViewLink, name: r.data.name, title, created: true };
}

/** The Doc's current content as plain text (what the owner sees, hand edits included). */
export async function readDriveDocText(id) {
  unavailable();
  const r = await drive().files.export({ fileId: id, mimeType: 'text/plain' }, { responseType: 'text' });
  return String(r.data || '').replace(/^﻿/, '');
}

/** The Doc exported as Word or PDF: { buffer, mime, ext }. */
export async function exportDriveDoc(id, format = 'docx') {
  unavailable();
  const f = DOC_FORMATS[format];
  if (!f) throw Object.assign(new Error('unknown format'), { code: 'BAD_REQUEST' });
  const r = await drive().files.export({ fileId: id, mimeType: f.mime }, { responseType: 'arraybuffer' });
  return { buffer: Buffer.from(r.data), mime: f.mime, ext: f.ext };
}

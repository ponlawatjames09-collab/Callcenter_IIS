import crypto from 'crypto';

export const SHEET_CONFIG = {
  spreadsheetId:
    process.env.GOOGLE_SHEET_ID || '19c9vJhO4qMdCP1O7rwWP_aUZyTqQrTwnzWWxtH7zDdE',
  spreadsheetName: 'All QR Code Service',
  sheetName: process.env.GOOGLE_SHEET_NAME || 'CM Record Warranty',
};

export const DRIVE_CONFIG = {
  folderId:
    process.env.GOOGLE_DRIVE_FOLDER_ID || '1D63gZYe2e5NYI1JkXLZcOq9b97LPyRVF',
  folderName: 'SmartService_Images',
};

export const DEFAULT_GAS_WEB_APP_URL =
  process.env.GAS_WEB_APP_URL ||
  'https://script.google.com/macros/s/AKfycbxmzPyqlBnvMAWjehte1sGqBzqijceiMlG_t2TiSvRIDX3mSilvtapIB__qhOd4RiBo/exec';

function cleanBase64Data(raw) {
  return String(raw || '')
    .replace(/^data:[^;]+;base64,/, '')
    .replace(/\s+/g, '');
}

function normalizeImageFile(imageFile) {
  if (!imageFile || !imageFile.data) {
    return null;
  }
  const cleanData = cleanBase64Data(imageFile.data);
  if (!cleanData) {
    return null;
  }
  return {
    name: String(imageFile.name || 'repair-image.jpg').trim(),
    type: String(imageFile.type || 'image/jpeg').trim(),
    data: cleanData,
  };
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function getServiceAccountCredentials() {
  if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    try {
      const parsed = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
      if (parsed.client_email && parsed.private_key) {
        return {
          clientEmail: parsed.client_email,
          privateKey: parsed.private_key.replace(/\\n/g, '\n'),
        };
      }
    } catch {
      throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON รูปแบบไม่ถูกต้อง');
    }
  }

  if (process.env.GOOGLE_CLIENT_EMAIL && process.env.GOOGLE_PRIVATE_KEY) {
    return {
      clientEmail: process.env.GOOGLE_CLIENT_EMAIL,
      privateKey: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    };
  }

  return null;
}

async function getGoogleAccessToken(credentials) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: credentials.clientEmail,
      scope: [
        'https://www.googleapis.com/auth/spreadsheets',
        'https://www.googleapis.com/auth/drive',
      ].join(' '),
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  );

  const signatureInput = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signatureInput);
  signer.end();
  const signature = signer
    .sign(credentials.privateKey)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const jwt = `${signatureInput}.${signature}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      tokenData.error_description || tokenData.error || 'ไม่สามารถยืนยันตัวตน Google API ได้'
    );
  }

  return tokenData.access_token;
}

async function uploadImageToGoogleDrive(imageFile, accessToken, payload, credentials) {
  const normalized = normalizeImageFile(imageFile);
  if (!normalized) {
    return '';
  }

  const folderId = payload.driveFolderId || payload.folderId || DRIVE_CONFIG.folderId;
  const contentType = normalized.type;
  const safeSerial = String(payload.serialNumber || 'repair')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const uploadFileName = `${safeSerial}_${timestamp}_${normalized.name}`;

  const metadata = {
    name: uploadFileName,
    parents: [folderId],
    mimeType: contentType,
  };

  const boundary = `SmartServiceBoundary${crypto.randomUUID().replace(/-/g, '')}`;
  const preamble = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
      metadata
    )}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
    'utf8'
  );
  const fileBuffer = Buffer.from(normalized.data, 'base64');
  const epilogue = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const multipartBody = Buffer.concat([preamble, fileBuffer, epilogue]);

  const uploadRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(multipartBody.length),
      },
      body: multipartBody,
    }
  );

  const uploadText = await uploadRes.text();
  let uploadData;
  try {
    uploadData = JSON.parse(uploadText);
  } catch {
    throw new Error(
      `Google Drive ตอบกลับไม่ถูกต้อง (HTTP ${uploadRes.status})`
    );
  }

  if (!uploadRes.ok || !uploadData.id) {
    const apiErr = uploadData?.error?.message || '';
    if (uploadRes.status === 403 || uploadRes.status === 404) {
      throw new Error(
        `ไม่สามารถอัปโหลดรูปเข้าโฟลเดอร์ "${DRIVE_CONFIG.folderName}" (${folderId}) ได้ กรุณาแชร์โฟลเดอร์นี้แบบ Editor ให้ ${credentials.clientEmail} (${apiErr})`
      );
    }
    throw new Error(
      apiErr ||
        `ไม่สามารถอัปโหลดรูปภาพไปยังโฟลเดอร์ "${DRIVE_CONFIG.folderName}" (${folderId}) ได้`
    );
  }

  try {
    await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        uploadData.id
      )}/permissions?supportsAllDrives=true`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ role: 'reader', type: 'anyone' }),
      }
    );
  } catch {
    // ใช้ลิงก์ไฟล์จาก Drive ตามสิทธิ์ที่มีอยู่
  }

  return uploadData.webViewLink || `https://drive.google.com/file/d/${uploadData.id}/view`;
}

function buildRepairNotificationMessage(payload, imageUrl) {
  return [
    '📢 แจ้งซ่อมใหม่ (Smart Service)',
    `🏥 โรงพยาบาล: ${payload.hospital || '-'}`,
    `👤 ผู้แจ้ง: ${payload.contactName || '-'}`,
    `📞 เบอร์โทร: ${payload.contactPhone || '-'}`,
    `🛠 อุปกรณ์/รุ่น: ${payload.equipment || '-'}`,
    `🔢 Serial Number: ${payload.serialNumber || '-'}`,
    `📆 วันที่ติดตั้ง (IB Date): ${payload.ibdate || '-'}`,
    `🛡 วันหมดประกัน (Expiry Date): ${payload.expirydate || '-'}`,
    `⚠️ อาการเสีย: ${payload.problem || '-'}`,
    `📅 วันที่แจ้ง: ${payload.reportDate || '-'}`,
    `👨‍🔧 วิศวกรรับผิดชอบ: ${payload.engineer ? payload.engineer : '-'}`,
    `🖼 ดูรูปภาพ: ${imageUrl || 'ไม่มีรูปภาพประกอบ'}`,
  ].join('\n');
}

async function sendLineNotification(messageText) {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  const targetId = process.env.LINE_GROUP_ID || 'U6299f07e82be6a58c5d5342d281bf156';
  if (!token || !targetId) {
    return false;
  }

  const res = await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      to: targetId,
      messages: [{ type: 'text', text: messageText }],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`LINE OA HTTP ${res.status}: ${errText}`);
  }
  return true;
}

async function sendTelegramNotification(messageText) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID || '-1004379656642';
  if (!botToken || !chatId) {
    return false;
  }

  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: messageText,
      disable_web_page_preview: false,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Telegram HTTP ${res.status}: ${errText}`);
  }
  return true;
}

async function dispatchNotifications(payload, imageUrl, options = { sendLine: true, sendTelegram: true }) {
  const messageText = buildRepairNotificationMessage(payload, imageUrl);
  const status = { line: false, telegram: false, errors: [] };

  if (options.sendLine) {
    try {
      status.line = await sendLineNotification(messageText);
    } catch (err) {
      status.errors.push(err.message);
    }
  }

  if (options.sendTelegram) {
    try {
      status.telegram = await sendTelegramNotification(messageText);
    } catch (err) {
      status.errors.push(err.message);
    }
  }

  return status;
}

async function appendToGoogleSheetDirect(payload, credentials) {
  const accessToken = await getGoogleAccessToken(credentials);
  const spreadsheetId = SHEET_CONFIG.spreadsheetId;
  const sheetName = SHEET_CONFIG.sheetName;
  const escapedSheetName = sheetName.replace(/'/g, "''");
  const range = `'${escapedSheetName}'!A1`;

  let imageUrl = '';
  if (payload.imageFile && payload.imageFile.data) {
    imageUrl = await uploadImageToGoogleDrive(
      payload.imageFile,
      accessToken,
      payload,
      credentials
    );
  }

  const rowValues = [
    new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }),
    payload.hospital || '',
    payload.contactName || '',
    payload.contactPhone || '',
    payload.equipment || '',
    payload.serialNumber || '',
    payload.ibdate || '',
    payload.expirydate || '',
    payload.problem || '',
    payload.reportDate || '',
    payload.engineer || '',
    imageUrl,
  ];

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      majorDimension: 'ROWS',
      values: [rowValues],
    }),
  });

  const result = await response.json();
  if (!response.ok) {
    throw new Error(
      result?.error?.message ||
        `ไม่สามารถบันทึกข้อมูลลงแผ่นงาน "${sheetName}" ได้`
    );
  }

  const notifications = await dispatchNotifications(payload, imageUrl);

  return {
    status: 'success',
    message: imageUrl
      ? `บันทึกข้อมูลและอัปโหลดรูปภาพลง "${SHEET_CONFIG.spreadsheetName}" (${sheetName}) เรียบร้อยแล้ว`
      : `บันทึกข้อมูลแจ้งซ่อมลง "${SHEET_CONFIG.spreadsheetName}" (${sheetName}) เรียบร้อยแล้ว`,
    spreadsheetId,
    sheetName,
    driveFolderId: DRIVE_CONFIG.folderId,
    driveFolderName: DRIVE_CONFIG.folderName,
    imageUrl,
    notifications,
  };
}

async function forwardToGoogleAppsScript(payload) {
  const normalizedImage = normalizeImageFile(payload.imageFile);
  const enrichedPayload = {
    ...payload,
    imageFile: normalizedImage,
    spreadsheetId: SHEET_CONFIG.spreadsheetId,
    spreadsheetName: SHEET_CONFIG.spreadsheetName,
    sheetName: SHEET_CONFIG.sheetName,
    targetSheet: SHEET_CONFIG.sheetName,
    driveFolderId: DRIVE_CONFIG.folderId,
    driveFolderName: DRIVE_CONFIG.folderName,
    folderId: DRIVE_CONFIG.folderId,
  };

  const response = await fetch(DEFAULT_GAS_WEB_APP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(enrichedPayload),
    redirect: 'follow',
  });

  const rawText = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(
      `เซิร์ฟเวอร์ Google Apps Script ตอบกลับไม่ถูกต้อง (HTTP ${response.status}) กรุณาตรวจสอบการ Deploy Code.gs สำหรับแผ่นงาน "${SHEET_CONFIG.sheetName}" และโฟลเดอร์ Drive "${DRIVE_CONFIG.folderName}"`
    );
  }

  if (parsed.status !== 'success') {
    const rawMsg = parsed.message || 'เกิดข้อผิดพลาดในการบันทึกข้อมูล';
    if (
      rawMsg.includes('DATABASE TAGET USER') ||
      rawMsg.includes('null') ||
      rawMsg.includes('appendRow')
    ) {
      throw new Error(
        `ไม่พบแผ่นงานปลายทางใน Google Apps Script กรุณาอัปเดต Code.gs ให้ชี้ไปที่ ID "${SHEET_CONFIG.spreadsheetId}" แผ่นงาน "${SHEET_CONFIG.sheetName}" (${rawMsg})`
      );
    }
    if (
      rawMsg.includes('DriveApp') ||
      rawMsg.includes('permission') ||
      rawMsg.includes('No item with the given ID')
    ) {
      throw new Error(
        `Google Apps Script ปลายทางยังใช้โค้ดเวอร์ชันเก่าหรือยังไม่ได้อัปเดตสิทธิ์ Drive (${rawMsg}) — หากกด "New deployment" แล้วได้ URL /exec ใหม่ กรุณานำ URL ใหม่มาใส่ใน GAS_WEB_APP_URL (หรืออัปเดตตัวเดิมที่ Deploy > Manage deployments > แก้ไข > New version > Deploy โดยตั้ง Execute as: Me และ Who has access: Anyone)`
      );
    }
    throw new Error(rawMsg);
  }

  // ส่งแจ้งเตือนสำรองจาก Vercel/Node เฉพาะช่องทางที่ฝั่ง GAS ยังไม่ได้ส่ง
  const gasSent = parsed.notifications || {};
  const fallback = await dispatchNotifications(payload, parsed.imageUrl || '', {
    sendLine: !gasSent.line,
    sendTelegram: !gasSent.telegram,
  });

  return {
    ...parsed,
    notifications: {
      line: Boolean(gasSent.line || fallback.line),
      telegram: Boolean(gasSent.telegram || fallback.telegram),
      errors: [...(gasSent.errors || []), ...(fallback.errors || [])],
    },
  };
}

export function validateRepairPayload(body) {
  const data = body && typeof body === 'object' ? body : {};
  const requiredFields = [
    ['hospital', 'โรงพยาบาล'],
    ['contactName', 'ชื่อผู้ติดต่อ'],
    ['contactPhone', 'เบอร์โทรติดต่อ'],
    ['equipment', 'ชื่อรุ่น/อุปกรณ์'],
    ['serialNumber', 'หมายเลขเครื่อง'],
    ['problem', 'อาการเสียเบื้องต้น'],
    ['reportDate', 'วันที่แจ้ง'],
  ];

  for (const [key, label] of requiredFields) {
    if (!String(data[key] ?? '').trim()) {
      return `กรุณาระบุ${label}`;
    }
  }

  return null;
}

export async function submitRepairRequest(body) {
  const validationError = validateRepairPayload(body);
  if (validationError) {
    const err = new Error(validationError);
    err.statusCode = 400;
    throw err;
  }

  const credentials = getServiceAccountCredentials();
  if (credentials) {
    return appendToGoogleSheetDirect(body, credentials);
  }

  return forwardToGoogleAppsScript(body);
}

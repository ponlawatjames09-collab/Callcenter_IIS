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
  'https://script.google.com/macros/s/AKfycbxCUVlyFOdXM1jW5dr6i2Zxh7fUPMc0vqLarVhIsyYS7FMNvQ1dzaZLqP-B9QQILcHQ/exec';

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

async function uploadImageToGoogleDrive(imageFile, accessToken, payload) {
  if (!imageFile || !imageFile.data) {
    return '';
  }

  const folderId = payload.driveFolderId || payload.folderId || DRIVE_CONFIG.folderId;
  const contentType = imageFile.type || 'image/jpeg';
  const safeSerial = String(payload.serialNumber || 'repair')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  const rawName = String(imageFile.name || 'image.jpg').trim();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const uploadFileName = `${safeSerial}_${timestamp}_${rawName}`;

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
  const fileBuffer = Buffer.from(imageFile.data, 'base64');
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

  const uploadData = await uploadRes.json();
  if (!uploadRes.ok || !uploadData.id) {
    throw new Error(
      uploadData?.error?.message ||
        `ไม่สามารถอัปโหลดรูปภาพไปยังโฟลเดอร์ "${DRIVE_CONFIG.folderName}" (${folderId}) ได้`
    );
  }

  // เปิดสิทธิ์ให้ดูไฟล์ผ่านลิงก์ (ไม่บังคับให้ fail หาก Shared Drive จำกัดสิทธิ์สาธารณะ)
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
    // ปล่อยผ่านและใช้ลิงก์ไฟล์จาก Drive ตามสิทธิ์ที่มีอยู่
  }

  return uploadData.webViewLink || `https://drive.google.com/file/d/${uploadData.id}/view`;
}

async function appendToGoogleSheetDirect(payload, credentials) {
  const accessToken = await getGoogleAccessToken(credentials);
  const spreadsheetId = SHEET_CONFIG.spreadsheetId;
  const sheetName = SHEET_CONFIG.sheetName;
  const escapedSheetName = sheetName.replace(/'/g, "''");
  const range = `'${escapedSheetName}'!A1`;

  let imageUrl = '';
  if (payload.imageFile && payload.imageFile.data) {
    imageUrl = await uploadImageToGoogleDrive(payload.imageFile, accessToken, payload);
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

  return {
    status: 'success',
    message: `บันทึกข้อมูลแจ้งซ่อมลง "${SHEET_CONFIG.spreadsheetName}" (${sheetName}) เรียบร้อยแล้ว`,
    spreadsheetId,
    sheetName,
    driveFolderId: DRIVE_CONFIG.folderId,
    driveFolderName: DRIVE_CONFIG.folderName,
    imageUrl,
  };
}

async function forwardToGoogleAppsScript(payload) {
  const enrichedPayload = {
    ...payload,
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
      `เซิร์ฟเวอร์ Google Apps Script ตอบกลับไม่ถูกต้อง (HTTP ${response.status}) กรุณาตรวจสอบการ Deploy Code.gs สำหรับแผ่นงาน "${SHEET_CONFIG.sheetName}"`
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
    throw new Error(rawMsg);
  }

  return parsed;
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
